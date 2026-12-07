/* Runs the code detectors of style/levels.json on a paper or a passage.
 * Regex detectors carry a declarative `run` spec; structural and metric
 * detectors name an `impl` below. Model detectors are not run here; they
 * feed the level's diagnose prompt (style/method.ts). */
import type { Detector, Finding, Level, LevelId, LevelRule, LevelsData, ProfileId, Role, RunSpec, Severity } from './types.ts';
import type { Doc, Para, Sent } from './doc.ts';
import { proseChars, PANDOC_CITE } from './doc.ts';
import { toPlain, toReadable } from '../deai/plain.ts';
import { FORK_IMPLS } from './fork/detectors.ts';

export interface DeaiRules { entries: { id: string; pattern: string }[] }
export interface LevelReport { id: LevelId; name_zh: string; score: number; findings: Finding[] }
export interface Share { role: string; title: string; chars: number; share: number; range?: [number, number] }
export interface StoryUnit { name: string; text: string; overlap?: number; display?: string }
export interface Report { levels: LevelReport[]; shares: Share[]; total: number; totalRange?: [number, number]; floats: number; floatRange?: [number, number]; story: StoryUnit[] }

interface Ctx { doc: Doc; level: Level; det: Detector; rule: LevelRule; profile: ProfileId; blog: boolean; deai: Map<string, RegExp>; out: Finding[]; data: LevelsData }

// ---------------------------------------------------------------- helpers
const STOP = new Set(('a about above after again against all also an and any are as at be because been before being below between both but by can could did do does doing down during each few for from further had has have having here how if in into is it its itself just more most must no nor not now of off on once only or other our out over own same should so some such than that the their them then there these they this those through to too under until up upon us very was we were what when where which while who whom why will with would via per thus hence therefore however may within without across along among around whether either neither every one two three another many much several since though although unless whereas yet x use used using show shows shown find found paper section table figure').split(' '));
const stem = (w: string) => w.length > 6 && /(?:ing|ed)$/.test(w) ? w.replace(/(?:ing|ed)$/, '') : w.length > 4 && /e?s$/.test(w) ? w.replace(/e?s$/, '') : w;
export const content = (plain: string) => new Set((plain.toLowerCase().match(/[a-z][a-z-]{2,}/g) || []).filter(w => !STOP.has(w)).map(stem));
const shared = (a: Set<string>, b: Set<string>) => { let n = 0; for (const w of a) if (b.has(w)) n++; return n; };
export const jaccard = (a: Set<string>, b: Set<string>) => { const n = shared(a, b); return n / Math.max(1, a.size + b.size - n); };
const short = (s: string, n = 240) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const re = (pattern: string, flags = 'i') => new RegExp(pattern, flags.includes('g') ? flags : flags + 'g');
const first = (r: RegExp, text: string) => { r.lastIndex = 0; const m = r.exec(text); return m ? m[0] : null; };
const test = (pattern: string | undefined, text: string, flags = 'i') => pattern ? new RegExp(pattern, flags.replace('g', '')).test(text) : false;
const WEIGHT: Record<Severity, number> = { high: 3, medium: 2, low: 1 };
const BODY: Role[] = ['method', 'setup', 'results', 'discussion', 'limitations', 'related', 'other'];

/** LaTeX with arguments of citations, references, labels and URLs removed;
 *  numbered citations typed as {[}3{]} or [3, 4] go too. */
const noArgs = (latex: string) => latex.replace(/\\(?:cite[a-z]*|[cC]ref|ref|eqref|autoref|label|url|href|includegraphics|input)\*?(?:\[[^\]]*\])*\{[^}]*\}/g, ' ')
  .replace(PANDOC_CITE, ' ').replace(/\[\d+(?:\s*[,–-]\s*\d+)*\]/g, ' ');
/** A sentence carries a citation (it describes cited work). */
const cited = (latex: string) => /\\(?:no)?cite[a-zA-Z]*\b|\{\[\}\s*\d|\[\d+(?:,\s*\d+)*\]/.test(latex);
const NUM = String.raw`(?<![\w.\\{-])(?!(?:19|20)\d\d\b)\d+(?:[.,]\d+)?(?![\w-])`;
// The ends of a hyphenated range ("0.42-0.57"): the first end may be followed by a hyphen before a digit, the second may follow one.
const NUM_OPEN = String.raw`(?<![\w.\\{-])(?!(?:19|20)\d\d\b)\d+(?:[.,]\d+)?(?!\w|-(?!\d))`;
const NUM_END = String.raw`(?!(?:19|20)\d\d\b)\d+(?:[.,]\d+)?(?![\w-])`;
const UNIT = String.raw`(?:\s*(?:\\%|%|points?\b|pp\b|×|\\times))?`;
// Numbers that label rather than report: Section 5, layer 4, Figure 2, N = 16, a model version (Llama 3, Model-X 2.5).
const LABEL_BEFORE = /(?:\b(?:Sections?|Secs?\.|Figures?|Figs?\.|Tables?|Tabs?\.|Appendix|Eqs?\.|Equations?|Chapters?|[Ll]ayers?|[Ll]ines?|Steps?|Rounds?|[Tt]iers?|[Ll]evels?|[Vv]ersions?|v|top-?|pass@)\s*~?|\b[A-Za-z]\s*=\s*|\b(?:[A-Z][A-Za-z]*[A-Z0-9-][\w-]*|Terminus|Llama|Gemini|Claude|Qwen|Mistral|Phi|Gemma|Kimi|GLM|Python|CUDA|Ubuntu)\s+)$/;
export interface NumberSpan { token: string; values: string[]; unit: string; range: boolean; result: boolean }
/** Number tokens of a sentence with their unit, a range "a to b" kept as one
 *  token. Citations, labels (Section 5, N = 16), model versions and the
 *  content of formulas are left out; in inline math only a reported value
 *  after = or \approx counts, and only when it is a decimal. */
export function numberSpans(latex: string, doc: Doc): NumberSpan[] {
  let t = noArgs(latex);
  const out: NumberSpan[] = [];
  for (const m of t.matchAll(/\\([A-Za-z]+)(?![A-Za-z])/g)) if (doc.numberMacros.has(m[1])) out.push({ token: '\\' + m[1], values: ['\\' + m[1]], unit: '', range: false, result: true });
  t = t.replace(/\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\\\(([\s\S]*?)\\\)|\$([^$]*)\$/g, (_, a, b) => { const m = /(?:=|\\approx|\\sim)\s*(\d*\.\d+)\s*$/.exec(a ?? b ?? ''); return m ? ` ${m[1]} ` : ' X '; })
    .replace(/\bbetween\s+(\S+)\s+and\s+(?=\d)/g, '$1 to ');
  const re = new RegExp(`(${NUM_OPEN})(${UNIT})(?:(?:\\s*(?:to|--|–|—)\\s*|-)(${NUM_END})(${UNIT}))?`, 'g');
  for (const m of t.matchAll(re)) {
    if (LABEL_BEFORE.test(t.slice(Math.max(0, m.index! - 24), m.index!))) continue;
    const clean = (x?: string) => (x || '').replace(/\\/g, '').replace(/\s+/g, '');
    const u1 = clean(m[2]), u2 = clean(m[4]), unit = u2 || u1;
    const values = m[3] ? [m[1] + (u1 || unit), m[3] + unit] : [m[1] + u1];
    out.push({ token: values.join('–'), values, unit, range: Boolean(m[3]), result: Boolean(unit) || values.some(v => /\./.test(v)) });
  }
  return out;
}
/** Number tokens of a sentence: number macros by name, literals by value
 *  (with their unit when they have one). `results` keeps only the tokens
 *  that read as results: macros, percentages, points and decimals. A range
 *  counts as its two ends unless `ranges` is set. */
export function numberTokens(latex: string, doc: Doc, results = false, ranges = false): string[] {
  return numberSpans(latex, doc).filter(x => !results || x.result).flatMap(x => ranges ? [x.token] : x.values);
}
/** A quantity as an interval, percentages as fractions: a stated value spans its rounding (0.55 is 0.545 to 0.555), a range
 *  its two ends, an approximate value (about, roughly, ~) 20% either side, and a vague quantifier its usual span
 *  (about half 0.4 to 0.6, about a dozen 9 to 15). */
export interface Quantity { lo: number; hi: number; approx: boolean; text: string; ends: number[]; range: boolean; half: number }
const VAGUE: [RegExp, number, number][] = [
  [/\b(?:about|roughly|around|nearly|almost|approximately|over|under|just\s+over|just\s+under)?\s*(?:a\s+|one\s+)?half\b/gi, 0.4, 0.6],
  [/\b(?:about|roughly|around|nearly|almost)?\s*(?:a|one)\s+third\b/gi, 0.25, 0.42], [/\btwo[\s-]thirds\b/gi, 0.58, 0.75],
  [/\b(?:about|roughly|around|nearly|almost)?\s*(?:a|one)\s+quarter\b/gi, 0.18, 0.32], [/\bthree[\s-]quarters\b/gi, 0.68, 0.82],
  [/\b(?:about|roughly|around|nearly|almost)?\s*(?:a|one)\s+tenth\b/gi, 0.07, 0.13], [/\b(?:about|roughly|around|nearly|almost)?\s*a\s+dozen\b/gi, 9, 15],
];
export function quantities(plain: string): Quantity[] {
  const out: Quantity[] = [];
  for (const [r, lo, hi] of VAGUE) for (const m of plain.matchAll(r)) out.push({ lo, hi, approx: true, text: m[0].trim(), ends: [lo, hi], range: true, half: 0 });
  const val = (x: string, pct: boolean) => Number(x.replace(/,/g, '')) / (pct ? 100 : 1);
  for (const m of plain.matchAll(/(~\s*|\b(?:about|roughly|around|approximately|nearly|almost|some)\s+)?(?<![\w.])(\d[\d,]*(?:\.\d+)?)\s*(%|\s*percent\b)?(?:\s*(?:to|-|–|—)\s*(\d[\d,]*(?:\.\d+)?)\s*(%|\s*percent\b)?)?(?![\w.]*\d)/gi)) {
    const pct = Boolean(m[3] || m[5]), approx = Boolean(m[1]);
    if (!m[4] && !pct && /^(?:19|20)\d\d$/.test(m[2])) continue;
    const a = val(m[2], pct), b = m[4] ? val(m[4], pct) : a;
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    // Half of the last stated digit: 0.55 spans 0.545 to 0.555; 12% spans 11.5% to 12.5%.
    const half = 0.5 * 10 ** -((m[2].split('.')[1] || '').length) / (pct ? 100 : 1);
    const lo = Math.min(a, b), hi = Math.max(a, b), slack = approx ? 0.2 * hi : 0;
    out.push({ lo: lo - half - slack, hi: hi + half + slack, approx, text: m[0].trim(), ends: [lo, hi], range: Boolean(m[4]), half });
  }
  return out;
}
/** A stated value read at another's precision: 4.8 and 5.3 both round to "5"; 0.30 is "30%". */
const roundsTo = (x: number, q: Quantity, end: number) => Math.abs(x - end) <= q.half + 1e-9;
const overlaps = (a: Quantity, b: Quantity) => a.lo <= b.hi + 1e-9 && b.lo <= a.hi + 1e-9;

/** Greek letters and calligraphic symbols in a sentence's math, as content words: math shared between sentences is shared content. */
const symbols = (latex: string) => new Set([...latex.matchAll(/\\(alpha|beta|gamma|delta|epsilon|kappa|lambda|mu|nu|pi|rho|sigma|tau|phi|chi|psi|omega|theta|eta|mathcal\{[A-Z]\})/g)].map(m => 'sym:' + m[1]));
/** A recap block: TL;DR, Key Takeaways, or an FAQ answer. Repetition is its job. */
const isRecap = (p: Para) => p.role === 'summary' || Boolean(p.recap);


const MODEL = String.raw`\b(?:GPT|gpt|Claude|claude|Gemini|gemini|Llama|LLaMA|Qwen|DeepSeek|Mistral|Mixtral|Grok|Kimi|GLM|Gemma|Pythia|OLMo|Falcon|Sonnet|Opus|Haiku|PaLM|o[134])(?:[-\s]?(?:\d[\w.]*|[A-Z][a-z]+-?\d[\w.-]*|Coder|Code|Pro|Flash|Mini|Nano|Turbo|Instruct))+\b|\b[A-Z][A-Za-z]{2,}-\d+(?:\.\d+)?(?:-[A-Za-z0-9]+)*\b`;
const HARNESS = String.raw`\b(?:Claude Code|Codex(?: CLI)?|Gemini CLI|OpenHands|Terminus(?:[- ]?\d)?|SWE-[Aa]gent|Mini-SWE-Agent|Aider|Cursor|AIDE|Goose)\b`;
const NUMW = String.raw`(?:\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|twice|single|a single)`;
const RUNS = String.raw`\b${NUMW}\s+(?:independent\s+|valid\s+|repeated\s+)?(?:runs?|trials?|seeds?|attempts?|samples?|rollouts?|repetitions?|epochs?|rounds?|votes?|passes|times)\b|\bpass@\d+\b|\b(?:up to|at most|at least)\s+(?:\d+(?:\.\d+)?|\\[A-Z][A-Za-z]+|one|two|three|four|five|six|seven|eight|nine|ten)\b`;
const BUDGET = String.raw`\\\$\s?[\d\\]|\$\s?\d|\b\d+(?:\.\d+)?\s*(?:\\,)?\s*(?:s|sec|seconds|min|minutes|hours?|h|GPU[- ]hours?|tokens|USD)\b|\b(?:time|token|compute|cost|wall-clock)\s+(?:limit|budget|cap)\b|\btwice the\b[^.]{0,40}\b(?:budget|limit)\b|\b\d+(?:\.\d+)?\s*(?:x|\\times)\b|\b\d+(?:\.\d+)?[KMBT]\b|\\[A-Z][A-Za-z]*(?:Budget|Secs|Max|Rounds|Attempts|Size|Limit)[A-Za-z]*`;
// Time and token limits without currency: a cost reported in Results is a finding, not a setting.
const LIMIT = String.raw`\b\d+(?:\.\d+)?\s*(?:\\,)?\s*(?:s|sec|seconds|min|minutes|hours?|h|GPU[- ]hours?|tokens)\b|\b(?:time|token|compute|wall-clock)\s+(?:limit|budget|cap)\s+(?:of|is|was)\b|\btwice the\b[^.]{0,40}\b(?:budget|limit)\b|\\[A-Z][A-Za-z]*(?:Secs|Max|Rounds|Attempts|Limit)[A-Za-z]*`;
const THRESHOLD = String.raw`(?:at least|at most|more than|fewer than|less than|no more than|above|below|exceeds?|threshold of|\\geq|\\leq|>=|<=)\s*(?:\$?\d|half|a half|a quarter|a third|one|two|three|four|five|six)|\b\d+(?:\.\d+)?\s*\\%|\b0\.\d+\b`;
const DATE = String.raw`\b(?:19|20)\d\d\b|\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2}?,?\s*\d{4}\b`;
const EXEMPT = String.raw`\bone\s+(?:round|step|iteration|pass)\s+of\b|\b(?:one|two|three|four|five|six)\s+(?:independent\s+)?(?:modes?|criteria|conditions|steps|stages|components|parts|roles|ways|types|kinds|groups|phases|questions|requirements|properties|checks|reviewers?|judges?|verdicts|outcomes|levels|families|panels)\b`;
const ROLE_VERB = String.raw`\b(?:audits?|judges?|screens?|grades?|verif(?:y|ies)|annotates?|labels?|generates?|writes?|rewrites?|reviews?|serves? as|acts? as|plays?|as (?:the )?(?:judge|reviewer|verifier|annotator|teacher|grader|baseline|screen))\b`;
const FINDING = String.raw`\b(?:falls?|drops?|declines?|rises?|grows?|exceeds?|outperforms?|trails?|leads?|agrees?|correlates?|explains?|separates?|lowers?|raises?|stays?|holds?|lower|higher|more|fewer|less|than|find|finds|found|show|shows)\b`;
const PROC_START = String.raw`^\s*(?:To\s+(?:evaluate|test|measure|study|assess|examine|investigate|check|quantify)\b[^,]{0,80},\s*we\b|We\s+(?:run|ran|evaluate|evaluated|compute|computed|measure|measured|regress|regressed|classify|classified|re-evaluate|re-evaluated|sample|sampled|perform|performed|conduct|conducted)\b)`;
const POINTER_START = String.raw`^\s*(?:\\[Cc]ref\{(?:tab|fig|app|sec|alg)[^}]*\}|(?:Table|Figure|Fig\.|Section|Appendix)~?\\?(?:ref)?\{?[\w:.-]*\}?)\s+(?:gives|shows|lists|reports|presents|summari[sz]es|describes|follows|breaks\s+down|plots|compares|depicts|illustrates|details|sets\s+out|prices|splits)\b`;
// A finite verb in a caption or run-in head: auxiliaries, or a third-person -s verb ("Accuracy Falls with Depth", "the Prompt Matters"). Bare forms that double as nouns (change, cost, work, gain) do not count.
const FINITE = /\b(?:is|are|was|were|has|have|can|cannot|should|will|does|do|did|falls|rises|drops|grows|shows|stays|holds|outperforms|exceeds|matches|agrees|differs|increases|decreases|improves|beats|leads|trails|takes|keeps|needs|fails|passes|lowers|raises|fades|matters|helps|moves|changes|buys|captures|recovers|shrinks|decays|depends|pays|wins|hides|transfers|predicts|states|catches|disappears|tracks|saves|reaches|closes|flips|stops|goes|comes|explains|separates|correlates|doubles|halves|varies|remains|becomes|appears|reduces|requires|limits)\b/i;
// Headings: the original verb list plus third-person verbs that are rarely nouns (Work and Cost stay nouns).
const HEAD_VERB = /\b(?:is|are|was|were|does|do|has|have|needs?|keeps?|makes?|catches|shows?|holds?|leads?|improves?|harms?|disappears?|matters?|fails?|can|cannot|should|will|fades|recovers|shrinks|decays|depends|predicts|beats|outperforms|drops|falls|rises|grows|stays)\b/i;
const THRESHOLD_BEFORE = /(?:(?:more|less|fewer)\s+than|at\s+(?:least|most)|above|below|within|threshold\s+of|cutoff\s+of|behind\s+by)\s*(?:about\s+|roughly\s+)?$/i;
const SETUP_TITLE = /setup|experimental details|implementation details|evaluation (?:settings|protocol|details)|experimental design/i;
// A pointer back to where a number was first given.
const POINTER_BACK = /\((?:see\s+)?(?:Section|Sec\.|Figure|Fig\.|Table|Appendix)\s*~?\s*[\w\\{}:]+\)|\\[cC]?ref\{|\\autoref\{/;
const sentencesOf = (doc: Doc, roles?: Role[]) => doc.paras.filter(p => !roles || roles.includes(p.role)).flatMap(p => p.sentences.map((s, i) => ({ p, s, i })));
const sectionTitle = (doc: Doc, p: Para | null, fallback = '全文') => p ? p.section + (p.subsection ? ' / ' + p.subsection : '') : fallback;

/** A quote as people read it: a sentence or paragraph given in its measurement form (math as X) is shown from its
 *  LaTeX with the symbols kept, and any other LaTeX quote is made readable. */
function readableQuote(c: Ctx, p: Para | null, quote: string): string {
  const paras = p ? [p] : c.doc.paras;
  for (const q of paras) {
    const s = q.sentences.find(x => x.plain === quote);
    if (s) return toReadable(s.latex.replace(PANDOC_CITE, ' '), c.doc.macros);
    if (q.plain === quote) return toReadable(q.body.replace(PANDOC_CITE, ' '), c.doc.macros);
  }
  return /[\\$]|\{\[\}/.test(quote) ? toReadable(quote, c.doc.macros) : quote;
}
function emit(c: Ctx, p: Para | null, quote: string, detail = '', opts: { severity?: Severity; match?: string; section?: string; confidence?: number; problem?: string; fix?: string; cap?: number } = {}) {
  const fill = (s?: string) => (s || '').replace('{detail}', detail);
  c.out.push({ level: c.level.id, rule_id: c.rule.id, detector: c.det.id, severity: opts.severity || c.det.severity || c.rule.severity, quote: short(readableQuote(c, p, quote)), match: opts.match,
    paragraph: p?.key, section: opts.section || sectionTitle(c.doc, p), problem_zh: opts.problem ?? (fill(c.det.problem_zh) || detail), fix_zh: opts.fix ?? fill(c.det.fix_zh), confidence: opts.confidence ?? c.det.confidence ?? 1,
    ...(opts.cap !== undefined ? { cap: opts.cap } : {}) });
}
/** Spans inside quotation marks: quoted titles, prompts and prior claims are not the author's wording. */
const quoted = (text: string) => [...text.matchAll(/“[^”]*”|``[\s\S]*?''|"[^"\n]{2,200}"/g)].map(m => [m.index!, m.index! + m[0].length] as [number, number]);

// ---------------------------------------------------------------- generic regex runner
function runGeneric(c: Ctx, spec: RunSpec) {
  if (spec.genres && !spec.genres.includes(c.profile)) return;
  const flags = spec.flags ?? 'i';
  const patterns = [...(spec.match ? [re(spec.match, flags)] : []), ...(spec.deai || []).map(id => c.deai.get(id)).filter((r): r is RegExp => Boolean(r))];
  // The first hit outside quotation marks.
  const hitIn = (text: string) => {
    const q = quoted(text);
    for (const r of patterns) { r.lastIndex = 0; for (let m = r.exec(text); m; m = r.exec(text)) { if (!q.some(([a, b]) => m!.index >= a && m!.index < b)) return m[0]; if (!m[0]) r.lastIndex++; } }
    return null;
  };
  // Code in \texttt is not prose.
  const pick = (s: Sent) => spec.on === 'latex' ? s.latex : /\\texttt\{/.test(s.latex) ? toPlain(s.latex.replace(/\\texttt\{[^}]*\}/g, ' CODE ').replace(PANDOC_CITE, ' '), c.doc.macros) : s.plain;
  const hits: { p: Para | null; quote: string; match: string; section: number; low: boolean }[] = [];
  if (spec.unit === 'heading') {
    for (const h of c.doc.headings) { if (h.level > 3) continue; const m = hitIn(h.title); if (m) hits.push({ p: null, quote: h.title, match: m, section: h.section, low: false }); }
  } else {
    let lastSec = -1;
    for (const p of c.doc.paras) {
      const leadOfSection = p.sec !== lastSec; lastSec = p.sec;
      if (spec.sections && !spec.sections.includes(p.role)) continue;
      if (spec.skip?.includes(p.role)) continue;
      if (spec.skip_recap && isRecap(p)) continue;
      if (spec.skip_roadmap && p.role === 'intro' && /\b(?:remainder|rest)\s+of\s+(?:this|the)\s+(?:paper|report|post|work)|\b(?:is|are)\s+(?:organi[sz]ed|structured)\s+as\s+follows/i.test(p.plain)) continue;
      if (spec.skip_title && test(spec.skip_title, p.section + ' ' + p.subsection)) continue;
      const units: { s: Sent; prev?: Sent }[] =
        spec.unit === 'sentence' ? p.sentences.map((s, i) => ({ s, prev: p.sentences[i - 1] })) :
        spec.unit === 'first' ? p.sentences.slice(0, 1).map(s => ({ s })) :
        spec.unit === 'last' ? (p.sentences.length > 1 ? [{ s: p.sentences[p.sentences.length - 1], prev: p.sentences[p.sentences.length - 2] }] : []) :
        spec.unit === 'lead' ? (leadOfSection ? p.sentences.slice(0, 1).map(s => ({ s })) : []) :
        [{ s: { latex: p.body, plain: p.plain } }];
      for (const { s, prev } of units) {
        const text = pick(s), m = hitIn(text);
        if (!m) continue;
        if (spec.also && !test(spec.also, text, flags)) continue;
        if (spec.unless && test(spec.unless, text, flags)) continue;
        if (spec.unless_latex && test(spec.unless_latex, s.latex, flags)) continue;
        if (spec.skip_cited && cited(s.latex)) continue;
        if (spec.unless_prev && prev && test(spec.unless_prev, pick(prev), flags)) continue;
        hits.push({ p, quote: s.latex, match: m, section: p.sec, low: Boolean(spec.low_if && test(spec.low_if, text, flags)) });
      }
    }
  }
  const counts = new Map<number, number>();
  for (const h of hits) counts.set(h.section, (counts.get(h.section) || 0) + 1);
  for (const h of hits) {
    if (spec.group === 'section' && (counts.get(h.section) || 0) < (spec.min || 1)) continue;
    emit(c, h.p, h.quote, '', { match: h.match, section: h.p ? undefined : c.doc.sections[h.section]?.title, ...(h.low ? { severity: 'low' as Severity } : {}) });
  }
}

// ---------------------------------------------------------------- whole-paper measures (also shown in the panel)
const ROLE_ORDER = ['abstract', 'intro', 'method', 'setup', 'results', 'discussion', 'limitations', 'related', 'conclusion', 'other'];
/** A technical report about a benchmark (it names a benchmark, leaderboard or test suite in its title or summary, or keeps
 *  using the word): only then do the benchmark reports' section ranges and length cap apply. Other technical reports have
 *  no length bounds. */
export function benchmarkContext(doc: Doc) {
  const head = [doc.title, ...doc.paras.filter(p => p.role === 'abstract' || p.role === 'summary').map(p => p.plain)].join(' ');
  const BENCH = /\bbenchmark(?:s|ing)?\b|\bleaderboards?\b|\btest\s+suites?\b/gi;
  return (head.match(BENCH) || []).length > 0 || (doc.paras.map(p => p.plain).join(' ').match(BENCH) || []).length >= 5;
}
/** Whether the profile's length bounds apply to this document. */
export const boundsApply = (doc: Doc, profile?: ProfileId) => profile !== 'benchmark-report' || benchmarkContext(doc);
export function sectionShares(doc: Doc, level?: Level, profile?: ProfileId): { shares: Share[]; total: number; totalRange?: [number, number]; floatRange?: [number, number] } {
  const kept = doc.sections.filter(s => !/acknowledg|contribution|impact|ethic|availability|reproducib/i.test(s.title) && s.chars > 0);
  const total = kept.reduce((n, s) => n + s.chars, 0) || 1;
  const type = profile && boundsApply(doc, profile) ? level?.section_profiles?.types[profile] : undefined;
  const byRole = new Map<string, Share>();
  for (const s of kept) {
    const prev = byRole.get(s.role);
    if (prev) { prev.chars += s.chars; prev.title += ' + ' + s.title; } else byRole.set(s.role, { role: s.role, title: s.title, chars: s.chars, share: 0 });
  }
  const shares = [...byRole.values()].map(x => ({ ...x, share: Math.round(1000 * x.chars / total) / 10, range: type ? type.ranges[x.role] : undefined }))
    .sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role));
  return { shares, total, totalRange: type ? type.total_chars : undefined, floatRange: type ? type.floats_main_text : undefined };
}
const ROADMAP = /^(?:the\s+(?:remainder|rest)|our\s+contributions|in\s+summary,?\s+our)/i;
/** The paragraphs that state the paper's claim up front: the abstract, or
 *  without one the summary box (TL;DR, Key Takeaways). `shape` keeps only
 *  running prose, for checks of an abstract's arc. */
const absParas = (doc: Doc, shape = false) => {
  const abs = doc.paras.filter(p => p.role === 'abstract');
  return abs.length ? abs : doc.paras.filter(p => p.role === 'summary' && !(shape && p.list));
};
export function storyUnits(doc: Doc): StoryUnit[] {
  // Without an abstract, the summary box's running prose (the TL;DR) is the claim; its bullet list holds the numbers.
  const hasAbstract = doc.paras.some(p => p.role === 'abstract');
  const abs = absParas(doc, !hasAbstract).flatMap(p => p.sentences);
  const claim = hasAbstract ? abs.filter(s => /\bwe\s+(?:show|find|introduce|demonstrate|present)\b|\d/i.test(s.plain)) : [];
  const intro = doc.paras.filter(p => p.role === 'intro' && !p.list && !ROADMAP.test(p.plain));
  const concl = doc.paras.filter(p => p.role === 'conclusion');
  const units: StoryUnit[] = [
    { name: '标题', text: doc.title },
    { name: doc.paras.some(p => p.role === 'abstract') ? '摘要主张句' : '摘要框主张句', text: (claim.length ? claim : abs).map(s => s.plain).join(' '), display: (claim.length ? claim : abs).map(s => toReadable(s.latex.replace(PANDOC_CITE, ' '), doc.macros)).join(' ') },
    { name: '引言末段', text: intro.length ? intro[intro.length - 1].plain : '', display: intro.length ? toReadable(intro[intro.length - 1].body.replace(PANDOC_CITE, ' '), doc.macros) : '' },
    { name: '结论首两句', text: concl.length ? concl[0].sentences.slice(0, 2).map(s => s.plain).join(' ') : '', display: concl.length ? concl[0].sentences.slice(0, 2).map(s => toReadable(s.latex.replace(PANDOC_CITE, ' '), doc.macros)).join(' ') : '' },
  ];
  const a = content(units[1].text);
  for (const u of units) if (u !== units[1] && u.text) u.overlap = Math.round(100 * jaccard(a, content(u.text))) / 100;
  return units;
}

// ---------------------------------------------------------------- structural and metric detectors
type Impl = (c: Ctx) => void;
const intro = (d: Doc) => d.paras.filter(p => p.role === 'intro');
const items = (p: Para) => p.body.split(/\\item\b/).slice(1).map(s => s.replace(/\\end\{(?:itemize|enumerate)\}[\s\S]*$/, '').trim()).filter(Boolean);
const absSents = (d: Doc, shape = false) => absParas(d, shape).flatMap(p => p.sentences.map(s => ({ p, s })));
const CLOSERS = ['paves-the-way', 'opens-avenues', 'step-toward', 'lay-foundation', 'exciting-directions'];
const anyDeai = (c: Ctx, ids: string[], text: string) => ids.some(id => { const r = c.deai.get(id); return r ? first(r, text) !== null : false; });

const IMPLS: Record<string, Impl> = {
  // story
  storyClaim(c) {
    // A title that is a question is checked by containment: its content words should appear in the claim; an artifact name with a subtitle is judged by the subtitle.
    const all = storyUnits(c.doc), claimUnit = all[1];
    const title = c.doc.title.includes(':') ? c.doc.title.split(':').slice(1).join(':') : c.doc.title;
    const question = /\?\s*$|^(?:how|why|what|when|where|which|does|do|is|are|can|should|will)\b/i.test(title.trim());
    const units = all.filter(u => u.text && u.overlap !== undefined && !(u.name === '标题' && (title.split(/\s+/).length <= 4 || question)));
    const low = units.filter(u => (u.overlap ?? 1) < 0.15);
    if (question && claimUnit.text) {
      const words = [...content(title)], claim = content(claimUnit.text), cover = words.filter(w => claim.has(w)).length / Math.max(1, words.length);
      if (cover < 0.6) low.push({ name: '标题', text: c.doc.title, overlap: Math.round(100 * cover) / 100 });
    }
    if (low.length) emit(c, absParas(c.doc)[0] || null, low.map(u => `${u.name}:${u.text}`).join(' | '), units.map(u => `${u.name} ${u.overlap}`).join(','));
  },
  titleClaim(c) {
    const t = c.doc.title; if (!t || c.doc.subtitle) return;
    if (t.split(/\s+/).length <= 4 && !/[:?]/.test(t) && !/\b(?:is|are|do|does|can|makes?|shows?|holds?|fails?|needs?|keeps?|beats?|matters?)\b/i.test(t)) emit(c, null, t, '', { section: '标题' });
  },
  abstractVerb(c) {
    const head = absSents(c.doc, true).slice(0, 4);
    // A declarative sentence with a quantified result states the finding as well as "we show" does.
    const quantified = (plain: string, latex: string) => (numberTokens(latex, c.doc).length > 0 || /\b(?:about|roughly|nearly|almost)\s+(?:half|a\s+(?:third|quarter|dozen)|twice)|\b(?:half|twice|a\s+dozen)\b/i.test(plain))
      && /\b(?:is|are|was|were|fix(?:es)?|recovers?|captures?|saves?|falls?|drops?|rises?|stays?|holds?|reaches?|gains?|cuts?|lowers?|raises?|can\s+be|predicts?|solves?|passes?|beats?)\b/i.test(plain) && !/^\s*we\s+(?:propose|introduce|present|build|release)\b/i.test(plain);
    if (head.length && !head.some(x => /\b(?:we|here we)\s+(?:show|find|introduce|present|prove|demonstrate|establish|identify|report)\b/i.test(x.s.plain) || quantified(x.s.plain, x.s.latex))) emit(c, head[0].p, head.map(x => x.s.latex).join(' '), '', c.blog ? { severity: 'low' } : {});
  },
  abstractNumbers(c) {
    // A range ("from 41% to 12%", "0.86 to 0.94") is one headline; a blog's summary box may carry more numbers than an abstract.
    const all = absSents(c.doc, true); if (!all.length) return;
    const limit = c.blog ? 5 : 3;
    const n = all.reduce((k, x) => k + numberTokens(x.s.latex, c.doc, false, true).length, 0);
    if (n > limit) emit(c, all[0].p, all.filter(x => numberTokens(x.s.latex, c.doc).length).map(x => x.s.latex).join(' '), `共 ${n} 个数字,超过 ${limit} 个`);
    for (const x of all) if (/\d\s*%/.test(x.s.plain) && !/\b(?:than|from|to|vs\.?|against|of the|of\s+\w+|compared|over|relative)\b/i.test(x.s.plain)) emit(c, x.p, x.s.latex, '这个百分比没有参照');
  },
  abstractClose(c) {
    const all = absSents(c.doc, true); if (!all.length) return;
    const { p, s } = all[all.length - 1];
    const bare = numberTokens(s.latex, c.doc).length > 0 && !/\b(?:show|suggest|indicate|mean|so|therefore|can|allow|enable)\b/i.test(s.plain);
    if (bare || anyDeai(c, CLOSERS, s.plain) || /\b(?:we\s+(?:release|open-source|publish)|code\s+(?:is|will\s+be)\s+available)\b/i.test(s.plain)) emit(c, p, s.latex);
  },
  scopeTravels(c) {
    const lim = c.doc.paras.filter(p => p.role === 'limitations' && !isRecap(p));
    const claims = (absParas(c.doc).concat(c.doc.paras.filter(p => p.role === 'conclusion')).map(p => p.plain).join(' ')).toLowerCase();
    let n = 0;
    for (const p of lim) for (const s of p.sentences) {
      // The scope phrase runs to its head noun (models, checkpoints, datasets, languages ...), so "the three Atlas, Orion and Nova checkpoints" stays whole.
      const m = /\b(?:limited\s+to|covers?\s+only|only\s+(?:on|in|for)|(?:have|has)\s+not\s+(?:yet\s+)?(?:been\s+)?(?:applied|tested|evaluated|run)\s+(?:it\s+|them\s+|the\s+\w+\s+)?(?:on|to|in|beyond)|untested\s+(?:on|in|for))\s+((?:[\w.-]+,?\s+(?:and\s+|or\s+)?){0,8}?(?:models?|checkpoints?|datasets?|benchmarks?|languages?|domains?|tasks?|settings?|families|stages?|sizes?|scales?|hardware|GPUs?)\b|(?:[\w-]+\s+){0,3}[\w-]+)/i.exec(s.plain);
      if (!m || n >= 5) continue;
      const words = [...content(m[1])].filter(w => w.length > 3);
      if (words.length && !words.some(w => claims.includes(w))) { emit(c, p, s.latex, m[1]); n++; }
    }
  },
  claimTrace(c) {
    const results = c.doc.paras.filter(p => p.role === 'results');
    if (!results.length) return;
    const resLatex = results.map(p => p.body).join('\n'), res = results.map(p => ({ set: content(p.plain), nums: quantities(p.plain) }));
    // Context and gap sentences and release statements are not claims. A summary box states its claims in rounded words
    // (about half, about a dozen): each clause is traced by its key nouns, or by an approximate number that overlaps a value
    // in a results paragraph about the same thing.
    const cands = absParas(c.doc).concat(c.doc.paras.filter(p => p.role === 'conclusion')).flatMap(p => p.sentences.map(s => ({ p, s })))
      .filter(x => /\b(?:show|shows|find|finds|lower|raise|stay|stays|keep|keeps|agree|cost|costs|drop|drops|fall|falls|outperform\w*|recovers?|captures?|saves?)\b/i.test(x.s.plain) || numberTokens(x.s.latex, c.doc).some(t => t.startsWith('\\')) || quantities(x.s.plain).some(q => q.approx))
      .filter(x => !/\b(?:however|remains?\s+(?:open|unclear|unknown)|lack|we\s+(?:release|open-source)|is\s+available|are\s+available)\b/i.test(x.s.plain))
      // A recommendation to readers (we urge, maintainers can, builders should) is an implication, not a result to trace.
      .filter(x => !/\bwe\s+(?:also\s+)?(?:urge|recommend|suggest|encourage)\b|\b(?:should|must)\b|\b(?:maintainers|practitioners|developers|builders|researchers|users|readers|designers)\s+(?:\w+\s+)?(?:can|could|should|may|need)\b/i.test(x.s.plain));
    for (const { p, s } of cands) {
      const macros = numberTokens(s.latex, c.doc).filter(t => t.startsWith('\\'));
      if (macros.some(m => resLatex.includes(m))) continue;
      const whole = content(s.plain);
      if (res.some(r => jaccard(whole, r.set) >= 0.25 || shared(whole, r.set) >= Math.max(4, whole.size * 0.6))) continue;
      const clauses = s.plain.split(/;\s+|,\s+(?:and|but|while|whereas)\s+/).reduce<string[]>((acc, x) => { if (acc.length && content(x).size < 4) acc[acc.length - 1] += ' ' + x; else acc.push(x); return acc; }, []);
      const open = clauses.filter(cl => {
        const set = content(cl), qs = quantities(cl);
        if (res.some(r => shared(set, r.set) >= Math.max(3, Math.ceil(set.size * 0.5)))) return false;
        return !res.some(r => shared(set, r.set) >= 2 && qs.some(q => r.nums.some(n => overlaps(q, n))));
      });
      if (open.length) emit(c, p, s.latex, short(open[0], 120), { severity: 'low' });
    }
  },
  spine(c) {
    // Whether a secondary finding is summarised in aggregate needs a reader; the code flags candidates at low severity.
    const abs = absSents(c.doc).map(x => content(x.s.plain));
    for (const p of c.doc.paras.filter(q => q.role === 'intro' || q.role === 'conclusion')) for (const s of p.sentences)
      if (/\bwe\s+(?:also|further|additionally)\s+(?:show|find|demonstrate)|\bwe\s+(?:also\s+)?urge\b/i.test(s.plain) && !abs.some(a => shared(a, content(s.plain)) >= 3)) emit(c, p, s.latex, '', { severity: 'low' });
  },
  contributionVerbs(c) {
    for (const p of intro(c.doc).filter(q => q.list)) {
      const list = items(p).map(it => { const plain = toPlain(it, c.doc.macros); return { it, activity: /^\s*we\s+(?:propose|build|release|present|introduce|develop|design|conduct|provide|construct|curate|open-source)\b/i.test(plain) && !/\b(?:show|find|demonstrate|reveal|establish)\b/i.test(plain) }; });
      // An artifact bullet is fine next to bullets that carry findings: low; a list mostly of activities is the problem.
      const mostly = list.filter(x => x.activity).length > list.length / 2;
      for (const x of list) if (x.activity) emit(c, p, x.it, '', { severity: mostly ? 'medium' : 'low' });
    }
  },
  abstractShape(c) {
    // A blog's summary box is inverted-pyramid by design; the gap is checked in its introduction instead (model diagnosis).
    if (!c.doc.paras.some(p => p.role === 'abstract')) return;
    const all = absSents(c.doc, true); if (all.length < 3) return;
    const gap = all.findIndex(x => /\b(?:however|but|yet|still|remain|lack|cannot|fail|do\s+not|does\s+not|unknown|unclear|saturate)/i.test(x.s.plain));
    const res = all.findIndex(x => numberTokens(x.s.latex, c.doc).length > 0 || /\bwe\s+(?:show|find)\b/i.test(x.s.plain));
    if (gap < 0) emit(c, all[0].p, all.slice(0, 3).map(x => x.s.latex).join(' '), '找不到缺口句(现有方法做不到什么)');
    else if (res >= 0 && res < gap) emit(c, all[res].p, all[res].s.latex, '结果出现在缺口之前');
  },
  requiredSections(c) {
    // Absence is a finding, not a pass: the parts a reader of this genre expects. A paper or report needs an abstract, an
    // introduction and a conclusion; a blog needs a closing section that answers its question (a summary box at the top
    // does not replace it).
    // A recognised summary box (TL;DR, Key Takeaways) does the abstract's job in any genre. Each missing part carries its own
    // message, and while one is missing the level score is capped at 75: a missing part costs at least a high-severity cluster.
    const roles = new Set<Role>(c.doc.sections.map(s => s.role));
    if (c.doc.paras.some(p => p.role === 'summary')) roles.add('abstract');
    const last = c.doc.sections[c.doc.sections.length - 1]?.title || '';
    const parts: { role: Role; name: string; problem: string; fix: string }[] = [
      { role: 'abstract', name: '摘要', problem: '缺少摘要:正文前既没有 abstract 环境,也没有 TL;DR 或 Key Takeaways 摘要框。缺失不能当作通过:读者读到正文之前不知道主张和证据。', fix: '在正文前加一段摘要(博客可以是 TL;DR 摘要框),写出问题、缺口、主张和一两个关键数字。' },
      { role: 'intro', name: '引言节', problem: '缺少引言节:正文没有一节交代问题、缺口和本文的回答。缺失不能当作通过。', fix: '在摘要之后加引言,按「领域、缺口、本文做了什么、发现了什么」写三到五段。' },
      { role: 'conclusion', name: '结论节', problem: `缺少结论节(Conclusion、Takeaways 或 Wrapping Up),最后一节是「${last}」。缺失不能当作通过:读者找不到回答缺口、点名读者和外推范围的那一节。`, fix: '在文末加一节结论(博客可以叫 Takeaways),用一两段回答开头的问题、说清对谁有用、适用到哪里为止;已经写在别的节里的结论段落挪过去。' },
    ];
    const need = c.blog ? parts.filter(x => x.role === 'conclusion') : parts;
    for (const x of need) if (!roles.has(x.role))
      emit(c, null, `(没有${x.name})`, '', { section: '全文', severity: 'high', problem: x.problem, fix: x.fix, cap: 75 });
  },
  mixedBases(c) {
    // A summary range that spans two sample bases. The text declares a second base for part of its population (a sentence
    // saying some results are not directly comparable or sit on a different cohort, or the same population counted in
    // different units: 500 prompts here, 200 sequences there); a range in the abstract or summary box whose two ends come
    // from different table rows or sentences then mixes them unless the summary names the base.
    const body = c.doc.paras.filter(p => p.role !== 'summary' && p.role !== 'abstract');
    const NONCOMP = /\bnot\s+(?:directly\s+|strictly\s+)?comparable\b|\bcannot\s+be\s+compared\s+directly\b|\bnot\s+(?:be\s+)?compared\s+directly\b|\b(?:not|rather\s+than)\s+on\s+(?:exactly\s+)?the\s+same\s+footing\b|\b(?:smaller|larger|different|separate)\s+(?:[\d,]+-\w+\s+)?(?:cohort|sample|subset|prompt\s+set|split)\b/i;
    const marker = body.flatMap(p => p.sentences).find(s => NONCOMP.test(s.plain));
    const UNITS = 'prompts?|sequences?|trajectories|trajectory|samples?|examples?|tasks?|instances?|problems?|questions?|episodes?|conversations?|documents?|requests?';
    const bases = new Map<string, Set<string>>();
    for (const s of body.flatMap(p => p.sentences)) if (/\b(?:each|every|per)\s+(?:of\s+the\s+)?(?:\w+\s+){0,3}?(?:models?|checkpoints?|systems?|agents?)\b|\bcohort\b/i.test(s.plain))
      for (const m of s.plain.matchAll(new RegExp(String.raw`\b(\d[\d,]{1,})(?:-|\s+)(?:[a-z]+\s+)?(${UNITS})\b`, 'gi'))) { const u = m[2].toLowerCase().replace(/ies$/, 'y').replace(/s$/, ''); bases.set(u, (bases.get(u) || new Set()).add(m[1].replace(/,/g, ''))); }
    const units = new Set(bases.keys()), twoBases = [...bases.values()].some(v => v.size >= 2) || units.size >= 2;
    if (!marker && !twoBases) return;
    // Where each value appears: body sentences and table rows; a range written whole counts as neither end.
    const spots: { id: string; vals: number[] }[] = [];
    const points = (t: string) => quantities(t).filter(q => !q.range && !q.approx).map(q => q.ends[0]);
    body.forEach((p, k) => p.sentences.forEach((s, i) => spots.push({ id: `${k}s${i}`, vals: points(s.plain) })));
    // Tables are not prose paragraphs: their rows come from the sections' source.
    c.doc.sections.forEach((sec, k) => { for (const m of sec.text.matchAll(/\\begin\{(longtable|tabular\*?|tabularx)\}([\s\S]*?)\\end\{\1\}/g))
      m[2].split(/\\\\/).forEach((row, r) => spots.push({ id: `t${k}.${m.index}.${r}`, vals: /&/.test(row) ? points(toPlain(row.replace(/&/g, ' ; '), c.doc.macros)) : [] })); });
    // The summary item a sentence belongs to (a Key Takeaways bullet), for the population it speaks about.
    // In a running paragraph (an abstract) the population is named in the sentence itself.
    const itemOf = (p: Para, latex: string) => { const head = latex.replace(/^\s*\\item\b\s*/, '').slice(0, 40); return p.list ? items(p).find(it => it.includes(head)) || latex : latex; };
    const POPULATION = /\b(?:all|every|each|across)\s+(?:the\s+)?(?:\w+\s+){0,3}?(?:models?|checkpoints?|systems?|agents?|tasks?|datasets?|families)\b|\b(?:\d+|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|twenty)\s+(?:\w+\s+){0,3}?(?:models?|checkpoints?|systems?|agents?|families)\b/i;
    for (const x of absSents(c.doc)) {
      if (/\b(?:cohort|per[- ](?:prompt|sequence|request)|subset|not\s+directly\s+comparable|on\s+(?:the\s+)?same\s+(?:prompts|footing|cohort))\b/i.test(x.s.plain)) continue;
      // Only a range stated over a population (nine models, every model) can pool two bases.
      if (!POPULATION.test(toPlain(itemOf(x.p, x.s.latex), c.doc.macros))) continue;
      const mixed = quantities(x.s.plain).filter(q => q.range && !q.approx).filter(q => {
        const at = q.ends.map(e => new Set(spots.filter(s => s.vals.some(v => roundsTo(v, q, e))).map(s => s.id)));
        return at[0].size > 0 && at[1].size > 0 && ![...at[0]].some(id => at[1].has(id));
      }).map(q => ({ token: q.text }));
      if (!mixed.length) continue;
      const why = marker ? `正文说「${short(marker.plain, 110)}」` : `正文里同一批对象有不同的样本口径(${[...bases.entries()].map(([u, v]) => [...v].map(n => `${n} ${u}`).join('、')).join(';')})`;
      emit(c, x.p, x.s.latex, `${mixed.map(m => m.token).join('、')} 的两端来自不同的行或句子,${why}`);
    }
  },
  headlineNumbers(c) {
    // A number in the title or a figure's title sentence is a headline. It should be one of the summary's numbers, or carry
    // its source (which model, which aggregate); a single value that sits inside a summary range without saying which member
    // it is, or a value found nowhere in the text, does not trace.
    const summary = absSents(c.doc).flatMap(x => quantities(x.s.plain));
    if (!summary.length) return;
    const prose = c.doc.paras.filter(p => p.role !== 'summary' && p.role !== 'abstract').flatMap(p => quantities(p.plain));
    const POINTER = new RegExp(String.raw`\b(?:on|for|in|of)\s+(?:the\s+)?[A-Z][\w.-]*\d|\b(?:median|mean|average|typical|best|worst|pooled|overall|each|every|per)\b|\\[cC]?ref\{|\(|${MODEL}`);
    const heads = [{ text: c.doc.title, where: '标题' }, ...c.doc.floats.map(f => ({ text: toPlain(f.caption, c.doc.macros).split(/(?<=[.!?])\s+/)[0] || '', where: c.doc.sections[f.section]?.title || '图表' }))];
    for (const h of heads) {
      if (!h.text || POINTER.test(h.text)) continue;
      const bad: string[] = [];
      for (const q of quantities(h.text).filter(q => !q.approx && !q.range && /%|\./.test(q.text))) {
        const v = q.ends[0];
        // One of the summary's own numbers (a value or a range end, at the summary's precision) traces.
        if (summary.some(s => !s.approx && s.ends.some(e => roundsTo(v, s, e) && roundsTo(e, q, v)))) continue;
        const inside = summary.find(s => s.range && !s.approx && v > s.ends[0] && v < s.ends[1]);
        if (inside) bad.push(`${q.text} 落在摘要的范围「${inside.text}」里,没说是哪一个`);
        else if (!prose.some(p => !p.approx && p.ends.some(e => roundsTo(v, p, e)))) bad.push(`${q.text} 在摘要和正文里都找不到`);
      }
      if (bad.length) emit(c, null, h.text, bad.join(';'), { section: h.where });
    }
  },
  pendingSettled(c) {
    // An analysis described as still running in one place (a caption, a reading guide, an FAQ answer) and stated as a settled
    // conclusion elsewhere. The topic is the pending sentence with its subsection, run-in head and figure title; a sentence
    // elsewhere that shares at least three of its content words, makes a finding and carries no hedge or scope qualifier
    // (may, so far, at the document level) is reported.
    const PENDING = /\b(?:still\s+(?:running|underway|in\s+progress|being\s+(?:run|computed|evaluated|collected))|(?:is|are)\s+(?:ongoing|in\s+progress|pending|underway)|not\s+yet\s+(?:finished|complete[d]?|run|available|done|in)|ha(?:ve|s)\s+not\s+(?:yet\s+)?finished|will\s+(?:be\s+)?(?:report(?:ed)?|update[d]?|add(?:ed)?)\s+(?:in|when|once)|results?\s+(?:are\s+)?pending|work\s+in\s+progress)\b/i;
    const HEDGE = /\b(?:may|might|could|so\s+far|prelim\w*|tentative\w*|we\s+expect|expected|appears?\s+to|seems?\s+to|for\s+now|not\s+yet|pending|until|(?:at|on)\s+the\s+[\w-]+\s+level|[\w-]+-level|if\b|whether)\b/i;
    // Words most paragraphs use (the paper's own domain: model, expert, benchmark) say nothing about which analysis is meant.
    const df = new Map<string, number>(); for (const p of c.doc.paras) for (const w of content(p.plain)) df.set(w, (df.get(w) || 0) + 1);
    const common = (w: string) => (df.get(w) || 0) > 0.2 * c.doc.paras.length;
    const GENERIC = new Set(['still', 'running', 'run', 'suite', 'check', 'result', 'number', 'value', 'higher', 'lower', 'elsewhere', 'post', 'paper', 'report', 'every', 'step']);
    const topicOf = (plain: string, extra: string) => new Set([...content(plain + ' ' + extra)].filter(w => !GENERIC.has(w) && !common(w)));
    const pend: { topic: Set<string>; text: string; para?: string }[] = [];
    for (const p of c.doc.paras) for (const s of p.sentences) if (PENDING.test(s.plain)) pend.push({ topic: topicOf(s.plain, `${p.subsection} ${p.runin}`), text: s.plain, para: p.key });
    for (const f of c.doc.floats) for (const t of [f.caption, f.note || '']) { const plain = toPlain(t, c.doc.macros); for (const s of plain.split(/(?<=[.!?;])\s+/)) if (PENDING.test(s)) pend.push({ topic: topicOf(s, `${toPlain(f.caption, c.doc.macros).split(/(?<=[.!?])\s+/)[0]} ${f.subsection}`), text: s }); }
    if (!pend.length) return;
    let n = 0;
    const seen = new Set<string>();
    for (const p of c.doc.paras) for (const s of p.sentences) {
      if (n >= 3 || PENDING.test(s.plain) || HEDGE.test(s.plain) || /\?\s*$/.test(s.plain) || /\b(?:should|must|need\s+to|we\s+(?:urge|ask|recommend))\b/i.test(s.plain) ||!(new RegExp(FINDING, 'i').test(s.plain) || /\b(?:barely|hardly|does\s+not|do\s+not|did\s+not|no\s+longer|never|always|works?|transfers?|changes?)\b/i.test(s.plain))) continue;
      const set = content(s.plain);
      const hit = pend.find(x => x.para !== p.key && shared(set, x.topic) >= 3);
      if (!hit || seen.has(s.plain)) continue;
      seen.add(s.plain); n++;
      emit(c, p, s.latex, `另一处说「${short(hit.text, 100)}」`, { severity: isRecap(p) || p.role === 'summary' || p.role === 'abstract' || p.role === 'conclusion' ? 'high' : 'medium' });
    }
  },
  conclusionClose(c) {
    const ps = c.doc.paras.filter(p => p.role === 'conclusion'); if (!ps.length) return;
    const sents = ps.flatMap(p => p.sentences.map(s => ({ p, s })));
    for (const x of sents) if (anyDeai(c, CLOSERS, x.s.plain) || /\bwe\s+hope\s+(?:that\s+)?(?:our|this)\s+work\b/i.test(x.s.plain)) emit(c, x.p, x.s.latex, '以「为未来铺路 / 希望本工作」这类套话收尾');
    const head = sents.slice(0, 3);
    if (head.length && /^\s*(?:in\s+this\s+(?:paper|work|report),?\s+)?we\s+(?:have\s+)?(?:introduced|presented|proposed|described|developed)\b/i.test(head[0].s.plain)
      && !head.some(x => /\b(?:practitioners|maintainers|developers|builders|researchers|users)\s+(?:can|should|must|need)\b|\bwe\s+urge\b|\b(?:show|showed|find|found)\b/i.test(x.s.plain))) emit(c, head[0].p, head[0].s.latex, '开头在复述方法,没有给出缺口的答案');
  },
  limitationsReal(c) {
    const ps = c.doc.paras.filter(p => (p.role === 'limitations' || /limitation/i.test(p.subsection)) && !isRecap(p));
    if (!ps.length) {
      // A short paper may carry its limitations in a combined discussion or conclusion.
      const folded = c.doc.paras.filter(p => p.role === 'discussion' || p.role === 'conclusion').flatMap(p => p.sentences.map(s => s.plain)).filter(s => /\blimitation|\b(?:only|untested|cannot|does\s+not)\b/i.test(s)).length;
      if (folded < 2) emit(c, null, '(没有 Limitations 节)', '缺失,没有单独写局限', { section: '全文' });
      return;
    }
    const sents = ps.flatMap(p => p.sentences.map(s => s.plain));
    const gap = sents.filter(s => /\b(?:only|not|untested|cannot|does\s+not|rests\s+on|assumes?)\b/i.test(s)).length;
    const future = sents.filter(s => /\bfuture\s+work|could\s+(?:extend|explore)|we\s+plan\b/i.test(s)).length;
    if (gap < 2 || future > gap) emit(c, ps[0], ps[0].sentences[0]?.latex || '', `只有 ${gap} 句写出具体缺口,${future} 句在谈未来工作`);
  },
  promisesTested(c) {
    const promises = intro(c.doc).filter(p => p.list).flatMap(p => items(p).map(t => ({ p, t, set: content(toPlain(t, c.doc.macros)), refs: [...t.matchAll(/\\[cC]ref\{([^}]+)\}/g)].map(m => m[1]) })));
    // Only sections titled as results: a section placed after the setup may be a method extension.
    const resSecs = c.doc.sections.filter(s => s.role === 'results' && s.named);
    const tests = resSecs.flatMap(s => s.subsections.map(sub => {
      const p = c.doc.paras.find(q => q.sec === s.index && q.subsection === sub);
      return { sub, p, set: content(sub + ' ' + (p?.sentences[0]?.plain || '')), label: (s.text.match(new RegExp(String.raw`\\subsection\*?\{${sub.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\}\s*\\label\{([^}]+)\}`)) || [])[1] };
    }));
    if (!promises.length || !tests.length) return;
    // A heading whose words the introduction already uses counts as promised.
    const introSet = content(intro(c.doc).map(p => p.plain).join(' '));
    for (const t of tests) if (!promises.some(pr => jaccard(pr.set, t.set) >= 0.2 || (t.label && pr.refs.some(r => r.includes(t.label!))))
      && shared(content(t.sub), introSet) < Math.max(1, Math.ceil(content(t.sub).size / 2)))
      emit(c, t.p || null, t.sub, `结果小节「${t.sub}」不对应引言贡献列表里的任何一项。`, { severity: 'low' });
  },
  abstractReuse(c) {
    // The last intro paragraph may restate the central claim (N1 wants the same words there).
    const ips = intro(c.doc).filter(p => !p.list && !ROADMAP.test(p.plain)), last = ips[ips.length - 1];
    const intros = intro(c.doc).filter(p => p !== last).flatMap(p => p.sentences.map(s => ({ p, set: content(s.plain) })));
    for (const x of absSents(c.doc)) { const a = content(x.s.plain); if (intros.some(i => jaccard(a, i.set) >= 0.7 && shared(a, i.set) >= 6)) emit(c, x.p, x.s.latex); }
  },

  // framework
  methodSettings(c) {
    const cats: [string, string][] = [['模型或框架名', MODEL + '|' + HARNESS], ['运行次数', RUNS], ['预算', BUDGET], ['阈值', THRESHOLD], ['日期', DATE]];
    for (const sec of c.doc.sections.filter(s => s.role === 'method')) {
      // A running example describes task content, not settings.
      const ps = c.doc.paras.filter(p => p.sec === sec.index && p.role === 'method' && !/example/i.test(p.runin) && !/^\s*(?:for\s+example|for\s+instance|consider)\b/i.test(p.plain));
      const flagged: { p: Para; s: Sent; tags: string[]; hard: boolean }[] = [];
      for (const p of ps) for (const s of p.sentences) {
        // Inline math is formalism (N \geq 1), not a setting.
        const t = noArgs(s.latex).replace(/\$[^$\d]*\$/g, 'VAR').replace(/\\\([\s\S]*?\\\)/g, 'VAR').replace(new RegExp(EXEMPT, 'gi'), ' ');
        // A model named to cite prior work, or a harness named to say what the formulation is compatible with, is not a setting.
        const nameOk = cited(s.latex) || /\b(?:compatible|supports?|works?\s+with|such\s+as|as\s+in|e\.g\.)\b/i.test(s.plain);
        const tags = cats.filter(([n, r]) => !(n === '模型或框架名' && nameOk) && new RegExp(r, r === MODEL + '|' + HARNESS ? '' : 'i').test(t)).map(([n]) => n);
        const macro = [...t.matchAll(/\\([A-Za-z]+)(?![A-Za-z])/g)].some(m => c.doc.numberMacros.has(m[1]));
        if (macro && !tags.includes('数字宏')) tags.push('数字宏');
        if (tags.length) flagged.push({ p, s, tags, hard: tags.includes('模型或框架名') || tags.includes('预算') });
      }
      const density = 1000 * flagged.length / Math.max(1, sec.chars);
      for (const f of flagged) if (f.hard || density > 0.5) emit(c, f.p, f.s.latex, f.tags.join('、'), { severity: f.hard ? 'high' : 'medium' });
    }
  },
  settingsOutsideSetup(c) {
    // A setting is configured, not reported: the sentence needs a configuring verb or phrase. Results that only state a value
    // for a named model, sentences about cited work, recap blocks and the Limitations section are not settings.
    const CONFIG = String.raw`\b(?:we|each|every)\s+(?:\w+\s+){0,2}?(?:use[ds]?|train(?:ed|s)?|ran|run|re-?ran|replay(?:ed|s)?|sampl(?:e|ed|es)|fork(?:ed|s)?|set|draw|drew|fix(?:ed|es)?|cap(?:ped|s)?|limit(?:ed|s)?|allow(?:ed|s)?|repeat(?:ed|s)?|collect(?:ed|s)?|record(?:ed|s)?|held|hold|give|gave|keep|kept|start(?:ed|s)?|distill(?:ed|s)?|fit(?:ted|s)?|chose|choose|select(?:ed|s)?)\b|\bat\s+temperature\b|\btop-p\b|\bwith\s+(?:a|an)\s+(?:budget|limit|timeout|cap)\b|\b(?:allows?|uses?|gets?|keeps?)\s+(?:only\s+)?(?:one|two|three|four|five|a\s+single|\d+)\s+(?:runs?|attempts?|seeds?|rounds?|samples?)\b`;
    const roles: Role[] = ['results', 'discussion', 'other'];
    let n = 0;
    for (const p of c.doc.paras.filter(q => roles.includes(q.role) && !isRecap(q))) p.sentences.forEach((s, i) => {
      const t = noArgs(s.latex);
      if (cited(s.latex) || /\b(?:its|their)\s+(?:model|setup|study|paper)\b|\bthey\s+(?:use|ran|train)/i.test(s.plain)) return;
      const model = new RegExp(`(?:${MODEL}|${HARNESS})`).exec(t);
      const role = model && new RegExp(ROLE_VERB, 'i').test(t.slice(Math.max(0, model.index - 80), model.index + model[0].length + 80));
      // A sample size configured in place (we used a cohort of 300 sequences, we replayed on 4 nodes) is a setting too.
      const SAMPLE = String.raw`\b\d[\d,]*\s+(?:[a-z-]+\s+){0,2}?(?:sequences|prompts|trajectories|forks|fork\s+points|branches|ranks|GPUs|nodes)\b|\bcohort\s+of\s+\d`;
      const setting = new RegExp(`${RUNS}|${LIMIT}|${SAMPLE}`, 'i').test(t) && new RegExp(CONFIG, 'i').test(s.plain);
      if (!role && !setting) return;
      const isLead = c.doc.paras.filter(q => q.group === p.group)[0] === p && i < 2;
      if (isLead && /^(?:This analysis|Here we|For this (?:analysis|experiment|comparison))|instead of|unlike the default/i.test(s.plain)) return;
      if (n++ < 12) emit(c, p, s.latex, role ? '模型分工' : '运行次数或预算');
    });
  },
  resultsProcedures(c) {
    const PROC = String.raw`\b(?:we|the pipeline|each (?:run|cell|agent))\s+(?:also\s+)?(?:ran|run|re-?ran|re-?evaluated|regress(?:ed)?|classif(?:y|ied)|sampl(?:e|ed)|bootstrap(?:ped)?|fit(?:ted)?|train(?:ed)?|collect(?:ed)?|filter(?:ed)?|annotat(?:e|ed)|prompt(?:ed)?|comput(?:e|ed)|select(?:ed)?|drew|cluster(?:ed)?)\b|^(?:For this (?:analysis|experiment)|To (?:test|measure|estimate|control))`;
    const groups = new Map<string, Para[]>();
    for (const p of c.doc.paras.filter(q => q.role === 'results')) groups.set(p.group, [...(groups.get(p.group) || []), p]);
    for (const ps of groups.values()) {
      const sents = ps.flatMap(p => p.sentences.map((s, i) => ({ p, s, at: i })));
      const proc = sents.map((x, k) => ({ ...x, k })).filter(x => new RegExp(PROC, 'i').test(x.s.plain));
      for (const x of proc) {
        const setting = new RegExp(`${MODEL}|${RUNS}|${BUDGET}|\\b\\d+\\s+(?:tasks|runs|items|samples|examples|pairs|annotators|raters)\\b`, 'i').test(noArgs(x.s.latex));
        if ((setting && x.k >= 2) || proc.length > 2) emit(c, x.p, x.s.latex, setting ? '过程句里带具体设置' : `本小节有 ${proc.length} 句过程描述`);
      }
    }
  },
  sectionShares(c) {
    const { shares } = sectionShares(c.doc, c.level, c.profile);
    // Papers that merge method and results into claim sections are compared on method+setup+results combined.
    const combined = c.level.section_profiles?.types[c.profile]?.ranges.method_setup_results_combined;
    const msr = shares.filter(s => ['method', 'setup', 'results'].includes(s.role)).reduce((n, s) => n + s.share, 0);
    const mergedOk = combined && msr >= combined[0] - 5 && msr <= combined[1] + 5;
    for (const s of shares) {
      if (!s.range) continue;
      if (mergedOk && ['method', 'setup', 'results'].includes(s.role)) continue;
      const [lo, hi] = s.range;
      const p = c.doc.paras.find(q => q.role === s.role) || null;
      if (hi === 0 && s.share > 0) emit(c, p, s.title, `「${s.title}」占 ${s.share}%,同类参考论文都没有这一节:检查它是否和结果或方法重复。`);
      else if (s.share > hi + 5 || s.share < lo - 5) emit(c, p, s.title, `「${s.title}」占正文 ${s.share}%,同类论文范围是 ${lo}–${hi}%。`);
    }
  },
  mainLength(c) {
    const { total, totalRange } = sectionShares(c.doc, c.level, c.profile);
    if (totalRange && total > 1.2 * totalRange[1]) emit(c, null, `${total} 字符`, `正文约 ${total} 个字符,超过同类论文上限 ${totalRange[1]} 的 1.2 倍。`, { section: '全文' });
  },
  sectionOrder(c) {
    const roles = c.doc.sections.map(s => s.role), at = (r: Role) => roles.indexOf(r), firstRes = at('results');
    const problems: string[] = [];
    // Setup written as the first subsection of Results is in place.
    const setupInResults = firstRes >= 0 && SETUP_TITLE.test(c.doc.sections[firstRes].subsections[0] || '');
    if (firstRes >= 0 && at('setup') > firstRes && !setupInResults) problems.push('实验设置在第一个结果之后');
    if (firstRes >= 0 && at('method') > firstRes) problems.push('方法在第一个结果之后');
    if (c.profile === 'benchmark-report') {
      const rel = c.doc.sections.find(s => s.role === 'related'), total = c.doc.sections.reduce((n, s) => n + s.chars, 0) || 1;
      if (rel && firstRes >= 0 && at('related') < firstRes && 100 * rel.chars / total > 8) problems.push('相关工作放在结果之前且篇幅超过 8%');
      if (at('limitations') < 0) problems.push('没有单独的局限节');
    }
    const last = [...roles].reverse().find(r => r !== 'other');
    if (at('conclusion') >= 0 && last !== 'conclusion') problems.push('结论不是最后一节');
    for (const pr of problems) emit(c, null, c.doc.sections.map(s => s.title).join(' → '), `节序问题:${pr}。`, { section: '全文' });
    // A survey paragraph cites in most of its sentences; a motivation paragraph with a few citations is normal.
    for (const p of intro(c.doc)) { const keys = new Set([...p.body.matchAll(/\\cite[a-z]*\*?(?:\[[^\]]*\])*\{([^}]+)\}/g)].flatMap(m => m[1].split(',').map(k => k.trim()))); const citing = p.sentences.filter(s => cited(s.latex)).length;
      if (keys.size >= 5 && citing >= Math.max(3, p.sentences.length / 2)) emit(c, p, p.sentences[0]?.latex || '', `引言这一段引用了 ${keys.size} 篇工作,像一段文献综述;详细比较应放到相关工作节。`, { severity: 'low' }); }
  },
  headingGrammar(c) {
    // A blog titles its sections freely (questions included); the rule is from technical reports and papers.
    if (c.blog) return;
    // After a colon the heading is classified by its second part; "What X Captures" is an embedded question and reads as a noun phrase.
    const cls = (title: string) => { const t = title.includes(':') ? title.split(':').slice(1).join(':').trim() : title;
      return /\?\s*$/.test(t) ? '问句' : /^(?:Use|Keep|Avoid|Run|Treat|Make|Add|Check|Build|Train|Measure|Read|Reduce|Scale|Fix|Stop|Learn|Harden|Report|Prefer|Pick|Choose|Start)\b/.test(t) ? '祈使句'
      : /^(?:What|How|Why|Where|When|Which|Who)\b/.test(t) ? '名词短语'
      : HEAD_VERB.test(t) ? '陈述句' : '名词短语'; };
    const groups = new Map<string, { title: string; k: string }[]>();
    // A heading that is the name of the paper's artifact (its title words) keeps its verbs.
    const name = c.doc.title.split(':')[0].trim(), artifact = name && name.split(/\s+/).length <= 5 ? new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') : /^$/;
    for (const h of c.doc.headings.filter(x => x.level <= 3)) { const key = `${h.level}|${h.level === 1 ? '' : h.section}`; groups.set(key, [...(groups.get(key) || []), { title: h.title, k: cls(h.title) }]); }
    for (const list of groups.values()) {
      const kinds = new Set(list.map(x => x.k));
      for (const x of list) {
        if (artifact.test(x.title)) continue;
        if (c.profile === 'benchmark-report' && x.k !== '名词短语') emit(c, null, x.title, `技术报告的标题「${x.title}」是${x.k},应为名词短语。`, { section: '标题' });
        else if (kinds.size > 1 && x.k !== [...kinds][0]) emit(c, null, x.title, `同级标题混用了${[...kinds].join('和')}:「${x.title}」。`, { section: '标题' });
      }
    }
  },
  duplicateSubjects(c) {
    const grams = (plain: string) => { const w = (plain.toLowerCase().match(/[a-z][a-z-]{2,}/g) || []).filter(x => !STOP.has(x)).map(stem); const s = new Set<string>(); for (let i = 0; i + 2 < w.length; i++) s.add(w.slice(i, i + 3).join(' ')); return s; };
    const ps = c.doc.paras.filter(p => BODY.includes(p.role) && p.words >= 30).map(p => ({ p, g: grams(p.plain) }));
    let n = 0;
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      if (ps[i].p.sec === ps[j].p.sec || n >= 12) continue;
      // An FAQ answer or summary box repeats on purpose: reported, but low.
      if (jaccard(ps[i].g, ps[j].g) >= 0.15 || shared(ps[i].g, ps[j].g) >= 6) { emit(c, ps[j].p, ps[j].p.sentences[0]?.latex || '', `${sectionTitle(c.doc, ps[i].p)}:${short(ps[i].p.sentences[0]?.plain || '', 80)}`, isRecap(ps[j].p) || isRecap(ps[i].p) ? { severity: 'low', confidence: 0.5 } : {}); n++; }
    }
  },
  numberHomes(c) {
    // One value, one home: the same number (a range as one token) for the same quantity in two sections. The quantity is read
    // from the sentence: the two sentences must share at least three content words, so a 0.5 dropout rate and a 0.5 recall
    // do not collide. Pointers back (Section 3, \ref), confidence levels (95% intervals), thresholds, recap blocks and
    // setup counts used as identifiers are left out; a number repeated without its explanation is not reported.
    const setupTokens = new Set(c.doc.paras.filter(p => p.role === 'setup').flatMap(p => p.sentences.flatMap(s => numberTokens(s.latex, c.doc))));
    const where = new Map<string, { p: Para; s: Sent; set: Set<string> }[]>();
    for (const p of c.doc.paras.filter(q => BODY.includes(q.role) && !isRecap(q))) for (const s of p.sentences) {
      if (POINTER_BACK.test(s.latex)) continue;
      const ci = new Set([...s.plain.matchAll(/\b(\d+(?:\.\d+)?)\s*%\s*(?:confidence\s+)?(?:intervals?|CIs?|confidence|bands?)\b/gi)].map(m => m[1]));
      const set = content(s.plain.replace(/\d+(?:\.\d+)?/g, ''));
      for (const x of numberSpans(s.latex, c.doc)) {
        if (!x.result) continue;
        const v = x.values[0].replace(/%$/, ''), at = x.token.startsWith('\\') ? -1 : s.plain.indexOf(v);
        if (!x.range && ci.has(v)) continue;
        if (at >= 0 && THRESHOLD_BEFORE.test(s.plain.slice(Math.max(0, at - 24), at))) continue;
        // A Limitations sentence may cite the single value it limits; a whole range repeated there is still a second home.
        if (p.role === 'limitations' && !x.range) continue;
        where.set(x.token, [...(where.get(x.token) || []), { p, s, set }]);
      }
    }
    for (const [t, list] of where) {
      const secs = [...new Set(list.map(x => x.p.sec))];
      if (secs.length < 2) continue;
      if (t.startsWith('\\') && /^\d+$/.test((c.doc.macros[t.slice(1)] || '').trim()) && setupTokens.has(t)) continue;
      const firstOcc = list.find(x => x.p.sec === secs[0])!;
      const second = list.find(x => x.p.sec !== secs[0] && (shared(x.set, firstOcc.set) >= 3 || jaccard(x.set, firstOcc.set) >= 0.25));
      if (!second) continue;
      emit(c, second.p, second.s.latex, `${t}(出现在:${secs.map(i => c.doc.sections[i].title).join('、')})`, { match: t });
    }
  },
  floatPlacement(c) {
    for (const f of c.doc.floats) {
      const refs = c.doc.refs.filter(r => f.label.includes(r.key)).sort((a, b) => a.pos - b.pos);
      if (!refs.length) continue;
      const r = refs[0], name = short(toPlain(f.caption, c.doc.macros), 80) || f.label[0];
      if (r.section !== f.section && !(f.section <= 1 && r.section <= 1)) emit(c, null, name, `图表「${name}」定义在「${c.doc.sections[f.section]?.title}」,第一次引用却在「${c.doc.sections[r.section]?.title}」。`, { section: c.doc.sections[f.section]?.title });
      else if (f.pos + 1500 < r.pos && proseChars(sliceBetween(c.doc, f.end, r.pos), c.doc.macros) > 1500) emit(c, null, name, `图表「${name}」放在首次引用之前很远的地方。`, { severity: 'low', section: c.doc.sections[f.section]?.title });
    }
  },
  floatBudget(c) {
    const main = c.doc.floats.filter(f => f.env !== 'algorithm');
    const range = sectionShares(c.doc, c.level, c.profile).floatRange || [6, 10];
    if (main.length > 12 && !c.blog && boundsApply(c.doc, c.profile)) emit(c, null, `${main.length} 个图表`, `正文有 ${main.length} 个图表,同类论文是 ${range[0]}–${range[1]} 个。`, { section: '全文' });
    // A text that never cross-references a float places each one where it is discussed (a converted post); "not referenced" says nothing there.
    if (!main.some(f => c.doc.refs.some(r => f.label.includes(r.key)))) return;
    for (const f of main) if (f.label.length && !c.doc.refs.some(r => f.label.includes(r.key))) { const name = short(toPlain(f.caption, c.doc.macros), 80) || f.label[0]; emit(c, null, name, `图表「${name}」在正文里没有被引用。`, { section: c.doc.sections[f.section]?.title }); }
  },
  discussionExperiments(c) {
    const disc = c.doc.sections.filter(s => s.role === 'discussion').map(s => s.index);
    const resLatex = c.doc.paras.filter(p => p.role === 'results').map(p => p.body).join('\n');
    for (const f of c.doc.floats.filter(x => disc.includes(x.section))) emit(c, null, short(toPlain(f.caption, c.doc.macros), 100), '讨论节里有图表', { section: c.doc.sections[f.section].title });
    for (const p of c.doc.paras.filter(q => disc.includes(q.sec))) for (const s of p.sentences) {
      if (/\bwe (?:ran|trained|fine-tuned|evaluated|tested|measured|collected)\b/i.test(s.plain) && !/\\[cC]ref\{sec:/.test(s.latex)) emit(c, p, s.latex, '讨论里在报告新实验');
      const fresh = numberTokens(s.latex, c.doc).filter(t => t.startsWith('\\') && !resLatex.includes(t));
      if (fresh.length) emit(c, p, s.latex, `数字 ${fresh.join('、')} 不在任何结果小节里`, { severity: 'low' });
    }
  },
  sectionLeads(c) {
    for (const s of c.doc.sections.filter(x => x.subsections.length && x.role !== 'abstract')) {
      const chars = proseChars(s.lead, c.doc.macros);
      if (chars === 0) emit(c, null, s.title, `「${s.title}」直接进入小节,没有开头说明本节要证明什么。`, { section: s.title, severity: 'low' });
      else if (chars > 800 && s.role !== 'related') emit(c, c.doc.paras.find(p => p.sec === s.index) || null, s.title, `「${s.title}」的开场白有 ${chars} 个字符,太长。`, { section: s.title });
    }
  },
  promisedTerms(c) {
    const text = intro(c.doc).map(p => p.plain).join(' ');
    const m = /(?:\w+\s+)?(?:requirements?|questions?|predictions?|properties|criteria|desiderata)\s*[:(]\s*([^.]+)/i.exec(text);
    if (!m) return;
    const terms = m[1].split(/,|\band\b|;/).map(t => t.replace(/[()]/g, '').trim()).filter(t => t && t.split(/\s+/).length <= 4);
    const heads = c.doc.headings.filter(h => h.level === 2 && c.doc.sections[h.section]?.role === 'results').map(h => content(h.title));
    if (terms.length < 2 || !heads.length) return;
    for (const t of terms) { const set = content(t); if (set.size && !heads.some(h => shared(h, set) > 0)) emit(c, intro(c.doc).find(p => p.plain.includes(m[0].slice(0, 30))) || null, m[0], `引言许诺的「${t}」没有出现在任何结果小节标题里。`); }
  },
  limitationsShare(c) {
    if (c.profile !== 'benchmark-report' || !benchmarkContext(c.doc)) return;
    const { shares } = sectionShares(c.doc, c.level, c.profile), lim = shares.find(s => s.role === 'limitations');
    if (!lim) return; // limitationsReal reports a missing section
    if (lim.share < 4) emit(c, c.doc.paras.find(p => p.role === 'limitations') || null, lim.title, `局限节只占正文 ${lim.share}%,同类技术报告是 5.5–9.4%。`);
    const resLatex = c.doc.paras.filter(p => p.role === 'results').map(p => p.body).join('\n');
    const sents = c.doc.paras.filter(p => p.role === 'limitations').flatMap(p => p.sentences);
    const restating = sents.filter(s => numberTokens(s.latex, c.doc).some(t => t.startsWith('\\') && resLatex.includes(t))).length;
    if (sents.length && restating > sents.length / 2) emit(c, c.doc.paras.find(p => p.role === 'limitations') || null, lim.title, `局限节 ${sents.length} 句里有 ${restating} 句在复述结果数字。`);
  },
  contributionList(c) {
    const lists = intro(c.doc).filter(p => p.list); if (!lists.length) return;
    const p = lists[lists.length - 1], its = items(p);
    if (its.length < 2 || its.length > 4) emit(c, p, its[0] || p.body, `贡献列表有 ${its.length} 条,应为 2–4 条。`);
    for (const it of its) {
      if (!/\\(?:[cC]ref|ref|autoref)\{/.test(it)) emit(c, p, it, '这条贡献没有指向对应章节。', { severity: 'low' });
      else if (it.split(/(?<=[.!?])\s+(?=[A-Z\\])/).length > 2) emit(c, p, it, '这条贡献超过两句。', { severity: 'low' });
    }
  },
  captionTakeaway(c) {
    for (const f of c.doc.floats) {
      // A short bold label ("\textbf{The Loop.}") is the technical-report caption style; the label names the float and is exempt.
      if (/^\s*\\textbf\{[^{}]{1,80}\}/.test(f.caption)) continue;
      const firstSentence = (t: string) => t.replace(/\b(?:vs|e\.g|i\.e|cf|Fig|Eq|et al)\./g, m => m.replace('.', '\u0001')).split(/(?<=[.!?])\s+/)[0]?.replace(/\u0001/g, '.') || '';
      const head = firstSentence(toPlain(f.caption, c.doc.macros));
      // Reference tables and method diagrams carry a label by design.
      if (!head || /\b(?:roster|configuration|prompt|hyperparameter|settings|list of|overview|example|composition|diagram|schematic|illustration|pipeline|workflow|architecture|loop|forking|setup)\b/i.test(head)) continue;
      // In a converted post the reading guide after the figure is part of its caption: a finding there counts.
      const note = f.note ? firstSentence(toPlain(f.note, c.doc.macros)) : '';
      // An embedded question ("What Drives the Error Rate") is a label; a reading guide that describes the encoding (each bar, panel (a), ordered by size) is not a takeaway.
      const finite = (t: string) => FINITE.test(t) && !/^\s*(?:what|how|why|where|when|which|who)\b/i.test(t);
      const encoding = /\b(?:each|every|one)\s+(?:bar|line|row|column|dot|point|panel|group|marker|cell|curve)s?\b|\bpanel\s*\(?[a-z]\)|\b(?:x|y)-axis\b|\bcolou?red\b|\bordered\b|\b(?:blue|orange|red|green|gr[ae]y|dashed|dotted|solid|hatched)\s+(?:line|bar|dot|area|region)s?\b|\bheight\s+is\b/i;
      if (!finite(head) && !(note && finite(note) && !encoding.test(note)))
        emit(c, null, head, short(head, 80), { section: c.doc.sections[f.section]?.title, severity: 'low' });
    }
  },

  // paragraph
  procedureOpener(c) {
    for (const p of c.doc.paras.filter(q => q.role === 'results' && q.sentences.length > 1))
      if (new RegExp(PROC_START).test(p.sentences[0].plain) && !new RegExp(FINDING, 'i').test(p.sentences[1].plain)) emit(c, p, p.sentences[0].latex);
  },
  subsectionOpener(c) {
    const seen = new Set<string>();
    for (const p of c.doc.paras.filter(q => q.role === 'results' && q.subsection)) {
      if (seen.has(p.group)) continue; seen.add(p.group);
      const s = p.sentences[0]; if (!s) continue;
      const before = s.plain.split(new RegExp(FINDING, 'i'))[0];
      const why = new RegExp(POINTER_START).test(s.latex) ? '指向图表的句子' : new RegExp(PROC_START).test(s.plain) ? '操作过程' : (before.match(/\d+(?:\.\d+)?/g) || []).length >= 3 ? '一串设置数字' : '';
      // A pure reference subsection (costs, roster, composition) may open on its table: low.
      if (why) emit(c, p, s.latex, why, /cost|budget|pric|roster|composition|statistic|reference/i.test(p.subsection) ? { severity: 'low' } : {});
    }
  },
  multiFinding(c) {
    for (const p of c.doc.paras.filter(q => q.role === 'results')) {
      // A robustness sentence (every seed, each family, across splits) repeats the same finding and does not count again.
      const finding = p.sentences.filter(s => new RegExp(FINDING, 'i').test(s.plain) && (numberTokens(s.latex, c.doc).length > 0 || /\\[cC]ref/.test(s.latex)) && !/\b(?:in|on|for|across)\s+(?:every|each|all)\b|\bholds?\s+(?:in|on|for|across)\b/i.test(s.plain)).length;
      const targets = new Set([...p.body.matchAll(/\\(?:[cC]ref|ref)\{([^}]+)\}/g)].flatMap(m => m[1].split(','))).size;
      const also = p.sentences.slice(1).find(s => /^(?:Additionally|Also|In addition|Moreover|Furthermore)\b/.test(s.plain));
      if (finding >= 4 && targets >= 3) emit(c, p, p.sentences[0].latex, `${finding} 句带数字的发现,指向 ${targets} 个图表`);
      else if (also) emit(c, p, also.latex, '用 Additionally/Moreover 接上了另一项发现');
    }
  },
  repeatHeadline(c) {
    const groups = new Map<string, Para[]>();
    for (const p of c.doc.paras.filter(q => BODY.includes(q.role))) groups.set(p.group, [...(groups.get(p.group) || []), p]);
    for (const ps of groups.values()) {
      // A shared headline number counts only when the two openings also say the same thing; short decimals (0.02) and
      // step labels recur by chance. The section-final takeaway paragraph may restate a number once.
      const heads = ps.map(p => ({ p, set: content(p.sentences.slice(0, 2).map(s => s.plain).join(' ').replace(/\d+(?:\.\d+)?/g, '')),
        toks: new Set(p.sentences.slice(0, 2).flatMap(s => numberTokens(s.latex, c.doc, true, true)).filter(t => t.startsWith('\\') || !/^0\.0\d$/.test(t))) }));
      for (let j = 1; j < heads.length; j++) for (let i = 0; i < j; i++) {
        if (j === heads.length - 1 && heads.length > 2) continue;
        const both = [...heads[j].toks].filter(t => heads[i].toks.has(t));
        if (both.length && jaccard(heads[i].set, heads[j].set) >= 0.2) { emit(c, heads[j].p, heads[j].p.sentences[0]?.latex || '', both.join('、')); break; }
      }
      for (const p of ps) for (const s of p.sentences) if (/\b(?:given|stated|reported|mentioned)\s+(?:above|earlier|before)\b/i.test(s.plain)) emit(c, p, s.latex, '「如上所述」');
    }
  },
  exampleParagraph(c) {
    for (const p of c.doc.paras.filter(q => q.role !== 'abstract')) {
      if (!/\b(?:running\s+example|for\s+illustration|follows\s+one)\b|^\s*example\b/i.test(p.plain + ' ' + p.runin)) continue;
      // An example introduced with its selection rule in an earlier paragraph of the section needs no second justification.
      if (c.doc.paras.some(q => q.sec === p.sec && q.index < p.index && /\bexample\b/i.test(q.plain) && /\b(?:chose|chosen|picked|selected|at\s+random|typical|representative)\b/i.test(q.plain))) continue;
      if (!p.sentences.slice(0, 2).some(s => /\b(?:chose|chosen|picked|selected|sampled|at\s+random|randomly|typical|representative|worst|because\s+it|for\s+illustration)\b/i.test(s.plain))) emit(c, p, p.sentences[0]?.latex || '');
    }
  },
  inventory(c) {
    // Distinct values only (a value repeated is one entry), with citations, labels (N = 1, Section 3, layer 4) and math left out;
    // an inventory also lists: four or more comma-separated names or values. FAQ answers and summary boxes are low.
    for (const p of c.doc.paras.filter(q => q.role !== 'abstract')) {
      const models = new Set(noArgs(p.body).match(/\b[A-Za-z][\w.]*-\d[\w.-]*\b/g) || []).size;
      const nums = new Set(p.sentences.flatMap(s => numberTokens(s.latex, c.doc))).size;
      const paren = /\(([^()]*,){5,}[^()]*\)/.exec(p.plain);
      const series = /(?:[A-Z\d][\w.-]*(?:\s+[\w.-]+){0,2},\s+){3,}(?:and\s+)?[A-Z\d][\w.-]*/.test(p.plain);
      if ((models + nums >= 10 && series) || paren) emit(c, p, paren ? paren[0] : p.sentences[0]?.latex || '', paren ? '括号里列了六项以上' : `${models} 个模型名、${nums} 个数字`, isRecap(p) ? { severity: 'low' } : {});
    }
  },
  paraLength(c) {
    // A short paragraph is a finding when it is a fragment, not when it is a two-sentence lead right after a heading, the
    // closing line of a section, a recap block or a data-availability line. Display math counts as one word.
    const ps = c.doc.paras.filter(q => q.role !== 'abstract' && q.role !== 'summary' && !q.list);
    ps.forEach((p, k) => {
      const n = p.sentences.length;
      const words = p.words + (p.math ? (p.body.match(/\\\[|\$\$/g) || []).length : 0);
      const lastOfSection = ps[k + 1]?.sec !== p.sec;
      if (p.words > 200) emit(c, p, p.sentences[0]?.latex || '', `${p.words} 词,超过 200`);
      else if (n > 9) emit(c, p, p.sentences[0]?.latex || '', `${n} 句,超过 9 句`);
      else if (words < 40 && n >= 2 && !p.runin && !isRecap(p) && !(p.after === 'heading' && n <= 2) && p.after !== 'math' && p.after !== 'float' && !lastOfSection && !/\b(?:code|data|weights?)\b[^.]*\b(?:is|are)\s+available\b/i.test(p.plain)) emit(c, p, p.sentences[0]?.latex || '', `只有 ${words} 词`, { severity: 'low' });
    });
  },
  orphan(c) {
    // A sentence that introduces a list, an equation or the run-in paragraphs after it is not an orphan; a one-sentence lead
    // right after a heading is reported low; a data-availability line is exempt.
    const ps = c.doc.paras;
    ps.forEach((p, k) => {
      if (p.role === 'abstract' || p.role === 'summary' || p.list || p.runin || isRecap(p) || p.sentences.length !== 1 || /:\s*$/.test(p.body.trim()) || p.math) return;
      const next = ps[k + 1];
      if (next && next.sec === p.sec && (next.list || next.runin || next.after === 'math')) return;
      if (/\b(?:code|data|weights?)\b[^.]*\b(?:is|are)\s+available\b/i.test(p.plain)) return;
      emit(c, p, p.sentences[0].latex, '', p.after === 'heading' ? { severity: 'low' } : {});
    });
  },
  listArgument(c) {
    for (const p of c.doc.paras.filter(q => q.list)) for (const it of items(p)) {
      // Contribution bullets with a section pointer are fine; a summary box (Key Takeaways) may carry up to four short facts.
      if (/\\(?:[cC]ref|ref|autoref)\{/.test(it)) continue;
      const n = it.replace(/^\s*\\textbf\{[^{}]*\}\s*/, '').split(/(?<=[.!?])\s+(?=[A-Z\\])/).length;
      const causal = /\b(?:because|since|so\s+that|therefore|which\s+means)\b/i.test(it);
      if (isRecap(p) ? n >= 5 || (n >= 3 && causal) : n >= 3 || (n >= 2 && causal)) emit(c, p, it, `列表项里写了 ${n} 句推理,应写成段落。`);
    }
    let run: Para[] = [];
    const flush = () => { if (run.length >= 3) emit(c, run[0], run.map(p => p.runin).join(' / '), `连续 ${run.length} 个很短的段首标题段落,像一张写成段落的列表。`, { severity: 'low' }); run = []; };
    for (const p of c.doc.paras) { if (p.runin && !isRecap(p) && p.words < 45 && (!run.length || run[run.length - 1].group === p.group)) run.push(p); else flush(); }
    flush();
  },
  runin(c) {
    for (const p of c.doc.paras.filter(q => q.runin)) {
      const h = content(p.runin), s = content(p.sentences[0]?.plain || '');
      if (h.size >= 2 && shared(h, s) >= 0.7 * h.size) emit(c, p, `\\paragraph{${p.runin}} ${p.sentences[0]?.latex || ''}`, `段首标题「${p.runin}」和首句几乎重复。`);
      else if ((p.role === 'results' || p.role === 'discussion') && c.doc.sections[p.sec]?.named && !c.blog && !isRecap(p) && !/[:?]/.test(p.runin) && !FINITE.test(p.runin) && !/\b(?:need|catch|match|drop|rise|fall|keep|differ|disappear|stay|lower|cost|hold|beat|fail|track|agree|show|state|make|give|take|come|run|help|break|carry|beat)\b/i.test(p.runin))
        emit(c, p, `\\paragraph{${p.runin}}`, `结果或讨论里的段首标题「${p.runin}」只是名词,没有写出发现。`, { severity: 'low' });
    }
  },
  bridgeGap(c) {
    // A review flag, at most one per section. A paragraph after a heading, a run-in head, a float, display math or a recap
    // block starts fresh; math symbols count as shared content; an anaphor anywhere in the first sentence ("that bound",
    // "these runs", "the same settings") is a link.
    const perSec = new Set<number>();
    for (let i = 1; i < c.doc.paras.length; i++) {
      const a = c.doc.paras[i - 1], b = c.doc.paras[i];
      if (a.group !== b.group || b.role === 'abstract' || b.role === 'summary' || a.list || b.list || b.runin || a.runin || isRecap(a) || isRecap(b) || b.after || perSec.has(b.sec)) continue;
      const tail = a.sentences.slice(-2), headS = b.sentences[0]; if (!headS) continue;
      const last = new Set([...tail.flatMap(s => [...content(s.plain), ...symbols(s.latex)])]), head = headS.plain;
      if (shared(last, new Set([...content(head), ...symbols(headS.latex)])) > 0) continue;
      if (/\b(?:this|these|that|those|such|the\s+same|both|also|again|there|here|its|their|the\s+other|a\s+related)\b/i.test(head) || /^\s*(?:However|Yet|But|Because|Since|So|Thus|Therefore|In contrast|Unlike|Instead|Still)\b/i.test(head)) continue;
      perSec.add(b.sec);
      emit(c, b, headS.latex, '', { severity: 'low' });
    }
  },
  relatedContrast(c) {
    const CONTRAST = /\b(?:differs?|unlike|in\s+contrast|by\s+contrast|in\s+comparison|whereas|instead|we\s+(?:extend|differ|complement|reuse|keep|adopt|follow)|our\s+(?:work|approach|method|benchmark|results)|this\s+(?:work|report|paper))\b|\\(?:method|name|ours)\b/i;
    const ps = c.doc.paras.filter(q => q.role === 'related' && q.sentences.length >= 2);
    ps.forEach((p, k) => {
      const tail = p.sentences.slice(-2).map(s => s.latex).join(' ');
      // A paragraph that only positions a concept may leave the contrast to the next paragraph's close.
      const next = ps[k + 1], nextTail = next ? next.sentences.slice(-1).map(s => s.latex).join(' ') : '';
      if (!CONTRAST.test(tail) && !CONTRAST.test(nextTail)) emit(c, p, p.sentences[p.sentences.length - 1].latex);
    });
  },

  // narration
  methodInstances(c) {
    // A model named in a comparison with cited prior work, or the paper's own artifact (its title), is not an instance setting.
    const own = content(c.doc.title);
    for (const p of c.doc.paras.filter(q => q.role === 'method')) for (const s of p.sentences) {
      if (cited(s.latex)) continue;
      const t = noArgs(s.latex), inst = new RegExp(`${MODEL}|${HARNESS}`).exec(t), set = new RegExp(`${BUDGET}|${RUNS}`, 'i').exec(t);
      if (inst && set && !own.has(stem(inst[0].toLowerCase()))) emit(c, p, s.latex, `${inst[0]} + ${set[0]}`);
    }
  },
  instanceShare(c) {
    const roleNouns = new Set(['judge', 'judges', 'annotator', 'annotators', 'rater', 'raters', 'reviewer', 'reviewers', 'baseline', 'teacher', 'student', 'screen', ...c.doc.paras.filter(p => p.role === 'method').flatMap(p => [...p.body.matchAll(/\\(?:emph|textit)\{([^}]+)\}/g)].map(m => m[1].toLowerCase()))]);
    const groups = new Map<string, Para[]>();
    for (const p of c.doc.paras.filter(q => q.role === 'method' || q.role === 'results' || q.role === 'discussion')) { const k = p.role === 'method' ? `m${p.sec}` : p.group; groups.set(k, [...(groups.get(k) || []), p]); }
    for (const ps of groups.values()) {
      const text = ps.map(p => noArgs(p.body)).join(' '), plain = ps.map(p => p.plain.toLowerCase()).join(' ');
      const inst = (text.match(new RegExp(`${MODEL}|${HARNESS}`, 'g')) || []).length;
      const roles = [...roleNouns].reduce((n, r) => n + (plain.match(new RegExp(`\\b${r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g')) || []).length, 0);
      const share = inst / Math.max(1, inst + roles), p = ps[0];
      const limit = p.role === 'method' ? 0.4 : 0.6;
      // Leaderboards, per-model analyses (failures, cutoffs, families) and model comparisons are about identity; the code only
      // nominates a section for the model check (NR-2.D2), so the finding is low.
      if (inst >= 4 && share > limit && !(p.role !== 'method' && /model|agent|ranking|leaderboard|harness|failure|error|cutoff|famil|compar/i.test(p.subsection))) emit(c, p, p.sentences[0]?.latex || '', `「${sectionTitle(c.doc, p)}」里具体模型名占 ${Math.round(share * 100)}%(${inst} 次),角色名只有 ${roles} 次。`, { severity: 'low' });
    }
  },
  setupDensity(c) {
    for (const p of c.doc.paras.filter(q => q.role === 'setup')) for (const s of p.sentences) {
      const t = noArgs(s.latex), models = new Set(t.match(new RegExp(MODEL, 'g')) || []);
      const n = models.size + (t.match(new RegExp(HARNESS, 'g')) || []).length + (t.match(new RegExp(BUDGET, 'gi')) || []).length + numberTokens(s.latex, c.doc).length;
      if (n > 6 || (models.size >= 5 && !/\\[cC]ref\{tab/.test(s.latex))) emit(c, p, s.latex, `${n} 项设置,${models.size} 个模型名`);
    }
  },
  resultsProcedure(c) {
    const R = /^(?:We|The pipeline|The harness|The loop|Each (?:cell|run|seed|task|month|agent))\s+(?:\w+\s+){0,3}?(?:run|runs|ran|start|starts|started|retry|retries|retried|launch(?:es|ed)?|configure[sd]?|invoke[sd]?|sample[sd]?|keep|keeps|kept|need|needs|use|uses|used|set|sets|re-?ran|re-?runs?)\b/;
    // One procedural reminder per subsection that conditions the result is allowed.
    const ps = c.doc.paras.filter(q => q.role === 'results' || q.role === 'discussion');
    const perGroup = new Map<string, number>();
    for (const p of ps) perGroup.set(p.group, (perGroup.get(p.group) || 0) + p.sentences.filter(s => R.test(s.plain)).length);
    for (const p of ps) {
      const hits = p.sentences.map((s, i) => ({ s, i })).filter(x => R.test(x.s.plain));
      if ((perGroup.get(p.group) || 0) <= 1) continue;
      if (hits.length > 1 || hits.some(x => x.i === 0)) for (const x of hits) emit(c, p, x.s.latex);
    }
  },
  exampleFirst(c) {
    for (const p of c.doc.paras.filter(q => q.sentences.length >= 2 && q.role !== 'abstract' && !/example/i.test(q.runin)))
      if (/\b(?:for example|for instance|e\.g\.|in one (?:task|case|run)|consider)\b/i.test(p.sentences[0].plain)) emit(c, p, p.sentences[0].latex);
  },
  altitudeMix(c) {
    // Worked examples mix the two on purpose.
    for (const p of c.doc.paras.filter(q => (q.role === 'method' || q.role === 'results' || q.role === 'discussion') && !/example/i.test(q.runin) && !/^\s*(?:for\s+example|for\s+instance|consider)\b/i.test(q.plain))) {
      let impl = 0, mech = 0;
      for (const s of p.sentences) {
        const t = noArgs(s.latex);
        if (new RegExp(`${MODEL}|${HARNESS}|${BUDGET}|\\b\\w+\\.(?:py|json|sh|yaml|md)\\b`).test(t)) impl++;
        else if (/\b(?:judge|annotator|rater|reviewer|baseline|role|criterion|rule|step|mechanism)\w*\b|\\emph\{/i.test(t)) mech++;
      }
      if (impl >= 2 && mech >= 2) emit(c, p, p.sentences[0].latex, `${mech} 句机制、${impl} 句实现`);
    }
  },
  sentenceJoins(c) {
    // A range ("0.4 to 0.6") is one word; a sentence that is mostly an enumeration of names, or whose semicolons separate
    // verbless list items, is a list, not a chain of clauses.
    for (const p of c.doc.paras.filter(q => q.role !== 'setup')) for (const [k, s] of p.sentences.entries()) {
      // A bold run-in head is read as part of the first sentence.
      const plain = (k === 0 && p.runin ? p.runin + ' ' : '') + s.plain;
      const w = (plain.match(/[A-Za-z][A-Za-z'’-]*|\d+(?:\.\d+)?/g) || []).length;
      const names = (plain.match(/(?:^|,\s+|:\s+|and\s+)(?:[A-Z][\w.-]*\d[\w.-]*|[A-Z][a-z]+[A-Z][\w.-]*|[A-Z][\w-]*-[\w.-]+)/g) || []).length;
      if (names >= 5) continue;
      const segs = plain.split(';');
      const verbless = segs.length > 2 && segs.slice(1).every(x => x.trim().split(/\s+/).length <= 15);
      const joins = (verbless ? 0 : segs.length - 1) + (plain.match(/,\s+(?:which|while|whereas|so)\b|,\s+and\s+(?=(?:we|it|the|this|they|its|their|each|a|an)\b)/g) || []).length;
      if (w > 40 || joins > 2) emit(c, p, s.latex, w > 40 ? `${w} 词` : `${joins} 处从句连接`);
    }
  },
  restate(c) {
    // Parallel sentences that share their frame but carry different values in the varying slot are parallel, not repeated.
    for (const p of c.doc.paras) for (let i = 1; i < p.sentences.length; i++) {
      const a = content(p.sentences[i - 1].plain.replace(/\d+(?:\.\d+)?/g, '')), b = content(p.sentences[i].plain.replace(/\d+(?:\.\d+)?/g, ''));
      const na = numberTokens(p.sentences[i - 1].latex, c.doc).join(' '), nb = numberTokens(p.sentences[i].latex, c.doc).join(' ');
      if (na && nb && na !== nb) continue;
      if (jaccard(a, b) >= 0.6 && shared(a, b) >= 5) emit(c, p, p.sentences[i].latex, `${Math.round(jaccard(a, b) * 100)}%`);
    }
  },
  sameOpeners(c) {
    // An article is not the opening word: "The judge ... The panel ... The audit" open on different nouns.
    for (const p of c.doc.paras.filter(q => !q.list)) {
      const heads = p.sentences.map(s => { const w = (s.plain.match(/[A-Za-z]+/g) || []).map(x => x.toLowerCase()); return /^(?:the|a|an)$/.test(w[0] || '') ? `${w[0]} ${w[1] || ''}` : w[0] || ''; });
      for (let i = 2; i < heads.length; i++) if (heads[i] && heads[i] === heads[i - 1] && heads[i] === heads[i - 2]) { emit(c, p, p.sentences[i].latex, heads[i]); break; }
    }
  },
  numberDensity(c) {
    // Result numbers only (decimals, percentages, units, number macros): citations, labels (N = 1, Section 5), counts that
    // set up the experiment and formula content are not what the reader has to parse. Runs where the rule applies (results,
    // discussion, abstract, introduction), not on recap blocks; a "pattern plus one exception" sentence is the good form.
    // Per sentence only result numbers count; for the paragraph, data sizes and other counts (500 examples) count too.
    const EXCEPTION = /\b(?:on|in|for)\s+(?:every|each)\s+\w+[^.;:]*,\s*(?:while|except|but|whereas)\b|\bon\s+\w+\s+of\s+the\s+\w+\b[^.]*(?:[;,]\s*(?:but\s+|while\s+)?[A-Z]|\bexcept\b)|\bexcept\b/;
    for (const p of c.doc.paras.filter(q => ['results', 'discussion', 'abstract', 'intro'].includes(q.role) && !isRecap(q))) {
      // Per sentence a range ("a to b", "a-b", "from a to b") is one quantity. Three quantities that are each set against a
      // stated reference (against, than, versus) are a finding with its comparator, not a table read aloud.
      const per = p.sentences.map(s => { if (EXCEPTION.test(s.plain)) return 0; const n = numberSpans(s.latex, c.doc).filter(x => x.result).length;
        return n === 3 && /\b(?:against|than|versus|vs\.?|compared\s+(?:to|with)|relative\s+to)\b/i.test(s.plain) ? 0 : n; });
      const total = p.sentences.reduce((n, s) => n + (EXCEPTION.test(s.plain) ? 0 : numberSpans(s.latex, c.doc).filter(x => x.result || Number(x.values[0].replace(/,/g, '')) >= 10).flatMap(x => x.values).length), 0);
      const raw = p.sentences.map(s => numberTokens(s.latex, c.doc, true).length);
      // A paragraph of four or more result quantities that runs to six values (ranges as two) reads a table aloud even when
      // no single sentence is dense: a roll call of one value and one range per model.
      const quantities4 = (p.role === 'results' || p.role === 'discussion') && per.reduce((n, k) => n + k, 0) >= 4 && total >= 6 && p.sentences.filter((_, i) => per[i] > 0).length >= 2;
      const worst = total > 6 || quantities4 ? raw.indexOf(Math.max(...raw)) : per.indexOf(Math.max(...per));
      if (total > 6 || quantities4) emit(c, p, p.sentences[worst]?.latex || '', `本段 ${total} 个数字`);
      else if (per[worst] > 2) emit(c, p, p.sentences[worst].latex, `一句 ${per[worst]} 个数字`);
    }
  },
  numberRepeatSection(c) {
    // The same quantity told twice in a section: a range repeated whole, or a value repeated in a sentence about the same
    // quantity (at least three shared content words). Confidence levels (95% intervals), a value used as the reference of
    // a comparison (against 0.40, its teacher reaches 0.70), Limitations sentences that cite the number they limit, recap
    // blocks and small setup counts are not repeats.
    const setupTokens = new Set(c.doc.paras.filter(p => p.role === 'setup').flatMap(p => p.sentences.flatMap(s => numberTokens(s.latex, c.doc))));
    const bySec = new Map<number, Para[]>();
    for (const p of c.doc.paras.filter(q => BODY.includes(q.role) && q.role !== 'limitations' && !isRecap(q))) bySec.set(p.sec, [...(bySec.get(p.sec) || []), p]);
    for (const ps of bySec.values()) {
      const seen = new Map<string, { key: string; set: Set<string> }[]>();
      for (const p of ps) for (const s of p.sentences) {
        const ci = new Set([...s.plain.matchAll(/\b(\d+(?:\.\d+)?)\s*%\s*(?:confidence\s+)?(?:intervals?|CIs?|confidence|bands?)\b/gi)].map(m => m[1]));
        const set = content(s.plain.replace(/\d+(?:\.\d+)?/g, ''));
        for (const x of numberSpans(s.latex, c.doc)) {
          if (!x.result) continue;
          const t = x.token, v = x.values[0].replace(/%$/, '');
          if (t.startsWith('\\') && /^\d+$/.test((c.doc.macros[t.slice(1)] || '').trim()) && setupTokens.has(t)) continue;
          if (!x.range && ci.has(v)) continue;
          const at = t.startsWith('\\') ? -1 : s.plain.indexOf(v);
          if (at >= 0 && /\b(?:against|versus|vs\.?|while\s+its\s+\w+\s+reaches|compared\s+(?:to|with))\s*(?:about\s+)?$/i.test(s.plain.slice(Math.max(0, at - 30), at))) continue;
          if (at >= 0 && THRESHOLD_BEFORE.test(s.plain.slice(Math.max(0, at - 24), at))) continue;
          // A value seen before as one end of a range counts when the sentences are about the same quantity.
          const keys = x.range ? [t] : [t, ...[...seen.keys()].filter(k => k.includes('–') && k.split('–').includes(x.values[0]))];
          const prior = keys.flatMap(k => seen.get(k) || []).find(o => o.key !== p.key && (x.range || shared(o.set, set) >= 3));
          if (prior) emit(c, p, s.latex, t, { match: t });
          seen.set(t, [...(seen.get(t) || []), { key: p.key, set }]);
        }
      }
    }
  },
  rollCall(c) {
    for (const p of c.doc.paras) {
      const t = noArgs(p.body), pairs = [...t.matchAll(new RegExp(`(?:${MODEL}|${HARNESS})`, 'g'))].filter(m => /\d/.test(t.slice(m.index! + m[0].length, m.index! + m[0].length + 30).replace(/\\[A-Za-z]+/g, m2 => c.doc.numberMacros.has(m2.slice(1)) ? '1' : ''))).length;
      const pattern = p.sentences.some(s => !new RegExp(`${MODEL}|${HARNESS}`).test(noArgs(s.latex)));
      if (pairs >= 3 && !pattern) emit(c, p, p.sentences[0]?.latex || '', `${pairs} 组「模型 + 数字」`);
    }
  },
  additiveOpeners(c) {
    const ADD = /^(?:Moreover|Furthermore|Additionally|In addition|Notably|Importantly|Crucially|Also|Besides)\b/;
    for (const p of c.doc.paras) {
      const hits = p.sentences.filter(s => ADD.test(s.plain));
      if (hits.length >= 2) emit(c, p, hits[1].latex, `本段 ${hits.length} 句以 Moreover/Notably 这类词开头。`);
    }
  },
  reNarrate(c) {
    const sents = c.doc.paras.filter(p => BODY.includes(p.role)).flatMap(p => p.sentences.map(s => ({ p, s, set: content(s.plain.replace(/\d+(?:\.\d+)?/g, '')) })));
    let n = 0;
    for (let j = 0; j < sents.length && n < 15; j++) for (let i = 0; i < j; i++) {
      if (sents[i].p.sec === sents[j].p.sec || sents[j].set.size < 8) continue;
      if (shared(sents[i].set, sents[j].set) >= 8 && jaccard(sents[i].set, sents[j].set) >= 0.5) { emit(c, sents[j].p, sents[j].s.latex, `${sectionTitle(c.doc, sents[i].p)}:${short(sents[i].s.plain, 80)}`); n++; break; }
    }
  },
  tense(c) {
    const PAST = /\b(?:ran|mined|evaluated|sampled|selected|collected|trained|computed|filtered|built|generated|wrote|checked|replayed|rejected|admitted)\b/gi;
    const PRES = /\b(?:runs|mines|evaluates|samples|selects|collects|trains|computes|filters|builds|generates|writes|checks|replays|rejects|admits)\b/gi;
    for (const s of c.doc.sections.filter(x => x.role === 'method')) {
      // A design decision told as what we found ("we found that per-class thresholds overfit") is past tense by right.
      const ps = c.doc.paras.filter(p => p.sec === s.index && p.role === 'method'), text = ps.flatMap(p => p.sentences.map(x => x.plain)).filter(x => !/\bwe\s+(?:found|observed|noticed|saw)\b/i.test(x)).join(' ');
      const past = (text.match(PAST) || []).length, pres = (text.match(PRES) || []).length;
      if (past + pres >= 5 && past / (past + pres) > 0.3) emit(c, ps[0], ps[0].sentences[0]?.latex || '', `方法节「${s.title}」用了 ${past} 个过去时的过程动词(现在时 ${pres} 个)。`);
    }
    for (const p of c.doc.paras.filter(q => q.role === 'setup' || q.role === 'results')) {
      const past = (p.plain.match(PAST) || []).length, pres = (p.plain.match(PRES) || []).length;
      if (past >= 2 && pres >= 2) emit(c, p, p.sentences[0]?.latex || '', '同一段里描述做过的事,时态在过去时和现在时之间来回切换。', { severity: 'low' });
    }
  },
  pointerMissing(c) {
    // A text that never cross-references a float (a converted post) places each figure next to its discussion; there is nothing to point with.
    if (!c.doc.floats.some(f => c.doc.refs.some(r => f.label.includes(r.key)))) return;
    for (const p of c.doc.paras.filter(q => q.role === 'results')) p.sentences.forEach((s, i) => {
      if (!numberTokens(s.latex, c.doc, true).length || !new RegExp(FINDING, 'i').test(s.plain)) return;
      const before = p.sentences.slice(0, i + 1).map(x => x.latex).join(' ');
      if (!/\\(?:[cC]ref|ref|autoref)\{|\b(?:Table|Figure|Fig\.|Panel)\s|\bpanel\s+\(?[a-z]\)?/.test(before)) emit(c, p, s.latex);
    });
  },

  // wording
  synonyms(c) {
    // Synonym classes come from the detector's config (levels.json), so a field can add its own. Related Work describes other
    // papers' terms and quoted text is not the author's: both are left out. A term-of-art inside a fixed phrase (rollout
    // engine) is excluded by the class's "except" pattern.
    const cfg = (c.det.config || {}) as { classes?: { names: string[]; except?: string }[] };
    const texts = c.doc.paras.filter(p => p.role !== 'related').map(p => p.plain.replace(/“[^”]*”|"[^"]*"/g, ' ').toLowerCase());
    const all = texts.join('\n');
    for (const cls of cfg.classes || []) {
      const scrub = cls.except ? all.replace(new RegExp(cls.except, 'gi'), ' ') : all;
      const used = cls.names.map(t => ({ t, n: (scrub.match(new RegExp(`\\b${t.replace(/[-]/g, '[- ]?')}s?\\b`, 'g')) || []).length })).filter(x => x.n >= 2);
      if (used.length < 2) continue;
      const declared = c.doc.paras.some(p => p.sentences.some(s => used.filter(u => s.plain.toLowerCase().includes(u.t)).length >= 2 && /\(|i\.e\.|also called|we call|refer to|short for|or equivalently|interchangeably/i.test(s.plain)));
      if (declared) continue;
      const p = c.doc.paras.find(q => q.role !== 'related' && q.plain.toLowerCase().includes(used[1].t)) || null;
      emit(c, p, p?.sentences.find(s => s.plain.toLowerCase().includes(used[1].t))?.latex || used.map(u => u.t).join(' / '), used.map(u => `「${u.t}」${u.n} 次`).join('、'));
    }
  },
  definedTermDrift(c) {
    // A name the paper defines ("We call each trained scorer a probe", "\emph{headroom}") and the general word it replaces:
    // after the definition the defined name should carry the concept. Reports the pair with counts after the definition.
    const DEF = /\bwe\s+(?:call|term|name|refer\s+to)\s+(?:(?:each|every|the|this|a|an|such)\s+)?((?:[\w-]+\s+){0,2}?[\w-]+)\s+(?:an?|the|as(?:\s+an?|\s+the)?)\s+([A-Za-z][\w-]*)\b/i;
    const order = c.doc.paras.filter(p => p.role !== 'abstract' && p.role !== 'summary' && p.role !== 'related');
    const flat = order.flatMap((p, k) => p.sentences.map(s => ({ p, s, k })));
    const reported = new Set<string>();
    flat.forEach((x, i) => {
      const m = DEF.exec(x.s.latex.replace(/\\(?:emph|textit|textbf)\{([^{}]*)\}/g, '$1'));
      if (!m) return;
      const general = m[1].toLowerCase().split(/\s+/).pop()!.replace(/s$/, ''), name = m[2].toLowerCase().replace(/s$/, '');
      if (general === name || general.length < 4 || name.length < 3 || STOP.has(general) || reported.has(general)) return;
      const after = flat.slice(i + 1).map(y => y.s.plain.toLowerCase()).join(' ');
      const nGeneral = (after.match(new RegExp(`\\b${general}s?\\b`, 'g')) || []).length, nName = (after.match(new RegExp(`\\b${name}s?\\b`, 'g')) || []).length;
      if (nGeneral >= 3 && nName >= 3) {
        reported.add(general);
        const at = flat.slice(i + 1).find(y => new RegExp(`\\b${general}s?\\b`, 'i').test(y.s.plain));
        emit(c, at?.p || x.p, at?.s.latex || x.s.latex, `定义了「${name}」之后,「${general}」仍出现 ${nGeneral} 次(「${name}」${nName} 次)`, { severity: 'low' });
      }
    });
  },
  nameForms(c) {
    // Prose and captions, code names in \texttt left out.
    const strip = (t: string) => toPlain(t.replace(/\\texttt\{[^}]*\}|\\url\{[^}]*\}/g, ' '), c.doc.macros);
    const texts: { p: Para | null; t: string }[] = [...c.doc.paras.map(p => ({ p, t: strip(p.body) })), ...c.doc.floats.map(f => ({ p: null, t: strip(f.caption) }))];
    const forms = new Map<string, Map<string, { n: number; p: Para | null; t: string }>>();
    const add = (form: string, p: Para | null, t: string) => { const key = form.toLowerCase().replace(/[-\s–]/g, ''); if (key.length < 4 || /^\d+$/.test(key)) return; const m = forms.get(key) || new Map(); const x = m.get(form) || { n: 0, p, t }; x.n++; m.set(form, x); forms.set(key, m); };
    for (const { p, t } of texts) {
      for (const m of t.matchAll(/(?<![\w-])(?:[A-Za-z]+(?:-[A-Za-z0-9.]+)+|[A-Za-z]+-?\d+(?:\.\d+)?|[A-Z][a-z]+ \d+(?:\.\d+)?)(?![\w-])/g)) add(m[0].replace(/\.$/, ''), p, t);
    }
    const keys = new Set(forms.keys());
    for (const { p, t } of texts) for (const m of t.matchAll(/\b[A-Za-z]{4,}\b/g)) if (keys.has(m[0].toLowerCase())) add(m[0], p, t);
    for (const m of forms.values()) {
      const list = [...m.entries()];
      const distinct = new Set(list.map(([f]) => f.charAt(0).toLowerCase() + f.slice(1)));
      if (distinct.size < 2) continue;
      // A hyphenated compound modifier before a noun and the open form after it (the stage-3 model / Stage 3) are one form.
      const hyph = list.find(([f]) => /-/.test(f));
      if (hyph && new Set(list.map(([f]) => f.toLowerCase().replace(/[-\s]+/g, ' '))).size === 1 && list.some(([f]) => /\s/.test(f))
        && new RegExp(`${hyph[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+[a-z]`).test(hyph[1].t)) continue;
      // Case alone, against an all-lowercase form, is Title Case in a heading or caption title.
      if (new Set(list.map(([f]) => f.toLowerCase())).size === 1 && list.some(([f]) => f === f.toLowerCase())) continue;
      // Report at the rarer form, which is usually the slip.
      const [f, x] = [...list].sort((a, b) => a[1].n - b[1].n)[0];
      emit(c, x.p, x.p?.sentences.find(s => s.plain.includes(f))?.latex || short(x.t, 200), list.map(([g, y]) => `「${g}」${y.n} 次`).join('、'), { match: f, section: x.p ? undefined : '图表标题' });
    }
  },
  unitDrift(c) {
    // One population, one unit noun: the same count given as "500 prompts" in one place and "500 samples" in another.
    const UNITS = 'prompts?|sequences?|trajectories|trajectory|samples?|examples?|items?|tasks?|instances?|problems?|questions?|episodes?|conversations?|documents?|traces?|requests?';
    const by = new Map<string, Map<string, { n: number; p: Para; s: Sent }>>();
    for (const p of c.doc.paras.filter(q => q.role !== 'related')) for (const s of p.sentences) for (const m of s.plain.matchAll(new RegExp(String.raw`\b(\d[\d,]*)(?:-|\s+)(?:[a-z]+\s+){0,1}?(${UNITS})\b`, 'gi'))) {
      const n = m[1].replace(/,/g, ''); if (Number(n) < 10) continue;
      const unit = m[2].toLowerCase().replace(/ies$/, 'y').replace(/s$/, '');
      const u = by.get(n) || new Map(); const x = u.get(unit) || { n: 0, p, s }; x.n++; u.set(unit, x); by.set(n, u);
    }
    for (const [n, u] of by) if (u.size >= 2) {
      const list = [...u.entries()], later = list[1][1];
      emit(c, later.p, later.s.latex, `同一个数 ${n} 配了不同的单位名词:${list.map(([k, x]) => `「${k}」${x.n} 次`).join('、')}`);
    }
  },
  metricNames(c) {
    const all = c.doc.paras.map(p => p.plain).join('\n');
    const FAM: [string, string[]][] = [['度量', ['accuracy', 'pass rate', 'success rate', 'resolve rate', 'solve rate', 'win rate', 'pass@1']], ['单位', ['points', 'pp', 'percentage points']], ['区间', ['CI', 'confidence interval']]];
    const declared = /\b(?:report|use|call|refer to|denote)\b[^.]{0,60}\bas\s+(?:the\s+)?(?:accuracy|pass rate|success rate|resolve rate|score)\b/i.test(all);
    for (const [name, members] of FAM) {
      const used = members.map(t => ({ t, n: (all.match(new RegExp(`\\b${t.replace(/[@]/g, '\\@')}s?\\b`, t === 'CI' || t === 'pp' ? 'g' : 'gi')) || []).length })).filter(x => x.n >= 2);
      if (used.length < 2 || (name === '度量' && declared)) continue;
      const p = c.doc.paras.find(q => new RegExp(`\\b${used[1].t}`, 'i').test(q.plain)) || null;
      emit(c, p, p?.sentences.find(s => new RegExp(`\\b${used[1].t}`, 'i').test(s.plain))?.latex || '', `${name}:` + used.map(u => `「${u.t}」${u.n} 次`).join('、'));
    }
  },
  definitions(c) {
    // Re-glossing a term more than about a page (500 words) after its definition is allowed.
    const seen = new Map<string, number>();
    let words = 0;
    for (const p of c.doc.paras.filter(q => q.role !== 'abstract' && q.role !== 'summary')) { for (const s of p.sentences) {
      if (!/\b(?:we\s+(?:call|define|refer\s+to|denote|term)|is\s+called|known\s+as)\b/i.test(s.plain)) continue;
      for (const m of s.latex.matchAll(/\\(?:emph|textit)\{([^}]+)\}/g)) { const t = m[1].toLowerCase(), at = seen.get(t); if (at !== undefined && words - at < 500) emit(c, p, s.latex, m[1]); else seen.set(t, words); }
    } words += p.words; }
  },
  acronyms(c) {
    // Field-wide acronyms and units come from the detector's whitelist (levels.json config); hardware and model numbers
    // (H100, A100X), units after a number (25 GB/s) and \texttt code are not acronyms. A lower-case long form
    // ("supervised fine-tuning (SFT)") is a definition; it is reported separately for not being in Title Case.
    const WL = new Set([...'AI ML NLP LLM LLMs GPU GPUs CPU TPU API APIs URL HTTP JSON PDF CLI OS US UK EU ID IO SQL RAM CUDA FLOPs PR PRs TBD CI CIs GPT BERT PaLM GLM'.split(' '), ...(((c.det.config || {}) as { whitelist?: string[] }).whitelist || [])]);
    // A label in capitals that is also an ordinary word of the paper (VALID, FAIR) is not an acronym.
    const plainWords = new Set(c.doc.paras.map(p => p.plain).join(' ').match(/\b[a-z]{3,}\b/g) || []);
    const units = [c.doc.paras.filter(p => p.role === 'abstract' || p.role === 'summary'), c.doc.paras.filter(p => p.role !== 'abstract' && p.role !== 'summary')];
    const reported = new Set<string>();
    const report = (p: Para, quote: string, msg: string, sev?: Severity) => { if (!reported.has(msg)) { reported.add(msg); emit(c, p, quote, msg, { severity: sev }); } };
    const title = c.doc.title;
    units.forEach((ps, u) => {
      const defs = new Map<string, number>(); let at = 0;
      const order: { p: Para; s: Sent; i: number }[] = ps.flatMap(p => p.sentences.map(s => ({ p, s, i: at++ })));
      for (const x of order) for (const m of x.s.plain.matchAll(/([A-Za-z][A-Za-z-]+(?:\s+(?:of|for|and|the|in|on|to|[A-Za-z][A-Za-z-]+)){0,6})\s+\(([A-Z][A-Za-z0-9]*[A-Z][A-Za-z0-9]*)s?\)/g)) {
        // The long form must spell the acronym: its words' initials end with the acronym's letters.
        const initials = m[1].split(/[\s-]+/).filter(w => !/^(?:of|for|and|the|in|on|to)$/i.test(w)).map(w => w[0].toUpperCase()).join('');
        if (!initials.endsWith(m[2].replace(/[^A-Z]/g, '').slice(-Math.min(initials.length, m[2].replace(/[^A-Z]/g, '').length)))) {
          // An all-capitals acronym after a word that cannot spell it ("a planning (RL) step"): the expansion is wrong.
          const letters = m[2].replace(/[^A-Z]/g, ''), word = m[1].split(/\s+/).pop() || '';
          if (u === 1 && m[2] === letters && letters.length >= 2 && letters.length <= 4 && /^[a-z]/i.test(word) && word[0].toUpperCase() !== letters[letters.length - 1]) {
            report(x.p, `${word} (${m[2]})`, `缩写 ${m[2]} 前面的词「${word}」拼不出这个缩写:括号前应是它的全称,或者去掉括号里的缩写。`);
          }
          continue;
        }
        if (defs.has(m[2])) { if (u === 1) report(x.p, x.s.latex, `缩写 ${m[2]} 在正文里定义了两次。`); } else defs.set(m[2], x.i);
        // The long form: words from the end until their initials cover the acronym.
        const need = m[2].replace(/[^A-Z]/g, '').length, ws = m[1].split(/\s+/);
        let got = 0, k = ws.length;
        while (k > 0 && got < need) { k--; got += ws[k].split('-').filter(w => w && !/^(?:of|for|and|the|in|on|to)$/i.test(w)).length; }
        const long = ws.slice(k).join(' ');
        if (u === 1 && /^[a-z]/.test(long)) report(x.p, x.s.latex, `缩写 ${m[2]} 的全称「${long}」没有按 Title Case 写。`, 'low');
      }
      if (u === 0) return;
      for (const x of order) for (const m of x.s.plain.replace(/\b\d+(?:\.\d+)?\s*[KMGTP]i?B(?:\/s)?\b/g, ' ').matchAll(/(?<![\w-])([A-Z][A-Z0-9]{1,}[a-z]?)s?(?![\w-])/g)) {
        const a = m[1];
        if (WL.has(a) || /^[A-Z]\d+$/.test(a) || /^[A-Z]+\d+[A-Z]*$/.test(a) || /^[IVX]+$/.test(a) || title.includes(a) || plainWords.has(a.toLowerCase())) continue;
        if (new RegExp(String.raw`\\texttt\{[^}]*\b${a}\b`).test(x.s.latex)) continue;
        const d = defs.get(a);
        if (d === undefined) report(x.p, x.s.latex, `缩写 ${a} 在正文里没有展开过。`, 'low');
        else if (x.i < d) report(x.p, x.s.latex, `缩写 ${a} 在定义之前就用了。`);
      }
    });
  },
  acronymBudget(c) {
    // Only acronyms the paper coins count: field-wide ones (the detector's whitelist: RL, MoE, KV ...) and official names of
    // cited tools or methods (a citation right after the definition) are not coined.
    const WL = new Set(((c.det.config || {}) as { whitelist?: string[] }).whitelist || []);
    const defs = new Map<string, Para>();
    for (const p of c.doc.paras.filter(q => q.role !== 'abstract' && q.role !== 'summary')) for (const s of p.sentences) for (const m of s.plain.matchAll(/[A-Z][A-Za-z-]+(?:\s+(?:of|for|and|the|in|on|to|[A-Z][A-Za-z-]+)){0,6}\s+\(([A-Z][A-Za-z0-9]*[A-Z][A-Za-z0-9]*)s?\)/g)) {
      if (defs.has(m[1]) || WL.has(m[1])) continue;
      if (new RegExp(String.raw`\(${m[1]}s?\)\s*(?:\\cite|\{\[\}|~?\\cite)`).test(s.latex.replace(/\\(?:textbf|emph|textit)\{([^{}]*)\}/g, '$1'))) continue;
      defs.set(m[1], p);
    }
    const all = c.doc.paras.filter(p => p.role !== 'abstract' && p.role !== 'summary').map(p => p.plain).join(' ');
    if (defs.size > 3) emit(c, [...defs.values()][0], [...defs.keys()].join('、'), `正文新造了 ${defs.size} 个缩写(${[...defs.keys()].join('、')}),多于 3 个。`);
    for (const [a, p] of defs) { const n = (all.match(new RegExp(`(?<![\\w-])${a}s?(?![\\w-])`, 'g')) || []).length - 1; if (n < 3) emit(c, p, a, `缩写 ${a} 定义后只用了 ${n} 次。`, { severity: 'low' }); }
  },
  wordLength(c) {
    // Model, dataset and product names (capitalised mid-sentence, hyphenated with digits) are not word choice.
    for (const p of c.doc.paras.filter(q => q.words >= 60)) {
      const w = (p.plain.replace(/(?<=[a-z,;:]\s)[A-Z][\w-]*|\b[\w]+-[\w.-]*\d[\w.-]*/g, ' ').match(/[A-Za-z]+/g) || []).filter(x => !(x.length <= 6 && x === x.toUpperCase()));
      const mean = w.reduce((n, x) => n + x.length, 0) / Math.max(1, w.length);
      if (mean > 5.6) emit(c, p, p.sentences[0]?.latex || '', mean.toFixed(1), { severity: 'low' });
    }
  },
  hedgeRate(c) {
    const H = /\b(?:may|might|could|possibly|perhaps|likely|probably|potentially|suggests?|appears? to|seems? to|somewhat|relatively|presumably)\b/gi;
    for (const s of c.doc.sections.filter(x => ['abstract', 'intro', 'results', 'discussion', 'conclusion'].includes(x.role))) {
      const ps = c.doc.paras.filter(p => p.sec === s.index), words = ps.reduce((n, p) => n + p.words, 0);
      if (words < 150) continue;
      const rate = 1000 * ps.reduce((n, p) => n + (p.plain.match(H) || []).length, 0) / words;
      if (rate > 20) emit(c, ps[0], s.title, `「${s.title}」每千词 ${rate.toFixed(0)} 个限定词,超过 20。`);
    }
  },
  vagueQuantity(c) {
    // "how many" asks; it does not quantify.
    const V = /(?<!\bhow\s)\b(?:a few|few|several|many|numerous|a (?:handful|majority|minority) of|slightly|marginally|modestly|substantially|considerably|markedly|dramatically|barely|far (?:more|less|smaller|larger|fewer)|much (?:more|less|smaller|larger)|(?<!the )most)\b/i;
    for (const p of c.doc.paras.filter(q => ['abstract', 'intro', 'results', 'discussion', 'conclusion'].includes(q.role))) {
      const hasNum = p.sentences.some(s => numberTokens(s.latex, c.doc).length > 0);
      const hits = p.sentences.filter(s => V.test(s.plain) && !numberTokens(s.latex, c.doc).length && (hasNum || /\\[cC]ref\{(?:tab|fig)/.test(s.latex)));
      if (hits.length && (p.role === 'abstract' || hits.length > 1)) for (const s of hits) emit(c, p, s.latex, (V.exec(s.plain) || [''])[0]);
    }
  },
  spelling(c) {
    const PAIRS: [RegExp, RegExp][] = [[/\bbehaviours?\b/i, /\bbehaviors?\b/i], [/\bfavou?r/i, /\bfavor/i], [/\bcolours?\b/i, /\bcolors?\b/i], [/\bmodelling\b/i, /\bmodeling\b/i], [/\blabelled\b/i, /\blabeled\b/i],
      [/\bcancelled\b/i, /\bcanceled\b/i], [/\banalys(?:e|ed|ing)\b/i, /\banalyz(?:e|ed|es|ing)\b/i], [/\bcentre\b/i, /\bcenter\b/i], [/\bgrey\b/i, /\bgray\b/i], [/\blicence\b/i, /\blicense\b/i], [/\bdefence\b/i, /\bdefense\b/i],
      [/\b(?:organ|general|normal|standard|summar|optim|minim|maxim|character|recogn|real|util|priorit|categor)is(?:e|ed|es|ing|ation)\b/i, /\b(?:organ|general|normal|standard|summar|optim|minim|maxim|character|recogn|real|util|priorit|categor)iz(?:e|ed|es|ing|ation)\b/i]];
    const all = c.doc.paras.map(p => p.plain).join('\n');
    const br: string[] = [], us: string[] = [];
    for (const [b, a] of PAIRS) { const x = b.exec(all), y = a.exec(all); if (x && !(b.source.includes('favou') && !/favour/i.test(x[0]))) br.push(x[0]); if (y) us.push(y[0]); }
    if (br.length && us.length) { const p = c.doc.paras.find(q => q.plain.includes(us[0])) || null; emit(c, p, p?.sentences.find(s => s.plain.includes(us[0]))?.latex || us[0], `英式 ${br.slice(0, 4).join('、')};美式 ${us.slice(0, 4).join('、')}`); }
    for (const p of c.doc.paras) for (const s of p.sentences) if (/\b(?:whilst|amongst)\b/i.test(s.plain)) emit(c, p, s.latex, 'whilst / amongst');
  },
  identifiers(c) {
    for (const p of c.doc.paras.filter(q => ['abstract', 'intro', 'results', 'discussion', 'conclusion', 'method'].includes(q.role))) for (const s of p.sentences) {
      const t = noArgs(s.latex).replace(/\\texttt\{[^}]*\}|\\verb(.).*?\1|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\$[^$]*\$|\\[A-Za-z]+/g, ' ');
      const m = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b|\b[a-z]+[A-Z][A-Za-z0-9]+\b|\b[\w.-]+\/[\w./-]+\.(?:py|json|ya?ml|sh|md|txt|toml)\b|(?<![\w-])--[a-z][\w-]+|\b[A-Z]{2,}_[A-Z_]+\b/.exec(t);
      if (m && !/^(?:iPhone|vLLM|macOS|iOS|arXiv|eBay|pH|xAI)$/.test(m[0])) emit(c, p, s.latex, m[0], { match: m[0] });
    }
    for (const p of c.doc.paras.filter(q => q.role === 'setup' || q.role === 'method')) { const n = (p.body.match(/\\texttt\{/g) || []).length; if (n > 2) emit(c, p, p.sentences[0]?.latex || '', `本段 ${n} 处 \\texttt`, { severity: 'low' }); }
  },
};
// Detectors the fork adds live in fork/detectors.ts and share these helpers.
const FORK_TOOLS = { toPlain, content, jaccard, numberTokens: (latex: string, doc: Doc) => numberTokens(latex, doc), cited };
for (const [name, impl] of Object.entries(FORK_IMPLS)) IMPLS[name] = c => impl({ doc: c.doc, profile: c.profile, out: c.out, tools: FORK_TOOLS, emit: (p, quote, detail, opts) => emit(c, p, quote, detail, opts) });

function sliceBetween(doc: Doc, from: number, to: number) {
  // Reconstruct the prose between two positions from the sections' text.
  return doc.sections.map(s => { const a = Math.max(from, s.start) - s.start, b = Math.min(to, s.start + s.text.length) - s.start; return a < b ? s.text.slice(a, b) : ''; }).join(' ');
}

// ---------------------------------------------------------------- running and scoring
export function compileDeai(rules: DeaiRules) {
  const map = new Map<string, RegExp>();
  for (const e of rules.entries) { try { map.set(e.id, new RegExp(e.pattern, 'gi')); } catch { /* a pattern the browser cannot compile is skipped */ } }
  return map;
}

function runLevel(data: LevelsData, level: Level, doc: Doc, profile: ProfileId, deai: Map<string, RegExp>): Finding[] {
  const out: Finding[] = [];
  for (const det of level.detectors) {
    if (det.kind === 'model') continue;
    if (det.genres && !det.genres.includes(profile)) continue;
    if (doc.passage && (det.scope === 'document' || (det.run && [det.run].flat().some(r => r.unit === 'lead' || r.unit === 'heading' || r.group)))) continue;
    const rule = level.rules.find(r => r.id === det.rule_id);
    if (!rule) continue;
    const c: Ctx = { doc, level, det, rule, profile, blog: profile === 'blog', deai, out, data };
    try {
      if (det.impl) IMPLS[det.impl]?.(c);
      else for (const spec of [det.run || []].flat()) runGeneric(c, spec);
    } catch (error) { console.warn(`detector ${det.id} failed`, error); }
  }
  // One finding per rule, paragraph and quote.
  const seen = new Set<string>();
  return out.filter(f => { const k = `${f.rule_id}|${f.paragraph}|${f.quote}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

/** 0-100. Each finding costs its severity weight (high 3, medium 2, low 1)
 *  times its detector's confidence; one rule costs at most 6 (two high
 *  findings), so a single noisy rule cannot sink a level; the total is set
 *  against the paper's length. A document with no findings scores 100, a
 *  clean one with a handful of minor findings stays in the 80s, and each
 *  rule broken in earnest costs a few points. */
export function score(findings: Finding[], words: number) {
  const perRule = new Map<string, number>();
  // A candidate below confidence 0.6 waits for a reader (or the model diagnosis) and costs nothing.
  for (const f of findings) if ((f.confidence ?? 1) >= 0.6) perRule.set(f.rule_id, (perRule.get(f.rule_id) || 0) + WEIGHT[f.severity] * (f.confidence ?? 1));
  let penalty = 0;
  for (const w of perRule.values()) penalty += Math.min(6, w);
  const cap = Math.min(100, ...findings.map(f => f.cap ?? 100));
  return Math.min(cap, Math.round(100 * Math.exp(-penalty / (30 + 10 * Math.max(1, words / 1500)))));
}

/** One finding of a model diagnosis, as the panel keeps it. */
export interface ModelItem { quote: string; rule_id: string; problem_zh?: string; fix_zh?: string }
/** How much a model finding weighs in the 含模型诊断 score. */
export const MODEL_CONFIDENCE = 0.6;
/** The level score with a model diagnosis folded in. Model findings that repeat a code finding of the same rule on the same
 *  text are dropped; of the rest, each rule counts once, at its severity times 0.6 (a model diagnosis has its own false
 *  positives: on a real blog about one in fifteen findings misread the text). The code-only score stays what the detectors
 *  alone can see. */
export function scoreWithModel(findings: Finding[], items: ModelItem[], level: Level, words: number) {
  const key = (q: string) => q.replace(/\\[A-Za-z]+\*?|[{}$\\]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 40);
  const fresh = items.filter(it => it.rule_id && !findings.some(f => f.rule_id === it.rule_id && key(f.quote).length > 8 && (key(f.quote).includes(key(it.quote).slice(0, 25)) || key(it.quote).includes(key(f.quote).slice(0, 25)))));
  const extra: Finding[] = fresh.filter((it, i) => fresh.findIndex(x => x.rule_id === it.rule_id) === i)
    .map(it => ({ level: level.id, rule_id: it.rule_id, detector: 'model', severity: level.rules.find(r => r.id === it.rule_id)?.severity || 'medium', quote: it.quote, section: '', problem_zh: it.problem_zh || '', fix_zh: it.fix_zh || '', confidence: MODEL_CONFIDENCE }));
  return score([...findings, ...extra], words);
}

export function runLevels(data: LevelsData, rules: DeaiRules, doc: Doc, profile: ProfileId): Report {
  const deai = compileDeai(rules);
  const levels = data.levels.map(level => { const findings = runLevel(data, level, doc, profile, deai); return { id: level.id, name_zh: level.name_zh, score: score(findings, doc.words), findings }; });
  const framework = data.levels.find(l => l.id === 'framework');
  const { shares, total, totalRange, floatRange } = sectionShares(doc, framework, profile);
  return { levels, shares, total, totalRange, floatRange, floats: doc.floats.filter(f => f.env !== 'algorithm').length, story: storyUnits(doc) };
}

/** Code-detector findings for a passage, paragraph-scope detectors only. */
export function checkPassageWith(data: LevelsData, rules: DeaiRules, doc: Doc, profile: ProfileId = 'award-paper'): Finding[] {
  const deai = compileDeai(rules);
  return data.levels.flatMap(level => runLevel(data, level, doc, profile, deai));
}
