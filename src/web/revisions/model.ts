import { diffArrays } from 'diff';

/* Revision review: a document and the changes that produced it, from a change
 * log, from a comparison with an earlier version, or from both. Each change
 * is placed in the current text as hunks (character ranges with the text they
 * replaced), so the page can highlight it, number it and revert it. */

/** One line of a change log (JSON lines). */
export interface LogEntry { stage: string; file?: string; location?: string; before: string; after: string; reason?: string; owner_text?: boolean }

/** A replaced range of the current text: [start, end) took the place of `removed`. */
export interface Hunk { start: number; end: number; removed: string }

export interface Change {
  id: string;
  /** The label shown on its marker: the log line number, or ?1, ?2 for unlogged differences. */
  label: string;
  stage: string;
  /** Index into Review.stages; the last stage is the unlogged one when present. */
  stageIndex: number;
  file: string;
  location: string;
  reason: string;
  /** The change edits the author's own wording. */
  owner: boolean;
  before: string;
  after: string;
  /** Where it sits in the current text; empty for changes outside the document. */
  hunks: Hunk[];
  /** Why a logged text change could not be placed, if it could not. */
  missing?: string;
}

export interface Review { text: string; stages: string[];
  /** The last stage holds differences the log does not cover; `generated` when it was added for differences at all. */
  unlogged: boolean; generated: boolean; inText: Change[]; outside: Change[]; changes: Change[] }

export interface ReviewInput { text: string; base?: string; log?: LogEntry[]; name?: string }

const tokens = (s: string) => s.match(/\s+|[^\s]+/g) || [];

/** Word-level hunks that turn `before` into `after`, in `after` coordinates plus an offset. */
export function hunksBetween(before: string, after: string, offset = 0): Hunk[] {
  const out: Hunk[] = [];
  let pos = offset, gap = '';
  for (const part of diffArrays(tokens(before), tokens(after))) {
    const text = part.value.join('');
    if (!part.added && !part.removed) {
      // A single space between two edits reads as one edit.
      if (/^\s+$/.test(text) && part.value.length === 1) gap = text; else gap = '';
      pos += text.length;
      continue;
    }
    let last = out[out.length - 1];
    if (last && gap && last.end + gap.length === pos) { last.end = pos; last.removed += gap; }
    else if (!last || last.end !== pos) { last = { start: pos, end: pos, removed: '' }; out.push(last); }
    gap = '';
    if (part.added) { pos += text.length; last.end = pos; } else last.removed += text;
  }
  return out;
}

/** Word-level difference for display. */
export function wordDiff(before: string, after: string): { kind: 'same' | 'del' | 'ins'; text: string }[] {
  return diffArrays(tokens(before), tokens(after)).map(p => ({ kind: p.added ? 'ins' : p.removed ? 'del' : 'same', text: p.value.join('') }));
}

/** Reads a change log; blank lines are skipped and a bad line names its number. */
export function parseLog(source: string): LogEntry[] {
  return source.split(/\r?\n/).flatMap((line, i) => {
    if (!line.trim()) return [];
    let value: unknown;
    try { value = JSON.parse(line); } catch { throw new Error(`Line ${i + 1} of the change log is not JSON.`); }
    const e = value as Partial<LogEntry>;
    if (!e || typeof e !== 'object' || typeof e.before !== 'string' || typeof e.after !== 'string') throw new Error(`Line ${i + 1} of the change log needs "before" and "after" strings.`);
    return [{ stage: typeof e.stage === 'string' && e.stage.trim() ? e.stage : 'Unstaged', file: typeof e.file === 'string' ? e.file : '', location: typeof e.location === 'string' ? e.location : '',
      before: e.before, after: e.after, reason: typeof e.reason === 'string' ? e.reason : '', owner_text: e.owner_text === true }];
  });
}

const baseName = (file: string) => file.replace(/\\/g, '/').split('/').pop()!.toLowerCase();

export function buildReview({ text, base, log = [], name = '' }: ReviewInput): Review {
  const stages: string[] = [];
  for (const e of log) if (!stages.includes(e.stage)) stages.push(e.stage);
  const ofDocument = (e: LogEntry) => !e.file || !name || baseName(e.file) === baseName(name);
  const logged: Change[] = log.map((e, i) => ({ id: String(i), label: String(i + 1), stage: e.stage, stageIndex: stages.indexOf(e.stage), file: e.file || name, location: e.location || '',
    reason: e.reason || '', owner: Boolean(e.owner_text), before: e.before, after: e.after, hunks: [] }));

  // Where each document entry's new text sits now.
  const spans = new Map<number, [number, number]>();
  log.forEach((e, i) => {
    if (!ofDocument(e)) return;
    if (!e.after) { logged[i].missing = 'nothing to find: the new text is empty'; return; }
    const at: number[] = [];
    for (let k = text.indexOf(e.after); k >= 0; k = text.indexOf(e.after, k + 1)) at.push(k);
    if (!at.length) { logged[i].missing = 'the new text is not in the document'; return; }
    spans.set(i, [at[0], at[0] + e.after.length]);
    (logged[i] as Change & { at?: number[] }).at = at;
  });

  const extra: Change[] = [];
  if (base !== undefined) {
    const all = hunksBetween(base, text);
    // An entry whose text occurs more than once takes the occurrence holding a difference.
    for (const [i, span] of spans) {
      const at = (logged[i] as Change & { at?: number[] }).at || [];
      const hit = at.find(k => all.some(h => k <= h.start && h.start <= k + log[i].after.length));
      if (hit !== undefined) spans.set(i, [hit, hit + log[i].after.length]); else spans.set(i, span);
    }
    for (const h of all) {
      let owner = -1, size = Infinity;
      // The smallest entry whose new text the difference touches; a difference may run past an entry's edge.
      for (const [i, [s, e]] of spans) if ((h.start === h.end ? s <= h.start && h.start <= e : s < h.end && h.start < e) && e - s < size) { owner = i; size = e - s; }
      if (owner >= 0) logged[owner].hunks.push(h);
      else extra.push({ id: 'u' + extra.length, label: '?' + (extra.length + 1), stage: '', stageIndex: -1, file: name, location: '', reason: '', owner: false, before: h.removed, after: text.slice(h.start, h.end), hunks: [h] });
    }
    for (const i of spans.keys()) if (!logged[i].hunks.length) logged[i].missing = 'no difference from the earlier version touches its new text';
  } else {
    for (const [i, [s]] of spans) logged[i].hunks = hunksBetween(log[i].before, log[i].after, s);
  }
  for (const c of logged) delete (c as Change & { at?: number[] }).at;

  const unlogged = extra.length > 0;
  if (unlogged) {
    const label = log.length ? 'Unlogged' : 'Changes';
    stages.push(label);
    for (const c of extra) { c.stage = label; c.stageIndex = stages.length - 1; }
  }
  const start = (c: Change) => c.hunks[0]?.start ?? Infinity;
  const inText = [...logged.filter(c => c.hunks.length), ...extra].sort((a, b) => start(a) - start(b));
  const outside = logged.filter(c => !c.hunks.length);
  return { text, stages, unlogged: unlogged && log.length > 0, generated: unlogged, inText, outside, changes: [...logged, ...extra] };
}

/** The document with the rejected changes put back as they were. */
export function applyDecisions(review: Review, rejected: (id: string) => boolean) {
  const hunks = review.inText.filter(c => rejected(c.id)).flatMap(c => c.hunks).sort((a, b) => b.start - a.start);
  let out = review.text;
  for (const h of hunks) out = out.slice(0, h.start) + h.removed + out.slice(h.end);
  return out;
}

/** A short stable key for remembering decisions about one document and log. */
export function reviewKey(review: Review) {
  let h = 2166136261;
  const s = review.text + '\u0000' + review.changes.map(c => c.stage + c.before + c.after).join('\u0000');
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}
