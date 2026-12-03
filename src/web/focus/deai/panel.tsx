import { useEffect, useRef, useState } from 'react';
import type { Analysis, Hit } from './analyzer.ts';
import type { Fidelity } from './fidelity.ts';

/* The focus view's AI-trace pieces: the per-row findings, the paper-wide
 * header, the rewrite checklist, read-aloud and the fidelity note. The
 * analyzer and its word lists load only when the check is first used. */

type Analyzer = typeof import('./analyzer.ts');
let loading: Promise<Analyzer> | null = null;
export function useAnalyzer(enabled: boolean) {
  const [mod, setMod] = useState<Analyzer | null>(null);
  useEffect(() => {
    if (!enabled || mod) return;
    let stop = false;
    (loading ||= import('./analyzer.ts')).then(m => { if (!stop) setMod(m); }, () => { loading = null; });
    return () => { stop = true; };
  }, [enabled, mod]);
  return mod;
}

export interface ValeAlert { line: number; span: [number, number]; message: string; severity: string; check: string; match: string }

export const tone = (score: number) => score < 20 ? 0 : score < 40 ? 1 : score < 65 ? 2 : 3;
export const shown = (hits: Hit[], n = 5) => {
  // Text findings first in weight order, with at most two rhythm metrics among them.
  let metrics = 0;
  return hits.filter(h => h.kind !== 'metric' || ++metrics <= 2).slice(0, n);
};

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
/** Wraps the first occurrence of each snippet in the rendered paragraph's text (not its tags) in a <mark>. */
export function markSnippets(html: string, snippets: string[]) {
  for (const snippet of snippets) {
    const needle = escapeHtml(snippet.trim()).toLowerCase();
    if (needle.length < 3) continue;
    const parts = html.split(/(<[^>]+>)/);
    let inMark = false;
    for (let i = 0; i < parts.length; i++) {
      if (parts[i].startsWith('<')) { if (/^<mark\b/.test(parts[i])) inMark = true; else if (parts[i] === '</mark>') inMark = false; continue; }
      const at = inMark ? -1 : parts[i].toLowerCase().indexOf(needle);
      if (at < 0) continue;
      parts[i] = `${parts[i].slice(0, at)}<mark class="fx-ai-mark">${parts[i].slice(at, at + needle.length)}</mark>${parts[i].slice(at + needle.length)}`;
      break;
    }
    html = parts.join('');
  }
  return html;
}

/** The rewrite task's instructions: every finding with its fix, then the fidelity rules. */
export function deaiInstructions(p: { file: string; line: number; src: string }, a: Analysis, note: string) {
  const findings = a.hits.map((h, i) => `${i + 1}. ${h.name_zh}${h.snippet ? ` "${h.snippet}"` : ''}: ${h.why_zh} Fix: ${h.fix_zh}`).join('\n');
  return `Revise one paragraph of this paper, in ${p.file}, starting at line ${p.line}, to remove the AI-writing patterns listed below. It is quoted below. Change only this paragraph; leave every other line of every file as it is.
Fidelity rules, which override everything else: never add, drop or change a number; never strengthen a claim (keep suggest, indicate and show as they are, and keep every hedge such as may, might, could and likely); keep every citation, label, reference and macro (such as \\HeldAncAll) exactly as LaTeX; add no new claims, results or content.
Fix each finding the way its note says and leave the other sentences alone unless the rhythm needs it. Vary sentence length, prefer plain verbs to nominalizations, and do not trade one listed pattern for another (no "not X but Y", no sentence-final participle clauses, no lists of three, no Moreover/Notably openers, no em dashes).
In your final reply, say in one or two Chinese sentences what you changed.

Author's note: ${note || 'none'}
AI-trace score: ${a.score}/100. Findings:
${findings || 'none'}

Paragraph:
${p.src}`;
}

/** Reads the paragraph aloud in an English voice; a second press stops it. */
const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;
export function Speak({ text }: { text: () => string }) {
  const [on, setOn] = useState(false), speaking = useRef(false);
  useEffect(() => () => { if (speaking.current) window.speechSynthesis.cancel(); }, []);
  if (!canSpeak) return null;
  const toggle = () => {
    const synth = window.speechSynthesis;
    synth.cancel();
    if (on) { setOn(false); speaking.current = false; return; }
    const u = new SpeechSynthesisUtterance(text());
    u.lang = 'en-US'; u.rate = 1;
    const voice = synth.getVoices().find(v => /^en[-_]US/i.test(v.lang)) || synth.getVoices().find(v => /^en\b/i.test(v.lang));
    if (voice) u.voice = voice;
    u.onend = u.onerror = () => { setOn(false); speaking.current = false; };
    synth.speak(u); setOn(true); speaking.current = true;
  };
  return <button type="button" className="fx-mini" aria-pressed={on} title="用英文语音读出这段,读不顺的句子就该改" onClick={toggle}>{on ? '停止朗读' : '朗读这段'}</button>;
}

/** What only a person can check: shown from the "更多" menu. */
export function ColdRead() {
  return <div className="fx-coldread">
    <p className="fx-why">AI 检查只看得见套路,下面这些只有人能做:</p>
    <ol>
      <li><b>朗读一遍。</b>读不顺、要换气、像播音腔的句子就改;每段都有「朗读这段」按钮。</li>
      <li><b>请同事两分钟复述主线。</b>他复述不出的地方,问题在结构,不在措辞。</li>
      <li><b>每段对应一条贡献。</b>说不出这段在支撑哪条贡献或哪一步论证的,删掉或并入别段。</li>
      <li><b>改完看保真核对。</b>数字没变、结论没加强、引用和标签都在,才写入稿子。</li>
    </ol>
  </div>;
}

/** Paper-wide average and the most frequent patterns; a click jumps through the rows that have it. */
export function DeaiHeader({ items, onJump, onClose }: { items: { key: string; analysis: Analysis }[]; onJump: (key: string) => void; onClose: () => void }) {
  const cursor = useRef<Record<string, number>>({});
  if (!items.length) return <button type="button" className="fx-mini" title="不再在正文里标出 AI 痕迹" onClick={onClose}>关闭 AI 痕迹标注</button>;
  const avg = Math.round(items.reduce((s, x) => s + x.analysis.score, 0) / items.length);
  const counts = new Map<string, { label: string; rows: string[]; n: number }>();
  for (const { key, analysis } of items) for (const h of analysis.hits.filter(x => x.kind !== 'metric')) {
    const id = h.ruleId || h.term || '', c = counts.get(id) || { label: h.name_zh, rows: [], n: 0 };
    c.n++; if (!c.rows.includes(key)) c.rows.push(key); counts.set(id, c);
  }
  const top = [...counts.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 5);
  return <div className="fx-ai-head">
    <span className={`fx-ai-badge fx-ai-${tone(avg)}`} title="全文各段 AI 痕迹分的平均值,只作修改参考,不是作者判定">全文 AI 痕迹 {avg}</span>
    <span className="fx-meta">最常见的套路,点一下依次跳到出现的段落:</span>
    {top.map(([id, c]) => <button key={id} type="button" className="fx-chip" title={`出现在 ${c.rows.length} 段,点击依次跳转`}
      onClick={() => { const i = (cursor.current[id] ?? -1) + 1; cursor.current[id] = i % c.rows.length; onJump(c.rows[i % c.rows.length]); }}>{c.label} ×{c.n}</button>)}
    <button type="button" className="fx-mini" title="不再在正文里标出 AI 痕迹" onClick={onClose}>关闭标注</button>
  </div>;
}

export function DeaiRow({ analysis, vale, agentName, busy, active, onRewrite }: {
  analysis: Analysis; vale?: ValeAlert[]; agentName: string; busy?: string; active: boolean; onRewrite: () => void;
}) {
  const [all, setAll] = useState(false);
  const list = all ? analysis.hits : shown(analysis.hits);
  const off = analysis.metrics.filter(m => m.deviates);
  return <div className="fx-ai">
    <div className="fx-ai-top">
      <span className={`fx-ai-badge fx-ai-${tone(analysis.score)}`} title={`可信度 ${analysis.confidence}(段落太短时偏低)`}>AI 痕迹 {analysis.score}</span>
      {analysis.confidence < 0.6 && <span className="fx-meta">段落较短,仅供参考</span>}
      {analysis.hits.length > 5 && <button type="button" className="fx-mini" onClick={() => setAll(v => !v)}>{all ? '收起' : `展开全部 ${analysis.hits.length} 条`}</button>}
    </div>
    {list.length > 0 && <ul className="fx-ai-list">{list.map((h, i) => <li key={i} title={h.note || h.source}>
      <b>{h.name_zh}</b>{h.snippet && h.kind !== 'lexicon' && <q>{h.snippet}</q>} {h.why_zh} <span className="fx-ai-fix">改法:{h.fix_zh}</span>
    </li>)}</ul>}
    <p className="fx-ai-metrics">{analysis.metrics.filter(m => m.value !== null && (m.deviates || ['sent_len_sd', 'hedge_rate', 'mean_word_length'].includes(m.id))).map(m =>
      <span key={m.id} className={m.deviates ? 'fx-ai-off' : ''} title={`${m.why_zh} 人类范围 ${m.human_range.join('–')}`}>{m.deviates ? '⚠ ' : ''}{m.name_zh} {m.value}</span>)}
      {!off.length && <span>节奏指标都在人类范围内</span>}</p>
    {vale && vale.length > 0 && <ul className="fx-ai-list fx-ai-vale">{vale.map((a, i) => <li key={i}><b>Vale</b> {a.match && <q>{a.match}</q>} {a.message}</li>)}</ul>}
    {!active && analysis.hits.length > 0 && <div className="fx-bar">
      <button type="button" disabled={Boolean(busy)} title="把上面的发现和改法交给 agent,改写这一段去掉 AI 痕迹,改完在下方审阅" onClick={onRewrite}>{busy || '去掉这段的 AI 痕迹'}</button>
      <span className="fx-meta">建议换一个不是起草这段的 agent 或模型来改(当前:{agentName}),同一个模型容易保留自己的套路。</span>
    </div>}
  </div>;
}

export const risky = (f: Fidelity) => f.numbersAdded.length > 0 || f.strengthUps.length > 0;

/** The fidelity check of a finished rewrite, with the AI-trace score before and after. */
export function FidelityNote({ f, scores }: { f: Fidelity; scores?: [number, number] }) {
  const problems: string[] = [];
  const add = (label: string, list: string[]) => { if (list.length) problems.push(`${label}:${list.join('、')}`); };
  add('新增数字', f.numbersAdded); add('删掉的数字', f.numbersRemoved); add('新增宏', f.macrosAdded); add('删掉的宏', f.macrosRemoved);
  add('删掉的引用', f.citesRemoved); add('删掉的标签', f.labelsRemoved); add('删掉的引用编号', f.refsRemoved);
  for (const s of f.strengthUps) problems.push(`结论被加强:${s.before} → ${s.after}`);
  return <div className={f.ok ? 'fx-fid fx-fid-ok' : 'fx-fid fx-fid-bad'}>
    {f.ok ? <b>保真核对通过</b> : <><b>保真核对发现问题</b><ul>{problems.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
    {scores && <span className="fx-fid-score">AI 痕迹 <span className={`fx-ai-badge fx-ai-${tone(scores[0])}`}>{scores[0]}</span> → <span className={`fx-ai-badge fx-ai-${tone(scores[1])}`}>{scores[1]}</span></span>}
  </div>;
}
