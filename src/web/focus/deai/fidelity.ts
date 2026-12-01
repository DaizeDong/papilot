/* Fidelity of a rewrite: what a de-AI pass must never do. It must not add
 * or drop numbers, macros, citations, labels or references, and must not
 * strengthen a claim (suggest < indicate < show < demonstrate < establish <
 * prove; dropping a hedge counts as strengthening). */
import { wordDiff } from '../latex.ts';
import { toPlain } from './plain.ts';

export interface Fidelity {
  numbersAdded: string[]; numbersRemoved: string[]; macrosAdded: string[]; macrosRemoved: string[];
  citesRemoved: string[]; labelsRemoved: string[]; refsRemoved: string[]; strengthUps: { before: string; after: string }[]; ok: boolean;
}

const FORMATTING = new Set('cite citep citet citealp citeauthor citeyear nocite ref cref Cref eqref autoref pageref label textbf textit emph texttt textsc underline mbox text footnote url href item begin end paragraph section subsection subsubsection ldots dots cdot times frac left right mathbf mathrm mathcal mathbb hat bar tilde sim approx le ge leq geq in sum prod log exp min max top'.split(' '));
const keys = (latex: string, re: RegExp) => [...latex.matchAll(re)].flatMap(m => m[1].split(',').map(k => k.trim())).filter(Boolean);
const missing = (before: string[], after: string[]) => { const left = new Set(after); return [...new Set(before)].filter(k => !left.has(k)); };
// Multiset difference: every copy of a number counts.
function minus(a: string[], b: string[]) {
  const pool = new Map<string, number>(); for (const x of b) pool.set(x, (pool.get(x) || 0) + 1);
  return a.filter(x => { const n = pool.get(x) || 0; if (n) { pool.set(x, n - 1); return false; } return true; });
}
const CITE = /\\(?:no)?cite[a-zA-Z]*\*?(?:\[[^\]]*\]){0,2}\{([^}]*)\}/g, LABEL = /\\label\{([^}]*)\}/g, REF = /\\(?:[cC]ref|ref|eqref|autoref|pageref)\*?\{([^}]*)\}/g;
// Numbers as the reader sees them: not inside citation keys, labels or reference keys.
const numbers = (latex: string) => latex.replace(/(^|[^\\])%.*$/gm, '$1').replace(CITE, '').replace(LABEL, '').replace(REF, '').replace(/\\(?:begin|end)\{[^}]*\}/g, '')
  .match(/\d+(?:[.,]\d+)*(?:\s*\\?%)?/g)?.map(n => n.replace(/\s|\\/g, '')) || [];
const macros = (latex: string) => [...latex.matchAll(/\\([A-Za-z]+)/g)].map(m => m[1]).filter(name => !FORMATTING.has(name));

const LADDER: [RegExp, number][] = [[/^suggest/i, 0], [/^indicat/i, 1], [/^show/i, 2], [/^demonstrat/i, 3], [/^establish/i, 4], [/^prov(?:e|es|ed|en|ing)$/i, 5]];
const level = (word: string) => LADDER.find(([re]) => re.test(word))?.[1] ?? -1;
const strongest = (text: string) => Math.max(-1, ...(text.match(/[A-Za-z]+/g) || []).map(level));
const HEDGE = /\b(?:may|might|could|likely|possibly|perhaps|potentially|probably|appears? to|seems? to)\b/gi;
const BOOST = /\b(?:clearly|conclusively|undoubtedly|definitively|unequivocally|always|certainly)\b/gi;
const tally = (text: string, re: RegExp) => { const m = new Map<string, number>(); for (const w of text.match(re) || []) m.set(w.toLowerCase(), (m.get(w.toLowerCase()) || 0) + 1); return m; };

function strengthUps(beforeLatex: string, afterLatex: string) {
  const before = toPlain(beforeLatex), after = toPlain(afterLatex), out: { before: string; after: string }[] = [];
  // A weaker verb replaced by a stronger one, read off the word diff.
  const diff = wordDiff(before, after);
  for (let i = 0; i < diff.length - 1; i++) {
    const [a, b] = [diff[i], diff[i + 1]];
    const del = a.kind === 'del' ? a : b.kind === 'del' ? b : null, ins = a.kind === 'ins' ? a : b.kind === 'ins' ? b : null;
    if (!del || !ins || del === ins) continue;
    const from = strongest(del.text), to = strongest(ins.text);
    if (from >= 0 && to > from) { out.push({ before: del.text.trim() || "(无)", after: ins.text.trim() }); i++; }
  }
  // Strong verbs (demonstrate and above) the rewrite has more of than the original.
  const strong = (text: string) => (text.match(/[A-Za-z]+/g) || []).filter(w => level(w) >= 3).map(w => w.toLowerCase());
  for (const w of minus(strong(after), strong(before))) if (!out.some(x => x.after.toLowerCase().includes(w))) out.push({ before: '(原文没有)', after: w });
  // Hedges dropped and certainty adverbs added.
  const hb = tally(before, HEDGE), ha = tally(after, HEDGE);
  for (const [w, n] of hb) if ((ha.get(w) || 0) < n) out.push({ before: w, after: '(限定词被删)' });
  const bb = tally(before, BOOST), ba = tally(after, BOOST);
  for (const [w, n] of ba) if ((bb.get(w) || 0) < n) out.push({ before: '(原文没有)', after: w });
  return out;
}

export function compare(beforeLatex: string, afterLatex: string): Fidelity {
  const nb = numbers(beforeLatex), na = numbers(afterLatex), mb = macros(beforeLatex), ma = macros(afterLatex);
  const result = {
    numbersAdded: [...new Set(minus(na, nb))], numbersRemoved: [...new Set(minus(nb, na))],
    macrosAdded: missing(ma, mb), macrosRemoved: missing(mb, ma),
    citesRemoved: missing(keys(beforeLatex, CITE), keys(afterLatex, CITE)),
    labelsRemoved: missing(keys(beforeLatex, LABEL), keys(afterLatex, LABEL)),
    refsRemoved: missing(keys(beforeLatex, REF), keys(afterLatex, REF)),
    strengthUps: strengthUps(beforeLatex, afterLatex),
  };
  return { ...result, ok: Object.values(result).every(list => list.length === 0) };
}
