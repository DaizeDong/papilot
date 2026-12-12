/* The AI-trace check for one paragraph: lexicon hits, sentence-frame rules,
 * rare words and stylometric metrics, combined into a 0-100 score as metrics.json
 * "score" specifies. A revision aid, not an authorship verdict. */
import lexiconFile from './lexicon.json';
import rulesFile from './rules.json';
import metricsFile from './metrics.json';
import { sentences, words, toPlain, type Sentence } from './plain.ts';
import { rareWords, type Glossary } from './rare.ts';

export { toPlain };
export { properNames } from './rare.ts';

interface LexEntry { term: string; kind: string; weight: number; family: string; year: number; source: string; note?: string; excess?: number }
interface Rule { id: string; name_zh: string; pattern: string; scope: string; severity: number; family: string; year: number; why_zh: string; fix_zh: string; source: string; falsePositive?: string; maxPerParagraph?: number; maxPerSentence?: number }
interface MetricSpec { id: string; name_zh: string; human_range: [number, number]; llm_direction: string; weight: number; why_zh: string; source: string }

export interface Hit { ruleId?: string; term?: string; count?: number; kind: 'lexicon' | 'rule' | 'metric' | 'rare'; name_zh: string; start: number; end: number; snippet: string; severity: number; weight: number; why_zh: string; fix_zh: string; source: string; note?: string }
export interface MetricValue { id: string; name_zh: string; value: number | null; human_range: [number, number]; direction: string; deviates: boolean; why_zh: string }
/** `glossary` holds the paper's own names and code words, which the rare-word check leaves alone. */
export interface AnalyzeOptions { glossary?: Glossary }
export interface Analysis { score: number; confidence: number; words: number; sentences: number; hits: Hit[]; metrics: MetricValue[] }

const recency = (year: number) => year >= 2025 ? 1 : year === 2024 ? 0.6 : 0.3;
const FAMILY: Record<string, string> = { general: '各家模型通用', academic: '学术 AI 改写', gpt: 'GPT 系', claude: 'Claude 系', gemini: 'Gemini 系' };

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A word also matches its common inflections; "_" stands for a short gap.
const termPattern = (e: LexEntry) => {
  let body = esc(e.term).replace(/'/g, "['’]").replace(/ /g, '\\s+').replace(/_/g, '[^.!?]{1,40}?');
  if (e.kind === 'word' && /^[a-z-]+$/.test(e.term) && e.term.length > 3) body = /e$/.test(e.term) ? `${body.slice(0, -1)}(?:e|es|ed|ing)` : `${body}(?:s|es|ed|ing)?`;
  return new RegExp(`(?<![\\w-])${body}(?![\\w-])`, 'gi');
};
const LEXICON = (lexiconFile.entries as LexEntry[]).map(e => ({ e, re: termPattern(e) }));
const RULES = (rulesFile.entries as Rule[]).map(r => ({ r, re: new RegExp(r.pattern, 'gi') }));
const METRICS = metricsFile.metrics as unknown as MetricSpec[];

const list = (s: string) => new Set(s.split(' '));
const STOP = list('a about above after again against all also am an and any are as at be because been before being below between both but by can could did do does doing down during each few for from further had has have having he her here hers herself him himself his how i if in into is it its itself just me might more most must my myself no nor not now of off on once only or other our ours ourselves out over own same she should so some such than that the their theirs them themselves then there these they this those through to too under until up upon us very was we were what when where which while who whom why will with would you your yours yourself yourselves via per thus hence therefore however may shall within without across along among around toward towards onto whether either neither each every one two three another many much several since though although unless whereas yet x');
const MATH = 'x';

const NOMINAL_STOP = list('nation station motion notion portion question mention option section caption fraction function equation condition position region version dimension tension mission session comment element segment moment experiment document environment government argument instrument sentence science evidence audience instance distance variance covariance reference inference conference sequence difference entity city quantity identity community activity unity probability complexity capacity velocity density quality reality university priority attention');
const PARTICIPLE_STOP = list('including according during regarding concerning following notwithstanding excluding considering nothing something anything everything thing things string strings bring king ring spring setting settings embedding embeddings encoding encodings training learning');
const TRANSITIONS = /^(?:moreover|furthermore|additionally|in addition|notably|importantly|crucially|consequently|ultimately|overall|collectively|together|taken together|specifically|in particular|as a result|to this end|in summary|in conclusion|by contrast|conversely|finally|first(?:ly)?|second(?:ly)?|third(?:ly)?)(?:,|\s+(?:the|this|these|it|we)\b)/i;
const HEDGES = /\b(?:may|might|could|would(?! like)|possibly|perhaps|likely|unlikely|probably|potentially|suggest(?:s|ed|ing)?|appear(?:s|ed)? to|seem(?:s|ed)? to|indicat(?:e|es|ed)|tends? to|somewhat|relatively|approximately|roughly|in part|to some extent|it is possible that|we believe|we hypothesi[sz]e|presumably)\b/gi;
const BOOSTERS = /\b(?:clearly|obviously|undoubtedly|certainly|indeed|definitely|demonstrat(?:e|es|ed)|show(?:s|ed)? that|prov(?:e|es|ed)|confirm(?:s|ed)?|establish(?:es|ed)?|always|never|in fact|of course|it is clear that|highly|strongly|(?<!statistically )significantly(?!(?:\s+\S+){0,3}\s+\(?(?:p\b|p-value|level|test)))\b/gi;
const INTENSIFIERS = /\b(?:incredibly|remarkably|profoundly|fundamentally|dramatically|substantially|immensely|enormously|exceptionally|truly|genuinely|deeply|absolutely|critically|crucially|notably|single most|arguably the most|every single|far more|vastly|unprecedented|groundbreaking|transformative|pivotal|paramount)\b/gi;
const CORRECTIVE = [/\bnot (?:just|only|merely|simply)\b[^.;]{1,80}\bbut\b/i, /\brather than (?:merely|simply|relying|focusing|treating)\b/i,
  /\bless (?:like )?(?:a |an )?[\w-]+(?: [\w-]+){0,3},? (?:and )?more (?:like )?/i, /\bis not (?:just |simply |merely )?(?:a |an |the )?[\w-]+(?: [\w-]+){0,3}[;,—-]\s*(?:it is|it's|but)\b/i,
  /\b(?:instead|rather), it\b/i, /\bwithout (?:sacrificing|compromising|losing|requiring)\b/i];
const TRIAD = /\b[\w-]+(?:\s+[\w-]+){0,3},\s+[\w-]+(?:\s+[\w-]+){0,3},?\s+(?:and|or)\s+[\w-]+/i;
const THIS_OPENER = /^(?:This|These|Such|That)\s+[a-z]+(?:\s+[a-z]+)?\s+(?:is|are|was|were|has|have|can|could|may|will|enables?|allows?|ensures?|provides?|highlights?|underscores?|demonstrates?|suggests?|reveals?)\b/;

const METRIC_FIX: Record<string, string> = {
  sent_len_mean: '句子普遍过长或过短时,拆开长句或合并碎句。',
  sent_len_sd: '长短句交错:把一句关键结论写成 8 词以内的短句,把铺垫合并成长句。',
  share_20_40: '加一两句短句收束论点,别让每句都落在 20-40 词。',
  participle_clause_rate: '把句尾 ", V-ing ..." 分词短语拆成独立句,写明谁做了什么。',
  nominalization_rate: '把名词化结构(the improvement of)还原成动词(improves)。',
  phrasal_coordination_rate: '删掉成对的近义词(robust and reliable),只留一个更准的。',
  triad_rate: '三项并列不是必须的:留真正要说的一两项,或给出具体数字。',
  sentence_initial_transition_rate: '删掉句首的 Moreover/Notably/Overall,用内容本身承接上下句。',
  hedge_rate: '在确有不确定性的地方加限定(may、suggest),并说明不确定来自哪里。',
  booster_rate: '把 clearly/significantly 换成具体证据或数字。',
  intensifier_rate: '删掉强化词(remarkably、fundamentally),让数字说话。',
  corrective_framing_rate: '直接陈述主张,去掉“不是 X 而是 Y”的铺垫。',
  we_rate: '用 we 作主语写出作者做了什么,少用无主语的被动和名词化。',
  em_dash_rate: '把破折号换成逗号、冒号、括号或拆成两句。',
  content_ttr: '同一概念用同一个词,别为避免重复而换同义词。',
  mean_word_length: '把长词换成短词(utilize→use, facilitate→help)。',
  comma_per_sentence: '一句只放一个从句,把逗号串起来的修饰拆开。',
  this_noun_opener_rate: '别总用 "This X shows..." 开句,直接写出主语是什么。',
};

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
const lemma = (w: string) => w.length > 6 && /(?:ing|ed)$/.test(w) ? w.replace(/(?:ing|ed)$/, '') : w.length > 4 && /e?s$/.test(w) ? w.replace(/e?s$/, '') : w;
const count = (text: string, re: RegExp) => (text.match(re) || []).length;
// Moving-average type-token ratio over a 25-word window.
function mattr(tokens: string[], w = 25) {
  if (tokens.length < w) return tokens.length ? new Set(tokens).size / tokens.length : NaN;
  const ratios: number[] = [];
  for (let i = 0; i + w <= tokens.length; i++) ratios.push(new Set(tokens.slice(i, i + w)).size / w);
  return mean(ratios);
}

function measure(text: string, sents: Sentence[]): Record<string, number | null> {
  const long = sents.filter(s => words(s.text).length >= 3);
  const lens = long.map(s => words(s.text).length), nS = long.length;
  const toks = words(text), N = toks.length || 1, per1k = (n: number) => 1000 * n / N;
  const lower = toks.map(t => t.toLowerCase());
  const content = lower.filter(t => /^[a-z]/.test(t) && t.length >= 3 && !STOP.has(t)).map(lemma);
  const m = mean(lens), sd = Math.sqrt(mean(lens.map(x => (x - m) ** 2)));
  let participles = 0;
  for (const s of long) for (const hit of s.text.matchAll(/,\s+(?:(?:thereby|thus|further|ultimately|effectively|significantly)\s+)?([a-z]{3,}ing)\b(?!\s+(?:and|or)\b)/gi)) {
    if (PARTICIPLE_STOP.has(hit[1].toLowerCase())) continue;
    const before = s.text.slice(0, hit.index).split(',').pop()!.trim().split(/\s+/).length, after = s.text.slice(hit.index! + hit[0].length);
    if (before <= 3 && /,\s+(?:and|or)\b/.test(after)) continue; // a list item, not a clause
    participles++;
  }
  const nominal = lower.filter(t => t.length >= 7 && /(?:tions?|sions?|ments?|ness(?:es)?|ity|ities|ances?|ences?)$/.test(t) && !NOMINAL_STOP.has(t.replace(/s$/, ''))).length;
  let coord = 0;
  for (const hit of text.matchAll(/\b([a-z]{3,})\s+(?:and|or)\s+([a-z]{3,})\b/gi)) if (!STOP.has(hit[1].toLowerCase()) && !STOP.has(hit[2].toLowerCase())) coord++;
  const frac = (test: (s: string) => boolean, list = long) => list.length ? list.filter(s => test(s.text)).length / list.length : null;
  const letters = toks.filter(t => /^[A-Za-z]/.test(t) && t.toLowerCase() !== MATH && !(t.length <= 6 && t === t.toUpperCase()));
  const commas = long.map(s => count(s.text.replace(/\d,\d/g, ''), /,/g));
  return {
    sent_len_mean: nS ? m : null,
    sent_len_sd: nS >= 4 ? sd / (m || 1) : null,
    share_20_40: nS >= 4 ? lens.filter(x => x >= 20 && x <= 40).length / nS : null,
    participle_clause_rate: per1k(participles),
    nominalization_rate: per1k(nominal),
    phrasal_coordination_rate: per1k(coord),
    triad_rate: frac(s => TRIAD.test(s)),
    sentence_initial_transition_rate: frac(s => TRANSITIONS.test(s)),
    hedge_rate: per1k(count(text.replace(/\bMay\s+\d/g, ''), HEDGES)),
    booster_rate: per1k(count(text, BOOSTERS)),
    intensifier_rate: per1k(count(text, INTENSIFIERS) + long.filter(s => /^particularly\b/i.test(s.text)).length),
    corrective_framing_rate: frac(s => CORRECTIVE.some(re => re.test(s))),
    we_rate: per1k(toks.filter(t => /^(?:we|our|ours)$/i.test(t) || t === 'us').length),
    em_dash_rate: per1k(count(text, /—|(?<!\d)\s?–\s?(?!\d)|\s--\s/g)),
    content_ttr: content.length >= 10 ? mattr(content) : null,
    mean_word_length: letters.length ? mean(letters.map(t => t.replace(/[^A-Za-z]/g, '').length)) : null,
    comma_per_sentence: nS ? mean(commas) : null,
    this_noun_opener_rate: nS >= 2 ? frac(s => THIS_OPENER.test(s), long.slice(1)) : null,
  };
}

// How far a value sits outside the human range, only in the LLM direction.
function deviation(x: number, [lo, hi]: [number, number], direction: string) {
  const span = hi - lo || 1;
  const dev = direction === 'higher' ? (x - hi) / span : direction === 'lower' ? (lo - x) / span : Math.max(lo - x, x - hi) / span;
  return Math.min(2, Math.max(0, dev));
}

// Spans inside quotation marks are someone else's words.
const quoted = (text: string) => [...text.matchAll(/“[^”]*”|"[^"]*"|‘[^’]{3,}’/g)].map(m => [m.index!, m.index! + m[0].length] as const);
const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }) => a.start < b.end && b.start < a.end;
const trimSnippet = (text: string, start: number, end: number) => {
  let s = start, e = end;
  while (s < e && /[\s.!?,;:]/.test(text[s])) s++;
  while (e > s && /[\s,;:]/.test(text[e - 1])) e--;
  while (e < text.length && /\w/.test(text[e - 1]) && /\w/.test(text[e])) e++; // end on a whole word
  return { start: s, end: e, snippet: text.slice(s, e) };
};

// A rare word weighs little, and a paragraph's rare words together at most RARE_CAP.
const RARE_WEIGHT = 0.5, RARE_CAP = 1.5;

export function analyze(text: string, opts: AnalyzeOptions = {}): Analysis {
  const sents = sentences(text), quotes = quoted(text);
  const inQuote = (start: number, end: number) => quotes.some(([a, b]) => start >= a && end <= b);
  const nW = words(text).length || 1, hits: Hit[] = [];
  let R = 0;
  // Sentence frames and density rules.
  for (const { r, re } of RULES) {
    const found: { start: number; end: number; snippet: string }[] = [];
    const scan = (part: string, offset: number) => { re.lastIndex = 0; for (const m of part.matchAll(re)) { if (!m[0]) continue; const span = trimSnippet(text, offset + m.index!, offset + m.index! + m[0].length); if (!inQuote(span.start, span.end)) found.push(span); } };
    // A per-sentence limit counts the sentences that exceed it, each as one span.
    if (r.maxPerSentence) for (const s of sents) { const n = found.length; scan(s.text, s.start); if (found.length - n > r.maxPerSentence) found.splice(n, found.length - n, trimSnippet(text, s.start, s.start + s.text.length)); else found.length = n; }
    else if (r.scope === 'sentence') for (const s of sents) scan(s.text, s.start); else scan(text, 0);
    const max = r.maxPerParagraph ?? 0, extra = Math.min(2, found.length - max);
    if (extra <= 0) continue;
    const weight = r.severity * recency(r.year) * extra;
    R += weight;
    const first = found[0];
    hits.push({ ruleId: r.id, kind: 'rule', name_zh: r.name_zh, ...first, severity: r.severity, weight, source: r.source, note: r.falsePositive,
      why_zh: max ? `${r.why_zh}(本段 ${found.length} 处,超过 ${max} 处的上限)` : r.why_zh, fix_zh: r.fix_zh });
  }
  // Vocabulary: the longest match wins, a span a rule already covers counts once, each term at most twice.
  const lexical: Hit[] = [];
  for (const { e, re } of LEXICON) {
    const found = [...text.matchAll(re)].filter(m => !inQuote(m.index!, m.index! + m[0].length));
    // Weak single words and the entries marked density-only count when they recur.
    if (found.length < (e.weight === 1 && e.kind === 'word' || /density only/i.test(e.note || '') ? 2 : 1)) continue;
    for (const m of found.slice(0, 2)) {
      const span = { start: m.index!, end: m.index! + m[0].length };
      const weight = e.weight * recency(e.year);
      lexical.push({ term: e.term, kind: 'lexicon', name_zh: `“${e.term}”`, ...span, snippet: m[0], severity: e.weight, weight, source: e.source, note: e.note,
        why_zh: `${FAMILY[e.family] || 'AI'}${e.year} 年高频${e.kind === 'word' ? '词' : '短语'}${e.excess ? `,约为人类文本的 ${e.excess} 倍` : ''}。`,
        fix_zh: '换成具体、朴素的说法(说清是什么、多大),或直接删掉。' });
    }
  }
  lexical.sort((a, b) => (b.end - b.start) - (a.end - a.start) || b.weight - a.weight);
  let L = 0;
  for (const h of lexical) if (!hits.some(x => overlaps(x, h))) { hits.push(h); L += h.weight; }
  // Rare words: one finding per distinct word, outside the spans already reported.
  const taken = hits.slice();
  let rare = 0;
  for (const w of rareWords(text, opts.glossary, (start, end) => inQuote(start, end) || taken.some(x => overlaps(x, { start, end })))) {
    const weight = rare + RARE_WEIGHT <= RARE_CAP ? RARE_WEIGHT : 0;
    rare += weight;
    hits.push({ ruleId: 'rare-word', term: w.word, count: w.count, kind: 'rare', name_zh: '生僻词', start: w.start, end: w.end, snippet: text.slice(w.start, w.end), severity: 1, weight, source: 'https://github.com/rspeer/wordfreq',
      why_zh: `“${w.word}” 在一般英语里很少见,也不是本领域的常用术语${w.count > 1 ? `(本段 ${w.count} 处)` : ''};人写的论文很少用,AI 却爱用这类词。`, fix_zh: '换成常见词,或用几个普通的词把意思说出来;确属论文自己的术语就加进术语表。' });
  }
  L += rare;
  L = Math.min((L * 100 / nW) / 3, 2);
  R = Math.min(R / 3, 2);
  // Metrics: comma density overlaps participles and triads, so the three count as one.
  const values = measure(text, sents), metrics: MetricValue[] = [];
  const GROUP = new Set(['comma_per_sentence', 'participle_clause_rate', 'triad_rate']);
  let sum = 0, weights = 0, group = 0, groupWeight = 0;
  for (const spec of METRICS) {
    const value = values[spec.id] ?? null, valid = value !== null && Number.isFinite(value);
    const dev = valid ? deviation(value, spec.human_range, spec.llm_direction) : 0;
    metrics.push({ id: spec.id, name_zh: spec.name_zh, value: valid ? Math.round(value * 100) / 100 : null, human_range: spec.human_range, direction: spec.llm_direction, deviates: dev > 0, why_zh: spec.why_zh });
    if (!valid) continue;
    if (GROUP.has(spec.id)) { group = Math.max(group, spec.weight * dev); groupWeight = Math.max(groupWeight, spec.weight); }
    else { sum += spec.weight * dev; weights += spec.weight; }
    // A metric becomes a finding only when it is far off and the paragraph is long enough to measure.
    if (dev >= 0.5 && spec.weight >= 2 && nW >= 60 && sents.length >= 4) hits.push({ ruleId: spec.id, kind: 'metric', name_zh: spec.name_zh, start: 0, end: 0, snippet: '', severity: spec.weight, weight: spec.weight * dev,
      source: spec.source, why_zh: `${spec.why_zh}(本段 ${Math.round(value * 100) / 100},人类范围 ${spec.human_range.join('–')})`, fix_zh: METRIC_FIX[spec.id] || '' });
  }
  sum += group; weights += groupWeight;
  const M = weights ? Math.min(2, sum / weights * 2) : 0;
  const nS = sents.filter(s => words(s.text).length >= 3).length;
  const c = Math.min(1, nS / 5) * Math.min(1, nW / 80);
  let wL = 0.4, wR = 0.25;
  const wM = 0.35;
  if (c < 0.4) { wL += 0.6 * wM * (1 - c); wR += 0.4 * wM * (1 - c); }
  const score = Math.round(100 * (1 - Math.exp(-(wL * L + wR * R + wM * c * M) / 1.6)));
  hits.sort((a, b) => b.weight - a.weight || a.start - b.start);
  return { score, confidence: Math.round(c * 100) / 100, words: nW, sentences: nS, hits, metrics };
}

/** Score band in Chinese, from metrics.json "bands". */
export const band = (score: number) => score < 20 ? '读起来像人写的' : score < 40 ? '轻微 AI 痕迹' : score < 65 ? '可能经 AI 起草或润色' : '多类强 AI 特征';
