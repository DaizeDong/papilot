/* The enhancer: better prose that also reads less machine-like. It scores a
 * passage with the detector hub, asks the writer to rewrite only the
 * sentences the detectors flag most, at the narration level (plainer,
 * concrete, human rhythm), and keeps a candidate only when every check holds:
 *  1. fidelity: numbers, macros, \cite, \ref/\cref and labels unchanged, no claim strengthened;
 *  2. the AI-trace analyzer's score does not get worse;
 *  3. the five-level toolkit reports no new violation;
 *  4. the detectors' aggregate drops;
 *  5. the anti-evasion guard passes (guard.ts).
 * It never tries to fool a detector with tricks; it only accepts edits a
 * careful author would make anyway. */
import { sentences as split, toPlain, words } from '../../web/focus/deai/plain.ts';
import { analyze } from '../../web/focus/deai/analyzer.ts';
import { compare, type Fidelity } from '../../web/focus/deai/fidelity.ts';
import { newViolations } from '../../web/focus/style/levels.ts';
import { parseJson } from '../../web/focus/latex.ts';
import { detect, type Detection } from './index.ts';
import { guard, passageTerms } from './guard.ts';
import { knownWords } from './local.ts';
import type { Span } from './align.ts';

interface Unit { start: number; end: number; latex: string }
export interface Snapshot {
  latex: string; overall: number | null; deai: number;
  providers: { id: string; name: string; ok: boolean; overall?: number; error?: string }[];
  sentences: { latex: string; plain: string; ai: number | null }[];
}
export interface Candidate { index: number; before: string; after: string; ok: boolean; reasons: string[] }
export interface Round {
  round: number; picked: { index: number; ai: number; latex: string }[]; candidates: Candidate[];
  checks?: { fidelity: boolean; deai: [number, number]; newLevelViolations: number; detector: [number | null, number | null] };
  accepted: boolean; applied?: number[]; reason?: string;
}
export interface EnhanceResult { before: Snapshot; after: Snapshot; accepted: boolean; rounds: Round[]; model?: string; spellcheck: 'dictionary' | 'heuristic' }
export interface EnhanceOptions {
  latex: string; macros?: Record<string, string>; providers?: string[];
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

interface State { latex: string; units: Unit[]; plain: string; detection: Detection; deai: number }
async function measure(latex: string, opts: EnhanceOptions): Promise<State> {
  const list = units(latex), { text, spans } = plainOf(latex, list, opts.macros);
  const detection = await detect(text, opts.providers, spans, opts.signal);
  return { latex, units: list, plain: text, detection, deai: analyze(text).score };
}
const snapshot = (s: State, macros?: Record<string, string>): Snapshot => ({
  latex: s.latex, overall: s.detection.aggregate.overall, deai: s.deai,
  providers: s.detection.results.map(r => ({ id: r.id, name: r.name, ok: r.ok, ...(r.result ? { overall: r.result.overall } : {}), ...(r.error ? { error: r.error } : {}) })),
  sentences: s.units.map((u, i) => ({ latex: u.latex, plain: toPlain(u.latex, macros), ai: s.detection.aggregate.sentences[i]?.ai ?? null })),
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

function prompt(state: State, picked: { index: number; ai: number }[], feedback: Map<string, string[]>) {
  const numbered = state.units.map((u, i) => `[${i + 1}] ${u.latex}`).join('\n');
  const hits = analyze(state.plain).hits.filter(h => h.snippet).slice(0, 8).map(h => `- ${h.name_zh}: "${h.snippet}"`).join('\n');
  const asks = picked.map(p => {
    const u = state.units[p.index], before = feedback.get(u.latex);
    return `[${p.index + 1}] (detector score ${p.ai.toFixed(2)})${before?.length ? `\n  An earlier rewrite of this sentence was rejected: ${before.join('; ')}` : ''}`;
  }).join('\n');
  return `The passage, one sentence per numbered line (LaTeX source):\n${numbered}\n\nRewrite only these sentences:\n${asks}\n\nPatterns the style checker found in the passage (fix them where they fall in these sentences, without trading one for another):\n${hits || '- none'}`;
}

export async function enhance(opts: EnhanceOptions): Promise<EnhanceResult> {
  const rounds = Math.min(6, Math.max(1, Math.round(opts.rounds ?? 3))), k = Math.min(8, Math.max(1, Math.round(opts.maxSentences ?? 3))), threshold = opts.threshold ?? 0.5;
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
    const ranked = cur.units.map((u, index) => ({ index, ai: cur.detection.aggregate.sentences[index]?.ai ?? -1, latex: u.latex }))
      .filter(x => x.ai >= threshold && words(toPlain(x.latex, opts.macros)).length >= 4).sort((a, b) => b.ai - a.ai).slice(0, k);
    const round: Round = { round: r, picked: ranked, candidates: [], accepted: false };
    log.push(round);
    if (!ranked.length) { round.reason = `no sentence scores at or above ${threshold}`; break; }

    let rewrites: { id: number; latex: string }[] = [];
    try {
      const reply = await opts.write(ENHANCE_RULES, prompt(cur, ranked, feedback));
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
      if (checks.detector[1] === null || checks.detector[0] === null || checks.detector[1] >= checks.detector[0]) failed.push(`detector aggregate did not drop (${checks.detector[0]?.toFixed(3)} -> ${checks.detector[1]?.toFixed(3)})`);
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
  return { before: snapshot(first, opts.macros), after: snapshot(cur, opts.macros), accepted: cur !== first, rounds: log, model, spellcheck: heuristic ? 'heuristic' : 'dictionary' };
}
