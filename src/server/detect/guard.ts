/* The enhancer's anti-evasion guard. A rewrite may read less machine-like
 * only by being better prose, never by tricks aimed at detectors. Each check
 * compares one rewritten sentence with the sentence it replaces:
 *  - no homoglyphs or other non-ASCII characters the original did not have;
 *  - no zero-width, invisible or unusual space characters;
 *  - no inserted typos or misspellings (changed words checked against a word list);
 *  - no swapped technical terms (acronyms, names, terms with digits, the
 *    passage's recurring terms) and no new ones;
 *  - no word-for-word synonym swaps that change nothing but the detector score;
 *  - no shuffles: the rewrite stays about its own sentence, not a neighbour's. */
import { toPlain, words } from '../../web/focus/deai/plain.ts';

export interface GuardContext {
  /** Every sentence of the passage as LaTeX, in order; `index` points into it. */
  sentences: string[];
  index: number;
  /** Lower-cased words of the whole passage (or paper), always accepted as spelled right. */
  vocabulary: Set<string>;
  /** Content words that recur in the passage: its working terminology. */
  terms: Set<string>;
  macros?: Record<string, string>;
  /** Dictionary lookup for new words; null when no word list is available. */
  known: (words: string[]) => Promise<boolean[] | null>;
}
export interface GuardReport { ok: boolean; reasons: string[]; heuristicSpelling: boolean }

const INVISIBLE_CLASS = String.raw`[\p{Cf}  ᠎ -     　ㅤﾠ]`;
const INVISIBLE = new RegExp(INVISIBLE_CLASS, 'gu'), IS_INVISIBLE = new RegExp(`^${INVISIBLE_CLASS}$`, 'u');
const STOP = new Set('a about above after again against all also am an and any are as at be because been before being below between both but by can could did do does doing down during each few for from further had has have having he her here hers him his how i if in into is it its itself just me might more most must my no nor not now of off on once only or other our ours out over own same she should so some such than that the their theirs them then there these they this those through to too under until up upon us very was we were what when where which while who whom why will with would you your via per thus hence therefore however may shall within without across along among around toward towards onto whether either neither every one two three another many much several since though although unless whereas yet x'.split(' '));

const count = (s: string, ch: string) => s.split(ch).length - 1;
const lower = (s: string) => s.toLowerCase();
const stem = (w: string) => lower(w).replace(/(?:ies)$/, 'y').replace(/(?:es|s)$/, '').replace(/(?:ing|ed)$/, '');
const content = (plain: string) => words(plain).filter(w => /^[A-Za-z]/.test(w) && w.length >= 3 && !STOP.has(lower(w))).map(stem);

function editDistance(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1), i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? d[i - 2][j - 2] + 1 : 99);
  return d[a.length][b.length];
}

function tokenDistance(a: string[], b: string[]) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
}

/** Names a fixed term: acronyms, words with digits or inner capitals, capitalized words past the first, inline math. */
function fixedTerms(latex: string, plain: string) {
  const out = new Set<string>();
  for (const m of latex.matchAll(/\$[^$]+\$/g)) out.add(m[0].replace(/\s+/g, ''));
  const toks = words(plain);
  toks.forEach((t, i) => {
    if (/^[A-Z]{2,}/.test(t) || /\d/.test(t) && /[A-Za-z]/.test(t) || /[a-z][A-Z]/.test(t) || (i > 0 && /^[A-Z][a-z]/.test(t) && !/[.!?:]$/.test(toks[i - 1]))) out.add(t.replace(/[’']s$/, ''));
  });
  return out;
}

/** The passage's working terminology: content words used three or more times. */
export function passageTerms(plainSentences: string[]) {
  const n = new Map<string, number>();
  for (const s of plainSentences) for (const w of content(s)) if (w.length >= 5) n.set(w, (n.get(w) || 0) + 1);
  return new Set([...n].filter(([, c]) => c >= 3).map(([w]) => w));
}

export async function guard(before: string, after: string, ctx: GuardContext): Promise<GuardReport> {
  const reasons: string[] = [];
  // Invisible and unusual characters, and non-ASCII characters the original did not have.
  const inv = (s: string) => (s.match(INVISIBLE) || []).length;
  if (inv(after) > inv(before)) reasons.push('adds an invisible, zero-width or unusual space character');
  for (const ch of new Set([...after].filter(c => c.codePointAt(0)! > 0x7e && !IS_INVISIBLE.test(c)))) {
    if (count(after, ch) > count(before, ch)) {
      const code = 'U+' + ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0');
      reasons.push(/\p{L}|\p{M}|\p{N}/u.test(ch) ? `non-ASCII letter "${ch}" (${code}) not in the original (possible homoglyph)` : `non-ASCII character "${ch}" (${code}) not in the original`);
    }
  }

  const pb = toPlain(before, ctx.macros), pa = toPlain(after, ctx.macros);
  // Spelling: words new to the passage must be English words.
  const old = new Set(words(pb).map(lower));
  const fresh = [...new Set(words(pa).filter(w => /^[A-Za-z][a-z'’-]*$/.test(w) && w.length >= 3 && !old.has(lower(w)) && !ctx.vocabulary.has(lower(w))).map(w => lower(w).replace(/[’']s$/, '')))];
  let heuristicSpelling = false;
  if (fresh.length) {
    const parts = fresh.flatMap(w => w.split('-').filter(Boolean));
    const known = await ctx.known(parts);
    if (known) { const bad = parts.filter((_, i) => !known[i]); if (bad.length) reasons.push(`possible misspelling: ${bad.map(w => `"${w}"`).join(', ')}`); }
    else {
      // No word list: a new word of five or more letters one or two edits from an
      // original word, and not an inflection of it, reads as a typo.
      heuristicSpelling = true;
      const near = fresh.filter(w => w.length >= 5 && [...old].some(o => o.length >= 5 && w !== o && editDistance(w, o) <= 2 && !w.startsWith(o.slice(0, -1)) && !o.startsWith(w.slice(0, -1))));
      if (near.length) reasons.push(`possible typo (no word list; near an original word): ${near.map(w => `"${w}"`).join(', ')}`);
    }
  }

  // Technical terms: fixed terms must survive and no new ones may appear.
  const fb = fixedTerms(before, pb), fa = fixedTerms(after, pa);
  const hasTerm = (set: Set<string>, t: string) => [...set].some(x => lower(x) === lower(t) || stem(x) === stem(t));
  const lostFixed = [...fb].filter(t => !hasTerm(fa, t) && !lower(pa).includes(lower(t)));
  if (lostFixed.length) reasons.push(`technical term changed or dropped: ${lostFixed.map(t => `"${t}"`).join(', ')}`);
  const passage = lower(ctx.sentences.map(s => toPlain(s, ctx.macros)).join(' '));
  const newFixed = [...fa].filter(t => !hasTerm(fb, t) && !passage.includes(lower(t)) && !ctx.vocabulary.has(lower(t)));
  if (newFixed.length) reasons.push(`introduces a term the passage does not use: ${newFixed.map(t => `"${t}"`).join(', ')}`);
  // The passage's recurring terms count as swapped when one disappears while unfamiliar content words arrive.
  const cb = new Set(content(pb)), ca = new Set(content(pa));
  const lostTerms = [...cb].filter(w => ctx.terms.has(w) && !ca.has(w));
  const arrivals = [...ca].filter(w => !cb.has(w) && !ctx.vocabulary.has(w));
  if (lostTerms.length && arrivals.length) reasons.push(`terminology swapped: ${lostTerms.map(w => `"${w}"`).join(', ')} replaced (new words: ${arrivals.slice(0, 4).map(w => `"${w}"`).join(', ')})`);

  // Coherence: the rewrite keeps its own sentence's content and stays one or two sentences.
  const overlap = (a: Set<string>, b: Set<string>) => a.size ? [...a].filter(w => b.has(w)).length / a.size : 1;
  const own = overlap(cb, ca);
  if (cb.size >= 3 && own < 0.3) reasons.push(`keeps only ${Math.round(own * 100)}% of the original sentence's content words`);
  ctx.sentences.forEach((s, j) => {
    if (j === ctx.index) return;
    const other = new Set(content(toPlain(s, ctx.macros)));
    if (other.size >= 3 && overlap(ca, other) > Math.max(0.5, overlap(ca, cb) + 0.15)) reasons.push(`reads like sentence ${j + 1} moved here, not a rewrite of this one`);
  });
  // A word or two swapped for synonyms changes no rhythm or clarity; it only nudges a detector.
  const tb = words(pb).map(lower), ta = words(pa).map(lower);
  if (Math.abs(tb.length - ta.length) <= 1 && tokenDistance(tb, ta) <= 2) reasons.push('only swaps a word or two for synonyms; rewrite the sentence or leave it');
  const parts = pa.split(/(?<=[.!?])\s+(?=[A-Z])/).filter(s => words(s).length >= 3);
  if (parts.length > 2) reasons.push(`splits one sentence into ${parts.length}`);
  return { ok: reasons.length === 0, reasons, heuristicSpelling };
}
