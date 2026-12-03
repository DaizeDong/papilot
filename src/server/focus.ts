import type { FastifyInstance } from 'fastify';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Store } from './store.ts';
import type { Workspace } from './workspace.ts';
import { isAgentId } from '../shared.ts';
import os from 'node:os';
import { execCommand, findExecutable } from '../../bin/agent-paths.mjs';
import { ROOT } from './paths.ts';
import { detect, providerList } from './detect/index.ts';
import { enhance } from './detect/enhance.ts';

const run = promisify(execFile);
const VALE_CONFIG = path.join(ROOT, 'src/server/deai-vale/.vale.ini');
const MAX_STATE = 8 * 1024 * 1024;
const DEFAULT_ENHANCE_MODEL = 'model-gateway/gemini-4-hydrogen';
// The enhancer writes with the Gemini 4 series only (never 3.x).
const gemini4 = (name: string | null | undefined) => Boolean(name && /gemini[-\s]?4/i.test(name) && !/gemini[-\s]?3/i.test(name));
const ids = (value: unknown) => Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : undefined;

/** The focus view's own record for a paper: paragraph summaries and the
 *  author's notes, keyed by a hash of the paragraph's source. It lives in the
 *  repository's Git directory, so it is never committed or pushed. */
async function stateFile(root: string) {
  const { stdout } = await run('git', ['-C', root, 'rev-parse', '--path-format=absolute', '--git-path', 'papilot/focus.json']);
  return stdout.trim();
}

export function registerFocus(app: FastifyInstance, { store, workspace }: { store: Store; workspace: Workspace }) {
  app.get<{ Params: { id: string } }>('/api/focus/:id/state', async request => {
    const file = await stateFile(store.project(request.params.id).path);
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { summaries: {}, notes: {} }; }
  });

  // Baselines for the before/after view: recent commits that touched the
  // paper, its first commit, and any file as it was at one of them.
  app.get<{ Params: { id: string }; Querystring: { file?: string } }>('/api/focus/:id/commits', async request => {
    const root = store.project(request.params.id).path, file = String(request.query.file || '');
    const scope = file && !file.includes('..') && !path.isAbsolute(file) ? ['--', file.replace(/\\/g, '/')] : [];
    const { stdout } = await run('git', ['-C', root, 'log', '-30', '--format=%H%x09%cI%x09%s', ...scope]);
    // The oldest commit holding the main file: the import, for a paper Papilot created or imported.
    const added = scope.length ? (await run('git', ['-C', root, 'log', '--diff-filter=A', '--format=%H', ...scope])).stdout.trim().split('\n').filter(Boolean) : [];
    const first = added.pop() || (await run('git', ['-C', root, 'rev-list', '--max-parents=0', 'HEAD'])).stdout.trim().split('\n').pop() || '';
    const dirty = (await run('git', ['-C', root, 'status', '--porcelain', '--untracked-files=no'])).stdout.trim().length > 0;
    const commits = stdout.trim().split('\n').filter(Boolean).map(line => { const [hash, date, subject] = line.split('\t'); return { hash, date, subject }; });
    return { commits, first, dirty };
  });
  app.get<{ Params: { id: string }; Querystring: { file?: string; rev?: string } }>('/api/focus/:id/at', async request => {
    const root = store.project(request.params.id).path, file = String(request.query.file || ''), rev = String(request.query.rev || '');
    if (!/^[0-9a-f]{7,40}$/i.test(rev) || !file || file.includes('..') || path.isAbsolute(file)) throw new Error('Invalid baseline request.');
    try { return { text: (await run('git', ['-C', root, 'show', `${rev}:${file.replace(/\\/g, '/')}`], { maxBuffer: 32 * 1024 * 1024 })).stdout }; }
    catch { return { text: null }; }
  });

  // Besides summaries and notes: the author's storyline ("brief"), the pinned
  // style exemplars, the multi-version strategies, the last comparisons and the
  // whole-paper model diagnoses of the writing levels.
  app.post<{ Params: { id: string } }>('/api/focus/:id/state', { bodyLimit: MAX_STATE }, async request => {
    const body = request.body as { summaries?: unknown; notes?: unknown; brief?: unknown; anchors?: unknown; strategies?: unknown; comparisons?: unknown; levels?: unknown };
    if (!body || typeof body.summaries !== 'object' || typeof body.notes !== 'object') throw new Error('Invalid focus state.');
    if (body.brief !== undefined && (typeof body.brief !== 'string' || body.brief.length > 50_000)) throw new Error('Invalid paper brief.');
    if (body.anchors !== undefined && !(Array.isArray(body.anchors) && body.anchors.length <= 3 && body.anchors.every(a => typeof a === 'string'))) throw new Error('Invalid exemplar anchors.');
    for (const key of ['strategies', 'comparisons'] as const) if (body[key] !== undefined && !Array.isArray(body[key])) throw new Error(`Invalid ${key}.`);
    const file = await stateFile(store.project(request.params.id).path);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = file + '.tmp';
    if (body.levels !== undefined && (typeof body.levels !== 'object' || body.levels === null || Array.isArray(body.levels))) throw new Error('Invalid writing-level state.');
    const { summaries, notes, brief, anchors, strategies, comparisons, levels } = body;
    fs.writeFileSync(temp, JSON.stringify({ summaries, notes, brief, anchors, strategies, comparisons, levels }));
    fs.renameSync(temp, file);
    return { ok: true };
  });

  // One read-only turn with the agent and model the author picked; the page
  // sends everything the agent needs in the prompt.
  app.post<{ Params: { id: string } }>('/api/focus/:id/ask', { bodyLimit: 2 * 1024 * 1024 }, async request => {
    const b = (request.body || {}) as { agent?: unknown; model?: unknown; effort?: unknown; instructions?: unknown; prompt?: unknown };
    store.project(request.params.id);
    if (typeof b.instructions !== 'string' || typeof b.prompt !== 'string' || !b.prompt.trim()) throw new Error('Nothing to ask.');
    const choice = isAgentId(b.agent) ? { agent: b.agent, model: typeof b.model === 'string' ? b.model : null, effort: typeof b.effort === 'string' ? b.effort : null } : undefined;
    return workspace.quickReply({ instructions: b.instructions, prompt: b.prompt, what: 'answer in the focus view', projectId: request.params.id, choice });
  });

  // Optional Vale pass over paragraph text with the bundled AI-trace style;
  // nothing is installed, and a missing vale binary is simply reported.
  app.post<{ Params: { id: string } }>('/api/focus/:id/vale', { bodyLimit: 4 * 1024 * 1024 }, async request => {
    store.project(request.params.id);
    const b = (request.body || {}) as { text?: unknown; texts?: unknown };
    const texts = Array.isArray(b.texts) ? b.texts.map(t => typeof t === 'string' ? t : '') : typeof b.text === 'string' ? [b.text] : [];
    const vale = findExecutable('vale');
    if (!vale) return { available: false };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'papilot-vale-'));
    try {
      const files = texts.map((text, i) => { fs.writeFileSync(path.join(dir, `p${i}.txt`), text); return `p${i}.txt`; });
      if (!files.length) return { available: true, alerts: [] };
      let out = '';
      try { out = await execCommand(vale, ['--config', VALE_CONFIG, '--output', 'JSON', '--no-exit', ...files], { cwd: dir, timeout: 120_000 }); }
      catch (error) { out = (error as { stdout?: string }).stdout || ''; if (!out.trim()) throw error; }
      type Alert = { Line: number; Span: [number, number]; Message: string; Severity: string; Check: string; Match: string };
      const report = Object.fromEntries(Object.entries(JSON.parse(out || '{}') as Record<string, Alert[]>).map(([file, alerts]) => [path.basename(file), alerts]));
      return { available: true, alerts: files.map(file => (report[file] || []).map(a => ({ line: a.Line, span: a.Span, message: a.Message, severity: a.Severity, check: a.Check, match: a.Match }))) };
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  // The AI-text detector hub (src/server/detect): which providers can run here,
  // a passage scored by the chosen ones, and the quality-preserving enhancer.
  app.get('/api/focus/detect/providers', async () => ({ providers: await providerList() }));
  app.post<{ Params: { id: string } }>('/api/focus/:id/detect', { bodyLimit: 4 * 1024 * 1024 }, async (request, reply) => {
    store.project(request.params.id);
    const b = (request.body || {}) as { text?: unknown; providers?: unknown };
    if (typeof b.text !== 'string' || !b.text.trim()) throw new Error('Nothing to score.');
    if (b.text.length > 400_000) throw new Error('The passage is too long to score at once.');
    // The panel cancels by dropping the request; stop the providers still running.
    const stop = new AbortController();
    reply.raw.once('close', () => { if (!reply.raw.writableEnded) stop.abort(); });
    return detect(b.text, ids(b.providers), undefined, stop.signal);
  });
  app.post<{ Params: { id: string } }>('/api/focus/:id/enhance', { bodyLimit: 4 * 1024 * 1024 }, async request => {
    const projectId = request.params.id;
    store.project(projectId);
    const b = (request.body || {}) as { latex?: unknown; macros?: unknown; providers?: unknown; rounds?: unknown; maxSentences?: unknown; threshold?: unknown; context?: unknown; section?: unknown; agent?: unknown; model?: unknown };
    if (typeof b.latex !== 'string' || !b.latex.trim()) throw new Error('Select a passage to enhance.');
    const agent = isAgentId(b.agent) ? b.agent : 'papilot', model = typeof b.model === 'string' && b.model ? b.model : DEFAULT_ENHANCE_MODEL;
    if (!gemini4(model)) throw new Error('The enhancer writes with a Gemini 4 model only (for example gemini-4-hydrogen).');
    const macros = b.macros && typeof b.macros === 'object' ? Object.fromEntries(Object.entries(b.macros as Record<string, unknown>).filter(([, v]) => typeof v === 'string')) as Record<string, string> : undefined;
    const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v : undefined;
    return enhance({
      latex: b.latex, macros, providers: ids(b.providers), rounds: num(b.rounds), maxSentences: num(b.maxSentences), threshold: num(b.threshold),
      context: typeof b.context === 'string' ? b.context.slice(0, 400_000) : undefined,
      section: typeof b.section === 'string' ? b.section : undefined,
      write: async (instructions, prompt) => {
        const r = await workspace.quickReply({ instructions, prompt, what: 'enhance a passage in the focus view', projectId, choice: { agent, model, effort: null } });
        // Papilot falls back to the agent's default model when the named one is missing; refuse that here.
        if (!gemini4(r.model)) throw new Error(`The writer answered with ${r.model || 'an unknown model'}, not a Gemini 4 model; check that ${model} is listed for ${agent}.`);
        return { reply: r.reply, model: r.model };
      },
    });
  });
}
