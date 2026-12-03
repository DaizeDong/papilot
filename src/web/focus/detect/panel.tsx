import './detect.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { wordDiff } from '../latex.ts';

/* The focus view's AI-detector hub: every provider (available or not, and
 * what enables it), the passage scored by the chosen ones with sentences
 * coloured by the aggregate, model attribution when a provider gives it, and
 * the enhancer's before/after. Scores are revision aids, not verdicts. */

export interface ProviderStatus { id: string; name: string; kind: 'api' | 'local'; env: string[]; verified: boolean; dataHandling: string; docs?: string; note?: string; available: boolean; reason?: string }
interface Outcome { id: string; name: string; kind: 'api' | 'local'; ok: boolean; error?: string; ms: number; result?: { overall: number; attribution?: { model: string; p: number }[] } }
interface Aggregate { overall: number | null; providers: number; sentences: { text: string; start: number; end: number; ai: number | null }[] }
interface Detection { results: Outcome[]; aggregate: Aggregate }
interface Snapshot { latex: string; overall: number | null; deai: number; providers: { id: string; name: string; ok: boolean; overall?: number; error?: string }[]; sentences: { latex: string; plain: string; ai: number | null; signal?: number | null }[] }
interface Round { round: number; picked: { index: number; ai: number }[]; candidates: { index: number; before: string; after: string; ok: boolean; reasons: string[] }[]; checks?: { fidelity: boolean; deai: [number, number]; newLevelViolations: number; detector: [number | null, number | null] }; accepted: boolean; applied?: number[]; reason?: string }
export interface Enhanced { before: Snapshot; after: Snapshot; accepted: boolean; rounds: Round[]; model?: string; spellcheck: string }
/** The passage the panel works on: plain text per paragraph for scoring, LaTeX for the enhancer. */
export interface Passage { label: string; paragraphs: { index: number; plain: string }[]; latex?: string; file?: string; line?: number }

type Api = <T>(route: string, body?: unknown, init?: { signal?: AbortSignal }) => Promise<T>;
const pct = (x: number | null | undefined) => typeof x === 'number' && Number.isFinite(x) ? `${Math.round(x * 100)}%` : '—';
const tone = (x: number | null | undefined) => typeof x !== 'number' ? 'none' : x < 0.3 ? '0' : x < 0.6 ? '1' : x < 0.8 ? '2' : '3';
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* convenience only */ } };
const list = (k: string) => { try { const v = JSON.parse(read(k) || '[]'); return Array.isArray(v) ? v as string[] : []; } catch { return []; } };
/** A provider error that means the account has no credit left. */
const noCredit = (error?: string) => Boolean(error && /\b402\b|quota|credit|insufficient|payment required|balance/i.test(error));

/** One detection per provider, merged the way the server merges them: the
 *  overall score is the mean over providers that scored, a sentence's score
 *  the highest any provider gave it. */
function merge(parts: Detection[]): Detection {
  const results = parts.flatMap(d => d.results);
  const scored = results.filter(r => r.ok && r.result && Number.isFinite(r.result.overall));
  const base = parts.find(d => d.aggregate.sentences.length)?.aggregate.sentences || [];
  const sentences = base.map((s, i) => {
    const vals = parts.map(d => d.aggregate.sentences[i]?.ai).filter((x): x is number => typeof x === 'number');
    return { ...s, ai: vals.length ? Math.max(...vals) : null };
  });
  return { results, aggregate: { overall: scored.length ? scored.reduce((a, r) => a + r.result!.overall, 0) / scored.length : null, providers: scored.length, sentences } };
}

/** The enhancer's English round reasons, in the panel's language. */
function zhReason(reason: string): string {
  const pick = /^no sentence reaches a combined signal of ([\d.]+)/.exec(reason);
  if (pick) return `没有句子的综合信号达到 ${Math.round(Number(pick[1]) * 100)}%(检测器、指纹、风格检查和写作规则合起来算),所以这次不改写。表格里每句的「检测器最高分」只是单个检测器的分数,不是选句依据。`;
  return reason
    .replace(/^writer failed:/, '改写模型调用失败:')
    .replace(/every rewrite failed fidelity or the anti-evasion guard/, '所有改写都没通过保真检查或反规避检查')
    .replace(/combined signal did not drop \(([\d.]+) -> ([\d.]+)\)/g, '综合信号没有下降($1 → $2)')
    .replace(/detector aggregate rose \(([\d.]+) -> ([\d.]+)\)/g, '检测器分数上升了($1 → $2)')
    .replace(/AI-trace score got worse \((\d+) -> (\d+)\)/g, 'AI 痕迹分变差了($1 → $2)')
    .replace(/new level-rule violations: /g, '新增写作规则违规:')
    .replace(/fidelity: /g, '保真:')
    .replace(/the writer returned no rewrite/g, '改写模型没有给出改写')
    .replace(/returns to an earlier version of this sentence/g, '改回了这句之前的版本')
    .replace(/\bunchanged\b/g, '没有改动');
}

/** The detector panel. On the whole paper it only scores; on selected paragraphs it also enhances. */
export function DetectPanel({ api, projectId, passage, macros, context, models, onApply }: {
  api: Api; projectId: string; passage: Passage; macros: Record<string, string>; context: string;
  models: string[]; onApply: (original: string, latex: string) => Promise<void>;
}) {
  const [providers, setProviders] = useState<ProviderStatus[] | null>(null);
  // Local detectors start on; API detectors send the text to a vendor, so they start off and ask once when turned on.
  const [off, setOff] = useState<string[]>(() => list('papilot:focus:detect-off'));
  const [apiOn, setApiOn] = useState<string[]>(() => list('papilot:focus:detect-api-on'));
  const [busy, setBusy] = useState(''), [error, setError] = useState('');
  const [detection, setDetection] = useState<Detection | null>(null), [scored, setScored] = useState<Passage | null>(null);
  const [progress, setProgress] = useState<{ started: number; total: number; done: Record<string, Outcome> } | null>(null);
  const [now, setNow] = useState(0);
  const [credit, setCredit] = useState<Record<string, boolean>>({});
  const [enhanced, setEnhanced] = useState<Enhanced | null>(null);
  const [model, setModel] = useState(() => read('papilot:focus:enhance-model') || '');
  const abort = useRef<AbortController | null>(null);
  useEffect(() => { api<{ providers: ProviderStatus[] }>('/api/focus/detect/providers').then(r => setProviders(r.providers), e => setError((e as Error).message)); }, [api]);
  useEffect(() => { if (!progress) return; const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, [progress]);
  useEffect(() => () => abort.current?.abort(), []);
  const isOn = (p: ProviderStatus) => p.available && (p.kind === 'api' ? apiOn.includes(p.id) : !off.includes(p.id));
  const chosen = (providers || []).filter(isOn);
  const toggle = (p: ProviderStatus) => {
    if (p.kind === 'api') {
      const turningOn = !apiOn.includes(p.id);
      if (turningOn && !window.confirm(`勾选 ${p.name} 后,检测时会把要检测的文字(全文或选中的段落)发给这家厂商。${p.dataHandling ? `\n\n厂商的数据说明:${p.dataHandling}` : ''}\n\n未公开的稿子请慎用。确定勾选吗?`)) return;
      const next = turningOn ? [...apiOn, p.id] : apiOn.filter(x => x !== p.id);
      setApiOn(next); write('papilot:focus:detect-api-on', JSON.stringify(next));
    } else {
      const next = off.includes(p.id) ? off.filter(x => x !== p.id) : [...off, p.id];
      setOff(next); write('papilot:focus:detect-off', JSON.stringify(next));
    }
  };
  const gemini = models.filter(m => /gemini-4/i.test(m)), pickedModel = gemini.includes(model) ? model : gemini.find(m => /hydrogen/.test(m)) || gemini[0] || '';
  const text = useMemo(() => passage.paragraphs.map(p => p.plain).join('\n\n'), [passage]);

  // Each detector runs as its own request, so the panel shows which ones are done and can stop the rest.
  const run = async () => {
    const ctrl = new AbortController(); abort.current = ctrl;
    const started = Date.now();
    setBusy('检测中'); setError(''); setNow(started); setProgress({ started, total: chosen.length, done: {} });
    const parts = await Promise.all(chosen.map(async p => {
      try {
        const d = await api<Detection>(`/api/focus/${projectId}/detect`, { text, providers: [p.id] }, { signal: ctrl.signal });
        setProgress(x => x && { ...x, done: { ...x.done, [p.id]: d.results[0] } });
        return d;
      } catch (e) {
        const outcome: Outcome = { id: p.id, name: p.name, kind: p.kind, ok: false, error: ctrl.signal.aborted ? '已取消' : (e as Error).message, ms: Date.now() - started };
        setProgress(x => x && { ...x, done: { ...x.done, [p.id]: outcome } });
        return { results: [outcome], aggregate: { overall: null, providers: 0, sentences: [] } } as Detection;
      }
    }));
    const merged = merge(parts);
    setCredit(c => ({ ...c, ...Object.fromEntries(merged.results.map(r => [r.id, noCredit(r.error)])) }));
    if (!ctrl.signal.aborted || merged.aggregate.providers) { setDetection(merged); setScored(passage); }
    if (ctrl.signal.aborted) setError('已取消:没跑完的检测器不计入结果。');
    abort.current = null; setProgress(null); setBusy('');
  };
  const enhance = async () => {
    if (!passage.latex) return;
    setBusy('增强中…(检测、改写、复核,可能要几分钟)'); setError(''); setEnhanced(null);
    try { setEnhanced(await api<Enhanced>(`/api/focus/${projectId}/enhance`, { latex: passage.latex, macros, context, providers: chosen.map(p => p.id), rounds: 3, maxSentences: 3, agent: 'papilot', model: pickedModel })); }
    catch (e) { setError('增强失败:' + (e as Error).message); }
    setBusy('');
  };

  const selection = Boolean(passage.file);
  const secs = (ms: number) => `${Math.round(ms / 1000)} 秒`;
  return <>
    <p className="fx-why">检测器给出的是「像机器写的」概率,只作修改参考,不是作者判定。本地检测器在这台电脑上运行,文本不出本机;API 检测器会把文本发给对应厂商,默认不勾选。</p>
    <section className="fx-dt-providers" aria-label="用哪些检测器">
      {!providers && <span className="fx-meta">正在读取检测器…</span>}
      {providers?.map(p => { const done = progress?.done[p.id], running = progress && isOn(p) && !done;
        return <label key={p.id} className={p.available ? 'fx-dt-prov' : 'fx-dt-prov fx-dt-off'} title={[p.dataHandling, p.note].filter(Boolean).join(' ')}>
          <input type="checkbox" aria-label={`用 ${p.name} 检测`} disabled={!p.available || Boolean(progress)} checked={isOn(p)} onChange={() => toggle(p)}/>
          <span className="fx-dt-name">{p.name}</span>
          <span className="fx-dt-tag">{p.kind === 'api' ? 'API · 文本发给厂商' : '本地 · 不出本机'}</span>
          {!p.verified && <span className="fx-dt-tag fx-dt-warn" title={p.note}>接口未核实</span>}
          {credit[p.id] && <span className="fx-dt-tag fx-dt-warn">额度不足</span>}
          <span className="fx-meta">{running ? <><span className="fx-spin" aria-hidden/>进行中</> : done ? (done.ok ? `完成 · ${secs(done.ms)}` : `失败 · ${done.error}`)
            : p.available ? (p.kind === 'api' ? '已配置 key(额度要跑过才知道)' : '可用') : `未启用:设置 ${p.env.join(' + ')}`}{!p.available && p.reason && p.kind === 'local' && !/^Set /.test(p.reason) ? `(${p.reason})` : ''}</span>
        </label>; })}
    </section>
    <div className="fx-bar">
      <span>范围:<b>{passage.label}</b>({passage.paragraphs.length} 段)</span>
      <button type="button" className="fx-primary" disabled={Boolean(busy) || !chosen.length || !text.trim()} title="用勾选的检测器给每句打分" onClick={() => void run()}>{selection ? '检测这几段' : '检测全文'}</button>
      {progress && <button type="button" title="停止还没跑完的检测器;已完成的结果照常显示" onClick={() => abort.current?.abort()}>取消</button>}
      {selection && <button type="button" disabled={Boolean(busy) || !chosen.length || !passage.latex || !gemini.length} title={passage.latex ? '只改综合信号(检测器、指纹、AI 痕迹、写作规则)最强的几句,改完逐项复核' : '在源文件里找不到这几段,刷新页面后再试'} onClick={() => void enhance()}>增强这几段</button>}
      {!selection && <span className="fx-meta">要改写最像机器写的句子:在正文里选中段落,点底部「AI 检测与增强」。</span>}
      {selection && gemini.length > 0 && <select aria-label="增强用的模型" title="增强时改写句子用的模型" value={pickedModel} onChange={e => { setModel(e.target.value); write('papilot:focus:enhance-model', e.target.value); }}>
        {gemini.map(m => <option key={m} value={m}>{m.replace(/^model-gateway\//, '')}</option>)}
      </select>}
      {selection && !gemini.length && <span className="fx-meta">增强需要 Papilot Writer 连上 Gemini 4 模型</span>}
      {busy && <span className="fx-meta"><span className="fx-spin" aria-hidden/>{progress ? `检测中:${Object.keys(progress.done).length}/${progress.total} 个检测器完成 · 已用 ${secs(Math.max(0, now - progress.started))}${progress.total > 1 ? '(本地检测器共用一个进程,依次运行;全文可能要几分钟)' : ''}` : busy}</span>}
    </div>
    {error && <p className="fx-dt-error" role="alert">{error}</p>}
    {detection && scored && <Results detection={detection} passage={scored}/>}
    {enhanced && <EnhanceView e={enhanced} onApply={passage.latex ? () => onApply(passage.latex!, enhanced.after.latex) : undefined}/>}
  </>;
}

function Results({ detection, passage }: { detection: Detection; passage: Passage }) {
  const { aggregate } = detection;
  // Sentences fall into paragraphs by their offsets in the joined text.
  const ranges = useMemo(() => { let at = 0; return passage.paragraphs.map(p => { const r = [at, at + p.plain.length] as const; at += p.plain.length + 2; return r; }); }, [passage]);
  const attribution = detection.results.filter(r => r.result?.attribution?.length);
  return <section className="fx-dt-results" aria-label="检测结果">
    <div className="fx-dt-summary">
      <span className={`fx-dt-score fx-dt-t${tone(aggregate.overall)}`}>综合 {pct(aggregate.overall)}</span>
      <span className="fx-meta">{aggregate.providers} 个检测器的平均;句子颜色取各检测器的最高分</span>
    </div>
    <ul className="fx-dt-bars">{detection.results.map(r => <li key={r.id}>
      <span className="fx-dt-name">{r.name}</span>
      {r.ok && r.result && Number.isFinite(r.result.overall) ? <><span className="fx-dt-bar"><span className={`fx-dt-t${tone(r.result.overall)}`} style={{ width: pct(r.result.overall) }}/></span><b>{pct(r.result.overall)}</b></>
        : r.ok ? <span className="fx-meta">只做来源归因</span> : <span className="fx-dt-error">{noCredit(r.error) ? `额度不足:${r.error}` : r.error}</span>}
      <span className="fx-meta">{(r.ms / 1000).toFixed(1)} 秒</span>
    </li>)}</ul>
    {attribution.map(r => <div key={r.id} className="fx-dt-attr"><b>{r.name}:可能的来源模型</b>
      <ul className="fx-dt-bars">{r.result!.attribution!.slice(0, 6).map(a => <li key={a.model}><span className="fx-dt-name">{a.model}</span><span className="fx-dt-bar"><span className="fx-dt-attr-bar" style={{ width: pct(a.p) }}/></span><b>{pct(a.p)}</b></li>)}</ul>
    </div>)}
    <div className="fx-dt-legend"><span className="fx-dt-s fx-dt-t0">&lt;30%</span><span className="fx-dt-s fx-dt-t1">30–60%</span><span className="fx-dt-s fx-dt-t2">60–80%</span><span className="fx-dt-s fx-dt-t3">≥80%</span></div>
    {passage.paragraphs.map((p, i) => <p key={p.index} className="fx-dt-para"><span className="fx-dt-pid">¶{p.index}</span>
      {aggregate.sentences.filter(s => s.start >= ranges[i][0] && s.start < ranges[i][1]).map((s, k) =>
        <span key={k} className={`fx-dt-s fx-dt-t${tone(s.ai)}`} title={`检测器最高分 ${pct(s.ai)}`}>{s.text} </span>)}
    </p>)}
  </section>;
}

function EnhanceView({ e, onApply }: { e: Enhanced; onApply?: () => Promise<void> }) {
  const [applying, setApplying] = useState(false);
  const diff = useMemo(() => wordDiff(e.before.latex, e.after.latex), [e]);
  return <section className="fx-dt-enh" aria-label="增强结果">
    <div className="fx-dt-summary">
      <b>{e.accepted ? '增强完成' : '没有找到能通过全部复核的改写'}</b>
      <span>检测综合 <span className={`fx-dt-score fx-dt-t${tone(e.before.overall)}`}>{pct(e.before.overall)}</span> → <span className={`fx-dt-score fx-dt-t${tone(e.after.overall)}`}>{pct(e.after.overall)}</span></span>
      <span>AI 痕迹 {e.before.deai} → {e.after.deai}</span>
      {e.model && <span className="fx-meta">改写模型 {e.model}</span>}
      {e.spellcheck === 'heuristic' && <span className="fx-meta">没有词表,拼写只做了近似检查</span>}
    </div>
    {!e.accepted && e.rounds.at(-1)?.reason && <p className="fx-why">最后一轮:{zhReason(e.rounds.at(-1)!.reason!)}</p>}
    {e.accepted && <div className="fx-diff">{diff.map((part, k) => <span key={k} className={'fx-' + part.kind}>{part.text}</span>)}</div>}
    {e.accepted && onApply && <div className="fx-bar"><button type="button" className="fx-primary" disabled={applying} title="用增强后的文字替换稿子里选中的段落" onClick={() => { setApplying(true); void onApply().finally(() => setApplying(false)); }}>写入稿子</button>
      <span className="fx-meta">只替换选中段落的原文;稿子在此期间改过就不写入。</span></div>}
    <p className="fx-meta">综合信号决定改哪几句:检测器、指纹、AI 痕迹和写作规则合起来算,达到 40% 的句子才会改写。检测器最高分只是其中一项。</p>
    <table className="fx-dt-table"><thead><tr><th>句</th><th title="选句依据">综合信号</th><th title="单个检测器给这句的最高分">检测器最高分</th><th>增强后的句子</th></tr></thead><tbody>
      {e.after.sentences.map((s, i) => { const b = e.before.sentences[i];
        return <tr key={i}><td>{i + 1}</td>
          <td><span className={`fx-dt-s fx-dt-t${tone(b?.signal)}`}>{pct(b?.signal)}</span>{e.accepted && <> → <span className={`fx-dt-s fx-dt-t${tone(s.signal)}`}>{pct(s.signal)}</span></>}</td>
          <td><span className="fx-meta">{pct(b?.ai)}{e.accepted ? ` → ${pct(s.ai)}` : ''}</span></td><td>{s.plain}</td></tr>; })}
    </tbody></table>
    <details className="fx-dt-rounds"><summary>看每一轮的候选与复核({e.rounds.length} 轮)</summary>
      {e.rounds.map(r => <div key={r.round} className="fx-dt-round">
        <b>第 {r.round} 轮:{r.accepted ? `采纳(第 ${(r.applied || []).map(i => i + 1).join('、')} 句)` : '未采纳'}</b>
        {r.checks && <span className="fx-meta"> 保真 {r.checks.fidelity ? '通过' : '不通过'} · AI 痕迹 {r.checks.deai.join(' → ')} · 检测 {pct(r.checks.detector[0])} → {pct(r.checks.detector[1])} · 新增层级违规 {r.checks.newLevelViolations}</span>}
        {r.reason && <p className="fx-why">{zhReason(r.reason)}</p>}
        <ul>{r.candidates.map((c, k) => <li key={k} className={c.ok ? 'fx-dt-ok' : 'fx-dt-bad'}>
          <span>第 {c.index + 1} 句 {c.ok ? '通过单句复核' : '被拒'}:</span> {c.after || '(无)'}
          {c.reasons.length > 0 && <span className="fx-dt-reasons">{c.reasons.map(zhReason).join(';')}</span>}
        </li>)}</ul>
      </div>)}
    </details>
  </section>;
}
