/* The detector hub: every provider, which of them can run here, and one
 * call that scores a passage with the chosen ones and aggregates them
 * (overall = mean of the providers' overall scores, sentence = max). */
import { apiProviders } from './api.ts';
import { localProviders, sidecar } from './local.ts';
import { alignScores, canonical, type Span } from './align.ts';
import type { DetectResult, Provider, ProviderInfo } from './types.ts';

export const providers: Provider[] = [...apiProviders, ...localProviders];

export interface ProviderStatus extends ProviderInfo { available: boolean; reason?: string }
export async function providerList(): Promise<ProviderStatus[]> {
  await sidecar.probe();
  return providers.map(({ available, score, ...info }) => {
    const ok = available();
    let reason: string | undefined;
    if (!ok && info.kind === 'api') reason = `Set ${info.env.join(' and ')} in Papilot's environment.`;
    if (!ok && info.kind === 'local') {
      const model = sidecar.info?.models.find(m => `local-${m.id}` === info.id || m.id === info.id);
      reason = model?.reason || sidecar.error || 'The local detector sidecar is not running.';
    }
    return { ...info, available: ok, ...(reason ? { reason } : {}) };
  });
}

export interface ProviderOutcome { id: string; name: string; kind: 'api' | 'local'; ok: boolean; error?: string; ms: number; result?: DetectResult; sentences?: (number | null)[] }
export interface Aggregate { overall: number | null; providers: number; sentences: (Span & { ai: number | null })[] }
export interface Detection { results: ProviderOutcome[]; aggregate: Aggregate }

/** Scores `text` with the chosen available providers (all available ones by default). */
export async function detect(text: string, ids?: string[], spans: Span[] = canonical(text), signal?: AbortSignal): Promise<Detection> {
  await sidecar.probe();
  const chosen = providers.filter(p => (!ids?.length || ids.includes(p.id)) && p.available());
  const results = await Promise.all(chosen.map(async (p): Promise<ProviderOutcome> => {
    const t0 = Date.now();
    try {
      const result = await p.score(text, { signal });
      return { id: p.id, name: p.name, kind: p.kind, ok: true, ms: Date.now() - t0, result, sentences: alignScores(text, spans, result.sentences) };
    } catch (error) { return { id: p.id, name: p.name, kind: p.kind, ok: false, ms: Date.now() - t0, error: (error as Error).message.slice(0, 400) }; }
  }));
  return { results, aggregate: aggregate(results, spans) };
}

export function aggregate(results: ProviderOutcome[], spans: Span[]): Aggregate {
  // A classifier with no "human" class only attributes; it does not vote on AI vs human.
  const voting = results.filter(r => r.ok && r.result && Number.isFinite(r.result.overall) && !(r.result.raw as { attributionOnly?: boolean } | undefined)?.attributionOnly);
  const overall = voting.length ? voting.reduce((s, r) => s + r.result!.overall, 0) / voting.length : null;
  const sentences = spans.map((s, i) => {
    const xs = voting.map(r => r.sentences?.[i]).filter((x): x is number => typeof x === 'number');
    return { ...s, ai: xs.length ? Math.max(...xs) : null };
  });
  return { overall, providers: voting.length, sentences };
}
