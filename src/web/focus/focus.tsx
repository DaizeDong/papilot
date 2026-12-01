import 'katex/dist/katex.min.css';
import './focus.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadSources, paragraphs, renderLatex, wordDiff, parseJson, hashText, type Paragraph } from './latex.ts';

/* The focus view: the paper read paragraph by paragraph, each beside its
 * Chinese summary, the problems found and the author's note, with one agent
 * turn to rewrite it and a word diff to accept or reject. Everything else
 * (tasks, PDF notes, Git, Overleaf) stays in the classic view. */

interface Summary { summary: string; role: string; issues: string[]; fix: string; stale?: boolean }
interface Proposal { latex: string; why: string; at: number }
interface Note { text: string; status: string; proposal?: Proposal; history?: { note: string; latex: string }[] }
interface FocusState { summaries: Record<string, Summary>; notes: Record<string, Note> }
interface Project { id: string; name: string; path: string }
interface Runtime { connected?: boolean; authenticated?: boolean; account?: string; models?: { id: string; name: string; isDefault?: boolean; efforts?: string[] }[] }
interface Choice { agent: string; model: string; effort: string }

const AGENT_NAMES: Record<string, string> = { claude: 'Claude', codex: 'Codex', papilot: 'Papilot Writer', cursor: 'Cursor', copilot: 'Copilot', grok: 'Grok', antigravity: 'Antigravity', kimi: 'Kimi', glm: 'GLM', deepseek: 'DeepSeek', qwen: 'Qwen', opencode: 'OpenCode', pi: 'Pi' };
// Review text quotes LaTeX now and then; show it as words.
const tidy = (s: string) => s.replace(/\\([%$&_#])/g, '$1').replace(/~/g, ' ');
const STATUS: Record<string, string> = { '': '未处理', todo: '待改', agree: '同意建议', done: '已改好' };
const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* a convenience only */ } };

const SUMMARY_RULES = `You help a PhD student understand and revise his own ML paper. For EACH numbered paragraph (LaTeX source; number macros are shown resolved where known) return one JSON object:
- "id": the paragraph number
- "summary": 1 to 2 Chinese sentences saying what the paragraph claims or does, in plain words (技术名词保留英文)
- "role": 4 to 10 Chinese characters naming its role in the argument (如:提出问题、给出证据、定义概念、对比前人、方法步骤、结论)
- "issues": at most 4 short Chinese notes on concrete writing problems: proper nouns or fixed technical terms not in their official form (give the exact word and the fix); report-like writing (settings or numbers listed without a claim, procedural sentences, missing topic sentence, findings not interpreted); unclear terms or repeated content. Empty list if none.
- "fix": one Chinese sentence with the single most useful revision direction, or "" if the paragraph is fine.
Return only a JSON array, no prose. Do not use tools.`;

const REWRITE_RULES = `You revise one paragraph of an ML research paper, given as LaTeX source.
Keep every number, macro (such as \\HeldAncAll), citation command, reference and label exactly as LaTeX, unless the author's note says otherwise. Write concise, forceful, human academic prose, not a report: lead with the claim, then the evidence, and interpret numbers. Sentence case in body text; proper nouns in their official form. No em dashes, no hedging, no defensive phrasing. Change only what the note and the listed problems call for.
Return only JSON: {"latex": "<the revised paragraph as LaTeX source>", "why": "<one or two Chinese sentences on what changed and why>"}. Do not use tools.`;

export function FocusApp() {
  const [token, setToken] = useState('');
  const [projects, setProjects] = useState<Project[]>([]);
  const [runtimes, setRuntimes] = useState<Record<string, Runtime>>({});
  const [projectId, setProjectId] = useState(read('papilot:focus:project') || '');
  const [main, setMain] = useState('');
  const [paras, setParas] = useState<Paragraph[]>([]);
  const [macros, setMacros] = useState<Record<string, string>>({});
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [state, setState] = useState<FocusState>({ summaries: {}, notes: {} });
  const [choice, setChoice] = useState<Choice>(() => { try { return JSON.parse(read('papilot:focus:agent') || ''); } catch { return { agent: 'claude', model: '', effort: '' }; } });
  const [query, setQuery] = useState(''), [onlyIssues, setOnlyIssues] = useState(false), [onlyNotes, setOnlyNotes] = useState(false);
  const [busy, setBusy] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState(''), [loading, setLoading] = useState(true);
  const stateRef = useRef(state); stateRef.current = state;
  const saveTimer = useRef<number>(0);

  const api = useCallback(async <T,>(route: string, body?: unknown): Promise<T> => {
    const response = await fetch(route, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Papilot-Token': token }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`);
    return data as T;
  }, [token]);

  // Workspace: token, papers and connected agents.
  useEffect(() => {
    let stop = false;
    const poll = async () => {
      try {
        const s = await (await fetch('/api/state', { cache: 'no-store' })).json();
        if (stop) return;
        setToken(s.csrf); setProjects(s.projects || []); setRuntimes(s.runtimes || {});
        setProjectId(current => current && (s.projects || []).some((p: Project) => p.id === current) ? current : s.projects?.[0]?.id || '');
      } catch { /* the server is restarting */ }
    };
    void poll(); const timer = window.setInterval(poll, 15000);
    return () => { stop = true; window.clearInterval(timer); };
  }, []);

  const loadPaper = useCallback(async () => {
    if (!projectId || !token) return;
    setLoading(true); setBanner('');
    try {
      write('papilot:focus:project', projectId);
      const manuscript = await api<{ document?: string }>(`/api/projects/${projectId}/manuscript`);
      const doc = manuscript.document || 'main.tex';
      const sources = await loadSources(doc, file => api(`/api/projects/${projectId}/manuscript/source?file=${encodeURIComponent(file)}`));
      setMain(doc); setMacros(sources.macros); setLabels(sources.labels); setParas(paragraphs(doc, sources.files.get(doc) || '', sources.macros));
      setState(await api<FocusState>(`/api/focus/${projectId}/state`));
    } catch (error) { setBanner('读取论文失败:' + (error as Error).message); }
    setLoading(false);
  }, [api, projectId, token]);
  useEffect(() => { void loadPaper(); }, [loadPaper]);

  const persist = useCallback((next: FocusState) => {
    setState(next);
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => { api(`/api/focus/${projectId}/state`, next).catch(error => setBanner('保存失败:' + error.message)); }, 600);
  }, [api, projectId]);
  const patchNote = (key: string, patch: Partial<Note>) => {
    const s = stateRef.current, prev = s.notes[key] || { text: '', status: '' };
    persist({ ...s, notes: { ...s.notes, [key]: { ...prev, ...patch } } });
  };

  const agents = useMemo(() => Object.entries(runtimes).filter(([id, r]) => AGENT_NAMES[id] && r.connected && r.authenticated && r.models?.length), [runtimes]);
  const models = runtimes[choice.agent]?.models || [];
  const pick = (next: Partial<Choice>) => { const c = { ...choice, ...next }; setChoice(c); write('papilot:focus:agent', JSON.stringify(c)); };
  const ask = (instructions: string, prompt: string) => api<{ reply: string; agent: string; model: string | null }>(`/api/focus/${projectId}/ask`,
    { agent: choice.agent, model: choice.model || undefined, effort: choice.effort || undefined, instructions, prompt });

  // Chinese summaries for paragraphs that have none (or whose text changed).
  const summarize = async (only?: Paragraph[]) => {
    const todo = only || paras.filter(p => !state.summaries[p.key] || state.summaries[p.key].stale);
    if (!todo.length) { setBanner('所有段落都已有梗概。'); return; }
    const batches: Paragraph[][] = [];
    for (let i = 0; i < todo.length; i += 10) batches.push(todo.slice(i, i + 10));
    setBusy(b => ({ ...b, summary: `0/${todo.length}` }));
    let done = 0;
    await Promise.all(batches.map(async batch => {
      const prompt = batch.map(p => `[${p.index}] (${p.section}${p.subsection ? ' / ' + p.subsection : ''})\n${p.src}`).join('\n\n');
      try {
        const items = parseJson<{ id: number; summary: string; role: string; issues: string[]; fix: string }[]>((await ask(SUMMARY_RULES, prompt)).reply);
        const s = stateRef.current, summaries = { ...s.summaries };
        for (const item of items) { const p = batch.find(x => x.index === Number(item.id)); if (p) summaries[p.key] = { summary: item.summary, role: item.role, issues: item.issues || [], fix: item.fix || '' }; }
        persist({ ...s, summaries });
      } catch (error) { setBanner('生成梗概时出错:' + (error as Error).message); }
      done += batch.length; setBusy(b => ({ ...b, summary: `${done}/${todo.length}` }));
    }));
    setBusy(b => { const { summary, ...rest } = b; return rest; });
  };

  const rewrite = async (p: Paragraph, follow?: string) => {
    const note = state.notes[p.key] || { text: '', status: '' }, sum = state.summaries[p.key];
    setBusy(b => ({ ...b, [p.key]: '改写中…' }));
    try {
      const previous = follow && note.proposal ? `\n\nYour previous version:\n${note.proposal.latex}\n\nThe author's follow-up: ${follow}` : '';
      const prompt = `Section: ${p.section}${p.subsection ? ' / ' + p.subsection : ''}\nParagraph (LaTeX):\n${p.src}\n\nProblems found: ${sum?.issues.join('; ') || 'none'}\nSuggested direction: ${sum?.fix || 'none'}\nAuthor's note (follow it first): ${note.text || 'none; fix the problems found'}${previous}`;
      const raw = parseJson<Record<string, unknown>>((await ask(REWRITE_RULES, prompt)).reply);
      const latex = [raw.latex, raw.revised, raw.paragraph, raw.text].find(v => typeof v === 'string' && v.trim()) as string | undefined;
      const out = { latex: latex || '', why: String(raw.why ?? raw.explanation ?? raw.reason ?? '') };
      if (!out.latex.trim()) throw new Error('改写为空:' + JSON.stringify(raw).slice(0, 120));
      patchNote(p.key, { proposal: { latex: out.latex.trim(), why: out.why || '', at: Date.now() }, history: [...(note.history || []), ...(follow ? [{ note: follow, latex: note.proposal?.latex || '' }] : [])] });
    } catch (error) { setBanner(`第 ${p.index} 段改写失败:` + (error as Error).message); }
    setBusy(b => { const { [p.key]: _, ...rest } = b; return rest; });
  };

  const accept = async (p: Paragraph) => {
    const note = state.notes[p.key]; if (!note?.proposal) return;
    setBusy(b => ({ ...b, [p.key]: '写入源文件…' }));
    try {
      const source = await api<{ text: string; revision: string }>(`/api/projects/${projectId}/manuscript/source?file=${encodeURIComponent(p.file)}`);
      const parts = source.text.split(p.src);
      if (parts.length !== 2) throw new Error(parts.length < 2 ? '源文件里这段已经变了,请刷新后再试' : '源文件里有重复的同一段,无法定位');
      const text = parts.join(note.proposal.latex);
      await api(`/api/projects/${projectId}/manuscript/source`, { id: crypto.randomUUID(), file: p.file, text, revision: source.revision });
      // The note and summary follow the paragraph to its new text.
      const s = stateRef.current, key = hashText(note.proposal.latex);
      const { [p.key]: old, ...notes } = s.notes, { [p.key]: sum, ...summaries } = s.summaries;
      persist({ notes: { ...notes, [key]: { text: old?.text || '', status: 'done' } }, summaries: sum ? { ...summaries, [key]: { ...sum, stale: true } } : summaries });
      void api(`/api/projects/${projectId}/manuscript`, {}).catch(() => undefined);
      await loadPaper();
    } catch (error) { setBanner(`第 ${p.index} 段写入失败:` + (error as Error).message); }
    setBusy(b => { const { [p.key]: _, ...rest } = b; return rest; });
  };

  const sections = useMemo(() => [...new Set(paras.map(p => p.section))], [paras]);
  const q = query.trim().toLowerCase();
  const shown = paras.filter(p => {
    const sum = state.summaries[p.key], note = state.notes[p.key];
    if (onlyIssues && !sum?.issues.length) return false;
    if (onlyNotes && !(note?.text || note?.status || note?.proposal)) return false;
    return !q || (p.src + ' ' + (sum?.summary || '') + ' ' + (sum?.issues || []).join(' ')).toLowerCase().includes(q);
  });
  const missing = paras.filter(p => !state.summaries[p.key] || state.summaries[p.key].stale).length;
  const project = projects.find(p => p.id === projectId);

  return <div className="fx">
    <header className="fx-head">
      <div className="fx-title">
        <h1>{project?.name || 'Papilot'}</h1>
        <span className="fx-meta">{main}{paras.length ? ` · ${paras.length} 段` : ''}{missing ? ` · ${missing} 段缺梗概` : ''}</span>
      </div>
      <div className="fx-controls">
        <select aria-label="论文" value={projectId} onChange={e => setProjectId(e.target.value)}>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <select aria-label="Agent" value={choice.agent} onChange={e => pick({ agent: e.target.value, model: '', effort: '' })}>
          {agents.map(([id, r]) => <option key={id} value={id}>{AGENT_NAMES[id]}{r.account && id === 'papilot' ? ` · ${r.account}` : ''}</option>)}
          {!agents.some(([id]) => id === choice.agent) && <option value={choice.agent}>{AGENT_NAMES[choice.agent] || choice.agent}(未连接)</option>}
        </select>
        <select aria-label="模型" value={choice.model} onChange={e => pick({ model: e.target.value, effort: '' })}>
          <option value="">默认模型</option>
          {models.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
        {(models.find(m => m.id === choice.model)?.efforts?.length ?? 0) > 0 && <select aria-label="推理强度" value={choice.effort} onChange={e => pick({ effort: e.target.value })}>
          <option value="">默认强度</option>{models.find(m => m.id === choice.model)!.efforts!.map(e => <option key={e} value={e}>{e}</option>)}
        </select>}
        <button type="button" className="fx-primary" disabled={!paras.length || Boolean(busy.summary)} onClick={() => void summarize()}>{busy.summary ? `生成梗概 ${busy.summary}` : missing ? '生成中文梗概' : '梗概已齐'}</button>
        <a className="fx-link" href="/?classic=1">经典界面</a>
      </div>
    </header>
    {banner && <div className="fx-banner" role="status"><span>{banner}</span><button type="button" aria-label="关闭" onClick={() => setBanner('')}>×</button></div>}
    <div className="fx-grid">
      <nav className="fx-rail" aria-label="章节">
        {sections.map(s => { const n = paras.filter(p => p.section === s && state.summaries[p.key]?.issues.length).length;
          return <a key={s} href={`#fx-${sections.indexOf(s)}`}><span>{s}</span><span className="fx-count">{n || ''}</span></a>; })}
      </nav>
      <main>
        <div className="fx-tools">
          <input type="search" placeholder="搜索原文或梗概" value={query} onChange={e => setQuery(e.target.value)} aria-label="搜索"/>
          <button type="button" className="fx-chip" aria-pressed={onlyIssues} onClick={() => setOnlyIssues(v => !v)}>只看有问题的</button>
          <button type="button" className="fx-chip" aria-pressed={onlyNotes} onClick={() => setOnlyNotes(v => !v)}>只看我批过的</button>
          <span className="fx-meta">显示 {shown.length} / {paras.length}</span>
        </div>
        {loading && <div className="fx-empty">读取中…</div>}
        {!loading && !paras.length && <div className="fx-empty">没有找到正文段落。</div>}
        {shown.map((p, i) => {
          const first = i === 0 || shown[i - 1].section !== p.section;
          return <div key={p.key}>
            {first && <h2 className="fx-sec" id={`fx-${sections.indexOf(p.section)}`}>{p.section}</h2>}
            <Row p={p} macros={macros} labels={labels} sum={state.summaries[p.key]} note={state.notes[p.key]} busy={busy[p.key]}
              onNote={patch => patchNote(p.key, patch)} onRewrite={follow => void rewrite(p, follow)} onAccept={() => void accept(p)}
              onDiscard={() => patchNote(p.key, { proposal: undefined })} onSummarize={() => void summarize([p])}/>
          </div>;
        })}
      </main>
    </div>
  </div>;
}

function Row({ p, macros, labels, sum, note, busy, onNote, onRewrite, onAccept, onDiscard, onSummarize }: {
  p: Paragraph; macros: Record<string, string>; labels: Record<string, string>; sum?: Summary; note?: Note; busy?: string;
  onNote: (patch: Partial<Note>) => void; onRewrite: (follow?: string) => void; onAccept: () => void; onDiscard: () => void; onSummarize: () => void;
}) {
  const html = useMemo(() => renderLatex(p.src, macros, labels), [p.src, macros, labels]);
  const [draft, setDraft] = useState(note?.text || ''), [follow, setFollow] = useState(''), [showDiff, setShowDiff] = useState(true);
  useEffect(() => { setDraft(note?.text || ''); }, [note?.text]);
  const proposal = note?.proposal;
  const preview = useMemo(() => proposal ? renderLatex(proposal.latex, macros, labels) : '', [proposal, macros, labels]);
  const diff = useMemo(() => proposal ? wordDiff(p.src, proposal.latex) : [], [proposal, p.src]);
  return <article className="fx-row" data-key={p.key}>
    <div className="fx-en">
      <div className="fx-pid">¶{p.index}{p.subsection ? ` · ${p.subsection}` : ''}<span className="fx-line">{p.file}:{p.line}</span></div>
      <div className="fx-text" dangerouslySetInnerHTML={{ __html: html }}/>
    </div>
    <div className="fx-zh">
      {sum ? <>
        <div className="fx-rolebar"><span className="fx-role">{sum.role}</span>{sum.stale && <button type="button" className="fx-mini" onClick={onSummarize}>文本已改,重新生成梗概</button>}</div>
        <p className="fx-sum">{tidy(sum.summary)}</p>
        {sum.issues.length > 0 && <ul className="fx-iss">{sum.issues.map((issue, k) => <li key={k}>{tidy(issue)}</li>)}</ul>}
        {sum.fix && <p className="fx-fix"><b>修改方向</b> {tidy(sum.fix)}</p>}
      </> : <button type="button" className="fx-mini" onClick={onSummarize}>生成这段的梗概</button>}
      <textarea value={draft} placeholder="我的意见(例如:这段删掉;换成……;数字放到表里)" aria-label={`对第 ${p.index} 段的意见`}
        onChange={e => setDraft(e.target.value)} onBlur={() => { if (draft !== (note?.text || '')) onNote({ text: draft }); }}/>
      <div className="fx-bar">
        <select aria-label="状态" value={note?.status || ''} onChange={e => onNote({ status: e.target.value, text: draft })}>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button type="button" className="fx-primary" disabled={Boolean(busy)} onClick={() => { onNote({ text: draft }); onRewrite(); }}>{busy || '让 agent 按意见改写'}</button>
      </div>
      {proposal && <div className="fx-prop">
        <div className="fx-prop-head"><span className="fx-lbl">改写版</span>
          <button type="button" className="fx-mini" aria-pressed={showDiff} onClick={() => setShowDiff(v => !v)}>{showDiff ? '看排版效果' : '看改动'}</button></div>
        {showDiff ? <div className="fx-diff">{diff.map((part, k) => <span key={k} className={'fx-' + part.kind}>{part.text}</span>)}</div>
          : <div className="fx-text" dangerouslySetInnerHTML={{ __html: preview }}/>}
        {proposal.why && <p className="fx-why">{tidy(proposal.why)}</p>}
        <div className="fx-bar">
          <button type="button" className="fx-primary" disabled={Boolean(busy)} onClick={onAccept}>接受,写入源文件</button>
          <button type="button" disabled={Boolean(busy)} onClick={onDiscard}>放弃</button>
        </div>
        <div className="fx-follow">
          <input value={follow} placeholder="继续提要求,例如:再短一点;保留第二句" onChange={e => setFollow(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && follow.trim() && !busy) { onRewrite(follow.trim()); setFollow(''); } }} aria-label="继续提要求"/>
          <button type="button" disabled={!follow.trim() || Boolean(busy)} onClick={() => { onRewrite(follow.trim()); setFollow(''); }}>再改</button>
        </div>
      </div>}
    </div>
  </article>;
}
