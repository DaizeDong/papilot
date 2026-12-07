/* Detail polish: the source-level checks. Each check reports findings by
 * rule id (see rules.json and docs/detail-polish.md); a finding may carry
 * the edits that fix it. An edit marked unsafe (it could change meaning) is
 * only suggested; index.ts decides which edits --fix applies.
 *
 * Protected spans (citations, refs, labels, URLs, code, math, macro
 * arguments, table syntax, styled runs; see core.ts) are enforced here, in
 * add(), for every rule except the few in MARKUP_RULES that inspect markup
 * on purpose: a finding that starts inside protected content is dropped,
 * and so is a finding whose edit would touch any protected span. */
import {
  BASE_LATEX_COLORS, COLOR_WORDS, INFORMAL, METRIC_DOWN, METRIC_UP, NUMBER_WORDS, STATS, STYLES, TYPOS, VARIETY,
  caseOf, cellNumber, cellPlain, diffEdits, lineCol, lineStarts, missingKind, sentences, titleCase, within,
  type Caption, type Doc, type Edit, type Finding, type Float, type Options, type Span, type Style, type Table,
} from './core.ts';

/** Rules about tables, floats, math, preamble, links and the log: they
 *  report on (and some edit) markup by design, so protection does not apply. */
const MARKUP_RULES = new Set(['DP-02', 'DP-03', 'DP-05', 'DP-07', 'DP-10', 'DP-15', 'DP-18', 'DP-19', 'DP-20', 'DP-21', 'DP-22',
  'DP-23', 'DP-24', 'DP-25', 'DP-28', 'DP-32', 'DP-33', 'DP-34', 'DP-35', 'DP-36', 'DP-37', 'DP-38', 'DP-40', 'DP-41', 'DP-43',
  'DP-44', 'DP-46', 'DP-47', 'DP-51', 'DP-53', 'DP-54', 'DP-56', 'DP-57', 'DP-58', 'DP-59', 'DP-62', 'DP-71', 'DP-73', 'DP-74',
  'DP-75', 'DP-77', 'DP-78', 'DP-82', 'DP-96', 'DP-99', 'DP-100', 'DP-105', 'DP-108', 'DP-109', 'DP-110', 'DP-111', 'DP-112',
  'DP-115', 'DP-116', 'DP-118', 'DP-119', 'DP-120', 'DP-125', 'DP-132', 'DP-134', 'DP-135', 'DP-137', 'DP-139', 'DP-140',
  'DP-142', 'DP-144', 'DP-145']);

export interface Ctx {
  doc: Doc; opts: Options; style: Style; out: Finding[]; keep: Set<string>; latex: boolean;
  /** `safe: false` marks an edit that could change meaning: it is suggested, never applied. */
  add(id: string, start: number, end: number, message: string, fix?: Edit | Edit[], safe?: boolean): void;
  prose(start: number, end: number): boolean;
  styledAt(pos: number, kind: string): boolean;
  sents: Span[];
}

export function makeCtx(doc: Doc, opts: Options): Ctx {
  const starts = lineStarts(doc.src);
  const keep = new Set<string>();
  const g = opts.glossary;
  // Names keep their casing: a one-word name as written ("pandas"), and in a
  // longer name the words with capitals or digits ("KV" in "KV cache", not "cache").
  for (const name of Array.isArray(g) ? g : Object.keys(g ?? {})) {
    const words = name.split(/\s+/);
    for (const w of words) if (words.length === 1 || /[A-Z0-9]/.test(w)) keep.add(w);
  }
  const sents: Span[] = [];
  for (const p of doc.paragraphs) sents.push(...sentences(doc.mask, p.start, p.end));
  const touches = (e: Edit) => doc.protected.some(p => e.start === e.end ? e.start > p.start && e.start < p.end : e.start < p.end && p.start < e.end);
  const ctx: Ctx = {
    doc, opts, style: STYLES[doc.format], out: [], keep, latex: doc.format === 'latex', sents,
    add(id, start, end, message, fix, safe) {
      const edits = fix ? (Array.isArray(fix) ? fix : [fix]) : undefined;
      if (!MARKUP_RULES.has(id)) {
        if (doc.protected.some(p => p.kind === 'content' && start >= p.start && start < p.end)) return;
        if (edits?.some(touches)) return;
      }
      const { line, col } = lineCol(starts, start);
      const ex = doc.src.slice(start, Math.max(end, start + 1)).replace(/\s+/g, ' ').trim();
      ctx.out.push({ id, line, col, pos: start, message, excerpt: ex.length > 90 ? ex.slice(0, 87) + '...' : ex, fix: edits, safe: safe === false ? false : undefined });
    },
    prose: (s, e) => s >= doc.body.start && e <= doc.body.end && doc.mask.slice(s, e) === doc.src.slice(s, e),
    styledAt: (pos, kind) => doc.styled.some(x => x.kind === kind && pos >= x.start && pos < x.end),
  };
  return ctx;
}

const re = (text: string, r: RegExp) => [...text.matchAll(r)];
const inCaption = (d: Doc, i: number) => d.captions.some(c => i >= c.start && i < c.end);
const inTable = (d: Doc, i: number) => d.tables.some(t => i >= t.start && i < t.end);
const inHeading = (d: Doc, i: number) => d.headings.some(h => i >= h.start && i < h.end);
const paraIndex = (d: Doc, i: number) => { let k = 0; for (let j = 0; j < d.paragraphs.length; j++) if (d.paragraphs[j].start <= i) k = j; return k; };
const sentenceAt = (c: Ctx, i: number) => c.sents.find(s => i >= s.start && i < s.end);
const caseWord = (orig: string, rep: string) => /^[A-Z]/.test(orig) ? rep[0].toUpperCase() + rep.slice(1) : rep;
const hex = (v: string) => v.replace('#', '').toUpperCase();

/* ---------------- A, B: color and emphasis semantics ---------------- */

function colorScope(c: Ctx): Span[] {
  const d = c.doc;
  const floatKeys = new Set(d.floats.map(f => f.label).filter(Boolean) as string[]);
  const paras = d.paragraphs.filter(p => d.refs.some(r => r.start >= p.start && r.start < p.end && (floatKeys.has(r.key) || /^(fig|tab)/i.test(r.key))));
  return [...d.captions, ...paras];
}

export function colorWords(c: Ctx) {
  const d = c.doc, map = new Map(Object.entries(c.opts.colors ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const words = [...new Set([...COLOR_WORDS, ...[...map.keys()].flatMap(k => k.split(/\s+/).slice(-1))])].join('|');
  const rx = new RegExp(`\\b(?:(light|dark|pale|deep|bright)[\\s-])?(${words})\\b`, 'gi');
  const seen = new Set<number>();
  for (const span of colorScope(c)) {
    for (const m of re(d.mask.slice(span.start, span.end), rx)) {
      const s = span.start + m.index!, e = s + m[0].length;
      if (seen.has(s)) continue; seen.add(s);
      if (!c.prose(s, e) || c.styledAt(s, 'color') || inHeading(d, s)) continue;
      // A color name that is a macro or attribute argument, not a word of
      // the sentence: {black}, [black], color=black, color:black, black!50.
      if (/[{[=:!]\s*$/.test(d.src.slice(Math.max(0, s - 2), s)) || /^\s*[}\]!]/.test(d.src.slice(e, e + 2))) continue;
      const after = d.src.slice(e, e + 20);
      if (/^-[A-Za-z]/.test(after) || /^\s+(team|teaming|hat|herring|tape|card|carpet|flag)\b/i.test(after)) continue;
      if (/^\s+(list|set|tokens?|region|zone|words?)\b/i.test(after)) {
        c.add('DP-09', s, e, `"${m[0]} ${after.trim().split(/\s/)[0]}" names a concept by color; highlight it in a pale version of ${m[2]}.`);
        continue;
      }
      const key = m[0].toLowerCase().replace('-', ' ');
      const alt = m[2].toLowerCase() === 'grey' ? 'gray' : m[2].toLowerCase() === 'gray' ? 'grey' : '';
      const value = map.get(key) ?? map.get(m[2].toLowerCase()) ?? (alt ? map.get(alt) : undefined);
      if (!value) {
        c.add('DP-01', s, e, `Color word "${m[0]}" is not set in the color it names${map.size ? ' (no entry in the color map)' : ' (pass --colors to fix)'}.`);
        continue;
      }
      let name: string | undefined;
      if (c.latex && /^#?[0-9a-f]{6}$/i.test(value)) for (const [n, h] of d.colorDefs) if (h && h === hex(value)) { name = n; break; }
      c.add('DP-01', s, e, `Set "${m[0]}" in the color it names.`, { start: s, end: e, text: c.style.color(d.src.slice(s, e), value, name) });
    }
  }
}

export function markerWords(c: Ctx) {
  const d = c.doc;
  const rx = /\b(bold(?:face|ed)?|underlin(?:e|ed|ing)|italic(?:s|ized)?|italicized)\b/gi;
  for (const m of re(d.mask, rx)) {
    const s = m.index!, e = s + m[0].length;
    if (!c.prose(s, e) || inHeading(d, s)) continue;
    const w = m[0].toLowerCase();
    const kind = w.startsWith('bold') ? 'bold' : w.startsWith('underlin') ? 'underline' : 'italic';
    if (c.styledAt(s, kind)) continue;
    const sent = sentenceAt(c, s);
    const ctxText = sent ? d.mask.slice(sent.start, sent.end) : '';
    if (!inCaption(d, s) && !/\b(best|second|highlight|denot|indicat|mark|shown|show|font|typeset|set in|emphas|top|results?|scores?)/i.test(ctxText)) continue;
    const word = d.src.slice(s, e);
    const text = kind === 'bold' ? c.style.bold(word) : kind === 'underline' ? c.style.underline(word) : c.style.italic(word);
    c.add('DP-14', s, e, `"${word}" names a typographic marker; set it in that marker.`, { start: s, end: e, text });
  }
  for (const m of re(d.mask, /\b(shaded|highlighted)\b/gi)) {
    const s = m.index!;
    if (inCaption(d, s) && c.prose(s, s + m[0].length) && !c.styledAt(s, 'color'))
      c.add('DP-14', s, s + m[0].length, `"${m[0]}" names a marker; set the word in that shading or highlight.`);
  }
}

export function colorSemantics(c: Ctx) {
  const d = c.doc;
  if (!c.latex) return;
  for (const cm of d.cmds) {
    if (!/^(textcolor|color|cellcolor|rowcolor|colorbox)$/.test(cm.name) || cm.start < d.body.start || cm.start >= d.body.end) continue;
    const a = cm.args.find(x => !x.opt);
    if (!a || cm.args[0]?.opt) continue;
    const name = d.src.slice(a.start, a.end).trim();
    if (!name || name.includes('!')) continue;
    if (!BASE_LATEX_COLORS.has(name) && !d.colorDefs.has(name)) c.add('DP-02', cm.start, cm.end, `Color "${name}" is not defined in the preamble.`);
    else if (BASE_LATEX_COLORS.has(name) && /^(textcolor|color)$/.test(cm.name) && !d.floats.some(f => cm.start > f.start && cm.start < f.end && f.kind === 'figure'))
      c.add('DP-03', cm.start, cm.end, `Raw hue "${name}" in the body; name the color by its role in the preamble and use a macro.`);
    if (/^(cellcolor|rowcolor)$/.test(cm.name) && /^(red|yellow|blue|green|orange|cyan|magenta|lime|purple|pink)$/.test(name))
      c.add('DP-24', cm.start, cm.end, `Saturated cell tint "${name}"; use a light tint such as gray!15.`);
  }
  const map = c.opts.colors ?? {};
  for (const [nm, h] of d.colorDefs) {
    if (/^(FF0000|00FF00|0000FF)$/.test(h)) c.add('DP-05', d.src.indexOf(nm), d.src.indexOf(nm) + nm.length, `Color "${nm}" is pure ${h}; use a muted, colorblind-safe value.`);
    const want = map[nm];
    if (want && /^#?[0-9a-f]{6}$/i.test(want) && h && hex(want) !== h) c.add('DP-02', d.src.indexOf(nm), d.src.indexOf(nm) + nm.length, `Color "${nm}" is ${h} here but ${hex(want)} in the color map; text and plots should share one value.`);
  }
  // Highlighted math terms should be echoed in the prose.
  for (const m of d.math) {
    const t = d.src.slice(m.start, m.end);
    if (!/\\(color|textcolor|boxed|colorbox|fbox)\b/.test(t)) continue;
    const p = d.paragraphs[paraIndex(d, m.start)];
    const near = d.mask.slice(Math.max(0, p.start - 600), Math.min(d.mask.length, p.end + 600));
    if (!/\b(box(ed)?|highlight|colou?r|red|blue|green|orange|purple|gray|grey)\b/i.test(near)) c.add('DP-10', m.start, m.end, 'Equation highlights a term, but the nearby text never refers to the highlight.');
  }
}

export function emphasisOnce(c: Ctx) {
  const d = c.doc, seen = new Map<string, number>();
  const spans = c.latex ? d.cmds.filter(x => x.name === 'emph' && x.start >= d.body.start && x.start < d.body.end).map(x => x.args.find(a => !a.opt)).filter(Boolean) as Span[]
    : d.styled.filter(x => x.kind === 'italic').map(x => ({ start: x.start + 1, end: x.end - 1 }));
  for (const s of spans) {
    const t = d.src.slice(s.start, s.end).trim().toLowerCase();
    if (t.split(/\s+/).length < 2 && t.length < 6) continue;
    if (seen.has(t)) c.add('DP-16', s.start, s.end, `"${t}" is italicized again; italicize a term only where it is defined.`);
    else seen.set(t, s.start);
  }
}

/* ---------------- C, D, E: tables ---------------- */

function boldCell(c: Ctx, text: string) { return c.latex ? /\\(textbf|bf|bfseries|best|first)\b/.test(text) : /^\s*(\*\*|__|<b>|<strong>)/.test(text); }
function underCell(c: Ctx, text: string) { return c.latex ? /\\(underline|uline|second)\b/.test(text) : /<u>|<ins>/.test(text); }
function direction(text: string): 'up' | 'down' | undefined {
  if (/↑|\\uparrow|higher|\(\+\)/.test(text)) return 'up';
  if (/↓|\\downarrow|lower/.test(text)) return 'down';
  const p = cellPlain(text).replace(/\s*\(.*\)\s*$/, '').replace(/[↑↓]/g, '').trim();
  if (METRIC_UP.test(p)) return 'up';
  if (METRIC_DOWN.test(p)) return 'down';
  return undefined;
}
function floatText(c: Ctx, f?: Float) {
  const d = c.doc;
  let t = f?.caption ? d.mask.slice(f.caption.start, f.caption.end) + ' ' + d.src.slice(f.caption.start, f.caption.end) : '';
  if (f?.label) for (const r of d.refs.filter(x => x.key === f.label)) { const p = d.paragraphs[paraIndex(d, r.start)]; t += ' ' + d.mask.slice(p.start, p.end); }
  if (f) t += ' ' + d.src.slice(f.start, f.end).replace(/^[\s\S]*\\begin\{tablenotes\}/, '');
  return t;
}

export function tables(c: Ctx) {
  const d = c.doc;
  const booktabs = /\{booktabs\}/.test(d.preamble);
  const marker = c.latex ? '--' : '–';
  const scales = new Map<string, { scale: string; pos: number }[]>();
  const glyphs = new Map<string, number>();
  const weights = new Map<string, number>();
  for (const t of d.tables) {
    const body = t.rows.filter(r => !r.header), head = t.rows.filter(r => r.header);
    const ncol = Math.max(0, ...t.rows.map(r => r.cells.length));
    const capText = floatText(c, t.float);
    const tsrc = d.src.slice(t.start, t.end);
    // DP-18, DP-19, DP-20, DP-21, DP-46 (LaTeX rules and spacing).
    if (c.latex) {
      const hl = re(tsrc, /\\hline\b/g).map(m => t.start + m.index!);
      if (hl.length) {
        const fix = booktabs ? hl.map((p, i) => ({ start: p, end: p + 6, text: i === 0 && p < (t.rows[0]?.start ?? Infinity) ? '\\toprule' : i === hl.length - 1 && p > (t.rows[t.rows.length - 1]?.start ?? 0) ? '\\bottomrule' : '\\midrule' })) : undefined;
        c.add('DP-18', hl[0], hl[0] + 6, `${hl.length} \\hline in a table; use booktabs rules${booktabs ? '' : ' (load booktabs first)'}.`, fix);
      }
      if (t.spec && t.spec.text.includes('|')) {
        const spec = t.spec.text.replace(/\|/g, '');
        c.add('DP-18', t.spec.start, t.spec.end, 'Vertical rules in the column spec.', { start: t.spec.start, end: t.spec.end, text: spec });
      } else if (t.spec && !/^@\{\}/.test(t.spec.text.trim()) && !/@\{\}$/.test(t.spec.text.trim()) && !/^[@!>]/.test(t.spec.text.trim())) {
        c.add('DP-21', t.spec.start, t.spec.end, 'Column spec without @{} at both ends; rules overhang the content.', { start: t.spec.start, end: t.spec.end, text: `@{}${t.spec.text.trim()}@{}` });
      }
      for (const line of re(tsrc, /^.*\\cmidrule.*$/gm)) {
        const cm = re(line[0], /\\cmidrule(?=\s*\{)/g);
        if (re(line[0], /\\cmidrule/g).length < 2 || !cm.length) continue;
        const base = t.start + line.index!;
        c.add('DP-19', base + cm[0].index!, base + line[0].length, 'Adjacent \\cmidrule without trim; the group rules touch.', cm.map(m => ({ start: base + m.index! + 9, end: base + m.index! + 9, text: '(lr)' })));
      }
      if (/\\multicolumn\{[^}]*\}\{[^}]*\}\{\s*\\underline/.test(tsrc)) c.add('DP-19', t.start, t.start + 20, 'Group header underlined; use \\cmidrule(lr) under the spanning header.');
      const w = re(tsrc, /\\(toprule|midrule|bottomrule)(\[[^\]]*\])?/g).map(m => m[1] + (m[2] ?? '')).filter((x, i, a) => a.indexOf(x) === i).sort().join(',');
      weights.set(w, (weights.get(w) ?? 0) + 1);
      const vs = /\\\\\[\s*-?\d/.exec(tsrc);
      if (vs) c.add('DP-46', t.start + vs.index, t.start + vs.index + vs[0].length, 'Row height set by \\\\[..] spacing; use \\arraystretch or struts.');
      const rb = d.cmds.find(x => x.name === 'resizebox' && x.start < t.start && x.end > t.end);
      if (rb) c.add('DP-43', rb.start, rb.end, 'Table scaled with \\resizebox; fit it with \\tabcolsep, a smaller font or shorter headers.');
      if (/\\cite[tp]?\{/.test(tsrc) && /colorlinks/.test(d.preamble)) c.add('DP-41', t.start, t.start + 10, 'Colored citation links inside a table compete with the data; make in-table citations black.');
    }
    // Per column.
    for (let col = 0; col < ncol; col++) {
      const cells = body.map(r => r.cells[col]).filter(Boolean);
      const nums = cells.map(x => ({ x, n: cellNumber(x.text) })).filter(v => v.n);
      const numeric = cells.length >= 2 && nums.length >= Math.max(2, 0.6 * cells.filter(x => !missingKind(x.text)).length);
      const header = head.length ? head[head.length - 1].cells[col] : undefined;
      const dir = header ? direction(header.text) : undefined;
      if (numeric) {
        // DP-32 precision.
        const counts = new Map<number, number>();
        for (const v of nums) counts.set(v.n!.decimals, (counts.get(v.n!.decimals) ?? 0) + 1);
        if (counts.size > 1 && nums.length >= 3) {
          const mode = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
          const off = nums.filter(v => v.n!.decimals !== mode);
          if (off.length < nums.length / 2) for (const v of off.slice(0, 3)) c.add('DP-32', v.x.start, v.x.end, `"${cellPlain(v.x.text)}" has ${v.n!.decimals} decimals; the column uses ${mode}.`);
        }
        // DP-33 alignment.
        const letter = t.columns?.[col];
        if (letter === 'l') c.add('DP-33', t.spec!.start, t.spec!.end, `Numeric column ${col + 1} is left-aligned; use r or a siunitx S column.`);
        // DP-38 best marking.
        if (dir) {
          const ref = (r: string) => /oracle|upper bound|gold|human|reference/i.test(r);
          const pool = nums.filter(v => !ref(body.find(r => r.cells[col] === v.x)?.cells[0]?.text ?? ''));
          const best = dir === 'up' ? Math.max(...pool.map(v => v.n!.value)) : Math.min(...pool.map(v => v.n!.value));
          for (const v of pool) if (boldCell(c, v.x.text) && v.n!.value !== best)
            c.add('DP-38', v.x.start, v.x.end, `Bold value ${cellPlain(v.x.text)} is not the best in its column (${best}, ${dir === 'up' ? 'higher' : 'lower'} is better).`);
        }
        // DP-145 scale.
        if (header && /acc|%|rate|f1|f\$_1|precision|recall|\bem\b|win|score/i.test(header.text)) {
          const vals = nums.map(v => v.n!.value);
          const scale = vals.every(v => Math.abs(v) <= 1) ? 'fraction' : vals.some(v => Math.abs(v) > 1 && Math.abs(v) <= 100) ? 'percent' : '';
          const key = cellPlain(header.text).toLowerCase().replace(/[↑↓]/g, '').trim();
          if (scale && key) scales.set(key, [...(scales.get(key) ?? []), { scale, pos: header.start }]);
        }
      }
      // DP-37 arrows.
      if (header && numeric && !/↑|↓|\\uparrow|\\downarrow/.test(header.text) && !/(higher|lower) (is|are) better|↑|↓|\\uparrow|\\downarrow/i.test(capText)) {
        const p = cellPlain(header.text).replace(/\s*\(.*\)\s*$/, '').trim();
        const up = METRIC_UP.test(p), down = METRIC_DOWN.test(p);
        if (up || down) c.add('DP-37', header.start, header.end, `Metric header "${p}" has no direction arrow.`,
          { start: header.end, end: header.end, text: c.latex ? (up ? ' $\\uparrow$' : ' $\\downarrow$') : (up ? ' ↑' : ' ↓') });
      }
      // DP-22 repeated values in a text column.
      if (!numeric && col > 0) {
        let run = 1;
        for (let i = 1; i < cells.length; i++) {
          const a = cellPlain(cells[i].text), b = cellPlain(cells[i - 1].text);
          run = a && a === b && !missingKind(cells[i].text) ? run + 1 : 1;
          if (run === 3) { c.add('DP-22', cells[i - 2].start, cells[i].end, `Column ${col + 1} repeats "${a}" on consecutive rows; group the rows with a section row instead.`); break; }
        }
      }
    }
    // DP-36, DP-119 missing values.
    const kinds = new Map<string, number>();
    const empties: { start: number; end: number }[] = [];
    for (const r of body) {
      let miss = 0, filled = 0;
      if (r.cells.length === 1 || /\\multicolumn\{\s*(\d+)/.test(r.cells[0]?.text ?? '') && r.cells.length <= 2) continue;
      r.cells.forEach((cell, i) => {
        if (i === 0) return;
        const k = missingKind(cell.text);
        if (k === 'empty') { empties.push(cell); miss++; }
        else if (k) { kinds.set(k, (kinds.get(k) ?? 0) + 1); miss++; }
        else filled++;
      });
      if (miss >= 2 && miss / (miss + filled) >= 0.3) {
        const reason = /not (available|reported|applicable)|unavailable|n\/a|out of budget|missing|--|–|—|not run|cannot|does not/i.test(capText);
        c.add('DP-119', r.start, r.end, `Row "${cellPlain(r.cells[0]?.text ?? '')}" is missing ${miss} of ${miss + filled} values${reason ? '' : ', and the caption gives no reason'}.`);
      }
    }
    const major = [...kinds.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (kinds.size > 1) for (const r of body) for (const cell of r.cells.slice(1)) {
      const k = missingKind(cell.text);
      if (k && k !== 'empty' && k !== major) c.add('DP-36', cell.start, cell.end, `Missing-value marker "${k}" differs from the table's "${major}".`, { start: cell.start, end: cell.end, text: major! });
    }
    const multirow = /\\multirow|rowspan/.test(tsrc);
    for (const e of empties.slice(0, 6)) c.add('DP-36', e.start, e.end, 'Blank table cell; use one missing-value marker.', multirow ? undefined : { start: e.start, end: e.end, text: (major ?? marker) + (c.latex ? '' : ' ') });
    // DP-23, DP-25, DP-35, DP-40, DP-135, DP-07/15, DP-28, DP-132.
    const ourIdx = body.findIndex(r => /\bours\b|\(ours\)|\\method\b|\\ours\b/i.test(r.cells[0]?.text ?? ''));
    if (ourIdx >= 0 && body.filter(r => /\bours\b|\\method\b|\\ours\b/i.test(r.cells[0]?.text ?? '')).length === 1) {
      const later = body.slice(ourIdx + 1);
      if (later.length && !later.some(r => r.ruleBefore)) c.add('DP-23', body[ourIdx].start, body[ourIdx].end, 'The proposed method sits among the baselines; put it last, after a \\midrule.');
    }
    for (const r of body) {
      const label = r.cells[0]?.text ?? '';
      if (/oracle|gold|upper[- ]bound|\brandom\b|scratch/i.test(label) && r.cells.slice(1).some(x => boldCell(c, x.text)))
        c.add('DP-25', r.start, r.end, `Reference row "${cellPlain(label)}" carries a bold best mark; gray it out and exclude it from best-marking.`);
      for (const cell of r.cells) {
        const fs = d.src.slice(cell.start, cell.end);
        for (const g of re(fs, /[✓✗✔✘]|\\checkmark|\\ding\{5[1-6]\}|\\[cx]mark\b/g)) { const k = /[✓✗✔✘]/.test(g[0]) ? 'unicode' : g[0].startsWith('\\ding') ? 'ding' : g[0] === '\\checkmark' ? 'checkmark' : 'macro'; if (!glyphs.has(k)) glyphs.set(k, cell.start); }
        const sn = /(?<![\\\w])[a-z][a-z0-9]*(?:\\?_[a-z0-9]+)+\b/.exec(fs);
        if (sn && c.prose(cell.start + sn.index, cell.start + sn.index + 1)) c.add('DP-132', cell.start + sn.index, cell.start + sn.index + sn[0].length, `Code identifier "${sn[0].replace(/\\_/g, '_')}" in a table; use the paper's name.`);
      }
    }
    const pmCells = body.flatMap(r => r.cells).filter(x => /\\pm|±/.test(x.text));
    if (pmCells.length) {
      if (pmCells.some(x => !/\\(tiny|scriptsize|footnotesize|textsubscript|small)|_\{?\\pm|\\color\{gray|\\textcolor\{gray|<sub>|<small>/.test(x.text)))
        c.add('DP-35', pmCells[0].start, pmCells[0].end, 'Full-size ± spread; print it smaller and de-emphasized through one macro.');
      if (!/\b(std|standard deviation|standard error|s\.?e\.?m|confidence|CI|interval|seeds|runs|trials)\b/i.test(capText)) c.add('DP-35', pmCells[0].start, pmCells[0].end, 'The caption does not say what the ± spread is (std over N seeds, 95% CI).');
    }
    const paren = body.flatMap(r => r.cells.slice(1)).find(x => /^\(\s*\d/.test(cellPlain(x.text)) && !/[±]|\\pm/.test(x.text));
    if (paren && !/parenthes|\(\s*\)|in brackets/i.test(capText)) c.add('DP-40', paren.start, paren.end, 'Parenthesized number with no caption note saying what the parentheses mean.');
    const sup = body.flatMap(r => r.cells).find(x => /\\dagger|†|\\ddagger|‡|\$\^\{?\*\}?\$|\\textsuperscript|<sup>/.test(x.text));
    if (sup && !/\\dagger|†|\\ddagger|‡|\\ast|\*|tablenotes|\\tnote|note/i.test(capText.replace(d.src.slice(t.start, t.end), ''))) c.add('DP-135', sup.start, sup.end, 'Cell marker (†, *) without a table note or caption entry that defines it.');
    const cellsSrc = body.flatMap(r => r.cells).map(x => x.text).join(' ');
    if ((c.latex ? /\\(cellcolor|rowcolor|textcolor|colorbox)/ : /color|background/).test(cellsSrc + (c.latex ? body.map(r => d.src.slice(r.start - 40, r.start)).join(' ') : '')) && !/colou?r|shad|tint|highlight|gray|grey|red|blue|green|orange|yellow|purple/i.test(capText))
      c.add('DP-07', t.start, t.start + 10, 'The table uses color, but the caption never says what the color means.');
    if (body.some(r => r.cells.some(x => boldCell(c, x.text))) && !/\bbold/i.test(capText)) c.add('DP-15', t.start, t.start + 10, 'Bold cells, but neither the caption nor the citing text says what bold means.');
    if (body.some(r => r.cells.some(x => underCell(c, x.text))) && !/underlin/i.test(capText)) c.add('DP-15', t.start, t.start + 10, 'Underlined cells, but neither the caption nor the citing text says what underline means.');
    // DP-98 header labels in Title Case.
    if (c.opts.caseRule !== 'sentence') for (const r of head) for (const cell of r.cells) {
      if (c.latex && /\\multicolumn|\\multirow|\\makecell|\\rotatebox|\\diagbox/.test(cell.text)) continue;
      if (!/^[A-Za-z][A-Za-z .,'&-]*$/.test(cell.text) || cell.text.length < 2) continue;
      const fixed = titleCase(cell.text, c.keep);
      if (fixed !== cell.text) c.add('DP-98', cell.start, cell.end, `Header "${cell.text}" is not in Title Case.`, diffEdits(cell.start, cell.text, fixed));
    }
  }
  if (glyphs.size > 1) for (const [k, pos] of [...glyphs.entries()].slice(1)) c.add('DP-28', pos, pos + 1, `Check marks come from ${glyphs.size} sources (${[...glyphs.keys()].join(', ')}); this one is "${k}". Use one macro.`);
  if (weights.size > 1 && c.latex) { const t = d.tables[1]; c.add('DP-20', t.start, t.start + 10, `Tables use ${weights.size} different rule-weight sets; keep one hierarchy.`); }
  for (const [k, list] of scales) if (new Set(list.map(x => x.scale)).size > 1) {
    const minor = list.filter(x => x.scale !== list[0].scale)[0];
    c.add('DP-145', minor.pos, minor.pos + k.length, `"${k}" is reported both as fractions and as percentages across tables.`);
  }
}

/* ---------------- F: captions ---------------- */

export function captions(c: Ctx) {
  const d = c.doc, rule = c.opts.caseRule ?? 'title';
  const caps = d.captions.filter(x => x.end > x.start);
  const leads = caps.filter(x => x.lead);
  const leadCases = leads.map(x => caseOf(d.src.slice(x.lead!.start, x.lead!.end), c.keep));
  const majority = leadCases.filter(k => k === 'title').length >= leadCases.filter(k => k === 'sentence' || k === 'mixed').length ? 'title' : 'sentence';
  const want = rule === 'majority' ? majority : rule;
  for (const cap of caps) {
    const text = d.src.slice(cap.start, cap.end), mtext = d.mask.slice(cap.start, cap.end);
    if (/^\s*(this|the) (figure|table|plot|graph) (shows|presents|illustrates|depicts|reports)\b/i.test(mtext.replace(/^\s*(Figure|Table|Fig\.)\s+\d+[.:]\s*/i, '')))
      c.add('DP-47', cap.start, cap.end, 'Caption opens with "This figure shows"; open with a bold title phrase or the finding.');
    else if (!cap.lead && leads.length >= caps.length / 2 && cap.float) c.add('DP-47', cap.start, cap.end, 'Caption has no bold title phrase, unlike most captions in the paper.');
    if (cap.lead) {
      const lt = d.src.slice(cap.lead.start, cap.lead.end), k = caseOf(lt, c.keep);
      if (want === 'title') {
        const fixed = titleCase(lt, c.keep);
        if (fixed !== lt) c.add('DP-50', cap.lead.start, cap.lead.end, `Caption title "${lt}" is not in Title Case.`, diffEdits(cap.lead.start, lt, fixed));
      } else if (want === 'sentence' && (k === 'title' || k === 'mixed') && lt.split(/\s+/).length > 2) c.add('DP-50', cap.lead.start, cap.lead.end, `Caption title "${lt}" is not in sentence case.`);
    }
    // DP-51 final period.
    const trimmed = text.replace(/\s+$/, '');
    const core = trimmed.replace(/(\*\*|\*|__|_|<\/(strong|b|em|i|span)>)+$/, ''), last = core.replace(/\}+$/, '').slice(-1);
    if (trimmed && !/[.!?]/.test(last)) {
      const lastWord = /([A-Za-z]+)[^A-Za-z]*$/.exec(trimmed)?.[1]?.toLowerCase();
      if (lastWord && /^(and|or|of|the|a|an|with|to|for|in|on|by|from|versus|vs)$/.test(lastWord)) c.add('DP-51', cap.start, cap.end, `Caption ends on "${lastWord}"; it looks truncated.`);
      else if (!/\\\\$|\$$/.test(trimmed)) c.add('DP-51', cap.start + trimmed.length - 1, cap.start + trimmed.length, 'Caption does not end with a period.', { start: cap.start + core.length, end: cap.start + core.length, text: '.' });
    }
    // DP-56 size commands and spacing.
    for (const m of re(text, /\\(footnotesize|scriptsize|small|tiny|normalsize|large)\b\s*/g)) c.add('DP-56', cap.start + m.index!, cap.start + m.index! + m[0].length, `\\${m[1]} inside a caption; set caption size once with \\captionsetup.`, { start: cap.start + m.index!, end: cap.start + m.index! + m[0].length, text: '' });
    if (c.latex) {
      const around = d.src.slice(Math.max(0, cap.start - 60), cap.start) + d.src.slice(cap.end, cap.end + 40);
      if (/\\vspace\{\s*-[^}]*\}\s*\\caption|^\}\s*\\vspace\{\s*-/.test(around.slice(-80)) || /^\}\s*(\\label\{[^}]*\}\s*)?\\vspace\{\s*-/.test(d.src.slice(cap.end, cap.end + 60)))
        c.add('DP-56', cap.start, cap.end, 'Negative \\vspace next to a caption; fix caption skips in \\captionsetup.');
    }
    // DP-08, DP-53, DP-54, DP-59, DP-60.
    if (/\b(different )?colou?rs? (indicate|denote|represent|show|correspond|distinguish)|\bdifferent colou?rs\b/i.test(mtext) && !new RegExp(`\\b(${COLOR_WORDS.join('|')})\\b`, 'i').test(mtext))
      c.add('DP-08', cap.start, cap.end, 'Caption says colors encode something but names no color; put each color in parentheses after its element.');
    const pairs: [RegExp, RegExp][] = [[/\bupper\b/i, /\b(down|bottom)\b/i], [/\btop\b/i, /\b(lower|down)\b/i], [/\bleft\b/i, /\bbelow\b/i]];
    for (const [a, b] of pairs) if (a.test(mtext) && b.test(mtext)) { c.add('DP-53', cap.start, cap.end, 'Panel keys are not parallel (use Upper/Lower, Top/Bottom, Left/Right).'); break; }
    const keys = new Set(re(mtext, /\(([a-h])\)/g).map(m => m[1]));
    if (cap.float && cap.float.subfigures > 1 && keys.size > 1 && keys.size !== cap.float.subfigures) c.add('DP-53', cap.start, cap.end, `Caption names ${keys.size} panels; the figure has ${cap.float.subfigures}.`);
    if (cap.kind === 'figure' && /error bars?|shaded|shading|bands?\b|whiskers/i.test(mtext) && !/std|standard|confidence|\bCI\b|interval|seeds|runs|bootstrap|quantile|percentile|min|max/i.test(mtext))
      c.add('DP-54', cap.start, cap.end, 'Caption mentions error bars or shading but not what interval they show.');
    const ss = sentences(d.mask, cap.start, cap.end);
    if (ss.length > 5) c.add('DP-59', cap.start, cap.end, `Caption has ${ss.length} sentences; keep 2 to 4 and point to the details.`);
    for (const s of ss) {
      const groups = asides(d.mask.slice(s.start, s.end)).filter(g => !/^(left|right|top|bottom|middle|upper|lower|dashed|solid|dotted)$/i.test(g.trim())
        && !new RegExp(`^\\s*(light |dark )?(${COLOR_WORDS.join('|')})\\s*$`, 'i').test(g));
      if (groups.length > 1) c.add('DP-60', s.start, s.end, `${groups.length} parenthetical asides in one caption sentence; keep at most one.`);
    }
  }
  // DP-57 caption position for tables.
  const pos = d.floats.filter(f => f.kind === 'table' && f.caption && f.table).map(f => ({ f, above: f.caption!.start < f.table!.start }));
  const above = pos.filter(p => p.above).length;
  if (above && above < pos.length) for (const p of pos.filter(x => x.above !== (above >= pos.length / 2))) c.add('DP-57', p.f.caption!.start, p.f.caption!.end, `Table caption is ${p.above ? 'above' : 'below'} the table, unlike the others.`);
  // DP-58 label before caption.
  if (c.latex) for (const f of d.floats) if (f.labelSpan && f.caption && f.labelSpan.start < f.caption.start) {
    const capEnd = f.caption.end + 1;
    let ls = f.labelSpan.start, le = f.labelSpan.end;
    while (le < d.src.length && /[ \t]/.test(d.src[le])) le++;
    if (d.src[le] === '\n' && /^\s*$/.test(d.src.slice(d.src.lastIndexOf('\n', ls - 1) + 1, ls))) { ls = d.src.lastIndexOf('\n', ls - 1) + 1; le++; }
    c.add('DP-58', f.labelSpan.start, f.labelSpan.end, '\\label comes before \\caption; references will print the section number.',
      [{ start: ls, end: le, text: '' }, { start: capEnd, end: capEnd, text: d.src.slice(f.labelSpan.start, f.labelSpan.end) }]);
  }
}

/** Top-level parenthesized groups of a text that read as asides. A group of
 *  one token is not an aside: an abbreviation being defined ("Mixture of
 *  Experts (MoE)"), part of a name ("Qwen3 (8B)", "f(x)"), a year, a panel
 *  key. Nor is the expansion right after an abbreviation ("MoE (Mixture of
 *  Experts)"), or a group that hugs the previous word. */
function asides(text: string) {
  const out: string[] = [];
  let depth = 0, from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') { if (depth++ === 0) from = i + 1; }
    else if (text[i] === ')' && depth > 0 && --depth === 0) {
      const g = text.slice(from, i).trim(), before = text.slice(0, from - 1);
      if (!g || !/\s/.test(g)) continue;
      if (/\S$/.test(before)) continue;
      const prev = /(\S+)\s*$/.exec(before)?.[1] ?? '';
      if (/^[A-Za-z0-9-]*[A-Z][A-Za-z0-9-]*[A-Z][A-Za-z0-9-]*$/.test(prev) && !/[a-z]{4,}/.test(prev.replace(/-/g, ''))) {
        const initials = g.split(/[\s-]+/).filter(w => /^[A-Za-z]/.test(w) && !/^(of|the|and|for|to|in|on|a|an|with|by)$/i.test(w)).map(w => w[0].toUpperCase()).join('');
        if (initials.length >= 2 && prev.toUpperCase().replace(/[^A-Z]/g, '').startsWith(initials.slice(0, 2))) continue;
      }
      out.push(g);
    }
  }
  return out;
}

/* ---------------- G, H, I: figures, placement, references ---------------- */

export function placement(c: Ctx) {
  const d = c.doc;
  const sectionOf = (i: number) => d.headings.filter(h => !h.runIn && h.level <= (c.latex ? 2 : 2) && h.start <= i).length;
  for (const kind of ['figure', 'table'] as const) {
    const fl = d.floats.filter(f => f.kind === kind && f.label).sort((a, b) => a.start - b.start);
    const firsts: { f: Float; r?: number }[] = fl.map(f => ({ f, r: d.refs.filter(r => r.key === f.label && !(r.start > f.start && r.start < f.end)).sort((a, b) => a.start - b.start)[0]?.start }));
    for (const { f, r } of firsts) {
      const name = f.number ? `${kind === 'figure' ? 'Figure' : 'Table'} ${f.number}` : f.label;
      if (r === undefined) { c.add('DP-74', f.start, f.start + 10, `${name} is never referenced in the text.`); continue; }
      const pf = paraIndex(d, f.start), pr = paraIndex(d, r);
      if (r > f.end && pr - pf > 2 && sectionOf(r) !== sectionOf(f.start)) c.add('DP-73', f.start, f.start + 10, `${name} is placed ${pr - pf} paragraphs before its first mention, in an earlier section.`);
      else if (r > f.end && pr - pf > 4) c.add('DP-73', f.start, f.start + 10, `${name} is placed ${pr - pf} paragraphs before its first mention.`);
      else if (r < f.start && pf - pr > 6) c.add('DP-73', f.start, f.start + 10, `${name} is placed ${pf - pr} paragraphs after its first mention.`);
    }
    for (let i = 1; i < firsts.length; i++) {
      const prev = firsts.slice(0, i).filter(x => x.r !== undefined).map(x => x.r!);
      const cur = firsts[i];
      if (cur.r !== undefined && prev.length && cur.r < Math.min(...prev)) c.add('DP-74', cur.r, cur.r + 10, `${cur.f.number ? `${kind} ${cur.f.number}` : cur.f.label} is first cited before an earlier-numbered ${kind}; number floats in citation order.`);
    }
  }
  // DP-75 numbers in prose that the cited table does not contain.
  for (const r of d.refs) {
    const f = d.floats.find(x => x.label === r.key && x.kind === 'table' && x.table);
    if (!f) continue;
    const s = sentenceAt(c, r.start);
    if (!s) continue;
    const tsrc = d.src.slice(f.table!.start, f.table!.end);
    for (const m of re(d.mask.slice(s.start, s.end), /(?<![\w.])(\d+\.\d+)(?![\w.]|\.\d)/g)) {
      const before = d.mask.slice(s.start + m.index! - 6, s.start + m.index!);
      if (/\b(by|of)\s*$|[+±×]\s*$/.test(before) || /^\s*(pp|points|x|×)/.test(d.mask.slice(s.start + m.index! + m[0].length, s.start + m.index! + m[0].length + 8))) continue;
      if (!new RegExp(`(?<![\\d.])${m[1].replace('.', '\\.')}(?!\\d)`).test(tsrc)) c.add('DP-75', s.start + m.index!, s.start + m.index! + m[0].length, `${m[1]} is cited from ${f.number ? 'Table ' + f.number : f.label} but does not appear in it.`);
    }
  }
  // DP-62 raster figures, DP-71 circled numbers.
  for (const f of d.floats) for (const g of f.graphics) if (/\.(png|jpe?g)$/i.test(g.text) || (c.latex && !/\.\w+$/.test(g.text) && false))
    c.add('DP-62', g.start, g.end, `Raster figure "${g.text}"; use a vector PDF unless it is a photo.`);
  if (/[\u2460-\u2473]/.test(d.mask) && /\\circled\b/.test(d.src)) { const i = d.mask.search(/[\u2460-\u2473]/); c.add('DP-71', i, i + 1, 'Unicode circled digits mixed with a \\circled macro; use one.'); }
}

export function references(c: Ctx) {
  const d = c.doc, src = d.src;
  // DP-79 / DP-81 hand-typed reference names.
  const types: Record<string, string[]> = { figure: ['Figure', 'Fig.'], table: ['Table', 'Tab.'], section: ['Section', 'Sec.', '§', '\\S'], equation: ['Equation', 'Eq.'] };
  const rx = c.latex ? /\b(Figures?|Figs?\.|Tables?|Tabs?\.|Sections?|Secs?\.|Equations?|Eqs?\.)(?=[ ~]*\\(?:ref|eqref|autoref)\{)|(§|\\S)(?=[ ~]*\\ref\{)/g
    : /\b(Figures?|Figs?\.|Tables?|Tabs?\.|Sections?|Secs?\.|Equations?|Eqs?\.)(?=\s+\d)|(§)(?=\s*\d)/g;
  const hits: { type: string; form: string; s: number; e: number }[] = [];
  for (const m of re(src, rx)) {
    const w = m[1] ?? m[2], s = m.index!;
    if (!c.prose(s, s + 1) && !(w === '\\S')) continue;
    const base = w.replace(/s?\.$/, '.').replace(/s$/, '');
    const type = Object.keys(types).find(k => types[k].includes(base));
    if (type) hits.push({ type, form: base, s, e: s + w.length });
  }
  for (const type of Object.keys(types)) {
    const h = hits.filter(x => x.type === type);
    const forms = new Map<string, number>();
    for (const x of h) forms.set(x.form, (forms.get(x.form) ?? 0) + 1);
    if (forms.size < 2) continue;
    const major = [...forms.entries()].sort((a, b) => b[1] - a[1] || (a[0].length > b[0].length ? -1 : 1))[0][0];
    const id = type === 'section' ? 'DP-81' : 'DP-79';
    for (const x of h.filter(y => y.form !== major)) {
      const start = /(^|[.!?]\s+|\n\s*)$/.test(src.slice(Math.max(0, x.s - 3), x.s));
      const word = /^[A-Za-z]+\.?$/.test(major) && /^[A-Za-z]+\.?$/.test(x.form) && !(start && major.endsWith('.'));
      const orig = src.slice(x.s, x.e);
      const text = orig.endsWith('s') || /s\.$/.test(orig) ? (major.endsWith('.') ? major.replace('.', 's.') : major + 's') : major;
      c.add(id, x.s, x.e, `"${orig}" mixes with "${major}" for ${type} references; use one form.`, word ? { start: x.s, end: x.e, text } : undefined);
    }
  }
  if (c.latex) {
    const drivers = re(src, /\\(cref|Cref|autoref)\{/g).length;
    if (drivers && hits.length) c.add('DP-79', hits[0].s, hits[0].e, `${hits.length} hand-typed reference names alongside ${drivers} \\cref/\\autoref; generate all names one way.`);
    // DP-80 ties.
    for (const m of re(src, /\b(Figures?|Figs?\.|Tables?|Tabs?\.|Sections?|Secs?\.|Eqs?\.|Equations?|Appendix|App\.|Algorithm|Alg\.|Line|Chapter|Theorem|Lemma|Definition|Corollary|Proposition)([ \t]+|[ \t]*\n[ \t]*)(?=\\(?:ref|eqref|autoref)\{)/g)) {
      const s = m.index!;
      if (!c.prose(s, s + m[1].length)) continue;
      c.add('DP-80', s, s + m[0].length, `Breakable space in "${m[1]} \\ref"; tie it with ~.`, { start: s + m[1].length, end: s + m[0].length, text: '~' });
    }
    for (const m of re(src, /(?<=[A-Za-z.,)])([ \t]+)(?=\\cite\{)/g)) {
      const s = m.index!;
      if (s < d.body.start || s >= d.body.end || !c.prose(s - 1, s)) continue;
      c.add('DP-80', s, s + m[0].length + 6, 'Breakable space before \\cite; tie it with ~.', { start: s, end: s + m[0].length, text: '~' });
    }
    // DP-82 equations.
    for (const m of re(src, /\b(Eqs?\.|Equations?|Eqn\.)([ ~]*)\\ref\{/g)) {
      const s = m.index!;
      if (s < d.body.start || !c.prose(s, s + 2)) continue;
      const at = s + m[0].length - 5;
      c.add('DP-82', s, s + m[0].length, 'Equation cited with \\ref; use \\eqref so the number gets its parentheses.', { start: at, end: at + 4, text: '\\eqref' });
    }
    const refKeys = new Set(d.refs.map(r => r.key));
    for (const m of d.math) {
      const t = src.slice(m.start, m.end);
      if (!/^\\begin\{(equation|align|gather|multline)\}/.test(t)) continue;
      for (const l of re(t, /\\label\{([^}]+)\}/g)) if (!refKeys.has(l[1])) c.add('DP-82', m.start + l.index!, m.start + l.index! + l[0].length, `Equation "${l[1]}" is numbered but never cited; number only cited equations.`);
    }
    // DP-78 appendix floats.
    if (d.appendixAt !== undefined) {
      const after = d.floats.filter(f => f.start > d.appendixAt!);
      const kinds = [...new Set(after.map(f => f.kind))];
      if (kinds.length && !/\\renewcommand\{?\\the(table|figure)|\\counterwithin\{(table|figure)\}/.test(src.slice(d.appendixAt))) {
        const at = d.appendixAt + '\\appendix'.length;
        c.add('DP-78', d.appendixAt, at, 'Appendix floats continue the main numbering; renumber them per appendix section.', { start: at, end: at, text: '\n' + kinds.map(k => `\\counterwithin{${k}}{section}`).join('\n') });
      }
    }
  }
  // DP-134 sub-figure reference forms.
  const subForms = new Set<string>();
  const subRx = c.latex ? /\\ref\{[^}]+\}\s?\(([a-h])\)|\\ref\{[^}]+\}([a-h])\b|\\subref\{/g : /\b(?:Figure|Fig\.)\s+\d+\s?\(([a-h])\)|\b(?:Figure|Fig\.)\s+\d+([a-h])\b/g;
  let firstSub = -1;
  for (const m of re(src, subRx)) { subForms.add(m[1] ? 'paren' : m[2] ? 'letter' : 'subref'); if (firstSub < 0) firstSub = m.index!; }
  if (subForms.size > 1) c.add('DP-134', firstSub, firstSub + 10, `Panels are referenced in ${subForms.size} forms (${[...subForms].join(', ')}); use one.`);
  // DP-140 appendix pointers.
  for (const m of re(d.mask, /\b(see|in|to) (the |our )?(appendix|appendices|supplementary material|supplement)\b/gi)) {
    const s = sentenceAt(c, m.index!);
    const raw = s ? src.slice(s.start, s.end) : '';
    if (!/\\(c|C|auto)?ref\{|Appendix\s+[A-Z]/.test(raw)) c.add('DP-140', m.index!, m.index! + m[0].length, 'Vague appendix pointer; cite the specific appendix section.');
  }
  if (c.latex && d.appendixAt !== undefined) {
    const before = new Set(d.refs.filter(r => r.start < d.appendixAt!).map(r => r.key));
    for (const h of d.headings.filter(x => x.start > d.appendixAt! && x.level === 2)) {
      const lab = /\\label\{([^}]+)\}/.exec(src.slice(h.end, h.end + 80));
      if (lab && !before.has(lab[1])) c.add('DP-140', h.start, h.end, `Appendix section "${h.text}" is never cited from the main text.`);
    }
  }
}

/* ---------------- J: terminology ---------------- */

export function terminology(c: Ctx) {
  const d = c.doc;
  const g = c.opts.glossary;
  const prose = (s: number, e: number) => c.prose(s, e) || (inTable(d, s) && d.mask.slice(s, e) === d.src.slice(s, e));
  if (g) {
    const entries: [string, string[]][] = Array.isArray(g) ? g.map(x => [x, []]) : Object.entries(g);
    for (const [canon, variants] of entries) {
      const chunks = canon.split(/[-\s_]+/).flatMap(x => x.split(/(?<=[A-Za-z])(?=\d)|(?<=\d)(?=[A-Za-z])/)).filter(Boolean).map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      const pats = [chunks.join('[-\\s_]?'), ...variants.map(v => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))];
      const rx = new RegExp(`(?<![\\w-])(?:${pats.join('|')})(?![\\w]|-\\d)`, 'gi');
      for (const m of re(d.mask, rx)) {
        const s = m.index!, e = s + m[0].length, got = d.src.slice(s, e);
        if (got === canon || !prose(s, e)) continue;
        if (got.toLowerCase() === canon.toLowerCase()) {
          const titled = inHeading(d, s) || inCaption(d, s) || d.tables.some(t => t.rows.some(r => r.header && s >= r.start && s < r.end));
          const startOfSentence = c.sents.some(x => x.start === s);
          if ((titled || startOfSentence) && got.slice(1) === canon.slice(1)) continue;
          if (titled && titleCase(canon, c.keep) === got) continue;
          c.add('DP-87', s, e, `"${got}" should be written "${canon}".`, { start: s, end: e, text: canon });
        } else c.add('DP-86', s, e, `"${got}" is a variant of "${canon}".`, { start: s, end: e, text: canon });
      }
    }
  }
  // DP-85 names defined as macros but typed literally.
  if (c.latex) for (const [name, body] of d.macros) {
    const plain = body.replace(/\\(xspace|mbox|textsc|textbf|textit|emph|texttt|textsf|sysname)\b/g, '').replace(/[{}\s]/g, ' ').trim();
    if (!/^[A-Za-z][\w.+-]*[A-Za-z0-9+]$/.test(plain) || plain.length < 3 || !(/[A-Z].*[A-Z]|\d|^[A-Z][a-z]+[A-Z]/.test(plain)) || /\./.test(plain)) continue;
    const rx = new RegExp(`(?<![\\w\\\\-])${plain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'g');
    for (const m of re(d.mask, rx)) {
      const s = m.index!, e = s + m[0].length;
      if (!prose(s, e) || d.cmds.some(x => x.name === name && x.start <= s && x.end >= e)) continue;
      c.add('DP-85', s, e, `"${plain}" is typed literally; use the \\${name} macro.`, { start: s, end: e, text: `\\${name}{}` });
    }
  }
  // DP-91 small-caps terms typed without small caps.
  if (c.latex) {
    const sc = new Set(d.cmds.filter(x => x.name === 'textsc').map(x => x.args.find(a => !a.opt)).filter(Boolean).map(a => d.src.slice(a!.start, a!.end).trim()).filter(t => /^[A-Za-z][A-Za-z-]{2,}$/.test(t)));
    for (const term of sc) for (const m of re(d.mask, new RegExp(`(?<![\\w-])${term}(?![\\w-])`, 'g'))) {
      const s = m.index!;
      if (!c.styledAt(s, 'sc') && c.prose(s, s + term.length)) c.add('DP-91', s, s + term.length, `"${term}" appears both in and out of small caps.`, { start: s, end: s + term.length, text: `\\textsc{${term}}` });
    }
  }
  // DP-86 spelling variants without a glossary.
  const tokens = new Map<string, Map<string, number>>();
  const LEGIT = /^(state-of-the-art|up-to-date|end-to-end|well-known|long-term|real-time|large-scale|fine-grained|high-quality|open-source|low-rank|long-context|so-called|non-trivial)$/i;
  for (const m of re(d.mask, /(?<![\w-])[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)+(?![\w-])/g)) {
    if (LEGIT.test(m[0]) || /\d-\d/.test(m[0])) continue;
    const parts = m[0].split('-');
    const spaced = new RegExp(`(?<![\\w-])${parts.join('[ ~]+')}(?![\\w-])`, 'i'), closed = new RegExp(`(?<![\\w-])${parts.join('')}(?![\\w-])`, 'i');
    const key = parts.join('').toLowerCase();
    if (tokens.has(key)) continue;
    const forms = new Map<string, number>([[m[0], m.index!]]);
    const sp = spaced.exec(d.mask), cl = closed.exec(d.mask);
    if (sp) forms.set(sp[0], sp.index);
    if (cl && parts.join('').length > 3) forms.set(cl[0], cl.index);
    tokens.set(key, forms);
  }
  for (const m of re(d.mask, /(?<![\w-])[A-Za-z]*[A-Z][A-Za-z]*[A-Z0-9][A-Za-z0-9]*(?![\w-])/g)) {
    const key = m[0].toLowerCase();
    if (!tokens.has(key)) tokens.set(key, new Map());
    const f = tokens.get(key)!;
    if (!f.has(m[0])) f.set(m[0], m.index!);
  }
  for (const [, forms] of tokens) {
    const list = [...forms.entries()];
    if (list.length < 2) continue;
    const variants = list.filter(([w]) => !list.some(([o]) => o !== w && o.slice(1) === w.slice(1) && o[0].toLowerCase() === w[0].toLowerCase()));
    const distinct = new Set(list.map(([w]) => w[0].toLowerCase() + w.slice(1)));
    if (distinct.size < 2 || (c.opts.glossary && list.some(([w]) => c.keep.has(w)))) continue;
    const [w, pos] = list[list.length - 1];
    if (variants.length || distinct.size > 1) c.add('DP-86', pos, pos + w.length, `Spelled ${list.length} ways: ${list.map(x => `"${x[0]}"`).join(', ')}.`);
  }
  // DP-88 abbreviations.
  const SKIP = new Set(['GPU', 'GPUs', 'CPU', 'CPUs', 'TPU', 'TPUs', 'API', 'APIs', 'URL', 'PDF', 'HTML', 'CSS', 'JSON', 'SQL', 'RAM', 'USB', 'OK', 'US', 'USA', 'UK', 'EU',
    'ID', 'IDs', 'AI', 'PhD', 'CUDA', 'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'TODO', 'FIXME', 'XXX', 'NA', 'PM', 'AM', 'GB', 'MB', 'KB', 'TB', 'GHz', 'MHz', 'FLOPs', 'FLOPS', 'TFLOPS', 'LaTeX', 'TeX', 'BibTeX']);
  const seen = new Set<string>();
  const proseOnly = (i: number) => !inCaption(d, i) && !inTable(d, i) && !inHeading(d, i);
  for (const m of re(d.mask, /(?<![\w-])([A-Z][a-z]?[A-Z][A-Za-z]{0,5}?)(s?)(?![\w-])/g)) {
    const a = m[1];
    if (seen.has(a) || SKIP.has(a) || SKIP.has(a + m[2]) || c.keep.has(a) || !/^[A-Z][A-Za-z]*$/.test(a) || a.length > 7 || !proseOnly(m.index!)) continue;
    seen.add(a);
    if ([...d.macros.values()].some(v => v.includes(a))) continue;
    const def = new RegExp(`\\(\\s*${a}s?\\s*\\)`, 'g');
    const defs = re(d.mask, def).filter(x => proseOnly(x.index!));
    const uses = re(d.mask, new RegExp(`(?<![\\w-])${a}s?(?![\\w-])`, 'g')).filter(x => proseOnly(x.index!));
    if (!defs.length) { if (uses.length >= 2) c.add('DP-88', m.index!, m.index! + a.length, `"${a}" is used ${uses.length} times but never expanded as "Full Name (${a})".`); continue; }
    const firstUse = uses[0];
    if (firstUse && firstUse.index! < defs[0].index! - 2) c.add('DP-88', firstUse.index!, firstUse.index! + a.length, `"${a}" is used before it is expanded.`);
    for (const x of defs.slice(1)) c.add('DP-88', x.index!, x.index! + x[0].length, `"${a}" is expanded again; expand an abbreviation once.`);
  }
  // DP-89 the same count written with different numbers.
  const counts = new Map<string, { n: number; pos: number }[]>();
  for (const m of re(d.mask, /(?<![\w.,])(\d{2,}(?:,\d{3})*)\s+([a-z]{4,}s)\b/g)) {
    if (!c.prose(m.index!, m.index! + m[0].length)) continue;
    const n = +m[1].replace(/,/g, '');
    counts.set(m[2], [...(counts.get(m[2]) ?? []), { n, pos: m.index! }]);
  }
  for (const [noun, list] of counts) {
    const vals = [...new Set(list.map(x => x.n))];
    for (const v of vals) for (const w of vals) if (v < w && (w - v) / w < 0.05 && w >= 50) {
      const at = list.find(x => x.n === v)!;
      c.add('DP-89', at.pos, at.pos + String(v).length, `"${v} ${noun}" and "${w} ${noun}" differ slightly; keep the count in one macro.`);
    }
  }
}

/* ---------------- K: typography and punctuation ---------------- */

export function typography(c: Ctx) {
  const d = c.doc, src = d.src, st = c.style;
  const fixRe = (id: string, rx: RegExp, msg: (m: RegExpMatchArray) => string, rep?: (m: RegExpMatchArray) => Edit | Edit[] | undefined, on: 'mask' | 'src' = 'mask', test?: (m: RegExpMatchArray) => boolean) => {
    for (const m of re(on === 'mask' ? d.mask : src, rx)) {
      const s = m.index!, e = s + m[0].length;
      if (!c.prose(s, e)) continue;
      if (test && !test(m)) continue;
      c.add(id, s, e, msg(m), rep?.(m));
    }
  };
  // DP-92 multiplication sign.
  fixRe('DP-92', /(?<![\w.])(\d+(?:\.\d+)?)(\s?)x(?![\w])/g, m => `"${m[0]}" uses the letter x; use a multiplication sign.`, m => ({ start: m.index! + m[1].length, end: m.index! + m[0].length, text: st.times }));
  fixRe('DP-92', /(?<![\w.])(\d+)\s?x\s?(\d+)(?![\w.])/g, m => `"${m[0]}" uses the letter x; use a multiplication sign.`, m => ({ start: m.index! + m[1].length, end: m.index! + m[0].length - m[2].length, text: st.times }));
  // DP-124 from/between ranges (before DP-93 so the words win).
  const ranged = new Set<number>();
  fixRe('DP-124', /\b(from|between)\s+([-+−]?\d[\d.,]*(?:\\?%)?)(\s*(?:--|–|—|-)\s*)([-+−]?\d[\d.,]*(?:\\?%)?)/gi, m => `"${m[0]}" mixes a word range with a dash; write "${m[1]} ${m[2]} ${/^b/i.test(m[1]) ? 'and' : 'to'} ${m[4]}".`, m => {
    const at = m.index! + m[1].length + m[0].slice(m[1].length).indexOf(m[2]) + m[2].length;
    ranged.add(at);
    return { start: at, end: at + m[3].length, text: /^b/i.test(m[1]) ? ' and ' : ' to ' };
  }, 'src');
  // DP-93 en dash for numeric ranges; language pairs.
  fixRe('DP-93', /(?<![\w.\-/:$\\])(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)(?![\w\-/]|\.\d)/g, m => `Range "${m[0]}" uses a hyphen; use an en dash.`, m => ({ start: m.index! + m[1].length, end: m.index! + m[1].length + 1, text: st.enDash }), 'mask',
    m => !(/^(19|20)\d\d$/.test(m[1]) && m[2].length <= 2) && !ranged.has(m.index! + m[1].length) && !/\b(from|between)\s+$/i.test(d.mask.slice(m.index! - 9, m.index!)));
  fixRe('DP-93', /\b(En|Zh|De|Fr|Ro|Ja|Ko|Ru|Es|Cs|Fi|Tr|Et|Lv|Kk|Gu|Ar|It|Pt|Hi|Vi)-(En|Zh|De|Fr|Ro|Ja|Ko|Ru|Es|Cs|Fi|Tr|Et|Lv|Kk|Gu|Ar|It|Pt|Hi|Vi)\b/g, m => `Translation direction "${m[0]}" uses a hyphen; use an arrow.`);
  // DP-124 em dashes in prose.
  let em = 0;
  for (const m of re(src, c.latex ? /(?<!-)---(?!-)|—/g : /—|(?<![-\w])--(?![-\w])/g)) {
    if (!c.prose(m.index!, m.index! + m[0].length) || inTable(d, m.index!) || em++ >= 15) continue;
    c.add('DP-124', m.index!, m.index! + m[0].length, 'Em dash in body prose; rewrite with a comma, colon or a new sentence.');
  }
  // DP-123 minus sign and leading zero.
  fixRe('DP-123', /(?<=^|[\s(&{[|>])-(\d+(?:\.\d+)?)(?![\d\w-]|\.\d)/gm, m => `"${m[0]}" uses a hyphen as a minus sign.`, m => ({ start: m.index!, end: m.index! + m[0].length, text: st.minus(m[1]) }), 'src',
    m => !(c.latex && d.math.some(x => m.index! >= x.start && m.index! < x.end)) && !(!c.latex && /^\s*$/.test(src.slice(src.lastIndexOf('\n', m.index! - 1) + 1, m.index!)) && /\s/.test(src[m.index! + m[0].length] ?? '')));
  for (const t of d.tables) for (const r of t.rows) for (const cell of r.cells) {
    const m = /(?<![\d\w.])\.(\d+)/.exec(d.mask.slice(cell.start, cell.end));
    if (m && c.prose(cell.start + m.index, cell.start + m.index + m[0].length)) c.add('DP-123', cell.start + m.index, cell.start + m.index + m[0].length, `"${m[0]}" lacks a leading zero.`, { start: cell.start + m.index, end: cell.start + m.index, text: '0' });
  }
  // DP-122 number and unit spacing; percentage points.
  const UNIT = /(?<![\w.])(\d+(?:\.\d+)?)( ?)(ms|ns|µs|μs|GB|MB|KB|TB|GiB|MiB|TiB|GHz|MHz|kHz|TFLOPS|GFLOPS|PFLOPS|Gbps|Mbps|GB\/s|TB\/s|kW|mm|cm|kg)(?![\w])/g;
  for (const m of re(src, UNIT)) {
    const s = m.index!, e = s + m[0].length;
    if (!c.prose(s, e)) continue;
    if (m[2] === '' || (c.latex && m[2] === ' ')) c.add('DP-122', s, e, `"${m[0]}": join number and unit with a ${c.latex ? 'thin unbreakable space (\\,)' : 'no-break space'}.`, { start: s + m[1].length, end: s + m[1].length + m[2].length, text: st.unitSpace });
  }
  fixRe('DP-122', /\b\d+(?:\.\d+)?\s*\\?%\s+(higher|lower|improvement|gain|increase|decrease|drop|better|worse)\b/g, () => 'A difference between two percentages is in percentage points (pp), not %.', undefined, 'src',
    m => { const s = sentenceAt(c, m.index!); return !!s && re(d.src.slice(s.start, s.end), /\d\s*\\?%/g).length >= 2; });
  // DP-34 grouped digits in math, k/K suffix drift.
  if (c.latex) for (const m of d.math) {
    const t = src.slice(m.start, m.end);
    const g = /^\$(\d{1,3}(?:,\d{3})+(?:\.\d+)?)\$$/.exec(t);
    if (g) c.add('DP-34', m.start, m.end, `"${t}" puts a comma in math mode; it gets extra space.`, { start: m.start, end: m.end, text: '$' + g[1].replace(/,/g, '{,}') + '$' });
  }
  const suffix = re(d.mask, /(?<![\w.])(\d+)([kK])(?![\w])/g).filter(m => c.prose(m.index!, m.index! + m[0].length));
  const lowK = suffix.filter(m => m[2] === 'k'), upK = suffix.filter(m => m[2] === 'K');
  if (lowK.length && upK.length) for (const m of (lowK.length > upK.length ? upK : lowK)) {
    const at = m.index! + m[1].length, want = lowK.length > upK.length ? 'k' : 'K';
    c.add('DP-34', m.index!, m.index! + m[0].length, `"${m[0]}" mixes with "${m[1]}${want}"; use one thousands suffix.`, { start: at, end: at + 1, text: want }, false);
  }
  if (/\bGB\b/.test(d.mask)) fixRe('DP-34', /(?<=\d\s?)Gb\b/g, () => '"Gb" next to "GB"; use one unit spelling.');
  // DP-42 approximate values.
  if (c.latex) fixRe('DP-42', /(?<=[\s(])~(?=\d)/g, () => '"~" before a number prints a space in LaTeX; use $\\sim$.', m => ({ start: m.index!, end: m.index! + 1, text: st.sim }), 'src');
  fixRe('DP-42', /\bapprox\.\s?(?=\d)/g, () => '"approx." before a number; use a symbol ($\\sim$ or $\\approx$).');
  // DP-95 e.g., i.e.
  fixRe('DP-95', /\b(e\.g|i\.e)\.(\\ |~| )(?=\S)/g, m => `"${m[1]}." without a comma.`, m => ({ start: m.index!, end: m.index! + m[0].length, text: `${m[1]}., ` }), 'src');
  // DP-84 et al.
  fixRe('DP-84', /\bet al(?=[,\s~])/g, () => '"et al" without its period.', m => ({ start: m.index! + 5, end: m.index! + 5, text: '.' }), 'src');
  // DP-94 straight quotes.
  for (const p of d.paragraphs) {
    const qs = re(d.mask.slice(p.start, p.end), /"/g).map(m => p.start + m.index!).filter(i => c.prose(i, i + 1));
    if (!qs.length) continue;
    if (qs.length % 2) { c.add('DP-94', qs[0], qs[0] + 1, 'Unbalanced straight quotes in this paragraph.'); continue; }
    for (let i = 0; i < qs.length; i += 2) c.add('DP-94', qs[i], qs[i + 1] + 1, 'Straight quotes; use typographic quotes.', [{ start: qs[i], end: qs[i] + 1, text: st.open }, { start: qs[i + 1], end: qs[i + 1] + 1, text: st.close }]);
  }
  if (c.latex) for (const p of d.paragraphs) {
    const t = src.slice(p.start, p.end);
    if (re(t, /``/g).length !== re(t, /''/g).length && c.prose(p.start, p.start + 1)) c.add('DP-94', p.start, p.end, 'Opening `` and closing \'\' quotes do not pair up in this paragraph.');
  }
  // DP-97 F1, fractions, long integers.
  if (c.latex) fixRe('DP-97', /\bF1\b/g, () => '"F1" should be typeset F$_1$.', m => ({ start: m.index!, end: m.index! + 2, text: 'F$_1$' }));
  fixRe('DP-97', /(?<![\w./\-])(\d{1,2})\/(\d{1,2})(?![\w/.\-])/g, m => `Inline fraction "${m[0]}"; use \\nicefrac or words.`, undefined, 'mask', m => !inTable(d, m.index!));
  fixRe('DP-97', /(?<![\w.,\-])\d{5,}(?![\w.,])/g, m => `"${m[0]}" has no digit grouping; use separators or \\num.`, undefined, 'mask', m => !inTable(d, m.index!) && !/^(19|20)\d{2}$/.test(m[0]));
  // DP-144 ellipses, repeated words, space before punctuation.
  for (const m of re(src, /\.\.\./g)) {
    const s = m.index!, isMath = d.math.some(x => s >= x.start && s < x.end);
    if (c.prose(s, s + 3) || (c.latex && isMath)) c.add('DP-144', s, s + 3, 'Three periods; use a proper ellipsis.', { start: s, end: s + 3, text: c.latex ? (isMath ? '\\dots' : '\\dots{}') : st.ellipsis });
  }
  for (const m of re(d.mask, /\b([A-Za-z]+)([ \t~]+|[ \t]*\n[ \t]*)\1\b/gi)) {
    const s = m.index!, e = s + m[0].length;
    if (!c.prose(s, e) || /^(that|had|is|bye|can|do|so|very|no|yes|ha|go|knock|tut)$/i.test(m[1]) || m[0].length <= m[1].length) continue;
    c.add('DP-144', s, e, `Repeated word "${m[1]}".`, { start: s + m[1].length, end: e, text: '' }, false);
  }
  fixRe('DP-144', /([A-Za-z0-9)])([ \t]+)([,;:]|\.(?=\s|$))/g, m => `Space before "${m[3]}".`, m => ({ start: m.index! + m[1].length, end: m.index! + m[1].length + m[2].length, text: '' }), 'src',
    m => !inTable(d, m.index!) && !/^\s*\d/.test(src.slice(m.index! + m[0].length, m.index! + m[0].length + 2)));
  // DP-128 compound modifiers.
  const LY = /^(early|only|family|daily|weekly|monthly|yearly|hourly|holy|likely|friendly|poly|supply|apply|reply|rely|ally|belly|jelly|fly|july|italy|assembly|anomaly|ugly|silly|lonely|lovely|elderly|orderly|costly|timely|curly|unlikely|homely|bully|multiply)$/i;
  fixRe('DP-128', /\b([A-Za-z]+ly)-([A-Za-z]+)\b/g, m => `"${m[0]}": an -ly adverb takes no hyphen.`, m => ({ start: m.index! + m[1].length, end: m.index! + m[1].length + 1, text: ' ' }), 'mask', m => !LY.test(m[1]));
  fixRe('DP-128', /\b(state of the art|fine grained|long context|large scale|real time|open source|high quality|low rank|end to end|multi head|top k)\s+(?!(is|are|was|were|and|or|of|in|on|for|to|with|by|as|that|which)\b)([a-z]+)/gi, m => `"${m[1]}" before a noun is a compound modifier; hyphenate it.`);
  // DP-143 spelling variety and serial comma.
  const counts = { uk: 0, us: 0 };
  const hits: { m: RegExpMatchArray; uk: boolean; pair: [string, string] }[] = [];
  for (const pair of VARIETY) for (const [i, w] of pair.entries()) for (const m of re(d.mask, new RegExp(`\\b${w}\\b`, 'gi'))) {
    if (!c.prose(m.index!, m.index! + w.length)) continue;
    hits.push({ m, uk: i === 0, pair }); if (i === 0) counts.uk++; else counts.us++;
  }
  if (counts.uk && counts.us) {
    const toUs = counts.us >= counts.uk;
    for (const h of hits.filter(x => x.uk === toUs)) {
      const want = caseWord(h.m[0], toUs ? h.pair[1] : h.pair[0]);
      c.add('DP-143', h.m.index!, h.m.index! + h.m[0].length, `"${h.m[0]}" mixes ${toUs ? 'British' : 'American'} spelling into ${toUs ? 'American' : 'British'} text.`, { start: h.m.index!, end: h.m.index! + h.m[0].length, text: want });
    }
  }
  // A list "A, B and C" has parallel items. "Colors mark labs, a dashed or
  // dotted line marks ..." is two clauses joined by a comma: the second
  // part opens with a determiner or pronoun the first item lacks, or the
  // first part is an introductory word.
  const DET = /^(a|an|the|this|that|these|those|we|it|they|he|she|i|you|one|which|who|where|when|while|but|so|as|if|our|its|their|his|her|my|your|each|every|both|all|there|here|then|thus|yet|some|many|most|no)$/i;
  const INTRO = /^(however|moreover|furthermore|thus|therefore|hence|first|second|third|finally|also|here|then|now|yes|no|instead|still|overall|specifically|similarly|meanwhile|otherwise|indeed|besides|again|today|later|consequently|accordingly|notably|instead|unlike|like|given|so|yet|but|and|or|in|on|at|for|by|with|from|after|before|since|because|although|though|while|when|if)$/i;
  const listy = (m: RegExpMatchArray) => {
    const [, a, b] = m;
    if (INTRO.test(a) || /ly$/i.test(a) || /^\d+$/.test(a)) return false;
    const prev = /(\w+)\W*$/.exec(d.mask.slice(Math.max(0, m.index! - 20), m.index!))?.[1] ?? '';
    if (DET.test(b) && prev.toLowerCase() !== b.toLowerCase()) return false;
    return true;
  };
  const serial = re(d.mask, /\b(\w+), (\w+)(?: \w+)?, (and|or) \w+/g).filter(listy).length;
  const noSerial = re(d.mask, /\b(\w+), (\w+)(?: \w+)? (and|or) \w+/g).filter(listy);
  if (serial && noSerial.length) for (const m of noSerial.slice(0, 5)) c.add('DP-143', m.index!, m.index! + m[0].length, 'List without the serial comma, while other lists use it.');
}

/* ---------------- L: math ---------------- */

export function mathNotation(c: Ctx) {
  const d = c.doc, src = d.src;
  if (!c.latex) return;
  const pairs: [string, string][] = [['\\epsilon', '\\varepsilon'], ['\\phi', '\\varphi'], ['\\leq', '\\leqslant'], ['\\geq', '\\geqslant']];
  for (const [a, b] of pairs) {
    const ra = new RegExp(`\\${a}(?![A-Za-z])`, 'g'), rb = new RegExp(`\\${b}(?![A-Za-z])`, 'g');
    const A = re(src, ra).filter(m => m.index! >= d.body.start), B = re(src, rb).filter(m => m.index! >= d.body.start);
    if (!A.length || !B.length) continue;
    const [minor, major] = A.length > B.length ? [B, a] : [A, b];
    for (const m of minor) c.add('DP-100', m.index!, m.index! + m[0].length, `${m[0]} and ${major} are both used; pick one glyph.`, { start: m.index!, end: m.index! + m[0].length, text: major });
  }
  for (const m of d.math) {
    const t = src.slice(m.start, m.end);
    for (const x of re(t, /_\{([a-z]{3,})\}/g)) {
      const at = m.start + x.index!;
      if (/\\(text|mathrm|operatorname|mathit)\s*$/.test(t.slice(0, x.index!))) continue;
      c.add('DP-99', at, at + x[0].length, `Word subscript "${x[1]}" is italic; set it upright.`, { start: at, end: at + x[0].length, text: `_{\\mathrm{${x[1]}}}` });
    }
    for (const x of re(t, /(?<![\\A-Za-z{])(argmax|argmin|softmax)(?![A-Za-z])/g)) {
      const at = m.start + x.index!;
      const rep = x[1] === 'softmax' ? '\\operatorname{softmax}' : `\\operatorname*{arg\\,${x[1].slice(3)}}`;
      c.add('DP-99', at, at + x[0].length, `"${x[1]}" is set as italic letters; declare it as an operator.`, { start: at, end: at + x[0].length, text: rep });
    }
  }
  const bf = new Set(re(src, /\\mathbf\{([a-zA-Z])\}/g).map(m => m[1])), bs = re(src, /\\boldsymbol\{([a-zA-Z])\}/g).filter(m => bf.has(m[1]));
  if (bs.length) c.add('DP-100', bs[0].index!, bs[0].index! + bs[0][0].length, `"${bs[0][1]}" is bold both via \\mathbf and \\boldsymbol.`);
  // DP-125 displays punctuated as sentences.
  for (const m of d.math) {
    const t = src.slice(m.start, m.end);
    if (!/^\\begin\{(equation|align|gather|multline)\*?\}|^\\\[|^\$\$/.test(t)) continue;
    const after = src.slice(m.end, m.end + 200);
    const blankThen = /^([ \t]*\n){2,}[ \t]*(where|with|and|which|for|in which)\b/.exec(after);
    if (blankThen) c.add('DP-125', m.end, m.end + blankThen[0].length, 'Blank line between a display and its "where" clause starts a new paragraph.', { start: m.end, end: m.end + blankThen[0].length - blankThen[2].length, text: '\n' });
    const inner = t.replace(/^\\begin\{[^}]+\}|\\end\{[^}]+\}$|^\\\[|\\\]$|^\$\$|\$\$$/g, '').replace(/\\(label|tag)\{[^}]*\}|\\nonumber|\\notag|\\\\\s*$/g, '').trimEnd();
    const last = inner.slice(-1);
    const next = /^\s*([A-Za-z]+)/.exec(after)?.[1] ?? '';
    if (/^(where|with|and|which|for)$/.test(next) && last !== ',') c.add('DP-125', m.start, m.end, `Display followed by "${next}" should end with a comma.`);
    else if (/^[A-Z]/.test(next) && !/[.,;]/.test(last)) c.add('DP-125', m.start, m.end, 'Display ends the sentence but has no period.');
  }
}

/* ---------------- M, N: headings, lists, boxes ---------------- */

export function headings(c: Ctx) {
  const d = c.doc, rule = c.opts.caseRule ?? 'title';
  const hs = d.headings.filter(h => !h.runIn);
  const cases = hs.map(h => caseOf(h.text, c.keep));
  const majority = cases.filter(k => k === 'title').length >= cases.filter(k => k === 'sentence' || k === 'mixed').length ? 'title' : 'sentence';
  const want = rule === 'majority' ? majority : rule;
  for (const h of hs) {
    const k = caseOf(h.text, c.keep);
    if (want === 'title') {
      const fixed = titleCase(h.text, c.keep);
      if (fixed !== h.text) c.add('DP-102', h.start, h.end, `Heading "${h.text}" is not in Title Case.`, diffEdits(h.start, h.text, fixed));
    } else if (want === 'sentence' && (k === 'title' || k === 'mixed') && h.text.split(/\s+/).length > 2) c.add('DP-102', h.start, h.end, `Heading "${h.text}" is not in sentence case.`);
    const words = d.mask.slice(h.start, h.end).trim().split(/\s+/).filter(Boolean).length;
    if (words > 8 || /\(/.test(d.mask.slice(h.start, h.end))) c.add('DP-105', h.start, h.end, `Heading is ${words} words${/\(/.test(h.text) ? ' with a parenthesis' : ''}; shorten it and move the detail into the first sentence.`);
  }
  // DP-103 run-in heads.
  const runs = d.headings.filter(h => h.runIn);
  const term = (h: typeof runs[number]) => { const t = h.text.trim(); const after = d.src[h.end + 1]; return /[.:]$/.test(t) ? t.slice(-1) : after === '.' || after === ':' ? after : ''; };
  const tally = new Map<string, number>();
  for (const h of runs) tally.set(term(h), (tally.get(term(h)) ?? 0) + 1);
  const major = [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  for (const h of runs) {
    const t = term(h);
    if (tally.size > 1 && t !== major) c.add('DP-103', h.start, h.end, `Run-in head ends with "${t || 'nothing'}"; most end with "${major || 'nothing'}".`,
      t === '' && major && c.latex && d.src.slice(h.cmd?.start ?? 0, h.start).startsWith('\\paragraph') ? { start: h.end, end: h.end, text: major } : undefined);
    if (rule !== 'sentence') {
      const body = h.text.replace(/[.:]\s*$/, '');
      const k = caseOf(body, c.keep);
      if (k === 'sentence' || k === 'mixed') { const fixed = titleCase(body, c.keep); if (fixed !== body) c.add('DP-103', h.start, h.start + body.length, `Run-in head "${body}" is not in Title Case.`, diffEdits(h.start, body, fixed)); }

    }
  }
  // DP-137 hierarchy.
  for (let i = 0; i < hs.length; i++) {
    const h = hs[i];
    const kids: typeof hs = [];
    for (let j = i + 1; j < hs.length && hs[j].level > h.level; j++) if (hs[j].level === h.level + 1) kids.push(hs[j]);
    if (kids.length === 1) c.add('DP-137', kids[0].start, kids[0].end, `"${kids[0].text}" is the only subdivision of "${h.text}".`);
    const next = hs[i + 1];
    const endOf = c.latex ? (h.cmd?.end ?? h.end) + 1 : h.end;
    if (next && next.level > h.level && !d.mask.slice(endOf, next.cmd?.start ?? next.start).replace(/#/g, '').trim()) c.add('DP-137', h.start, h.end, `"${h.text}" is followed directly by a subheading with no text between.`);
  }
  for (const h of [...d.headings]) for (const m of re(h.text, /\b[a-z]+\b/gi)) {
    const fix = TYPOS[m[0].toLowerCase()];
    if (fix) c.add('DP-52', h.start + m.index!, h.start + m.index! + m[0].length, `Typo "${m[0]}" in a heading.`, { start: h.start + m.index!, end: h.start + m.index! + m[0].length, text: caseWord(m[0], fix) });
  }
  for (const cap of d.captions) for (const m of re(d.mask.slice(cap.start, cap.end), /\b[a-z]+\b/gi)) {
    const fix = TYPOS[m[0].toLowerCase()];
    if (fix) c.add('DP-52', cap.start + m.index!, cap.start + m.index! + m[0].length, `Typo "${m[0]}" in a caption.`, { start: cap.start + m.index!, end: cap.start + m.index! + m[0].length, text: caseWord(m[0], fix) });
  }
}

export function lists(c: Ctx) {
  const d = c.doc;
  for (const l of d.lists) {
    const ends: string[] = [];
    for (const it of l.items) {
      const t = d.mask.slice(it.start, it.end);
      const first = /\S/.exec(t);
      if (first) {
        const at = it.start + first.index;
        const word = /^[^\s]+/.exec(t.slice(first.index))?.[0] ?? '';
        if (/^[a-z]/.test(word) && !/[A-Z0-9_.\\/$-]/.test(word.slice(1)) && !c.keep.has(word.replace(/[,.;:]$/, '')) && c.prose(at, at + 1))
          c.add('DP-98', at, at + 1, `List item starts lowercase ("${word}").`, { start: at, end: at + 1, text: word[0].toUpperCase() });
      }
      const raw = d.src.slice(it.start, it.end).replace(/(\s|\\\\|<\/?[a-z]+>|\*\*)+$/, '');
      ends.push(/[.!?]$/.test(raw) ? '.' : /[;,]$/.test(raw) ? ';' : /:$/.test(raw) ? ':' : '');
    }
    const n = ends.length, dots = ends.filter(x => x === '.').length, none = ends.filter(x => x === '').length;
    if (n >= 2 && dots && none) {
      l.items.forEach((it, i) => {
        if (dots > n / 2 && ends[i] === '') {
          const raw = d.src.slice(it.start, it.end).replace(/(\s|\\\\)+$/, '');
          c.add('DP-138', it.start, it.start + raw.length, 'List mixes items with and without a final period.', { start: it.start + raw.length, end: it.start + raw.length, text: '.' });
        } else if (dots <= n / 2 && ends[i] === '.') c.add('DP-138', it.start, it.end, 'List mixes items with and without a final period.');
      });
    }
    const shorts = l.items.map(it => d.mask.slice(it.start, it.end).trim()).filter(t => t.split(/\s+/).length <= 5 && !/[.!?]$/.test(t));
    if (shorts.length === l.items.length && shorts.length >= 3) {
      const ks = new Set(shorts.map(t => caseOf(t, c.keep)).filter(k => k !== 'either'));
      if (ks.size > 1) c.add('DP-98', l.start, l.items[0].end, 'Short list phrases mix Title Case and sentence case.');
    }
    // DP-108 contribution lists.
    const lead = d.mask.slice(Math.max(0, l.start - 300), l.start);
    if (/contribution/i.test(lead) && l.items.length >= 2) {
      const kinds = new Set(l.items.map(it => /^\s*(we|our)\b/i.test(d.mask.slice(it.start, it.end).replace(/^\s*\(?[A-Za-z ]{0,20}\)\s*/, '')) ? 'we' : /^\s*[A-Z][a-z]+s\b/.test(d.mask.slice(it.start, it.end)) ? 'verb' : 'noun'));
      if (kinds.size > 1) c.add('DP-108', l.start, l.items[0].end, 'Contribution items mix grammatical forms (some "We ...", some noun phrases); make them parallel.');
    }
  }
  if (c.latex) {
    const boxes = re(d.src, /\\begin\{(tcolorbox|mdframed|framed|shaded|[A-Za-z]*box)\}/g).filter(m => m.index! > d.body.start);
    const styles = new Set(boxes.map(m => m[1]));
    if (boxes.length > 4 || styles.size > 2) c.add('DP-109', boxes[0].index!, boxes[0].index! + boxes[0][0].length, `${boxes.length} callout boxes in ${styles.size} styles; keep a few, in one style.`);
    const listings = new Set(re(d.src, /\\begin\{(lstlisting|minted|verbatim|Verbatim|algorithm|algorithmic)\}/g).map(m => m[1].replace(/algorithmic/, 'algorithm')));
    if ([...listings].filter(x => x !== 'algorithm').length > 1) c.add('DP-110', d.body.start, d.body.start + 1, `Code appears in ${[...listings].join(', ')}; use one listing style.`);
  }
}

/* ---------------- O, P, Q: links, hygiene, owner rules ---------------- */

export function hygiene(c: Ctx) {
  const d = c.doc, src = d.src;
  for (const m of re(src, /\b(TODO|FIXME|XXX|TBD|BLA BLA|lorem ipsum)\b|\?\?|\b(Fig\.|Figure|Table) X\b/g)) {
    const s = m.index!;
    if (s < d.body.start || s >= d.body.end) continue;
    const isComment = c.latex && d.mask[s] === ' ' && !d.math.some(x => s >= x.start && s < x.end) && /%/.test(src.slice(src.lastIndexOf('\n', s), s));
    if (isComment) continue;
    c.add(m[0] === '??' ? 'DP-116' : 'DP-115', s, s + m[0].length, m[0] === '??' ? 'Unresolved "??" in the text.' : `Placeholder "${m[0]}" left in the text.`);
  }
  if (c.latex) for (const x of d.cmds.filter(x => /^(todo|note|fixme|comment)$/.test(x.name) && x.start >= d.body.start && x.start < d.body.end)) c.add('DP-115', x.start, x.end, `\\${x.name} note in the body; route notes through one switch that empties them for the final version.`);
  // DP-139 footnote placement.
  if (c.latex) for (const x of d.cmds.filter(x => x.name === 'footnote' && x.start >= d.body.start && x.start < d.body.end)) {
    const a = x.args.find(v => !v.opt);
    if (!a) continue;
    if (inCaption(d, x.start) || inTable(d, x.start)) { c.add('DP-139', x.start, x.end, 'Footnote inside a caption or table; use a table note or \\footnotemark/\\footnotetext.'); continue; }
    const sp = /[ \t]+$/.exec(src.slice(Math.max(0, x.start - 10), x.start));
    const punct = /^[.,;:]/.exec(src.slice(x.end, x.end + 1));
    if (punct) c.add('DP-139', x.start, x.end + 1, 'Footnote mark before the punctuation; it goes after it.', [
      ...(sp ? [{ start: x.start - sp[0].length, end: x.start, text: '' }] : []), { start: x.start, end: x.start, text: punct[0] }, { start: x.end, end: x.end + 1, text: '' }]);
    else if (sp) c.add('DP-139', x.start - sp[0].length, x.end, 'Space before \\footnote leaves a gap before the mark.', { start: x.start - sp[0].length, end: x.start, text: '' });
    const body = src.slice(a.start, a.end).trimEnd();
    if (/[A-Za-z0-9)]$/.test(body) && body.split(/\s+/).length > 3) c.add('DP-139', a.start, a.end, 'Footnote does not end with a period.', { start: a.start + body.length, end: a.start + body.length, text: '.' });
  }
  // DP-112 URLs and link text.
  const urls = c.latex ? d.cmds.filter(x => x.name === 'url').map(x => ({ x, a: x.args.find(a => !a.opt)! })).filter(v => v.a).map(v => ({ s: v.x.start, e: v.x.end, u: src.slice(v.a.start, v.a.end) }))
    : re(src, /https?:\/\/[^\s)<>"']+/g).filter(m => !src.slice(Math.max(0, m.index! - 2), m.index!).endsWith('](')).map(m => ({ s: m.index!, e: m.index! + m[0].length, u: m[0] }));
  for (const u of urls) if (u.u.length > 60 || /\?.+=/.test(u.u)) c.add('DP-112', u.s, u.e, `Long raw URL (${u.u.length} characters); show short link text instead.`);
  if (c.latex && urls.length && !/\{xurl\}|\[[^\]]*hyphens[^\]]*\]\{url\}/.test(d.preamble) && /\\documentclass/.test(d.preamble)) c.add('DP-112', urls[0].s, urls[0].e, 'URLs without xurl or url[hyphens]; long URLs will not break.');
  const here = c.latex ? re(src, /\\href\{[^}]*\}\{\s*(here|this link|link|this)\s*\}/gi) : re(src, /\[\s*(here|this link|link|this)\s*\]\(|<a\b[^>]*>\s*(here|this link|link)\s*<\/a>/gi);
  for (const m of here) c.add('DP-112', m.index!, m.index! + m[0].length, 'Link text "here" does not say where it goes.');
  // DP-117 register drift.
  for (const s of c.sents) {
    const t = d.mask.slice(s.start, s.end);
    for (const m of re(t, INFORMAL)) {
      const late = m.index! > t.length / 2;
      c.add('DP-117', s.start + m.index!, s.start + m.index! + m[0].length, late ? `Sentence drifts into casual register at "${m[0]}".` : `Casual register ("${m[0]}") in academic prose.`);
    }
  }
  // DP-118 statistics boilerplate.
  const outside = (i: number) => !inCaption(d, i) && !inTable(d, i);
  for (const [name, rx] of STATS) {
    const hits = re(src, rx).filter(m => m.index! >= d.body.start && m.index! < d.body.end && outside(m.index!) && (c.prose(m.index!, m.index! + 1) || d.math.some(x => m.index! >= x.start && m.index! < x.end)));
    if (hits.length > 2) for (const m of hits.slice(1)) c.add('DP-118', m.index!, m.index! + m[0].length, `"${name}" boilerplate appears ${hits.length} times in the text; state it once in the setup or caption.`);
  }
  const ci = re(d.mask, /\bCIs?\b/g).filter(m => outside(m.index!));
  const ciDef = d.mask.search(/confidence intervals?\s*\(\s*CIs?\s*\)/i);
  if (ci.length && (ciDef < 0 || ciDef > ci[0].index!)) c.add('DP-118', ci[0].index!, ci[0].index! + ci[0][0].length, '"CI" is used before "confidence interval (CI)" is defined.');
  // DP-60 parenthesis density in prose, DP-26 row positions, DP-126 sentence starts, DP-127 tense.
  for (const s of c.sents) {
    if (inCaption(d, s.start) || inTable(d, s.start)) continue;
    const g = asides(d.mask.slice(s.start, s.end));
    if (g.length >= 3) c.add('DP-60', s.start, s.end, `${g.length} parenthetical asides in one sentence; fold them into the sentence or drop them.`);
  }
  for (const m of re(d.mask, /\b(the )?(first|second|third|fourth|last|top|bottom|penultimate) row\b|\brows? (above|below)\b|\b(second|third|fourth) (row|line) from the (top|bottom)\b/gi))
    c.add('DP-26', m.index!, m.index! + m[0].length, `"${m[0]}" makes the reader count rows; number the rows and cite them.`);
  const nums = new Map<string, { digit: number[]; word: number[] }>();
  for (const m of re(d.mask, new RegExp(`\\b(\\d|${NUMBER_WORDS.join('|')})\\s+([a-z]{3,}s)\\b`, 'gi'))) {
    if (!c.prose(m.index!, m.index! + m[0].length) || inTable(d, m.index!)) continue;
    const e = nums.get(m[2]) ?? { digit: [], word: [] };
    (/\d/.test(m[1]) ? e.digit : e.word).push(m.index!);
    nums.set(m[2], e);
  }
  for (const [noun, e] of nums) if (e.digit.length && e.word.length) { const at = (e.digit.length <= e.word.length ? e.digit : e.word)[0]; c.add('DP-126', at, at + noun.length + 2, `Small counts of "${noun}" are written both as numerals and as words.`); }
  let prevEnd = -1;
  for (const s of c.sents) {
    const para = d.paragraphs[paraIndex(d, s.start)];
    const from = prevEnd >= para.start ? prevEnd : para.start;
    prevEnd = s.end;
    if (inCaption(d, s.start) || inTable(d, s.start) || inHeading(d, s.start) || d.lists.some(l => s.start >= l.start && s.start < l.end)) continue;
    if (d.mask.slice(para.start, para.end).trim().length < 60) continue;
    const lead = d.src.slice(from, s.start + 1).replace(/^[\s.]+/, '');
    if (c.latex && /^(\\begin|\\item|\\paragraph|\\section|\\sub|\\noindent\s*\\textbf|\\textbf|\\label|\\caption|\\centering|\\vspace|\\end)/.test(lead)) continue;
    if (/^(\$|\\\(|\\texttt|`)/.test(lead)) c.add('DP-126', from + (d.src.slice(from).length - d.src.slice(from).replace(/^[\s.]+/, '').length), s.start + 1, 'Sentence starts with a symbol or identifier; rewrite so it starts with a word.');
    else if (/^\d/.test(d.mask.slice(s.start, s.start + 1)) && lead.length <= 2) c.add('DP-126', s.start, s.start + 3, 'Sentence starts with a numeral; spell it out or rewrite.');
  }
  const VERB: Record<string, string> = { showed: 'shows', illustrated: 'illustrates', demonstrated: 'demonstrates', presented: 'presents', depicted: 'depicts', compared: 'compares', summarized: 'summarizes', reported: 'reports', plotted: 'plots', listed: 'lists' };
  const tense = c.latex ? /(?:\b(?:Table|Figure|Fig\.)[~ ]?)?\\[A-Za-z]*ref\{[^}]+\}\s+(showed|illustrated|demonstrated|presented|depicted|compared|summarized|reported|plotted|listed)\b/g
    : /\b(?:Table|Figure|Fig\.)\s+\d+\s+(showed|illustrated|demonstrated|presented|depicted|compared|summarized|reported|plotted|listed)\b/g;
  for (const m of re(src, tense)) {
    const at = m.index! + m[0].length - m[1].length;
    if (at < d.body.start || !c.prose(at, at + m[1].length)) continue;
    c.add('DP-127', m.index!, m.index! + m[0].length, `"${m[1]}": what a float shows is stated in the present tense.`, { start: at, end: at + m[1].length, text: VERB[m[1]] });
  }
}

/* ---------------- Preamble and log (LaTeX) ---------------- */

export function preamble(c: Ctx) {
  const d = c.doc, pre = d.preamble;
  if (!c.latex || !/\\documentclass/.test(pre)) return;
  const lastPkg = [...pre.matchAll(/^\\usepackage.*$/gm)].pop();
  const at = lastPkg ? lastPkg.index! + lastPkg[0].length : pre.length;
  if (!/\{microtype\}|microtype/.test(pre)) c.add('DP-96', at, at, 'microtype is not loaded.', { start: at, end: at, text: '\n\\usepackage{microtype}' });
  if (!/\\widowpenalty|\\clubpenalty|\{nowidow\}/.test(pre)) c.add('DP-120', at, at, 'No widow or orphan penalties are set.', { start: at, end: at, text: '\n\\widowpenalty=10000\n\\clubpenalty=10000' });
  if (/\{hyperref\}/.test(pre) && !/colorlinks|hidelinks|pdfborder\s*=\s*\{?0/.test(pre)) { const i = pre.search(/\{hyperref\}/); c.add('DP-111', i, i + 10, 'hyperref without colorlinks or hidelinks draws boxes around links.'); }
  if (/\\hline/.test(d.src.slice(d.body.start)) && !/\{booktabs\}/.test(pre)) c.add('DP-18', at, at, 'Tables use \\hline and booktabs is not loaded.');
  const neg = re(d.src.slice(d.body.start, d.body.end), /\\vspace\*?\{\s*-\s*([\d.]+)\s*(mm|pt|em|ex|cm|in)\}/g);
  const big = neg.filter(m => (m[2] === 'mm' && +m[1] > 3) || (m[2] === 'pt' && +m[1] > 8) || (m[2] === 'em' && +m[1] > 0.8) || (m[2] === 'ex' && +m[1] > 1.5) || m[2] === 'cm' || m[2] === 'in');
  if (neg.length > 10) c.add('DP-77', d.body.start + neg[0].index!, d.body.start + neg[0].index! + neg[0][0].length, `${neg.length} negative \\vspace hacks; fix spacing globally.`);
  for (const m of big) c.add('DP-77', d.body.start + m.index!, d.body.start + m.index! + m[0].length, `Large negative space ${m[0]}; check the PDF for caption and text collisions.`);
  for (const m of re(d.src, /\\setlength\{\\tabcolsep\}\{\s*([\d.]+)\s*pt\s*\}/g)) {
    if (+m[1] < 3) c.add('DP-43', m.index!, m.index! + m[0].length, `\\tabcolsep of ${m[1]}pt is too tight.`);
    if (m.index! > d.body.start && !d.floats.some(f => m.index! > f.start && m.index! < f.end) && !/\{[^{}]*$/.test(d.src.slice(Math.max(d.body.start, m.index! - 200), m.index!)))
      c.add('DP-44', m.index!, m.index! + m[0].length, '\\tabcolsep is set outside a float or group; it leaks into later tables.');
  }
}

export function logChecks(c: Ctx) {
  const log = c.opts.log;
  if (!log) return;
  const starts = lineStarts(c.doc.src);
  const posOf = (line: number) => starts[Math.min(Math.max(0, line - 1), starts.length - 1)];
  for (const m of log.matchAll(/LaTeX Warning: (Reference|Citation) [`']([^']+)' on page \d+ undefined on input line (\d+)/g)) { const p = posOf(+m[3]); c.add('DP-116', p, p + 1, `${m[1]} "${m[2]}" is undefined.`); }
  for (const m of log.matchAll(/LaTeX Warning: Label [`']([^']+)' multiply defined/g)) c.add('DP-116', 0, 1, `Label "${m[1]}" is defined more than once.`);
  for (const m of log.matchAll(/Overfull \\hbox \((\d+(?:\.\d+)?)pt too wide\) (?:in paragraph|detected) at lines? (\d+)/g)) if (+m[1] > 1) { const p = posOf(+m[2]); c.add('DP-142', p, p + 1, `Overfull line, ${m[1]}pt into the margin.`); }
}

export const ALL_CHECKS: ((c: Ctx) => void)[] = [hygiene, terminology, tables, captions, colorWords, markerWords, colorSemantics, emphasisOnce,
  typography, mathNotation, references, headings, lists, placement, preamble, logChecks];
export type { Caption, Table };
