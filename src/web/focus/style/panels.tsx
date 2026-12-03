import './style.css';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { renderLatex } from '../latex.ts';
import { toPlain, words } from '../deai/plain.ts';
import { compare } from '../deai/fidelity.ts';
import { useAnalyzer, FidelityNote, tone } from '../deai/panel.tsx';
import { DEFAULT_STRATEGIES, passageFindings, type Comparison, type CraftRule, type Exemplar, type StyleData, type Strategy, type Variant } from './method.ts';

const LEVEL_ZH: Record<string, string> = { story: '故事', framework: '框架', paragraph: '段落', narration: '叙述', wording: '用词' };

/* The focus view's style tools: the paper brief, the exemplar library, the
 * strategy settings, the selection bar and the side-by-side comparison. */

/** A native modal dialog; Esc and the close button both end in onClose. */
export function Modal({ open, onClose, title, wide, children }: { open: boolean; onClose: () => void; title: ReactNode; wide?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); else if (!open && d.open) d.close(); }, [open]);
  return <dialog ref={ref} className={wide ? 'fx-dlg fx-dlg-wide' : 'fx-dlg'} aria-labelledby={id} onClose={onClose}>
    <div className="fx-dlg-head"><h2 id={id}>{title}</h2><button type="button" aria-label="关闭" onClick={() => ref.current?.close()}>×</button></div>
    {open && children}
  </dialog>;
}

export function BriefDialog({ open, onClose, brief, onSave }: { open: boolean; onClose: () => void; brief: string; onSave: (text: string) => void }) {
  const [draft, setDraft] = useState(brief);
  useEffect(() => { if (open) setDraft(brief); }, [open, brief]);
  return <Modal open={open} onClose={onClose} title="论文主线">
    <p className="fx-why">用几句话写下这篇论文的故事线:中心主张、为什么难、你的洞见、最强的证据、全文固定的叫法。写一次就行。之后生成梗概、改写任务、多版本改写、按范文诊断和去 AI 痕迹,都会把它当硬约束交给 agent,改写不会再把主线丢掉。</p>
    <textarea className="fx-brief" value={draft} rows={10} autoFocus aria-label="论文主线" onChange={e => setDraft(e.target.value)}
      placeholder="例:中心主张是……;大家原以为……,其实……;我们的洞见是……;最强的证据是……;全文固定叫法:……"/>
    <div className="fx-bar">
      <button type="button" className="fx-primary" onClick={() => { onSave(draft.trim()); onClose(); }}>保存</button>
      <button type="button" onClick={onClose}>取消</button>
      <span className="fx-meta">{draft.trim().length} 字</span>
    </div>
  </Modal>;
}

export function ExemplarDialog({ open, onClose, data, anchors, onAnchors, auto }: {
  open: boolean; onClose: () => void; data: StyleData | null; anchors: string[]; onAnchors: (ids: string[]) => void; auto: Exemplar[];
}) {
  const [tag, setTag] = useState('');
  const list = (data?.exemplars || []).filter(e => !tag || e.tags.includes(tag));
  const used = new Set(data?.tags.filter(t => data.exemplars.some(e => e.tags.includes(t))));
  return <Modal open={open} onClose={onClose} title="范文" wide>
    <p className="fx-why">{data?.exemplars.filter(e => !e.contrast).length ?? 0} 篇顶会获奖论文,摘要是 arXiv 原文。最多钉 3 篇作为当前的风格锚点,多版本改写和按范文诊断会把它们的摘要原文和引言步骤一起交给 agent。
      {anchors.length ? '' : auto.length ? ` 现在没钉,会自动选用最接近的:${auto.map(e => e.title).join(';')}。` : ''}</p>
    <div className="fx-bar fx-ex-filter">
      <button type="button" className="fx-chip" aria-pressed={!tag} onClick={() => setTag('')}>全部</button>
      {data?.tags.filter(t => used.has(t)).map(t => <button key={t} type="button" className="fx-chip" aria-pressed={tag === t} onClick={() => setTag(tag === t ? '' : t)}>{t}</button>)}
    </div>
    {!data && <p className="fx-meta">正在读取范文…</p>}
    <ul className="fx-ex-list">{list.map(e => {
      const pinned = anchors.includes(e.id);
      return <li key={e.id} className={pinned ? 'fx-ex fx-ex-on' : 'fx-ex'}>
        <div className="fx-ex-head">
          <div><b>{e.title}</b><div className="fx-meta">{e.venue} · {e.award}{auto.some(a => a.id === e.id) && !anchors.length ? ' · 自动选用' : ''}</div></div>
          {!e.contrast && <button type="button" className="fx-chip" aria-pressed={pinned} disabled={!pinned && anchors.length >= 3}
            onClick={() => onAnchors(pinned ? anchors.filter(id => id !== e.id) : [...anchors, e.id])}>{pinned ? '已钉为锚点' : '钉为锚点'}</button>}
        </div>
        <div className="fx-ex-tags">{e.tags.map(t => <span key={t}>{t}</span>)}<span className="fx-meta">摘要 {e.counts.abstract_numbers} 个数字 · 引言 {e.counts.intro_paragraphs} 段 {e.counts.intro_numbers} 个数字</span></div>
        <details>
          <summary>摘要、引言步骤和实验组织</summary>
          <p className="fx-text fx-ex-abs">{e.abstract}</p>
          <h3>引言步骤</h3><ol>{e.intro_moves.map((m, i) => <li key={i}>{m}</li>)}</ol>
          <h3>实验组织</h3><p>{e.experiments.organization}</p>
          <ul className="fx-ex-outline">{e.experiments.outline.map((o, i) => <li key={i} className={'fx-ex-' + o.level}>{o.title}</li>)}</ul>
          <a href={e.url} target="_blank" rel="noreferrer">arXiv 页面</a>
        </details>
      </li>;
    })}</ul>
  </Modal>;
}

/** The strategies of a multi-version run: agent, model and instruction each. */
export function StrategyPop({ strategies, onChange, connected, agentName, models }: {
  strategies: Strategy[]; onChange: (next: Strategy[]) => void; connected: (agent: string) => boolean; agentName: (agent: string) => string; models: (agent: string) => string[];
}) {
  const id = useId();
  const set = (i: number, patch: Partial<Strategy>) => onChange(strategies.map((s, k) => k === i ? { ...s, ...patch } : s));
  const agents = [...new Set([...strategies.map(s => s.agent), 'claude', 'codex', 'papilot'])];
  return <details className="fx-pop fx-pop-up">
    <summary>策略设置</summary>
    <div className="fx-pop-body fx-strats">
      <p>每种策略并行生成一版;未连接的 agent 会跳过。</p>
      {strategies.map((s, i) => <fieldset key={s.id} className="fx-strat">
        <div className="fx-bar">
          <input type="checkbox" checked={s.on} aria-label="启用" onChange={e => set(i, { on: e.target.checked })}/>
          <input value={s.name} aria-label="名称" onChange={e => set(i, { name: e.target.value })}/>
          <select aria-label="Agent" value={s.agent} onChange={e => set(i, { agent: e.target.value, model: '' })}>
            {agents.map(a => <option key={a} value={a}>{agentName(a)}{connected(a) ? '' : '(未连接)'}</option>)}
          </select>
          <input list={`${id}-${i}`} value={s.model} placeholder="默认模型" aria-label="模型" onChange={e => set(i, { model: e.target.value })}/>
          <datalist id={`${id}-${i}`}>{models(s.agent).map(m => <option key={m} value={m}/>)}</datalist>
          <button type="button" className="fx-mini" onClick={() => onChange(strategies.filter((_, k) => k !== i))}>删除</button>
        </div>
        <textarea value={s.how} rows={2} aria-label="改写要求" onChange={e => set(i, { how: e.target.value })}/>
      </fieldset>)}
      <div className="fx-bar">
        <button type="button" onClick={() => onChange([...strategies, { id: crypto.randomUUID().slice(0, 8), name: '新策略', agent: 'claude', model: '', how: '', on: true }])}>加一种策略</button>
        <button type="button" onClick={() => onChange(DEFAULT_STRATEGIES)}>恢复默认</button>
      </div>
    </div>
  </details>;
}

export function SelectionBar({ first, last, count, onVariants, onDiagnose, onClear, children }: {
  first: number; last: number; count: number; onVariants: () => void; onDiagnose: () => void; onClear: () => void; children: ReactNode;
}) {
  return <div className="fx-selbar" role="region" aria-label="改写范围">
    <span>已选 <b>{count}</b> 段(¶{first}{last !== first ? `–¶${last}` : ''})</span>
    <button type="button" className="fx-primary" onClick={onVariants}>多版本改写</button>
    <button type="button" onClick={onDiagnose}>按范文诊断</button>
    {children}
    <button type="button" className="fx-mini" onClick={onClear}>清除选择</button>
  </div>;
}

type Analyzer = NonNullable<ReturnType<typeof useAnalyzer>>;
// A passage of several paragraphs scores as the word-weighted mean of its paragraphs.
function scoreOf(analyzer: Analyzer | null, latex: string, macros: Record<string, string>) {
  if (!analyzer) return undefined;
  const parts = latex.split(/\n\s*\n/).map(p => toPlain(p, macros)).filter(p => words(p).length >= 8);
  const n = parts.reduce((s, p) => s + words(p).length, 0);
  return n ? Math.round(parts.reduce((s, p) => s + analyzer.analyze(p).score * words(p).length, 0) / n) : 0;
}

export function CompareDialog({ open, onClose, list, current, setCurrent, macros, labels, data, agentName, onApply, onFuse, onAgain, onDiagnose }: {
  open: boolean; onClose: () => void; list: Comparison[]; current?: Comparison; setCurrent: (id: string) => void;
  macros: Record<string, string>; labels: Record<string, string>; data: StyleData | null; agentName: (agent: string) => string;
  onApply: (c: Comparison, v: Variant) => void; onFuse: (c: Comparison, v: Variant, ask: string) => void; onAgain: (c: Comparison, v: Variant) => void; onDiagnose: (c: Comparison) => void;
}) {
  const analyzer = useAnalyzer(open);
  const c = current;
  const base = useMemo(() => c ? scoreOf(analyzer, c.original, macros) : undefined, [analyzer, c?.original, macros]);
  const anchors = c?.anchors.map(id => data?.exemplars.find(e => e.id === id)).filter(Boolean) as Exemplar[] | undefined;
  return <Modal open={open} onClose={onClose} title="多版本对比" wide>
    {!c ? <p className="fx-meta">还没有对比。勾选段落的「加入改写范围」,再点「多版本改写」。</p> : <>
      <div className="fx-bar fx-cmp-top">
        {list.length > 1 && <select aria-label="历史对比" value={c.id} onChange={e => setCurrent(e.target.value)}>
          {list.map(x => <option key={x.id} value={x.id}>{new Date(x.at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · ¶{x.range[0]}{x.range[1] !== x.range[0] ? `–¶${x.range[1]}` : ''}</option>)}
        </select>}
        <span className="fx-meta">{c.file}:{c.line} · {c.sections.join(' / ')} · 风格锚点:{anchors?.length ? anchors.map(e => e.title.split(':')[0]).join(';') : '无'}</span>
        <button type="button" disabled={c.diagnosis?.status === 'running'} onClick={() => onDiagnose(c)}>{c.diagnosis?.status === 'running' ? '诊断中…' : '按范文诊断原文'}</button>
      </div>
      <div className="fx-cards">
        <Card label="原文" latex={c.original} macros={macros} labels={labels} score={base}>
          <p className="fx-meta">当前稿子里的这段原文,作为保真核对的基准。</p>
        </Card>
        {c.variants.map(v => <VariantCard key={v.id} c={c} v={v} macros={macros} labels={labels} analyzer={analyzer} base={base} agentName={agentName} data={data}
          onApply={() => onApply(c, v)} onFuse={ask => onFuse(c, v, ask)} onAgain={() => onAgain(c, v)}/>)}
      </div>
      {c.diagnosis && <Diagnosis d={c.diagnosis} craft={data?.craft || []} agentName={agentName}/>}
    </>}
  </Modal>;
}

/** A passage as reading text: its paragraphs kept apart, section headings as headings. */
function renderPassage(latex: string, macros: Record<string, string>, labels: Record<string, string>) {
  return latex.split(/\n\s*\n/).map(block => {
    const heads: string[] = [];
    const body = block.replace(/\\(?:begin|end)\{(?:abstract|document)\}/g, '')
      .replace(/\\(?:sub)*section\*?\{((?:[^{}]|\{[^{}]*\})*)\}(?:\s*\\label\{[^}]*\})?/g, (_, title: string) => { heads.push(title); return ''; });
    return heads.map(t => `<h4 class="fx-card-sec">${renderLatex(t, macros, labels)}</h4>`).join('') + (body.trim() ? `<p>${renderLatex(body, macros, labels)}</p>` : '');
  }).join('');
}

function Card({ label, latex, macros, labels, score, title, children }: { label: string; latex: string; macros: Record<string, string>; labels: Record<string, string>; score?: number; title?: ReactNode; children?: ReactNode }) {
  const html = useMemo(() => latex ? renderPassage(latex, macros, labels) : '', [latex, macros, labels]);
  const count = useMemo(() => words(toPlain(latex, macros)).length, [latex, macros]);
  return <article className="fx-card">
    <div className="fx-card-head"><span className="fx-card-label">{label}</span>{title}<span className="fx-meta">{latex ? `${count} 词` : ''}</span>
      {score !== undefined && latex && <span className={`fx-ai-badge fx-ai-${tone(score)}`} title="AI 痕迹分,只作修改参考">AI {score}</span>}</div>
    {children}
    {html && <div className="fx-text fx-card-text" dangerouslySetInnerHTML={{ __html: html }}/>}
  </article>;
}

function VariantCard({ c, v, macros, labels, analyzer, base, agentName, data, onApply, onFuse, onAgain }: {
  c: Comparison; v: Variant; macros: Record<string, string>; labels: Record<string, string>; analyzer: Analyzer | null; base?: number; agentName: (agent: string) => string;
  data: StyleData | null; onApply: () => void; onFuse: (ask: string) => void; onAgain: () => void;
}) {
  const [fusing, setFusing] = useState(false), [ask, setAsk] = useState('');
  const score = useMemo(() => v.latex ? scoreOf(analyzer, v.latex, macros) : undefined, [analyzer, v.latex, macros]);
  // The code detectors on the original and on this version: rules this version breaks more often.
  const levelDelta = useMemo(() => {
    if (!data || !v.latex) return null;
    const count = (latex: string) => { const m = new Map<string, number>(); for (const f of passageFindings(data, latex, c.sections[0] || '', macros, v.level)) m.set(f.rule_id, (m.get(f.rule_id) || 0) + 1); return m; };
    const before = count(c.original), after = count(v.latex);
    const total = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);
    return { before: total(before), after: total(after), added: [...after].filter(([id, n]) => n > (before.get(id) || 0)).map(([id]) => id) };
  }, [data, v.latex, v.level, c.original, c.sections, macros]);
  const fidelity = useMemo(() => v.latex ? compare(c.original, v.latex) : null, [c.original, v.latex]);
  const applied = c.applied === v.id;
  return <Card label={v.label} latex={v.status === 'done' ? v.latex : ''} macros={macros} labels={labels} score={score}
    title={<span className="fx-card-name">{v.name}</span>}>
    <p className="fx-meta">{agentName(v.agent)} · {v.usedModel || v.model || '默认模型'}{v.exemplar ? ` · 范文:${v.exemplar}` : ''}{v.base ? ` · 以 ${v.base} 为底` : ''}</p>
    {v.ask && <p className="fx-why">融合要求:{v.ask}</p>}
    {v.status === 'running' && <p className="fx-lbl"><span className="fx-spin" aria-hidden/>正在生成…</p>}
    {v.status === 'failed' && <p className="fx-why fx-card-err">{v.error || '生成失败'}</p>}
    {v.status === 'done' && <>
      {v.why_zh && <p className="fx-why">{v.why_zh}</p>}
      {fidelity && <FidelityNote f={fidelity} scores={base !== undefined && score !== undefined ? [base, score] : undefined}/>}
      {levelDelta && <p className="fx-meta" title={levelDelta.added.length ? `新增或变多的规则:${levelDelta.added.join('、')}` : ''}>
        {v.level ? `${LEVEL_ZH[v.level]}层` : '各层'}代码检测:原文 {levelDelta.before} 处 → 本版 {levelDelta.after} 处{levelDelta.added.length ? `;新增 ${levelDelta.added.join('、')}` : ''}</p>}
    </>}
    <div className="fx-bar">
      {v.status === 'done' && <button type="button" className="fx-primary" disabled={applied} onClick={onApply}>{applied ? '已写入稿子' : '用这一版'}</button>}
      {v.status === 'done' && <button type="button" aria-expanded={fusing} onClick={() => setFusing(f => !f)}>以此为底再融合</button>}
      {v.status !== 'running' && <button type="button" onClick={onAgain}>再来一版</button>}
    </div>
    {fusing && <div className="fx-follow">
      <input value={ask} autoFocus placeholder="例:B 的结构 + A 的第一句;保留原文最后一句" aria-label="融合要求" onChange={e => setAsk(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && ask.trim()) { onFuse(ask.trim()); setAsk(''); setFusing(false); } }}/>
      <button type="button" disabled={!ask.trim()} onClick={() => { onFuse(ask.trim()); setAsk(''); setFusing(false); }}>融合</button>
    </div>}
  </Card>;
}

function Diagnosis({ d, craft, agentName }: { d: NonNullable<Comparison['diagnosis']>; craft: CraftRule[]; agentName: (agent: string) => string }) {
  return <section className="fx-diag">
    <h3>按范文诊断{d.level ? ` · ${LEVEL_ZH[d.level]}层` : ''} <span className="fx-meta">{agentName(d.agent)}{d.model ? ` · ${d.model}` : ''}</span></h3>
    {d.status === 'running' && <p className="fx-lbl"><span className="fx-spin" aria-hidden/>正在对照范文和写作规则检查…</p>}
    {d.status === 'failed' && <p className="fx-why fx-card-err">{d.error}</p>}
    {d.items && !d.items.length && <p className="fx-meta">没有发现问题。</p>}
    {d.items && d.items.length > 0 && <ol className="fx-diag-list">{d.items.map((f, i) => {
      const rule = craft.find(r => r.id === f.rule_id);
      return <li key={i}>
        <q>{f.quote}</q>
        {rule ? <details className="fx-rule"><summary>{rule.id} {rule.name_zh}</summary>
          <p>{rule.rule}</p><p className="fx-meta">检查:{rule.check}</p>
          {rule.good && <p className="fx-meta">好的写法:{rule.good}</p>}
          <p>{rule.source.map(u => /^https?:\/\//.test(u) ? <a key={u} href={u} target="_blank" rel="noreferrer">{new URL(u).hostname}</a> : <span key={u} className="fx-meta">{u}</span>)}</p>
        </details> : <span className="fx-rule-id">{f.rule_id === 'NUM' ? '数字写法' : f.rule_id}</span>}
        <p>{f.problem_zh}</p>
        <p className="fx-ai-fix">改法:{f.fix_zh}</p>
        {f.exemplar && <p className="fx-meta">范文:{f.exemplar}</p>}
      </li>;
    })}</ol>}
  </section>;
}
