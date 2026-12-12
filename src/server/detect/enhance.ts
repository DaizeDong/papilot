/* The enhancer: better prose that also reads less machine-like. It scores a
 * passage with the detector hub, picks the sentences to rewrite from a
 * combined signal (see `signals` below: detector scores where they
 * discriminate, the fingerprint classifier, the AI-trace analyzer's hits and
 * the narration and wording rules of the five-level toolkit; local detectors
 * alone never decide), asks the writer to rewrite only those sentences at the
 * narration level (plainer, concrete, human rhythm), and keeps a candidate
 * only when every check holds:
 *  1. fidelity: numbers, macros, \cite, \ref/\cref and labels unchanged, no claim strengthened;
 *  2. the AI-trace analyzer's score does not get worse;
 *  3. the five-level toolkit reports no new violation;
 *  4. the detectors' aggregate drops;
 *  5. the anti-evasion guard passes (guard.ts).
 * It never tries to fool a detector with tricks; it only accepts edits a
 * careful author would make anyway. */
import { codeTerms, sentences as split, toPlain, toReadable, words } from '../../web/focus/deai/plain.ts';
import { analyze } from '../../web/focus/deai/analyzer.ts';
import { compare, type Fidelity } from '../../web/focus/deai/fidelity.ts';
import { newViolations } from '../../web/focus/style/levels.ts';
import { levelViolations as levelFindings } from '../../web/focus/levels/index.ts';
import { parseJson } from '../../web/focus/latex.ts';
import { detect, type Detection } from './index.ts';
import { guard, passageTerms } from './guard.ts';
import { knownWords } from './local.ts';
import type { Span } from './align.ts';

interface Unit { start: number; end: number; latex: string }
export interface Snapshot {
  latex: string; overall: number | null; deai: number;
  providers: { id: string; name: string; ok: boolean; overall?: number; error?: string }[];
  sentences: { latex: string; plain: string; ai: number | null; signal: number | null }[];
}
export interface Candidate { index: number; before: string; after: string; ok: boolean; reasons: string[] }
/** Why a sentence was picked: each source's evidence, and `ai` is the combined signal (0-1). */
export interface Signals { detector: number | null; fingerprint: number | null; fingerprintModel?: string; style: string[]; levels: string[] }
export interface Round {
  round: number; picked: { index: number; ai: number; latex: string; signals?: Signals }[]; candidates: Candidate[];
  checks?: { fidelity: boolean; deai: [number, number]; newLevelViolations: number; detector: [number | null, number | null] };
  accepted: boolean; applied?: number[]; reason?: string;
}
export interface EnhanceResult { before: Snapshot; after: Snapshot; accepted: boolean; rounds: Round[]; model?: string; spellcheck: 'dictionary' | 'heuristic' }
export interface EnhanceOptions {
  latex: string; macros?: Record<string, string>; providers?: string[];
  /** threshold: the combined signal (0-1) a sentence needs to be picked; default 0.4. */
  rounds?: number; maxSentences?: number; threshold?: number;
  /** Plain text of the whole paper, for the vocabulary and terminology the guard accepts. */
  context?: string;
  /** Title of the section the passage sits in; decides which section-scoped level rules apply. */
  section?: string;
  write: (instructions: string, prompt: string) => Promise<{ reply: string; model: string | null }>;
  signal?: AbortSignal;
}

const units = (latex: string): Unit[] => split(latex).map(s => ({ start: s.start, end: s.start + s.text.length, latex: s.text }));

/** The passage as plain text for the detectors, with each sentence's span in it. */
function plainOf(latex: string, list: Unit[], macros?: Record<string, string>) {
  let text = ''; const spans: Span[] = [];
  list.forEach((u, i) => {
    const p = toPlain(u.latex, macros);
    if (i > 0 && text) text += /\n\s*\n/.test(latex.slice(list[i - 1].end, u.start)) ? '\n\n' : ' ';
    spans.push({ text: p, start: text.length, end: text.length + p.length });
    text += p;
  });
  return { text, spans };
}

interface State { latex: string; units: Unit[]; plain: string; spans: Span[]; detection: Detection; deai: number }
async function measure(latex: string, opts: EnhanceOptions): Promise<State> {
  const list = units(latex), { text, spans } = plainOf(latex, list, opts.macros);
  const detection = await detect(text, opts.providers, spans, opts.signal);
  return { latex, units: list, plain: text, spans, detection, deai: analyze(text, { glossary: codeTerms(latex) }).score };
}

/* Which sentences to rewrite. Each source gives a sentence a strength in
 * 0-1 and a weight; the combined signal is 1 - prod(1 - weight * strength).
 *  - A detector counts only where it discriminates inside the passage (its
 *    sentence scores spread by at least 0.3, or its overall is at least 0.2):
 *    on revised technical text the local detectors score everything near 0
 *    and say nothing about which sentence to fix. Local detectors weigh 0.4,
 *    so they can never reach the default threshold of 0.4 alone; commercial
 *    detectors weigh 0.6.
 *  - The fingerprint classifier (P(AI) = 1 - P(human)) is read relative to the
 *    passage, because its human class comes from older text: a sentence well
 *    above the passage median counts. Weight 0.45.
 *  - Each hit of the AI-trace analyzer in the sentence adds 0.5 (weight 0.5).
 *  - Each narration or wording rule of the five-level toolkit the sentence
 *    breaks adds 0.5 (weight 0.5). */
const W = { local: 0.4, api: 0.6, fingerprint: 0.38, style: 0.5, levels: 0.5 };
async function signals(state: State, opts: EnhanceOptions): Promise<Signals[]> {
  const n = state.units.length;
  const out: Signals[] = state.units.map(() => ({ detector: null, fingerprint: null, style: [], levels: [] }));
  const strength = state.units.map(() => [] as [number, number][]);
  for (const r of state.detection.results) {
    if (!r.ok || !r.result || !r.sentences) continue;
    const xs = r.sentences.filter((x): x is number => typeof x === 'number');
    if (!xs.length) continue;
    if (r.id === 'fingerprint') {
      const sorted = [...xs].sort((a, b) => a - b), median = sorted[Math.floor(sorted.length / 2)], max = sorted[sorted.length - 1];
      r.sentences.forEach((x, i) => {
        if (typeof x !== 'number') return;
        out[i].fingerprint = x;
        const top = r.result!.sentences.find(s => state.spans[i] && s.text.trim() && state.spans[i].text.includes(s.text.trim().slice(0, 40)))?.top;
        if (top) out[i].fingerprintModel = top;
        const rel = Math.max(0, Math.min(1, (x - median) / Math.max(0.1, max - median)));
        strength[i].push([W.fingerprint, xs.length > 1 ? rel * Math.max(x, 0.5) : x]);
      });
      continue;
    }
    const informative = Math.max(...xs) - Math.min(...xs) >= 0.3 || (r.result.overall ?? 0) >= 0.2;
    r.sentences.forEach((x, i) => {
      if (typeof x !== 'number') return;
      out[i].detector = Math.max(out[i].detector ?? 0, x);
      if (informative) strength[i].push([r.kind === 'api' ? W.api : W.local, x]);
    });
  }
  // AI-trace analyzer hits, placed by their offset in the passage text.
  for (const h of analyze(state.plain, { glossary: codeTerms(state.latex) }).hits) {
    if (!h.snippet) continue;
    const i = state.spans.findIndex(sp => h.start >= sp.start && h.start < sp.end);
    if (i >= 0) out[i].style.push(h.name_zh);
  }
  // Narration and wording rules the five-level toolkit finds in each sentence.
  try {
    const found = (await levelFindings(state.latex, { section: opts.section, macros: opts.macros })).filter(f => f.level === 'narration' || f.level === 'wording');
    const key = (t: string) => t.replace(/\s+/g, ' ').replace(/…$/, '').trim().slice(0, 60);
    for (const f of found) {
      const q = key(f.quote), i = state.units.findIndex(u => q && key(u.latex).startsWith(q.slice(0, Math.min(40, q.length))));
      if (i >= 0 && !out[i].levels.includes(f.rule_id)) out[i].levels.push(f.rule_id);
    }
  } catch { /* the toolkit is optional here; the other signals still count */ }
  for (let i = 0; i < n; i++) {
    strength[i].push([W.style, Math.min(1, 0.5 * out[i].style.length)], [W.levels, Math.min(1, 0.5 * out[i].levels.length)]);
  }
  return out.map((o, i) => Object.assign(o, { combined: 1 - strength[i].reduce((p, [w, x]) => p * (1 - w * x), 1) }));
}
const describe = (s: Signals) => [s.detector !== null ? `detector ${s.detector.toFixed(2)}` : '', s.fingerprint !== null ? `fingerprint ${s.fingerprint.toFixed(2)}${s.fingerprintModel ? ` (closest to ${s.fingerprintModel})` : ''}` : '',
  s.style.length ? `style checker: ${s.style.slice(0, 3).join(', ')}` : '', s.levels.length ? `writing rules: ${s.levels.join(', ')}` : ''].filter(Boolean).join('; ');
const snapshot = (s: State, macros: Record<string, string> | undefined, combined: { combined: number }[]): Snapshot => ({
  latex: s.latex, overall: s.detection.aggregate.overall, deai: s.deai,
  providers: s.detection.results.map(r => ({ id: r.id, name: r.name, ok: r.ok, ...(r.result ? { overall: r.result.overall } : {}), ...(r.error ? { error: r.error } : {}) })),
  sentences: s.units.map((u, i) => ({ latex: u.latex, plain: toReadable(u.latex, macros), ai: s.detection.aggregate.sentences[i]?.ai ?? null, signal: combined[i] ? Math.round(combined[i].combined * 1000) / 1000 : null })),
});
const splice = (latex: string, list: Unit[], edits: Map<number, string>) => {
  let out = '', at = 0;
  list.forEach((u, i) => { if (edits.has(i)) { out += latex.slice(at, u.start) + edits.get(i); at = u.end; } });
  return out + latex.slice(at);
};
function fidelityReasons(f: Fidelity) {
  const out: string[] = [];
  const add = (label: string, xs: string[]) => { if (xs.length) out.push(`${label}: ${xs.join(', ')}`); };
  add('numbers added', f.numbersAdded); add('numbers removed', f.numbersRemoved); add('macros added', f.macrosAdded); add('macros removed', f.macrosRemoved);
  add('citations removed', f.citesRemoved); add('labels removed', f.labelsRemoved); add('references removed', f.refsRemoved);
  for (const s of f.strengthUps) out.push(`claim strengthened: ${s.before} -> ${s.after}`);
  return out;
}

export const ENHANCE_RULES = `You revise single sentences of an academic paper at the narration level: make each listed sentence plainer, more concrete and closer to how a careful human researcher writes, with a natural rhythm that fits the sentences around it. You improve the prose; you never try to trick an AI detector.
Hard rules:
- Keep every number, LaTeX macro (such as \\SomeMacro), math, \\cite, \\ref, \\cref and \\label exactly as written.
- Keep every technical term, name, acronym and the paper's own terminology exactly; do not swap them for synonyms.
- Do not add facts, results or claims; do not strengthen or weaken any claim, and keep hedges such as may, might, could and likely.
- One sentence in, one sentence out (two only if the original is clearly overloaded). It must keep its place and role: it still follows from the sentence before and leads into the one after.
- Plain ASCII LaTeX only, written the way the original writes special characters; correct spelling; ordinary words.
- Prefer a concrete subject and a plain verb; cut filler, stacked qualifiers and nominalizations; vary length only where it reads naturally.
- No em dashes, no "not X but Y", no sentence-final ", V-ing ..." clauses, no Moreover/Notably/Furthermore openers, no lists of three for their own sake.
Return only JSON: {"rewrites":[{"id":<number>,"latex":"<the rewritten sentence>"}]}. Use the ids given. Do not use tools.`;

function prompt(state: State, picked: { index: number; ai: number; signals?: Signals }[], feedback: Map<string, string[]>, fingerprint?: { model?: string; drivers: string[] }) {
  const numbered = state.units.map((u, i) => `[${i + 1}] ${u.latex}`).join('\n');
  const hits = analyze(state.plain, { glossary: codeTerms(state.latex) }).hits.filter(h => h.snippet).slice(0, 8).map(h => `- ${h.name_zh}: "${h.snippet}"`).join('\n');
  const asks = picked.map(p => {
    const u = state.units[p.index], before = feedback.get(u.latex);
    return `[${p.index + 1}] (why picked: ${p.signals ? describe(p.signals) || 'combined signal' : `detector score ${p.ai.toFixed(2)}`})${before?.length ? `\n  An earlier rewrite of this sentence was rejected: ${before.join('; ')}` : ''}`;
  }).join('\n');
  const fp = fingerprint?.drivers.length ? `\n\nA style fingerprint places the passage closest to ${fingerprint.model || 'a model'}; the features driving that are: ${fingerprint.drivers.join(', ')}. Treat them as hints about habits to vary, not as words to swap mechanically.` : '';
  return `The passage, one sentence per numbered line (LaTeX source):\n${numbered}\n\nRewrite only these sentences:\n${asks}\n\nPatterns the style checker found in the passage (fix them where they fall in these sentences, without trading one for another):\n${hits || '- none'}${fp}`;
}

export async function enhance(opts: EnhanceOptions): Promise<EnhanceResult> {
  const rounds = Math.min(6, Math.max(1, Math.round(opts.rounds ?? 3))), k = Math.min(8, Math.max(1, Math.round(opts.maxSentences ?? 3))), threshold = opts.threshold ?? 0.4;
  let cur = await measure(opts.latex, opts);
  if (!cur.detection.aggregate.providers) throw new Error(`No detector could score the passage${cur.detection.results.length ? `: ${cur.detection.results.map(r => `${r.name}: ${r.error}`).join('; ')}` : '. Start the local sidecar or set an API key.'}`);
  const first = cur, log: Round[] = [], feedback = new Map<string, string[]>();
  const vocabulary = new Set(words(`${opts.context || ''} ${first.plain}`).map(w => w.toLowerCase()));
  const terms = passageTerms(split(opts.context || first.plain).map(s => s.text));
  let model: string | undefined, heuristic = false;
  // Every version a sentence has had: a later round may not cycle back to one.
  const history = new Set(first.units.map(u => u.latex));

  for (let r = 1; r <= rounds; r++) {
    opts.signal?.throwIfAborted();
    const sig = await signals(cur, opts);
    const ranked = cur.units.map((u, index) => { const { combined, ...signals } = sig[index] as Signals & { combined: number }; return { index, ai: Math.round(combined * 1000) / 1000, latex: u.latex, signals }; })
      .filter(x => x.ai >= threshold && words(toPlain(x.latex, opts.macros)).length >= 4).sort((a, b) => b.ai - a.ai).slice(0, k);
    const round: Round = { round: r, picked: ranked, candidates: [], accepted: false };
    log.push(round);
    if (!ranked.length) { round.reason = `no sentence reaches a combined signal of ${threshold} (detectors, fingerprint, style checker and writing rules together)`; break; }
    const fpResult = cur.detection.results.find(x => x.id === 'fingerprint' && x.ok)?.result;
    const fingerprint = fpResult ? { model: fpResult.attribution?.[0]?.model, drivers: (fpResult.drivers || []).slice(0, 6).map(d => d.feature) } : undefined;

    let rewrites: { id: number; latex: string }[] = [];
    try {
      const reply = await opts.write(ENHANCE_RULES, prompt(cur, ranked, feedback, fingerprint));
      model = reply.model || model;
      const parsed = parseJson<{ rewrites?: { id: number; latex: string }[] }>(reply.reply);
      rewrites = Array.isArray(parsed?.rewrites) ? parsed.rewrites : [];
    } catch (error) {
      const message = (error as Error).message;
      round.reason = `writer failed: ${message.slice(0, 300)}`;
      // A quota or rate limit will not clear within this request; later rounds would only repeat it.
      if (/\b429\b|quota|usage limit|rate limit/i.test(message)) break;
      continue;
    }

    // Each sentence first passes fidelity and the guard on its own.
    const passing = new Map<number, string>();
    for (const p of ranked) {
      const after = String(rewrites.find(x => Number(x.id) === p.index + 1)?.latex || '').trim(), before = p.latex;
      const reasons: string[] = [];
      if (!after) reasons.push('the writer returned no rewrite');
      else if (after === before) reasons.push('unchanged');
      else if (history.has(after)) reasons.push('returns to an earlier version of this sentence');
      else {
        reasons.push(...fidelityReasons(compare(before, after)));
        const g = await guard(before, after, { sentences: cur.units.map(u => u.latex), index: p.index, vocabulary, terms, macros: opts.macros, known: knownWords });
        heuristic ||= g.heuristicSpelling;
        reasons.push(...g.reasons);
      }
      round.candidates.push({ index: p.index, before, after, ok: !reasons.length, reasons });
      if (!reasons.length) passing.set(p.index, after); else if (after) feedback.set(before, reasons);
    }
    if (!passing.size) { round.reason = 'every rewrite failed fidelity or the anti-evasion guard'; continue; }

    // The whole candidate must pass every check; if the combination fails, try each sentence alone.
    const tryEdits = async (edits: Map<number, string>) => {
      const latex = splice(cur.latex, cur.units, edits), next = await measure(latex, opts);
      const fid = compare(cur.latex, latex), added = await newViolations(cur.latex, latex, { section: opts.section });
      const checks = { fidelity: fid.ok, deai: [cur.deai, next.deai] as [number, number], newLevelViolations: added.length, detector: [cur.detection.aggregate.overall, next.detection.aggregate.overall] as [number | null, number | null] };
      const failed: string[] = [];
      if (!fid.ok) failed.push(`fidelity: ${fidelityReasons(fid).join('; ')}`);
      if (next.deai > cur.deai) failed.push(`AI-trace score got worse (${cur.deai} -> ${next.deai})`);
      if (added.length) failed.push(`new level-rule violations: ${added.map(v => v.ruleId).join(', ')}`);
      // Detectors may not rise; the passage's combined signal (detectors, fingerprint, style checker, writing rules) must drop.
      if (checks.detector[0] !== null && checks.detector[1] !== null && checks.detector[1] > checks.detector[0] + 0.01) failed.push(`detector aggregate rose (${checks.detector[0].toFixed(3)} -> ${checks.detector[1].toFixed(3)})`);
      const mean = (xs: { combined: number }[]) => xs.length ? xs.reduce((a, x) => a + x.combined, 0) / xs.length : 0;
      const sigBefore = mean(await signals(cur, opts) as unknown as { combined: number }[]), sigAfter = mean(await signals(next, opts) as unknown as { combined: number }[]);
      if (sigAfter >= sigBefore) failed.push(`combined signal did not drop (${sigBefore.toFixed(3)} -> ${sigAfter.toFixed(3)})`);
      return { next, checks, failed, edits };
    };
    let outcome = await tryEdits(passing);
    if (outcome.failed.length && passing.size > 1) {
      for (const [index, after] of passing) {
        const single = await tryEdits(new Map([[index, after]]));
        if (!single.failed.length && (outcome.failed.length || (single.checks.detector[1] ?? 1) < (outcome.checks.detector[1] ?? 1))) outcome = single;
      }
    }
    round.checks = outcome.checks;
    if (outcome.failed.length) {
      round.reason = outcome.failed.join('; ');
      for (const c of round.candidates) if (c.ok) feedback.set(c.before, outcome.failed);
      continue;
    }
    round.accepted = true;
    round.applied = [...outcome.edits.keys()];
    for (const after of outcome.edits.values()) history.add(after);
    cur = outcome.next;
  }
  // The table shows each sentence's combined signal, the measure that picks sentences, beside its top detector score.
  const sigFirst = await signals(first, opts) as unknown as { combined: number }[];
  const sigCur = cur === first ? sigFirst : await signals(cur, opts) as unknown as { combined: number }[];
  return { before: snapshot(first, opts.macros, sigFirst), after: snapshot(cur, opts.macros, sigCur), accepted: cur !== first, rounds: log, model, spellcheck: heuristic ? 'heuristic' : 'dictionary' };
}
