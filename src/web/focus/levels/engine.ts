/* Runs the code detectors of style/levels.json on a paper or a passage.
 * Regex detectors carry a declarative `run` spec; structural and metric
 * detectors name an `impl` below. Model detectors are not run here; they
 * feed the level's diagnose prompt (style/method.ts). */
import type { Detector, Finding, Level, LevelId, LevelRule, LevelsData, ProfileId, Role, RunSpec, Severity } from './types.ts';
import type { Doc, Para, Sent } from './doc.ts';
import { proseChars } from './doc.ts';
import { toPlain } from '../deai/plain.ts';

export interface DeaiRules { entries: { id: string; pattern: string }[] }
export interface LevelReport { id: LevelId; name_zh: string; score: number; findings: Finding[] }
export interface Share { role: string; title: string; chars: number; share: number; range?: [number, number] }
export interface StoryUnit { name: string; text: string; overlap?: number }
export interface Report { levels: LevelReport[]; shares: Share[]; total: number; totalRange?: [number, number]; floats: number; floatRange?: [number, number]; story: StoryUnit[] }

interface Ctx { doc: Doc; level: Level; det: Detector; rule: LevelRule; profile: ProfileId; deai: Map<string, RegExp>; out: Finding[]; data: LevelsData }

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

/** LaTeX with arguments of citations, references, labels and URLs removed. */
const noArgs = (latex: string) => latex.replace(/\\(?:cite[a-z]*|[cC]ref|ref|eqref|autoref|label|url|href|includegraphics|input)\*?(?:\[[^\]]*\])*\{[^}]*\}/g, ' ');
const LIT = /(?<![\w.\\{-])(?!(?:19|20)\d\d\b)\d+(?:[.,]\d+)?(?![\w-])/g;
/** Number tokens of a sentence: number macros by name, literals by value
 *  (with their unit when they have one). `results` keeps only the tokens
 *  that read as results: macros, percentages, points and decimals. */
export function numberTokens(latex: string, doc: Doc, results = false): string[] {
  const t = noArgs(latex), out: string[] = [];
  for (const m of t.matchAll(/\\([A-Za-z]+)(?![A-Za-z])/g)) if (doc.numberMacros.has(m[1])) out.push('\\' + m[1]);
  for (const m of t.replace(/\$[^$]*\$/g, ' ').matchAll(new RegExp(LIT.source + String.raw`(\s*(?:\\%|%|points?\b|pp\b|×|\\times))?`, 'g'))) {
    const unit = (m[1] || '').replace(/\\/g, '').trim();
    if (results && !unit && !/\./.test(m[0])) continue;
    out.push(m[0].replace(/\s+/g, '').replace(/\\/g, ''));
  }
  return out;
}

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
const sentencesOf = (doc: Doc, roles?: Role[]) => doc.paras.filter(p => !roles || roles.includes(p.role)).flatMap(p => p.sentences.map((s, i) => ({ p, s, i })));
const sectionTitle = (doc: Doc, p: Para | null, fallback = '全文') => p ? p.section + (p.subsection ? ' / ' + p.subsection : '') : fallback;

function emit(c: Ctx, p: Para | null, quote: string, detail = '', opts: { severity?: Severity; match?: string; section?: string } = {}) {
  const fill = (s?: string) => (s || '').replace('{detail}', detail);
  c.out.push({ level: c.level.id, rule_id: c.rule.id, detector: c.det.id, severity: opts.severity || c.rule.severity, quote: short(quote), match: opts.match,
    paragraph: p?.key, section: opts.section || sectionTitle(c.doc, p), problem_zh: fill(c.det.problem_zh) || detail, fix_zh: fill(c.det.fix_zh) });
}

// ---------------------------------------------------------------- generic regex runner
function runGeneric(c: Ctx, spec: RunSpec) {
  const flags = spec.flags ?? 'i';
  const patterns = [...(spec.match ? [re(spec.match, flags)] : []), ...(spec.deai || []).map(id => c.deai.get(id)).filter((r): r is RegExp => Boolean(r))];
  const hitIn = (text: string) => { for (const r of patterns) { const m = first(r, text); if (m) return m; } return null; };
  const pick = (s: Sent) => spec.on === 'latex' ? s.latex : s.plain;
  const hits: { p: Para | null; quote: string; match: string; section: number }[] = [];
  if (spec.unit === 'heading') {
    for (const h of c.doc.headings) { if (h.level > 3) continue; const m = hitIn(h.title); if (m) hits.push({ p: null, quote: h.title, match: m, section: h.section }); }
  } else {
    let lastSec = -1;
    for (const p of c.doc.paras) {
      const leadOfSection = p.sec !== lastSec; lastSec = p.sec;
      if (spec.sections && !spec.sections.includes(p.role)) continue;
      if (spec.skip?.includes(p.role)) continue;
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
        if (spec.unless_prev && prev && test(spec.unless_prev, pick(prev), flags)) continue;
        hits.push({ p, quote: s.latex, match: m, section: p.sec });
      }
    }
  }
  const counts = new Map<number, number>();
  for (const h of hits) counts.set(h.section, (counts.get(h.section) || 0) + 1);
  for (const h of hits) {
    if (spec.group === 'section' && (counts.get(h.section) || 0) < (spec.min || 1)) continue;
    emit(c, h.p, h.quote, '', { match: h.match, section: h.p ? undefined : c.doc.sections[h.section]?.title });
  }
}

// ---------------------------------------------------------------- whole-paper measures (also shown in the panel)
const ROLE_ORDER = ['abstract', 'intro', 'method', 'setup', 'results', 'discussion', 'limitations', 'related', 'conclusion', 'other'];
export function sectionShares(doc: Doc, level?: Level, profile?: ProfileId): { shares: Share[]; total: number; totalRange?: [number, number]; floatRange?: [number, number] } {
  const kept = doc.sections.filter(s => !/acknowledg|contribution|impact|ethic|availability|reproducib/i.test(s.title) && s.chars > 0);
  const total = kept.reduce((n, s) => n + s.chars, 0) || 1;
  const type = profile && level?.section_profiles?.types[profile];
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
export function storyUnits(doc: Doc): StoryUnit[] {
  const abs = doc.paras.filter(p => p.role === 'abstract').flatMap(p => p.sentences);
  const claim = abs.filter(s => /\bwe\s+(?:show|find|introduce|demonstrate|present)\b|\d/i.test(s.plain));
  const intro = doc.paras.filter(p => p.role === 'intro' && !p.list && !ROADMAP.test(p.plain));
  const concl = doc.paras.filter(p => p.role === 'conclusion');
  const units: StoryUnit[] = [
    { name: '标题', text: doc.title },
    { name: '摘要主张句', text: (claim.length ? claim : abs).map(s => s.plain).join(' ') },
    { name: '引言末段', text: intro.length ? intro[intro.length - 1].plain : '' },
    { name: '结论首两句', text: concl.length ? concl[0].sentences.slice(0, 2).map(s => s.plain).join(' ') : '' },
  ];
  const a = content(units[1].text);
  for (const u of units) if (u !== units[1] && u.text) u.overlap = Math.round(100 * jaccard(a, content(u.text))) / 100;
  return units;
}

// ---------------------------------------------------------------- structural and metric detectors
type Impl = (c: Ctx) => void;
const intro = (d: Doc) => d.paras.filter(p => p.role === 'intro');
const items = (p: Para) => p.body.split(/\\item\b/).slice(1).map(s => s.replace(/\\end\{(?:itemize|enumerate)\}[\s\S]*$/, '').trim()).filter(Boolean);
const absSents = (d: Doc) => d.paras.filter(p => p.role === 'abstract').flatMap(p => p.sentences.map(s => ({ p, s })));
const CLOSERS = ['paves-the-way', 'opens-avenues', 'step-toward', 'lay-foundation', 'exciting-directions'];
const anyDeai = (c: Ctx, ids: string[], text: string) => ids.some(id => { const r = c.deai.get(id); return r ? first(r, text) !== null : false; });

const IMPLS: Record<string, Impl> = {
  // story
  storyClaim(c) {
    const units = storyUnits(c.doc).filter(u => u.text && u.overlap !== undefined && !(u.name === '标题' && u.text.split(/\s+/).length <= 4));
    const low = units.filter(u => (u.overlap ?? 1) < 0.15);
    if (low.length) emit(c, c.doc.paras.find(p => p.role === 'abstract') || null, low.map(u => `${u.name}:${u.text}`).join(' | '), units.map(u => `${u.name} ${u.overlap}`).join(','));
  },
  titleClaim(c) {
    const t = c.doc.title; if (!t) return;
    if (t.split(/\s+/).length <= 4 && !/[:?]/.test(t) && !/\b(?:is|are|do|does|can|makes?|shows?|holds?|fails?|needs?|keeps?|beats?|matters?)\b/i.test(t)) emit(c, null, t, '', { section: '标题' });
  },
  abstractVerb(c) {
    const head = absSents(c.doc).slice(0, 4);
    if (head.length && !head.some(x => /\b(?:we|here we)\s+(?:show|find|introduce|present|prove|demonstrate|establish|identify|report)\b/i.test(x.s.plain))) emit(c, head[0].p, head.map(x => x.s.latex).join(' '));
  },
  abstractNumbers(c) {
    const all = absSents(c.doc); if (!all.length) return;
    const n = all.reduce((k, x) => k + numberTokens(x.s.latex, c.doc).length, 0);
    if (n > 3) emit(c, all[0].p, all.filter(x => numberTokens(x.s.latex, c.doc).length).map(x => x.s.latex).join(' '), `共 ${n} 个数字,超过 3 个`);
    for (const x of all) if (/\d\s*%/.test(x.s.plain) && !/\b(?:than|from|to|vs\.?|against|of the|compared)\b/i.test(x.s.plain)) emit(c, x.p, x.s.latex, '这个百分比没有参照');
  },
  abstractClose(c) {
    const all = absSents(c.doc); if (!all.length) return;
    const { p, s } = all[all.length - 1];
    const bare = numberTokens(s.latex, c.doc).length > 0 && !/\b(?:show|suggest|indicate|mean|so|therefore|can|allow|enable)\b/i.test(s.plain);
    if (bare || anyDeai(c, CLOSERS, s.plain) || /\b(?:we\s+(?:release|open-source|publish)|code\s+(?:is|will\s+be)\s+available)\b/i.test(s.plain)) emit(c, p, s.latex);
  },
  scopeTravels(c) {
    const lim = c.doc.paras.filter(p => p.role === 'limitations');
    const claims = (c.doc.paras.filter(p => p.role === 'abstract' || p.role === 'conclusion').map(p => p.plain).join(' ')).toLowerCase();
    let n = 0;
    for (const p of lim) for (const s of p.sentences) {
      const m = /\b(?:limited\s+to|covers?\s+only|only\s+(?:on|in|for)|(?:have|has)\s+not\s+(?:yet\s+)?(?:been\s+)?(?:applied|tested|evaluated|run)\s+(?:it\s+|them\s+|the\s+\w+\s+)?(?:on|to|in|beyond)|untested\s+(?:on|in|for))\s+((?:[\w-]+\s+){0,3}[\w-]+)/i.exec(s.plain);
      if (!m || n >= 5) continue;
      const words = [...content(m[1])].filter(w => w.length > 3);
      if (words.length && !words.some(w => claims.includes(w))) { emit(c, p, s.latex, m[1]); n++; }
    }
  },
  claimTrace(c) {
    const results = c.doc.paras.filter(p => p.role === 'results');
    if (!results.length) return;
    const resLatex = results.map(p => p.body).join('\n'), resSets = results.map(p => content(p.plain));
    const cands = c.doc.paras.filter(p => p.role === 'abstract' || p.role === 'conclusion').flatMap(p => p.sentences.map(s => ({ p, s })))
      .filter(x => /\b(?:show|shows|find|finds|lower|raise|stay|stays|keep|keeps|agree|cost|costs|drop|drops|fall|falls|outperform\w*)\b/i.test(x.s.plain) || numberTokens(x.s.latex, c.doc).some(t => t.startsWith('\\')));
    for (const { p, s } of cands) {
      const macros = numberTokens(s.latex, c.doc).filter(t => t.startsWith('\\'));
      if (macros.some(m => resLatex.includes(m))) continue;
      const set = content(s.plain);
      if (resSets.some(r => jaccard(set, r) >= 0.25 || shared(set, r) >= Math.max(4, set.size * 0.6))) continue;
      emit(c, p, s.latex, '', { severity: 'low' });
    }
  },
  spine(c) {
    const abs = absSents(c.doc).map(x => content(x.s.plain));
    for (const p of c.doc.paras.filter(q => q.role === 'intro' || q.role === 'conclusion')) for (const s of p.sentences)
      if (/\bwe\s+(?:also|further|additionally)\s+(?:show|find|demonstrate)|\bwe\s+(?:also\s+)?urge\b/i.test(s.plain) && !abs.some(a => shared(a, content(s.plain)) >= 3)) emit(c, p, s.latex);
  },
  contributionVerbs(c) {
    for (const p of intro(c.doc).filter(q => q.list)) for (const it of items(p)) {
      const plain = toPlain(it, c.doc.macros);
      if (/^\s*we\s+(?:propose|build|release|present|introduce|develop|design|conduct|provide|construct|curate|open-source)\b/i.test(plain) && !/\b(?:show|find|demonstrate|reveal|establish)\b/i.test(plain)) emit(c, p, it);
    }
  },
  abstractShape(c) {
    const all = absSents(c.doc); if (all.length < 3) return;
    const gap = all.findIndex(x => /\b(?:however|but|yet|still|remain|lack|cannot|fail|do\s+not|does\s+not|unknown|unclear|saturate)/i.test(x.s.plain));
    const res = all.findIndex(x => numberTokens(x.s.latex, c.doc).length > 0 || /\bwe\s+(?:show|find)\b/i.test(x.s.plain));
    if (gap < 0) emit(c, all[0].p, all.slice(0, 3).map(x => x.s.latex).join(' '), '找不到缺口句(现有方法做不到什么)');
    else if (res >= 0 && res < gap) emit(c, all[res].p, all[res].s.latex, '结果出现在缺口之前');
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
    const ps = c.doc.paras.filter(p => p.role === 'limitations' || /limitation/i.test(p.subsection));
    if (!ps.length) { emit(c, null, '(没有 Limitations 节)', '缺失,没有单独写局限', { section: '全文' }); return; }
    const sents = ps.flatMap(p => p.sentences.map(s => s.plain));
    const gap = sents.filter(s => /\b(?:only|not|untested|cannot|does\s+not|rests\s+on|assumes?)\b/i.test(s)).length;
    const future = sents.filter(s => /\bfuture\s+work|could\s+(?:extend|explore)|we\s+plan\b/i.test(s)).length;
    if (gap < 2 || future > gap) emit(c, ps[0], ps[0].sentences[0]?.latex || '', `只有 ${gap} 句写出具体缺口,${future} 句在谈未来工作`);
  },
  promisesTested(c) {
    const promises = intro(c.doc).filter(p => p.list).flatMap(p => items(p).map(t => ({ p, t, set: content(toPlain(t, c.doc.macros)), refs: [...t.matchAll(/\\[cC]ref\{([^}]+)\}/g)].map(m => m[1]) })));
    const resSecs = c.doc.sections.filter(s => s.role === 'results');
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
    const intros = intro(c.doc).flatMap(p => p.sentences.map(s => ({ p, set: content(s.plain) })));
    for (const x of absSents(c.doc)) { const a = content(x.s.plain); if (intros.some(i => jaccard(a, i.set) >= 0.7 && shared(a, i.set) >= 6)) emit(c, x.p, x.s.latex); }
  },

  // framework
  methodSettings(c) {
    const cats: [string, string][] = [['模型或框架名', MODEL + '|' + HARNESS], ['运行次数', RUNS], ['预算', BUDGET], ['阈值', THRESHOLD], ['日期', DATE]];
    for (const sec of c.doc.sections.filter(s => s.role === 'method')) {
      const ps = c.doc.paras.filter(p => p.sec === sec.index && p.role === 'method');
      const flagged: { p: Para; s: Sent; tags: string[]; hard: boolean }[] = [];
      for (const p of ps) for (const s of p.sentences) {
        const t = noArgs(s.latex).replace(/\$[^$\d]*\$/g, 'VAR').replace(new RegExp(EXEMPT, 'gi'), ' ');
        const tags = cats.filter(([, r]) => new RegExp(r, r === MODEL + '|' + HARNESS ? '' : 'i').test(t)).map(([n]) => n);
        const macro = [...t.matchAll(/\\([A-Za-z]+)(?![A-Za-z])/g)].some(m => c.doc.numberMacros.has(m[1]));
        if (macro && !tags.includes('数字宏')) tags.push('数字宏');
        if (tags.length) flagged.push({ p, s, tags, hard: tags.includes('模型或框架名') || tags.includes('预算') });
      }
      const density = 1000 * flagged.length / Math.max(1, sec.chars);
      for (const f of flagged) if (f.hard || density > 0.5) emit(c, f.p, f.s.latex, f.tags.join('、'), { severity: f.hard ? 'high' : 'medium' });
    }
  },
  settingsOutsideSetup(c) {
    const roles: Role[] = ['results', 'discussion', 'limitations', 'other'];
    let n = 0;
    for (const p of c.doc.paras.filter(q => roles.includes(q.role))) p.sentences.forEach((s, i) => {
      const t = noArgs(s.latex);
      const model = new RegExp(`(?:${MODEL}|${HARNESS})`).exec(t);
      const role = model && new RegExp(ROLE_VERB, 'i').test(t.slice(Math.max(0, model.index - 80), model.index + model[0].length + 80));
      const setting = new RegExp(`${RUNS}|${LIMIT}`, 'i').test(t);
      if (!role && !setting) return;
      const isLead = c.doc.paras.filter(q => q.group === p.group)[0] === p && i < 2;
      if (isLead && /^(?:This analysis|Here we)|instead of|unlike the default/i.test(s.plain)) return;
      if (n++ < 25) emit(c, p, s.latex, role ? '模型分工' : '运行次数或预算');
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
    for (const s of shares) {
      if (!s.range) continue;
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
    if (firstRes >= 0 && at('setup') > firstRes) problems.push('实验设置在第一个结果之后');
    if (firstRes >= 0 && at('method') > firstRes) problems.push('方法在第一个结果之后');
    if (c.profile === 'benchmark-report') {
      const rel = c.doc.sections.find(s => s.role === 'related'), total = c.doc.sections.reduce((n, s) => n + s.chars, 0) || 1;
      if (rel && firstRes >= 0 && at('related') < firstRes && 100 * rel.chars / total > 8) problems.push('相关工作放在结果之前且篇幅超过 8%');
      if (at('limitations') < 0) problems.push('没有单独的局限节');
    }
    const last = [...roles].reverse().find(r => r !== 'other');
    if (at('conclusion') >= 0 && last !== 'conclusion') problems.push('结论不是最后一节');
    for (const pr of problems) emit(c, null, c.doc.sections.map(s => s.title).join(' → '), `节序问题:${pr}。`, { section: '全文' });
    for (const p of intro(c.doc)) { const keys = new Set([...p.body.matchAll(/\\cite[a-z]*\*?(?:\[[^\]]*\])*\{([^}]+)\}/g)].flatMap(m => m[1].split(',').map(k => k.trim()))); const cites = (p.body.match(/\\cite/g) || []).length;
      if (cites >= 3 && keys.size >= 3) emit(c, p, p.sentences[0]?.latex || '', `引言这一段引用了 ${keys.size} 篇工作,像一段文献综述;详细比较应放到相关工作节。`, { severity: 'low' }); }
  },
  headingGrammar(c) {
    const cls = (t: string) => /\?\s*$/.test(t) ? '问句' : /^(?:Use|Keep|Avoid|Run|Treat|Make|Add|Check|Build|Train|Measure|Read|Reduce|Scale|Fix|Stop|Learn)\b/.test(t) ? '祈使句'
      : /\b(?:is|are|was|were|does|do|has|have|needs?|keeps?|makes?|catches|shows?|holds?|leads?|improves?|harms?|disappears?|matters?|fails?|can|cannot|should|will)\b/i.test(t) ? '陈述句' : '名词短语';
    const groups = new Map<string, { title: string; k: string }[]>();
    for (const h of c.doc.headings.filter(x => x.level <= 3)) { const key = `${h.level}|${h.level === 1 ? '' : h.section}`; groups.set(key, [...(groups.get(key) || []), { title: h.title, k: cls(h.title) }]); }
    for (const list of groups.values()) {
      const kinds = new Set(list.map(x => x.k));
      for (const x of list) {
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
      if (jaccard(ps[i].g, ps[j].g) >= 0.15 || shared(ps[i].g, ps[j].g) >= 6) { emit(c, ps[j].p, ps[j].p.sentences[0]?.latex || '', `${sectionTitle(c.doc, ps[i].p)}:${short(ps[i].p.sentences[0]?.plain || '', 80)}`); n++; }
    }
  },
  numberHomes(c) {
    const setupTokens = new Set(c.doc.paras.filter(p => p.role === 'setup').flatMap(p => p.sentences.flatMap(s => numberTokens(s.latex, c.doc))));
    const where = new Map<string, { p: Para; s: Sent }[]>();
    for (const p of c.doc.paras.filter(q => BODY.includes(q.role))) for (const s of p.sentences) for (const t of new Set(numberTokens(s.latex, c.doc, true))) where.set(t, [...(where.get(t) || []), { p, s }]);
    for (const [t, list] of where) {
      const secs = [...new Set(list.map(x => x.p.sec))];
      if (secs.length < 2) continue;
      if (t.startsWith('\\') && /^\d+$/.test((c.doc.macros[t.slice(1)] || '').trim()) && setupTokens.has(t)) continue;
      const second = list.find(x => x.p.sec === secs[1])!;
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
    if (main.length > 12) emit(c, null, `${main.length} 个图表`, `正文有 ${main.length} 个图表,同类论文是 ${range[0]}–${range[1]} 个。`, { section: '全文' });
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
      else if (chars > 800) emit(c, c.doc.paras.find(p => p.sec === s.index) || null, s.title, `「${s.title}」的开场白有 ${chars} 个字符,太长。`, { section: s.title });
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
    if (c.profile !== 'benchmark-report') return;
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
      const cap = toPlain(f.caption, c.doc.macros), head = cap.split(/(?<=[.!?])\s+/)[0] || '';
      if (!head || /\b(?:roster|configuration|prompt|hyperparameter|settings|list of|overview|example|composition)\b/i.test(head)) continue;
      if (!/\b(?:is|are|was|were|has|have|falls?|rises?|drops?|grows?|shows?|stays?|holds?|outperforms?|exceeds?|matches?|agrees?|differs?|increases?|decreases?|improves?|beats?|leads?|trails?|costs?|takes?|keeps?|needs?|fails?|passes?|lowers?|raises?)\b/i.test(head))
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
      if (why) emit(c, p, s.latex, why);
    }
  },
  multiFinding(c) {
    for (const p of c.doc.paras.filter(q => q.role === 'results')) {
      const finding = p.sentences.filter(s => new RegExp(FINDING, 'i').test(s.plain) && (numberTokens(s.latex, c.doc).length > 0 || /\\[cC]ref/.test(s.latex))).length;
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
      const heads = ps.map(p => ({ p, toks: new Set(p.sentences.slice(0, 2).flatMap(s => numberTokens(s.latex, c.doc, true))) }));
      for (let j = 1; j < heads.length; j++) for (let i = 0; i < j; i++) {
        const both = [...heads[j].toks].filter(t => heads[i].toks.has(t));
        if (both.length) { emit(c, heads[j].p, heads[j].p.sentences[0]?.latex || '', both.join('、')); break; }
      }
      for (const p of ps) for (const s of p.sentences) if (/\b(?:given|stated|reported|mentioned)\s+(?:above|earlier|before)\b/i.test(s.plain)) emit(c, p, s.latex, '「如上所述」');
    }
  },
  exampleParagraph(c) {
    for (const p of c.doc.paras.filter(q => q.role !== 'abstract')) {
      if (!/\b(?:running\s+example|for\s+illustration|follows\s+one)\b|^\s*example\b/i.test(p.plain + ' ' + p.runin)) continue;
      if (!p.sentences.slice(0, 2).some(s => /\b(?:chose|chosen|picked|selected|sampled|at\s+random|randomly|typical|representative|worst|because\s+it|for\s+illustration)\b/i.test(s.plain))) emit(c, p, p.sentences[0]?.latex || '');
    }
  },
  inventory(c) {
    for (const p of c.doc.paras.filter(q => q.role !== 'abstract')) {
      const models = (noArgs(p.body).match(/\b[A-Za-z][\w.]*-\d[\w.-]*\b/g) || []).length;
      const nums = p.sentences.reduce((n, s) => n + numberTokens(s.latex, c.doc).length, 0);
      const paren = /\(([^()]*,){5,}[^()]*\)/.exec(p.plain);
      if (models + nums >= 10 || paren) emit(c, p, paren ? paren[0] : p.sentences[0]?.latex || '', paren ? '括号里列了六项以上' : `${models} 个模型名、${nums} 个数字`);
    }
  },
  paraLength(c) {
    for (const p of c.doc.paras.filter(q => q.role !== 'abstract' && !q.list)) {
      const n = p.sentences.length;
      if (p.words > 200) emit(c, p, p.sentences[0]?.latex || '', `${p.words} 词,超过 200`);
      else if (n > 9) emit(c, p, p.sentences[0]?.latex || '', `${n} 句,超过 9 句`);
      else if (p.words < 40 && n >= 2 && !p.runin) emit(c, p, p.sentences[0]?.latex || '', `只有 ${p.words} 词`, { severity: 'low' });
    }
  },
  orphan(c) {
    for (const p of c.doc.paras.filter(q => q.role !== 'abstract' && !q.list && !q.runin && q.sentences.length === 1 && !/:\s*$/.test(q.body.trim()))) emit(c, p, p.sentences[0].latex);
  },
  listArgument(c) {
    for (const p of c.doc.paras.filter(q => q.list)) for (const it of items(p)) {
      const n = it.split(/(?<=[.!?])\s+(?=[A-Z\\])/).length;
      if (n >= 3 || (n >= 2 && /\b(?:because|since|so\s+that|therefore|which\s+means)\b/i.test(it))) emit(c, p, it, `列表项里写了 ${n} 句推理,应写成段落。`);
    }
    let run: Para[] = [];
    const flush = () => { if (run.length >= 3) emit(c, run[0], run.map(p => p.runin).join(' / '), `连续 ${run.length} 个很短的段首标题段落,像一张写成段落的列表。`, { severity: 'low' }); run = []; };
    for (const p of c.doc.paras) { if (p.runin && p.words < 45 && (!run.length || run[run.length - 1].group === p.group)) run.push(p); else flush(); }
    flush();
  },
  runin(c) {
    for (const p of c.doc.paras.filter(q => q.runin)) {
      const h = content(p.runin), s = content(p.sentences[0]?.plain || '');
      if (h.size >= 2 && shared(h, s) >= 0.7 * h.size) emit(c, p, `\\paragraph{${p.runin}} ${p.sentences[0]?.latex || ''}`, `段首标题「${p.runin}」和首句几乎重复。`);
      else if ((p.role === 'results' || p.role === 'discussion') && !/:/.test(p.runin) && !/\b(?:is|are|need|needs|catch|catches|match|matches|drop|drops|rise|rises|fall|falls|keep|keeps|differ|differs|disappear|disappears|stay|stays|lower|lowers|cost|costs|hold|holds|beat|beats|fail|fails|track|tracks|agree|agrees|show|shows)\b/i.test(p.runin))
        emit(c, p, `\\paragraph{${p.runin}}`, `结果或讨论里的段首标题「${p.runin}」只是名词,没有写出发现。`, { severity: 'low' });
    }
  },
  bridgeGap(c) {
    for (let i = 1; i < c.doc.paras.length; i++) {
      const a = c.doc.paras[i - 1], b = c.doc.paras[i];
      if (a.group !== b.group || b.role === 'abstract' || a.list || b.list || b.runin || a.runin) continue;
      const last = content(a.sentences[a.sentences.length - 1]?.plain || ''), head = b.sentences[0]?.plain || '';
      if (shared(last, content(head)) === 0 && !/^\s*(?:this|these|that|those|such|the\s+same)\s+\w+|\b(?:a\s+related|this\s+(?:effect|drop|result|gap|concern))\b|^\s*(?:However|Yet|But|Because|Since|So|Thus|Therefore|In contrast|Unlike)\b/i.test(head))
        emit(c, b, b.sentences[0]?.latex || '', '', { severity: 'low' });
    }
  },
  relatedContrast(c) {
    for (const p of c.doc.paras.filter(q => q.role === 'related' && q.sentences.length >= 2)) {
      const tail = p.sentences.slice(-2).map(s => s.latex).join(' ');
      if (!/\b(?:differs?|unlike|in\s+contrast|by\s+contrast|in\s+comparison|whereas|instead|we\s+(?:extend|differ|complement|reuse|keep|adopt|follow)|our\s+(?:work|approach|method|benchmark|results)|this\s+(?:work|report|paper))\b|\\(?:method|name|ours)\b/i.test(tail)) emit(c, p, p.sentences[p.sentences.length - 1].latex);
    }
  },

  // narration
  methodInstances(c) {
    for (const p of c.doc.paras.filter(q => q.role === 'method')) for (const s of p.sentences) {
      const t = noArgs(s.latex), inst = new RegExp(`${MODEL}|${HARNESS}`).exec(t), set = new RegExp(`${BUDGET}|${RUNS}`, 'i').exec(t);
      if (inst && set) emit(c, p, s.latex, `${inst[0]} + ${set[0]}`);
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
      if (inst >= 4 && share > limit && !(p.role !== 'method' && /model|agent|ranking|leaderboard|harness/i.test(p.subsection))) emit(c, p, p.sentences[0]?.latex || '', `「${sectionTitle(c.doc, p)}」里具体模型名占 ${Math.round(share * 100)}%(${inst} 次),角色名只有 ${roles} 次。`);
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
    for (const p of c.doc.paras.filter(q => q.role === 'results' || q.role === 'discussion')) {
      const hits = p.sentences.map((s, i) => ({ s, i })).filter(x => R.test(x.s.plain));
      if (hits.length > 1 || hits.some(x => x.i === 0)) for (const x of hits) emit(c, p, x.s.latex);
    }
  },
  exampleFirst(c) {
    for (const p of c.doc.paras.filter(q => q.sentences.length >= 2 && q.role !== 'abstract' && !/example/i.test(q.runin)))
      if (/\b(?:for example|for instance|e\.g\.|in one (?:task|case|run)|consider)\b/i.test(p.sentences[0].plain)) emit(c, p, p.sentences[0].latex);
  },
  altitudeMix(c) {
    for (const p of c.doc.paras.filter(q => q.role === 'method' || q.role === 'results' || q.role === 'discussion')) {
      let impl = 0, mech = 0;
      for (const s of p.sentences) {
        const t = noArgs(s.latex);
        if (new RegExp(`${MODEL}|${HARNESS}|${BUDGET}|\\b\\w+\\.(?:py|json|sh|yaml|md)\\b`).test(t)) impl++;
        else if (/\b(?:judge|annotator|rater|reviewer|baseline|role|criterion|rule|step|mechanism)\w*\b|\\emph\{/i.test(t)) mech++;
      }
      if (impl >= 2 && mech >= 2) emit(c, p, p.sentences[0].latex, `${mech} 句机制、${impl} 句实现`);
    }
  },
  topicLink(c) {
    for (const p of c.doc.paras.filter(q => q.sentences.length >= 4)) {
      let linked = 0;
      for (let i = 1; i < p.sentences.length; i++) {
        const head = p.sentences[i].plain.split(/\s+/).slice(0, 6).join(' ');
        if (/^(?:this|these|that|those|it|its|they|their|such|the same)\b/i.test(head) || shared(content(head), content(p.sentences[i - 1].plain)) > 0) linked++;
      }
      const rate = linked / (p.sentences.length - 1);
      if (rate < 0.3) emit(c, p, p.sentences[0].latex, `承接率 ${Math.round(rate * 100)}%`, { severity: 'low' });
    }
  },
  sentenceJoins(c) {
    for (const p of c.doc.paras.filter(q => q.role !== 'setup')) for (const s of p.sentences) {
      const w = (s.plain.match(/[A-Za-z][A-Za-z'’-]*|\d+(?:\.\d+)?/g) || []).length;
      const joins = (s.plain.match(/;|,\s+(?:which|while|whereas|so)\b|,\s+and\s+(?=(?:we|it|the|this|they|its|their|each|a|an)\b)/g) || []).length;
      if (w > 40 || joins > 2) emit(c, p, s.latex, w > 40 ? `${w} 词` : `${joins} 处从句连接`);
    }
  },
  restate(c) {
    for (const p of c.doc.paras) for (let i = 1; i < p.sentences.length; i++) {
      const a = content(p.sentences[i - 1].plain.replace(/\d+(?:\.\d+)?/g, '')), b = content(p.sentences[i].plain.replace(/\d+(?:\.\d+)?/g, ''));
      if (jaccard(a, b) >= 0.6 && shared(a, b) >= 5) emit(c, p, p.sentences[i].latex, `${Math.round(jaccard(a, b) * 100)}%`);
    }
  },
  sameOpeners(c) {
    for (const p of c.doc.paras.filter(q => !q.list)) {
      const heads = p.sentences.map(s => (s.plain.match(/[A-Za-z]+/) || [''])[0].toLowerCase());
      for (let i = 2; i < heads.length; i++) if (heads[i] && heads[i] === heads[i - 1] && heads[i] === heads[i - 2]) { emit(c, p, p.sentences[i].latex, heads[i]); break; }
    }
  },
  numberDensity(c) {
    for (const p of c.doc.paras.filter(q => q.role !== 'setup')) {
      const per = p.sentences.map(s => numberTokens(s.latex, c.doc).length), total = per.reduce((a, b) => a + b, 0);
      const worst = per.indexOf(Math.max(...per));
      if (total > 6) emit(c, p, p.sentences[worst]?.latex || '', `本段 ${total} 个数字`);
      else if (per[worst] > 2) emit(c, p, p.sentences[worst].latex, `一句 ${per[worst]} 个数字`);
    }
  },
  numberRepeatSection(c) {
    const setupTokens = new Set(c.doc.paras.filter(p => p.role === 'setup').flatMap(p => p.sentences.flatMap(s => numberTokens(s.latex, c.doc))));
    const bySec = new Map<number, Para[]>();
    for (const p of c.doc.paras.filter(q => BODY.includes(q.role))) bySec.set(p.sec, [...(bySec.get(p.sec) || []), p]);
    for (const ps of bySec.values()) {
      const seen = new Map<string, string>();
      for (const p of ps) for (const s of p.sentences) for (const t of new Set(numberTokens(s.latex, c.doc, true))) {
        if (t.startsWith('\\') && /^\d+$/.test((c.doc.macros[t.slice(1)] || '').trim()) && setupTokens.has(t)) continue;
        const was = seen.get(t);
        if (was === undefined) seen.set(t, p.key); else if (was !== p.key) emit(c, p, s.latex, t, { match: t });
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
      const ps = c.doc.paras.filter(p => p.sec === s.index && p.role === 'method'), text = ps.map(p => p.plain).join(' ');
      const past = (text.match(PAST) || []).length, pres = (text.match(PRES) || []).length;
      if (past + pres >= 5 && past / (past + pres) > 0.3) emit(c, ps[0], ps[0].sentences[0]?.latex || '', `方法节「${s.title}」用了 ${past} 个过去时的过程动词(现在时 ${pres} 个)。`);
    }
    for (const p of c.doc.paras.filter(q => q.role === 'setup' || q.role === 'results')) {
      const past = (p.plain.match(PAST) || []).length, pres = (p.plain.match(PRES) || []).length;
      if (past >= 2 && pres >= 2) emit(c, p, p.sentences[0]?.latex || '', '同一段里描述做过的事,时态在过去时和现在时之间来回切换。', { severity: 'low' });
    }
  },
  pointerMissing(c) {
    for (const p of c.doc.paras.filter(q => q.role === 'results')) p.sentences.forEach((s, i) => {
      if (!numberTokens(s.latex, c.doc).length || !new RegExp(FINDING, 'i').test(s.plain)) return;
      const before = p.sentences.slice(0, i + 1).map(x => x.latex).join(' ');
      if (!/\\(?:[cC]ref|ref|autoref)\{|\b(?:Table|Figure|Fig\.)\s/.test(before)) emit(c, p, s.latex);
    });
  },

  // wording
  synonyms(c) {
    const CLASSES = [['no-op', 'null patch', 'empty patch', 'unmodified repository', 'unchanged repository', 'untouched repository'], ['run', 'trial', 'episode', 'rollout'],
      ['annotator', 'rater', 'labeler'], ['judge', 'grader'], ['signal', 'indicator'], ['frozen encoder', 'baseline encoder']];
    const all = c.doc.paras.map(p => p.plain.toLowerCase()).join('\n');
    for (const cls of CLASSES) {
      const used = cls.map(t => ({ t, n: (all.match(new RegExp(`\\b${t.replace(/[-]/g, '[- ]?')}s?\\b`, 'g')) || []).length })).filter(x => x.n >= 2);
      if (used.length < 2) continue;
      const declared = c.doc.paras.some(p => p.sentences.some(s => used.filter(u => s.plain.toLowerCase().includes(u.t)).length >= 2 && /\(|i\.e\.|also called|we call|refer to|short for/i.test(s.plain)));
      if (declared) continue;
      const p = c.doc.paras.find(q => q.plain.toLowerCase().includes(used[1].t)) || null;
      emit(c, p, p?.sentences.find(s => s.plain.toLowerCase().includes(used[1].t))?.latex || used.map(u => u.t).join(' / '), used.map(u => `「${u.t}」${u.n} 次`).join('、'));
    }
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
      // Case alone, against an all-lowercase form, is Title Case in a heading or caption title.
      if (new Set(list.map(([f]) => f.toLowerCase())).size === 1 && list.some(([f]) => f === f.toLowerCase())) continue;
      // Report at the rarer form, which is usually the slip.
      const [f, x] = [...list].sort((a, b) => a[1].n - b[1].n)[0];
      emit(c, x.p, x.p?.sentences.find(s => s.plain.includes(f))?.latex || short(x.t, 200), list.map(([g, y]) => `「${g}」${y.n} 次`).join('、'), { match: f, section: x.p ? undefined : '图表标题' });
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
    const seen = new Map<string, number>();
    for (const p of c.doc.paras.filter(q => q.role !== 'abstract')) for (const s of p.sentences) {
      if (!/\b(?:we\s+(?:call|define|refer\s+to|denote|term)|is\s+called|known\s+as)\b/i.test(s.plain)) continue;
      for (const m of s.latex.matchAll(/\\(?:emph|textit)\{([^}]+)\}/g)) { const t = m[1].toLowerCase(); const n = (seen.get(t) || 0) + 1; seen.set(t, n); if (n === 2) emit(c, p, s.latex, m[1]); }
    }
  },
  acronyms(c) {
    const WL = new Set('AI ML NLP LLM LLMs GPU GPUs CPU TPU API APIs URL HTTP JSON PDF CLI OS US UK EU ID IO SQL RAM CUDA FLOPs PR PRs TBD CI CIs GPT BERT PaLM GLM'.split(' '));
    // A label in capitals that is also an ordinary word of the paper (VALID, FAIR) is not an acronym.
    const plainWords = new Set(c.doc.paras.map(p => p.plain).join(' ').match(/\b[a-z]{3,}\b/g) || []);
    const units = [c.doc.paras.filter(p => p.role === 'abstract'), c.doc.paras.filter(p => p.role !== 'abstract')];
    const reported = new Set<string>();
    const report = (p: Para, quote: string, msg: string, sev?: Severity) => { if (!reported.has(msg)) { reported.add(msg); emit(c, p, quote, msg, { severity: sev }); } };
    const title = c.doc.title;
    units.forEach((ps, u) => {
      const defs = new Map<string, number>(); let at = 0;
      const order: { p: Para; s: Sent; i: number }[] = ps.flatMap(p => p.sentences.map(s => ({ p, s, i: at++ })));
      for (const x of order) for (const m of x.s.plain.matchAll(/([A-Z][A-Za-z-]+(?:\s+(?:of|for|and|the|in|on|to|[A-Z][A-Za-z-]+)){0,6})\s+\(([A-Z][A-Za-z0-9]*[A-Z][A-Za-z0-9]*)s?\)/g)) {
        if (defs.has(m[2])) { if (u === 1) report(x.p, x.s.latex, `缩写 ${m[2]} 在正文里定义了两次。`); } else defs.set(m[2], x.i);
      }
      if (u === 0) return;
      for (const x of order) for (const m of x.s.plain.matchAll(/(?<![\w-])([A-Z][A-Z0-9]{1,}[a-z]?)s?(?![\w-])/g)) {
        const a = m[1];
        if (WL.has(a) || /^[A-Z]\d+$/.test(a) || /^[IVX]+$/.test(a) || title.includes(a) || plainWords.has(a.toLowerCase())) continue;
        const d = defs.get(a);
        if (d === undefined) report(x.p, x.s.latex, `缩写 ${a} 在正文里没有展开过。`, 'low');
        else if (x.i < d) report(x.p, x.s.latex, `缩写 ${a} 在定义之前就用了。`);
      }
    });
  },
  acronymBudget(c) {
    const defs = new Map<string, Para>();
    for (const p of c.doc.paras.filter(q => q.role !== 'abstract')) for (const m of p.plain.matchAll(/[A-Z][A-Za-z-]+(?:\s+(?:of|for|and|the|in|on|to|[A-Z][A-Za-z-]+)){0,6}\s+\(([A-Z][A-Za-z0-9]*[A-Z][A-Za-z0-9]*)s?\)/g)) if (!defs.has(m[1])) defs.set(m[1], p);
    const all = c.doc.paras.filter(p => p.role !== 'abstract').map(p => p.plain).join(' ');
    if (defs.size > 3) emit(c, [...defs.values()][0], [...defs.keys()].join('、'), `正文新造了 ${defs.size} 个缩写(${[...defs.keys()].join('、')}),多于 3 个。`);
    for (const [a, p] of defs) { const n = (all.match(new RegExp(`(?<![\\w-])${a}s?(?![\\w-])`, 'g')) || []).length - 1; if (n < 3) emit(c, p, a, `缩写 ${a} 定义后只用了 ${n} 次。`, { severity: 'low' }); }
  },
  wordLength(c) {
    for (const p of c.doc.paras.filter(q => q.words >= 60)) {
      const w = (p.plain.match(/[A-Za-z]+/g) || []).filter(x => !(x.length <= 6 && x === x.toUpperCase()));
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
    const V = /\b(?:a few|few|several|many|numerous|a (?:handful|majority|minority) of|slightly|marginally|modestly|substantially|considerably|markedly|dramatically|barely|far (?:more|less|smaller|larger|fewer)|much (?:more|less|smaller|larger)|(?<!the )most)\b/i;
    for (const p of c.doc.paras.filter(q => ['abstract', 'intro', 'results', 'discussion', 'conclusion'].includes(q.role))) {
      const hasNum = p.sentences.some(s => numberTokens(s.latex, c.doc).length > 0);
      const hits = p.sentences.filter(s => V.test(s.plain) && !numberTokens(s.latex, c.doc).length && (hasNum || /\\[cC]ref\{(?:tab|fig)/.test(s.latex)));
      if (hits.length && (p.role === 'abstract' || hits.length > 1)) for (const s of hits) emit(c, p, s.latex, (V.exec(s.plain) || [''])[0]);
    }
  },
  spelling(c) {
    const PAIRS: [RegExp, RegExp][] = [[/\bbehaviours?\b/i, /\bbehaviors?\b/i], [/\bfavou?r/i, /\bfavor/i], [/\bcolours?\b/i, /\bcolors?\b/i], [/\bmodelling\b/i, /\bmodeling\b/i], [/\blabelled\b/i, /\blabeled\b/i],
      [/\bcancelled\b/i, /\bcanceled\b/i], [/\banalys(?:e|ed|es|ing)\b/i, /\banalyz(?:e|ed|es|ing)\b/i], [/\bcentre\b/i, /\bcenter\b/i], [/\bgrey\b/i, /\bgray\b/i], [/\blicence\b/i, /\blicense\b/i], [/\bdefence\b/i, /\bdefense\b/i],
      [/\b(?:organ|general|normal|standard|summar|optim|minim|maxim|character|recogn|real|util|priorit|categor)is(?:e|ed|es|ing|ation)\b/i, /\b(?:organ|general|normal|standard|summar|optim|minim|maxim|character|recogn|real|util|priorit|categor)iz(?:e|ed|es|ing|ation)\b/i]];
    const all = c.doc.paras.map(p => p.plain).join('\n');
    const br: string[] = [], us: string[] = [];
    for (const [b, a] of PAIRS) { const x = b.exec(all), y = a.exec(all); if (x && !(b.source.includes('favou') && !/favour/i.test(x[0]))) br.push(x[0]); if (y) us.push(y[0]); }
    if (br.length && us.length) { const p = c.doc.paras.find(q => q.plain.includes(us[0])) || null; emit(c, p, p?.sentences.find(s => s.plain.includes(us[0]))?.latex || us[0], `英式 ${br.slice(0, 4).join('、')};美式 ${us.slice(0, 4).join('、')}`); }
    for (const p of c.doc.paras) for (const s of p.sentences) if (/\b(?:whilst|amongst)\b/i.test(s.plain)) emit(c, p, s.latex, 'whilst / amongst');
  },
  identifiers(c) {
    for (const p of c.doc.paras.filter(q => ['abstract', 'intro', 'results', 'discussion', 'conclusion', 'method'].includes(q.role))) for (const s of p.sentences) {
      const t = noArgs(s.latex).replace(/\\texttt\{[^}]*\}|\\verb(.).*?\1|\$[^$]*\$|\\[A-Za-z]+/g, ' ');
      const m = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b|\b[a-z]+[A-Z][A-Za-z0-9]+\b|\b[\w.-]+\/[\w./-]+\.(?:py|json|ya?ml|sh|md|txt|toml)\b|(?<![\w-])--[a-z][\w-]+|\b[A-Z]{2,}_[A-Z_]+\b/.exec(t);
      if (m && !/^(?:iPhone|vLLM|macOS|iOS|arXiv|eBay|pH|xAI)$/.test(m[0])) emit(c, p, s.latex, m[0], { match: m[0] });
    }
    for (const p of c.doc.paras.filter(q => q.role === 'setup' || q.role === 'method')) { const n = (p.body.match(/\\texttt\{/g) || []).length; if (n > 2) emit(c, p, p.sentences[0]?.latex || '', `本段 ${n} 处 \\texttt`, { severity: 'low' }); }
  },
};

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
    if (doc.passage && (det.scope === 'document' || (det.run && [det.run].flat().some(r => r.unit === 'lead' || r.unit === 'heading' || r.group)))) continue;
    const rule = level.rules.find(r => r.id === det.rule_id);
    if (!rule) continue;
    const c: Ctx = { doc, level, det, rule, profile, deai, out, data };
    try {
      if (det.impl) IMPLS[det.impl]?.(c);
      else for (const spec of [det.run || []].flat()) runGeneric(c, spec);
    } catch (error) { console.warn(`detector ${det.id} failed`, error); }
  }
  // One finding per rule, paragraph and quote.
  const seen = new Set<string>();
  return out.filter(f => { const k = `${f.rule_id}|${f.paragraph}|${f.quote}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

/** 0-100: each rule costs its severity weight per finding, at most five
 *  findings per rule, against the paper's length. */
export function score(findings: Finding[], words: number) {
  const perRule = new Map<string, number[]>();
  for (const f of findings) perRule.set(f.rule_id, [...(perRule.get(f.rule_id) || []), WEIGHT[f.severity]]);
  let penalty = 0;
  for (const ws of perRule.values()) penalty += ws.sort((a, b) => b - a).slice(0, 5).reduce((a, b) => a + b, 0);
  return Math.round(100 * Math.exp(-penalty / (20 + 10 * Math.max(1, words / 1500))));
}

export function runLevels(data: LevelsData, rules: DeaiRules, doc: Doc, profile: ProfileId): Report {
  const deai = compileDeai(rules);
  const levels = data.levels.map(level => { const findings = runLevel(data, level, doc, profile, deai); return { id: level.id, name_zh: level.name_zh, score: score(findings, doc.words), findings }; });
  const framework = data.levels.find(l => l.id === 'framework');
  const { shares, total, totalRange, floatRange } = sectionShares(doc, framework, profile);
  return { levels, shares, total, totalRange, floatRange, floats: doc.floats.filter(f => f.env !== 'algorithm').length, story: storyUnits(doc) };
}

/** Code-detector findings for a passage, paragraph-scope detectors only. */
export function checkPassageWith(data: LevelsData, rules: DeaiRules, doc: Doc, profile: ProfileId = 'benchmark-report'): Finding[] {
  const deai = compileDeai(rules);
  return data.levels.flatMap(level => runLevel(data, level, doc, profile, deai));
}
