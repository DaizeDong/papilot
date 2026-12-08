/* Fork-owned code detectors of the five-level writing check.
 *
 * Each export of FORK_IMPLS is the `impl` of one detector in style/levels.json
 * and runs once per level run (engine.ts calls it with the level's context).
 * They live here, not in engine.ts, so the upstream file stays easy to merge.
 *
 * What an impl receives (`c`):
 * - c.doc: the paper. c.doc.paras are paragraphs in reading order, each with
 *   role ('abstract' | 'summary' | 'intro' | 'method' | 'setup' | 'results' |
 *   'discussion' | 'limitations' | 'related' | 'conclusion' | 'other'),
 *   section and subsection titles, body (LaTeX without the run-in head),
 *   runin (plain text of a bold or \paragraph lead such as "\textbf{Setup.}",
 *   '' when there is none), src (the paragraph's full LaTeX, run-in head
 *   included), sentences ({ latex, plain }[]), plain, words, list (has \item),
 *   sec (index of the top-level section), recap (TL;DR, Key Takeaways or an
 *   FAQ answer). c.doc.sections hold title, role and text (the section's
 *   LaTeX, floats included); c.doc.floats hold env ('table', 'figure' ...),
 *   caption, label and pos; c.doc.title is the title; c.doc.passage is true
 *   when a rewrite passage is checked instead of a whole paper (document-scope
 *   detectors do not run then).
 * - c.profile: 'benchmark-report' | 'award-paper' | 'blog'.
 * - c.emit(p, quote, detail?, opts?): report a finding on paragraph p (null for
 *   a whole-paper finding). `quote` must contain the offending sentence, term
 *   or table caption; `detail` fills {detail} in the detector's problem text;
 *   opts may set severity ('high' | 'medium' | 'low'), match (the offending
 *   span) and confidence (0-1).
 * - c.tools: helpers shared with engine.ts: toPlain(latex, macros) gives the
 *   plain text of LaTeX, content(plain) the set of content-word stems,
 *   jaccard(a, b) their overlap, numberTokens(latex, doc) the reported numbers
 *   in a LaTeX span (citations, labels and versions left out), cited(latex)
 *   whether a span carries a citation.
 *
 * An impl must never throw on unusual input, must make no network call and
 * must stay deterministic.
 */
import type { Doc, Para } from '../doc.ts';
import type { Finding, ProfileId, Severity } from '../types.ts';

export interface ForkTools {
  toPlain: (latex: string, macros?: Record<string, string>) => string;
  content: (plain: string) => Set<string>;
  jaccard: (a: Set<string>, b: Set<string>) => number;
  numberTokens: (latex: string, doc: Doc) => string[];
  cited: (latex: string) => boolean;
}
export interface ForkCtx {
  doc: Doc; profile: ProfileId; out: Finding[]; tools: ForkTools;
  emit: (p: Para | null, quote: string, detail?: string, opts?: { severity?: Severity; match?: string; confidence?: number }) => void;
}
export type ForkImpl = (c: ForkCtx) => void;

/* Thresholds, named so each detector's sensitivity is easy to tune. */
const RHYTHM_MIN_SENTENCES = 4;
const RHYTHM_MIN_WORDS = 3;
const RHYTHM_MAX_CV = 0.18;
const BOLD_MIN_PARAS = 3;
const BOLD_MIN_SHARE = 0.75;
const CLAUSE_MIN_WORDS = 3;
const LIST_ITEM_MAX_WORDS = 6;
const COLON_LEFT_MIN_WORDS = 2;
const COLON_RIGHT_MIN_WORDS = 3;
const CONTRAST_PARA_MIN = 2;
const CONTRAST_SECTION_MIN = 3;
const NARRATOR_MAX_WORDS = 14;
const PROSE_CELL_MIN_WORDS = 3;
const PROSE_MIN_SHARE = 0.5;
const PROSE_MIN_CELLS = 4;
const NUMBERS_PER_SENTENCE = 5;
const NUMBERS_PER_PARAGRAPH = 8;
const NUMBERS_IN_CONCLUSION = 4;
const QUANT_TOLERANCE = 5;

/* Views over the shapes documented above. */
interface SentView { latex?: string; plain?: string }
interface ParaView {
  role?: string; runin?: string; src?: string; sentences?: SentView[];
  list?: boolean; sec?: number; recap?: boolean;
}
interface SectionView { title?: string; role?: string; text?: string }
interface DocView { paras?: Para[]; sections?: SectionView[]; passage?: boolean }
interface Sent { latex: string; plain: string }
type Report = (p: Para, quote: string, detail: string, match: string) => void;

function pv(p: Para): ParaView {
  return (p as unknown as ParaView | null) ?? {};
}
function dv(c: ForkCtx): DocView {
  return (c.doc as unknown as DocView | null) ?? {};
}
function parasOf(c: ForkCtx): Para[] {
  const ps = dv(c).paras;
  return Array.isArray(ps) ? ps : [];
}
function sectionsOf(c: ForkCtx): SectionView[] {
  const ss = dv(c).sections;
  return Array.isArray(ss) ? ss : [];
}
function sectionOf(c: ForkCtx, p: Para): SectionView {
  const i = pv(p).sec;
  return (typeof i === 'number' ? sectionsOf(c)[i] : undefined) ?? {};
}
function roleOf(c: ForkCtx, p: Para): string {
  return pv(p).role ?? sectionOf(c, p).role ?? '';
}
function plainOf(c: ForkCtx, latex: string): string {
  try {
    return c.tools.toPlain(latex);
  } catch {
    return latex;
  }
}
function sentsOf(c: ForkCtx, p: Para): Sent[] {
  const raw = pv(p).sentences;
  const out: Sent[] = [];
  if (!Array.isArray(raw)) return out;
  for (const s of raw) {
    const latex = s && typeof s.latex === 'string' ? s.latex : '';
    const given = s && typeof s.plain === 'string' ? s.plain : '';
    const plain = (given || plainOf(c, latex)).replace(/\s+/g, ' ').trim();
    if (plain) out.push({ latex, plain });
  }
  return out;
}
function wordCount(s: string): number {
  return s.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length;
}
function numberCount(c: ForkCtx, latex: string): number {
  try {
    return c.tools.numberTokens(latex, c.doc).length;
  } catch {
    return 0;
  }
}

/* Section kinds. */
const SETUP_TITLE = /\b(?:setup|set-up|experimental settings?|implementation details?|hyper-?parameters?|training details?|experimental details?)\b/i;
const BACK_TITLE = /\b(?:appendix|appendices|supplementary|supplemental|faq|frequently asked)\b/i;

function isSetup(c: ForkCtx, p: Para): boolean {
  const sec = sectionOf(c, p);
  return roleOf(c, p) === 'setup' || sec.role === 'setup' || SETUP_TITLE.test(sec.title ?? '');
}
function isBackMatter(c: ForkCtx, p: Para): boolean {
  return pv(p).recap === true || BACK_TITLE.test(sectionOf(c, p).title ?? '');
}

/* LaTeX cleanup shared by the punctuation detectors: citations, math, code and lists go. */
const MATH_ENV = /\\begin\{(equation|align|gather|multline|eqnarray|displaymath)(\*?)\}[\s\S]*?\\end\{\1\2\}/g;
const LIST_ENV = /\\begin\{(itemize|enumerate|description)\}[\s\S]*?\\end\{\1\}/g;
const CITE_CMD = /\\[A-Za-z]*cite[A-Za-z]*\*?(?:\[[^\]]*\])*\{[^}]*\}/g;
const AUTHOR_YEAR = /\([^()]*\b(?:19|20)\d\d[a-z]?\b[^()]*\)/g;
const NUMERIC_CITE = /\[[\d,;\s-]+\]/g;
const BRACKET_CITE = /\{\[\}[\s\S]*?\{\]\}/g;

function stripLatex(s: string): string {
  return s
    .replace(/(^|[^\\])%[^\n]*/g, '$1')
    .replace(MATH_ENV, ' X ')
    .replace(LIST_ENV, ' ')
    .replace(/^.*\\item\b.*$/gm, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' X ')
    .replace(/\\\[[\s\S]*?\\\]/g, ' X ')
    .replace(/\\\([\s\S]*?\\\)/g, ' X ')
    .replace(/\$[^$]*\$/g, ' X ')
    .replace(CITE_CMD, '')
    .replace(BRACKET_CITE, '')
    .replace(AUTHOR_YEAR, '')
    .replace(NUMERIC_CITE, '')
    .replace(/\\texttt\{[^}]*\}/g, ' code ')
    .replace(/\\verb\*?([^A-Za-z\s])[\s\S]*?\1/g, ' code ')
    .replace(/\\(?:ref|eqref|autoref|cref|Cref|label|url)\{[^}]*\}/g, ' 1 ');
}
function cleanText(c: ForkCtx, latex: string): string {
  return plainOf(c, stripLatex(latex)).replace(AUTHOR_YEAR, '').replace(NUMERIC_CITE, '').replace(/\s+/g, ' ').trim();
}

/* A rough finite-verb test, enough to tell a clause from a noun list. */
const AUX_RE = /\b(?:is|are|was|were|be|been|being|am|has|have|had|does|do|did|can|could|will|would|shall|should|may|might|must)\b/i;
const NEG_AUX_RE = /\b[a-z]+n't\b/i;
const PRONOUN_VERB_RE = /\b(?:we|they|it|he|she|you|i)\s+(?!and\b|or\b|the\b|a\b)[a-z]{2,}/i;
const ED_RE = /\b[a-z]{3,}ed\b/i;
const COMMON_VERB_RE = /\b(?:falls|rises|follows|grows|drops|doubles|halves|fills|overflows|starts|stops|opens|closes|improves|helps|fails|works|holds|matters|shows|makes|needs|takes|gives|comes|goes|leads|means|explains|depends|remains|stays|changes|beats|matches|outperforms|reduces|increases|decreases|converges|diverges|saturates|wins|loses|breaks|runs|uses|requires|yields|produces|causes|lags|peaks|collapses|keeps|lets|gets|says|tells|seems|appears|becomes|provides|allows|lowers|raises|hurts|costs|scales|drifts|vanishes|explodes|survives|disappears|returns|moves|happens|occurs)\b/i;

function hasVerb(s: string): boolean {
  return AUX_RE.test(s) || NEG_AUX_RE.test(s) || PRONOUN_VERB_RE.test(s) || ED_RE.test(s) || COMMON_VERB_RE.test(s);
}

/* NR-18: near-equal sentence lengths inside one paragraph. */
function coefVar(xs: number[]): number {
  const n = xs.length;
  if (n === 0) return 1;
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  if (mean <= 0) return 1;
  const variance = xs.reduce((a, b) => a + (b - mean) * (b - mean), 0) / n;
  return Math.sqrt(variance) / mean;
}
function uniformRhythm(c: ForkCtx): void {
  for (const p of parasOf(c)) {
    if (pv(p).list || isSetup(c, p) || isBackMatter(c, p)) continue;
    const all = sentsOf(c, p);
    const ss = all.filter((s) => wordCount(s.plain) >= RHYTHM_MIN_WORDS);
    const opening = all[0];
    if (!opening || ss.length < RHYTHM_MIN_SENTENCES) continue;
    const cv = coefVar(ss.map((s) => wordCount(s.plain)));
    if (cv < RHYTHM_MAX_CV) c.emit(p, opening.plain, `sentence-length CV ${cv.toFixed(2)} over ${ss.length} sentences`);
  }
}

/* NR-18: most paragraphs of a section open with a bold lead-in. */
function isBold(p: Para): boolean {
  const v = pv(p);
  return (v.runin ?? '').trim() !== '' || (v.src ?? '').replace(/^\s+/, '').indexOf('\\textbf{') === 0;
}
function boldLeadIns(c: ForkCtx): void {
  if (dv(c).passage === true) return;
  const groups: { sec: number; ps: Para[] }[] = [];
  for (const p of parasOf(c)) {
    const v = pv(p);
    const role = roleOf(c, p);
    if (v.list || isSetup(c, p) || isBackMatter(c, p) || role === 'abstract' || role === 'summary') continue;
    const sec = typeof v.sec === 'number' ? v.sec : -1;
    let g: { sec: number; ps: Para[] } | undefined;
    for (const x of groups) if (x.sec === sec) g = x;
    if (!g) {
      g = { sec, ps: [] };
      groups.push(g);
    }
    g.ps.push(p);
  }
  for (const g of groups) {
    const bold = g.ps.filter((p) => isBold(p));
    const first = bold[0];
    if (!first || bold.length < BOLD_MIN_PARAS || bold.length / g.ps.length < BOLD_MIN_SHARE) continue;
    const head = (pv(first).runin ?? '').trim();
    const opening = sentsOf(c, first)[0]?.plain ?? '';
    const quote = head || opening;
    if (quote) c.emit(first, quote, `${bold.length} of ${g.ps.length} paragraphs open with a bold lead-in`);
  }
}

/* NR-19: clause; clause joins in prose. */
function semicolonClause(text: string): boolean {
  const parts = text.split(';');
  for (let i = 0; i + 1 < parts.length; i++) {
    const left = parts[i] ?? '';
    const right = parts[i + 1] ?? '';
    if (left.indexOf(',') >= 0 && right.indexOf(',') >= 0 && wordCount(right) <= LIST_ITEM_MAX_WORDS) continue;
    if (wordCount(left) < CLAUSE_MIN_WORDS || wordCount(right) < CLAUSE_MIN_WORDS) continue;
    if (hasVerb(left) && hasVerb(right)) return true;
  }
  return false;
}
function semicolonJoins(c: ForkCtx): void {
  for (const p of parasOf(c)) {
    if (pv(p).list) continue;
    for (const s of sentsOf(c, p)) {
      if ((s.latex || s.plain).indexOf(';') < 0) continue;
      if (semicolonClause(cleanText(c, s.latex || s.plain))) {
        c.emit(p, s.plain, 'two clauses joined by a semicolon');
        break;
      }
    }
  }
}

/* NR-20: Claim: explanation colons. */
const LIST_INTRO_END = /\b(?:as follows|the following|follows|following|include|includes|including|namely|such as|are|is|were|was|e\.g\.|i\.e\.|below|these|those)\s*$/i;
const COUNTED_LEFT = /\b(?:two|three|four|five|six|seven|eight|nine|ten|several|many|multiple|various|some|\d+)\s+[^,;:]{0,40}$/i;
const STAGING_LEFT = /\b(?:here is|here's|here are|the (?:answer|catch|reason|point|problem|explanation|result|lesson|idea|trick|takeaway|upshot|twist) is)\b/i;
const QUOTE_START = /^\s*[`'\u201c\u2018\x22]/;

function colonClaim(text: string): boolean {
  for (let i = text.indexOf(':'); i >= 0; i = text.indexOf(':', i + 1)) {
    const left = text.slice(0, i);
    const right = text.slice(i + 1);
    if (/\d\s*$/.test(left) && /^\s*\d/.test(right)) continue;
    if (/^\/\//.test(right)) continue;
    if (wordCount(left) < COLON_LEFT_MIN_WORDS || wordCount(right) < COLON_RIGHT_MIN_WORDS) continue;
    if (LIST_INTRO_END.test(left) || COUNTED_LEFT.test(left) || QUOTE_START.test(right)) continue;
    if ((right.match(/,/g) ?? []).length >= 2) continue;
    if (!(hasVerb(left) || STAGING_LEFT.test(left))) continue;
    if (hasVerb(right)) return true;
  }
  return false;
}
function colonClaims(c: ForkCtx): void {
  for (const p of parasOf(c)) {
    if (pv(p).list) continue;
    for (const s of sentsOf(c, p)) {
      if ((s.latex || s.plain).indexOf(':') < 0) continue;
      if (colonClaim(cleanText(c, s.latex || s.plain))) {
        c.emit(p, s.plain, 'a claim followed by a colon and its explanation');
        break;
      }
    }
  }
}

/* NR-21: contrast frames used as a habit. */
const CONTRAST_RES: RegExp[] = [
  /,\s+not\s+(?!only\b|just\b|merely\b|necessarily\b|surprisingly\b|least\b|to mention\b)[a-z]/gi,
  /\bnot\s+(?!only\b)[^.;,]{1,50}?\s+but\s+(?!also\b)/gi,
  /\brather than\b/gi,
  /\binstead of\b/gi,
];
function countFrames(s: string): number {
  let n = 0;
  for (const re of CONTRAST_RES) {
    const m = s.match(re);
    n += m ? m.length : 0;
  }
  return n;
}
function contrastTic(c: ForkCtx): void {
  const sectionCount: Record<string, number> = {};
  const sectionFlagged: Record<string, boolean> = {};
  for (const p of parasOf(c)) {
    if (pv(p).list) continue;
    const key = String(pv(p).sec ?? -1);
    let inPara = 0;
    let paraFlagged = false;
    for (const s of sentsOf(c, p)) {
      const k = countFrames(cleanText(c, s.latex || s.plain));
      if (k === 0) continue;
      const total = (sectionCount[key] ?? 0) + k;
      sectionCount[key] = total;
      inPara += k;
      if (!paraFlagged && inPara >= CONTRAST_PARA_MIN) {
        c.emit(p, s.plain, `${inPara} contrast frames in one paragraph`);
        paraFlagged = true;
        sectionFlagged[key] = true;
      } else if (!sectionFlagged[key] && total >= CONTRAST_SECTION_MIN) {
        c.emit(p, s.plain, `${total} contrast frames in one section`);
        sectionFlagged[key] = true;
      }
    }
  }
}

/* NR-22: narrator and signposting sentences. */
const ROADMAP_RE = /\b(?:rest of (?:the|this) (?:paper|article|post|work)|remainder of (?:the|this)|organi[sz]ed as follows|structured as follows)\b/i;
const NARR_TEXT_SUBJ = /^(?:this|the next|the following|the previous|the last|the final|the rest of this|the remainder of this)\s+(?:section|subsection|part|post|paragraph|chapter|discussion|analysis)\b|^(?:below|next)\b/i;
const NARR_COUNTED_SUBJ = /^(?:one|two|three|four|a few|several|a|an|another)\s+(?:[a-z]+\s+)?(?:observations?|results?|questions?|cases?|pairs?|points?|things?|patterns?|findings?|lessons?|issues?|details?|facts?|trends?|takeaways?|surprises?|puzzles?|exceptions?)\b/i;
const NARR_VERB = /\b(?:explains?|describes?|discuss(?:es)?|separates?|stands? out|remains? (?:unexplained|open|puzzling|unclear|unresolved)|stays? (?:puzzling|unexplained|open|unclear|unresolved)|deserves?|tells? us|turns? to|walks? through|covers?|presents?|introduces?|outlines?|answers?|is worth|are worth)\b/i;
const WHERE_TO_LOOK = /\bwhere to look\b/i;

function narratorSentences(c: ForkCtx): void {
  for (const p of parasOf(c)) {
    if (pv(p).list) continue;
    const ss = sentsOf(c, p);
    if (ROADMAP_RE.test(ss.map((s) => s.plain).join(' '))) continue;
    for (const s of ss) {
      const t = s.plain.replace(/^[\s,;:]+/, '');
      if (!t || /\d/.test(t) || wordCount(t) >= NARRATOR_MAX_WORDS) continue;
      const subject = NARR_TEXT_SUBJ.test(t) || NARR_COUNTED_SUBJ.test(t);
      if ((subject && NARR_VERB.test(t)) || WHERE_TO_LOOK.test(t)) c.emit(p, s.plain, 'the sentence narrates the text instead of stating the work');
    }
  }
}

/* FW-18: text-only tables whose cells are prose phrases. */
const RULE_RE = /\\(?:toprule|midrule|bottomrule|hline|cmidrule(?:\([^)]*\))?\{[^}]*\}|cline\{[^}]*\}|addlinespace(?:\[[^\]]*\])?)/g;
const TABLE_RE = /\\begin\{table\*?\}([\s\S]*?)\\end\{table\*?\}/g;

function groupEnd(s: string, open: number): number {
  const o = s.charAt(open);
  const cl = o === '{' ? '}' : ']';
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    const ch = s.charAt(i);
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === o) depth++;
    else if (ch === cl) {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}
function skipSpace(s: string, i: number): number {
  let j = i;
  while (j < s.length && /\s/.test(s.charAt(j))) j++;
  return j;
}
function captionOf(s: string): string {
  const k = s.indexOf('\\caption');
  if (k < 0) return '';
  let i = skipSpace(s, k + 8);
  if (s.charAt(i) === '*') i = skipSpace(s, i + 1);
  if (s.charAt(i) === '[') {
    const e = groupEnd(s, i);
    if (e < 0) return '';
    i = skipSpace(s, e);
  }
  if (s.charAt(i) !== '{') return '';
  const e = groupEnd(s, i);
  return e < 0 ? '' : s.slice(i + 1, e - 1);
}
function tabularBody(s: string): string {
  const m = /\\begin\{(tabular[x*]?|tabulary)\}/.exec(s);
  if (!m) return '';
  const env = m[1] ?? 'tabular';
  let i = skipSpace(s, m.index + m[0].length);
  if (s.charAt(i) === '[') {
    const e = groupEnd(s, i);
    if (e < 0) return '';
    i = skipSpace(s, e);
  }
  const groups = env === 'tabularx' || env === 'tabulary' ? 2 : 1;
  for (let g = 0; g < groups; g++) {
    if (s.charAt(i) !== '{') return '';
    const e = groupEnd(s, i);
    if (e < 0) return '';
    i = skipSpace(s, e);
  }
  const end = s.indexOf('\\end{' + env + '}', i);
  return end < 0 ? s.slice(i) : s.slice(i, end);
}
function proseTables(c: ForkCtx): void {
  if (dv(c).passage === true) return;
  for (const sec of sectionsOf(c)) {
    if (BACK_TITLE.test(sec.title ?? '')) continue;
    const text = typeof sec.text === 'string' ? sec.text : '';
    TABLE_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = TABLE_RE.exec(text)) !== null) {
      const inner = m[1] ?? '';
      const body = tabularBody(inner);
      if (!body) continue;
      const rows = body
        .replace(/\\&/g, ' and ')
        .split(/\\\\(?:\[[^\]]*\])?/)
        .map((r) => r.replace(RULE_RE, ' ').trim())
        .filter((r) => r.replace(/[&\s]/g, '') !== '');
      if (rows.length < 2) continue;
      let cells = 0;
      let prose = 0;
      for (const row of rows.slice(1)) {
        for (const cell of row.split('&')) {
          const t = plainOf(c, cell).replace(/\s+/g, ' ').trim();
          if (!t) continue;
          cells++;
          if (wordCount(t) >= PROSE_CELL_MIN_WORDS && !/\d/.test(t)) prose++;
        }
      }
      if (cells < PROSE_MIN_CELLS || prose / cells < PROSE_MIN_SHARE) continue;
      const caption = plainOf(c, captionOf(inner)).replace(/\s+/g, ' ').trim();
      const quote = caption || plainOf(c, rows[1] ?? '').replace(/\s+/g, ' ').trim();
      if (quote) c.emit(null, quote, `${prose} of ${cells} body cells are prose phrases`, caption ? { match: caption } : {});
    }
  }
}

/* NR-24: numbers listed without the conclusion they support. */
const FINDING_RE = /\b(?:rises?|rose|falls?|fell|drops?|dropped|beats?|outperforms?|match|matches|(?:is|are) (?:larger|smaller|higher|lower|better|worse|faster|slower)|explains?|which means|means|improves?|improved|increases?|increased|decreases?|decreased|reduces?|reduced|doubles?|halves?|exceeds?|surpass\w*|lags?|trails?|grows?|shrinks?|suggests?|indicates?|shows? that|confirms?|than|helps?|hurts?|gains?|loses?)\b/i;

function numbersWithoutClaim(c: ForkCtx): void {
  for (const p of parasOf(c)) {
    if (pv(p).list || isSetup(c, p) || isBackMatter(c, p)) continue;
    const ss = sentsOf(c, p);
    let total = 0;
    let worst: Sent | undefined;
    let worstN = 0;
    for (const s of ss) {
      const n = numberCount(c, s.latex || s.plain);
      total += n;
      if (n > worstN) {
        worstN = n;
        worst = s;
      }
    }
    if (!worst) continue;
    if (roleOf(c, p) === 'conclusion') {
      if (total >= NUMBERS_IN_CONCLUSION) c.emit(p, worst.plain, `${total} numbers in a conclusion paragraph`);
      continue;
    }
    const stated = ss.some((s) => FINDING_RE.test(s.plain));
    if (!stated && (worstN >= NUMBERS_PER_SENTENCE || total >= NUMBERS_PER_PARAGRAPH)) {
      c.emit(p, worst.plain, `${total} numbers and no sentence stating what they show`);
    }
  }
}

/* Terms the body defines, shared by NR-23 and ST-12. */
interface TermDef { term: string; para: number; symbol: boolean }
const DEFINE_AS = /\bwe define (?:the |an? )?([a-z][\w-]*(?: [a-z][\w-]*){1,3}) (?:as|to be)\b/gi;
const CALL_THE = /\bwe (?:call|term|name|dub)\b[^.]{0,80}?\bthe ([a-z][\w-]*(?: [a-z][\w-]*){1,3})(?=\s*(?:[.,;)]|$))/gi;
const DEF_CUE = /\b(?:we call|we define|we denote|we term|we refer to|we dub|we name|called|termed|dubbed|known as|referred to as)\b/i;
const EMPH = /\\(?:emph|textit)\{([^{}]{3,60})\}/g;
const DENOTE_SYM = /\bwe denote\b[^.]{0,60}?\bby\s*\$([^$]{1,30})\$/gi;
// A relative clause right after the term ("a high-risk group in which ...") explains it in place.
const INLINE_DEF_AFTER = /^\s*(?:\(|,\s*(?:the|a|an|i\.e\.|that is|which|that)\b|,?\s*(?:which|that|who)\s+(?:is|are|was|were|measures?|counts?|captures?|denotes?|means?|quantifies?|describes?|tracks?|refers?)|(?:in which|for which|where|whose)\b)/i;
const INTRODUCES_RE = /\bwe (?:introduce|propose|present)\b/i;

function collectDefs(c: ForkCtx): TermDef[] {
  const out: TermDef[] = [];
  const seen = new Set<string>();
  const add = (raw: string, para: number, symbol: boolean): void => {
    const term = symbol ? raw.trim() : raw.toLowerCase().replace(/\s+/g, ' ').trim();
    if (!term || seen.has(term)) return;
    if (!symbol && (term.indexOf(' ') < 0 || term.length < 5)) return;
    seen.add(term);
    out.push({ term, para, symbol });
  };
  parasOf(c).forEach((p, i) => {
    for (const s of sentsOf(c, p)) {
      let m: RegExpExecArray | null;
      DEFINE_AS.lastIndex = 0;
      while ((m = DEFINE_AS.exec(s.plain)) !== null) add(m[1] ?? '', i, false);
      CALL_THE.lastIndex = 0;
      while ((m = CALL_THE.exec(s.plain)) !== null) add(m[1] ?? '', i, false);
      if (DEF_CUE.test(s.plain)) {
        EMPH.lastIndex = 0;
        while ((m = EMPH.exec(s.latex)) !== null) add(plainOf(c, m[1] ?? ''), i, false);
      }
      DENOTE_SYM.lastIndex = 0;
      while ((m = DENOTE_SYM.exec(s.latex)) !== null) add(m[1] ?? '', i, true);
    }
  });
  return out;
}
function termIndex(text: string, term: string): number {
  const low = text.toLowerCase();
  const t = term.toLowerCase();
  if (!t) return -1;
  for (let i = low.indexOf(t); i >= 0; i = low.indexOf(t, i + 1)) {
    const before = i > 0 ? low.charAt(i - 1) : ' ';
    const after = low.charAt(i + t.length);
    if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) return i;
  }
  return -1;
}
function definedAtUse(text: string, idx: number, term: string): boolean {
  return INLINE_DEF_AFTER.test(text.slice(idx + term.length)) || DEF_CUE.test(text) || INTRODUCES_RE.test(text);
}

/* NR-23: counts, pointers and terms used before the reader has met them. */
const POINTER_RE = /\bthe [a-z-]+(?: [a-z-]+)? (?:at the end of this section|(?:that )?we (?:introduce|define|describe) (?:below|later)|introduced (?:below|later)|defined (?:below|later))\b|\bas the [a-z-]+(?: [a-z-]+)? below shows\b/i;
const NUM_WORDS: { [w: string]: number | undefined } = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20,
};
const COUNT_GROUP_RE = /\b(?:across|on|over|for|in|of|from|among) the (?:main |other |remaining )?(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty)\b/gi;
const NUM_TOKEN_RE = /\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|\d+(?:\.\d+)?)\b/gi;
const REF_NUMBER_RE = /\b(?:sections?|sec\.|figures?|fig\.|tables?|tab\.|eqs?\.|equations?|appendix|algorithms?|lines?|steps?)\s*~?\d+(?:\.\d+)*/gi;
const INTRO_VERB_RE = /\b(?:we|they)\s+(?:evaluate|use|call|consider|select|collect|test|study|pick|choose|define|benchmark|train|compare|run|gather|curate|introduce)\b/i;

function numbersIn(s: string): number[] {
  const out: number[] = [];
  const text = s.replace(REF_NUMBER_RE, ' ');
  NUM_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = NUM_TOKEN_RE.exec(text)) !== null) {
    const w = (m[1] ?? '').toLowerCase();
    const v = NUM_WORDS[w] ?? Number(w);
    if (!isNaN(v)) out.push(v);
  }
  return out;
}
function forwardCounts(c: ForkCtx, ps: Para[], report: Report): void {
  const all: { p: Para; text: string }[] = [];
  for (const p of ps) for (const s of sentsOf(c, p)) all.push({ p, text: s.plain });
  const lastIntro: { [v: number]: number | undefined } = {};
  all.forEach((s, i) => {
    if (INTRO_VERB_RE.test(s.text)) for (const v of numbersIn(s.text)) lastIntro[v] = i;
  });
  const seen = new Set<number>();
  const flagged = new Set<number>();
  all.forEach((s, i) => {
    if (!INTRO_VERB_RE.test(s.text)) {
      COUNT_GROUP_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = COUNT_GROUP_RE.exec(s.text)) !== null) {
        const v = NUM_WORDS[(m[1] ?? '').toLowerCase()];
        if (v === undefined || seen.has(v) || flagged.has(v)) continue;
        const li = lastIntro[v];
        if (li === undefined || li <= i) continue;
        flagged.add(v);
        const span = m[0].replace(/^\S+\s+/, '');
        report(s.p, s.text, `'${span}' is used before the text introduces it`, span);
      }
    }
    for (const v of numbersIn(s.text)) seen.add(v);
  });
}
function forwardReferences(c: ForkCtx): void {
  if (dv(c).passage === true) return;
  const ps = parasOf(c);
  const done = new Set<string>();
  const report: Report = (p, quote, detail, match) => {
    if (done.has(quote)) return;
    done.add(quote);
    c.emit(p, quote, detail, { match });
  };
  for (const p of ps) {
    for (const s of sentsOf(c, p)) {
      const m = POINTER_RE.exec(s.plain);
      if (m) report(p, s.plain, `'${m[0]}' points to material the reader has not met`, m[0]);
    }
  }
  forwardCounts(c, ps, report);
  for (const d of collectDefs(c)) {
    if (d.symbol) continue;
    let hit = false;
    for (let j = 0; j < d.para && !hit; j++) {
      const p = ps[j];
      if (!p) continue;
      for (const s of sentsOf(c, p)) {
        const idx = termIndex(s.plain, d.term);
        if (idx < 0) continue;
        hit = true;
        if (!definedAtUse(s.plain, idx, d.term)) report(p, s.plain, `'${d.term}' is used before it is defined`, d.term);
        break;
      }
    }
  }
}

/* ST-12: jargon in the abstract or summary box before it is defined. */
function summaryJargon(c: ForkCtx): void {
  if (dv(c).passage === true) return;
  const ps = parasOf(c);
  const absIdx: number[] = [];
  ps.forEach((p, i) => {
    const r = roleOf(c, p);
    if (r === 'abstract' || r === 'summary') absIdx.push(i);
  });
  if (absIdx.length === 0) return;
  for (const d of collectDefs(c)) {
    if (absIdx.indexOf(d.para) >= 0) continue;
    let done = false;
    for (const i of absIdx) {
      const p = ps[i];
      if (!p || done) continue;
      for (const s of sentsOf(c, p)) {
        if (d.symbol) {
          if (s.latex.indexOf('$' + d.term + '$') < 0 || DEF_CUE.test(s.plain)) continue;
        } else {
          const idx = termIndex(s.plain, d.term);
          if (idx < 0 || definedAtUse(s.plain, idx, d.term)) continue;
        }
        c.emit(p, s.plain, `'${d.term}' is used before it is defined`, { match: d.term });
        done = true;
        break;
      }
    }
  }
}

/* ST-13: the central claim worded differently across abstract, introduction and conclusion. */
interface Claim { p: Para; s: Sent; unit: string }
const RESULT_RE = /\b(?:improves?|reduces?|increases?|decreases?|outperforms?|beats?|matches|achieves?|raises?|lowers?|cuts?|doubles?|halves?|explains?|accounts? for|drives?|causes?|yields?|solves?|eliminates?|closes?|recovers?|boosts?)\b|\d/i;
const WE_SHOW_RE = /\b(?:we (?:show|find|demonstrate|prove|observe)|our (?:main|central|key) (?:result|finding|claim))\b/i;
const WEAK_RE = /\b(?:may|might|slightly|modest(?:ly)?|somewhat|marginal(?:ly)?)\b/i;
const STRONG_RE = /\b(?:consistently|always|solves?|eliminates?|dramatically|completely|fully|universally)\b/i;
const CAUSE_RE = /\b(?:due to|driven by|comes? from|attributed to|because of|caused by|stems? from|explained by|thanks to)\s+([^.,;]{3,60})/i;
const PERCENT_RE = /(\d+(?:\.\d+)?)\s*(?:%|percent\b)/g;
const FRACTIONS: [RegExp, number][] = [
  [/\btwo[- ]thirds\b/i, 66.7],
  [/\b(?:a|one)[- ]third\b/i, 33.3],
  [/\bthree[- ]quarters\b/i, 75],
  [/\b(?:a|one)[- ]quarter\b/i, 25],
  [/\bhalf\b/i, 50],
];

function quantities(s: string): number[] {
  const out: number[] = [];
  PERCENT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PERCENT_RE.exec(s)) !== null) out.push(Number(m[1] ?? 'NaN'));
  for (const [re, v] of FRACTIONS) if (re.test(s)) out.push(v);
  return out.filter((v) => !isNaN(v));
}
function strength(s: string): string {
  if (STRONG_RE.test(s)) return 'strong';
  if (WEAK_RE.test(s)) return 'weak';
  return 'plain';
}
function driftReason(c: ForkCtx, a: string, b: string): string {
  const qa = quantities(a);
  const qb = quantities(b);
  if (qa.length > 0 && qb.length > 0 && !qa.some((x) => qb.some((y) => Math.abs(x - y) <= QUANT_TOLERANCE))) return 'the stated numbers differ';
  const sa = strength(a);
  const sb = strength(b);
  if (sa !== sb && sa !== 'plain' && sb !== 'plain') return 'the claimed strength differs';
  const ca = CAUSE_RE.exec(a);
  const cb = CAUSE_RE.exec(b);
  if (ca && cb) {
    const ja = c.tools.content(ca[1] ?? '');
    const jb = c.tools.content(cb[1] ?? '');
    if (ja.size > 0 && jb.size > 0 && c.tools.jaccard(ja, jb) === 0) return 'the effect is attributed to different causes';
  }
  return '';
}
function lastMatch(c: ForkCtx, ps: Para[], re: RegExp, unit: string): Claim | undefined {
  let found: Claim | undefined;
  for (const p of ps) for (const s of sentsOf(c, p)) if (re.test(s.plain)) found = { p, s, unit };
  return found;
}
function claimDrift(c: ForkCtx): void {
  if (dv(c).passage === true) return;
  const ps = parasOf(c);
  const blog = c.profile === 'blog';
  const byRole = (r: string): Para[] => ps.filter((p) => roleOf(c, p) === r);
  let absParas = byRole('abstract');
  if (absParas.length === 0) absParas = byRole('summary');
  const abs = lastMatch(c, absParas, RESULT_RE, 'abstract');
  let introParas = byRole('intro');
  const firstPara = ps[0];
  const firstSec = firstPara ? pv(firstPara).sec : undefined;
  if (introParas.length === 0 && blog && firstPara) introParas = ps.filter((p) => pv(p).sec === firstSec);
  const introLast = introParas[introParas.length - 1];
  const intro = introLast
    ? lastMatch(c, [introLast], WE_SHOW_RE, 'introduction') ?? lastMatch(c, [introLast], RESULT_RE, 'introduction')
    : undefined;
  let conclParas = byRole('conclusion');
  const lastPara = ps[ps.length - 1];
  const lastSec = lastPara ? pv(lastPara).sec : undefined;
  if (conclParas.length === 0 && blog && lastPara) conclParas = ps.filter((p) => pv(p).sec === lastSec);
  const conclFirst = conclParas[0];
  let concl: Claim | undefined;
  if (conclFirst) {
    for (const s of sentsOf(c, conclFirst)) {
      if (!concl && RESULT_RE.test(s.plain)) concl = { p: conclFirst, s, unit: 'conclusion' };
    }
  }
  const pairs: [Claim | undefined, Claim | undefined][] = abs ? [[abs, concl], [abs, intro]] : [[intro, concl]];
  for (const [a, b] of pairs) {
    if (!a || !b || a.p === b.p) continue;
    const why = driftReason(c, a.s.plain, b.s.plain);
    if (why) {
      c.emit(b.p, b.s.plain, `${a.unit} vs ${b.unit}: ${why}`);
      return;
    }
  }
}

/* Captions of all floats, shared by NR-25 and NR-27. */
interface FloatView { caption?: string }

function captionsOf(c: ForkCtx): string[] {
  const out: string[] = [];
  const fs = (c.doc as unknown as { floats?: unknown } | null)?.floats;
  if (Array.isArray(fs)) {
    for (const f of fs as (FloatView | null)[]) {
      if (f && typeof f.caption === 'string' && f.caption.trim()) out.push(f.caption);
    }
  }
  if (out.length > 0) return out;
  for (const sec of sectionsOf(c)) {
    const text = typeof sec.text === 'string' ? sec.text : '';
    for (let k = text.indexOf('\\caption'); k >= 0; k = text.indexOf('\\caption', k + 1)) {
      const cap = captionOf(text.slice(k));
      if (cap) out.push(cap);
    }
  }
  return out;
}

/* NR-25: parenthetical asides stacked in one sentence, one caption or one paragraph. */
// Principle 5: two asides in one sentence or caption is a cluster; a single aside is human variation.
const ASIDES_PER_UNIT = 2;
// Principle 5: a paragraph where most of at least three sentences carry an aside is a habit.
const ASIDE_PARA_MIN_SENTENCES = 3;
const ASIDE_PARA_SHARE = 0.5;
// Principle 5: an aside is a phrase or a clause, so it needs two real words; shorter groups are labels, symbols or abbreviations.
const ASIDE_MIN_WORDS = 2;
// Principle 5: a short group carrying a number is a unit, a count or a reference (5 ms, Table 2, n of 12).
const ASIDE_SHORT_WORDS = 4;
// Principle 5: a short group naming plot marks or panels is a figure legend, which works like a figure reference.
const ASIDE_LEGEND_WORDS = 3;
// Principle 5: a short group of capitalized names is a citation key or a named system, which never counts.
const ASIDE_NAME_WORDS = 4;
// Principle 5: a short noun phrase after a term ("the discount factor", "trees per hectare") glosses it, so it is a definition.
const GLOSS_MAX_WORDS = 6;
// Principle 5: after a symbol or variable even a longer noun phrase only says what the symbol is.
const GLOSS_SYMBOL_MAX_WORDS = 12;
// Principle 5: when half the tokens are single letters, Greek letters or subscripted names the group is math.
const MATH_TOKEN_SHARE = 0.5;
// Principle 5: members of a list are short phrases split by commas or conjunctions.
const LIST_MEMBER_MAX_WORDS = 3;
// Principles 3 and 5: a noun phrase this long with no gloss cue steps out of the sentence as a side fact.
const NP_ASIDE_MIN_WORDS = 5;
const ASIDE_NAME_GLUE = /^(?:and|of|the|for|de|van|von|der|et|al)$/;
// Principle 5: citations (author-year, et al., bracketed numbers) never count.
const ASIDE_CITE = /\bet al\b|\b(?:19|20)\d\d[a-z]?\b|^\[[^\]]*\]$/i;
// Principle 5: pointers to figures, sections, other work or omitted material are references.
const ASIDE_POINTER = /^(?:see|cf\b|compare|details in|as in|as shown in|as defined in)\b/i;
const ASIDE_NOTE = /\b(?:not shown|omitted|in the appendix|supplementary)\b/i;
// Principle 5: a group that names, abbreviates or denotes a term is a definition.
const ASIDE_DEFINES = /\b(?:known as|called|denoted|denotes?|indexes|termed|short for|stands for|refers to|abbreviated|hereafter|henceforth)\b/i;
// Principle 5: e.g./i.e. groups are definitions or example lists unless they carry a clause of their own.
const ASIDE_EXAMPLE = /^(?:e\.\s?g\.|i\.\s?e\.|that is|for example|for instance|namely|respectively|resp\.)[,:]?\s*/i;
// Principle 5: operators, relations and TeX leftovers mean math that survived into the plain text.
const ASIDE_MATH = /[=<>^_\\{}|~\u00b1\u2264\u2265\u2248\u0370-\u03ff\u2200-\u22ff]|[+*/-]\s*\d/;
const GREEK_NAME = /^(?:alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|vartheta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|varphi|chi|psi|omega)$/i;
const ASIDE_LEGEND = /\b(?:red|blue|green|orange|purple|pink|brown|black|gr[ae]y|yellow|dashed|dotted|solid|shaded|lines?|curves?|bars?|markers?|dots?|panels?|rows?|columns?|top|bottom|left|right|middle|center|inset|higher|lower)\b/i;
// Principle 5: "top row: ours" labels a panel of the figure, which is a legend.
const ASIDE_PANEL = /^(?:(?:top|bottom|left|right|middle|center|upper|lower)\s+)?(?:panels?|rows?|columns?|top|bottom|left|right|middle|center|inset|[a-h])\s*:/i;
const ACRONYM_WORD = /^[A-Za-z]*[A-Z][A-Za-z]*[A-Z][A-Za-z0-9-]*$/;
// Principle 5: cues that a group gives a unit, an index or a measure of the term before it.
const GLOSS_CUE = /\b(?:per|indexed by|in units of|measured in|expressed in|units? of|number of|fraction of|share of|proportion of)\b/i;
const GLOSS_START = /^(?:the|a|an|one|each|our|its|their)\b/i;
const PARTICIPLE_START = /^[a-z]+ed\b/i;
// Principles 3 and 5: an aside steps out of the sentence with a remark, a hedge or a qualification.
const HEDGE_RE = /\b(?:although|though|but|which|whose|whereas|while|unless|arguably|presumably|surprisingly|unsurprisingly|notably|admittedly|honestly|frankly|interestingly|ironically|curiously|oddly|predictably|unfortunately|fortunately|perhaps|possibly|probably|likely|roughly|mostly|largely|usually|often|typically|sometimes|rarely|hardly|somewhat|especially|particularly|mainly|partly|even|still|not|never|at least|in practice|in our experience|as expected|of course|by the way|caveat|crucially|importantly|obviously)\b/i;
const ASIDE_LEAD = /^(?:and|or|but|plus|also|yet|so|if|when)\b/i;
const LIST_SPLIT = /\s*(?:,|;|\/|\band\b|\bor\b)\s*/i;

interface ParenGroup { inner: string; left: string }

function closeParen(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    const ch = s.charAt(i);
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}
// Top-level parenthesized groups. A group glued to a word, f(x) or foo(bar), is math or code (principle 5).
function parenGroups(s: string): ParenGroup[] {
  const out: ParenGroup[] = [];
  for (let i = s.indexOf('('); i >= 0; i = s.indexOf('(', i + 1)) {
    const end = closeParen(s, i);
    if (end < 0) break;
    const prev = i > 0 ? s.charAt(i - 1) : ' ';
    if (!/[A-Za-z0-9_\]]/.test(prev)) out.push({ inner: s.slice(i + 1, end), left: s.slice(Math.max(0, i - 40), i) });
    i = end;
  }
  return out;
}
// A finite clause; a participle that opens the group ("indexed by k") is a gloss, not a clause.
function finiteClause(t: string): boolean {
  if (AUX_RE.test(t) || NEG_AUX_RE.test(t) || PRONOUN_VERB_RE.test(t) || COMMON_VERB_RE.test(t)) return true;
  return ED_RE.test(t.replace(PARTICIPLE_START, ''));
}
// Principle 5: math that survived into the plain text (variables, Greek letters, subscripted names) never counts.
function isMathRun(t: string): boolean {
  if (ASIDE_MATH.test(t)) return true;
  const toks = t
    .split(/[\s,;]+/)
    .map((w) => w.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, ''))
    .filter((w) => w !== '');
  if (toks.length === 0) return false;
  const mathy = toks.filter(
    (w) => (/^[A-Za-z]$/.test(w) && !/^[aAI]$/.test(w)) || GREEK_NAME.test(w) || /^[A-Za-z]+\d+$|^\d+[A-Za-z]$/.test(w),
  ).length;
  return mathy / toks.length >= MATH_TOKEN_SHARE;
}
// Principle 5: a run of short members split by commas or conjunctions is a list or an enumeration of a group.
function isMemberList(t: string): boolean {
  if (!/,|;|\/|\band\b|\bor\b/i.test(t)) return false;
  const parts = t.split(LIST_SPLIT).map((x) => x.trim()).filter((x) => x !== '');
  if (parts.length < 2) return false;
  return parts.every((x) => wordCount(x) <= LIST_MEMBER_MAX_WORDS && !finiteClause(x) && !HEDGE_RE.test(x));
}
// Principle 5: the word before the group is a symbol, a variable or an abbreviation the group explains.
function symbolAnchor(left: string): boolean {
  const m = /(\S+)\s*$/.exec(left);
  const w = (m?.[1] ?? '').replace(/[.,;:]+$/, '');
  if (!w) return false;
  return (
    (/^[A-Za-z]$/.test(w) && !/^[aAI]$/.test(w)) ||
    /[\u0370-\u03ff]/.test(w) ||
    GREEK_NAME.test(w) ||
    /^[A-Za-z]+[_\d][A-Za-z0-9_]*$/.test(w) ||
    ACRONYM_WORD.test(w)
  );
}
// Principle 5: a gloss says what a symbol or term is, what it is indexed by or what unit it carries.
function isGloss(t: string, left: string, n: number): boolean {
  if (finiteClause(t) || HEDGE_RE.test(t) || ASIDE_LEAD.test(t)) return false;
  if (symbolAnchor(left) && n <= GLOSS_SYMBOL_MAX_WORDS) return true;
  if (n <= GLOSS_SYMBOL_MAX_WORDS && GLOSS_CUE.test(t)) return true;
  return n <= GLOSS_MAX_WORDS && (GLOSS_START.test(t) || PARTICIPLE_START.test(t));
}
function isAside(inner: string, left: string): boolean {
  const t = inner.replace(/\s+/g, ' ').trim();
  // Principle 5: numbers, units, symbols and quotations open with something other than a letter.
  if (!/^[A-Za-z]/.test(t)) return false;
  if (isMathRun(t)) return false;
  const words = t
    .split(' ')
    .map((w) => w.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, ''))
    .filter((w) => /[A-Za-z]{2,}/.test(w));
  if (words.length < ASIDE_MIN_WORDS) return false;
  // Principle 5: a group made only of abbreviations defines them at first use.
  if (words.every((w) => ACRONYM_WORD.test(w))) return false;
  if (
    words.length <= ASIDE_NAME_WORDS &&
    words.some((w) => /^[A-Z]/.test(w)) &&
    words.every((w) => /^[A-Z]/.test(w) || ASIDE_NAME_GLUE.test(w))
  ) return false;
  if (ASIDE_CITE.test(t) || ASIDE_POINTER.test(t) || ASIDE_NOTE.test(t) || ASIDE_DEFINES.test(t)) return false;
  if (/\d/.test(t) && words.length <= ASIDE_SHORT_WORDS) return false;
  if ((words.length <= ASIDE_LEGEND_WORDS && ASIDE_LEGEND.test(t)) || ASIDE_PANEL.test(t)) return false;
  const ex = ASIDE_EXAMPLE.exec(t);
  if (ex && !hasVerb(t.slice(ex[0].length))) return false;
  if (isMemberList(t) || isGloss(t, left, words.length)) return false;
  // Principles 3 and 5: judge the role; a clause, a hedge or a long side phrase steps out of the sentence.
  return finiteClause(t) || HEDGE_RE.test(t) || ASIDE_LEAD.test(t) || words.length >= NP_ASIDE_MIN_WORDS;
}
function asideCount(c: ForkCtx, latex: string): number {
  return parenGroups(cleanText(c, latex)).filter((g) => isAside(g.inner, g.left)).length;
}
function parentheticalAsides(c: ForkCtx): void {
  const done = new Set<string>();
  for (const p of parasOf(c)) {
    // Principle 5: lists never count.
    if (pv(p).list) continue;
    const ss = sentsOf(c, p);
    let carrying = 0;
    let first: Sent | undefined;
    let flagged = false;
    for (const s of ss) {
      const n = asideCount(c, s.latex || s.plain);
      if (n === 0) continue;
      carrying++;
      if (!first) first = s;
      if (n >= ASIDES_PER_UNIT && !done.has(s.plain)) {
        done.add(s.plain);
        c.emit(p, s.plain, `${n} parenthetical asides in one sentence`);
        flagged = true;
      }
    }
    // Principle 5: a sentence finding already covers its paragraph; setup paragraphs list settings in parentheses.
    if (flagged || !first || isSetup(c, p) || ss.length < ASIDE_PARA_MIN_SENTENCES) continue;
    if (carrying / ss.length > ASIDE_PARA_SHARE && !done.has(first.plain)) {
      done.add(first.plain);
      c.emit(p, first.plain, `${carrying} of ${ss.length} sentences carry a parenthetical aside`);
    }
  }
  if (dv(c).passage === true) return;
  for (const cap of captionsOf(c)) {
    const n = asideCount(c, cap);
    if (n < ASIDES_PER_UNIT) continue;
    const quote = plainOf(c, cap).replace(/\s+/g, ' ').trim();
    if (!quote || done.has(quote)) continue;
    done.add(quote);
    c.emit(null, quote, `${n} parenthetical asides in one caption`, { match: quote });
  }
}

/* NR-27: the same statistics phrase repeated across captions and result sentences. */
// Principle 5: one statement of a statistics convention is human variation; three captions repeating it is a habit.
const STAT_MIN_CAPTIONS = 3;
// Principle 5: "most result sentences" needs at least this many repeats before it can be a habit.
const STAT_MIN_RESULT_SENTENCES = 3;
// Principle 5: "most" is a share of result sentences only, so a long paper does not dilute the habit.
const STAT_RESULT_SHARE = 0.5;
// Principle 5: the same phrase in two or more captions and again in result prose recurs just as much.
const STAT_MIN_COMBINED = 4;
const STAT_COMBINED_MIN_CAPTIONS = 2;
// Principle 5: a fragment too short to be a sentence does not count toward the share of result sentences.
const STAT_MIN_SENTENCE_WORDS = 4;
// Principle 3: the habit lives in the shape of the phrase, so each kind is matched structurally and any
// confidence level, dispersion name, seed count or p threshold falls into the same kind:
// confidence intervals, mean plus or minus a dispersion, averaged over runs, significance, error-bar notes.
const STAT_KINDS: RegExp[] = [
  /\b\d{2}(?:\.\d+)?\s*(?:%|percent)\s+(?:[a-z-]+\s+)?(?:ci|cis|confidence intervals?|confidence bands?|credible intervals?)(?![a-z])|\bconfidence intervals?(?![a-z])/i,
  /\bmean\s*(?:\u00b1|and|with)\s*(?:the\s+|one\s+|1\s+)?(?:std|stdev|standard deviations?|s\.\s?d\.?|sd|standard errors?|s\.\s?e\.?(?:m\.?)?|sem|se)(?![a-z])|\u00b1\s*(?:one\s+|1\s+)?(?:std|stdev|standard deviations?|s\.\s?d\.?|sd|standard errors?|s\.\s?e\.?(?:m\.?)?|sem)(?![a-z])/i,
  /\b(?:averaged|average|mean|median|aggregated)\s+(?:over|across|of)\s+(?:\d+|two|three|four|five|six|seven|eight|nine|ten|twenty)\s+(?:independent\s+|random\s+|different\s+)?(?:seeds|runs|trials|repetitions|repeats)(?![a-z])/i,
  /\bstatistically significant(?:ly)?(?![a-z])|\bsignificant at the \d+(?:\.\d+)?\s*%\s+level\b|\bp(?:-values?)?\s*(?:<|<=|\u2264)\s*0?\.(?:0\d*|1)(?!\d)/i,
  /\b(?:error bars?|shaded (?:regions?|areas?|bands?)|whiskers)\s+(?:[a-z]+\s+){0,2}?(?:show|shows|denote|denotes|indicate|indicates|represent|represents|correspond to|corresponds to|mark|marks|depict|depicts|give|gives|are|is)(?![a-z])/i,
];
// Principle 5: share is judged over result prose; the abstract, introduction, setup and conclusion state a
// convention or a claim, not a run of results.
const STAT_RESULT_TITLE = /\b(?:results?|experiments?|evaluations?|ablations?|analys[ie]s|findings|comparisons?)\b/i;
const STAT_RESULT_ROLES = ['results', 'discussion'];
const STAT_NON_RESULT_ROLES = ['abstract', 'summary', 'intro', 'related', 'method', 'setup', 'limitations', 'conclusion'];
interface StatHit { p: Para | null; quote: string; phrase: string }

// Principle 5: display math, citations and code never count; inline \pm, \% and \leq are kept as symbols so a
// statistics phrase reads the same whether it is typed in LaTeX or in plain text.
function statText(latex: string): string {
  return latex
    .replace(/(^|[^\\])%[^\n]*/g, '$1')
    .replace(MATH_ENV, ' ')
    .replace(CITE_CMD, ' ')
    .replace(/\\texttt\{[^}]*\}/g, ' ')
    .replace(/\\(?:pm|mp)(?![A-Za-z])/g, ' \u00b1 ')
    .replace(/\+\/-/g, ' \u00b1 ')
    .replace(/\\%/g, '%')
    .replace(/\\(?:leq|le|leqslant)(?![A-Za-z])/g, ' <= ')
    .replace(/\\(?:textless|lt)(?![A-Za-z])/g, ' < ')
    .replace(/\\[A-Za-z]+\*?/g, ' ')
    .replace(/[{}$~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function statPhrases(text: string): (string | null)[] {
  return STAT_KINDS.map((re) => {
    const m = re.exec(text);
    return m ? m[0] : null;
  });
}
function statQuote(plain: string, text: string, phrase: string): string {
  return plain.toLowerCase().indexOf(phrase.toLowerCase()) >= 0 ? plain : text;
}
function isResultPara(c: ForkCtx, p: Para): boolean {
  if (pv(p).list || isSetup(c, p) || isBackMatter(c, p)) return false;
  const role = roleOf(c, p);
  if (STAT_NON_RESULT_ROLES.indexOf(role) >= 0) return false;
  return STAT_RESULT_ROLES.indexOf(role) >= 0 || STAT_RESULT_TITLE.test(sectionOf(c, p).title ?? '');
}
function statBoilerplate(c: ForkCtx): void {
  if (dv(c).passage === true) return;
  const capHits: StatHit[][] = STAT_KINDS.map(() => []);
  const sentHits: StatHit[][] = STAT_KINDS.map(() => []);
  for (const cap of captionsOf(c)) {
    const text = statText(cap);
    const plain = plainOf(c, cap).replace(/\s+/g, ' ').trim();
    statPhrases(text).forEach((ph, k) => {
      if (ph) capHits[k]?.push({ p: null, quote: statQuote(plain, text, ph), phrase: ph });
    });
  }
  let resultSents = 0;
  for (const p of parasOf(c)) {
    if (!isResultPara(c, p)) continue;
    for (const s of sentsOf(c, p)) {
      if (wordCount(s.plain) < STAT_MIN_SENTENCE_WORDS) continue;
      resultSents++;
      const text = statText(s.latex || s.plain);
      statPhrases(text).forEach((ph, k) => {
        if (ph) sentHits[k]?.push({ p, quote: statQuote(s.plain, text, ph), phrase: ph });
      });
    }
  }
  const done = new Set<string>();
  for (let k = 0; k < STAT_KINDS.length; k++) {
    const caps = capHits[k] ?? [];
    const sents = sentHits[k] ?? [];
    const share = resultSents > 0 ? sents.length / resultSents : 0;
    let why = '';
    if (caps.length >= STAT_MIN_CAPTIONS) why = `${caps.length} captions`;
    else if (sents.length >= STAT_MIN_RESULT_SENTENCES && share > STAT_RESULT_SHARE) why = `${sents.length} of ${resultSents} result sentences`;
    else if (caps.length >= STAT_COMBINED_MIN_CAPTIONS && caps.length + sents.length >= STAT_MIN_COMBINED) {
      why = `${caps.length} captions and ${sents.length} result sentences`;
    }
    const first = caps[0] ?? sents[0];
    // Principle 6: one finding per repeated unit, so a caption carrying two statistics phrases is reported once.
    if (!why || !first || done.has(first.quote)) continue;
    done.add(first.quote);
    c.emit(first.p, first.quote, `the same statistics phrase repeats in ${why}`, { match: first.phrase });
  }
}

/* NR-28: one sentence skeleton recurring far above its human rate in one document. */
// Principle 5: a skeleton is a habit only when it recurs at least this often in one document. This count is also
// the guard for short documents, so no length floor is added: four uses of one skeleton is recurrence at any length.
const SKELETON_MIN_COUNT = 4;
// Principle 5: the bibliography is not body prose; only a section titled exactly as a references heading is skipped.
const BIB_TITLE = /^\s*(?:\d+[.)]?\s*)?(?:references|bibliography|works cited)\s*$/i;
// Principle 5: a while-clause needs a subject and a verb, so it has at least two words before the next comma.
const WHILE_MIN_WORDS = 2;
// Principle 5: articles, conjunctions and prepositions cannot open the subject or predicate of a new clause, so a
// skeleton followed by one of them is another sense of its words (while in use, and this in turn).
const FUNCTION_WORDS = new Set<string>([
  'a', 'an', 'the', 'and', 'or', 'but', 'nor', 'yet', 'so', 'for', 'of', 'in', 'on', 'at', 'to', 'by', 'with',
  'without', 'from', 'into', 'onto', 'over', 'under', 'about', 'above', 'below', 'across', 'after', 'before',
  'between', 'among', 'through', 'throughout', 'during', 'within', 'against', 'toward', 'towards', 'via', 'per',
  'upon', 'than', 'as', 'like', 'unlike', 'near', 'since', 'until', 'along', 'around', 'behind', 'beyond',
  'beside', 'besides', 'despite', 'except', 'inside', 'outside', 'off', 'up', 'down',
]);
// Principle 5: a finite auxiliary; be, been and being are left out because they also fill short asides (while still being fast).
const FINITE_AUX = /\b(?:is|are|was|were|am|has|have|had|does|do|did|can|could|will|would|shall|should|may|might|must)\b/i;
// Principle 5: an -ed word right after a determiner is an adjective (the trained model), not the clause's verb.
const ED_VERB = /\b(?!(?:the|a|an|its|their|our|this|these|those|his|her|my|your|each|every|no)\b)[a-z]+\s+[a-z]{3,}ed\b/i;
const WORD_HEAD = /^[A-Za-z][A-Za-z'-]*/;
interface Skeleton {
  match: string; re: RegExp; pooled: number; threshold: number;
  check?: (before: string, after: string) => boolean;
}
interface BodySent { s: Sent; text: string; words: number }

// Principle 5 (other senses): a while-skeleton counts only when it opens a clause, a subject and a finite verb before
// the next comma or the sentence end; a preposition, a participle or a lone adjective after it is a short aside.
function whileClause(_before: string, after: string): boolean {
  const clause = (after.split(/[,;:!?]|\.(?!\d)/)[0] ?? '').trim();
  const words = clause.split(/\s+/).filter((w) => /[A-Za-z]/.test(w));
  const head = (WORD_HEAD.exec(words[0] ?? '')?.[0] ?? '').toLowerCase();
  if (words.length < WHILE_MIN_WORDS || !head || FUNCTION_WORDS.has(head) || /(?:ing|ed)$/.test(head)) return false;
  return FINITE_AUX.test(clause) || NEG_AUX_RE.test(clause) || PRONOUN_VERB_RE.test(clause) || COMMON_VERB_RE.test(clause) || ED_VERB.test(clause);
}
// Principle 5 (other senses): an and-this/these skeleton counts only when it opens a new clause: this or these,
// optionally one noun, then a word that is not a function word and not the end of the clause.
function thisClause(before: string, after: string): boolean {
  const comma = before.lastIndexOf(',');
  const item = comma >= 0 ? before.slice(comma + 1) : '';
  // Principle 5: lists never count; a short verbless item before it means the phrase closes a list of items.
  if (comma >= 0 && wordCount(item) <= LIST_MEMBER_MAX_WORDS && !hasVerb(item)) return false;
  const toks = after.trim().split(/\s+/);
  const t1 = toks[0] ?? '';
  const w1 = WORD_HEAD.exec(t1)?.[0] ?? '';
  if (!w1 || FUNCTION_WORDS.has(w1.toLowerCase())) return false;
  // Principle 5: this or these followed directly by its verb opens a clause.
  if (FINITE_AUX.test(w1) || NEG_AUX_RE.test(w1) || COMMON_VERB_RE.test(w1)) return true;
  // Principle 5: punctuation right after the first word ends the clause there, so no predicate follows.
  if (w1.length < t1.length) return false;
  const w2 = WORD_HEAD.exec(toks[1] ?? '')?.[0] ?? '';
  return w2 !== '' && !FUNCTION_WORDS.has(w2.toLowerCase());
}

// Principle 5: human pooled rate per 1k words and threshold max(3 x pooled, 1.5 x highest single paper, 1.5),
// calibrated on three 2019 arXiv papers (18,601 words of body prose); never lower these.
// Each pattern rules out the other senses of its words: so that, so far, so on, so-called, so as, so much; which of;
// while + -ing meaning during and other short asides; This means of, This shows up; By contrast, By default and
// other By phrases without an -ing verb and a following comma and we.
// Principle 5: sentence-initial skeletons also match after a sentence boundary inside the text, because the
// splitter can merge two sentences around LaTeX such as 46\% or a number; every use in a sentence is counted.
// Principle 6: group 1 of every pattern is the skeleton exactly as written, so the reported match is a literal
// substring of the quoted sentence.
const SKELETONS: Skeleton[] = [
  {
    match: ', so', pooled: 0.0, threshold: 1.5,
    re: /(,\s+so)\s+(?!that\b|far\b|on\b|called\b|as\b|much\b|many\b|long\b|forth\b|to\b|too\b|few\b|little\b|is\b|are\b|was\b|were\b|do\b|does\b|did\b)(?=[a-z])/gi,
  },
  { match: ', which', pooled: 0.38, threshold: 1.81, re: /(,\s+which)\s+(?!of\b)(?=[a-z])/gi },
  { match: ', while', pooled: 0.38, threshold: 2.41, re: /(,\s+while)\s+(?=[a-z])/gi, check: whileClause },
  { match: ', and this', pooled: 0.22, threshold: 1.5, re: /(,\s+and\s+(?:this|these))(?![a-z])/gi, check: thisClause },
  { match: 'not only ... but', pooled: 0.11, threshold: 1.5, re: /\b(not only)\b[^.;!?]*?\bbut\b/gi },
  {
    match: 'By ...ing, we', pooled: 0.0, threshold: 1.5,
    re: /(?:^|[.!?]\s+)(By\s+(?!(?:nothing|bring|thing|string|spring|king|ring|sing|during|morning|evening)\b)[a-z]{2,}ing)\b[^.;!?]*?,\s+we\b/g,
  },
  { match: 'This means', pooled: 0.11, threshold: 1.5, re: /(?:^|[.!?]\s+)(This\s+(?:means|implies|shows))\b(?!\s+(?:of|up)\b)/g },
  // Principle 5: a math paper legitimately uses Thus/Therefore often, hence the higher threshold.
  { match: 'Thus', pooled: 1.56, threshold: 4.68, re: /(?:^|[.!?]\s+)(Thus|Therefore|Hence|Consequently)\b/g },
  { match: 'In other words', pooled: 0.16, threshold: 1.5, re: /\b(in other words)\b/gi },
];

// Principle 5: body prose only; lists, back matter, the bibliography, math, citations, code and quotations go.
function bodySentences(c: ForkCtx): BodySent[] {
  const out: BodySent[] = [];
  for (const p of parasOf(c)) {
    if (pv(p).list || isBackMatter(c, p) || BIB_TITLE.test(sectionOf(c, p).title ?? '')) continue;
    for (const s of sentsOf(c, p)) {
      const text = cleanText(c, s.latex || s.plain)
        .replace(/[\u201c\x22][^\u201c\u201d\x22]*[\u201d\x22]/g, ' ')
        .replace(/``[^']*''/g, ' ')
        .replace(/^[^A-Za-z]+/, '');
      const tokens = text.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w) && w !== 'X');
      // Principle 5: only a remnant with no real word (a formula) is left out; short prose sentences still count.
      if (!tokens.some((w) => /[A-Za-z]/.test(w))) continue;
      out.push({ s, text, words: tokens.length });
    }
  }
  return out;
}
// Every use of one skeleton in a text, each reported as the literal span of group 1.
function skeletonHits(k: Skeleton, text: string): string[] {
  const out: string[] = [];
  const re = new RegExp(k.re.source, k.re.flags);
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m[0] === '') {
      re.lastIndex++;
      continue;
    }
    const span = m[1] ?? '';
    if (!span) continue;
    if (k.check && !k.check(text.slice(0, m.index), text.slice(m.index + m[0].length))) continue;
    out.push(span);
  }
  return out;
}
function repeatedSkeleton(c: ForkCtx): void {
  if (dv(c).passage === true) return;
  const body = bodySentences(c);
  let total = 0;
  for (const b of body) total += b.words;
  if (total === 0) return;
  for (const k of SKELETONS) {
    let count = 0;
    let first: Sent | undefined;
    let found = '';
    for (const b of body) {
      const n = skeletonHits(k, b.text).length;
      if (n === 0) continue;
      count += n;
      if (first) continue;
      // Principle 6: the quote is the first sentence whose own text shows the skeleton literally, so the match
      // points the editor at words that are really there.
      const lit = skeletonHits(k, b.s.plain)[0];
      if (lit && b.s.plain.indexOf(lit) >= 0) {
        first = b.s;
        found = lit;
      }
    }
    const rate = (count * 1000) / total;
    // Principle 5: flag only recurrence (the minimum count) at a rate well above the human baseline.
    if (!first || !found || count < SKELETON_MIN_COUNT || rate <= k.threshold) continue;
    c.emit(
      null,
      first.plain,
      `${count} uses, ${rate.toFixed(2)} per 1k words of body prose; human baseline ${k.pooled.toFixed(2)}, threshold ${k.threshold.toFixed(2)} per 1k`,
      { match: found },
    );
  }
}

/* PG-17: run-in paragraph labels in the body of a paper (documentation style). */
// Principle 1: a paper argues in connected paragraphs; a labelled paragraph reads as a documentation entry. Setup
// inventories, related work, back matter, recap boxes and blogs keep their labels.
const RUNIN_SKIP_ROLES = new Set(['abstract', 'summary', 'setup', 'related', 'other']);
// Principle 5: a labelled item of one or two sentences is a definition or criterion entry (PG-7), not a paragraph.
const RUNIN_ITEM_MAX_SENTENCES = 2;
const PILCROW = /¶|\\P(?![A-Za-z])/;
const RUNIN_INVENTORY_TITLE = /\b(?:data(?:sets?)?|materials?|participants|corpus|corpora)\b/i;
function runinLabels(c: ForkCtx): void {
  if (dv(c).passage === true || c.profile === 'blog') return;
  const bySec = new Map<number, Para[]>();
  for (const p of parasOf(c)) {
    const v = pv(p);
    if (v.list || isBackMatter(c, p) || isSetup(c, p) || RUNIN_SKIP_ROLES.has(roleOf(c, p))) continue;
    const src = v.src ?? '';
    // Principle 5: a data or materials section is a setup inventory under another name.
    if (RUNIN_INVENTORY_TITLE.test(sectionOf(c, p).title ?? '') && !PILCROW.test(src)) continue;
    const pil = PILCROW.exec(src);
    if (pil) {
      const s = sentsOf(c, p).find((x) => PILCROW.test(x.latex)) ?? sentsOf(c, p)[0];
      c.emit(p, (v.runin ?? '').trim() || s?.plain || '', 'a pilcrow (¶) used as a paragraph label or pointer', { severity: 'high' });
      continue;
    }
    if ((v.runin ?? '').trim() === '' || sentsOf(c, p).length <= RUNIN_ITEM_MAX_SENTENCES) continue;
    const sec = typeof v.sec === 'number' ? v.sec : -1;
    bySec.set(sec, [...(bySec.get(sec) ?? []), p]);
  }
  for (const ps of bySec.values()) {
    const first = ps[0];
    if (!first) continue;
    const head = (pv(first).runin ?? '').trim();
    const role = roleOf(c, first);
    c.emit(first, head, `${ps.length} labelled paragraph${ps.length > 1 ? 's' : ''} in ${sectionOf(c, first).title ?? role}`, {
      match: head, severity: role === 'method' ? 'low' : 'medium',
    });
  }
}

/* FW-20: a subsection too thin to carry a primary claim. */
// Principle 4: a subsection heading promises a primary result; under three sentences, or one validation number, it is
// a sentence of its parent section plus an appendix pointer.
const SUBSECTION_MIN_SENTENCES = 3;
const VALIDATION_MAX_SENTENCES = 6;
const VALIDATION_RE = /\b(?:validat\w*|sanity|robust\w*|reliab\w*|agreement|faulty|audit\w*|spot[- ]checks?|checks?|verif\w*|consisten\w*|stability|error rates?)\b/i;
const THIN_SKIP_ROLES = new Set(['abstract', 'summary', 'other']);
function thinSubsections(c: ForkCtx): void {
  if (dv(c).passage === true || c.profile === 'blog') return;
  const doc = c.doc as unknown as { headings?: { level: number; title: string; section: number }[] };
  const heads = Array.isArray(doc.headings) ? doc.headings.filter((h) => h.level === 2) : [];
  const norm = (t: string): string => t.toLowerCase().replace(/[^a-z0-9]+/g, '');
  for (const h of heads) {
    const sec = sectionsOf(c)[h.section];
    if (!sec || THIN_SKIP_ROLES.has(sec.role ?? '') || BACK_TITLE.test(sec.title ?? '') || BIB_TITLE.test(sec.title ?? '')) continue;
    const ps = parasOf(c).filter((p) => pv(p).sec === h.section && norm((p as unknown as { subsection?: string }).subsection ?? '') === norm(h.title));
    if (ps.some((p) => pv(p).recap === true)) continue;
    const sents = ps.flatMap((p) => sentsOf(c, p));
    const first = ps[0] ?? null;
    const role = first ? roleOf(c, first) : sec.role ?? '';
    const severity: Severity = role === 'results' || role === 'discussion' ? 'medium' : 'low';
    if (sents.length < SUBSECTION_MIN_SENTENCES) {
      c.emit(first, h.title, `"${h.title}" has ${sents.length} sentence${sents.length === 1 ? '' : 's'}`, { severity, match: h.title });
      continue;
    }
    if (sents.length > VALIDATION_MAX_SENTENCES) continue;
    const lead = sents[0]?.plain ?? '';
    if (!VALIDATION_RE.test(h.title) && !VALIDATION_RE.test(lead)) continue;
    const nums = new Set(ps.flatMap((p) => sentsOf(c, p).flatMap((s) => {
      try {
        return c.tools.numberTokens(s.latex, c.doc);
      } catch {
        return [];
      }
    })));
    if (nums.size <= 1) c.emit(first, h.title, `"${h.title}" is a validation check reporting ${nums.size} number${nums.size === 1 ? '' : 's'}`, { severity, match: h.title });
  }
}

/* FW-21: a main-text dependency on a later section or the appendix. */
// Principle 1: a reader who stops at the end of any section must understand everything before it. A definition
// deferred to a later section or the appendix, or a symbol used before the section that defines it, breaks that.
// NR-23 owns terms used before their definition; this detector covers symbols and \ref deferrals beyond the introduction
// (FW-19 owns the abstract and introduction).
const DEFER_REF = /\b(?:(?:is|are|was|were|will be)\s+(?:formally\s+|further\s+|precisely\s+)?(?:defined|explained|introduced|specified|formali[sz]ed|motivated|derived)|(?:we|which we|as we)\s+(?:define|introduce|explain|specify|formali[sz]e|motivate)|(?:see|cf\.)\b[^.;]{0,40}?\bfor\s+(?:the\s+|a\s+)?(?:definitions?|why|how|reasons?|explanations?|intuition|formal (?:definition|statement)))\b[^.;]{0,50}?\\(?:[cC]ref|ref|autoref|Autoref)\*?\{([^}]+)\}|\\(?:[cC]ref|ref|autoref|Autoref)\*?\{([^}]+)\}[^.;]{0,30}?\bfor\s+(?:the\s+|a\s+)?(?:definitions?|why|formal (?:definition|statement))\b/;
const DEFER_GIST = /\bas\s+(?:the|a|an)\s+\w+|\bbecause\b|:\s+[A-Za-z]/;
const PREFIX_SKIP_ROLES = new Set(['abstract', 'summary', 'intro']);
function laterDefinitions(c: ForkCtx): void {
  if (dv(c).passage === true) return;
  const labelSec = new Map<string, number>();
  sectionsOf(c).forEach((s, i) => {
    for (const m of (s.text ?? '').matchAll(/\\label\{([^}]+)\}/g)) labelSec.set((m[1] ?? '').trim(), i);
  });
  const ps = parasOf(c);
  for (const p of ps) {
    const v = pv(p);
    if (isBackMatter(c, p) || PREFIX_SKIP_ROLES.has(roleOf(c, p))) continue;
    const here = typeof v.sec === 'number' ? v.sec : -1;
    for (const s of sentsOf(c, p)) {
      const m = DEFER_REF.exec(s.latex);
      if (!m || DEFER_GIST.test(s.plain)) continue;
      const keys = (m[1] ?? m[2] ?? '').split(',').map((k) => k.trim()).filter(Boolean);
      const later = keys.find((k) => {
        const at = labelSec.get(k);
        return at === undefined || at > here;
      });
      if (!later) continue;
      const where = labelSec.has(later) ? `a later section (${later})` : `the appendix or outside the main text (${later})`;
      c.emit(p, s.plain, `the definition is deferred to ${where}`);
    }
  }
  // Symbols: a symbol the text defines with "we denote ... by $x$", used in an earlier section without a definition cue.
  for (const d of collectDefs(c)) {
    if (!d.symbol) continue;
    const defSec = pv(ps[d.para] ?? ({} as Para)).sec;
    if (typeof defSec !== 'number') continue;
    let done = false;
    for (let j = 0; j < d.para && !done; j++) {
      const p = ps[j];
      if (!p || isBackMatter(c, p)) continue;
      const sec = pv(p).sec;
      if (typeof sec !== 'number' || sec >= defSec) continue;
      for (const s of sentsOf(c, p)) {
        if (s.latex.indexOf('$' + d.term + '$') < 0 || DEF_CUE.test(s.plain)) continue;
        c.emit(p, s.plain, `$${d.term}$ is used before the section that defines it`);
        done = true;
        break;
      }
    }
  }
}

/* NR-8: one number macro restated three or more times in the main text. */
// Principle 4: a number has one home and at most one headline restatement; a third statement is redundancy.
const MACRO_MAX_USES = 2;
const MACRO_HIGH_USES = 4;
function macroOveruse(c: ForkCtx): void {
  if (dv(c).passage === true) return;
  const doc = c.doc as unknown as { numberMacros?: Set<string>; macros?: Record<string, string> };
  const numeric = doc.numberMacros instanceof Set ? doc.numberMacros : new Set<string>();
  if (numeric.size === 0) return;
  // Principle 5: an integer count that the setup states (the 18 models) names the setup; it is an identifier, not a result.
  const setupCounts = new Set<string>();
  const uses = new Map<string, { p: Para; s: Sent }[]>();
  for (const p of parasOf(c)) {
    if (isBackMatter(c, p)) continue;
    for (const s of sentsOf(c, p)) {
      for (const m of s.latex.matchAll(/\\([A-Za-z]+)(?![A-Za-z])/g)) {
        const name = m[1] ?? '';
        if (!numeric.has(name)) continue;
        if (isSetup(c, p) && /^\s*\d+\s*$/.test(doc.macros?.[name] ?? '')) setupCounts.add(name);
        uses.set(name, [...(uses.get(name) ?? []), { p, s }]);
      }
    }
  }
  for (const [name, list] of uses) {
    if (list.length <= MACRO_MAX_USES || setupCounts.has(name)) continue;
    const at = list[MACRO_MAX_USES];
    if (!at) continue;
    const where = [...new Set(list.map((u) => sectionOf(c, u.p).title ?? roleOf(c, u.p)))].join(', ');
    c.emit(at.p, at.s.plain, `\\${name} appears ${list.length} times in the main text (${where})`, {
      match: '\\' + name, severity: list.length >= MACRO_HIGH_USES ? 'medium' : 'low',
    });
  }
}

/* Every impl runs behind a guard so unusual input can never break a level run. */
function safe(f: ForkImpl): ForkImpl {
  return (c: ForkCtx): void => {
    try {
      f(c);
    } catch {
      // A detector must never throw; a failure means no finding.
    }
  };
}

export const FORK_IMPLS: Record<string, ForkImpl> = {
  // NR-18: sentences of near-equal length and tidy parallel rhythm inside a paragraph.
  uniformRhythm: safe(uniformRhythm),
  // NR-18: most paragraphs of a section open with a bold lead-in.
  boldLeadIns: safe(boldLeadIns),
  // NR-19: "clause; clause" joins in prose (not in citations, math or code).
  semicolonJoins: safe(semicolonJoins),
  // NR-20: "Claim: explanation" colon constructions used as a habit.
  colonClaims: safe(colonClaims),
  // NR-21: "X, not Y" and "rather than" contrast frames used as a tic.
  contrastTic: safe(contrastTic),
  // NR-22: narrator and signposting sentences that describe the text instead of the work.
  narratorSentences: safe(narratorSentences),
  // FW-18: text-only tables whose cells are prose phrases.
  proseTables: safe(proseTables),
  // NR-23: a count, group name, term or result used before the reader has met it.
  forwardReferences: safe(forwardReferences),
  // NR-24: prose that lists numbers instead of stating the conclusion they support.
  numbersWithoutClaim: safe(numbersWithoutClaim),
  // ST-12: jargon in the abstract or summary box before it is defined.
  summaryJargon: safe(summaryJargon),
  // ST-13: the central claim worded differently in the abstract, the end of the introduction and the conclusion.
  claimDrift: safe(claimDrift),
  // NR-25: sentences and captions stacked with parenthetical asides (glosses, lists, math and citations exempt).
  parentheticalAsides: safe(parentheticalAsides),
  // NR-26: a sentence that opens in formal register and slides into casual speech. Not implemented yet.
  registerDrift() {},
  // NR-27: the same statistics phrase ("95% CI") repeated across captions or most result sentences.
  statBoilerplate: safe(statBoilerplate),
  // NR-28: one sentence skeleton (", so", ", which", "This means", "Thus") recurring far above its human rate.
  repeatedSkeleton: safe(repeatedSkeleton),
  // PG-17: run-in paragraph labels (\paragraph, bold or pilcrow leads) in the body of a paper.
  runinLabels: safe(runinLabels),
  // FW-20: a subsection of fewer than three sentences, or a validation check reporting one number.
  thinSubsections: safe(thinSubsections),
  // FW-21: a definition deferred to a later section or the appendix, or a symbol used before its defining section.
  laterDefinitions: safe(laterDefinitions),
  // NR-8: one number macro stated three or more times in the main text.
  macroOveruse: safe(macroOveruse),
};
