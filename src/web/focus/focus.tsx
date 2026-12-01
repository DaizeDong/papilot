import 'katex/dist/katex.min.css';
import './focus.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadSources, paragraphs, documentParagraphs, renderLatex, wordDiff, parseJson, type Paragraph } from './latex.ts';
import { toPlain } from './deai/plain.ts';
import { compare } from './deai/fidelity.ts';
import { useAnalyzer, markSnippets, shown as shownHits, deaiInstructions, risky, Speak, ColdRead, DeaiHeader, DeaiRow, FidelityNote, type ValeAlert } from './deai/panel.tsx';
import type { Analysis } from './deai/analyzer.ts';
import { align, useBaseline, BaselinePicker, CompareSummary, CompareText, type Commit, type Pair } from './compare.tsx';

/* The focus view: the paper read paragraph by paragraph, each beside its
 * Chinese summary, the problems found and the author's note, with one agent
 * turn to rewrite it and a word diff to accept or reject. Everything else
 * (tasks, PDF notes, Git, Overleaf) stays in the classic view. */

interface Summary { summary: string; role: string; issues: string[]; fix: string; stale?: boolean }
interface Proposal { latex: string; why: string; at: number }
interface Note { text: string; status: string; proposal?: Proposal; history?: { note: string; latex: string }[]; taskId?: string }
/** The fields of a Papilot task the focus view follows. */
interface TaskLite { id: string; name: string; projectId: string; title: string; status: string; deferred?: boolean; error?: string | null; archived?: boolean }
const RUNNING = new Set(['preparing', 'queued', 'running', 'building']);
const TASK_STATUS: Record<string, string> = { preparing: '准备工作区', queued: '排队中', running: 'agent 正在改', building: '编译中', reviewing: '改完了,等你审阅', waiting_input: 'agent 有问题要问你', interrupted: '已暂停', failed: '失败了', uncertain: '状态不明', idle: '空闲' };
const TASK_RULES = (p: Paragraph, note: string, sum?: Summary) => `Revise one paragraph of this paper, in ${p.file}, starting at line ${p.line}. It is quoted below. Change only this paragraph; leave every other line of every file as it is.
Follow the author's note first. Keep every number, macro (such as \\HeldAncAll), citation, reference and label as LaTeX unless the note says otherwise. Write concise, forceful, human academic prose, not a report: lead with the claim, then the evidence, and interpret numbers. Sentence case in body text; proper nouns in their official form. No em dashes, no hedging, no defensive phrasing. Use the rest of the paper for context and keep terms consistent with it.
In your final reply, say in one or two Chinese sentences what you changed and why.

Author's note: ${note || 'none; fix the problems found'}
Problems found: ${sum?.issues.join('; ') || 'none'}
Suggested direction: ${sum?.fix || 'none'}

Paragraph:
${p.src}`;
interface FocusState { summaries: Record<string, Summary>; notes: Record<string, Note> }
interface Project { id: string; name: string; path: string }
interface Runtime { connected?: boolean; authenticated?: boolean; account?: string; models?: { id: string; name: string; isDefault?: boolean; efforts?: string[] }[] }
interface Choice { agent: string; model: string; effort: string }

const AGENT_NAMES: Record<string, string> = { claude: 'Claude', codex: 'Codex', papilot: 'Papilot Writer', cursor: 'Cursor', copilot: 'Copilot', grok: 'Grok', antigravity: 'Antigravity', kimi: 'Kimi', glm: 'GLM', deepseek: 'DeepSeek', qwen: 'Qwen', opencode: 'OpenCode', pi: 'Pi' };
// Review text quotes LaTeX now and then; show it as words.
const tidy = (s: string) => s.replace(/\\([%$&_#])/g, '$1').replace(/~/g, ' ');
// After an edit, a paragraph is found again by where it starts.
const nearest = (list: Paragraph[], line: number) => list.reduce<Paragraph | undefined>((best, x) => !best || Math.abs(x.line - line) < Math.abs(best.line - line) ? x : best, undefined);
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
  const [tasks, setTasks] = useState<Record<string, TaskLite>>({});
  const [banner, setBanner] = useState(''), [loading, setLoading] = useState(true);
  const [toast, setToast] = useState(''); const toastTimer = useRef<number>(0);
  // The AI-trace check: off until the author turns it on, then remembered.
  const [deaiOn, setDeaiOn] = useState(read('papilot:focus:deai') === '1');
  const [vale, setVale] = useState<Record<string, ValeAlert[]>>({});
  // Before/after: a baseline commit, compared paragraph by paragraph.
  const [history, setHistory] = useState<{ commits: Commit[]; first: string; dirty: boolean }>({ commits: [], first: '', dirty: false });
  const [baseRev, setBaseRev] = useState(''), [onlyChanged, setOnlyChanged] = useState(false);
  // Every action answers where the author is looking, not only at the top.
  const say = (message: string) => { setToast(message); window.clearTimeout(toastTimer.current); toastTimer.current = window.setTimeout(() => setToast(''), 6000); };
  const reveal = (key: string) => window.setTimeout(() => document.querySelector(`[data-key="${key}"] .fx-prop, [data-key="${key}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150);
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
        setTasks(Object.fromEntries((s.tasks || []).map((t: TaskLite) => [t.id, t])));
        setProjectId(current => current && (s.projects || []).some((p: Project) => p.id === current) ? current : s.projects?.[0]?.id || '');
      } catch { /* the server is restarting */ }
    };
    void poll(); const timer = window.setInterval(poll, 3000);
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
      setMain(doc); setMacros(sources.macros); setLabels(sources.labels); setParas(documentParagraphs(doc, sources.files, sources.macros));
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
  useEffect(() => {
    setBaseRev(''); setOnlyChanged(false);
    if (projectId && token) api<{ commits: Commit[]; first: string; dirty: boolean }>(`/api/focus/${projectId}/commits?file=${encodeURIComponent(main)}`).then(setHistory).catch(() => setHistory({ commits: [], first: '', dirty: false }));
  }, [projectId, token, api, main, paras.length]);
  const baseline = useBaseline(projectId, main, baseRev, macros, api);
  const comparison = useMemo(() => baseRev && baseline && baseline.length ? align(baseline, paras) : null, [baseRev, baseline, paras]);
  const analyzer = useAnalyzer(deaiOn);
  const analyses = useMemo<Record<string, Analysis>>(() => deaiOn && analyzer ? Object.fromEntries(paras.map(p => [p.key, analyzer.analyze(toPlain(p.src, macros))])) : {}, [deaiOn, analyzer, paras, macros]);
  // Vale, when it is installed, checks every paragraph in one run.
  useEffect(() => {
    if (!deaiOn || !paras.length || !token) return;
    let stop = false;
    api<{ available: boolean; alerts?: ValeAlert[][] }>(`/api/focus/${projectId}/vale`, { texts: paras.map(p => toPlain(p.src, macros)) })
      .then(r => { if (!stop) setVale(r.available && r.alerts ? Object.fromEntries(paras.map((p, i) => [p.key, r.alerts![i] || []])) : {}); }).catch(() => undefined);
    return () => { stop = true; };
  }, [deaiOn, paras, macros, projectId, token, api]);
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

  // Rewrites run as ordinary Papilot tasks: the agent edits a copy of the
  // paper in its own Git worktree with the whole paper as context, Papilot
  // compiles it, and the author reviews and applies it with Papilot's review.
  const run = async (p: Paragraph, label: string, work: () => Promise<unknown>) => {
    setBusy(b => ({ ...b, [p.key]: label }));
    try { await work(); } catch (error) { const message = `第 ${p.index} 段:` + (error as Error).message; setBanner(message); say(message); }
    setBusy(b => { const { [p.key]: _, ...rest } = b; return rest; });
  };
  const startTask = (p: Paragraph, text: string, instructions?: string) => run(p, '创建任务…', async () => {
    const id = crypto.randomUUID();
    await api('/api/tasks', { id, projectId, document: main, title: `¶${p.index} ${instructions ? '去 AI 痕迹' : [...(text || '按问题改写')].slice(0, 40).join('')}`,
      instructions: instructions || TASK_RULES(p, text, stateRef.current.summaries[p.key]), agent: choice.agent, model: choice.model || undefined, effort: choice.effort || undefined });
    patchNote(p.key, { taskId: id, text, proposal: undefined });
    say(`已交给 ${AGENT_NAMES[choice.agent] || choice.agent}:第 ${p.index} 段正在改写,进度显示在这一段下方`); reveal(p.key);
  });
  const followTask = (p: Paragraph, text: string) => run(p, '发送中…', async () => {
    const id = stateRef.current.notes[p.key]?.taskId; if (id) { await api(`/api/tasks/${id}/messages`, { text }); say(`第 ${p.index} 段:要求已发给 agent,它会接着改`); }
  });
  const dropTask = (p: Paragraph) => run(p, '放弃中…', async () => {
    const id = stateRef.current.notes[p.key]?.taskId;
    if (id) await api(`/api/tasks/${id}/archive`, { archived: true }).catch(() => undefined);
    patchNote(p.key, { taskId: undefined });
  });
  const applyTask = (p: Paragraph) => run(p, '写入稿子…', async () => {
    const id = stateRef.current.notes[p.key]?.taskId; if (!id) return;
    await api(`/api/tasks/${id}/apply`, { mode: 'workspace' });
    await api(`/api/tasks/${id}/archive`, { archived: true, finished: true }).catch(() => undefined);
    // The note and summary follow the paragraph to its new text, found by its place.
    const source = await api<{ text: string }>(`/api/projects/${projectId}/manuscript/source?file=${encodeURIComponent(p.file)}`);
    const next = nearest(paragraphs(p.file, source.text, macros, p.file === main ? undefined : { section: p.section }), p.line);
    const s = stateRef.current, { [p.key]: old, ...notes } = s.notes, { [p.key]: sum, ...summaries } = s.summaries;
    if (next) persist({ notes: { ...notes, [next.key]: { text: old?.text || '', status: 'done' } }, summaries: sum ? { ...summaries, [next.key]: { ...sum, stale: true } } : summaries });
    await loadPaper();
    say(`第 ${p.index} 段的改动已写入稿子,正在重新编译`);
  });

  // Open a local LaTeX folder in place (edits land in its own Git history).
  // Imports from Overleaf, arXiv or a ZIP stay in the classic view.
  const addPaper = async () => {
    try {
      const picked = await api<{ path?: string | null; unavailable?: true }>('/api/folders/choose', { title: '选择论文所在文件夹' });
      let folder = picked.path || '';
      if (picked.unavailable) folder = window.prompt('论文文件夹的完整路径') || '';
      if (!folder) return;
      let opened = await api<{ project?: Project; candidates?: string[] }>('/api/projects/open', { path: folder });
      if (!opened.project && opened.candidates?.length) {
        const main = opened.candidates.length === 1 ? opened.candidates[0]
          : window.prompt('选择主文件(输入其中一个):\n' + opened.candidates.join('\n'), opened.candidates[0]) || '';
        if (!main) return;
        opened = await api('/api/projects/open', { path: folder, main });
      }
      if (opened.project) {
        const s = await (await fetch('/api/state', { cache: 'no-store' })).json();
        setProjects(s.projects || []); setProjectId(opened.project.id);
      }
    } catch (error) { setBanner('添加论文失败:' + (error as Error).message); }
  };

  const sections = useMemo(() => [...new Set(paras.map(p => p.section))], [paras]);
  const q = query.trim().toLowerCase();
  const shown = paras.filter(p => {
    const sum = state.summaries[p.key], note = state.notes[p.key];
    if (onlyIssues && !sum?.issues.length) return false;
    if (onlyNotes && !(note?.text || note?.status || note?.proposal)) return false;
    if (onlyChanged && comparison && comparison.pairs[p.key]?.status === 'same') return false;
    return !q || (p.src + ' ' + (sum?.summary || '') + ' ' + (sum?.issues || []).join(' ')).toLowerCase().includes(q);
  });
  const missing = paras.filter(p => !state.summaries[p.key] || state.summaries[p.key].stale).length;
  const project = projects.find(p => p.id === projectId);
  const linked = paras.flatMap(p => { const id = state.notes[p.key]?.taskId, t = id ? tasks[id] : undefined; return t ? [{ p, t }] : []; });
  const working = linked.filter(x => RUNNING.has(x.t.status)), waiting = linked.filter(x => x.t.status === 'reviewing' || x.t.status === 'waiting_input' || x.t.status === 'failed');

  return <div className="fx">
    <header className="fx-head">
      <div className="fx-title">
        <h1>{project?.name || 'Papilot'}</h1>
        <span className="fx-meta">{main}{paras.length ? ` · ${paras.length} 段` : ''}{missing ? ` · ${missing} 段缺梗概` : ''}</span>
      </div>
      <div className="fx-controls">
        <select aria-label="论文" value={projectId} onChange={e => setProjectId(e.target.value)}>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <button type="button" onClick={() => void addPaper()}>添加论文</button>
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
        {(working.length > 0 || waiting.length > 0) && <button type="button" className="fx-status" onClick={() => { const first = (waiting[0] || working[0]).p; reveal(first.key); }}>
          {working.length > 0 && <><span className="fx-spin" aria-hidden/>{working.length} 段改写中</>}{working.length > 0 && waiting.length > 0 && ' · '}{waiting.length > 0 && `${waiting.length} 段待你处理`}
        </button>}
        <button type="button" className="fx-chip" aria-pressed={deaiOn} onClick={() => { write('papilot:focus:deai', deaiOn ? '0' : '1'); setDeaiOn(!deaiOn); }}>AI 痕迹</button>
        <BaselinePicker commits={history.commits} first={history.first} dirty={history.dirty} value={baseRev} onChange={rev => { setBaseRev(rev); if (!rev) setOnlyChanged(false); }}/>
        <ColdRead/>
        <a className="fx-link" href="/?classic=1">经典界面</a>
      </div>
    </header>
    {baseRev && !comparison && <div className="fx-cmp-head"><span className="fx-meta">正在读取基准版本…</span></div>}
    {baseRev && baseline && baseline.length === 0 && <div className="fx-cmp-head"><span>这个版本里还没有主文件 {main},换一个更晚的版本。</span></div>}
    {comparison && baseline && baseline.length > 0 && <CompareSummary pairs={comparison.pairs} deleted={comparison.deleted} macros={macros} labels={labels} onlyChanged={onlyChanged} setOnlyChanged={setOnlyChanged}/>}
    {deaiOn && <div className="fx-head-ai"><DeaiHeader items={paras.filter(p => analyses[p.key]).map(p => ({ key: p.key, analysis: analyses[p.key] }))} onJump={key => { if (!shown.some(p => p.key === key)) { setQuery(''); setOnlyIssues(false); setOnlyNotes(false); } reveal(key); }}/>{!analyzer && <span className="fx-meta">正在载入 AI 痕迹词表…</span>}</div>}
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
              task={state.notes[p.key]?.taskId ? tasks[state.notes[p.key]!.taskId!] : undefined} projectId={projectId} api={api}
              onNote={patch => patchNote(p.key, patch)} onStart={text => void startTask(p, text)} onFollow={text => void followTask(p, text)}
              onApply={() => void applyTask(p)} onDrop={() => void dropTask(p)} onSummarize={() => void summarize([p])}
              analysis={analyses[p.key]} vale={vale[p.key]} agentName={AGENT_NAMES[choice.agent] || choice.agent} pair={comparison?.pairs[p.key]}
              onDeai={text => { const a = analyses[p.key]; if (a) { void startTask(p, text, deaiInstructions(p, a, text)); } }}/>
          </div>;
        })}
      </main>
    </div>
    {toast && <div className="fx-toast" role="status">{toast}</div>}
  </div>;
}

type Api = <T>(route: string, body?: unknown) => Promise<T>;

function Row({ p, macros, labels, sum, note, busy, task, projectId, api, onNote, onStart, onFollow, onApply, onDrop, onSummarize, analysis, vale, agentName, onDeai, pair }: {
  p: Paragraph; macros: Record<string, string>; labels: Record<string, string>; sum?: Summary; note?: Note; busy?: string;
  task?: TaskLite; projectId: string; api: Api;
  onNote: (patch: Partial<Note>) => void; onStart: (text: string) => void; onFollow: (text: string) => void; onApply: () => void; onDrop: () => void; onSummarize: () => void;
  analysis?: Analysis; vale?: ValeAlert[]; agentName: string; onDeai: (text: string) => void; pair?: Pair;
}) {
  const typeset = useMemo(() => renderLatex(p.src, macros, labels), [p.src, macros, labels]);
  const html = useMemo(() => analysis ? markSnippets(typeset, shownHits(analysis.hits).map(h => h.snippet)) : typeset, [typeset, analysis]);
  const [draft, setDraft] = useState(note?.text || '');
  useEffect(() => { setDraft(note?.text || ''); }, [note?.text]);
  const active = Boolean(note?.taskId);
  return <article className="fx-row" data-key={p.key}>
    <div className="fx-en">
      <div className="fx-pid">¶{p.index}{p.subsection ? ` · ${p.subsection}` : ''}<span className="fx-pid-end"><Speak text={() => toPlain(p.src, macros).replace(/\bX\b/g, '')}/><span className="fx-line">{p.file}:{p.line}</span></span></div>
      {pair ? <CompareText pair={pair} src={p.src} macros={macros} labels={labels} current={html}/> : <div className="fx-text" dangerouslySetInnerHTML={{ __html: html }}/>}
    </div>
    <div className="fx-zh">
      {analysis && <DeaiRow analysis={analysis} vale={vale} agentName={agentName} busy={busy} active={active} onRewrite={() => onDeai(draft)}/>}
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
        {!active && <button type="button" className="fx-primary" disabled={Boolean(busy)} onClick={() => { onNote({ text: draft }); onStart(draft); }}>{busy || '让 agent 按意见改写'}</button>}
      </div>
      {active && <TaskPanel p={p} macros={macros} labels={labels} task={task} projectId={projectId} api={api} busy={busy} onFollow={onFollow} onApply={onApply} onDrop={onDrop}/>}
    </div>
  </article>;
}

/** One rewrite task: its progress, the paragraph as the agent left it in its
 *  worktree, Papilot's own PDF review of every change, and apply or drop. */
function TaskPanel({ p, macros, labels, task, projectId, api, busy, onFollow, onApply, onDrop }: {
  p: Paragraph; macros: Record<string, string>; labels: Record<string, string>; task?: TaskLite; projectId: string; api: Api; busy?: string;
  onFollow: (text: string) => void; onApply: () => void; onDrop: () => void;
}) {
  const [revised, setRevised] = useState<{ text: string; elsewhere: boolean } | null>(null);
  const [view, setView] = useState<'diff' | 'typeset' | 'pdf'>('diff'), [follow, setFollow] = useState('');
  const status = task?.status || 'preparing', ready = status === 'reviewing' || status === 'interrupted';
  // The paragraph as the task's worktree holds it, once the agent is done.
  useEffect(() => {
    if (!task || !ready) { setRevised(null); return; }
    let stop = false;
    (async () => {
      try {
        const mine = await api<{ text: string }>(`/api/projects/${projectId}/manuscript/source?file=${encodeURIComponent(p.file)}`);
        const theirs = await api<{ text: string }>(`/api/tasks/${task.id}/source?file=${encodeURIComponent(p.file)}`);
        const at = mine.text.indexOf(p.src), before = mine.text.slice(0, at), after = mine.text.slice(at + p.src.length);
        if (at >= 0 && theirs.text.startsWith(before) && theirs.text.endsWith(after)) { if (!stop) setRevised({ text: theirs.text.slice(before.length, theirs.text.length - after.length).trim(), elsewhere: false }); }
        else { const next = nearest(paragraphs(p.file, theirs.text, macros, /\\begin\{document\}/.test(theirs.text) ? undefined : { section: p.section }), p.line); if (!stop) setRevised({ text: next?.src || '', elsewhere: true }); }
      } catch { if (!stop) setRevised(null); }
    })();
    return () => { stop = true; };
  }, [task?.id, ready, task?.status, p.src, p.file, p.index, projectId]);
  const diff = useMemo(() => revised ? wordDiff(p.src, revised.text) : [], [revised, p.src]);
  const preview = useMemo(() => revised ? renderLatex(revised.text, macros, labels) : '', [revised, macros, labels]);
  // What the rewrite must not do, and how much AI trace it left.
  const fidelity = useMemo(() => revised?.text ? compare(p.src, revised.text) : null, [revised, p.src]);
  const analyzer = useAnalyzer(Boolean(revised?.text));
  const scores = useMemo<[number, number] | undefined>(() => analyzer && revised?.text ? [analyzer.analyze(toPlain(p.src, macros)).score, analyzer.analyze(toPlain(revised.text, macros)).score] : undefined, [analyzer, revised, p.src, macros]);
  const apply = () => {
    if (fidelity && risky(fidelity) && !window.confirm(`保真核对发现${fidelity.numbersAdded.length ? `新增数字(${fidelity.numbersAdded.join('、')})` : ''}${fidelity.numbersAdded.length && fidelity.strengthUps.length ? '、' : ''}${fidelity.strengthUps.length ? '结论被加强' : ''}。确定仍要应用到稿子吗?`)) return;
    onApply();
  };
  const reviewUrl = task ? `/review/${projectId}/?task=${encodeURIComponent(task.name)}&lang=zh-CN` : '';
  return <div className="fx-prop">
    <div className="fx-prop-head">
      <span className="fx-lbl">{RUNNING.has(status) && <span className="fx-spin" aria-hidden/>}{TASK_STATUS[status] || status}</span>
      {ready && <span className="fx-seg" role="group" aria-label="查看方式">
        <button type="button" aria-pressed={view === 'diff'} onClick={() => setView('diff')}>改动</button>
        <button type="button" aria-pressed={view === 'typeset'} onClick={() => setView('typeset')}>排版</button>
        <button type="button" aria-pressed={view === 'pdf'} onClick={() => setView('pdf')}>PDF 逐处审阅</button>
      </span>}
    </div>
    {task?.error && <p className="fx-why">{task.error}</p>}
    {(status === 'waiting_input' || status === 'failed' || status === 'uncertain') && <p className="fx-why">到<a href={`/?classic=1`}>经典界面</a>的任务里查看详情。</p>}
    {ready && revised?.elsewhere && <p className="fx-why">agent 还改了这段以外的地方,在「PDF 逐处审阅」里能看到全部改动。</p>}
    {ready && view === 'diff' && revised && <div className="fx-diff">{diff.map((part, k) => <span key={k} className={'fx-' + part.kind}>{part.text}</span>)}</div>}
    {ready && view === 'typeset' && revised && <div className="fx-text" dangerouslySetInnerHTML={{ __html: preview }}/>}
    {ready && view === 'pdf' && <iframe className="fx-review" src={reviewUrl} title={`第 ${p.index} 段的 PDF 改动审阅`}/>}
    {ready && fidelity && <FidelityNote f={fidelity} scores={scores}/>}
    {ready && <p className="fx-why">在「PDF 逐处审阅」里接受的改动,点「应用到稿子」后写入你的文件;没审阅过的改动不会写入。</p>}
    <div className="fx-bar">
      {ready && <button type="button" className="fx-primary" disabled={Boolean(busy) || !task?.deferred} title={task?.deferred ? '' : '先在「PDF 逐处审阅」里接受改动'} onClick={apply}>{busy || '应用到稿子'}</button>}
      <button type="button" disabled={Boolean(busy)} onClick={onDrop}>放弃这次改写</button>
    </div>
    {task && !RUNNING.has(status) && <div className="fx-follow">
      <input value={follow} placeholder="继续提要求,例如:再短一点;保留第二句" onChange={e => setFollow(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && follow.trim() && !busy) { onFollow(follow.trim()); setFollow(''); } }} aria-label="继续提要求"/>
      <button type="button" disabled={!follow.trim() || Boolean(busy)} onClick={() => { onFollow(follow.trim()); setFollow(''); }}>再改</button>
    </div>}
  </div>;
}
