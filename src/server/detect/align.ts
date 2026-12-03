/* Every provider splits sentences its own way. The hub scores on one
 * canonical split (the AI-trace analyzer's) and maps each provider's
 * sentences onto it by character overlap. */
import { sentences as split } from '../../web/focus/deai/plain.ts';
import type { SentenceScore } from './types.ts';

export interface Span { text: string; start: number; end: number }

export const canonical = (text: string): Span[] => split(text).map(s => ({ text: s.text, start: s.start, end: s.start + s.text.length }));

// Finds each provider sentence in the passage, in order, tolerating changed whitespace.
function locate(text: string, parts: SentenceScore[]) {
  const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
  const flat: number[] = []; let squashed = '';
  for (let i = 0; i < text.length; i++) { const c = /\s/.test(text[i]) ? ' ' : text[i]; if (c === ' ' && squashed.endsWith(' ')) continue; squashed += c; flat.push(i); }
  let cursor = 0;
  return parts.map(p => {
    const needle = squash(p.text); if (!needle) return null;
    let at = squashed.indexOf(needle, cursor);
    if (at < 0) at = squashed.indexOf(needle.slice(0, Math.min(40, needle.length)), cursor);
    if (at < 0) return null;
    cursor = at + 1;
    const end = Math.min(flat.length - 1, at + needle.length - 1);
    return { start: flat[at], end: flat[end] + 1, ai: p.ai };
  });
}

/** Provider sentence scores mapped onto the canonical sentences: each takes the
 *  length-weighted mean of the provider sentences overlapping it. */
export function alignScores(text: string, spans: Span[], parts: SentenceScore[]): (number | null)[] {
  const found = locate(text, parts).filter((x): x is { start: number; end: number; ai: number } => Boolean(x));
  return spans.map(s => {
    let sum = 0, weight = 0;
    for (const f of found) { const o = Math.min(s.end, f.end) - Math.max(s.start, f.start); if (o > 0) { sum += f.ai * o; weight += o; } }
    return weight ? sum / weight : null;
  });
}

/** Character spans a vendor reports (start, end) turned into sentence scores. */
export const fromSpans = (text: string, items: { start: number; end: number; ai: number }[]): SentenceScore[] =>
  items.filter(i => i.end > i.start).map(i => ({ text: text.slice(i.start, i.end), ai: i.ai }));
