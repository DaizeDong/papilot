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

const run = promisify(execFile);
const VALE_CONFIG = path.join(ROOT, 'src/server/deai-vale/.vale.ini');
const MAX_STATE = 8 * 1024 * 1024;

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

  app.post<{ Params: { id: string } }>('/api/focus/:id/state', { bodyLimit: MAX_STATE }, async request => {
    const body = request.body as { summaries?: unknown; notes?: unknown };
    if (!body || typeof body.summaries !== 'object' || typeof body.notes !== 'object') throw new Error('Invalid focus state.');
    const file = await stateFile(store.project(request.params.id).path);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = file + '.tmp';
    fs.writeFileSync(temp, JSON.stringify({ summaries: body.summaries, notes: body.notes }));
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
}
