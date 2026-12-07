/* Detail polish: shared types and text helpers.
 *
 * A source file (LaTeX, Markdown or HTML) is read into a Doc: the raw text,
 * a same-length "prose mask" in which everything that is not running text
 * (comments, math, code, command names, reference keys, URLs, braces) is
 * blanked to spaces, the protected spans (citations, refs, labels, URLs,
 * code, math, macro arguments, table syntax, already-styled runs) that no
 * prose check may report on or edit, and the structural pieces the checks
 * need (paragraphs, headings, captions, floats, tables, lists, references).
 * Every position is an offset into the raw text, so a fix is a plain text
 * edit. */

export type Format = 'latex' | 'markdown' | 'html';
export type Level = 'auto-fix' | 'auto-check' | 'checklist';
export type CaseRule = 'title' | 'sentence' | 'majority';

export interface Span { start: number; end: number }
export interface Edit extends Span { text: string }
export interface Finding {
  id: string; line: number; col: number; pos: number; message: string; excerpt: string;
  /** Edits that fix the finding; applied together or not at all. */
  fix?: Edit[]; fixed?: boolean;
  /** false when the edit could change meaning: it is shown, never applied. */
  safe?: boolean;
  /** Set by polish(): whether --fix applies this finding's edits. */
  apply?: boolean;
}
export interface Cell extends Span { text: string }
export interface Row extends Span { cells: Cell[]; header: boolean; ruleBefore: boolean }
export interface Table extends Span {
  rows: Row[]; spec?: Edit; float?: Float; caption?: Caption;
  /** The column letters of a LaTeX spec, one per column. */
  columns?: string[];
}
export interface Caption extends Span { text: string; kind: 'figure' | 'table' | 'other'; float?: Float; lead?: Span }
export interface Float extends Span {
  kind: 'figure' | 'table'; label?: string; labelSpan?: Span; caption?: Caption; table?: Table;
  number?: string; graphics: Edit[]; subfigures: number;
}
export interface Heading extends Span { level: number; text: string; runIn: boolean; cmd?: Span }
export interface ListBlock extends Span { items: Span[]; kind: string }
export interface RefUse extends Span { key: string }
export interface Styled extends Span { kind: 'bold' | 'italic' | 'underline' | 'color' | 'sc' | 'code' }
/** Text no prose check may report on or edit. 'content' spans (citation
 *  keys, refs, labels, URLs, code, math, macro arguments, styled runs) hide
 *  findings and edits; 'syntax' spans (command names, table pipes, the
 *  preamble) only block edits. */
export interface Protected extends Span { kind: 'content' | 'syntax' }

export interface Doc {
  format: Format; src: string; mask: string; body: Span; preamble: string;
  paragraphs: Span[]; headings: Heading[]; captions: Caption[]; floats: Float[]; tables: Table[];
  lists: ListBlock[]; refs: RefUse[]; math: Span[]; styled: Styled[]; protected: Protected[];
  /** LaTeX only: every command with its argument spans. */
  cmds: Cmd[]; appendixAt?: number; labels: Map<string, number>;
  macros: Map<string, string>; colorDefs: Map<string, string>;
}
export interface Cmd extends Span { name: string; args: (Span & { opt: boolean })[] }

export interface Options {
  /** Color name (as written in prose) to hex or a LaTeX/CSS color name. */
  colors?: Record<string, string>;
  /** Canonical spellings, or canonical -> list of known variants. */
  glossary?: string[] | Record<string, string[]>;
  /** House case rule for headings, labels and bold caption leads. */
  caseRule?: CaseRule;
  /** Compiler log text, for unresolved references and overfull boxes. */
  log?: string;
}

/** How a fix is written in each source format. */
export interface Style {
  bold(w: string): string; italic(w: string): string; underline(w: string): string;
  color(w: string, value: string, latexName?: string): string;
  times: string; minus(n: string): string; ellipsis: string; unitSpace: string; enDash: string;
  open: string; close: string; sim: string;
}

const HEX = /^#?[0-9a-f]{6}$/i;
export const STYLES: Record<Format, Style> = {
  latex: {
    bold: w => `\\textbf{${w}}`, italic: w => `\\textit{${w}}`, underline: w => `\\underline{${w}}`,
    color: (w, v, name) => name ? `\\textcolor{${name}}{${w}}` : HEX.test(v) ? `\\textcolor[HTML]{${v.replace('#', '').toUpperCase()}}{${w}}` : `\\textcolor{${v}}{${w}}`,
    times: '$\\times$', minus: n => `$-${n}$`, ellipsis: '\\dots', unitSpace: '\\,', enDash: '--', open: '``', close: "''", sim: '$\\sim$',
  },
  markdown: {
    bold: w => `**${w}**`, italic: w => `*${w}*`, underline: w => `<u>${w}</u>`,
    color: (w, v) => `<span style="color:${HEX.test(v) ? '#' + v.replace('#', '') : v}">${w}</span>`,
    times: '×', minus: n => `−${n}`, ellipsis: '…', unitSpace: ' ', enDash: '–', open: '“', close: '”', sim: '∼',
  },
  html: {
    bold: w => `<strong>${w}</strong>`, italic: w => `<em>${w}</em>`, underline: w => `<u>${w}</u>`,
    color: (w, v) => `<span style="color:${HEX.test(v) ? '#' + v.replace('#', '') : v}">${w}</span>`,
    times: '×', minus: n => `−${n}`, ellipsis: '…', unitSpace: '&nbsp;', enDash: '–', open: '“', close: '”', sim: '∼',
  },
};

/** Replaces [start, end) of s with spaces, keeping newlines. */
export function blank(s: string[], start: number, end: number) {
  for (let i = Math.max(0, start); i < Math.min(s.length, end); i++) if (s[i] !== '\n') s[i] = ' ';
}

/** Index of the brace closing the one at `open`, or -1. */
export function matchBrace(text: string, open: number, o = '{', c = '}') {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\') { i++; continue; }
    if (ch === o) depth++;
    else if (ch === c && --depth === 0) return i;
  }
  return -1;
}

export function lineStarts(text: string) {
  const out = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') out.push(i + 1);
  return out;
}
export function lineCol(starts: number[], pos: number) {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= pos) lo = mid; else hi = mid - 1; }
  return { line: lo + 1, col: pos - starts[lo] + 1 };
}

/** Per-run edits that turn `orig` (at `start`) into `fixed` of the same
 *  length, so an edit touches only the characters that change. */
export function diffEdits(start: number, orig: string, fixed: string): Edit[] {
  if (orig.length !== fixed.length) return [{ start, end: start + orig.length, text: fixed }];
  const out: Edit[] = [];
  for (let i = 0; i < orig.length; i++) {
    if (orig[i] === fixed[i]) continue;
    let j = i;
    while (j < orig.length && orig[j] !== fixed[j]) j++;
    out.push({ start: start + i, end: start + j, text: fixed.slice(i, j) });
    i = j;
  }
  return out;
}

export const within = (spans: Span[], pos: number) => spans.some(s => pos >= s.start && pos < s.end);
export const spanOf = (spans: Span[], pos: number) => spans.find(s => pos >= s.start && pos < s.end);

/** Sentence spans inside [start, end), split on the prose mask. */
const ABBR = /(?:\b(?:e\.g|i\.e|et al|etc|vs|cf|Fig|Figs|Eq|Eqs|Sec|Secs|Tab|Tabs|App|resp|approx|No|no|Dr|Mr|Ms|al|ca|viz)|\b[A-Z])$/;
export function sentences(mask: string, start: number, end: number): Span[] {
  const out: Span[] = [];
  let s = start;
  const re = /[.!?](?=[)"'”’\]]*[\s~]+[A-Z0-9(\\$`“"']|[)"'”’\]]*\s*$)/g;
  const seg = mask.slice(start, end);
  for (const m of seg.matchAll(re)) {
    const at = start + m.index!;
    if (m[0] === '.' && ABBR.test(mask.slice(Math.max(start, at - 8), at))) continue;
    if (m[0] === '.' && /\d$/.test(mask.slice(at - 1, at)) && /^\d/.test(mask.slice(at + 1, at + 2))) continue;
    out.push(trimSpan(mask, s, at + 1));
    s = at + 1;
  }
  if (mask.slice(s, end).trim()) out.push(trimSpan(mask, s, end));
  return out.filter(x => x.end > x.start);
}
export function trimSpan(text: string, start: number, end: number): Span {
  while (start < end && /\s/.test(text[start])) start++;
  while (end > start && /\s/.test(text[end - 1])) end--;
  return { start, end };
}

/* ---------- Title Case (Chicago, house rules) ---------- */

const SMALL = new Set(['a', 'an', 'the', 'and', 'but', 'or', 'nor', 'for', 'so', 'yet', 'as', 'of', 'in', 'on', 'at', 'to',
  'by', 'up', 'via', 'with', 'from', 'into', 'onto', 'over', 'per', 'off', 'out', 'vs', 'vs.', 'v.', 'than', 'upon']);
/** A token that must keep its spelling: code, math, macros, mixed case, digits. */
function frozen(w: string, keep: Set<string>) {
  return keep.has(w) || /[\\$_{}`/@<>=#]|\d/.test(w) || /[a-z][A-Z]/.test(w) || /^[A-Z]{2,}/.test(w) || (w.length === 1 && w !== 'a' && w !== 'A');
}
function cap(w: string) { return w.replace(/^([^A-Za-z]*)([a-z])/, (_, p, c) => p + c.toUpperCase()); }

/** Title-cases plain words of a heading; protected spans pass through. */
export function titleCase(text: string, keep: Set<string> = new Set()): string {
  const tokens = text.split(/(\s+)/);
  const words = tokens.map((t, i) => ({ t, i })).filter(x => x.t && !/^\s+$/.test(x.t));
  // A leading section number ("1.", "3.2", "A.1", "IV.") is not the first word.
  let lead = 0;
  while (lead < words.length - 1 && SECTION_NO.test(words[lead].t)) lead++;
  const firstI = words[lead]?.i, lastI = words[words.length - 1]?.i;
  let afterColon = false;
  for (const { t, i } of words) {
    const bare = t.replace(/^[("'“‘[]+|[)"'”’\].,;:!?]+$/g, '');
    const lower = bare.toLowerCase();
    let out = t;
    if (!frozen(bare, keep)) {
      const force = i === firstI || i === lastI || afterColon;
      out = t.split('-').map((part, k) => {
        const p = part.replace(/^[("'“‘[]+|[)"'”’\].,;:!?]+$/g, '').toLowerCase();
        if (frozen(part.replace(/^[("'“‘[]+|[)"'”’\].,;:!?]+$/g, ''), keep)) return part;
        if (k === 0 ? (SMALL.has(p) && !force) : (SMALL.has(p) && k < t.split('-').length - 1)) return part.replace(/[A-Za-z]+/, m => m.toLowerCase());
        return cap(part);
      }).join('-');
      if (!force && SMALL.has(lower) && !t.includes('-')) out = t.replace(bare, lower);
    }
    tokens[i] = out;
    afterColon = /:$/.test(t);
  }
  return tokens.join('');
}
const SECTION_NO = /^(?:\d+(?:\.\d+)*[.):]?|[A-Z](?:\.\d+)+[.):]?|[A-Z][.):]|[IVXLC]+[.):]|§\d[\d.]*)$/;
/** 'title', 'sentence' or 'mixed' for a short label; 'either' if it cannot tell. */
export function caseOf(text: string, keep: Set<string> = new Set()): 'title' | 'sentence' | 'mixed' | 'either' {
  const raw = text.split(/\s+/).filter(Boolean);
  let lead = 0;
  while (lead < raw.length - 1 && SECTION_NO.test(raw[lead])) lead++;
  const words = raw.slice(lead).map(w => w.replace(/^[("'“‘[]+|[)"'”’\].,;:!?]+$/g, '')).filter(Boolean);
  let up = 0, low = 0;
  words.forEach((w, i) => {
    if (i === 0 || frozen(w, keep) || SMALL.has(w.toLowerCase()) || !/^[A-Za-z]/.test(w)) return;
    if (/^[A-Z]/.test(w)) up++; else low++;
  });
  if (up + low === 0) return 'either';
  if (low === 0) return 'title';
  if (up === 0) return 'sentence';
  return 'mixed';
}

/* ---------- Word lists ---------- */

export const COLOR_WORDS = ['red', 'blue', 'green', 'orange', 'yellow', 'purple', 'violet', 'cyan', 'magenta', 'gray', 'grey',
  'pink', 'brown', 'teal', 'olive', 'maroon', 'navy', 'gold', 'lime', 'black', 'crimson', 'turquoise'];
export const BASE_LATEX_COLORS = new Set(['red', 'green', 'blue', 'cyan', 'magenta', 'yellow', 'black', 'gray', 'white', 'darkgray',
  'lightgray', 'brown', 'lime', 'olive', 'orange', 'pink', 'purple', 'teal', 'violet']);

/** Metric names with the direction that is better. */
export const METRIC_UP = /^(acc(uracy)?|top-?[15]( acc(uracy)?)?|bleu|rouge(-[l12])?|f1|f\$_1\$|f_1|em|exact match|recall|precision|auc|map|mrr|ndcg(@\d+)?|psnr|ssim|throughput|win rate|pass@\d+|iou|miou|chrf|meteor|bertscore|speedup|hit rate|goodput|is)$/i;
export const METRIC_DOWN = /^(fid|kid|ppl|perplexity|loss|latency|error( rate)?|wer|cer|lpips|mae|mse|rmse|ttft|tpot|memory|cost|eer|time|runtime|nll|bpc|bpb)$/i;

export const TYPOS: Record<string, string> = {
  comparsion: 'comparison', addtional: 'additional', additonal: 'additional', paramters: 'parameters', parmeters: 'parameters',
  performace: 'performance', perfomance: 'performance', seperate: 'separate', seperately: 'separately', recieve: 'receive',
  occured: 'occurred', occurence: 'occurrence', accomodate: 'accommodate', acheive: 'achieve', acheives: 'achieves',
  aquire: 'acquire', arguement: 'argument', begining: 'beginning', beleive: 'believe', calender: 'calendar', concensus: 'consensus',
  definately: 'definitely', dependant: 'dependent', existance: 'existence', experiements: 'experiments', experiement: 'experiment',
  enviroment: 'environment', enviroments: 'environments', explaination: 'explanation', fucntion: 'function', heirarchy: 'hierarchy',
  independant: 'independent', occurrance: 'occurrence', overal: 'overall', persue: 'pursue', preformance: 'performance',
  proceedure: 'procedure', publically: 'publicly', recomend: 'recommend', refered: 'referred', relevent: 'relevant',
  succesful: 'successful', successfull: 'successful', sucessful: 'successful', suprising: 'surprising', thier: 'their',
  threshhold: 'threshold', tranformer: 'transformer', transfomer: 'transformer', untill: 'until', wich: 'which', wether: 'whether',
  accuray: 'accuracy', accurracy: 'accuracy', algoritm: 'algorithm', algorihtm: 'algorithm', baselin: 'baseline', compuation: 'computation',
  computaion: 'computation', effcient: 'efficient', efficent: 'efficient', evalution: 'evaluation', evaulation: 'evaluation',
  infomation: 'information', intial: 'initial', lenght: 'length', larget: 'largest', modle: 'model', resutls: 'results', reuslts: 'results',
  sematic: 'semantic', simliar: 'similar', strucutre: 'structure', teh: 'the', trainig: 'training', traning: 'training', wieght: 'weight',
};

export const VARIETY: [string, string][] = [
  ['modelling', 'modeling'], ['modelled', 'modeled'], ['labelled', 'labeled'], ['labelling', 'labeling'], ['travelling', 'traveling'],
  ['optimise', 'optimize'], ['optimised', 'optimized'], ['optimises', 'optimizes'], ['optimising', 'optimizing'], ['optimisation', 'optimization'],
  ['optimiser', 'optimizer'], ['generalise', 'generalize'], ['generalises', 'generalizes'], ['generalisation', 'generalization'],
  ['normalise', 'normalize'], ['normalised', 'normalized'], ['normalisation', 'normalization'], ['regularisation', 'regularization'],
  ['parameterise', 'parameterize'], ['parameterised', 'parameterized'], ['parametrisation', 'parametrization'], ['tokenise', 'tokenize'],
  ['tokeniser', 'tokenizer'], ['tokenisation', 'tokenization'], ['tokenised', 'tokenized'], ['quantisation', 'quantization'],
  ['quantised', 'quantized'], ['minimise', 'minimize'], ['minimises', 'minimizes'], ['maximise', 'maximize'], ['maximises', 'maximizes'],
  // No pair whose British form is also a valid American word: "analyses" is
  // the plural of "analysis" in both varieties, so it is never rewritten.
  ['utilise', 'utilize'], ['utilises', 'utilizes'], ['utilisation', 'utilization'], ['analyse', 'analyze'], ['analysed', 'analyzed'],
  ['behaviour', 'behavior'], ['behaviours', 'behaviors'], ['colour', 'color'], ['colours', 'colors'],
  ['favour', 'favor'], ['neighbour', 'neighbor'], ['neighbours', 'neighbors'], ['neighbourhood', 'neighborhood'], ['centre', 'center'],
  ['recognise', 'recognize'], ['summarise', 'summarize'], ['summarised', 'summarized'], ['characterise', 'characterize'],
  ['visualise', 'visualize'], ['visualisation', 'visualization'], ['initialise', 'initialize'], ['initialised', 'initialized'],
  ['initialisation', 'initialization'], ['memorisation', 'memorization'], ['emphasise', 'emphasize'], ['prioritise', 'prioritize'],
];

/** Words that make a sentence colloquial in an academic paper. */
export const INFORMAL = /\b(pretty (?:good|bad|much|well|large|small|clear|close|nice|big)|basically|kind of|sort of|a lot(?: of)?|lots of|tons of|stuff|nice|huge|awesome|cool|super (?:\w+)|gonna|wanna|okay|totally|crazy|weird|honestly|so that's|a bunch of|big deal|no-brainer|for sure)\b/gi;

/** Stock statistics phrases that belong once, in the setup or a caption. */
export const STATS: [string, RegExp][] = [
  ['95% CI', /\b95\s*(?:\\?%|percent)\s*(?:CIs?|confidence intervals?)\b/gi],
  ['confidence interval', /\bconfidence intervals?\b/gi],
  ['statistically significant', /\bstatistically (?:significant(?:ly)?|insignificant)\b/gi],
  ['error bars denote', /\berror bars? (?:denote|show|represent|indicate|are)\b/gi],
  ['standard deviation', /\bstandard (?:deviations?|errors?)\b/gi],
  ['p-value threshold', /\bp\s*(?:<|\\le|≤|\$<\$)\s*0?\.0[15]\b/gi],
  ['averaged over seeds', /\b(?:averaged|mean) over \d+ (?:random )?(?:seeds|runs)\b/gi],
];

export const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

/** Plain text of a table cell: no commands, braces, dollars or uncertainty. */
export function cellPlain(text: string) {
  return text.replace(/\\(?:pm|mp)\b[\s\S]*$|±[\s\S]*$/, '')
    .replace(/\\(?:textcolor|color|cellcolor|rowcolor)\s*(?:\[[^\]]*\])?\{[^}]*\}/g, '')
    .replace(/\\(?:multicolumn|multirow)\{[^}]*\}\{[^}]*\}/g, '')
    .replace(/\\[A-Za-z]+\*?/g, ' ').replace(/[{}$~*_]/g, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/\\%|%/g, '').replace(/\s+/g, ' ').trim();
}
const NUM = /^\(?[-+−]?(\d[\d,]*)(?:\.(\d+))?\)?(?:\s?[KMBkx×]|\s?\\?%)?$/;
/** The number a cell holds, with its decimal places, or undefined. */
export function cellNumber(text: string): { value: number; decimals: number } | undefined {
  const plain = cellPlain(text);
  const m = NUM.exec(plain);
  if (!m) return undefined;
  const neg = /^\(?[-−]/.test(plain);
  const value = parseFloat((neg ? '-' : '') + m[1].replace(/,/g, '') + (m[2] ? '.' + m[2] : ''));
  return Number.isFinite(value) ? { value, decimals: m[2]?.length ?? 0 } : undefined;
}
export const MISSING = /^(?:-|--|---|–|—|n\/a|N\/A|NA|n\.a\.|\/|×|\\nodata|\\na|\?)$/;
export function missingKind(text: string) {
  const t = text.replace(/^\$|\$$/g, '').replace(/^\{|\}$/g, '').trim();
  if (t === '') return 'empty';
  if (/^\\textemdash$|^\\textendash$/.test(t)) return t;
  return MISSING.test(t) ? t : undefined;
}
