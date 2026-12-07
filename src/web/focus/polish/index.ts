/* Detail polish: entry point. polish() reads a LaTeX, Markdown or HTML
 * source, runs every source-level check in the pass order of rules.json,
 * applies the fixes that cannot change meaning when asked, and lists the rules that need the
 * rendered PDF, the plot scripts or a person, with the places to look. */
import rulesFile from './rules.json';
import { lineCol, lineStarts, type Doc, type Edit, type Finding, type Format, type Level, type Options } from './core.ts';
import { ALL_CHECKS, makeCtx } from './checks.ts';
import { parseLatex } from './latex.ts';
import { parseMarkup } from './markup.ts';

export interface Rule { id: string; title: string; area: string; areaName: string; level: Level; check: string; pass: number; locate?: string; fixNote?: string }
export const RULES = (rulesFile as { rules: Rule[] }).rules;
const RULE = new Map(RULES.map(r => [r.id, r]));

export interface ChecklistItem { rule: Rule; where: { line: number; label: string }[] }
export interface PolishResult { doc: Doc; findings: Finding[]; checklist: ChecklistItem[]; fixed?: string; applied: number }

export function formatOf(file: string): Format {
  return /\.(tex|ltx|sty)$/i.test(file) ? 'latex' : /\.html?$/i.test(file) ? 'html' : 'markdown';
}

export function polish(src: string, format: Format, opts: Options = {}, applyFixes = false): PolishResult {
  const doc = format === 'latex' ? parseLatex(src) : parseMarkup(src, format);
  const ctx = makeCtx(doc, opts);
  for (const check of ALL_CHECKS) check(ctx);
  // One report per rule and place; order by pass, then position.
  const seen = new Set<string>();
  const findings = ctx.out.filter(f => {
    const k = `${f.id}@${f.pos}`;
    if (seen.has(k)) return false;
    seen.add(k); return true;
  }).sort((a, b) => (RULE.get(a.id)?.pass ?? 99) - (RULE.get(b.id)?.pass ?? 99) || a.pos - b.pos);
  for (const f of findings) if (f.fix?.length) f.apply = applies(src, f);
  const result: PolishResult = { doc, findings, checklist: checklist(doc), applied: 0 };
  if (applyFixes) {
    const { text, applied } = applyEdits(src, findings);
    result.fixed = text; result.applied = applied;
  }
  return result;
}

/** Case rules: an edit that only capitalizes is applied; one that lowercases
 *  a word ("Plan A" -> "Plan a") is suggested. */
const CASE_RULES = new Set(['DP-50', 'DP-98', 'DP-102', 'DP-103']);
const capitalizes = (orig: string, text: string) => orig.length === text.length && [...orig].every((ch, i) => ch === text[i] || ch.toUpperCase() === text[i]);

/** --fix is conservative: a finding's edits are applied only when the rule
 *  is auto-fix in rules.json, the check did not mark the edit unsafe, and,
 *  for case rules, the edit only capitalizes. Everything else is reported
 *  with its suggested edit. docs/detail-polish.md lists the rules. */
function applies(src: string, f: Finding) {
  if (RULE.get(f.id)?.level !== 'auto-fix' || f.safe === false) return false;
  if (CASE_RULES.has(f.id)) return f.fix!.every(e => capitalizes(src.slice(e.start, e.end), e.text));
  return true;
}

/** Applies each applicable finding's edits as a group, skipping groups that
 *  overlap an edit already taken. Earlier passes win. */
export function applyEdits(src: string, findings: Finding[]) {
  const taken: Edit[] = [];
  // Replacements may not overlap; an insertion may sit at either end of a
  // replacement or beside another insertion, but not inside a replacement.
  const clash = (a: Edit, b: Edit) => a.start < b.end && b.start < a.end
    || (a.start === a.end && a.start > b.start && a.start < b.end) || (b.start === b.end && b.start > a.start && b.start < a.end);
  let applied = 0;
  for (const f of findings) {
    if (!f.fix?.length || !f.apply) continue;
    if (f.fix.some(e => taken.some(t => clash(e, t)))) continue;
    taken.push(...f.fix); f.fixed = true; applied++;
  }
  // Apply from the end; at one position a replacement goes before the
  // insertions there, and earlier insertions end up first in the text.
  const order = taken.map((e, i) => ({ e, i })).sort((a, b) => b.e.start - a.e.start || b.e.end - a.e.end || b.i - a.i);
  let text = src;
  for (const { e } of order) text = text.slice(0, e.start) + e.text + text.slice(e.end);
  return { text, applied };
}

/** Where to look for each checklist rule in this document. */
function checklist(doc: Doc): ChecklistItem[] {
  const starts = lineStarts(doc.src);
  const at = (pos: number) => lineCol(starts, pos).line;
  const figs = doc.floats.filter(f => f.kind === 'figure'), tabs = doc.floats.filter(f => f.kind === 'table');
  const name = (f: (typeof doc.floats)[number]) => f.number ? `${f.kind === 'figure' ? 'Figure' : 'Table'} ${f.number}` : f.label ?? f.kind;
  const places: Record<string, { line: number; label: string }[]> = {
    figures: figs.map(f => ({ line: at(f.start), label: name(f) })),
    tables: [...tabs.map(f => ({ line: at(f.start), label: name(f) })), ...doc.tables.filter(t => !t.float).map(t => ({ line: at(t.start), label: 'table' }))],
    floats: doc.floats.map(f => ({ line: at(f.start), label: name(f) })),
    captions: doc.captions.map(c => ({ line: at(c.start), label: (c.float ? name(c.float) : 'caption') })),
    headings: doc.headings.filter(h => !h.runIn).map(h => ({ line: at(h.start), label: h.text.slice(0, 50) })),
    runin: doc.headings.filter(h => h.runIn).map(h => ({ line: at(h.start), label: h.text.slice(0, 50) })),
    equations: doc.math.filter(m => /^\\begin|^\\\[|^\$\$/.test(doc.src.slice(m.start, m.start + 7))).map(m => ({ line: at(m.start), label: 'display' })),
    lists: doc.lists.map(l => ({ line: at(l.start), label: `${l.kind}, ${l.items.length} items` })),
    title: [{ line: at(doc.body.start), label: 'title block' }],
    preamble: doc.format === 'latex' ? [{ line: 1, label: 'preamble' }] : [],
    teaser: figs.slice(0, 1).map(f => ({ line: at(f.start), label: name(f) })),
    pdf: [{ line: 0, label: 'compiled PDF' }],
    plots: figs.map(f => ({ line: at(f.start), label: `${name(f)} (plot script)` })),
    document: [{ line: 0, label: 'whole document' }],
  };
  return RULES.filter(r => r.level === 'checklist').map(r => ({ rule: r, where: (places[r.locate ?? 'document'] ?? places.document).slice(0, 12) }))
    .filter(i => i.where.length);
}

export type { Finding, Options, Format };
