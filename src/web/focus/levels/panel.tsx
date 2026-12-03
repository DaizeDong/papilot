import './levels.css';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { detectGenre, type Doc } from './doc.ts';
import { toReadable } from '../deai/plain.ts';
const squash = (t: string) => t.replace(/\s+/g, ' ').trim();
import { runLevels, scoreWithModel, type DeaiRules, type Report } from './engine.ts';
import { PROFILES, type Finding, type LevelId, type LevelRule, type LevelsData, type ProfileChoice, type ProfileId, type Severity } from './types.ts';

/* The writing check ("写作体检"): the five levels as tabs, each with its
 * score, principles and code-detector findings that jump to the paragraph;
 * story and framework also show the whole-paper view. */

/** A model diagnosis of one level over the whole paper, kept in the focus state. */
export interface LevelDiagnosis { status: 'running' | 'done' | 'failed'; items?: { quote: string; rule_id: string; problem_zh: string; fix_zh: string }[]; error?: string; agent: string; model: string; at: number;
  /** Set when the picked model failed and another one ran the diagnosis. */
  note?: string }

const SEV: Record<Severity, string> = { high: '高', medium: '中', low: '低' };
const ROLE_ZH: Record<string, string> = { abstract: '摘要', summary: '摘要框', intro: '引言', method: '方法', setup: '实验设置', results: '结果', discussion: '讨论', limitations: '局限', related: '相关工作', conclusion: '结论', other: '其他' };
const tone = (score: number) => score >= 80 ? 'ok' : score >= 60 ? 'mid' : 'low';

export function CheckupPanel({ onClose, doc, data, rules, profile, onProfile, onJump, diagnoses, onDiagnose, agentName, diagnosers = [], diagnoser = '', onDiagnoser, initialTab = 'story' }: {
  onClose: () => void; doc: Doc | null; data: LevelsData | null; rules: DeaiRules | null; profile: ProfileChoice; onProfile: (p: ProfileChoice) => void;
  onJump: (key: string) => void; diagnoses: Partial<Record<LevelId, LevelDiagnosis>>; onDiagnose: (level: LevelId) => void; agentName: (agent: string) => string; initialTab?: LevelId;
  /** Who can run the whole-paper diagnosis (Gemini 4 first when listed, then Claude) and the current pick. */
  diagnosers?: { id: string; label: string }[]; diagnoser?: string; onDiagnoser?: (id: string) => void;
}) {
  const [tab, setTab] = useState<LevelId>(initialTab);
  // The paper as written, whitespace folded, for telling whether a model finding still quotes the current text.
  const source = useMemo(() => doc ? squash([doc.title, ...doc.paras.map(p => p.src), ...doc.floats.map(f => `${f.caption} ${f.note || ''}`)].join(' ')) : '', [doc]);
  const guess = useMemo(() => doc ? detectGenre(doc) : null, [doc]);
  const genre: ProfileId = profile === 'auto' ? guess?.profile || 'benchmark-report' : profile;
  const report = useMemo<Report | null>(() => doc && data && rules ? runLevels(data, rules, doc, genre) : null, [doc, data, rules, genre]);
  const id = useId(), tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const levels = data?.levels || [];
  // Arrow keys move between tabs and selection follows focus.
  const onKey = (e: KeyboardEvent, i: number) => {
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? levels.length - 1 : -2;
    if (next === -2) return;
    e.preventDefault();
    const k = (next + levels.length) % levels.length;
    setTab(levels[k].id); tabs.current[k]?.focus();
  };
  const level = levels.find(l => l.id === tab), lr = report?.levels.find(l => l.id === tab);
  // The score with a finished model diagnosis folded in, next to the code-only score.
  const withModel = (id: LevelId) => { const d = diagnoses[id], l = levels.find(x => x.id === id), r = report?.levels.find(x => x.id === id);
    return d?.status === 'done' && d.items && l && r && doc ? scoreWithModel(r.findings, d.items, l, doc.words) : undefined; };
  return <>
    {!report || !level || !lr ? <p className="fx-meta">{doc ? '正在读取规则…' : '先打开一篇论文。'}</p> : <>
      <div className="fx-bar fx-lv-top">
        <label className="fx-meta" title={`按这类论文的篇幅和写法评分${guess ? `;自动识别依据:${guess.signals.join('、')}` : ''}`}>按哪类论文评分 <select value={profile} onChange={e => onProfile(e.target.value as ProfileChoice)}>
          <option value="auto">自动识别{guess ? `(${PROFILES.find(p => p.id === guess.profile)?.name_zh})` : ''}</option>
          {PROFILES.map(p => <option key={p.id} value={p.id}>{p.name_zh}</option>)}</select></label>
        <span className="fx-meta">代码检测 {report.levels.reduce((n, l) => n + l.findings.length, 0)} 处 · 只看正文(摘要到参考文献前) · 模型才能判断的检查在「模型诊断」里</span>
      </div>
      <div className="fx-lv-tabs" role="tablist" aria-label="写作层级">
        {levels.map((l, i) => { const r = report.levels.find(x => x.id === l.id)!;
          return <button key={l.id} ref={el => { tabs.current[i] = el; }} type="button" role="tab" id={`${id}-${l.id}`} aria-selected={tab === l.id} tabIndex={tab === l.id ? 0 : -1}
            onClick={() => setTab(l.id)} onKeyDown={e => onKey(e, i)}>
            <span>{l.name_zh}</span><span className={`fx-lv-score fx-lv-${tone(r.score)}`} title="代码分">{r.score}</span>{withModel(l.id) !== undefined && <span className={`fx-lv-score fx-lv-${tone(withModel(l.id)!)}`} title="含模型诊断">{withModel(l.id)}</span>}<span className="fx-meta">{r.findings.length} 处</span>
          </button>; })}
      </div>
      <div role="tabpanel" aria-labelledby={`${id}-${tab}`} className="fx-lv-panel">
        <details className="fx-lv-principles"><summary>看这一层的写作原则</summary><p>{level.principles_zh}</p></details>
        {tab === 'story' && <StoryView report={report}/>}
        {tab === 'framework' && <FrameworkView report={report} profile={genre}/>}
        <p className="fx-meta">代码分 {lr.score}{withModel(tab) !== undefined ? ` · 含模型诊断 ${withModel(tab)}(模型诊断的发现按规则严重度计入)` : ' · 做过模型诊断后显示「含模型诊断」分'}{lr.findings.some(f => f.cap !== undefined) ? ` · 缺少必备章节,这一层封顶 ${Math.min(...lr.findings.map(f => f.cap ?? 100))}` : ''}</p>
        <ModelBlock source={source} macros={doc?.macros || {}} level={tab} diagnosis={diagnoses[tab]} rules={level.rules} onDiagnose={() => onDiagnose(tab)} agentName={agentName} diagnosers={diagnosers} diagnoser={diagnoser} onDiagnoser={onDiagnoser}/>
        <Findings findings={lr.findings} rules={level.rules} onJump={key => { onClose(); onJump(key); }}/>
      </div>
    </>}
  </>;
}

function StoryView({ report }: { report: Report }) {
  return <section className="fx-lv-whole" aria-label="全文主张">
    <h3>中心主张四处是否一致</h3>
    <p className="fx-meta">和摘要主张句的实词重合度,低于 0.15 会报 N1;只作提示,一致与否最终由模型诊断判断。</p>
    <dl className="fx-lv-units">{report.story.map(u => <div key={u.name}>
      <dt>{u.name}{u.overlap !== undefined && <span className="fx-meta"> · 重合 {u.overlap}</span>}</dt>
      <dd>{u.display || u.text || <span className="fx-meta">(没找到)</span>}</dd>
    </div>)}</dl>
  </section>;
}

function FrameworkView({ report, profile }: { report: Report; profile: ProfileId }) {
  const max = Math.max(50, ...report.shares.map(s => Math.max(s.share, s.range?.[1] ?? 0))) + 5;
  const out = (s: Report['shares'][number]) => s.range && (s.share > s.range[1] + 5 || s.share < s.range[0] - 5 || (s.range[1] === 0 && s.share > 0));
  return <section className="fx-lv-whole" aria-label="章节篇幅">
    <h3>章节篇幅 · 对照{PROFILES.find(p => p.id === profile)?.name_zh}{report.shares.some(s => s.range) ? '' : '(这一文体没有篇幅参照,只看分布)'}</h3>
    <p className="fx-meta">正文 {report.total.toLocaleString()} 个字符{report.totalRange ? `(同类 ${report.totalRange[0].toLocaleString()}–${report.totalRange[1].toLocaleString()})` : ''} · 正文图表 {report.floats} 个{report.floatRange ? `(同类 ${report.floatRange[0]}–${report.floatRange[1]})` : ''}。浅色带是同类参考论文的范围,超出 5 个百分点标红。</p>
    <ul className="fx-lv-chart">{report.shares.map(s => <li key={s.role}>
      <span className="fx-lv-role" title={s.title}>{ROLE_ZH[s.role] || s.role}</span>
      <span className="fx-lv-track">
        {s.range && <span className="fx-lv-band" style={{ left: `${100 * s.range[0] / max}%`, width: `${Math.max(0.6, 100 * (s.range[1] - s.range[0]) / max)}%` }}/>}
        <span className={out(s) ? 'fx-lv-bar fx-lv-bar-out' : 'fx-lv-bar'} style={{ width: `${100 * s.share / max}%` }}/>
      </span>
      <span className="fx-lv-val">{s.share}%<span className="fx-meta">{s.range ? ` / ${s.range[0]}–${s.range[1]}` : ''}</span></span>
    </li>)}</ul>
  </section>;
}

function ModelBlock({ source, macros, level, diagnosis, rules, onDiagnose, agentName, diagnosers = [], diagnoser = '', onDiagnoser }: { source: string; macros: Record<string, string>; level: LevelId; diagnosis?: LevelDiagnosis; rules: LevelRule[]; onDiagnose: () => void; agentName: (a: string) => string;
  diagnosers?: { id: string; label: string }[]; diagnoser?: string; onDiagnoser?: (id: string) => void }) {
  const stale = source && diagnosis?.items ? diagnosis.items.filter(f => !source.includes(squash(f.quote))).length : 0;
  // Every level can be diagnosed over the whole paper; the paragraph, narration and wording levels can also be diagnosed on a
  // selected passage from the bottom bar.
  return <section className="fx-lv-model">
    <div className="fx-bar"><button type="button" disabled={diagnosis?.status === 'running' || !diagnosers.length} title="把全文交给模型,找出代码检测看不出的这一层问题" onClick={onDiagnose}>{diagnosis?.status === 'running' ? '模型诊断中…' : diagnosis ? '重新让模型诊断' : '让模型诊断这一层(全文)'}</button>
      {diagnosers.length > 0 && <label className="fx-meta" title="全文模型诊断用哪个模型">诊断模型 <select value={diagnoser} onChange={e => onDiagnoser?.(e.target.value)}>{diagnosers.map(d => <option key={d.id} value={d.id}>{d.label}</option>)}</select></label>}
      {!diagnosers.length && <span className="fx-meta">没有可用的诊断模型:连接 Papilot Writer(Gemini 4)或 Claude。</span>}
      {diagnosis && <span className="fx-meta">{agentName(diagnosis.agent)}{diagnosis.model ? ` · ${diagnosis.model}` : ''} · {new Date(diagnosis.at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>}</div>
    {level !== 'story' && level !== 'framework' && <p className="fx-meta fx-lv-hint">也可以只诊断一段:勾选段落,在底部选「{level === 'paragraph' ? '段落' : level === 'narration' ? '叙述' : '用词'}」层,再点「诊断问题」或「改写这几段」。</p>}
    {diagnosis?.note && <p className="fx-meta">实际用的模型:{agentName(diagnosis.agent)}{diagnosis.model ? ` · ${diagnosis.model}` : ''}。{diagnosis.note}。</p>}
    {diagnosis?.status === 'failed' && <p className="fx-why fx-card-err">{diagnosis.error}</p>}
    {stale > 0 && <p className="fx-meta fx-lv-stale">有 {stale} 条引文在当前稿里找不到:诊断之后原文可能改过,这些条目可能已过时,可以重新诊断。</p>}
    {diagnosis?.items && <ol className="fx-diag-list">{diagnosis.items.map((f, i) => { const r = rules.find(x => x.id === f.rule_id), gone = source && !source.includes(squash(f.quote));
      return <li key={i} className={gone ? 'fx-lv-gone' : undefined}>{gone && <span className="fx-meta">[原文已改,可能过时] </span>}<q>{toReadable(f.quote, macros)}</q><span className="fx-rule-id">{f.rule_id}{r ? ` ${r.name_zh}` : ''}</span><p>{f.problem_zh}</p><p className="fx-ai-fix">改法:{f.fix_zh}</p></li>; })}</ol>}
  </section>;
}

function Findings({ findings, rules, onJump }: { findings: Finding[]; rules: LevelRule[]; onJump: (key: string) => void }) {
  const groups = useMemo(() => {
    const by = new Map<string, Finding[]>();
    for (const f of findings) by.set(f.rule_id, [...(by.get(f.rule_id) || []), f]);
    const rank = (s: Severity) => s === 'high' ? 0 : s === 'medium' ? 1 : 2;
    return [...by.entries()].map(([id, list]) => ({ rule: rules.find(r => r.id === id), id, list }))
      .sort((a, b) => rank(a.list[0].severity) - rank(b.list[0].severity) || b.list.length - a.list.length);
  }, [findings, rules]);
  const [all, setAll] = useState<Record<string, boolean>>({});
  useEffect(() => setAll({}), [findings]);
  if (!findings.length) return <p className="fx-meta">代码检测没有发现这一层的问题。</p>;
  return <section className="fx-lv-findings">
    <h3>代码检测到的问题 <span className="fx-meta">{groups.length} 条规则 · {findings.length} 处</span></h3>
    {groups.map(g => <details key={g.id} className="fx-lv-group" open={groups.length <= 4}>
      <summary><span className={`fx-lv-sev fx-lv-sev-${g.list[0].severity}`}>{SEV[g.list[0].severity]}</span><b>{g.id}</b> {g.rule?.name_zh || ''}<span className="fx-meta"> · {g.list.length} 处</span></summary>
      {g.rule && <details className="fx-rule"><summary>看规则说明</summary><p>{g.rule.rule}</p><p className="fx-meta">检查:{g.rule.check}</p>
        {g.rule.bad && <p className="fx-meta">反例:{g.rule.bad}</p>}{g.rule.good && <p className="fx-meta">正例:{g.rule.good}</p>}</details>}
      <ol className="fx-lv-list">{(all[g.id] ? g.list : g.list.slice(0, 8)).map((f, i) => <li key={i}>
        <div className="fx-lv-where"><span className="fx-meta">{f.section}</span>{f.paragraph && <button type="button" className="fx-mini" title="关闭体检,滚动到这一段" onClick={() => onJump(f.paragraph!)}>跳到这段</button>}</div>
        <code className="fx-lv-quote">{f.quote}</code>
        <p>{f.problem_zh}</p><p className="fx-ai-fix">改法:{f.fix_zh}</p>
      </li>)}</ol>
      {g.list.length > 8 && !all[g.id] && <button type="button" className="fx-mini" onClick={() => setAll({ ...all, [g.id]: true })}>展开其余 {g.list.length - 8} 处</button>}
    </details>)}
  </section>;
}
