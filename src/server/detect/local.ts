/* Local detectors: open models from Hugging Face and the fingerprint
 * classifier, run by one long-lived Python sidecar (scripts/detect_local.py)
 * on this machine. No text leaves the machine. The sidecar speaks JSON
 * lines on stdin/stdout; it loads each model on first use. */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { findExecutable } from '../../../bin/agent-paths.mjs';
import { ROOT } from '../paths.ts';
import { canonical } from './align.ts';
import { clamp01, type DetectResult, type Provider } from './types.ts';

const SCRIPT = path.join(ROOT, 'scripts/detect_local.py');

export interface SidecarModel { id: string; name: string; ok: boolean; reason?: string; labels?: string[] }
interface Info { python: string; models: SidecarModel[]; dictionary: boolean }

/** The interpreter: PAPILOT_DETECT_PYTHON, or python/python3 on PATH. */
export const pythonPath = () => process.env.PAPILOT_DETECT_PYTHON?.trim() || findExecutable('python') || findExecutable('python3') || '';

class Sidecar {
  private child?: ChildProcessWithoutNullStreams;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private next = 1;
  private infoPromise?: Promise<Info | null>;
  info: Info | null = null;
  error = '';

  private start() {
    if (this.child && this.child.exitCode === null) return this.child;
    const python = pythonPath();
    if (!python || !fs.existsSync(SCRIPT)) throw new Error(python ? 'scripts/detect_local.py is missing.' : 'No Python interpreter found; set PAPILOT_DETECT_PYTHON.');
    const child = spawn(python, ['-u', SCRIPT], { cwd: ROOT, env: { ...process.env, PYTHONIOENCODING: 'utf-8', TOKENIZERS_PARALLELISM: 'false' }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.child = child;
    // A write racing a kill (cancel) fails with EOF/EPIPE; the exit handler below already fails the pending jobs.
    child.stdin.on('error', () => { /* handled on exit */ });
    readline.createInterface({ input: child.stdout }).on('line', line => {
      let msg: { id?: number; ok?: boolean; result?: unknown; error?: string };
      try { msg = JSON.parse(line); } catch { return; }
      const job = msg.id ? this.pending.get(msg.id) : undefined; if (!job) return;
      this.pending.delete(msg.id!); clearTimeout(job.timer);
      if (msg.ok) job.resolve(msg.result); else job.reject(new Error(msg.error || 'local detector failed'));
    });
    let tail = '';
    child.stderr.on('data', chunk => { tail = (tail + chunk).slice(-2000); });
    child.on('exit', code => {
      this.error = code ? `detector sidecar exited with ${code}: ${tail.trim().split('\n').slice(-3).join(' ')}` : '';
      for (const [, job] of this.pending) { clearTimeout(job.timer); job.reject(new Error(this.error || 'detector sidecar stopped')); }
      this.pending.clear(); this.child = undefined;
    });
    return child;
  }

  call<T>(op: string, payload: Record<string, unknown> = {}, timeoutMs = 15 * 60_000, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted();
    const child = this.start(), id = this.next++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`local detector timed out (${op})`)); }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      // The sidecar runs one job at a time and cannot interrupt a model mid-batch, so a cancelled job ends the
      // process (its queued jobs fail with it) and the next call starts a fresh one; the probed model list is kept.
      signal?.addEventListener('abort', () => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id); clearTimeout(timer); reject(new Error('cancelled'));
        this.child?.kill();
      }, { once: true });
      child.stdin.write(JSON.stringify({ id, op, ...payload }) + '\n');
    });
  }

  /** What the sidecar can run here; asked once, again after a failure. */
  probe(): Promise<Info | null> {
    return this.infoPromise ||= this.call<Info>('info', {}, 120_000).then(info => { this.info = info; this.error = ''; return info; },
      error => { this.error = (error as Error).message; this.infoPromise = undefined; this.info = null; return null; });
  }

  stop() { this.child?.kill(); }
}

export const sidecar = new Sidecar();

interface LocalReply { overall: number | null; sentences: { text: string; ai: number; top?: string }[]; attribution?: { model: string; p: number }[]; drivers?: { feature: string; weight: number }[]; model?: string }

function localProvider(id: string, name: string, model: string, extra: Partial<Provider> = {}): Provider {
  return {
    id, name, kind: 'local', env: ['PAPILOT_DETECT_PYTHON'], verified: true,
    dataHandling: 'Runs on this machine; the passage never leaves it.',
    ...extra,
    available: () => Boolean(sidecar.info?.models.find(m => m.id === model)?.ok),
    async score(text, opts): Promise<DetectResult> {
      const r = await sidecar.call<LocalReply>('score', { model, text, sentences: canonical(text).map(x => x.text) }, undefined, opts?.signal);
      // A fingerprint classifier without a "human" class only attributes: overall is null.
      const attributionOnly = r.overall === null;
      return { overall: r.overall === null ? NaN : clamp01(r.overall), sentences: attributionOnly ? [] : r.sentences.map(s => ({ text: s.text, ai: clamp01(s.ai), ...(s.top ? { top: s.top } : {}) })), attribution: r.attribution, drivers: r.drivers, raw: { model: r.model, attributionOnly } };
    },
  };
}

export const localProviders: Provider[] = [
  localProvider('local-desklib', 'Desklib AI Text Detector v1.01 (local)', 'desklib', { docs: 'https://huggingface.co/desklib/ai-text-detector-v1.01' }),
  localProvider('local-superannotate', 'SuperAnnotate AI Detector (local)', 'superannotate', { docs: 'https://huggingface.co/SuperAnnotate/ai-detector',
    note: 'Licensed under SAIPL v1.0 (copyleft for network use); fine for personal local use.' }),
  localProvider('local-fakespot', 'Fakespot RoBERTa AI Text Detection v1 (local)', 'fakespot', { docs: 'https://huggingface.co/fakespot-ai/roberta-base-ai-text-detection-v1' }),
  localProvider('fingerprint', 'Model fingerprint (local classifier)', 'fingerprint', {
    env: ['PAPILOT_FINGERPRINT_MODEL'],
    note: 'A scikit-learn joblib pipeline whose classes are model names, one of them "human"; P(AI) = 1 - P(human). Custom feature modules load from PAPILOT_FINGERPRINT_DIR, or the model folder and its parent. A human class drawn from older text makes the score relative: compare sentences, do not read it as a verdict.',
  }),
];

/** Whether each word is an English word, from the sidecar's word list; null when it has none. */
export async function knownWords(words: string[]): Promise<boolean[] | null> {
  if (!words.length) return [];
  const info = await sidecar.probe();
  if (!info?.dictionary) return null;
  try { return await sidecar.call<boolean[]>('known', { words }, 60_000); } catch { return null; }
}
