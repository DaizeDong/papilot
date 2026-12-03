/* The paper as the level detectors read it: sections with their roles,
 * paragraphs (with the focus view's keys), LaTeX sentences, headings,
 * floats and cross-references. Built from the same sources the focus view
 * loads, so a finding can jump to its paragraph. */
import { documentParagraphs, hashText, type Paragraph } from '../latex.ts';
import { toPlain } from '../deai/plain.ts';
import type { Role } from './types.ts';

export interface Sent { latex: string; plain: string }
export interface Para extends Paragraph {
  role: Role; body: string; runin: string; sentences: Sent[]; plain: string; words: number; list: boolean;
  /** Index of the top-level section and of the (section, subsection) group. */
  sec: number; group: string;
}
export interface Heading { level: number; title: string; pos: number; section: number }
export interface Float { env: string; label: string[]; caption: string; pos: number; end: number; section: number; subsection: string }
export interface Ref { key: string; pos: number; section: number; subsection: string }
export interface Section { index: number; title: string; role: Role; text: string; chars: number; subsections: string[]; lead: string; start: number }
export interface Doc {
  title: string; paras: Para[]; sections: Section[]; headings: Heading[]; floats: Float[]; refs: Ref[];
  macros: Record<string, string>; numberMacros: Set<string>; words: number; passage?: boolean;
}

export const stripComments = (t: string) => t.replace(/(^|[^\\])%.*$/gm, '$1');

/** The argument of the brace that opens at `open` (index of "{"), and where it ends. */
export function braced(text: string, open: number): { body: string; end: number } | null {
  if (text[open] !== '{') return null;
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { i++; continue; }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return { body: text.slice(open + 1, i), end: i + 1 };
  }
  return null;
}

const ROLES: [Role, RegExp][] = [
  ['abstract', /^abstract$/i], ['intro', /intro/i], ['related', /related|background|prior work/i],
  ['limitations', /limitation/i], ['conclusion', /conclu|summary/i], ['discussion', /discussion|lessons|implication|outlook/i],
  ['setup', /setup|experimental details|implementation details|evaluation protocol|experimental design/i],
  ['results', /result|experiment|evaluat|analys|finding|ablation|empirical/i],
  ['method', /method|approach|framework|algorithm|pipeline|formulation|preliminar|architecture|design|protocol/i],
];
/** A section's role by its title; `after` says whether the introduction came before. */
export function roleOf(title: string, afterIntro = false, beforeResults = true): Role {
  for (const [role, re] of ROLES) if (re.test(title)) return role;
  // An untitled-by-role section between the introduction and the results is the method or artifact.
  return afterIntro && beforeResults ? 'method' : 'other';
}
const SETUP_SUB = /setup|experimental details|implementation details|hyper-?parameters|training details|evaluation (?:settings|protocol|details)/i;

const ABBR = /(?:\b(?:e\.g|i\.e|et al|etc|vs|cf|Figs?|Eqs?|Secs?|Tab|Tabs|No|approx|resp|w\.r\.t|Dr|Prof|Ref|Refs|Alg|App|Apps|Ch|Thm|Def|Lem|al)\.|\\(?:eg|ie|etal)\b)$/i;

/** Sentences of a LaTeX paragraph: split at . ! ? outside braces and math,
 *  before a capital letter or a command, and at every \item. */
export function splitSentences(src: string): string[] {
  const out: string[] = [], text = stripComments(src);
  let depth = 0, math = false, start = 0;
  const push = (end: number) => { const s = text.slice(start, end).trim(); if (s && /[A-Za-z0-9\\]/.test(s)) out.push(s); start = end; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') {
      if (depth === 0 && !math && text.startsWith('\\item', i) && !/[A-Za-z]/.test(text[i + 5] || '')) push(i);
      if (text[i + 1] === '(' || text[i + 1] === '[') math = true; else if (text[i + 1] === ')' || text[i + 1] === ']') math = false;
      i++; continue;
    }
    if (c === '{') depth++; else if (c === '}') depth = Math.max(0, depth - 1);
    else if (c === '$') math = !math;
    else if ((c === '.' || c === '!' || c === '?') && depth === 0 && !math) {
      let j = i + 1;
      while (j < text.length && /[)\]'"”’]/.test(text[j])) j++;
      if (j < text.length && !/\s/.test(text[j])) continue;
      let k = j; while (k < text.length && /\s/.test(text[k])) k++;
      if (k < text.length && !/[A-Z\\(`[\d]/.test(text[k])) continue;
      if (ABBR.test(text.slice(Math.max(start, i - 8), i + 1))) continue;
      push(j);
    }
  }
  push(text.length);
  return out;
}

const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, '');
const RUNIN = /^\s*\\paragraph\*?\{((?:[^{}]|\{[^{}]*\})*)\}\s*/;
const isNumberValue = (v: string) => /^\s*[-+]?\d[\d,]*(?:\.\d+)?\s*(?:\\?%)?\s*$/.test(v);

/** Main text with every \input/\include of its body read in place, comments removed. */
function flatten(main: string, files: Map<string, string>) {
  const dir = main.includes('/') ? main.slice(0, main.lastIndexOf('/')) : '';
  const resolve = (name: string) => (dir ? dir + '/' : '') + name.trim().replace(/^\.\//, '') + (/\.tex$/i.test(name.trim()) ? '' : '.tex');
  const inline = (text: string, depth: number): string => stripComments(text).replace(/\\(?:input|include)\{([^}]+)\}/g, (whole, name: string) => {
    const inner = files.get(resolve(name));
    return inner === undefined || depth > 6 ? ' ' : inline(inner, depth + 1);
  });
  const text = files.get(main) || '', body = text.indexOf('\\begin{document}');
  return inline(body >= 0 ? text.slice(body) : text, 0);
}

/** Macros as reading text: a value such as "Acme-Bench\xspace" or "\textsc{Acme}" becomes plain words. */
export function textMacros(macros: Record<string, string>) {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(macros)) {
    const t = v.replace(/\\xspace\b|\\@\s*/g, '').replace(/\\(?:textsc|textrm|textsf|textbf|textit|emph|mbox|text)\{([^{}]*)\}/g, '$1').trim();
    if (!/[\\#]/.test(t)) out[k] = t;
  }
  return out;
}

export function buildDoc(main: string, files: Map<string, string>, rawMacros: Record<string, string>): Doc {
  const macros = textMacros(rawMacros);
  const numberMacros = new Set(Object.entries(macros).filter(([, v]) => isNumberValue(v)).map(([k]) => k));
  const flat = flatten(main, files);
  const from = Math.max(0, flat.indexOf('\\begin{abstract}'));
  const endAt = ['\\appendix', '\\bibliography{', '\\begin{thebibliography}', '\\end{document}'].map(m => flat.indexOf(m, from)).filter(i => i >= 0);
  const text = flat.slice(from, endAt.length ? Math.min(...endAt) : flat.length);
  const titleAt = (files.get(main) || '').search(/\\title\s*(?:\[[^\]]*\])?\{/);
  const titleSrc = titleAt >= 0 ? braced(files.get(main)!, files.get(main)!.indexOf('{', titleAt)) : null;
  const title = titleSrc ? toPlain(titleSrc.body.replace(/\\\\/g, ' '), macros) : '';

  // Headings, then top-level sections (the abstract counts as one).
  const headings: Heading[] = [];
  for (const m of text.matchAll(/\\(section|subsection|subsubsection|paragraph)\*?\s*\{/g)) {
    const arg = braced(text, m.index! + m[0].length - 1);
    if (arg) headings.push({ level: ['section', 'subsection', 'subsubsection', 'paragraph'].indexOf(m[1]) + 1, title: toPlain(arg.body, macros), pos: m.index!, section: 0 });
  }
  const tops = headings.filter(h => h.level === 1);
  const absEnd = text.indexOf('\\end{abstract}');
  const bounds = [{ title: 'Abstract', pos: 0 }, ...tops.map(h => ({ title: h.title, pos: h.pos }))];
  let seenIntro = false;
  const firstResults = bounds.findIndex(b => /result|experiment|evaluat/i.test(b.title));
  const sections: Section[] = bounds.map((b, i) => {
    const end = i === 0 && absEnd >= 0 ? absEnd : bounds[i + 1]?.pos ?? text.length;
    const role = i === 0 ? 'abstract' : roleOf(b.title, seenIntro, firstResults < 0 || i < firstResults);
    if (role === 'intro') seenIntro = true;
    const body = text.slice(b.pos, end);
    const firstSub = body.search(/\\subsection\*?\s*\{/);
    const lead = (firstSub >= 0 ? body.slice(0, firstSub) : '').replace(/^\\section\*?\s*\{(?:[^{}]|\{[^{}]*\})*\}/, '');
    return { index: i, title: b.title, role, text: body, chars: proseChars(body, macros), start: b.pos,
      subsections: headings.filter(h => h.level === 2 && h.pos > b.pos && h.pos < end).map(h => h.title), lead: firstSub >= 0 ? lead : '' };
  });
  const sectionAt = (pos: number) => { let s = 0; for (const x of sections) if (x.start <= pos) s = x.index; return s; };
  const subsectionAt = (pos: number) => { let t = ''; for (const h of headings) { if (h.pos > pos) break; if (h.level === 1) t = ''; else if (h.level === 2) t = h.title; } return t; };
  for (const h of headings) h.section = sectionAt(h.pos);

  // Floats and the references to them from prose.
  const floats: Float[] = [], spans: [number, number][] = [];
  for (const m of text.matchAll(/\\begin\{(figure|table|wrapfigure|wraptable|algorithm)(\*?)\}/g)) {
    const close = text.indexOf(`\\end{${m[1]}${m[2]}}`, m.index!);
    const end = close < 0 ? text.length : close;
    const inner = text.slice(m.index!, end), cap = inner.search(/\\caption\s*(?:\[[^\]]*\])?\{/);
    const caption = cap >= 0 ? braced(inner, inner.indexOf('{', cap))?.body || '' : '';
    floats.push({ env: m[1], label: [...inner.matchAll(/\\label\{([^}]+)\}/g)].map(x => x[1]), caption, pos: m.index!, end, section: sectionAt(m.index!), subsection: subsectionAt(m.index!) });
    spans.push([m.index!, end]);
  }
  const refs: Ref[] = [];
  for (const m of text.matchAll(/\\(?:[cC]ref|ref|autoref|Autoref)\*?\{([^}]+)\}/g)) {
    if (spans.some(([a, b]) => m.index! > a && m.index! < b)) continue;
    for (const key of m[1].split(',')) refs.push({ key: key.trim(), pos: m.index!, section: sectionAt(m.index!), subsection: subsectionAt(m.index!) });
  }

  // Paragraphs: the focus view's, with their role and sentences. Each is
  // placed at its section by title, in reading order.
  let cursor = 0;
  const paras = documentParagraphs(main, files, rawMacros).map(p => {
    const found = sections.findIndex((s, i) => i >= cursor && (norm(s.title) === norm(p.section) || (i === 0 && p.section === 'Abstract')));
    if (found >= 0) cursor = found;
    const sec = sections[cursor];
    let role: Role = sec ? sec.role : roleOf(p.section);
    if (role !== 'abstract' && SETUP_SUB.test(p.subsection)) role = 'setup';
    return makePara(p, role, cursor, macros);
  });
  const words = paras.reduce((n, p) => n + p.words, 0);
  return { title, paras, sections, headings, floats, refs, macros, numberMacros, words };
}

export function makePara(p: Paragraph, role: Role, sec: number, macros: Record<string, string>): Para {
  const runin = RUNIN.exec(p.src), body = runin ? p.src.slice(runin[0].length) : p.src;
  const sentences = splitSentences(body).map(latex => ({ latex, plain: toPlain(latex, macros) }));
  const plain = toPlain(body, macros);
  return { ...p, role, body, runin: runin ? toPlain(runin[1], macros) : '', sentences, plain, words: (plain.match(/[A-Za-z][A-Za-z'’-]*|\d+(?:\.\d+)?/g) || []).length,
    list: /\\item\b/.test(body), sec, group: `${sec}|${p.subsection}` };
}

/** Prose characters of a section: floats, display math, citations and
 *  references dropped, inline math as one character. */
export function proseChars(latex: string, macros: Record<string, string>) {
  const t = latex.replace(/\\begin\{(figure|table|wrapfigure|wraptable|algorithm|lstlisting|tabular|equation|align|gather|multline)(\*?)\}[\s\S]*?\\end\{\1\2\}/g, ' ')
    .replace(/\\(?:sub)*section\*?\s*\{(?:[^{}]|\{[^{}]*\})*\}/g, ' ').replace(/\\caption\s*\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}/g, ' ');
  return toPlain(t, macros).replace(/\s+/g, ' ').trim().length;
}

/** A passage (one or more paragraphs of LaTeX) as a small document, for
 *  checking a rewrite. Headings inside it update the section. */
export function passageDoc(text: string, section: string, rawMacros: Record<string, string> = {}): Doc {
  const macros = textMacros(rawMacros);
  const numberMacros = new Set(Object.entries(macros).filter(([, v]) => isNumberValue(v)).map(([k]) => k));
  let title = section || '', sub = '';
  const paras: Para[] = [];
  const blocks = stripComments(text).replace(/\\begin\{(figure|table|wrapfigure|wraptable|algorithm)(\*?)\}[\s\S]*?\\end\{\1\2\}/g, '\n\n').split(/\n\s*\n/);
  for (const raw of blocks) {
    let src = raw.trim();
    for (;;) {
      const h = /^\\(section|subsection|subsubsection)\*?\s*\{((?:[^{}]|\{[^{}]*\})*)\}\s*(\\label\{[^}]*\}\s*)*/.exec(src);
      if (!h) break;
      if (h[1] === 'section') { title = toPlain(h[2], macros); sub = ''; } else sub = toPlain(h[2], macros);
      src = src.slice(h[0].length).trim();
    }
    src = src.replace(/^\\(?:begin|end)\{abstract\}\s*/, '').replace(/\s*\\end\{abstract\}$/, '').trim();
    if (src.split(/\s+/).length < 4) continue;
    const role: Role = /^abstract$/i.test(title) ? 'abstract' : SETUP_SUB.test(sub) ? 'setup' : title ? roleOf(title, true) : 'other';
    paras.push(makePara({ key: hashText(src), index: paras.length + 1, file: '', line: 0, section: title, subsection: sub, src }, role, 0, macros));
  }
  return { title: '', paras, sections: [{ index: 0, title, role: title ? roleOf(title, true) : 'other', text, chars: proseChars(text, macros), subsections: [], lead: '', start: 0 }],
    headings: [], floats: [], refs: [], macros, numberMacros, words: paras.reduce((n, p) => n + p.words, 0), passage: true };
}
