/* Plain reading text from a paragraph's LaTeX, and the sentence and word
 * splitting the AI-trace check measures on (metrics.json "preprocessing"). */

const KEEP_BODY = /\\(?:textbf|textit|textsl|textsc|texttt|textrm|textsf|emph|underline|mbox|text|hbox|uline|enquote)\*?\{((?:[^{}]|\{[^{}]*\})*)\}/g;

/** Citations become nothing, references and math the token X, formatting
 *  commands their body, number macros their value when known. */
export function toPlain(latex: string, macros: Record<string, string> = {}): string {
  let t = stripLayout(latex.replace(/(^|[^\\])%.*$/gm, '$1'));
  t = t.replace(/\\begin\{(equation|align|gather|multline|eqnarray)\*?\}[\s\S]*?\\end\{\1\*?\}/g, ' X ')
    .replace(/\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)/g, ' X ').replace(/(^|[^\\])\$[^$]+\$/g, '$1X');
  t = t.replace(/\\(?:no)?cite[a-zA-Z]*\*?(?:\[[^\]]*\]){0,2}\{[^}]*\}/g, '')
    .replace(/\\(?:[cC]ref|ref|eqref|autoref|pageref|nameref|Autoref)\*?\{[^}]*\}/g, 'X')
    .replace(/\\(?:label|url|footnote|footnotemark|footnotetext|vspace|hspace|index)\*?(?:\[[^\]]*\])?\{(?:[^{}]|\{[^{}]*\})*\}/g, '')
    .replace(/\\(?:paragraph|subparagraph)\*?\{((?:[^{}]|\{[^{}]*\})*)\}/g, '$1. ');
  for (let pass = 0; pass < 2; pass++) t = t.replace(/\\([A-Za-z]+)(\{\})?(?![A-Za-z])/g, (whole, name) => macros[name] !== undefined && !/\\/.test(macros[name]) ? macros[name] : whole);
  // A link is its text, coloured text its body; other arguments stay separate words.
  t = t.replace(/\\href\{[^{}]*\}/g, '').replace(/\\(?:textcolor|colorbox)(?:\[[^\]]*\])?\{[^{}]*\}/g, '').replace(/\}\{/g, '} {');
  for (let pass = 0; pass < 3; pass++) t = t.replace(KEEP_BODY, '$1');
  t = t.replace(/\\item\b/g, ' ').replace(/\\(?:begin|end)\{[^}]*\}/g, ' ')
    .replace(/---/g, '—').replace(/--/g, '–').replace(/``/g, '“').replace(/''/g, '”').replace(/`/g, '‘')
    .replace(/\\([%$&_#])/g, '$1').replace(/~|\\,|\\ /g, ' ')
    .replace(/\\[A-Za-z]+\*?(\[[^\]]*\])?(\{\})?/g, '').replace(/[{}]/g, '');
  // Bracketed numeric and author-year citations typed by hand.
  t = t.replace(/\s?\[\d+(?:\s*[,–-]\s*\d+)*\]/g, '').replace(/\s?\([A-Z][A-Za-z-]+(?: et al\.| and [A-Z][A-Za-z-]+)?,? (?:19|20)\d\d[a-z]?(?:; [^)]*)?\)/g, '');
  return t.replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').trim();
}

/** Pandoc and layout commands that carry no text (\tightlist, \setlength{\itemsep}{0pt}, \def\tightlist{...}). */
export const stripLayout = (latex: string) => latex
  .replace(/\\(?:providecommand|renewcommand|newcommand)\*?\{\\tightlist\}\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}/g, '')
  .replace(/\\def\\tightlist\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}/g, '')
  .replace(/\\setlength\s*\{?\\[A-Za-z]+\}?\s*\{[^{}]*\}/g, '').replace(/\\tightlist\b/g, '')
  .replace(/\{\[\}/g, '[').replace(/\{\]\}/g, ']');

const MATH_SYMBOLS: Record<string, string> = { times: '×', cdot: '·', approx: '≈', sim: '~', le: '≤', leq: '≤', ge: '≥', geq: '≥', neq: '≠', ne: '≠', pm: '±', to: '→', rightarrow: '→', infty: '∞', in: '∈', ldots: '…', cdots: '…', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', kappa: 'κ', Delta: 'Δ', Sigma: 'Σ', sum: 'Σ', log: 'log', exp: 'exp', max: 'max', min: 'min' };
const mathText = (tex: string, macros: Record<string, string>) => tex
  .replace(/\\(?:mathrm|mathbf|mathit|mathsf|mathtt|text|textrm|operatorname|boldsymbol|mathcal)\{([^{}]*)\}/g, '$1')
  .replace(/\\([A-Za-z]+)/g, (_whole, name: string) => MATH_SYMBOLS[name] ?? (macros[name] !== undefined && !/\\/.test(macros[name]) ? macros[name] : ''))
  .replace(/\\[,;!: ]/g, ' ').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();

/** Reading text for people (finding quotes, detector input, the panels): like
 *  toPlain, but inline math keeps its symbols ($N$ is N, $k$ is k) and pandoc
 *  layout commands disappear. toPlain stays the measurement form. */
export function toReadable(latex: string, macros: Record<string, string> = {}): string {
  let t = stripLayout(latex.replace(/(^|[^\\])%.*$/gm, '$1'));
  t = t.replace(/\\\(([\s\S]+?)\\\)/g, (_, m: string) => mathText(m, macros)).replace(/(^|[^\\])\$([^$]+)\$/g, (_, pre: string, m: string) => pre + mathText(m, macros));
  return toPlain(t, macros).replace(/\[\s*\]/g, '').replace(/\s+([,.;:!?])/g, '$1').trim();
}

const ABBREV = /\b(?:e\.g|i\.e|et al|etc|vs|cf|Figs?|Eqs?|Sec|Secs|Tab|No|approx|resp|w\.r\.t|Dr|Prof|Ref|Refs|Ch|Alg|Thm|Def|Lem)\./g;
export interface Sentence { text: string; start: number }

/** Sentences with their offsets, abbreviations and decimals protected. */
export function sentences(text: string): Sentence[] {
  const guarded = text.replace(ABBREV, m => m.replace(/\./g, '\u0001')).replace(/(\d)\.(\d)/g, '$1\u0001$2');
  const out: Sentence[] = [];
  const re = /[^.!?]+(?:[.!?]+["”’)\]]*|$)/g;
  let start = -1, buf = '';
  for (const m of guarded.matchAll(re)) {
    if (start < 0) start = m.index!;
    buf += m[0];
    const rest = guarded.slice(m.index! + m[0].length);
    // A sentence ends at punctuation followed by a capital, digit, quote or the end.
    if (!rest.trim() || /^\s+["“‘'(\[A-Z0-9]/.test(rest)) {
      const lead = buf.length - buf.trimStart().length;
      if (buf.trim()) out.push({ text: buf.trim().replace(/\u0001/g, '.'), start: start + lead });
      start = -1; buf = '';
    }
  }
  return out;
}

export const words = (text: string) => text.match(/[A-Za-z][A-Za-z'’-]*|\d+(?:\.\d+)?%?/g) || [];

/** Words written as code in the source (\texttt, \verb, \lstinline, \path, Markdown backticks):
 *  identifiers and commands, which the rare-word check does not read as prose. */
export function codeTerms(source: string): string[] {
  const out = new Set<string>();
  for (const m of source.matchAll(/\\(?:texttt|path|lstinline|code)\*?\{((?:[^{}]|\{[^{}]*\})*)\}|\\(?:verb|lstinline)\*?([|!+])(.*?)\2|`([^`\n]+)`/g))
    for (const w of (m[1] ?? m[3] ?? m[4] ?? '').match(/[A-Za-z]+/g) || []) out.add(w.toLowerCase());
  return [...out];
}
