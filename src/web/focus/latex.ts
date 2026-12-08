import katex from 'katex';
import { stripLayout } from './deai/plain.ts';

/** A paragraph of the manuscript as the focus view shows it: where it is,
 *  the exact source text (what a rewrite replaces) and a stable key. */
export interface Paragraph { key: string; index: number; file: string; line: number; section: string; subsection: string; src: string }

type Fetch = (file: string) => Promise<{ text: string; revision: string }>;

// FNV-1a over the source: a paragraph's notes and summary follow its text.
export function hashText(text: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36) + text.length.toString(36);
}

const INPUT = /\\(?:input|include)\{([^}]+)\}/g;
const withTex = (name: string) => /\.tex$/i.test(name) ? name : name + '.tex';
const join = (dir: string, name: string) => (dir ? dir + '/' : '') + name.replace(/^\.\//, '');

/** Reads the main file and every file it inputs; returns their text and the
 *  argument-free macros they define, for showing numbers in place. */
export async function loadSources(main: string, fetchFile: Fetch) {
  const files = new Map<string, string>(), dir = main.includes('/') ? main.slice(0, main.lastIndexOf('/')) : '';
  const visit = async (file: string, depth: number) => {
    if (files.has(file) || depth > 6) return;
    let text = '';
    try { text = (await fetchFile(file)).text; } catch { return; }
    files.set(file, text);
    for (const m of text.replace(/(^|[^\\])%.*$/gm, '$1').matchAll(INPUT)) await visit(join(dir, withTex(m[1].trim())), depth + 1);
  };
  await visit(main, 0);
  const macros: Record<string, string> = {};
  const DEF = /\\(?:newcommand|renewcommand|providecommand)\*?\{?\\([A-Za-z]+)\}?\s*(?:\[\d\])?\s*\{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\}/g;
  for (const text of files.values()) for (const m of text.matchAll(DEF)) if (!/\[\d\]/.test(m[0].slice(0, m[0].indexOf(m[2]) ))) macros[m[1]] = m[2];
  // Reference numbers from the last compile, when its .aux is readable.
  const labels: Record<string, string> = {};
  try {
    const aux = (await fetchFile(main.replace(/\.tex$/i, '.aux'))).text;
    for (const m of aux.matchAll(/\\newlabel\{([^}]+)\}\{\{([^}]*)\}/g)) labels[m[1]] = m[2];
  } catch { /* not compiled yet */ }
  return { files, macros, labels };
}

const FLOAT = /^\s*\\begin\{(figure|table|algorithm|wrapfigure|tabular|equation|align)\*?\}/;
const HEADING = /^\s*\\(section|subsection|subsubsection)\*?\{((?:[^{}]|\{[^{}]*\})*)\}\s*(\\label\{[^}]*\}\s*)?/;

/** Body paragraphs from the abstract to the appendix, in reading order. */
export function paragraphs(file: string, text: string, macros: Record<string, string>, included?: { section: string }): Paragraph[] {
  const lines = text.split(/\r?\n/);
  // From the abstract, or from \begin{document} in a paper or post without
  // one; a file input into the body is read whole.
  let start = included ? 0 : lines.findIndex(line => /\\begin\{abstract\}/.test(line));
  if (start < 0) start = lines.findIndex(line => /\\begin\{document\}/.test(line)) + 1;
  let end = lines.findIndex(line => /^\s*\\appendix\b/.test(line));
  if (end < 0) end = lines.findIndex(line => /\\end\{document\}/.test(line));
  if (end < 0) end = lines.length;
  const out: Paragraph[] = [];
  let section = included ? included.section : 'Abstract', subsection = '', float: string | null = null, block: string[] = [], blockLine = 0;
  const flush = () => {
    let src = block.join('\n');
    block = [];
    for (;;) {
      const heading = HEADING.exec(src);
      if (!heading) break;
      if (heading[1] === 'section') { section = plainTitle(heading[2], macros); subsection = ''; } else subsection = plainTitle(heading[2], macros);
      src = src.slice(heading[0].length);
    }
    src = src.replace(/^\s*\\(begin|end)\{abstract\}\s*/g, '').replace(/\s*\\end\{abstract\}\s*$/, '').replace(/^\s*\\label\{[^}]*\}\s*/, '');
    const words = src.replace(/(^|[^\\])%.*$/gm, '$1').split(/\s+/).filter(Boolean).length;
    if (words < 8) return;
    // A tabular block that escaped its float is data, not prose.
    if (/(?:^|[^\\])&/.test(src) && /\\\\/.test(src)) return;
    out.push({ key: hashText(src), index: out.length + 1, file, line: blockLine + 1, section, subsection, src });
  };
  for (let i = Math.max(0, start); i < end; i++) {
    const line = lines[i];
    if (float) { if (new RegExp(`\\\\end\\{${float}\\*?\\}`).test(line)) float = null; continue; }
    const opened = FLOAT.exec(line);
    if (opened) { if (block.length) flush(); if (!new RegExp(`\\\\end\\{${opened[1]}\\*?\\}`).test(line)) float = opened[1]; continue; }
    if (/^\s*%/.test(line)) continue;
    if (!line.trim()) { if (block.length) flush(); continue; }
    if (!block.length) blockLine = i;
    block.push(line);
  }
  if (block.length) flush();
  return out;
}

/** The paper's paragraphs in reading order: the main file's, with every file
 *  input in its body (not its preamble) read in place. */
export function documentParagraphs(main: string, files: Map<string, string>, macros: Record<string, string>): Paragraph[] {
  const text = files.get(main) || '', lines = text.split(/\r?\n/);
  const bodyStart = lines.findIndex(line => /\\begin\{document\}/.test(line));
  const dir = main.includes('/') ? main.slice(0, main.lastIndexOf('/')) : '';
  const own = paragraphs(main, text, macros);
  const out: Paragraph[] = [];
  let next = 0;
  for (let i = Math.max(0, bodyStart); i < lines.length; i++) {
    const m = /^[^%]*\\(?:input|include)\{([^}]+)\}/.exec(lines[i]);
    if (!m) continue;
    while (next < own.length && own[next].line <= i + 1) out.push(own[next++]);
    const file = join(dir, withTex(m[1].trim())), inner = files.get(file);
    if (inner === undefined) continue;
    out.push(...paragraphs(file, inner, macros, { section: out.length ? out[out.length - 1].section : 'Opening' }));
  }
  out.push(...own.slice(next));
  // A reference list is not prose to review.
  return out.filter(p => !/^(references|bibliography)$/i.test(p.section)).map((p, index) => ({ ...p, index: index + 1 }));
}

const plainTitle = (title: string, macros: Record<string, string>) =>
  title.replace(/\\([A-Za-z]+)\{\}/g, (_, name) => macros[name] ?? '').replace(/\\([A-Za-z]+)/g, (_, name) => macros[name] ?? '').replace(/[{}]/g, '').trim();

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const KIND: Record<string, string> = { fig: 'Figure', tab: 'Table', sec: 'Section', app: 'Appendix', eq: 'Eq.', alg: 'Algorithm' };

/** The paragraph as typeset reading text: math through KaTeX, number macros
 *  resolved, citations and references as quiet markers. */
export function renderLatex(src: string, macros: Record<string, string>, labels: Record<string, string> = {}): string {
  const math: string[] = [];
  const keepMath = (tex: string, display: boolean) => {
    const resolved = tex.replace(/\\([A-Za-z]+)(\{\})?/g, (whole, name) => macros[name] !== undefined && !/\\/.test(macros[name]) ? macros[name] : whole);
    math.push(katex.renderToString(resolved, { displayMode: display, throwOnError: false, output: 'html' }));
    return `\u0000${math.length - 1}\u0000`;
  };
  let t = stripLayout(src.replace(/(^|[^\\])%.*$/gm, '$1'));
  t = t.replace(/\$\$([\s\S]+?)\$\$/g, (_, m) => keepMath(m, true)).replace(/\\\[([\s\S]+?)\\\]/g, (_, m) => keepMath(m, true))
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, m) => keepMath(m, false)).replace(/(^|[^\\])\$([^$]+)\$/g, (_, pre, m) => pre + keepMath(m, false));
  // Expand number macros (twice, for macros built from macros) before escaping.
  for (let pass = 0; pass < 2; pass++) t = t.replace(/\\([A-Za-z]+)(\{\})?(?![A-Za-z])/g, (whole, name) => macros[name] !== undefined && !/\\(begin|section)/.test(macros[name]) ? macros[name] : whole);
  t = escapeHtml(t);
  t = t.replace(/\\tbd\{((?:[^{}]|\{[^{}]*\})*)\}/g, '<span class="fx-tbd">[TBD: $1]</span>')
    .replace(/\\cite[tp]?\*?(?:\[[^\]]*\])?\{([^}]*)\}/g, (_, keys) => `<span class="fx-cite">[${keys.split(',').map((k: string) => k.trim()).join(', ')}]</span>`)
    .replace(/\\[cC]ref\{([^}]*)\}/g, (_, keys: string) => { const list = keys.split(',').map(k => k.trim()), kind = KIND[list[0].split(':')[0]] || ''; return `${kind}${kind && list.length > 1 ? 's' : ''} ${list.map(k => labels[k] ?? '?').join(', ')}`.trim(); })
    .replace(/\\(?:ref|eqref)\{([^}]*)\}/g, (_, key: string) => labels[key.trim()] ?? '?')
    .replace(/\\label\{[^}]*\}/g, '')
    .replace(/\\paragraph\*?\{((?:[^{}]|\{[^{}]*\})*)\}/g, '<b class="fx-run">$1</b> ');
  for (let pass = 0; pass < 3; pass++) t = t.replace(/\\(textbf|textit|emph|textsc|texttt|underline|mbox|text)\{((?:[^{}]|\{[^{}]*\})*)\}/g, (_, cmd, body) =>
    cmd === 'textbf' ? `<b>${body}</b>` : cmd === 'texttt' ? `<code>${body}</code>` : cmd === 'textit' || cmd === 'emph' ? `<i>${body}</i>` : body);
  t = t.replace(/\\begin\{(itemize|enumerate)\}|\\end\{(itemize|enumerate)\}/g, '').replace(/\\item\b\s*/g, '<br>• ')
    .replace(/\\%/g, '%').replace(/\\\$/g, '$').replace(/\\&amp;/g, '&amp;').replace(/\\_/g, '_').replace(/~/g, ' ').replace(/\\,/g, ' ')
    .replace(/---/g, '—').replace(/--/g, '–').replace(/``/g, '“').replace(/''/g, '”')
    .replace(/\\([A-Za-z]+)\{\}/g, '').replace(/\\([A-Za-z]+)\b/g, '').replace(/[{}]/g, '');
  return t.replace(/\u0000(\d+)\u0000/g, (_, i) => math[Number(i)]).replace(/\s+/g, ' ').trim();
}

/** Word-level difference of two texts, for showing what a rewrite changed. */
export function wordDiff(before: string, after: string): { kind: 'same' | 'del' | 'ins'; text: string }[] {
  const a = before.split(/(\s+)/), b = after.split(/(\s+)/);
  if (a.length * b.length > 4_000_000) return [{ kind: 'del', text: before }, { kind: 'ins', text: after }];
  const dp: Uint32Array[] = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: { kind: 'same' | 'del' | 'ins'; text: string }[] = [];
  const push = (kind: 'same' | 'del' | 'ins', text: string) => { const last = out[out.length - 1]; if (last && last.kind === kind) last.text += text; else out.push({ kind, text }); };
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { push('same', a[i]); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) push('del', a[i++]); else push('ins', b[j++]);
  }
  while (i < a.length) push('del', a[i++]);
  while (j < b.length) push('ins', b[j++]);
  return out;
}

/** The first JSON value in an agent's reply, which may wrap it in prose or a fence. */
export function parseJson<T>(reply: string): T {
  const text = reply.replace(/```(?:json)?/g, '');
  // Prose before the JSON may itself hold braces (LaTeX does), so try each start.
  for (let start = text.search(/[[{]/); start >= 0; start = text.slice(start + 1).search(/[[{]/) < 0 ? -1 : start + 1 + text.slice(start + 1).search(/[[{]/)) {
    const close = text[start] === '[' ? ']' : '}';
    for (let end = text.lastIndexOf(close); end > start; end = text.lastIndexOf(close, end - 1)) {
      try { return JSON.parse(text.slice(start, end + 1)); } catch { /* try a shorter span */ }
    }
  }
  throw new Error('The agent did not return JSON.');
}
