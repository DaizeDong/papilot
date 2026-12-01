import type { FastifyInstance } from 'fastify';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Store } from './store.ts';
import type { Workspace } from './workspace.ts';
import { isAgentId } from '../shared.ts';

const run = promisify(execFile);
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
}
