import './style.css';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { renderLatex } from '../latex.ts';
import { codeTerms, toPlain, toReadable, words } from '../deai/plain.ts';
import { compare } from '../deai/fidelity.ts';
import { useAnalyzer, FidelityNote, tone } from '../deai/panel.tsx';
import { DEFAULT_STRATEGIES, passageFindings, type Comparison, type CraftRule, type Exemplar, type StyleData, type Strategy, type Variant } from './method.ts';

const LEVEL_ZH: Record<string, string> = { story: '故事', framework: '框架', paragraph: '段落', narration: '叙述', wording: '用词' };

/* The focus view's shared pieces (modal, drawer, menu, tabs) and its style
 * tools: the paper brief, the exemplar library, the rewrite versions, the
 * selection bar and the side-by-side comparison. */

/** A native modal dialog; Esc and the close button both end in onClose. A drawer
 *  slides in from the right and also closes on a click outside it. */
export function Modal({ open, onClose, title, wide, drawer, children }: { open: boolean; onClose: () => void; title: ReactNode; wide?: boolean; drawer?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); else if (!open && d.open) d.close(); }, [open]);
  const outside = (e: MouseEvent<HTMLDialogElement>) => {
    const d = ref.current, r = d?.getBoundingClientRect();
    if (drawer && d && r && e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) d.close();
  };
  return <dialog ref={ref} className={drawer ? 'fx-dlg fx-drawer' : wide ? 'fx-dlg fx-dlg-wide' : 'fx-dlg'} aria-labelledby={id} onClose={onClose} onClick={outside}>
    <div className="fx-dlg-head"><h2 id={id}>{title}</h2><button type="button" aria-label="关闭" title="关闭(Esc)" onClick={() => ref.current?.close()}>×</button></div>
    {open && children}
  </dialog>;
}

/** Tabs with arrow-key movement; selection follows focus. The panel is the caller's, with id `${idBase}-panel`. */
export function TabList<T extends string>({ label, tabs, value, onChange, idBase }: {
  label: string; tabs: { id: T; label: ReactNode; title?: string }[]; value: T; onChange: (id: T) => void; idBase: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent, i: number) => {
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -2;
    if (next === -2) return;
    e.preventDefault();
    const k = (next + tabs.length) % tabs.length;
    onChange(tabs[k].id); refs.current[k]?.focus();
  };
  return <div className="fx-tabs" role="tablist" aria-label={label}>
    {tabs.map((t, i) => <button key={t.id} ref={el => { refs.current[i] = el; }} type="button" role="tab" id={`${idBase}-${t.id}`} aria-controls={`${idBase}-panel`}
      aria-selected={value === t.id} tabIndex={value === t.id ? 0 : -1} title={t.title} onClick={() => onChange(t.id)} onKeyDown={e => onKey(e, i)}>{t.label}</button>)}
  </div>;
}

export interface MenuItem { label: string; title: string; onSelect?: () => void; href?: string; disabled?: boolean }
/** A button that opens a list of commands: arrow keys, Home and End move, Esc closes and returns to the button. */
export function Menu({ label, title, items }: { label: string; title: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const id = useId(), root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), enter = useRef(false);
  const list = () => [...(root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') || [])];
  useEffect(() => {
    if (!open) return;
    // Only a keyboard open moves focus into the menu.
    if (enter.current) { list()[0]?.focus(); enter.current = false; }
    const away = (e: Event) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', away); document.addEventListener('focusin', away);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('focusin', away); };
  }, [open]);
  const close = () => { setOpen(false); trigger.current?.focus(); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === 'Tab') { setOpen(false); return; }
    const items = list(), at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? (at < 0 ? items.length - 1 : at - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : null;
    if (next === null || !items.length) return;
    e.preventDefault(); items[(next + items.length) % items.length].focus();
  };
  return <div className="fx-menu" ref={root} onKeyDown={open ? onKey : undefined}>
    <button ref={trigger} type="button" id={id} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? `${id}-menu` : undefined} title={title}
      onClick={e => { enter.current = e.detail === 0; setOpen(o => !o); }}
      onKeyDown={e => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); enter.current = true; setOpen(true); } }}>{label}<span className="fx-caret" aria-hidden>▾</span></button>
    {open && <div className="fx-menu-list" role="menu" id={`${id}-menu`} aria-labelledby={id}>
      {items.map(item => item.href
        ? <a key={item.label} role="menuitem" tabIndex={-1} href={item.href} title={item.title}>{item.label}</a>
        : <button key={item.label} type="button" role="menuitem" tabIndex={-1} aria-disabled={item.disabled || undefined} title={item.title}
          onClick={() => { if (item.disabled) return; close(); item.onSelect?.(); }}>{item.label}</button>)}
    </div>}
  </div>;
}

/** The paper brief, saved as it is typed. */
export function BriefEditor({ brief, onSave }: { brief: string; onSave: (text: string) => void }) {
  const [draft, setDraft] = useState(brief);
  return <section className="fx-set">
    <p className="fx-why">用几句话写下论文的故事线:中心主张、为什么难、你的洞见、最强的证据、全文固定的叫法。写一次就行。生成梗概、改写、诊断和去 AI 痕迹时,agent 都会把它当成不能违背的约束。</p>
    <textarea className="fx-brief" value={draft} rows={12} aria-label="论文主线" onChange={e => { setDraft(e.target.value); onSave(e.target.value.trim()); }}
      placeholder="例:中心主张是……;大家原以为……,其实……;我们的洞见是……;最强的证据是……;全文固定叫法:……"/>
    <span className="fx-meta">{draft.trim().length} 字 · 边写边自动保存</span>
  </section>;
}

/** The exemplar library: award papers whose style the rewrites and diagnoses follow; up to three are pinned. */
export function ExemplarList({ data, anchors, onAnchors, auto }: { data: StyleData | null; anchors: string[]; onAnchors: (ids: string[]) => void; auto: Exemplar[] }) {
  const [tag, setTag] = useState('');
  const list = (data?.exemplars || []).filter(e => !tag || e.tags.includes(tag));
  const used = new Set(data?.tags.filter(t => data.exemplars.some(e => e.tags.includes(t))));
  return <section className="fx-set">
    <p className="fx-why">{data?.exemplars.filter(e => !e.contrast).length ?? 0} 篇顶会获奖论文,摘要是 arXiv 原文。最多选 3 篇作为风格参照:改写和诊断时,agent 会拿它们的摘要和引言步骤来对照你的文字。
      {anchors.length ? '' : auto.length ? ` 现在没选,会自动用最接近的:${auto.map(e => e.title).join(';')}。` : ''}</p>
    <div className="fx-bar fx-ex-filter" role="group" aria-label="按主题筛选范文">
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
            title={pinned ? '不再用这篇作风格参照' : anchors.length >= 3 ? '最多选 3 篇,先取消一篇' : '改写和诊断时对照这篇的写法'}
            onClick={() => onAnchors(pinned ? anchors.filter(id => id !== e.id) : [...anchors, e.id])}>{pinned ? '取消参照' : '设为风格参照'}</button>}
        </div>
        <div className="fx-ex-tags">{e.tags.map(t => <span key={t}>{t}</span>)}<span className="fx-meta">摘要 {e.counts.abstract_numbers} 个数字 · 引言 {e.counts.intro_paragraphs} 段 {e.counts.intro_numbers} 个数字</span></div>
        <details>
          <summary>看摘要、引言步骤和实验组织</summary>
          <p className="fx-text fx-ex-abs">{e.abstract}</p>
          <h3>引言步骤</h3><ol>{e.intro_moves.map((m, i) => <li key={i}>{m}</li>)}</ol>
          <h3>实验组织</h3><p>{e.experiments.organization}</p>
          <ul className="fx-ex-outline">{e.experiments.outline.map((o, i) => <li key={i} className={'fx-ex-' + o.level}>{o.title}</li>)}</ul>
          <a href={e.url} target="_blank" rel="noreferrer">打开 arXiv 页面</a>
        </details>
      </li>;
    })}</ul>
  </section>;
}

/** The versions one rewrite produces: each has its agent, model and instruction. */
export function StrategyEditor({ strategies, onChange, connected, agentName, models }: {
  strategies: Strategy[]; onChange: (next: Strategy[]) => void; connected: (agent: string) => boolean; agentName: (agent: string) => string; models: (agent: string) => string[];
}) {
  const id = useId();
  const set = (i: number, patch: Partial<Strategy>) => onChange(strategies.map((s, k) => k === i ? { ...s, ...patch } : s));
  const agents = [...new Set([...strategies.map(s => s.agent), 'claude', 'codex', 'papilot'])];
  return <section className="fx-set fx-strats">
    <p className="fx-why">选中段落后点底部「改写这几段」,每个启用的版本并行生成一版,放在一起对比。每个版本写明用哪个 agent、哪个模型、怎么改;agent 没连接的版本会跳过。</p>
    {strategies.map((s, i) => <fieldset key={s.id} className="fx-strat">
      <div className="fx-bar">
        <label className="fx-pick" title="关掉后改写时不生成这一版"><input type="checkbox" checked={s.on} onChange={e => set(i, { on: e.target.checked })}/>启用</label>
        <input value={s.name} aria-label="版本名称" title="版本名称,显示在对比卡片上" onChange={e => set(i, { name: e.target.value })}/>
        <select aria-label="用哪个 agent" title="生成这一版的 agent" value={s.agent} onChange={e => set(i, { agent: e.target.value, model: '' })}>
          {agents.map(a => <option key={a} value={a}>{agentName(a)}{connected(a) ? '' : '(未连接)'}</option>)}
        </select>
        <input list={`${id}-${i}`} value={s.model} placeholder="默认模型" aria-label="用哪个模型" title="留空用这个 agent 的默认模型" onChange={e => set(i, { model: e.target.value })}/>
        <datalist id={`${id}-${i}`}>{models(s.agent).map(m => <option key={m} value={m}/>)}</datalist>
        <button type="button" className="fx-mini" title="删掉这个版本" onClick={() => onChange(strategies.filter((_, k) => k !== i))}>删除版本</button>
      </div>
      <textarea value={s.how} rows={2} aria-label="这一版怎么改" placeholder="这一版怎么改(写给 agent 的要求)" onChange={e => set(i, { how: e.target.value })}/>
    </fieldset>)}
    <div className="fx-bar">
      <button type="button" title="再加一个并行生成的版本" onClick={() => onChange([...strategies, { id: crypto.randomUUID().slice(0, 8), name: '新版本', agent: 'claude', model: '', how: '', on: true }])}>添加版本</button>
      <button type="button" title="换回内置的三个版本" onClick={() => onChange(DEFAULT_STRATEGIES)}>恢复默认版本</button>
    </div>
  </section>;
}

/** The bar that appears once paragraphs are selected: one rewrite, with diagnosis and AI enhancement beside it. */
export function SelectionBar({ first, last, count, versions, onRewrite, onDiagnose, onEnhance, onClear, children }: {
  first: number; last: number; count: number; versions: number; onRewrite: () => void; onDiagnose: () => void; onEnhance: () => void; onClear: () => void; children: ReactNode;
}) {
  return <div className="fx-selbar" role="region" aria-label="选中的段落">
    <span>已选 <b>{count}</b> 段(¶{first}{last !== first ? `–¶${last}` : ''})</span>
    {children}
    <button type="button" className="fx-primary" disabled={!versions} onClick={onRewrite}
      title={versions ? `并行生成 ${versions} 个改写版本,打开对比后挑一版写入稿子。版本在「设置 → 改写版本」里调整。` : '没有启用的改写版本,到「设置 → 改写版本」里启用一个'}>改写这几段{versions ? ` · ${versions} 个版本` : ''}</button>
    <button type="button" onClick={onDiagnose} title="对照风格范文和写作规则,列出这几段的问题和改法,不改原文">诊断问题</button>
    <button type="button" onClick={onEnhance} title="用 AI 检测器给这几段打分,再只改最像机器写的几句">AI 检测与增强</button>
    <button type="button" className="fx-mini" onClick={onClear} title="取消选中所有段落">取消选择</button>
  </div>;
}

type Analyzer = NonNullable<ReturnType<typeof useAnalyzer>>;
// A passage of several paragraphs scores as the word-weighted mean of its paragraphs.
function scoreOf(analyzer: Analyzer | null, latex: string, macros: Record<string, string>) {
  if (!analyzer) return undefined;
  const code = { glossary: codeTerms(latex) }, parts = latex.split(/\n\s*\n/).map(p => toPlain(p, macros)).filter(p => words(p).length >= 8);
  const n = parts.reduce((s, p) => s + words(p).length, 0);
  return n ? Math.round(parts.reduce((s, p) => s + analyzer.analyze(p, code).score * words(p).length, 0) / n) : 0;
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
  const range = c ? `¶${c.range[0]}${c.range[1] !== c.range[0] ? `–¶${c.range[1]}` : ''}` : '';
  return <Modal open={open} onClose={onClose} title={!c ? '改写版本对比' : c.variants.length ? `改写版本对比 · ${range}` : `诊断问题 · ${range}`} wide>
    {!c ? <p className="fx-meta">还没有改写版本。在正文里勾选「选中」,再点底部的「改写这几段」。</p> : <>
      <div className="fx-bar fx-cmp-top">
        {list.length > 1 && <select aria-label="切换到之前的改写" title="最近 5 次改写,按时间排列" value={c.id} onChange={e => setCurrent(e.target.value)}>
          {list.map(x => <option key={x.id} value={x.id}>{new Date(x.at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · ¶{x.range[0]}{x.range[1] !== x.range[0] ? `–¶${x.range[1]}` : ''}</option>)}
        </select>}
        <span className="fx-meta">{c.file}:{c.line} · {c.sections.join(' / ')} · 风格锚点:{anchors?.length ? anchors.map(e => e.title.split(':')[0]).join(';') : '无'}</span>
        <button type="button" disabled={c.diagnosis?.status === 'running'} title="对照风格范文和写作规则,列出原文的问题和改法" onClick={() => onDiagnose(c)}>{c.diagnosis?.status === 'running' ? '诊断中…' : '诊断原文问题'}</button>
      </div>
      <div className="fx-cards">
        <Card label="原文" latex={c.original} macros={macros} labels={labels} score={base}>
          <p className="fx-meta">当前稿子里的这段原文,作为保真核对的基准。</p>
        </Card>
        {c.variants.map(v => <VariantCard key={v.id} c={c} v={v} macros={macros} labels={labels} analyzer={analyzer} base={base} agentName={agentName} data={data}
          onApply={() => onApply(c, v)} onFuse={ask => onFuse(c, v, ask)} onAgain={() => onAgain(c, v)}/>)}
      </div>
      {c.diagnosis && <Diagnosis d={c.diagnosis} craft={data?.craft || []} agentName={agentName} macros={macros}/>}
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
      {v.status === 'done' && <button type="button" className="fx-primary" disabled={applied} title="用这一版替换稿子里的原文" onClick={onApply}>{applied ? '已写入稿子' : '用这一版替换原文'}</button>}
      {v.status === 'done' && <button type="button" aria-expanded={fusing} title="以这一版为底,按你的要求吸收其他版本的长处" onClick={() => setFusing(f => !f)}>以此为底融合</button>}
      {v.status !== 'running' && <button type="button" title="用同样的 agent 和要求重新生成一版" onClick={onAgain}>重新生成</button>}
    </div>
    {fusing && <div className="fx-follow">
      <input value={ask} autoFocus placeholder="例:B 的结构 + A 的第一句;保留原文最后一句" aria-label="融合要求" onChange={e => setAsk(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && ask.trim()) { onFuse(ask.trim()); setAsk(''); setFusing(false); } }}/>
      <button type="button" disabled={!ask.trim()} onClick={() => { onFuse(ask.trim()); setAsk(''); setFusing(false); }}>生成融合版</button>
    </div>}
  </Card>;
}

function Diagnosis({ d, craft, agentName, macros }: { d: NonNullable<Comparison['diagnosis']>; craft: CraftRule[]; agentName: (agent: string) => string; macros: Record<string, string> }) {
  return <section className="fx-diag">
    <h3>问题诊断{d.level ? ` · ${LEVEL_ZH[d.level]}层` : ''} <span className="fx-meta">{agentName(d.agent)}{d.model ? ` · ${d.model}` : ''}</span></h3>
    {d.status === 'running' && <p className="fx-lbl"><span className="fx-spin" aria-hidden/>正在对照范文和写作规则检查…</p>}
    {d.status === 'failed' && <p className="fx-why fx-card-err">{d.error}</p>}
    {d.items && !d.items.length && <p className="fx-meta">没有发现问题。</p>}
    {d.items && d.items.length > 0 && <ol className="fx-diag-list">{d.items.map((f, i) => {
      const rule = craft.find(r => r.id === f.rule_id);
      return <li key={i}>
        <q>{toReadable(f.quote, macros)}</q>
        {rule ? <details className="fx-rule"><summary title="展开规则说明">{rule.id} {rule.name_zh}</summary>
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
