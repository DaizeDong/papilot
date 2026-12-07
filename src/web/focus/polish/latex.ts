/* Detail polish: reads a LaTeX source into a Doc (see core.ts). The parse is
 * a scanner, not a TeX engine: it finds commands and their brace arguments,
 * environments, math and tables well enough for source-level checks. */
import { COLOR_WORDS, blank, matchBrace, trimSpan, type Caption, type Cell, type Cmd, type Doc, type Float, type Heading, type ListBlock,
  type Protected, type RefUse, type Row, type Span, type Styled, type Table } from './core.ts';

/** Commands whose arguments are not running text. */
export const HIDE_ALL = new Set(['label', 'ref', 'cref', 'Cref', 'autoref', 'eqref', 'pageref', 'nameref', 'subref', 'cpageref', 'crefrange', 'Crefrange',
  'cite', 'citep', 'citet', 'citealp', 'citealt', 'citeauthor', 'citeyear', 'citenum', 'nocite', 'parencite', 'textcite', 'autocite',
  'url', 'includegraphics', 'input', 'include', 'bibliography', 'bibliographystyle', 'usepackage', 'RequirePackage', 'documentclass',
  'definecolor', 'colorlet', 'color', 'cellcolor', 'rowcolor', 'columncolor', 'pagecolor', 'begin', 'end', 'hspace', 'vspace',
  'setlength', 'addtolength', 'setcounter', 'addtocounter', 'newcommand', 'renewcommand', 'providecommand', 'DeclareMathOperator',
  'newenvironment', 'renewenvironment', 'texttt', 'verb', 'cmidrule', 'hypersetup', 'captionsetup', 'tnote', 'ding', 'newcolumntype',
  'addplot', 'footnotemark', 'rule', 'phantom', 'hphantom', 'vphantom', 'arraystretch', 'linespread', 'fontsize', 'counterwithin',
  'graphicspath', 'lstinputlisting', 'inputminted', 'mintinline', 'lstinline', 'pgfplotsset', 'tikzset', 'crefname', 'Crefname',
  'newtheorem', 'theoremstyle', 'raggedright', 'tag', 'thanks', 'affiliation', 'email', 'orcid', 'printbibliography',
  'addbibresource', 'diagbox', 'icmltitlerunning']);
/** Commands whose first N brace arguments are not text (the rest are). */
export const HIDE_FIRST: Record<string, number> = { textcolor: 1, colorbox: 1, fcolorbox: 2, href: 1, multicolumn: 2, multirow: 2,
  resizebox: 2, scalebox: 1, raisebox: 1, makebox: 0, parbox: 1, subfigure: 1, minipage: 1, hyperref: 0, tabularx: 2, makecell: 0 };
const VERBATIM = /\\begin\{(verbatim|Verbatim|lstlisting|minted|comment|tikzpicture|axis|filecontents\*?|algorithmic)\}[\s\S]*?\\end\{\1\}/g;
const MATH_ENV = /\\begin\{(equation|align|gather|multline|eqnarray|flalign|alignat|math|displaymath|split)(\*?)\}[\s\S]*?\\end\{\1\2\}/g;
export const STYLE_KIND: Record<string, Styled['kind']> = {
  textbf: 'bold', bf: 'bold', bfseries: 'bold', mathbf: 'bold', bm: 'bold', boldsymbol: 'bold', best: 'bold', first: 'bold',
  underline: 'underline', uline: 'underline', uuline: 'underline', ul: 'underline', second: 'underline', underbar: 'underline',
  emph: 'italic', textit: 'italic', it: 'italic', itshape: 'italic', em: 'italic', textsl: 'italic', mathit: 'italic',
  textcolor: 'color', color: 'color', colorbox: 'color', fcolorbox: 'color', hl: 'color', hlc: 'color', cellcolor: 'color',
  textsc: 'sc', scshape: 'sc', texttt: 'code', ttfamily: 'code', verb: 'code', lstinline: 'code', mintinline: 'code',
};

function stripComments(src: string) {
  const s = src.split('');
  const lines = src.split('\n');
  let off = 0;
  for (const line of lines) {
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '\\') { i++; continue; }
      if (line[i] === '%') { blank(s, off + i, off + line.length); break; }
    }
    off += line.length + 1;
  }
  return s.join('');
}

/** Commands that set their argument in a color: user macros whose body
 *  colors text (\newcommand{\red}[1]{\textcolor{red}{#1}}) and commands
 *  named after a color word or a defined color. */
export function colorMacros(text: string): Set<string> {
  const out = new Set<string>(COLOR_WORDS);
  for (const m of text.matchAll(/\\definecolor\s*\{([A-Za-z]+)\}/g)) out.add(m[1]);
  for (const m of text.matchAll(/\\(?:(?:re|provide|new)command\*?\s*\{?\\([A-Za-z]+)\}?\s*(?:\[\d\])?(?:\[[^\]]*\])?\s*|def\s*\\([A-Za-z]+)[^{]*)\{/g)) {
    const open = m.index! + m[0].length - 1, close = matchBrace(text, open);
    if (close > 0 && /\\(textcolor|color|colorbox|fcolorbox|hl|hlc|sethlcolor|cellcolor|highlight)\b/.test(text.slice(open, close))) out.add(m[1] ?? m[2]);
  }
  return out;
}

/** Every command in the (comment-free) text with its argument spans. */
export function scanCommands(text: string): Cmd[] {
  const out: Cmd[] = [];
  const re = /\\([A-Za-z@]+)\*?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const name = m[1], start = m.index;
    let i = re.lastIndex;
    const args: Cmd['args'] = [];
    const loose = HIDE_ALL.has(name) || name in HIDE_FIRST || name in STYLE_KIND || /section|caption|paragraph|chapter|footnote|item|cmidrule/.test(name);
    for (;;) {
      let j = i;
      if (loose) while (j < text.length && (text[j] === ' ' || text[j] === '\t' || (text[j] === '\n' && text[j + 1] !== '\n'))) j++;
      if (name === 'cmidrule' && text[j] === '(') { const k = text.indexOf(')', j); if (k > 0) { args.push({ start: j + 1, end: k, opt: true }); i = k + 1; continue; } }
      if (text[j] === '[' && (loose || j === i)) {
        const k = matchBrace(text, j, '[', ']');
        if (k < 0) break;
        args.push({ start: j + 1, end: k, opt: true }); i = k + 1; continue;
      }
      if (text[j] === '{' && (loose || j === i)) {
        const k = matchBrace(text, j);
        if (k < 0) break;
        args.push({ start: j + 1, end: k, opt: false }); i = k + 1;
        if (name === 'begin' && args.length === 1 && !/^(tabular\*?|tabularx|tabulary|longtable|subfigure|minipage|wrapfigure|wraptable|multicols|threeparttable)$/.test(text.slice(args[0].start, args[0].end))) break;
        if (args.filter(a => !a.opt).length >= 4) break;
        continue;
      }
      break;
    }
    out.push({ name, start, end: i, args });
  }
  return out;
}

function envs(text: string, names: RegExp) {
  const out: (Span & { name: string; inner: Span })[] = [];
  const re = /\\begin\{([A-Za-z*]+)\}/g;
  for (const m of text.matchAll(re)) {
    if (!names.test(m[1])) continue;
    const name = m[1], open = m.index!;
    let depth = 0, i = open;
    const tag = new RegExp(`\\\\(begin|end)\\{${name.replace('*', '\\*')}\\}`, 'g');
    tag.lastIndex = open;
    let t: RegExpExecArray | null, close = -1;
    while ((t = tag.exec(text))) {
      depth += t[1] === 'begin' ? 1 : -1;
      if (depth === 0) { close = t.index; i = tag.lastIndex; break; }
    }
    if (close < 0) continue;
    out.push({ name, start: open, end: i, inner: { start: open + m[0].length, end: close } });
  }
  return out;
}

/** Splits at top-level occurrences of a separator (outside braces). */
function splitTop(text: string, start: number, end: number, sep: RegExp): Span[] {
  const out: Span[] = [];
  const re = new RegExp(sep.source, 'y');
  let depth = 0, from = start;
  for (let i = start; i < end; i++) {
    if (depth === 0) {
      re.lastIndex = i;
      const m = re.exec(text);
      if (m && m[0].length && i + m[0].length <= end) { out.push({ start: from, end: i }); from = i + m[0].length; i = from - 1; continue; }
    }
    const ch = text[i];
    if (ch === '\\') { i++; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
  }
  out.push({ start: from, end });
  return out;
}

const RULE_LEAD = /^(\s*(\\(?:toprule|midrule|bottomrule|hline|cline\{[^}]*\}|cmidrule(?:\([^)]*\))?(?:\[[^\]]*\])?\{[^}]*\}|addlinespace(?:\[[^\]]*\])?|specialrule\{[^}]*\}\{[^}]*\}\{[^}]*\}|rowcolor(?:\[[^\]]*\])?\{[^}]*\}|morecmidrules|noalign\{[^}]*\})(?:\[[^\]]*\])?\s*)*)/;

function columnsOf(spec: string) {
  const s = spec.replace(/\*\{(\d+)\}\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g, (_, n, x) => x.repeat(+n));
  const cols: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (/[@!<>]/.test(ch)) { const k = s.indexOf('{', i); const e = k >= 0 ? matchBrace(s, k) : -1; if (e > 0) i = e; continue; }
    if (/[pmbwW]/.test(ch) && s[i + 1] === '{') { cols.push(ch); i = matchBrace(s, i + 1); continue; }
    if (/[lcrXSLCRJ]/.test(ch)) cols.push(ch);
  }
  return cols;
}

export function parseLatex(src: string): Doc {
  const clean = stripComments(src);
  const mask = clean.split('');
  const prot: Protected[] = [];
  for (let i = 0; i < src.length; i++) if (src[i] !== clean[i]) {
    let j = i;
    while (j < src.length && src[j] !== clean[j]) j++;
    prot.push({ start: i, end: j, kind: 'content' }); i = j;
  }
  const beginDoc = clean.search(/\\begin\{document\}/), endDoc = clean.search(/\\end\{document\}/);
  const body: Span = { start: beginDoc >= 0 ? beginDoc + '\\begin{document}'.length : 0, end: endDoc >= 0 ? endDoc : clean.length };
  blank(mask, 0, body.start); blank(mask, body.end, clean.length);
  prot.push({ start: 0, end: body.start, kind: 'syntax' }, { start: body.end, end: clean.length, kind: 'syntax' });
  const preamble = clean.slice(0, Math.max(0, beginDoc));

  const verbatim: Span[] = [];
  for (const m of clean.matchAll(VERBATIM)) { verbatim.push({ start: m.index!, end: m.index! + m[0].length }); blank(mask, m.index!, m.index! + m[0].length); prot.push({ start: m.index!, end: m.index! + m[0].length, kind: 'content' }); }
  const math: Span[] = [];
  for (const m of clean.matchAll(MATH_ENV)) math.push({ start: m.index!, end: m.index! + m[0].length });
  const inSpans = (spans: Span[], i: number) => spans.some(s => i >= s.start && i < s.end);
  // Inline and bracket math.
  for (let i = body.start; i < body.end; i++) {
    if (inSpans(math, i) || inSpans(verbatim, i)) continue;
    const ch = clean[i];
    if (ch === '\\' && (clean[i + 1] === '(' || clean[i + 1] === '[')) {
      const close = clean.indexOf(clean[i + 1] === '(' ? '\\)' : '\\]', i + 2);
      if (close > 0) { math.push({ start: i, end: close + 2 }); i = close + 1; }
      continue;
    }
    if (ch === '\\') { i++; continue; }
    if (ch === '$') {
      const dbl = clean[i + 1] === '$';
      let j = i + (dbl ? 2 : 1);
      for (; j < body.end; j++) { if (clean[j] === '\\') { j++; continue; } if (clean[j] === '$') break; }
      if (j >= body.end) break;
      const end = dbl ? j + 2 : j + 1;
      math.push({ start: i, end }); i = end - 1;
    }
  }
  math.sort((a, b) => a.start - b.start);
  for (const s of math) { blank(mask, s.start, s.end); prot.push({ ...s, kind: 'content' }); }

  const cmds = scanCommands(clean);
  const coloring = colorMacros(clean);
  const styled: Styled[] = [];
  for (const c of cmds) {
    const userColor = !STYLE_KIND[c.name] && coloring.has(c.name);
    const kind = STYLE_KIND[c.name] ?? (userColor ? 'color' : undefined);
    const brace = c.args.filter(a => !a.opt);
    if (kind) {
      if (brace.length && !['color', 'bf', 'it', 'em', 'bfseries', 'itshape', 'scshape', 'ttfamily'].includes(c.name)) {
        const a = userColor ? brace[brace.length - 1] : brace[c.name === 'textcolor' || c.name === 'colorbox' ? 1 : c.name === 'fcolorbox' ? 2 : 0] ?? brace[brace.length - 1];
        styled.push({ start: a.start, end: a.end, kind });
      } else {
        // Declaration form: {\bf ...}, {\color{x} ...}, or to the end of the group.
        let depth = 0, k = c.end;
        for (; k < clean.length; k++) {
          if (clean[k] === '\\') { k++; continue; }
          if (clean[k] === '{') depth++;
          else if (clean[k] === '}') { if (depth === 0) break; depth--; }
          else if (clean[k] === '\n' && clean[k + 1] === '\n') break;
        }
        styled.push({ start: c.end, end: k, kind });
      }
    }
    if (c.start < body.start || c.start >= body.end) continue;
    const nameEnd = c.start + 1 + c.name.length + (clean[c.start + 1 + c.name.length] === '*' ? 1 : 0);
    blank(mask, c.start, nameEnd);
    prot.push({ start: c.start, end: nameEnd, kind: 'syntax' });
    const hideN = HIDE_ALL.has(c.name) ? Infinity : HIDE_FIRST[c.name] ?? 0;
    let n = 0;
    for (const a of c.args) {
      blank(mask, a.start - 1, a.start); blank(mask, a.end, a.end + 1);
      if (a.opt || n++ < hideN) { blank(mask, a.start, a.end); prot.push({ start: a.start - 1, end: a.end + 1, kind: 'content' }); }
      else prot.push({ start: a.start - 1, end: a.start, kind: 'syntax' }, { start: a.end, end: a.end + 1, kind: 'syntax' });
    }
  }
  for (const s of styled) if (s.kind === 'color') prot.push({ ...s, kind: 'content' });
  for (const m of clean.slice(body.start, body.end).matchAll(/\\begin\{[^}]*\}\s*(\[[^\]]*\])/g)) {
    blank(mask, body.start + m.index!, body.start + m.index! + m[0].length);
    prot.push({ start: body.start + m.index!, end: body.start + m.index! + m[0].length, kind: 'content' });
  }
  // Escapes and leftovers.
  for (let i = body.start; i < body.end; i++) {
    const ch = mask[i];
    if (ch === '{' || ch === '}') mask[i] = ' ';
    else if (ch === '\\') { mask[i] = ' '; const nx = mask[i + 1]; if (nx && /[\\,;:! ]/.test(nx)) mask[i + 1] = ' '; }
  }

  const doc: Doc = {
    format: 'latex', src, mask: mask.join(''), body, preamble, paragraphs: [], headings: [], captions: [], floats: [], tables: [],
    lists: [], refs: [], math, styled, protected: prot, cmds,
 labels: new Map(), macros: new Map(), colorDefs: new Map(),
  };

  // Paragraphs: blank-line separated, inside the body.
  let p = body.start;
  for (const m of clean.slice(body.start, body.end).matchAll(/\n[ \t\r]*\n\s*/g)) {
    const end = body.start + m.index!;
    if (clean.slice(p, end).trim()) doc.paragraphs.push(trimSpan(clean, p, end));
    p = end + m[0].length;
  }
  if (clean.slice(p, body.end).trim()) doc.paragraphs.push(trimSpan(clean, p, body.end));

  for (const c of cmds) {
    const brace = c.args.filter(a => !a.opt);
    if (c.name === 'label' && brace[0]) doc.labels.set(clean.slice(brace[0].start, brace[0].end).trim(), c.start);
    if (/^(newcommand|renewcommand|providecommand)$/.test(c.name) && brace.length >= 2) {
      const nm = clean.slice(brace[0].start, brace[0].end).trim().replace(/^\\/, '');
      if (!c.args.some(a => a.opt && /^\d$/.test(clean.slice(a.start, a.end).trim()))) doc.macros.set(nm, clean.slice(brace[1].start, brace[1].end));
    } else if (/^(newcommand|renewcommand|providecommand)$/.test(c.name)) {
      const mm = /^\\(newcommand|renewcommand|providecommand)\*?\s*\\([A-Za-z]+)\s*\{/.exec(clean.slice(c.start, c.start + 200));
      if (mm) { const o = c.start + mm[0].length - 1, e = matchBrace(clean, o); if (e > 0) doc.macros.set(mm[2], clean.slice(o + 1, e)); }
    }
    if ((c.name === 'definecolor') && brace.length >= 3) {
      const model = clean.slice(brace[1].start, brace[1].end).trim(), val = clean.slice(brace[2].start, brace[2].end).trim();
      const nm = clean.slice(brace[0].start, brace[0].end).trim();
      let hex = '';
      if (/^HTML$/i.test(model)) hex = val.toUpperCase();
      else if (model === 'RGB') hex = val.split(',').map(x => (+x).toString(16).padStart(2, '0')).join('').toUpperCase();
      else if (model === 'rgb') hex = val.split(',').map(x => Math.round(+x * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
      doc.colorDefs.set(nm, hex);
    }
    if (c.name === 'colorlet' && brace.length >= 2) doc.colorDefs.set(clean.slice(brace[0].start, brace[0].end).trim(), '');
    if (c.start < body.start || c.start >= body.end) continue;
    if (c.name === 'appendix') doc.appendixAt = c.start;
    if (/^(ref|cref|Cref|autoref|eqref|subref|cpageref|crefrange|Crefrange|nameref|pageref)$/.test(c.name) && brace[0]) {
      for (const key of clean.slice(brace[0].start, brace[0].end).split(',')) doc.refs.push({ key: key.trim(), start: c.start, end: c.end });
      if (/range/.test(c.name) && brace[1]) doc.refs.push({ key: clean.slice(brace[1].start, brace[1].end).trim(), start: c.start, end: c.end });
    }
    const hm = /^(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)$/.exec(c.name);
    if (hm && brace.length) {
      const a = brace[brace.length - 1];
      const level = ['part', 'chapter', 'section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph'].indexOf(c.name);
      doc.headings.push({ start: a.start, end: a.end, level, text: clean.slice(a.start, a.end), runIn: level >= 5, cmd: { start: c.start, end: c.end } });
    }
  }
  // Run-in bold heads: \textbf{Head.} at the start of a paragraph.
  for (const para of doc.paragraphs) {
    const m = /^(?:\\noindent\s*)?\\textbf\{/.exec(clean.slice(para.start, para.start + 40));
    if (!m) continue;
    const open = para.start + m[0].length - 1, close = matchBrace(clean, open);
    if (close < 0) continue;
    const inner = clean.slice(open + 1, close), after = clean[close + 1];
    if (/[.:]\s*$/.test(inner) || after === '.' || after === ':') {
      if (inner.split(/\s+/).length <= 12) doc.headings.push({ start: open + 1, end: close, level: 6, text: inner, runIn: true, cmd: { start: open - 7, end: close + 1 } });
    }
  }
  doc.headings.sort((a, b) => a.start - b.start);

  // Floats and captions.
  const floatEnvs = envs(clean, /^(figure|figure\*|table|table\*|wrapfigure|wraptable|SCfigure|SCtable)$/);
  for (const f of floatEnvs) {
    if (f.start < body.start || f.start >= body.end) continue;
    const kind = /table/i.test(f.name) ? 'table' : 'figure';
    const fl: Float = { kind, start: f.start, end: f.end, graphics: [], subfigures: 0 };
    const inner = cmds.filter(c => c.start > f.start && c.start < f.end);
    const subs = envs(clean.slice(0, f.end), /^(subfigure|subtable|minipage)$/).filter(s => s.start > f.start);
    fl.subfigures = subs.filter(s => /^sub/.test(s.name)).length;
    const inSub = (pos: number) => subs.some(s => pos > s.start && pos < s.end);
    const caps = inner.filter(c => c.name === 'caption' && !inSub(c.start));
    const capCmd = caps[caps.length - 1];
    if (capCmd) {
      const a = capCmd.args.filter(x => !x.opt).pop();
      if (a) fl.caption = { start: a.start, end: a.end, text: clean.slice(a.start, a.end), kind, float: fl };
    }
    const labels = inner.filter(c => c.name === 'label' && !inSub(c.start));
    const lab = labels.find(l => !capCmd || l.start > capCmd.start) ?? labels[0];
    if (lab) { const a = lab.args.find(x => !x.opt); if (a) { fl.label = clean.slice(a.start, a.end).trim(); fl.labelSpan = { start: lab.start, end: lab.end }; } }
    for (const g of inner.filter(c => c.name === 'includegraphics')) {
      const a = g.args.find(x => !x.opt);
      if (a) fl.graphics.push({ start: g.start, end: g.end, text: clean.slice(a.start, a.end).trim() });
    }
    doc.floats.push(fl);
  }
  for (const c of cmds) {
    if (!/^(caption|subcaption)$/.test(c.name) || c.start < body.start || c.start >= body.end) continue;
    const a = c.args.filter(x => !x.opt).pop();
    if (!a) continue;
    const fl = doc.floats.find(f => f.caption?.start === a.start);
    const host = doc.floats.find(f => c.start > f.start && c.start < f.end);
    const cap: Caption = fl?.caption ?? { start: a.start, end: a.end, text: clean.slice(a.start, a.end), kind: host?.kind ?? 'other', float: undefined };
    const lead = /^\s*\\textbf\{/.exec(clean.slice(a.start, a.end));
    if (lead) { const o = a.start + lead[0].length - 1, e = matchBrace(clean, o); if (e > 0) cap.lead = { start: o + 1, end: e }; }
    doc.captions.push(cap);
  }

  // Tables.
  const tabEnvs = envs(clean, /^(tabular|tabular\*|tabularx|tabulary|longtable)$/);
  for (const t of tabEnvs) {
    if (t.start < body.start || t.start >= body.end) continue;
    if (tabEnvs.some(o => o !== t && t.start > o.start && t.start < o.end)) continue;
    const begin = cmds.find(c => c.name === 'begin' && c.start === t.start);
    const brace = begin?.args.filter(a => !a.opt) ?? [];
    const specArg = brace[/\*|x|y/.test(t.name) && t.name !== 'longtable' ? 2 : 1];
    const tb: Table = { start: t.start, end: t.end, rows: [] };
    let from = t.inner.start;
    if (specArg) {
      tb.spec = { start: specArg.start, end: specArg.end, text: clean.slice(specArg.start, specArg.end) };
      tb.columns = columnsOf(tb.spec.text);
      from = specArg.end + 1;
    }
    let ruleBefore = false, seenMid = false, rowIndex = 0;
    for (const r of splitTop(clean, from, t.inner.end, /\\\\(?:\[[^\]]*\])?|\\tabularnewline/g)) {
      const raw = clean.slice(r.start, r.end);
      const lead = RULE_LEAD.exec(raw)?.[0] ?? '';
      if (/\\(midrule|hline|cmidrule)/.test(lead) && rowIndex > 0) seenMid = true;
      const hadRule = /\\(midrule|hline)/.test(lead);
      const rs = r.start + lead.length;
      const rest = clean.slice(rs, r.end);
      if (!rest.trim() || /^\s*\\(bottomrule|hline|midrule|toprule)\s*$/.test(rest)) { if (hadRule) ruleBefore = true; continue; }
      const cells: Cell[] = splitTop(clean, rs, r.end, /&/g).map(s => { const tsp = trimSpan(clean, s.start, s.end); return { ...tsp, text: clean.slice(tsp.start, tsp.end) }; });
      tb.rows.push({ start: rs, end: r.end, cells, header: !seenMid, ruleBefore: ruleBefore || hadRule });
      ruleBefore = false; rowIndex++;
    }
    if (!tb.rows.some(r => !r.header) && tb.rows.length) { tb.rows.forEach((r, i) => { r.header = i === 0; }); }
    const fl = doc.floats.find(f => t.start > f.start && t.start < f.end);
    if (fl) { tb.float = fl; tb.caption = fl.caption; if (!fl.table) fl.table = tb; }
    doc.tables.push(tb);
  }

  // Lists.
  for (const l of envs(clean, /^(itemize|enumerate|description|compactitem|compactenum)$/)) {
    if (l.start < body.start || l.start >= body.end) continue;
    const items = cmds.filter(c => c.name === 'item' && c.start > l.inner.start && c.start < l.inner.end);
    const nested = envs(clean.slice(0, l.inner.end), /^(itemize|enumerate|description)$/).filter(n => n.start > l.inner.start);
    const own = items.filter(it => !nested.some(n => it.start > n.start && it.start < n.end));
    const spans: Span[] = own.map((it, i) => {
      const s = it.args.find(a => a.opt) ? it.end : it.start + 5;
      let e = i + 1 < own.length ? own[i + 1].start : l.inner.end;
      const n = nested.find(x => x.start > s && x.start < e);
      if (n) e = n.start;
      return trimSpan(clean, s, e);
    });
    doc.lists.push({ start: l.start, end: l.end, items: spans, kind: l.name });
  }
  return doc;
}

export type { RefUse, ListBlock, Heading, Row };
