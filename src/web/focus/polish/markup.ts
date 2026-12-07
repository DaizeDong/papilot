/* Detail polish: reads a Markdown or HTML source into a Doc (see core.ts).
 * Code, math, tags, URLs, citations ([@key], \cite{key}), labels and refs,
 * raw LaTeX command arguments and emphasis markers are blanked from the
 * prose mask and recorded as protected spans; figures and tables are found
 * from their "Figure N" / "Table N" captions, pipe tables and <table>
 * elements. */
import { blank, trimSpan, type Caption, type Cell, type Doc, type Float, type Format, type Heading, type ListBlock, type Protected,
  type Row, type Span, type Styled, type Table } from './core.ts';
import { HIDE_ALL, HIDE_FIRST, STYLE_KIND, colorMacros, scanCommands } from './latex.ts';

const CAPTION_LINE = /^[ \t]*(?:\*\*|\*|__|_)?(Figure|Fig\.|Table|Tab\.)\s+(\d+)\s*[.:|]/i;

export function parseMarkup(src: string, format: Format): Doc {
  const mask = src.split('');
  const code: Span[] = [], math: Span[] = [], styled: Styled[] = [], prot: Protected[] = [];
  const hide = (s: number, e: number, into?: Span[]) => { blank(mask, s, e); into?.push({ start: s, end: e }); prot.push({ start: s, end: e, kind: 'content' }); };
  const syntax = (s: number, e: number) => { blank(mask, s, e); prot.push({ start: s, end: e, kind: 'syntax' }); };

  const fm = /^---\n[\s\S]*?\n---\n/.exec(src);
  if (fm) hide(0, fm[0].length);
  for (const m of src.matchAll(/^([ \t]*)(```|~~~)[^\n]*\n[\s\S]*?^\1\2[^\n]*$/gm)) hide(m.index!, m.index! + m[0].length, code);
  for (const m of src.matchAll(/<(pre|code|script|style)\b[^>]*>[\s\S]*?<\/\1>/gi)) hide(m.index!, m.index! + m[0].length, code);
  for (const m of src.matchAll(/<!--[\s\S]*?-->/g)) hide(m.index!, m.index! + m[0].length);
  const inCode = (i: number) => code.some(s => i >= s.start && i < s.end);
  for (const m of src.matchAll(/(`+)[^`\n][\s\S]*?\1/g)) if (!inCode(m.index!)) { hide(m.index!, m.index! + m[0].length, code); styled.push({ start: m.index!, end: m.index! + m[0].length, kind: 'code' }); }
  for (const m of src.matchAll(/\$\$[\s\S]+?\$\$|(?<![\\$\w])\$(?=\S)[^$\n]+?(?<=\S)\$(?![\w$])|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]/g)) if (!inCode(m.index!)) hide(m.index!, m.index! + m[0].length, math);
  // Links and images: keep link text, hide targets; hide images whole.
  for (const m of src.matchAll(/!\[[^\]]*\]\([^)]*\)/g)) if (!inCode(m.index!)) hide(m.index!, m.index! + m[0].length);
  for (const m of src.matchAll(/\]\(([^)]*)\)/g)) if (!inCode(m.index!)) hide(m.index!, m.index! + m[0].length);
  for (const m of src.matchAll(/^\s*\[[^\]]+\]:\s+\S.*$/gm)) hide(m.index!, m.index! + m[0].length);
  for (const m of src.matchAll(/<https?:[^>]+>|https?:\/\/[^\s)<>"']+|\bwww\.[A-Za-z0-9-]+\.[^\s)<>"']+/g)) if (!inCode(m.index!)) hide(m.index!, m.index! + m[0].length);
  // Citations, footnote marks, reference-style link labels and attribute
  // blocks: [@key; @other, p. 3], @key, [^1], [text][label], {#sec:x}.
  for (const m of src.matchAll(/\[[^\]\[\n]*(?<![\w.])-?@[A-Za-z0-9_][^\]\[\n]*\]|(?<![\w.@\\])-?@[A-Za-z0-9_](?:[\w:#$%&+?<>~\/-]|\.(?=\w))*|\[\^[^\]\s]+\]|\]\[[^\]\n]*\]|\{[#.@][^}\n]*\}/g))
    if (!inCode(m.index!)) hide(m.index!, m.index! + m[0].length);
  // Raw LaTeX in the post (MathJax or pandoc sources): command names are
  // syntax; reference keys, labels, URLs, colors and options are protected;
  // text arguments stay prose. Commands inside math are already hidden.
  const plain = mask.join('');
  const coloring = colorMacros(plain);
  for (const c of scanCommands(plain)) {
    if (math.some(s => c.start >= s.start && c.start < s.end)) continue;
    syntax(c.start, c.start + 1 + c.name.length);
    const hideN = HIDE_ALL.has(c.name) ? Infinity : HIDE_FIRST[c.name] ?? 0;
    let n = 0;
    for (const a of c.args) {
      if (a.opt || n++ < hideN) hide(a.start - 1, a.end + 1);
      else { syntax(a.start - 1, a.start); syntax(a.end, a.end + 1); }
    }
    const brace = c.args.filter(a => !a.opt);
    if ((STYLE_KIND[c.name] === 'color' || coloring.has(c.name)) && brace.length) {
      const a = brace[brace.length - 1];
      styled.push({ start: a.start, end: a.end, kind: 'color' });
      prot.push({ start: a.start, end: a.end, kind: 'content' });
    }
  }
  // Styled runs.
  const runs: [RegExp, Styled['kind']][] = [
    [/\*\*(?=\S)([\s\S]+?)(?<=\S)\*\*|__(?=\S)([\s\S]+?)(?<=\S)__/g, 'bold'],
    [/(?<![*\w])\*(?=[^\s*])([^*\n]+?)(?<=\S)\*(?![*\w])|(?<![_\w])_(?=\S)([^_\n]+?)(?<=\S)_(?![_\w])/g, 'italic'],
    [/<(b|strong)\b[^>]*>([\s\S]*?)<\/\1>/gi, 'bold'], [/<(i|em)\b[^>]*>([\s\S]*?)<\/\1>/gi, 'italic'],
    [/<(u|ins)\b[^>]*>([\s\S]*?)<\/\1>/gi, 'underline'],
    // Any span, font or mark carrying a style, class or color attribute is
    // already styled; its text is never wrapped again.
    [/<(span|font|mark)\b[^>]*\b(?:style|class|color)\s*=[^>]*>([\s\S]*?)<\/\1>/gi, 'color'],
    [/<mark\b[^>]*>([\s\S]*?)<\/mark>/gi, 'color'],
  ];
  for (const [re, kind] of runs) for (const m of src.matchAll(re)) {
    if (inCode(m.index!)) continue;
    styled.push({ start: m.index!, end: m.index! + m[0].length, kind });
    if (kind === 'color') prot.push({ start: m.index!, end: m.index! + m[0].length, kind: 'content' });
    if (!m[0].startsWith('<')) {
      const d = m[0].startsWith('**') || m[0].startsWith('__') ? 2 : 1;
      blank(mask, m.index!, m.index! + d); blank(mask, m.index! + m[0].length - d, m.index! + m[0].length);
    }
  }
  for (const m of src.matchAll(/<\/?[A-Za-z][^>]*>/g)) if (!inCode(m.index!)) syntax(m.index!, m.index! + m[0].length);
  for (const m of src.matchAll(/&[a-z]+;|&#\d+;/g)) blank(mask, m.index!, m.index! + m[0].length);
  // Markdown structure characters at line starts.
  for (const m of src.matchAll(/^[ \t]*(#{1,6}[ \t]|>[ \t]?|[-*+][ \t]|\d+[.)][ \t])/gm)) if (!inCode(m.index!)) blank(mask, m.index!, m.index! + m[0].length);

  const doc: Doc = {
    format, src, mask: mask.join(''), body: { start: 0, end: src.length }, preamble: '', paragraphs: [], headings: [], captions: [],
    floats: [], tables: [], lists: [], refs: [], math, styled, protected: prot, cmds: [], labels: new Map(), macros: new Map(), colorDefs: new Map(),
  };

  // Paragraphs (blank-line blocks, or HTML block elements).
  let p = 0;
  const splitter = format === 'html' ? /\n[ \t\r]*\n\s*|<\/?(?:p|div|section|h[1-6]|li|ul|ol|table|tr|figure|figcaption|blockquote)\b[^>]*>/gi : /\n[ \t\r]*\n\s*/g;
  for (const m of src.matchAll(splitter)) {
    const end = m.index!;
    if (doc.mask.slice(p, end).trim()) doc.paragraphs.push(trimSpan(src, p, end));
    p = end + m[0].length;
  }
  if (doc.mask.slice(p).trim()) doc.paragraphs.push(trimSpan(src, p, src.length));
  doc.paragraphs = doc.paragraphs.filter(s => !code.some(c => s.start >= c.start && s.end <= c.end));

  // Headings.
  for (const m of src.matchAll(/^(#{1,6})[ \t]+(.+?)[ \t#\r]*$/gm)) {
    if (inCode(m.index!)) continue;
    const s = m.index! + m[0].indexOf(m[2]);
    doc.headings.push({ start: s, end: s + m[2].length, level: m[1].length, text: m[2], runIn: false });
  }
  for (const m of src.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)) {
    const s = m.index! + m[0].indexOf('>') + 1;
    doc.headings.push({ start: s, end: s + m[2].length, level: +m[1], text: m[2], runIn: false });
  }
  // Run-in bold heads at paragraph start: **Head.** text
  for (const para of doc.paragraphs) {
    const m = /^(\*\*|__|<strong>|<b>)([^*_<\n]{1,80}?[.:])(\*\*|__|<\/strong>|<\/b>)/.exec(src.slice(para.start, para.start + 120));
    if (m) doc.headings.push({ start: para.start + m[1].length, end: para.start + m[1].length + m[2].length, level: 6, text: m[2], runIn: true });
  }
  doc.headings.sort((a, b) => a.start - b.start);

  // Captions and floats.
  const lines: Span[] = [];
  { let s = 0; for (const l of src.split('\n')) { lines.push({ start: s, end: s + l.length - (l.endsWith('\r') ? 1 : 0) }); s += l.length + 1; } }
  const addCaption = (start: number, end: number, kindWord: string, num: string, anchor: number) => {
    const kind = /^tab/i.test(kindWord) ? 'table' : 'figure';
    const fl: Float = { kind, start: anchor, end, graphics: [], subfigures: 0, number: num, label: `${kind}:${num}` };
    const cap: Caption = { ...trimSpan(src, start, end), text: '', kind, float: fl };
    cap.text = src.slice(cap.start, cap.end);
    const lead = /^(\*\*|<strong>|<b>)([\s\S]+?)(\*\*|<\/strong>|<\/b>)/.exec(cap.text);
    if (lead) cap.lead = { start: cap.start + lead[1].length, end: cap.start + lead[1].length + lead[2].length };
    fl.caption = cap;
    doc.floats.push(fl); doc.captions.push(cap);
  };
  lines.forEach((l, i) => {
    const text = src.slice(l.start, l.end);
    const m = CAPTION_LINE.exec(text);
    if (!m || inCode(l.start)) return;
    // The figure is the image just above, if any.
    let anchor = l.start;
    for (let k = i - 1; k >= Math.max(0, i - 3); k--) if (/!\[|<img\b/.test(src.slice(lines[k].start, lines[k].end))) { anchor = lines[k].start; break; }
    addCaption(l.start, l.end, m[1], m[2], anchor);
  });
  for (const m of src.matchAll(/<(figcaption|caption)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const s = m.index! + m[0].indexOf('>') + 1;
    const num = /(Figure|Fig\.|Table)\s+(\d+)/i.exec(m[2]);
    if (doc.captions.some(c => c.start >= s && c.start < s + m[2].length)) continue;
    const figStart = src.lastIndexOf(m[1].toLowerCase() === 'caption' ? '<table' : '<figure', m.index!);
    addCaption(s, s + m[2].length, num?.[1] ?? (m[1].toLowerCase() === 'caption' ? 'Table' : 'Figure'), num?.[2] ?? String(doc.floats.length + 1), figStart >= 0 ? figStart : s);
  }
  for (const m of src.matchAll(/!\[[^\]]*\]\(([^)\s]+)[^)]*\)|<img\b[^>]*src=["']([^"']+)["']/g)) {
    const fl = doc.floats.find(f => f.start === m.index! || (f.kind === 'figure' && f.start <= m.index! && f.end > m.index!));
    fl?.graphics.push({ start: m.index!, end: m.index! + m[0].length, text: m[1] ?? m[2] });
  }

  // References to numbered floats in prose.
  for (const m of doc.mask.matchAll(/\b(Figure|Fig\.|Figs?\.|Table|Tab\.)\s+(\d+)/g)) {
    if (doc.captions.some(c => m.index! >= c.start && m.index! < c.end)) continue;
    const kind = /^tab/i.test(m[1]) ? 'table' : 'figure';
    doc.refs.push({ key: `${kind}:${m[2]}`, start: m.index!, end: m.index! + m[0].length });
  }

  // Pipe tables.
  for (let i = 0; i + 1 < lines.length; i++) {
    const head = src.slice(lines[i].start, lines[i].end), sep = src.slice(lines[i + 1].start, lines[i + 1].end);
    if (!/\|/.test(head) || !/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(sep) || inCode(lines[i].start)) continue;
    const rows: Row[] = [];
    // A row is split on unescaped pipes outside code spans. The leading and
    // trailing pipes are delimiters, not cell borders: nothing after the
    // closing pipe is a cell.
    const rowOf = (l: Span, header: boolean): Row => {
      const pipes: number[] = [];
      let inTick = false;
      for (let k = l.start; k < l.end; k++) {
        if (src[k] === '`') inTick = !inTick;
        else if (src[k] === '|' && src[k - 1] !== '\\' && !inTick) pipes.push(k);
      }
      for (const k of pipes) syntax(k, k + 1);
      const text = src.slice(l.start, l.end);
      const first = l.start + (text.length - text.trimStart().length), last = l.start + text.trimEnd().length;
      const bounds = [pipes[0] === first ? first : first - 1, ...pipes.filter(k => k !== first && k !== last - 1), pipes[pipes.length - 1] === last - 1 ? last - 1 : last];
      const cells: Cell[] = [];
      for (let k = 0; k + 1 < bounds.length; k++) {
        const sp = trimSpan(src, bounds[k] + 1, bounds[k + 1]);
        cells.push({ ...sp, text: src.slice(sp.start, sp.end) });
      }
      return { start: l.start, end: l.end, cells, header, ruleBefore: false };
    };
    syntax(lines[i + 1].start, lines[i + 1].end);
    rows.push(rowOf(lines[i], true));

    let j = i + 2;
    for (; j < lines.length && /\|/.test(src.slice(lines[j].start, lines[j].end)) && src.slice(lines[j].start, lines[j].end).trim(); j++) rows.push(rowOf(lines[j], false));
    const tb: Table = { start: lines[i].start, end: lines[j - 1].end, rows };
    attachCaption(doc, tb);
    doc.tables.push(tb);
    i = j - 1;
  }
  // HTML tables.
  for (const m of src.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const tb: Table = { start: m.index!, end: m.index! + m[0].length, rows: [] };
    const tbody = m[0].search(/<tbody\b/i);
    for (const r of m[0].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const rs = m.index! + r.index!;
      const cells: Cell[] = [...r[0].matchAll(/<t([hd])\b[^>]*>([\s\S]*?)<\/t\1>/gi)].map(c => {
        const s = rs + c.index! + c[0].indexOf('>') + 1;
        const sp = trimSpan(src, s, s + c[2].length);
        return { ...sp, text: src.slice(sp.start, sp.end) };
      });
      const header = /<th\b/i.test(r[0]) && !/<td\b/i.test(r[0]) || (tbody > 0 && r.index! < tbody);
      tb.rows.push({ start: rs, end: rs + r[0].length, cells, header, ruleBefore: false });
    }
    attachCaption(doc, tb);
    doc.tables.push(tb);
  }

  // Lists.
  let cur: ListBlock | undefined;
  lines.forEach(l => {
    const text = src.slice(l.start, l.end);
    const m = /^([ \t]*)([-*+]|\d+[.)])[ \t]+/.exec(text);
    if (m && !inCode(l.start) && m[1].length < 2) {
      if (!cur) { cur = { start: l.start, end: l.end, items: [], kind: /\d/.test(m[2]) ? 'enumerate' : 'itemize' }; doc.lists.push(cur); }
      cur.items.push(trimSpan(src, l.start + m[0].length, l.end)); cur.end = l.end;
    } else if (!text.trim() || !/^\s{2,}/.test(text)) cur = undefined;
  });
  for (const m of src.matchAll(/<(ul|ol)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const items = [...m[0].matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map(li => {
      const s = m.index! + li.index! + li[0].indexOf('>') + 1;
      return trimSpan(src, s, s + li[1].length);
    });
    doc.lists.push({ start: m.index!, end: m.index! + m[0].length, items, kind: m[1].toLowerCase() === 'ol' ? 'enumerate' : 'itemize' });
  }
  return doc;
}

function attachCaption(doc: Doc, tb: Table) {
  const cap = doc.captions.filter(c => c.kind === 'table').sort((a, b) => Math.min(Math.abs(a.start - tb.start), Math.abs(a.start - tb.end)) - Math.min(Math.abs(b.start - tb.start), Math.abs(b.start - tb.end)))[0];
  if (cap && (Math.abs(cap.start - tb.end) < 400 || Math.abs(tb.start - cap.end) < 400) && cap.float && !cap.float.table) {
    tb.caption = cap; tb.float = cap.float; cap.float.table = tb;
    cap.float.start = Math.min(cap.float.start, tb.start); cap.float.end = Math.max(cap.float.end, tb.end);
  }
}

export type { Heading };
