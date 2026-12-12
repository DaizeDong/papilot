/* The rare-word part of the AI-trace check: lowercase prose words that are
 * neither common English (common-words.json, from wordfreq) nor ordinary in
 * ML and systems papers (technical-words.json) nor in the paper's glossary. */
import commonFile from './common-words.json';
import technicalFile from './technical-words.json';
import { sentences } from './plain.ts';

/** Names the paper defines: an array, or an object whose keys are the names. */
export type Glossary = string[] | Record<string, unknown>;
export interface RareWord { word: string; start: number; end: number; count: number }

// The list runs from most to least frequent; only its first stem_count words
// vouch for an inflected form, so a base word at the threshold (incur) does
// not make its rarer inflection (incurring) common.
const LIST = commonFile.words.split(' ');
const COMMON = new Set(LIST), STEM = new Set(LIST.slice(0, commonFile.stem_count));
const TECHNICAL = new Set(technicalFile.words as string[]);

// Simple stems: an inflection ending removed, then a dropped e restored, a
// doubled consonant undone or a final i turned back into y.
function stems(w: string): string[] {
  const out: string[] = [];
  for (const suffix of ['s', 'es', 'ed', 'ing', 'ly', 'ally', 'er', 'est']) {
    if (!w.endsWith(suffix) || w.length - suffix.length < 3) continue;
    const stem = w.slice(0, -suffix.length);
    out.push(stem, stem + 'e');
    if (/([a-z])\1$/.test(stem)) out.push(stem.slice(0, -1));
    if (stem.endsWith('i')) out.push(stem.slice(0, -1) + 'y');
  }
  // British spellings: normalise, behaviour.
  const us = w.replace(/is(e|es|ed|ing|er|ers|ation|ations)$/, 'iz$1').replace(/our(s|ed|ing|ite|al|ally)?$/, 'or$1');
  if (us !== w) out.push(us);
  return out;
}

/** Whether a lowercase word, or a stem of it, is on one of the lists. */
export function knownWord(word: string, extra?: Set<string>): boolean {
  const on = (w: string) => COMMON.has(w) || TECHNICAL.has(w) || Boolean(extra?.has(w));
  if (on(word)) return true;
  const base = (w: string) => STEM.has(w) || TECHNICAL.has(w) || Boolean(extra?.has(w));
  const first = stems(word);
  return first.some(base) || first.some(s => stems(s).some(base));
}

/** The glossary's words in lowercase, one entry per word of each name. */
export function glossaryWords(glossary?: Glossary): Set<string> {
  const out = new Set<string>();
  for (const name of Array.isArray(glossary) ? glossary : Object.keys(glossary ?? {})) for (const w of String(name).toLowerCase().match(/[a-z]+/g) || []) out.add(w);
  return out;
}

const MIN_LETTERS = 5;

/** Rare words in plain reading text, one entry per distinct word at its first
 *  occurrence. A hyphenated compound is rare when one of its parts is. */
export function rareWords(text: string, glossary?: Glossary, skip?: (start: number, end: number) => boolean): RareWord[] {
  const extra = glossaryWords(glossary);
  const initial = new Set(sentences(text).map(s => s.start + (/^[^A-Za-z]*/.exec(s.text)?.[0].length ?? 0)));
  const rare = (part: string) => part.length >= MIN_LETTERS && /^[a-z]+$/.test(part) && !knownWord(part, extra);
  const found = new Map<string, RareWord>();
  for (const m of text.matchAll(/[A-Za-z][A-Za-z'’-]*/g)) {
    const token = m[0].replace(/['’]s$/, '').replace(/['’-]+$/, ''), start = m.index!, end = start + token.length;
    // Part of a file name, path, identifier, address or call, not a word.
    if (/[\w./\\@#=]/.test(text[start - 1] ?? ' ') || /[_/\\@=(\d]/.test(text[start + m[0].length] ?? ' ') || /^\.[A-Za-z]/.test(text.slice(end, end + 2))) continue;
    let word = token;
    if (/[A-Z]/.test(token)) {
      // A capital inside a sentence marks a name; a sentence opener is read in lowercase.
      if (!initial.has(start) || !/^[A-Z][a-z'’-]+$/.test(token)) continue;
      word = token.toLowerCase();
      if (new RegExp(`[a-z,;]\\s+${token}\\b`).test(text)) continue; // the same capitalised form inside a sentence: a name
    }
    if (!word.split(/[-'’]/).some(rare) || skip?.(start, end)) continue;
    const seen = found.get(word);
    if (seen) seen.count++; else found.set(word, { word, start, end, count: 1 });
  }
  return [...found.values()];
}

/** Names used across a document: the lowercase forms of words written with a
 *  capital inside a sentence at least twice, and of capitalised words that the
 *  document never writes in lowercase (a product name that only opens
 *  sentences). Pass them as glossary entries so a name that opens a sentence
 *  is not read as a rare word. */
export function properNames(texts: string[]): string[] {
  const seen = new Map<string, number>(), lower = new Set<string>(), capital = new Set<string>();
  for (const text of texts) {
    for (const m of text.matchAll(/[a-z,;]\s+([A-Z][a-z]{4,})(?![\w-])/g)) seen.set(m[1].toLowerCase(), (seen.get(m[1].toLowerCase()) || 0) + 1);
    for (const m of text.matchAll(/\b[A-Za-z][a-z]{4,}\b/g)) (m[0] === m[0].toLowerCase() ? lower : capital).add(m[0].toLowerCase());
  }
  return [...new Set([...[...seen].filter(([, n]) => n >= 2).map(([w]) => w), ...[...capital].filter(w => !lower.has(w))])];
}
