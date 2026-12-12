import 'katex/dist/katex.min.css';
import './focus.css';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { loadSources, paragraphs, documentParagraphs, renderLatex, wordDiff, parseJson, type Paragraph } from './latex.ts';
import { codeTerms, toPlain, toReadable } from './deai/plain.ts';
import { compare } from './deai/fidelity.ts';
import { useAnalyzer, markSnippets, shown as shownHits, deaiInstructions, risky, Speak, ColdRead, DeaiHeader, DeaiRow, FidelityNote, type ValeAlert } from './deai/panel.tsx';
import type { Analysis } from './deai/analyzer.ts';
import { align, useBaseline, BaselinePicker, CompareSummary, CompareText, type Commit, type Pair } from './compare.tsx';
import { loadStyle, withBrief, pickAnchors, closest, scopeOf, locateSpan, variantPrompt, fusePrompt, diagnosePrompt, levelDiagnoseRules, paperPrompt, paperParts, isGemini3, isGemini4, VARIANT_RULES, DIAGNOSE_RULES, DEFAULT_STRATEGIES,
  type Comparison, type Variant, type Strategy, type Finding, type StyleData, type PassageContext } from './style/method.ts';
import { Modal, TabList, Menu, BriefEditor, ExemplarList, StrategyEditor, SelectionBar, CompareDialog } from './style/panels.tsx';
import { buildDoc, detectGenre, resolveProfile, type Doc } from './levels/doc.ts';
import { runLevels } from './levels/engine.ts';
import { CheckupPanel, type LevelDiagnosis } from './levels/panel.tsx';
import type { LevelId, ProfileChoice } from './levels/types.ts';
import { DetectPanel, type Passage } from './detect/panel.tsx';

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
interface FocusState { summaries: Record<string, Summary>; notes: Record<string, Note>; brief?: string; anchors?: string[]; strategies?: Strategy[]; comparisons?: Comparison[];
  /** Whole-paper model diagnoses of the story and framework levels. */
  levels?: { diagnoses?: Partial<Record<LevelId, LevelDiagnosis>> } }
const LEVEL_NAMES: [LevelId | '', string][] = [['', '所有层级'], ['story', '故事层'], ['framework', '框架层'], ['paragraph', '段落层'], ['narration', '叙述层'], ['wording', '用词层']];
type SettingsTab = 'model' | 'brief' | 'exemplars' | 'versions';
type CheckTab = 'writing' | 'ai';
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
  const [projectId, setProjectId] = useState(new URLSearchParams(location.search).get('project') || read('papilot:focus:project') || '');
  const [main, setMain] = useState('');
  const [paras, setParas] = useState<Paragraph[]>([]);
  const [files, setFiles] = useState<Map<string, string>>(new Map());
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
  // Style tools: paragraphs picked for rewriting, the open dialog, the comparison shown.
  const [picked, setPicked] = useState<string[]>([]);
  const [dialog, setDialog] = useState<'' | 'settings' | 'compare' | 'check' | 'enhance' | 'coldread'>(''), [cmpId, setCmpId] = useState('');
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('model');
  // The checkup opens on the writing check every time: the AI tab's whole-paper scan keeps the CPU busy for minutes.
  const [checkTab, setCheckTab] = useState<CheckTab>('writing');
  const settingsId = useId(), checkId = useId();
  const [style, setStyle] = useState<StyleData | null>(null);
  // Writing levels: the level a diagnosis or rewrite targets, and the paper type for proportions.
  const [levelSel, setLevelSel] = useState<LevelId | ''>(() => (read('papilot:focus:level') || '') as LevelId | '');
  // The genre the writing check judges by: detected from the paper unless the author picked one.
  const [profile, setProfile] = useState<ProfileChoice>(() => { const v = read('papilot:focus:profile'); return v === 'award-paper' || v === 'benchmark-report' || v === 'blog' ? v : 'auto'; });
  const stateRef = useRef(state); stateRef.current = state;
  const loadedFor = useRef('');
  const saveTimer = useRef<number>(0);

  const api = useCallback(async <T,>(route: string, body?: unknown, init?: { signal?: AbortSignal }): Promise<T> => {
    const response = await fetch(route, body === undefined ? { cache: 'no-store', signal: init?.signal } : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Papilot-Token': token }, body: JSON.stringify(body), signal: init?.signal });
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
      setMain(doc); setMacros(sources.macros); setLabels(sources.labels); setParas(documentParagraphs(doc, sources.files, sources.macros)); setFiles(sources.files);
      // A reload of the same paper (after writing a change into it) keeps the
      // state in memory: the saved copy may lag the debounced save, and
      // versions still generating in this page will finish.
      if (loadedFor.current !== projectId) {
        const saved = await api<FocusState>(`/api/focus/${projectId}/state`);
        // A version still running when the page closed will not finish.
        saved.comparisons = saved.comparisons?.map(c => ({ ...c, variants: c.variants.map(v => v.status === 'running' ? { ...v, status: 'failed' as const, error: '页面重新载入,这一版没有生成完,点「重新生成」。' } : v),
          ...(c.diagnosis?.status === 'running' ? { diagnosis: { ...c.diagnosis, status: 'failed' as const, error: '页面重新载入,诊断没有完成。' } } : {}) }));
        loadedFor.current = projectId; stateRef.current = saved; setState(saved);
      }
    } catch (error) { setBanner('读取论文失败:' + (error as Error).message); }
    setLoading(false);
  }, [api, projectId, token]);
  useEffect(() => { void loadPaper(); }, [loadPaper]);

  const persist = useCallback((next: FocusState) => {
    // Answers that arrive together each build on the one before.
    stateRef.current = next; setState(next);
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
  // Names used across the paper and words written as code are not rare words.
  const analyses = useMemo<Record<string, Analysis>>(() => {
    if (!deaiOn || !analyzer) return {};
    const plains = paras.map(p => toPlain(p.src, macros)), names = analyzer.properNames(plains);
    return Object.fromEntries(paras.map((p, i) => [p.key, analyzer.analyze(plains[i], { glossary: [...names, ...codeTerms(p.src)] })]));
  }, [deaiOn, analyzer, paras, macros]);
  // Vale, when it is installed, checks every paragraph in one run.
  useEffect(() => {
    if (!deaiOn || !paras.length || !token) return;
    let stop = false;
    api<{ available: boolean; alerts?: ValeAlert[][] }>(`/api/focus/${projectId}/vale`, { texts: paras.map(p => toPlain(p.src, macros)) })
      .then(r => { if (!stop) setVale(r.available && r.alerts ? Object.fromEntries(paras.map((p, i) => [p.key, r.alerts![i] || []])) : {}); }).catch(() => undefined);
    return () => { stop = true; };
  }, [deaiOn, paras, macros, projectId, token, api]);
  const pick = (next: Partial<Choice>) => { const c = { ...choice, ...next }; setChoice(c); write('papilot:focus:agent', JSON.stringify(c)); };
  // Every agent turn carries the author's storyline as a hard constraint.
  const askWith = (who: { agent: string; model?: string; effort?: string }, instructions: string, prompt: string) => api<{ reply: string; agent: string; model: string | null }>(`/api/focus/${projectId}/ask`,
    { agent: who.agent, model: who.model || undefined, effort: who.effort || undefined, instructions: withBrief(instructions, stateRef.current.brief), prompt });
  const ask = (instructions: string, prompt: string) => askWith(choice, instructions, prompt);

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
      instructions: withBrief(instructions || TASK_RULES(p, text, stateRef.current.summaries[p.key]), stateRef.current.brief), agent: choice.agent, model: choice.model || undefined, effort: choice.effort || undefined });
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
    if (next) persist({ ...s, notes: { ...notes, [next.key]: { text: old?.text || '', status: 'done' } }, summaries: sum ? { ...summaries, [next.key]: { ...sum, stale: true } } : summaries });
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

  // ---- Style tools: brief, exemplars, several versions side by side, diagnosis. ----
  useEffect(() => { if (dialog || picked.length) loadStyle().then(setStyle, () => undefined); }, [dialog, picked.length]);
  const connected = (agent: string) => agents.some(([id]) => id === agent);
  const abstract = useMemo(() => paras.filter(p => p.section === 'Abstract').map(p => toPlain(p.src, macros)).join(' '), [paras, macros]);
  const auto = useMemo(() => style ? closest(style.exemplars, abstract, state.brief || '').slice(0, 2) : [], [style, abstract, state.brief]);
  const comparisons = state.comparisons || [];
  const current = comparisons.find(c => c.id === cmpId) || comparisons[0];
  const selected = paras.filter(p => picked.includes(p.key));
  // The rewriting range is a run of neighbouring paragraphs of one file; a
  // click further down the same file fills the gap.
  const togglePick = (p: Paragraph) => {
    const at = paras.indexOf(p), range = picked.map(k => paras.findIndex(x => x.key === k)).filter(i => i >= 0).sort((a, b) => a - b);
    if (picked.includes(p.key)) { setPicked(at === range[0] ? picked.filter(k => k !== p.key) : range.filter(i => i < at).map(i => paras[i].key)); return; }
    if (!range.length) { setPicked([p.key]); return; }
    const lo = Math.min(range[0], at), hi = Math.max(range[range.length - 1], at), run = paras.slice(lo, hi + 1);
    if (run.every(x => x.file === p.file)) setPicked(run.map(x => x.key));
    else { setPicked([p.key]); say('一次只能选同一个文件里相连的段落,已从这一段重新开始选。'); }
  };
  const saveCmp = (id: string, change: (c: Comparison) => Comparison) => { const s = stateRef.current; persist({ ...s, comparisons: (s.comparisons || []).map(c => c.id === id ? change(c) : c) }); };
  const patchVariant = (cid: string, vid: string, patch: Partial<Variant>) => saveCmp(cid, c => ({ ...c, variants: c.variants.map(v => v.id === vid ? { ...v, ...patch } : v) }));
  const label = (n: number) => n < 26 ? String.fromCharCode(65 + n) : `V${n + 1}`;
  /** The comparison for the selected passage: the open one for the same text, or a new one. */
  const openComparison = async (): Promise<Comparison | null> => {
    if (!selected.length) return null;
    const data = await loadStyle(), first = selected[0], last = selected[selected.length - 1];
    const original = locateSpan((files.get(first.file) || '').replace(/\r\n/g, '\n'), first, last);
    if (!original) { setBanner('在源文件里找不到选中的段落,请刷新页面重新读取论文后再试。'); return null; }
    const s = stateRef.current, list = s.comparisons || [];
    const same = list.find(c => c.file === first.file && c.original === original && !c.applied);
    const anchors = pickAnchors(data.exemplars, s.anchors || [], abstract, s.brief || '').map(e => e.id);
    const c: Comparison = same ? { ...same, anchors } : { id: crypto.randomUUID(), at: Date.now(), file: first.file, line: first.line, keys: selected.map(p => p.key), range: [first.index, last.index],
      sections: [...new Set(selected.map(p => p.section))], scopes: [...new Set(selected.map(p => scopeOf(p.section, p.subsection)))], original, anchors, variants: [] };
    persist({ ...s, comparisons: [c, ...list.filter(x => x.id !== c.id)].slice(0, 5) });
    setCmpId(c.id); setDialog('compare');
    return c;
  };
  const contextFor = async (c: Comparison): Promise<PassageContext> => {
    const data = await loadStyle();
    const genre = main && files.size ? resolveProfile(profile, buildDoc(main, files, macros)) : profile === 'auto' ? '' : profile;
    return { latex: c.original, file: c.file, line: c.line, sections: c.sections, scopes: c.scopes, craft: data.craft, macros, style: data, genre,
      anchors: c.anchors.flatMap(id => data.exemplars.filter(e => e.id === id)) };
  };
  const generate = async (cid: string, v: Variant, prompt: string) => {
    // A named model the agent does not list falls back to its default, and the card says so.
    const listed = (runtimes[v.agent]?.models || []).some(m => m.id === v.model), model = listed ? v.model : '';
    try {
      const r = await askWith({ agent: v.agent, model }, VARIANT_RULES, prompt);
      const out = parseJson<{ latex?: string; why_zh?: string; exemplar?: string }>(r.reply);
      if (typeof out.latex !== 'string' || !out.latex.trim()) throw new Error('agent 没有给出改写后的 LaTeX。');
      patchVariant(cid, v.id, { status: 'done', latex: out.latex.trim(), why_zh: String(out.why_zh || ''), exemplar: String(out.exemplar || ''),
        usedModel: (r.model || model || '默认模型') + (v.model && !listed ? `(指定的 ${v.model} 不在可用列表里)` : '') });
    } catch (error) { patchVariant(cid, v.id, { status: 'failed', error: (error as Error).message }); }
  };
  const newVariant = (c: Comparison, n: number, s: Pick<Variant, 'strategy' | 'name' | 'agent' | 'model' | 'how'> & Partial<Variant>): Variant =>
    ({ id: crypto.randomUUID(), label: label(c.variants.length + n), status: 'running', latex: '', why_zh: '', exemplar: '', at: Date.now(), ...s });
  const runVariants = async () => {
    const strategies = (state.strategies || DEFAULT_STRATEGIES).filter(s => s.on);
    const ready = strategies.filter(s => connected(s.agent)), skipped = strategies.filter(s => !connected(s.agent));
    if (!ready.length) { say(strategies.length ? '没有能运行的改写版本:版本里的 agent 都没有连接。在「设置 → 改写版本」里换一个。' : '没有启用的改写版本。在「设置 → 改写版本」里启用一个。'); return; }
    const c = await openComparison(); if (!c) return;
    const level = levelSel || undefined, tag = level ? ` · ${LEVEL_NAMES.find(([id]) => id === level)?.[1]}` : '';
    const variants = ready.map((s, i) => newVariant(c, i, { strategy: s.id, name: s.name + tag, agent: s.agent, model: s.model, how: s.how, level }));
    // Skipped strategies show in the comparison, where the author is looking.
    const off = skipped.map((s, i) => newVariant(c, ready.length + i, { strategy: s.id, name: s.name, agent: s.agent, model: s.model, how: s.how, status: 'failed',
      error: `${AGENT_NAMES[s.agent] || s.agent} 没有连接,这一版跳过了。连接后点「重新生成」,或在「设置 → 改写版本」里换一个 agent。` }));
    saveCmp(c.id, x => ({ ...x, variants: [...x.variants, ...variants, ...off] }));
    const ctx = await contextFor(c);
    await Promise.all(variants.map(v => generate(c.id, v, variantPrompt(v.how || 'Revise the passage by the craft rules.', ctx, v.level))));
  };
  const versions = (c: Comparison) => [{ label: '原文', name: 'original', latex: c.original }, ...c.variants.filter(v => v.status === 'done').map(v => ({ label: v.label, name: v.name, latex: v.latex }))];
  const latest = (c: Comparison) => stateRef.current.comparisons?.find(x => x.id === c.id) || c;
  const again = async (c: Comparison, v: Variant) => {
    if (!connected(v.agent)) { say(`${AGENT_NAMES[v.agent] || v.agent} 没有连接。`); return; }
    const next = newVariant(latest(c), 0, { strategy: v.strategy, name: v.name, agent: v.agent, model: v.model, how: v.how, base: v.base, ask: v.ask, level: v.level });
    saveCmp(c.id, x => ({ ...x, variants: [...x.variants, next] }));
    const ctx = await contextFor(c);
    await generate(c.id, next, v.strategy === 'fuse' && v.base && v.ask ? fusePrompt(ctx, versions(latest(c)), v.base, v.ask) : variantPrompt(v.how || 'Revise the passage by the craft rules.', ctx, v.level));
  };
  const fuse = async (c: Comparison, base: Variant, request: string) => {
    const next = newVariant(latest(c), 0, { strategy: 'fuse', name: '融合', agent: choice.agent, model: choice.model, how: '', base: base.label, ask: request });
    const sources = versions(latest(c));
    saveCmp(c.id, x => ({ ...x, variants: [...x.variants, next] }));
    await generate(c.id, next, fusePrompt(await contextFor(c), sources, base.label, request));
  };
  // A level prompt may still answer with {"findings": [...]}; both shapes are read.
  const cleanFindings = (reply: unknown) => { const items = Array.isArray(reply) ? reply : (reply as { findings?: unknown } | null)?.findings; return Array.isArray(items) ? (items as Finding[]).filter(f => f && typeof f.quote === 'string').map(f => ({ quote: f.quote, rule_id: String(f.rule_id ?? ''), exemplar: String(f.exemplar ?? ''), problem_zh: String(f.problem_zh ?? ''), fix_zh: String(f.fix_zh ?? '') })) : []; };
  // A diagnosis of the passage at every level, or at the level picked in the selection bar.
  const diagnose = async (c: Comparison, level: LevelId | '' = levelSel) => {
    const data = await loadStyle(), lv = level ? data.levels.levels.find(l => l.id === level) : undefined;
    saveCmp(c.id, x => ({ ...x, diagnosis: { status: 'running', agent: choice.agent, model: choice.model, level: lv?.id } }));
    try {
      const r = await ask(lv ? levelDiagnoseRules(lv) : DIAGNOSE_RULES, diagnosePrompt(await contextFor(c), lv?.id));
      saveCmp(c.id, x => ({ ...x, diagnosis: { status: 'done', items: cleanFindings(parseJson<unknown>(r.reply)), agent: r.agent || choice.agent, model: r.model || choice.model, level: lv?.id } }));
    } catch (error) { saveCmp(c.id, x => ({ ...x, diagnosis: { status: 'failed', error: (error as Error).message, agent: choice.agent, model: choice.model, level: lv?.id } })); }
  };
  // The writing check: the paper as the level detectors read it, built when the panel opens.
  const doc = useMemo<Doc | null>(() => dialog === 'check' && main && files.size ? buildDoc(main, files, macros) : null, [dialog, main, files, macros]);
  const saveDiagnosis = (level: LevelId, d: LevelDiagnosis) => { const s = stateRef.current; persist({ ...s, levels: { ...s.levels, diagnoses: { ...s.levels?.diagnoses, [level]: d } } }); };
  // Who runs the whole-paper diagnosis: a Gemini 4 model of the Papilot Writer when one is listed (the default), else Claude;
  // never a Gemini 3.x model. The author's pick is remembered.
  const diagnosers = useMemo(() => {
    const out: { agent: string; model: string; label: string }[] = [];
    const gemini4 = (runtimes.papilot?.models || []).map(m => m.id).filter(id => isGemini4(id));
    if (connected('papilot')) for (const id of gemini4) out.push({ agent: 'papilot', model: id, label: `Gemini 4 · ${id.replace(/^.*\//, '')}` });
    if (connected('claude')) out.push({ agent: 'claude', model: '', label: 'Claude' });
    if (connected(choice.agent) && !out.some(o => o.agent === choice.agent) && !isGemini3(choice.model)) out.push({ agent: choice.agent, model: choice.model, label: AGENT_NAMES[choice.agent] || choice.agent });
    return out;
  }, [runtimes, agents, choice]);
  const [diagPick, setDiagPick] = useState(() => read('papilot:focus:diagnoser') || '');
  const diagnoser = diagnosers.find(d => `${d.agent}|${d.model}` === diagPick) || diagnosers[0];
  // A whole-paper model diagnosis of one level.
  const diagnosePaper = async (level: LevelId) => {
    const data = await loadStyle(), lv = data.levels.levels.find(l => l.id === level);
    if (!lv || !doc) return;
    const who = diagnoser || { agent: choice.agent, model: choice.model };
    const at = Date.now();
    saveDiagnosis(level, { status: 'running', agent: who.agent, model: who.model, at });
    try {
      if (isGemini3(who.model)) throw new Error('模型诊断不用 Gemini 3.x;换成 Gemini 4 或 Claude。');
      const genre = resolveProfile(profile, doc);
      const report = runLevels(data.levels, data.deai, doc, genre);
      const prompt = paperPrompt(lv, paperParts(doc, report, level, `${genre} (${profile === 'auto' ? `detected: ${detectGenre(doc).signals.join('; ')}` : 'chosen by the author'})`));
      const run = async (w: { agent: string; model: string }) => {
        const r = await askWith(w, levelDiagnoseRules(lv, 20), prompt);
        // The Writer falls back to its default model when the named one is missing; an answer from anything but Gemini 4 is refused.
        if (w.agent === 'papilot' && !isGemini4(r.model)) throw new Error(`回答的是 ${r.model || '未知模型'},不是 Gemini 4`);
        return r;
      };
      let r: Awaited<ReturnType<typeof run>>, note = '';
      try { r = await run(who); }
      catch (error) {
        // A failed Gemini 4 call (quota 429, overload 503, a refused answer) reruns the same diagnosis with Claude, and says so.
        if (who.agent !== 'papilot' || !connected('claude')) throw error;
        note = `Gemini 4 失败(${(error as Error).message.slice(0, 120)}),已改用 Claude 重跑`;
        r = await run({ agent: 'claude', model: '' });
      }
      saveDiagnosis(level, { status: 'done', items: cleanFindings(parseJson<unknown>(r.reply)), agent: r.agent || who.agent, model: r.model || (note ? '' : who.model), at, ...(note ? { note } : {}) });
      // The next diagnosis starts with the model that answered this one (Claude after a failed Gemini 4 call).
      if (note) { setDiagPick('claude|'); write('papilot:focus:diagnoser', 'claude|'); }
    } catch (error) { saveDiagnosis(level, { status: 'failed', error: (error as Error).message, agent: who.agent, model: who.model, at }); }
  };
  // Writes a version over the exact original span, refusing when that span changed meanwhile.
  const writeSpan = async (file: string, line: number, original: string, latex: string) => {
    const source = await api<{ text: string; revision: string }>(`/api/projects/${projectId}/manuscript/source?file=${encodeURIComponent(file)}`);
    const text = source.text.replace(/\r\n/g, '\n'), lineAt = (i: number) => text.slice(0, i).split('\n').length;
    let at = -1;
    if (original.trim()) for (let i = text.indexOf(original); i >= 0; i = text.indexOf(original, i + 1)) if (at < 0 || Math.abs(lineAt(i) - line) < Math.abs(lineAt(at) - line)) at = i;
    if (at < 0) { setBanner('这段原文在稿子里已经变了,为了不覆盖新的改动,没有写入。请重新勾选段落再生成。'); return false; }
    await api(`/api/projects/${projectId}/manuscript/source`, { id: crypto.randomUUID(), file, revision: source.revision, text: text.slice(0, at) + latex + text.slice(at + original.length) });
    return true;
  };
  const applyVariant = async (c: Comparison, v: Variant) => {
    const f = compare(c.original, v.latex);
    if (risky(f) && !window.confirm(`保真核对发现${f.numbersAdded.length ? `新增数字(${f.numbersAdded.join('、')})` : ''}${f.numbersAdded.length && f.strengthUps.length ? '、' : ''}${f.strengthUps.length ? '结论被加强' : ''}。确定仍要写入稿子吗?`)) return;
    try {
      if (!await writeSpan(c.file, c.line, c.original, v.latex)) return;
      saveCmp(c.id, x => ({ ...x, applied: v.id }));
      setPicked([]);
      await loadPaper();
      say(`已用 ${v.label} 版替换原文,正在重新编译`);
    } catch (error) { setBanner('写入稿子失败:' + (error as Error).message); }
  };
  // The AI-detector panel works on the whole paper in the check, and on the selected paragraphs from the selection bar.
  const paperPassage = useMemo<Passage>(() => ({ label: '全文', paragraphs: paras.map(p => ({ index: p.index, plain: toReadable(p.src, macros) })) }), [paras, macros]);
  const passage = useMemo<Passage | null>(() => {
    if (!selected.length) return null;
    const first = selected[0], last = selected[selected.length - 1];
    const latex = locateSpan((files.get(first.file) || '').replace(/\r\n/g, '\n'), first, last) || undefined;
    return { label: `¶${first.index}${last !== first ? `–¶${last.index}` : ''}`, paragraphs: selected.map(p => ({ index: p.index, plain: toReadable(p.src, macros) })), latex, file: first.file, line: first.line };
  }, [selected.map(p => p.key).join(), paras, macros, files]);
  const paperText = useMemo(() => paras.map(p => toPlain(p.src, macros)).join('\n\n'), [paras, macros]);
  const applyEnhanced = async (original: string, latex: string) => {
    if (!passage?.file || !passage.line) return;
    try {
      if (!await writeSpan(passage.file, passage.line, original, latex)) return;
      setPicked([]); setDialog('');
      await loadPaper();
      say('增强后的段落已写入稿子,正在重新编译');
    } catch (error) { setBanner('写入稿子失败:' + (error as Error).message); }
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

  const openSettings = (tab: SettingsTab) => { setSettingsTab(tab); setDialog('settings'); };
  const toggleDeai = () => { write('papilot:focus:deai', deaiOn ? '0' : '1'); setDeaiOn(!deaiOn); };
  const enabledVersions = (state.strategies || DEFAULT_STRATEGIES).filter(s => s.on).length;
  const agentName = AGENT_NAMES[choice.agent] || choice.agent;
  const efforts = models.find(m => m.id === choice.model)?.efforts || [];
  const jump = (key: string) => { if (!shown.some(p => p.key === key)) { setQuery(''); setOnlyIssues(false); setOnlyNotes(false); setOnlyChanged(false); } reveal(key); };

  return <div className="fx">
    <header className="fx-head">
      <div className="fx-title">
        <h1>{project?.name || 'Papilot'}</h1>
        <span className="fx-meta">{main}{paras.length ? ` · ${paras.length} 段` : ''}{missing ? ` · ${missing} 段缺梗概` : ''} · 用 {agentName}{choice.model ? ` · ${models.find(m => m.id === choice.model)?.name || choice.model}` : ''}</span>
      </div>
      <div className="fx-controls">
        <select aria-label="当前论文" title="切换要读的论文" value={projectId} onChange={e => setProjectId(e.target.value)}>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <button type="button" className="fx-primary" disabled={!paras.length || Boolean(busy.summary)} title="给还没有梗概、或文字改过的段落生成中文梗概、作用和问题"
          onClick={() => void summarize()}>{busy.summary ? `生成梗概 ${busy.summary}` : !paras.length ? '正在读取论文…' : missing ? `生成中文梗概(${missing} 段)` : '中文梗概已齐'}</button>
        {(working.length > 0 || waiting.length > 0) && <button type="button" className="fx-status" title="跳到下一段在改写或等你处理的段落" onClick={() => { const first = (waiting[0] || working[0]).p; reveal(first.key); }}>
          {working.length > 0 && <><span className="fx-spin" aria-hidden/>{working.length} 段改写中</>}{working.length > 0 && waiting.length > 0 && ' · '}{waiting.length > 0 && `${waiting.length} 段待你处理`}
        </button>}
        <button type="button" disabled={!paras.length} title="全文写作体检(五个层级打分)和 AI 检测,在一个面板里切换" onClick={() => { setCheckTab('writing'); setDialog('check'); }}>体检全文</button>
        <button type="button" title="改写用的模型、论文主线、风格范文和改写版本" onClick={() => openSettings(state.brief ? 'model' : 'brief')}>打开设置</button>
        <Menu label="更多操作" title="不常用的操作" items={[
          { label: '打开本地论文文件夹', title: '选一个 LaTeX 文件夹,加入论文列表', onSelect: () => void addPaper() },
          { label: '查看之前的改写版本', title: comparisons.length ? '打开最近几次改写生成的版本对比' : '还没有改写过', disabled: !comparisons.length, onSelect: () => setDialog('compare') },
          { label: '人工自查清单', title: '四件只有人能做的检查', onSelect: () => setDialog('coldread') },
          { label: '修改审阅', title: '整篇稿子按阶段标出每处修改,逐条看原因和改前改后', href: '/?view=revisions' },
          { label: '打开经典界面', title: '去 Papilot 原来的任务、PDF 批注和 Git 界面', href: '/?classic=1' },
        ]}/>
      </div>
    </header>
    {baseRev && !comparison && <div className="fx-cmp-head"><span className="fx-meta">正在读取基准版本…</span></div>}
    {baseRev && baseline && baseline.length === 0 && <div className="fx-cmp-head"><span>这个版本里还没有主文件 {main},换一个更晚的版本。</span></div>}
    {comparison && baseline && baseline.length > 0 && <CompareSummary pairs={comparison.pairs} deleted={comparison.deleted} macros={macros} labels={labels} onlyChanged={onlyChanged} setOnlyChanged={setOnlyChanged}/>}
    {deaiOn && <div className="fx-head-ai"><DeaiHeader items={paras.filter(p => analyses[p.key]).map(p => ({ key: p.key, analysis: analyses[p.key] }))} onJump={jump} onClose={toggleDeai}/>{!analyzer && <span className="fx-meta">正在载入 AI 痕迹词表…</span>}</div>}
    {banner && <div className="fx-banner" role="status"><span>{banner}</span><button type="button" aria-label="关闭" onClick={() => setBanner('')}>×</button></div>}
    <div className="fx-grid">
      <nav className="fx-rail" aria-label="章节">
        {sections.map(s => { const n = paras.filter(p => p.section === s && state.summaries[p.key]?.issues.length).length;
          return <a key={s} href={`#fx-${sections.indexOf(s)}`}><span>{s}</span><span className="fx-count">{n || ''}</span></a>; })}
      </nav>
      <main>
        <div className="fx-tools">
          <input type="search" placeholder="搜索原文或梗概" value={query} onChange={e => setQuery(e.target.value)} aria-label="搜索原文或梗概"/>
          <button type="button" className="fx-chip" aria-pressed={onlyIssues} title="只显示梗概里列出问题的段落" onClick={() => setOnlyIssues(v => !v)}>只看有问题的</button>
          <button type="button" className="fx-chip" aria-pressed={onlyNotes} title="只显示写过意见或标过进度的段落" onClick={() => setOnlyNotes(v => !v)}>只看我批过的</button>
          <button type="button" className="fx-chip" aria-pressed={deaiOn} title="在每段旁列出 AI 套路、分数和改法,顶部显示全文均分" onClick={toggleDeai}>标出 AI 痕迹</button>
          <BaselinePicker commits={history.commits} first={history.first} dirty={history.dirty} value={baseRev} onChange={rev => { setBaseRev(rev); if (!rev) setOnlyChanged(false); }}/>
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
              analysis={analyses[p.key]} vale={vale[p.key]} agentName={agentName} pair={comparison?.pairs[p.key]}
              picked={picked.includes(p.key)} onPick={() => togglePick(p)}
              onDeai={text => { const a = analyses[p.key]; if (a) { void startTask(p, text, deaiInstructions(p, a, text)); } }}/>
          </div>;
        })}
      </main>
    </div>
    {selected.length > 0 && <SelectionBar first={selected[0].index} last={selected[selected.length - 1].index} count={selected.length} versions={enabledVersions}
      onRewrite={() => void runVariants()} onDiagnose={() => void openComparison().then(c => c && diagnose(c))} onEnhance={() => setDialog('enhance')} onClear={() => setPicked([])}>
      <label className="fx-meta fx-inline" title="诊断和改写针对哪个写作层级;选「所有层级」就一起看">针对 <select value={levelSel} onChange={e => { const v = e.target.value as LevelId | ''; setLevelSel(v); write('papilot:focus:level', v); }}>
        {LEVEL_NAMES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select></label>
    </SelectionBar>}
    <Modal open={dialog === 'check'} onClose={() => setDialog('')} title="全文体检" wide>
      <TabList label="体检项目" idBase={checkId} value={checkTab} onChange={t => setCheckTab(t)} tabs={[
        { id: 'writing', label: '写作体检', title: '按故事、框架、段落、叙述、用词五层打分,列出问题和改法' },
        { id: 'ai', label: 'AI 检测', title: '用 AI 检测器估计每句像机器写的概率' }]}/>
      <div role="tabpanel" id={`${checkId}-panel`} aria-labelledby={`${checkId}-${checkTab}`} className="fx-tabpanel">
        {checkTab === 'writing' ? <CheckupPanel onClose={() => setDialog('')} doc={doc} data={style?.levels || null} rules={style?.deai || null}
          profile={profile} onProfile={p => { setProfile(p); write('papilot:focus:profile', p); }} agentName={id => AGENT_NAMES[id] || id}
          diagnoses={state.levels?.diagnoses || {}} onDiagnose={level => void diagnosePaper(level)}
          diagnosers={diagnosers.map(d => ({ id: `${d.agent}|${d.model}`, label: d.label }))} diagnoser={diagnoser ? `${diagnoser.agent}|${diagnoser.model}` : ''}
          onDiagnoser={id => { setDiagPick(id); write('papilot:focus:diagnoser', id); }} onJump={jump}/>
          : <DetectPanel api={api} projectId={projectId} passage={paperPassage} macros={macros} context={paperText} models={(runtimes.papilot?.models || []).map(m => m.id)} onApply={applyEnhanced}/>}
      </div>
    </Modal>
    <Modal open={dialog === 'enhance' && Boolean(passage)} onClose={() => setDialog('')} title={`AI 检测与增强 · ${passage?.label || ''}`} wide>
      {passage && <DetectPanel api={api} projectId={projectId} passage={passage} macros={macros} context={paperText} models={(runtimes.papilot?.models || []).map(m => m.id)} onApply={applyEnhanced}/>}
    </Modal>
    <Modal open={dialog === 'settings'} onClose={() => setDialog('')} title="设置" drawer>
      <TabList label="设置项" idBase={settingsId} value={settingsTab} onChange={setSettingsTab} tabs={[
        { id: 'model', label: '模型', title: '梗概、改写和诊断用哪个 agent 和模型' },
        { id: 'brief', label: state.brief ? '论文主线' : '论文主线(未写)', title: '每次调用 agent 都会带上的故事线' },
        { id: 'exemplars', label: state.anchors?.length ? `风格范文 · ${state.anchors.length}` : '风格范文', title: '改写和诊断时对照的获奖论文' },
        { id: 'versions', label: `改写版本 · ${enabledVersions}`, title: '一次改写并行生成哪几版' }]}/>
      <div role="tabpanel" id={`${settingsId}-panel`} aria-labelledby={`${settingsId}-${settingsTab}`} className="fx-tabpanel">
        {settingsTab === 'model' && <section className="fx-set">
          <p className="fx-why">生成梗概、按意见改写、诊断问题和生成融合版都用这里选的 agent 和模型。改写的各个版本在「改写版本」里单独选;全文模型诊断和 AI 增强在体检面板里选。</p>
          <label className="fx-field">用哪个 agent<select value={choice.agent} onChange={e => pick({ agent: e.target.value, model: '', effort: '' })}>
            {agents.map(([id, r]) => <option key={id} value={id}>{AGENT_NAMES[id]}{r.account && id === 'papilot' ? ` · ${r.account}` : ''}</option>)}
            {!agents.some(([id]) => id === choice.agent) && <option value={choice.agent}>{AGENT_NAMES[choice.agent] || choice.agent}(未连接)</option>}
          </select></label>
          <label className="fx-field">用哪个模型<select value={choice.model} onChange={e => pick({ model: e.target.value, effort: '' })}>
            <option value="">默认模型</option>
            {models.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select></label>
          {efforts.length > 0 && <label className="fx-field">推理强度<select value={choice.effort} onChange={e => pick({ effort: e.target.value })}>
            <option value="">默认强度</option>{efforts.map(e => <option key={e} value={e}>{e}</option>)}
          </select></label>}
        </section>}
        {settingsTab === 'brief' && <BriefEditor brief={state.brief || ''} onSave={brief => persist({ ...stateRef.current, brief })}/>}
        {settingsTab === 'exemplars' && <ExemplarList data={style} anchors={state.anchors || []} auto={auto} onAnchors={anchors => persist({ ...stateRef.current, anchors })}/>}
        {settingsTab === 'versions' && <StrategyEditor strategies={state.strategies || DEFAULT_STRATEGIES} onChange={next => persist({ ...stateRef.current, strategies: next })}
          connected={connected} agentName={id => AGENT_NAMES[id] || id} models={id => (runtimes[id]?.models || []).map(m => m.id)}/>}
      </div>
    </Modal>
    <CompareDialog open={dialog === 'compare'} onClose={() => setDialog('')} list={comparisons} current={current} setCurrent={setCmpId} macros={macros} labels={labels} data={style}
      agentName={id => AGENT_NAMES[id] || id} onApply={(c, v) => void applyVariant(c, v)} onFuse={(c, v, request) => void fuse(c, v, request)}
      onAgain={(c, v) => void again(c, v)} onDiagnose={c => void diagnose(c)}/>
    <Modal open={dialog === 'coldread'} onClose={() => setDialog('')} title="人工自查清单"><ColdRead/></Modal>
    {toast && <div className="fx-toast" role="status">{toast}</div>}
  </div>;
}

type Api = <T>(route: string, body?: unknown) => Promise<T>;

function Row({ p, macros, labels, sum, note, busy, task, projectId, api, onNote, onStart, onFollow, onApply, onDrop, onSummarize, analysis, vale, agentName, onDeai, pair, picked, onPick }: {
  p: Paragraph; macros: Record<string, string>; labels: Record<string, string>; sum?: Summary; note?: Note; busy?: string;
  task?: TaskLite; projectId: string; api: Api;
  onNote: (patch: Partial<Note>) => void; onStart: (text: string) => void; onFollow: (text: string) => void; onApply: () => void; onDrop: () => void; onSummarize: () => void;
  analysis?: Analysis; vale?: ValeAlert[]; agentName: string; onDeai: (text: string) => void; pair?: Pair; picked: boolean; onPick: () => void;
}) {
  const typeset = useMemo(() => renderLatex(p.src, macros, labels), [p.src, macros, labels]);
  const html = useMemo(() => analysis ? markSnippets(typeset, shownHits(analysis.hits).map(h => h.snippet)) : typeset, [typeset, analysis]);
  const [draft, setDraft] = useState(note?.text || '');
  useEffect(() => { setDraft(note?.text || ''); }, [note?.text]);
  const active = Boolean(note?.taskId);
  return <article className={picked ? 'fx-row fx-row-picked' : 'fx-row'} data-key={p.key}>
    <div className="fx-en">
      <div className="fx-pid">¶{p.index}{p.subsection ? ` · ${p.subsection}` : ''}<span className="fx-pid-end"><label className="fx-pick" title="选中后在底部一起改写、诊断或做 AI 检测;再选同一文件里后面的段落,中间的会自动连上"><input type="checkbox" checked={picked} onChange={onPick}/>选中</label><Speak text={() => toPlain(p.src, macros).replace(/\bX\b/g, '')}/><span className="fx-line">{p.file}:{p.line}</span></span></div>
      {pair ? <CompareText pair={pair} src={p.src} macros={macros} labels={labels} current={html}/> : <div className="fx-text" dangerouslySetInnerHTML={{ __html: html }}/>}
    </div>
    <div className="fx-zh">
      {analysis && <DeaiRow analysis={analysis} vale={vale} agentName={agentName} busy={busy} active={active} onRewrite={() => onDeai(draft)}/>}
      {sum ? <>
        <div className="fx-rolebar"><span className="fx-role">{sum.role}</span>{sum.stale && <button type="button" className="fx-mini" title="这段文字改过了,梗概可能过时" onClick={onSummarize}>重新生成梗概</button>}</div>
        <p className="fx-sum">{tidy(sum.summary)}</p>
        {sum.issues.length > 0 && <ul className="fx-iss">{sum.issues.map((issue, k) => <li key={k}>{tidy(issue)}</li>)}</ul>}
        {sum.fix && <p className="fx-fix"><b>修改方向</b> {tidy(sum.fix)}</p>}
      </> : <button type="button" className="fx-mini" title="只给这一段生成中文梗概、作用和问题" onClick={onSummarize}>生成这段的梗概</button>}
      <textarea value={draft} placeholder="我的意见(例如:这段删掉;换成……;数字放到表里)" aria-label={`对第 ${p.index} 段的意见`}
        onChange={e => setDraft(e.target.value)} onBlur={() => { if (draft !== (note?.text || '')) onNote({ text: draft }); }}/>
      <div className="fx-bar">
        <select aria-label="处理进度" title="给自己标这段的处理进度" value={note?.status || ''} onChange={e => onNote({ status: e.target.value, text: draft })}>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        {!active && <button type="button" className="fx-primary" disabled={Boolean(busy)} title={`把你的意见和发现的问题交给 ${agentName},在单独的工作区改写这一段,改完在下方审阅`}
          onClick={() => { onNote({ text: draft }); onStart(draft); }}>{busy || '按意见改写这段'}</button>}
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
  const scores = useMemo<[number, number] | undefined>(() => analyzer && revised?.text ? [analyzer.analyze(toPlain(p.src, macros), { glossary: codeTerms(p.src) }).score, analyzer.analyze(toPlain(revised.text, macros), { glossary: codeTerms(revised.text) }).score] : undefined, [analyzer, revised, p.src, macros]);
  const apply = () => {
    if (fidelity && risky(fidelity) && !window.confirm(`保真核对发现${fidelity.numbersAdded.length ? `新增数字(${fidelity.numbersAdded.join('、')})` : ''}${fidelity.numbersAdded.length && fidelity.strengthUps.length ? '、' : ''}${fidelity.strengthUps.length ? '结论被加强' : ''}。确定仍要写入稿子吗?`)) return;
    onApply();
  };
  const reviewUrl = task ? `/review/${projectId}/?task=${encodeURIComponent(task.name)}&lang=zh-CN` : '';
  return <div className="fx-prop">
    <div className="fx-prop-head">
      <span className="fx-lbl">{RUNNING.has(status) && <span className="fx-spin" aria-hidden/>}{TASK_STATUS[status] || status}</span>
      {ready && <span className="fx-seg" role="group" aria-label="查看方式">
        <button type="button" aria-pressed={view === 'diff'} title="逐词显示删改" onClick={() => setView('diff')}>看改动</button>
        <button type="button" aria-pressed={view === 'typeset'} title="按排版效果显示改后的段落" onClick={() => setView('typeset')}>看排版</button>
        <button type="button" aria-pressed={view === 'pdf'} title="在编译好的 PDF 里逐处接受或拒绝改动" onClick={() => setView('pdf')}>在 PDF 里审阅</button>
      </span>}
    </div>
    {task?.error && <p className="fx-why">{task.error}</p>}
    {(status === 'waiting_input' || status === 'failed' || status === 'uncertain') && <p className="fx-why">到<a href={`/?classic=1`}>经典界面</a>的任务里查看详情。</p>}
    {ready && revised?.elsewhere && <p className="fx-why">agent 还改了这段以外的地方,在「在 PDF 里审阅」里能看到全部改动。</p>}
    {ready && view === 'diff' && revised && <div className="fx-diff">{diff.map((part, k) => <span key={k} className={'fx-' + part.kind}>{part.text}</span>)}</div>}
    {ready && view === 'typeset' && revised && <div className="fx-text" dangerouslySetInnerHTML={{ __html: preview }}/>}
    {ready && view === 'pdf' && <iframe className="fx-review" src={reviewUrl} title={`第 ${p.index} 段的 PDF 改动审阅`}/>}
    {ready && fidelity && <FidelityNote f={fidelity} scores={scores}/>}
    {ready && <p className="fx-why">在「在 PDF 里审阅」里接受的改动,点「写入稿子」后才进你的文件;没审阅过的改动不会写入。</p>}
    <div className="fx-bar">
      {ready && <button type="button" className="fx-primary" disabled={Boolean(busy) || !task?.deferred} title={task?.deferred ? '把接受的改动写进你的文件' : '先在「在 PDF 里审阅」里接受改动'} onClick={apply}>{busy || '写入稿子'}</button>}
      <button type="button" disabled={Boolean(busy)} title="丢掉 agent 的改动,稿子不变" onClick={onDrop}>放弃这次改写</button>
    </div>
    {task && !RUNNING.has(status) && <div className="fx-follow">
      <input value={follow} placeholder="继续提要求,例如:再短一点;保留第二句" onChange={e => setFollow(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && follow.trim() && !busy) { onFollow(follow.trim()); setFollow(''); } }} aria-label="继续提要求"/>
      <button type="button" disabled={!follow.trim() || Boolean(busy)} title="把要求发给同一个 agent,在这次改写上接着改" onClick={() => { onFollow(follow.trim()); setFollow(''); }}>按要求再改</button>
    </div>}
  </div>;
}
