/* The paper as the level detectors read it: sections with their roles,
 * paragraphs (with the focus view's keys), LaTeX sentences, headings,
 * floats and cross-references. Built from the same sources the focus view
 * loads, so a finding can jump to its paragraph. */
import { documentParagraphs, hashText, type Paragraph } from '../latex.ts';
import { toPlain } from '../deai/plain.ts';
import type { ProfileChoice, ProfileId, Role } from './types.ts';

export interface Sent { latex: string; plain: string }
export interface Para extends Paragraph {
  role: Role; body: string; runin: string; sentences: Sent[]; plain: string; words: number; list: boolean;
  /** Index of the top-level section and of the (section, subsection) group. */
  sec: number; group: string;
  /** A recap block: a TL;DR or Key Takeaways box, or the answer to an FAQ question. */
  recap?: boolean;
  /** What comes right before the paragraph: a heading, a float or display math. */
  after?: 'heading' | 'float' | 'math';
  /** Display math (with the text it continues) was merged into this paragraph. */
  math?: boolean;
}
export interface Heading { level: number; title: string; pos: number; section: number }
/** `note` is a reading guide that follows the float in the text ("How to read: ..."), which counts as caption. */
export interface Float { env: string; label: string[]; caption: string; pos: number; end: number; section: number; subsection: string; note?: string }
export interface Ref { key: string; pos: number; section: number; subsection: string }
/** `named`: the role comes from the title (Results, Method ...), not from the section's position. */
export interface Section { index: number; title: string; role: Role; text: string; chars: number; subsections: string[]; lead: string; start: number; named?: boolean }
export interface Doc {
  title: string; paras: Para[]; sections: Section[]; headings: Heading[]; floats: Float[]; refs: Ref[];
  macros: Record<string, string>; numberMacros: Set<string>; words: number; passage?: boolean;
  /** Whether the text has an abstract environment, and the summary-box labels it uses (TL;DR, Key Takeaways). */
  abstractEnv?: boolean; summaryLabels?: string[];
  /** Words in the preamble that name a venue or report style (iclr2027_conference, report). */
  styles?: string;
  /** A subtitle given with a report hook such as \subtitle{} or \reportsubtitle{}. */
  subtitle?: string;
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
  ['limitations', /limitation/i], ['conclusion', /conclu|summary|takeaways|closing thoughts|final thoughts|wrapping up/i], ['discussion', /discussion|lessons|implication|outlook|open questions|future (?:work|directions)/i],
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
// A run-in head: \paragraph{...}, or a bold lead that ends in punctuation (\textbf{Training Details.} ...), as Markdown converters write it.
const RUNIN = /^\s*(?:\\paragraph\*?\{((?:[^{}]|\{[^{}]*\})*)\}|\\textbf\{((?:[^{}]|\{[^{}]*\}){1,140}?[.?!:]\s*)\})\s*/;
/** Pandoc writes a numbered citation as {[}3, 4{]}; it is a citation, not text. */
export const PANDOC_CITE = /\{\[\}[^{}]{0,80}?\{\]\}/g;
/** A reading guide set as its own paragraph after a figure, as converters write a Markdown caption. */
export const CAPTION_NOTE = /^\s*\\(?:emph|textit|textbf)\{\s*(?:How to read|Reading (?:the|this) (?:figure|plot|chart|table)|Figure notes?|Notes?)\s*[:.]?\s*\}/i;
const DISPLAY_ONLY = /^\s*(?:\\\[[\s\S]*\\\]|\$\$[\s\S]*\$\$)\s*[.,;]?\s*$/;
const SUMMARY_LABEL = /^\s*(?:TL;?\s?DR|Key\s+Takeaways?|Takeaways|At\s+a\s+Glance|In\s+(?:Short|Brief)|Highlights|Key\s+Findings|Main\s+Findings)\s*[:.]?\s*$/i;
const FAQ = /\bFAQs?\b|frequently asked|questions and answers|\bQ\s*&\s*A\b/i;
/** Converter residue that is not prose. */
const residue = (t: string) => t.replace(/\\tightlist\b/g, '').replace(/\\pandocbounded\{/g, '{');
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
  const abstractEnv = flat.includes('\\begin{abstract}');
  const from = Math.max(0, flat.indexOf('\\begin{abstract}'));
  const endAt = ['\\appendix', '\\bibliography{', '\\begin{thebibliography}', '\\end{document}'].map(m => flat.indexOf(m, from)).filter(i => i >= 0);
  // A reference list typed as a section (as converters write it) ends the body too.
  const refsAt = flat.slice(from).search(/\\section\*?\{\s*(?:References|Bibliography|Works Cited)\s*\}/);
  if (refsAt >= 0) endAt.push(from + refsAt);
  const text = flat.slice(from, endAt.length ? Math.min(...endAt) : flat.length);
  const mainText = files.get(main) || '';
  const preamble = mainText.slice(0, Math.max(0, mainText.indexOf('\\begin{document}')));
  const styles = [...preamble.matchAll(/\\(?:documentclass|usepackage)(?:\[[^\]]*\])?\{([^}]+)\}/g)].map(m => m[1]).join(' ');
  const sub = /\\(?:sub|report)?subtitle\s*\{((?:[^{}]|\{[^{}]*\})*)\}/.exec(mainText);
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
  // Without an abstract environment the text before the first section is an untitled opening: an introduction, with any summary box in it.
  const bounds = [{ title: abstractEnv ? 'Abstract' : 'Opening', pos: 0 }, ...tops.map(h => ({ title: h.title, pos: h.pos }))];
  let seenIntro = !abstractEnv, seenSetup = false, closed = false;
  const firstResults = bounds.findIndex(b => /result|experiment|evaluat/i.test(b.title) && !SETUP_SUB.test(b.title) && !/setup|design/i.test(b.title));
  const sections: Section[] = bounds.map((b, i) => {
    const end = i === 0 && absEnd >= 0 ? absEnd : bounds[i + 1]?.pos ?? text.length;
    // A section after the experimental setup that names no role reports results, until limitations, discussion or the conclusion begin.
    const named = ROLES.some(([, re]) => re.test(b.title));
    let role: Role = i === 0 ? (abstractEnv ? 'abstract' : 'intro') : !named && seenSetup && !closed ? 'results' : roleOf(b.title, seenIntro, firstResults < 0 || i < firstResults);
    if (role === 'setup') seenSetup = true;
    if (['limitations', 'discussion', 'conclusion', 'related'].includes(role) && seenSetup) closed = true;
    if (role === 'intro') seenIntro = true;
    const body = text.slice(b.pos, end);
    const firstSub = body.search(/\\subsection\*?\s*\{/);
    const lead = (firstSub >= 0 ? body.slice(0, firstSub) : '').replace(/^\\section\*?\s*\{(?:[^{}]|\{[^{}]*\})*\}/, '');
    return { index: i, title: b.title, role, named: i === 0 ? abstractEnv : named, text: body, chars: proseChars(body, macros), start: b.pos,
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
  // placed at its section by title, in reading order. Display math set as
  // its own block joins the paragraph it belongs to, a reading guide after a
  // figure joins that figure's caption, and a summary box is marked.
  const where = (src: string, from: number) => { const head = src.split('\n').find(l => l.trim() && !/^\s*%/.test(l))?.trim().slice(0, 60) || ''; return head ? text.indexOf(head, from) : -1; };
  const labels = [...text.matchAll(/\\(?:textbf|section\*|subsection\*|paragraph\*?)\{([^{}]{2,40})\}/g)].filter(m => SUMMARY_LABEL.test(m[1])).map(m => ({ name: m[1].replace(/[:.]\s*$/, '').trim(), pos: m.index!, end: m.index! + m[0].length }));
  const raw = documentParagraphs(main, files, rawMacros);
  const merged: (Paragraph & { pos: number; math?: boolean; afterMath?: boolean })[] = [];
  let at = 0;
  for (let i = 0; i < raw.length; i++) {
    const p = raw[i], pos = where(p.src, at);
    if (pos >= 0) at = pos;
    const prev = merged[merged.length - 1];
    const same = prev && prev.section === p.section && prev.subsection === p.subsection;
    // Display math the paragraph reader leaves out (it is not prose): found in the source between two paragraphs. Text that a
    // colon introduces or an unfinished sentence leads into the formula, and text after it in lower case, is one paragraph
    // with it; otherwise the paragraph after the formula starts fresh after math.
    const gap = same && prev.pos >= 0 && pos > prev.pos ? text.slice(prev.pos + prev.src.trim().length, pos) : '';
    if (same && /\\\[|\$\$|\\begin\{(?:equation|align|gather|multline)\*?\}/.test(gap) && !/\\(?:sub)*section\*?\{|\\begin\{(?:figure|table)/.test(gap) && !DISPLAY_ONLY.test(p.src)) {
      const before = prev.src.replace(/\s+$/, ''), introduced = /:$/.test(before) || !/[.!?][)\]'"”’}]*$/.test(before);
      if (!RUNIN.test(p.src) && !/^\s*\\(?:begin|item)\b/.test(p.src) && (introduced || /^\s*[a-z]/.test(p.src))) {
        prev.src += '\n\n' + gap.trim() + '\n\n' + p.src; prev.math = true; continue;
      }
      merged.push({ ...p, pos, afterMath: true });
      continue;
    }
    if (DISPLAY_ONLY.test(p.src)) {
      if (!same) continue;
      // The text after the formula continues the paragraph when it starts in lower case ("which gives ..."), or when the text
      // before the formula introduces it with a colon or stops mid-sentence: then the formula is part of a sentence and what
      // follows, capitalised or not, finishes the same point. A run-in head, list or environment after it starts fresh.
      const before = prev.src.replace(/\s+$/, ''), introduced = !prev.math && (/:$/.test(before) || !/[.!?][)\]'"”’}]*$/.test(before));
      prev.src += '\n\n' + p.src; prev.math = true;
      const next = raw[i + 1];
      if (next && next.section === p.section && next.subsection === p.subsection && !DISPLAY_ONLY.test(next.src) && !RUNIN.test(next.src) && !/^\s*\\(?:begin|item|section|subsection)\b/.test(next.src)
        && (/^\s*[a-z]/.test(next.src) || introduced)) { prev.src += '\n\n' + next.src; i++; }
      continue;
    }
    // A bibliography read in through \input is not prose.
    if (/^\s*\\bibitem\b/.test(p.src)) continue;
    if (CAPTION_NOTE.test(p.src)) {
      const f = [...floats].reverse().find(x => x.end <= (pos >= 0 ? pos : Infinity) && x.section === sectionAt(pos >= 0 ? pos : 0));
      if (f) { f.note = (f.note ? f.note + ' ' : '') + p.src.replace(CAPTION_NOTE, ''); continue; }
    }
    merged.push({ ...p, pos });
  }
  let cursor = 0, lastPos = -1;
  const paras = merged.map((p, k) => {
    const found = sections.findIndex((s, i) => i >= cursor && (norm(s.title) === norm(p.section) || (i === 0 && (p.section === 'Abstract' || p.section === 'Opening'))));
    if (found >= 0) cursor = found;
    const sec = sections[cursor];
    let role: Role = sec ? sec.role : roleOf(p.section);
    if (role !== 'abstract' && SETUP_SUB.test(p.subsection)) role = 'setup';
    const prevPos = lastPos; lastPos = p.pos >= 0 ? p.pos : lastPos;
    // The first paragraph after a summary label (TL;DR, Key Takeaways) is the box itself.
    // A summary box sits in the opening or the introduction.
    const boxZone = cursor === 0 || sec?.role === 'intro';
    const label = boxZone && p.pos >= 0 ? labels.find(l => l.end <= p.pos && l.pos > prevPos) : undefined;
    const inlineLabel = boxZone && SUMMARY_LABEL.test(RUNIN.exec(p.src)?.[2] || RUNIN.exec(p.src)?.[1] || '');
    if (label || inlineLabel) role = 'summary';
    const para = makePara(p, role, cursor, macros);
    if (p.math) para.math = true;
    if (role === 'summary' || (para.runin.trim().endsWith('?') && FAQ.test(`${p.section} ${p.subsection}`))) para.recap = true;
    if (p.pos >= 0 && k > 0) {
      const between = (x: number) => x > prevPos && x < p.pos;
      para.after = headings.some(h => between(h.pos)) ? 'heading' : floats.some(f => between(f.pos)) ? 'float' : p.afterMath || (merged[k - 1].math && /\\\]\s*[.,;]?\s*$|\$\$\s*[.,;]?\s*$/.test(merged[k - 1].src)) ? 'math' : undefined;
    } else if (k === 0) para.after = 'heading';
    return para;
  });
  const words = paras.reduce((n, p) => n + p.words, 0);
  return { title, paras, sections, headings, floats, refs, macros, numberMacros, words, abstractEnv, summaryLabels: [...new Set(labels.map(l => l.name))], styles, subtitle: sub ? toPlain(sub[1], macros) : '' };
}

export function makePara(p: Paragraph, role: Role, sec: number, macros: Record<string, string>): Para {
  const src = residue(p.src);
  const runin = RUNIN.exec(src), body = runin ? src.slice(runin[0].length) : src;
  const sentences = splitSentences(body).map(latex => ({ latex, plain: toPlain(latex.replace(PANDOC_CITE, ' '), macros) }));
  const plain = toPlain(body.replace(PANDOC_CITE, ' '), macros);
  return { ...p, role, body, runin: runin ? toPlain(runin[1] ?? runin[2], macros) : '', sentences, plain, words: (plain.match(/[A-Za-z][A-Za-z'’-]*|\d+(?:\.\d+)?/g) || []).length,
    list: /\\item\b/.test(body), sec, group: `${sec}|${p.subsection}` };
}

/** Prose characters of a section: floats, display math, citations and
 *  references dropped, inline math as one character. */
export function proseChars(latex: string, macros: Record<string, string>) {
  const t = latex.replace(/\\begin\{(figure|table|wrapfigure|wraptable|algorithm|lstlisting|tabular|equation|align|gather|multline)(\*?)\}[\s\S]*?\\end\{\1\2\}/g, ' ')
    // Reading guides after figures are captions, not prose.
    .replace(/(^|\n\s*\n)\s*\\(?:emph|textit|textbf)\{\s*(?:How to read|Reading (?:the|this) (?:figure|plot|chart|table)|Figure notes?|Notes?)\s*[:.]?\s*\}[\s\S]*?(?=\n\s*\n|$)/gi, '$1')
    .replace(/\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$/g, ' ')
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

export interface GenreGuess { profile: ProfileId; signals: string[] }
/** The genre a document reads as, from its structure: an abstract
 *  environment, a TL;DR or Key Takeaways box, section names, question
 *  headings, venue styles and length. The author can override it. */
export function detectGenre(doc: Doc): GenreGuess {
  const signals: string[] = [];
  const roles = new Set(doc.sections.map(s => s.role));
  const tops = doc.headings.filter(h => h.level === 1);
  const questions = doc.headings.filter(h => h.level <= 2 && /\?\s*$/.test(h.title)).length;
  const prose = doc.paras.map(p => p.plain).join(' ');
  if (doc.abstractEnv) signals.push('有 abstract 环境'); else signals.push('没有 abstract 环境');
  if (doc.summaryLabels?.length) signals.push(`有 ${doc.summaryLabels.join('、')} 摘要框`);
  if (questions >= 2) signals.push(`${questions} 个问句标题`);
  if (/\b(?:this|our)\s+(?:post|blog|essay|article)\b/i.test(prose)) signals.push('正文自称 post / blog');
  const venue = /\b(?:iclr|neurips|nips|icml|acl|emnlp|naacl|cvpr|iccv|eccv|aaai|ijcai|colm|kdd|sigir)\w*/i.exec(doc.styles || '')?.[0];
  if (venue) signals.push(`会议样式 ${venue}`);
  const report = /\b(?:this|the present)\s+(?:technical\s+)?report\b/i.test(prose) || /report/i.test(doc.styles || '');
  if (report) signals.push('正文自称 report 或用报告样式');
  if (roles.has('related')) signals.push('有相关工作节');
  const blog = !doc.abstractEnv && (Boolean(doc.summaryLabels?.length) || questions >= 2 || /\b(?:this|our)\s+(?:post|blog)\b/i.test(prose) || (!roles.has('related') && !tops.some(h => /^intro/i.test(h.title))));
  const profile: ProfileId = blog ? 'blog' : report ? 'benchmark-report' : venue || roles.has('related') ? 'award-paper' : 'benchmark-report';
  return { profile, signals };
}
/** The genre to judge by: the author's pick, or the detected one. */
export const resolveProfile = (choice: ProfileChoice, doc: Doc | null): ProfileId => choice !== 'auto' ? choice : doc ? detectGenre(doc).profile : 'benchmark-report';
