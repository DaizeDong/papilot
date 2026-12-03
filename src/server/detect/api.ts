/* Commercial AI-text detectors. Each one is enabled only when its key is in
 * Papilot's environment; keys are read at call time and never logged,
 * stored or sent anywhere but their own vendor. Scoring with one of them
 * sends the passage to that vendor.
 *
 * "verified" marks an adapter written from the vendor's current public API
 * reference with every field it reads documented there (checked 2026-12-02).
 * None of them has been exercised with a live key in this repository. */
import { randomUUID } from 'node:crypto';
import { fromSpans } from './align.ts';
import { clamp01, type DetectResult, type Provider, type SentenceScore } from './types.ts';

const key = (name: string) => process.env[name]?.trim() || '';
const VENDOR = 'Sent to the vendor over HTTPS for scoring; their retention policy applies.';

async function call(url: string, init: RequestInit & { secrets: string[] }, signal?: AbortSignal): Promise<any> {
  const { secrets, ...rest } = init;
  const timeout = AbortSignal.timeout(120_000);
  const response = await fetch(url, { ...rest, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  const body = await response.text();
  if (!response.ok) {
    // Vendor messages are shown to the author; scrub any key that might be echoed back.
    let message = body.slice(0, 300);
    for (const s of secrets) if (s) message = message.split(s).join('***');
    throw new Error(`HTTP ${response.status}: ${message}`);
  }
  try { return JSON.parse(body); } catch { throw new Error('The vendor returned something other than JSON.'); }
}
const json = (body: unknown) => ({ method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) });
const minLength = (text: string, n: number, vendor: string) => { if (text.length < n) throw new Error(`${vendor} needs at least ${n} characters of text.`); };
const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  const t = setTimeout(resolve, ms); signal?.addEventListener('abort', () => { clearTimeout(t); reject(new Error('aborted')); }, { once: true });
});

function provider(p: Omit<Provider, 'kind' | 'available' | 'dataHandling'>): Provider {
  return { kind: 'api', dataHandling: VENDOR, ...p, available: () => p.env.every(name => Boolean(key(name))) };
}

// GPTZero: https://docs.gptzero.me/api-reference
const gptzero = provider({
  id: 'gptzero', name: 'GPTZero', env: ['GPTZERO_API_KEY'], verified: true, docs: 'https://docs.gptzero.me/api-reference',
  note: 'Overall = P(ai) + P(mixed)/2 from documents[0].class_probabilities.',
  async score(text, options): Promise<DetectResult> {
    const k = key('GPTZERO_API_KEY');
    const r = await call('https://api.gptzero.me/v2/predict/text', { ...json({ document: text }), headers: { ...json(null).headers, 'x-api-key': k }, secrets: [k] }, options?.signal);
    const doc = r?.documents?.[0] || {};
    const cp = doc.class_probabilities || {};
    const overall = typeof cp.ai === 'number' ? cp.ai + (cp.mixed || 0) / 2 : doc.completely_generated_prob;
    return { overall: clamp01(overall), sentences: (doc.sentences || []).map((s: any) => ({ text: String(s.sentence || ''), ai: clamp01(s.generated_prob) })), raw: { predicted_class: doc.predicted_class, confidence: doc.confidence_category, version: r?.version } };
  },
});

// Pangram: https://docs.pangram.com/api-reference/ai-detection (asynchronous task API)
const pangram = provider({
  id: 'pangram', name: 'Pangram', env: ['PANGRAM_API_KEY'], verified: true, docs: 'https://docs.pangram.com/api-reference/ai-detection',
  note: 'Overall = fraction_ai + fraction_ai_assisted/2; windows rather than sentences.',
  async score(text, options): Promise<DetectResult> {
    const k = key('PANGRAM_API_KEY'), base = 'https://text.external-api.pangram.com';
    const headers = { 'Content-Type': 'application/json', 'x-api-key': k };
    const { task_id } = await call(`${base}/task`, { method: 'POST', headers, body: JSON.stringify({ text, model: 'pangram-4', public_dashboard_link: false }), secrets: [k] }, options?.signal);
    if (!task_id) throw new Error('Pangram returned no task id.');
    for (let i = 0; i < 90; i++) {
      await pause(i < 5 ? 1000 : 2000, options?.signal);
      const r = await call(`${base}/task/${encodeURIComponent(task_id)}`, { method: 'GET', headers, secrets: [k] }, options?.signal);
      if (r.stage === 'STAGE_FAILED') throw new Error(`Pangram failed: ${String(r.error || r.message || 'no reason given').slice(0, 200)}`);
      if (r.stage !== 'STAGE_SUCCESS') continue;
      const sentences: SentenceScore[] = (r.windows || []).map((w: any) => {
        const cp = Array.isArray(w.class_probabilities) ? w.class_probabilities : null; // [Human, AI-Assisted, AI-Generated]
        const byLabel = /generated/i.test(w.label) ? 1 : /assisted/i.test(w.label) ? 0.5 : 0;
        return { text: String(w.text || ''), ai: clamp01(cp ? cp[2] + cp[1] / 2 : typeof w.ai_assistance_score === 'number' ? w.ai_assistance_score : byLabel) };
      });
      return { overall: clamp01((r.fraction_ai || 0) + (r.fraction_ai_assisted || 0) / 2), sentences, raw: { prediction: r.prediction_short, version: r.version } };
    }
    throw new Error('Pangram did not finish within three minutes.');
  },
});

// Sapling: https://sapling.ai/docs/api/detector/
const sapling = provider({
  id: 'sapling', name: 'Sapling', env: ['SAPLING_API_KEY'], verified: true, docs: 'https://sapling.ai/docs/api/detector/',
  async score(text, options): Promise<DetectResult> {
    const k = key('SAPLING_API_KEY');
    const r = await call('https://api.sapling.ai/api/v1/aidetect', { ...json({ text, sent_scores: true }), headers: { ...json(null).headers, Authorization: `Bearer ${k}` }, secrets: [k] }, options?.signal);
    return { overall: clamp01(r.score), sentences: (r.sentence_scores || []).map((s: any) => ({ text: String(s.sentence || ''), ai: clamp01(s.score) })), raw: { verdict: r.verdict, low_confidence: r.low_confidence, version: r.version } };
  },
});

// Originality.ai: https://docs.originality.ai/ (v3 scan, model-5.0)
const originality = provider({
  id: 'originality', name: 'Originality.ai', env: ['ORIGINALITY_API_KEY'], verified: false, docs: 'https://docs.originality.ai/',
  note: 'Unverified: the docs leave field meanings blank; overall is read as ai_assisted_percent / 100, falling back to the length-weighted sentence mean.',
  async score(text, options): Promise<DetectResult> {
    const k = key('ORIGINALITY_API_KEY');
    const body = { title: 'papilot', content: text, check_ai: true, check_plagiarism: false, check_facts: false, check_readability: false, check_grammar: false, storeScan: false, aiModelVersion: 'model-5.0' };
    const r = await call('https://api.originality.ai/api/v3/scan', { ...json(body), headers: { ...json(null).headers, 'X-OAI-API-KEY': k }, secrets: [k] }, options?.signal);
    const ai = r?.results?.ai || r?.ai || {};
    const sentences: SentenceScore[] = (ai.sentences || []).map((s: any) => ({ text: String(s.text || ''), ai: clamp01(s.ai_score) }));
    const weighted = sentences.length ? sentences.reduce((a, s) => a + s.ai * s.text.length, 0) / (sentences.reduce((a, s) => a + s.text.length, 0) || 1) : NaN;
    const overall = typeof ai.ai_assisted_percent === 'number' ? ai.ai_assisted_percent / 100 : Number.isFinite(weighted) ? weighted : ai.prediction_label === 'ai' ? 1 : 0;
    return { overall: clamp01(overall), sentences, raw: { label: ai.prediction_label, model: ai.model } };
  },
});

// Copyleaks: https://docs.copyleaks.com/reference/actions/writer-detector/check
let copyleaksToken: { token: string; until: number; for: string } | null = null;
const copyleaks = provider({
  id: 'copyleaks', name: 'Copyleaks', env: ['COPYLEAKS_EMAIL', 'COPYLEAKS_API_KEY'], verified: true, docs: 'https://docs.copyleaks.com/reference/actions/writer-detector/check',
  note: 'Overall is the share of words classified as AI; scores come per section (character spans), not per sentence.',
  async score(text, options): Promise<DetectResult> {
    minLength(text, 255, 'Copyleaks');
    const email = key('COPYLEAKS_EMAIL'), k = key('COPYLEAKS_API_KEY');
    if (!copyleaksToken || copyleaksToken.until < Date.now() || copyleaksToken.for !== email) {
      const login = await call('https://id.copyleaks.com/v3/account/login/api', { ...json({ email, key: k }), secrets: [k] }, options?.signal);
      if (!login.access_token) throw new Error('Copyleaks login returned no token.');
      copyleaksToken = { token: login.access_token, until: Date.now() + 47 * 3600_000, for: email }; // tokens last 48 hours
    }
    const t = copyleaksToken.token;
    const r = await call(`https://api.copyleaks.com/v2/writer-detector/${randomUUID().replace(/-/g, '')}/check`,
      { ...json({ text }), headers: { ...json(null).headers, Authorization: `Bearer ${t}` }, secrets: [k, t] }, options?.signal);
    const spans = (r.results || []).flatMap((res: any) => (res.matches || []).flatMap((m: any) => {
      const chars = m?.text?.chars || {}, starts: number[] = chars.starts || [], lengths: number[] = chars.lengths || [];
      return starts.map((s, i) => ({ start: s, end: s + (lengths[i] || 0), ai: res.classification === 2 ? 1 : 0 }));
    }));
    return { overall: clamp01(r?.summary?.ai), sentences: fromSpans(text, spans), raw: { modelVersion: r.modelVersion } };
  },
});

// Winston AI: https://docs.gowinston.ai/api-reference/v2/ai-content-detection/post
const winston = provider({
  id: 'winston', name: 'Winston AI', env: ['WINSTON_API_KEY'], verified: false, docs: 'https://docs.gowinston.ai/api-reference/v2/ai-content-detection/post',
  note: 'Unverified: the document score is a human score 0-100 (documented); the sentence score is read on the same scale (not documented).',
  async score(text, options): Promise<DetectResult> {
    minLength(text, 300, 'Winston AI');
    const k = key('WINSTON_API_KEY');
    const r = await call('https://api.gowinston.ai/v2/ai-content-detection', { ...json({ text, sentences: true, version: 'latest', language: 'auto' }), headers: { ...json(null).headers, Authorization: `Bearer ${k}` }, secrets: [k] }, options?.signal);
    const list = Array.isArray(r.sentences) ? r.sentences : r.sentences ? [r.sentences] : [];
    return { overall: clamp01(1 - Number(r.score) / 100), sentences: list.map((s: any) => ({ text: String(s.text || ''), ai: clamp01(1 - Number(s.score) / 100) })), raw: { attack_detected: r.attack_detected, version: r.version } };
  },
});

export const apiProviders: Provider[] = [gptzero, pangram, sapling, originality, copyleaks, winston];
