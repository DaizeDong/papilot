/* The rewriting method the author settled on, built into the focus view: a
 * storyline the author writes once (the brief), award papers as style
 * anchors, several versions side by side, and a diagnosis against the
 * five-level writing rules (style/levels.json), at every level or at one.
 * This module holds the types, the anchor choice and every prompt; the data
 * files load on first use. */
import type { Paragraph } from '../latex.ts';
import { loadLevels } from '../levels/index.ts';
import { checkPassageWith, type DeaiRules, type Report } from '../levels/engine.ts';
import { passageDoc, roleOf, type Doc } from '../levels/doc.ts';
import type { Finding as LevelFinding, Level, LevelId, LevelsData, Role } from '../levels/types.ts';

export interface Exemplar {
  id: string; title: string; venue: string; award: string; year: number; url: string; tags: string[]; contrast?: boolean; era: string; abstract: string;
  counts: { abstract_numbers: number; abstract_sentences: number; intro_paragraphs: number; intro_numbers: number; results_numbers_per_paragraph_median: number | null };
  intro_moves: string[]; experiments: { organization: string; outline: { level: string; title: string }[] };
}
/** A writing rule as the prompts and the diagnosis list use it: every rule of
 *  every level in style/levels.json (the former craft.json rules keep their ids). */
export interface CraftRule { id: string; scope: string; level: LevelId; applies_to: string[]; severity: string; title: string; name_zh: string; rule: string; check: string; bad?: string; good?: string; source: string[] }
export interface StyleData { exemplars: Exemplar[]; craft: CraftRule[]; tags: string[]; levels: LevelsData; deai: DeaiRules }

/** One way of rewriting: which agent and model, and what it is told to do. */
export interface Strategy { id: string; name: string; agent: string; model: string; how: string; on: boolean }
export interface Variant {
  id: string; label: string; strategy: string; name: string; agent: string; model: string; how: string;
  status: 'running' | 'done' | 'failed'; latex: string; why_zh: string; exemplar: string; error?: string; at: number; usedModel?: string; base?: string; ask?: string;
  /** The writing level this version targeted, when the author picked one. */
  level?: LevelId;
}
export interface Finding { quote: string; rule_id: string; exemplar: string; problem_zh: string; fix_zh: string }
/** One selected passage, its versions and its diagnosis, kept in the focus state. */
export interface Comparison {
  id: string; at: number; file: string; line: number; keys: string[]; range: [number, number]; sections: string[]; scopes: Scope[];
  original: string; anchors: string[]; variants: Variant[]; applied?: string;
  diagnosis?: { status: 'running' | 'done' | 'failed'; items?: Finding[]; error?: string; agent: string; model: string; level?: LevelId };
}
export type Scope = 'abstract' | 'intro' | 'experiments' | 'other';

const SCOPE_OF: Record<string, string> = { abstract: 'abstract', intro: 'intro', results: 'experiments', setup: 'experiments', method: 'experiments' };
let loading: Promise<StyleData> | null = null;
export const loadStyle = () => loading ||= Promise.all([import('./exemplars.json'), loadLevels()]).then(([e, l]) => ({
  exemplars: e.default.entries as unknown as Exemplar[], tags: e.default._about.tags as string[], levels: l.data, deai: l.rules,
  craft: l.data.levels.flatMap(level => level.rules.map(r => ({ ...r, source: r.source || [], level: level.id,
    scope: SCOPE_OF[r.applies_to.find(a => a !== 'any') || ''] || (level.id === 'story' || level.id === 'framework' ? 'paper' : 'paragraph') }))),
}));

/** The roles of a passage's sections ("Experimental Setup" is setup). */
export const rolesOf = (sections: string[]): Role[] => [...new Set(sections.map(s => roleOf(s, true)))];
/** Code-detector findings for a passage at one level, or at every level. */
export function passageFindings(data: StyleData, latex: string, section: string, macros: Record<string, string>, level?: LevelId): LevelFinding[] {
  const found = checkPassageWith(data.levels, data.deai, passageDoc(latex, section, macros));
  return level ? found.filter(f => f.level === level) : found;
}

/** Model families the writing tools accept: Gemini 4 for the Writer; a Gemini 3.x model is never used. */
export const isGemini4 = (name: string | null | undefined) => Boolean(name && /gemini[-\s]?4/i.test(name) && !/gemini[-\s]?3/i.test(name));
export const isGemini3 = (name: string | null | undefined) => Boolean(name && /gemini[-\s]?3/i.test(name));

const SAME_THINKING ='Map the passage onto the move sequence of the first style anchor (listed with it), adapted to this paper\'s own content, and match the anchor\'s sentence economy and number density. Restructure freely within the passage.';
export const DEFAULT_STRATEGIES: Strategy[] = [
  { id: 'imitate', name: '仿范文 · Claude', agent: 'claude', model: '', how: SAME_THINKING, on: true },
  { id: 'gateway', name: '仿范文 · Papilot Writer', agent: 'papilot', model: 'model-gateway/gemini-4-neon', how: SAME_THINKING, on: true },
  { id: 'minimal', name: '原文精修', agent: 'claude', model: '', how: 'Keep the current text, its order and its structure. Make the smallest edits that add force and concision: claim-first sentences, cut filler and repetition, fix the craft-rule violations. Change as few words as possible.', on: true },
];

/** Which part of the paper a paragraph belongs to, by its section name. */
export function scopeOf(section: string, subsection = ''): Scope {
  if (/^abstract$/i.test(section)) return 'abstract';
  if (/intro/i.test(section)) return 'intro';
  return /experiment|result|evaluat|analys|ablation|finding|empirical|study|studies/i.test(section + ' ' + subsection) ? 'experiments' : 'other';
}

const STOP = new Set('the and for with that this from are was were has have been its their our can not but which into than then also such these those when where while each over more most other only between both all any per via using used use based show shows shown find found we they them one two three paper work model models language languages large llm llms task tasks across wide range however propose proposed results result new approach performance'.split(' '));
const bag = (text: string) => new Set((text.toLowerCase().match(/[a-z][a-z-]{2,}/g) || []).filter(w => !STOP.has(w)));
const jaccard = (a: Set<string>, b: Set<string>) => { let n = 0; for (const w of a) if (b.has(w)) n++; return n / Math.max(1, a.size + b.size - n); };
// The paper's own type, read off its abstract and brief.
const HINTS: [string, RegExp][] = [
  ['benchmark', /benchmark|leaderboard|test suite/i], ['dataset', /\bdataset|corpus|collect(?:ed|ion)/i], ['evaluation', /evaluat|measur|metric/i],
  ['agents', /\bagent/i], ['re-examination', /widely believed|claim(?:s|ed)? that|re-?examin|revisit|mirage|illusion|we question/i],
  ['concept', /we (?:call|term|refer to|name|introduce the (?:notion|concept))/i], ['method', /we propose|our method|algorithm/i],
  ['theory', /theorem|we prove|bound|theoretical/i], ['alignment', /alignment|safety|preference|rlhf/i], ['security', /attack|privacy|adversar|steal/i],
  ['interpretability', /interpret|mechanis|circuit|attention head|probe/i], ['scaling', /scaling|compute-optimal|scale up/i],
  ['empirical-finding', /we (?:find|show|observe) that/i], ['data', /cutoff|training data|pretraining data|contamination/i],
];
export const paperTags = (text: string) => HINTS.filter(([, re]) => re.test(text)).map(([tag]) => tag);

/** The pinned anchors, or the two award papers closest to this one by type and wording. */
export function pickAnchors(exemplars: Exemplar[], pinned: string[], abstract: string, brief: string): Exemplar[] {
  const chosen = pinned.map(id => exemplars.find(e => e.id === id)).filter((e): e is Exemplar => Boolean(e));
  if (chosen.length) return chosen;
  return closest(exemplars, abstract, brief).slice(0, 2);
}
export function closest(exemplars: Exemplar[], abstract: string, brief: string) {
  const tags = new Set(paperTags(abstract + ' ' + brief)), words = bag(abstract + ' ' + brief);
  // A shared type counts more the rarer it is among the exemplars; wording breaks ties.
  const freq = (t: string) => exemplars.filter(e => e.tags.includes(t)).length || 1;
  const score = (e: Exemplar) => e.tags.filter(t => tags.has(t)).reduce((s, t) => s + 1 / freq(t), 0) + 2 * jaccard(words, bag(e.title + ' ' + e.abstract));
  return exemplars.filter(e => !e.contrast).map(e => ({ e, s: score(e) })).sort((a, b) => b.s - a.s).map(x => x.e);
}

const BRIEF = (brief: string) => `The author's storyline for this paper, a hard constraint for everything you write or judge: keep this storyline; never drop it, weaken it or swap in another framing. Use its terms.\n${brief.trim()}`;
/** Appended to every agent instruction in the focus view. */
export const withBrief = (instructions: string, brief?: string) => brief?.trim() ? `${instructions}\n\n${BRIEF(brief)}` : instructions;

function anchorText(list: Exemplar[], scopes: Scope[]) {
  return list.map((e, i) => [
    `[E${i + 1}] ${e.id} "${e.title}" (${e.venue}, ${e.award}) ${e.url}`,
    `Abstract, verbatim (${e.counts.abstract_sentences} sentences, ${e.counts.abstract_numbers} numbers): ${e.abstract}`,
    `Introduction moves (${e.counts.intro_paragraphs} paragraphs, ${e.counts.intro_numbers} numbers): ${e.intro_moves.map((m, k) => `${k + 1}. ${m}`).join(' ')}`,
    ...(scopes.includes('experiments') ? [`Experiments: ${e.experiments.organization} Headings: ${e.experiments.outline.filter(o => o.level !== 'paragraph').map(o => o.title).join(' | ')}`] : []),
  ].join('\n')).join('\n\n');
}

/** Rules for the passage, grouped by level: rules written for its sections in
 *  full, rules for any section as one line each. With one level, only that
 *  level's rules, all in full. */
export function craftText(craft: CraftRule[], roles: Role[], level?: LevelId) {
  const want = new Set<string>(roles);
  const ORDER: LevelId[] = ['story', 'framework', 'paragraph', 'narration', 'wording'];
  return ORDER.filter(l => !level || l === level).map(l => {
    const rules = craft.filter(r => r.level === l);
    const full = rules.filter(r => level || r.applies_to.some(a => want.has(a))).map(r => `${r.id} ${r.title}: ${r.rule} Check: ${r.check}`);
    const brief = level ? [] : rules.filter(r => !r.applies_to.some(a => want.has(a)) && r.applies_to.includes('any') && r.severity !== 'low').map(r => `${r.id} ${r.title}: ${r.rule}`);
    const lines = [...full, ...brief];
    return lines.length ? `[${l}]\n${lines.join('\n')}` : '';
  }).filter(Boolean).join('\n\n');
}

// Distilled from the award-paper corpus and the numeric AI-trace rules.
export const NUMBERS = `Award papers keep numbers sparse: an abstract carries one or two headline numbers, each with its comparator; about half of all results paragraphs carry no number; a claim gets one or two numbers, a paragraph at most four.
Keep ranges (between a and b, a-b), confidence intervals, +/- and p-values out of prose; they belong in tables and captions. In prose say "in every setting" or "within noise".
Never write "pp" or repeat "percentage points"; write "9 points" or name both values. No "up to X%", no relative-percent spin, no piles of numbers in parentheses, no "X, Y and Z, respectively" chains.
Every number names what it is compared with. Round in prose ("about three quarters") and keep exact values in tables. Do not open results with "Table N shows"; state the finding and point to the table in parentheses.`;

const macrosIn = (latex: string, macros: Record<string, string>) =>
  [...new Set([...latex.matchAll(/\\([A-Za-z]+)(?![A-Za-z])/g)].map(m => m[1]))].filter(name => macros[name] !== undefined && !/\\/.test(macros[name])).map(name => `\\${name} = ${macros[name]}`).join('; ');

export const VARIANT_RULES = `You rewrite one passage of an ML paper's LaTeX source. Return only one JSON object, no prose and no code fence: {"latex": "...", "why_zh": "...", "exemplar": "..."}.
- "latex": the full replacement for the passage, as LaTeX source. It replaces the passage exactly: keep blank lines between paragraphs, and keep every \\section or \\subsection heading, \\begin/\\end line, figure, table or equation block and comment line where it is and unchanged.
- "why_zh": two to four Chinese sentences on what you changed and which exemplar move or craft rule (by id) each change follows.
- "exemplar": the exemplar you followed, as "id short title", or "" if none.
Fidelity overrides style: keep every \\cite key, \\label, \\ref or \\cref target and number macro (such as \\GainAll) exactly; never write a number that is not in the passage or its macros; add no claim, result or citation; never strengthen a claim (suggest < indicate < show < demonstrate < prove) or drop a hedge that marks real uncertainty.
Write concise, forceful human academic prose: claim first, one idea per sentence, varied sentence length, plain verbs, one name per concept. Sentence case in body text; proper nouns and abbreviations in their official form. No em dashes, no "not X but Y" framing, no sentence-final participle clauses (", highlighting ..."), no Moreover/Notably/Overall openers, no reflexive lists of three. Imitate the anchors' moves and economy, never their wording or content. Do not use tools.`;

export interface PassageContext {
  latex: string; file: string; line: number; sections: string[]; scopes: Scope[]; anchors: Exemplar[]; craft: CraftRule[]; macros: Record<string, string>;
  /** Level data, for level-targeted diagnosis and rewriting and for the code detectors. */
  style?: StyleData;
  /** The genre the paper is judged as (blog, conference paper, technical report). */
  genre?: string;
}
const levelOf = (c: PassageContext, id?: LevelId) => id ? c.style?.levels.levels.find(l => l.id === id) : undefined;
/** What the code detectors already found in the passage, for the model to confirm, dismiss or extend. */
function codeFindings(c: PassageContext, level?: LevelId) {
  if (!c.style) return '';
  const found = passageFindings(c.style, c.latex, c.sections[0] || '', c.macros, level);
  return found.length ? `\nCode detectors already flagged (confirm, dismiss or extend; they cannot judge meaning):\n${found.slice(0, 30).map(f => `- ${f.rule_id} [${f.level}] ${f.problem_zh} :: ${f.quote}`).join('\n')}\n` : '';
}
/** Checks only a reader can make at this level (model-kind detectors). */
const modelChecks = (level: Level) => level.detectors.filter(d => d.kind === 'model').map(d => `- ${d.rule_id}: ${d.spec}`).join('\n');
/** How abstract each kind of section is (rule FW-15): a passage is rewritten at its own altitude. */
const ALTITUDE: Partial<Record<Role, string>> = {
  abstract: 'concept level: the problem, the idea and the insight that makes it work, the headline evidence and what it means, in words that hold for any instance; no implementation artifacts, no cost or side analyses',
  summary: 'concept level: the problem, the idea, the headline evidence and what it means; no implementation artifacts',
  intro: 'story level: why the problem matters, the insight behind the idea, the evidence and the contributions; introduce the method through its insight and name parts by their role, never walk through the pipeline or name implementation artifacts',
  method: 'mechanism level: what each part does and why, through general abstractions (task, solution, verifier, environment, reference); concrete artifacts, tools, models and settings belong to the experimental setup',
  setup: 'instantiation level: map each abstraction to its concrete form once, then give every setting',
  results: 'evidence level: findings first, with the numbers that support them; no procedure',
  discussion: 'implication level: what the findings mean for practice and where the idea applies',
  conclusion: 'concept level: the idea and what it changes, without new numbers',
};
const passage = (c: PassageContext, level?: LevelId) => {
  const used = macrosIn(c.latex, c.macros), lv = levelOf(c, level), roles = rolesOf(c.sections);
  const altitude = roles.map(r => ALTITUDE[r] ? `${r}: ${ALTITUDE[r]}` : '').filter(Boolean).join('\n');
  return `${c.genre ? `Genre: ${c.genre}. Judge and rewrite by this genre: a blog or essay has no Related Work section and no length cap, keeps the concrete examples its author chose, and may use question headings.\n\n` : ''}${altitude ? `Altitude of this passage (keep it there; lift any word that belongs to a lower section):\n${altitude}\n\n` : ''}Style anchors (award papers):\n${anchorText(c.anchors, c.scopes) || 'none'}

${lv ? `Rules of the ${lv.name.toLowerCase()} level (${lv.name_zh}):` : `Writing rules for this passage by level (${roles.join(', ')}):`}\n${craftText(c.craft, roles, level)}
${lv ? `\nChecks only a careful reader can make at this level:\n${modelChecks(lv)}\n` : ''}
Numbers in prose:\n${NUMBERS}
${used ? `\nNumber macros in the passage and their current values: ${used}\n` : ''}${codeFindings(c, level)}
The passage (${c.file}, from line ${c.line}; sections: ${c.sections.join(', ')}):
<<<
${c.latex}
>>>`;
};

/** A version's instruction; with a level, the level's rewrite instruction leads. */
export const variantPrompt = (how: string, c: PassageContext, level?: LevelId) => {
  const lv = levelOf(c, level);
  const target = lv ? `Target level: ${lv.name} (${lv.name_zh}). Fix this level first and leave the other levels as they are unless a fix requires it.\n${lv.rewrite_prompt}\nIgnore any output format named in the level instruction above; return the JSON object the system instructions describe.\n\n` : '';
  return `${target}Strategy: ${how}\n\n${passage(c, level)}`;
};

export const fusePrompt = (c: PassageContext, versions: { label: string; latex: string; name: string }[], base: string, ask: string) =>
  `The author compared several versions of the passage and wants one fused version. Start from version ${base} and follow the author's request exactly; take only what it names from the other versions. Fidelity is judged against the original passage.
Author's request: ${ask}

${versions.map(v => `Version ${v.label} (${v.name}):\n<<<\n${v.latex}\n>>>`).join('\n\n')}

${passage(c)}`;

export const DIAGNOSE_RULES = `You review one passage of an ML paper against concrete writing-craft rules and award-paper exemplars. Return only a JSON array, no prose and no code fence: [{"quote": "...", "rule_id": "...", "exemplar": "...", "problem_zh": "...", "fix_zh": "..."}].
- "quote": an exact span copied from the passage as written (LaTeX included), at most 30 words.
- "rule_id": the id of the craft rule it breaks (such as AB3 or EX5), or "NUM" for the numbers-in-prose rules.
- "exemplar": the anchor that handles this move well and how, in a few words (such as "E1: names the claim under test in sentence 1"), or "".
- "problem_zh": one Chinese sentence on what is wrong. "fix_zh": one concrete Chinese sentence on how to fix it here.
Always check for a claim stronger than its evidence (a universal from a few cases, a modeled quantity named as a measured one, a running analysis stated as settled) and for a missing premise (a condition such as a sampling temperature or model subset that the claim depends on but does not state); report them with the rule they break (N3, ST-8, NR-17, WD-6).
Report at most 12 findings, most important first: argument and structure (move order, gap, claim, finding first, storyline) before wording. Never suggest adding numbers, results or claims the passage lacks. Do not use tools.`;
export const diagnosePrompt = (c: PassageContext, level?: LevelId) => passage(c, level);
/** The system instruction for diagnosing at one level: the level's own prompt plus the shared output contract. A whole-paper
 *  diagnosis may report more findings than a passage. */
export const levelDiagnoseRules = (level: Level, max = 12) => `${level.diagnose_prompt}
Output contract (overrides any format above): return only a JSON array, no prose and no code fence: [{"quote": "...", "rule_id": "...", "exemplar": "", "problem_zh": "...", "fix_zh": "..."}]. "quote" is an exact span of the input, at most 30 words. "rule_id" is one of the ${level.name.toLowerCase()} rules listed in the prompt. At most ${max} findings. Never suggest adding numbers, results or claims the text lacks. Do not use tools.`;

export interface PaperParts { title: string; outline: string; abstract: string; intro: string; conclusion: string; leads: string; shares: string; findings: string; genre?: string; text?: string; captions?: string }
const MAX_TEXT = 160_000;
/** The parts of a paper that a whole-paper diagnosis reads, from the level detectors' document: the claim-bearing parts, the
 *  outline and section leads, figure titles, and the main text paragraph by paragraph (LaTeX as written, so quotes match). */
export function paperParts(doc: Doc, report: Report, level: LevelId, genre: string): PaperParts {
  const text = (role: string) => doc.paras.filter(p => p.role === role).map(p => p.src).join('\n\n');
  const cap = (f: Doc['floats'][number]) => `${f.env === 'table' ? 'Table' : 'Figure'} in "${doc.sections[f.section]?.title || ''}": ${f.caption.replace(/\s+/g, ' ').trim()}${f.note ? ` | How to read: ${f.note.replace(/\s+/g, ' ').trim()}` : ''}`;
  let full = doc.sections.map(s => [`## ${s.title}`, ...doc.paras.filter(p => p.sec === s.index).map(p => `${p.subsection ? `[${p.subsection}] ` : ''}${p.src.trim()}`),
    ...doc.floats.filter(f => f.section === s.index && f.caption).map(f => `(${cap(f)})`)].join('\n\n')).join('\n\n');
  if (full.length > MAX_TEXT) full = full.slice(0, MAX_TEXT) + '\n[... main text cut here ...]';
  return {
    title: doc.title, abstract: text('abstract') || text('summary'), intro: text('intro'), conclusion: text('conclusion'), genre,
    outline: doc.sections.map(s => `${s.title}\n${doc.paras.filter(p => p.sec === s.index).map(p => `  [${p.subsection || '-'}] ${p.sentences[0]?.latex.slice(0, 160) || ''}`).join('\n')}`).join('\n'),
    leads: doc.sections.filter(s => s.lead.trim()).map(s => `${s.title}: ${s.lead.trim().slice(0, 600)}`).join('\n'),
    shares: report.shares.map(s => `${s.title} (${s.role}): ${s.share}%${s.range ? `, profile ${s.range[0]}-${s.range[1]}%` : ''}`).join('\n') + `\nMain text ${report.total} characters; ${report.floats} floats.`,
    findings: (report.levels.find(l => l.id === level)?.findings || []).slice(0, 30).map(f => `- ${f.rule_id} ${f.problem_zh} :: ${f.quote}`).join('\n'),
    captions: doc.floats.filter(f => f.caption).map(cap).join('\n'),
    text: full,
  };
}

/** The whole paper for a paper-level diagnosis of one level: the story level reads the claim-bearing parts first and then
 *  the main text (claims in captions, FAQ answers and Limitations count too); the framework level reads the outline, section
 *  leads, shares and figure titles; the paragraph, narration and wording levels read the main text paragraph by paragraph. */
export function paperPrompt(level: Level, parts: PaperParts) {
  const main = parts.text ? `\n\nMain text, section by section and paragraph by paragraph ([subsection] before a paragraph; figure and table captions in parentheses):\n${parts.text}` : '';
  const body = level.id === 'story'
    ? `Title: ${parts.title}\n\nAbstract (or the summary box of a post):\n${parts.abstract}\n\nIntroduction:\n${parts.intro}\n\nConclusion:\n${parts.conclusion || '(none: the paper has no conclusion section; report that under ST-5)'}${main}`
    : level.id === 'framework'
      ? `Title: ${parts.title}\n\nOutline (headings with the first sentence of each paragraph):\n${parts.outline}\n\nSection leads:\n${parts.leads}\n\nSection shares of main-text prose against the chosen profile:\n${parts.shares}${parts.captions ? `\n\nFigure and table captions:\n${parts.captions}` : ''}`
      : `Title: ${parts.title}${main || `\n\n${parts.abstract}\n\n${parts.intro}`}`;
  const scope = level.id === 'story' || level.id === 'framework' ? '' : `\nThis is the whole paper, not one passage: judge every paragraph by the ${level.name.toLowerCase()} rules, report the most damaging problems first, and quote each finding exactly from the paragraph it is in.\n`;
  return `${parts.genre ? `Genre: ${parts.genre}. Judge by this genre: a blog or essay has no length cap, its TL;DR or Key Takeaways box is a summary rather than an abstract, and question headings are fine.\n\n` : ''}Rules of the ${level.name.toLowerCase()} level (${level.name_zh}):\n${level.rules.map(r => `${r.id} ${r.title}: ${r.rule} Check: ${r.check}`).join('\n')}

Checks only a careful reader can make at this level:\n${modelChecks(level)}
${scope}${parts.findings ? `\nCode detectors already flagged (confirm, dismiss or extend; report what they missed):\n${parts.findings}\n` : ''}
The paper:
<<<
${body}
>>>`;
}

/** The selected paragraphs' exact source span in their file, comment lines between them included. */
export function locateSpan(text: string, first: Paragraph, last: Paragraph): string | null {
  const from = lineStart(text, first.line), a = find(text, first.src, from);
  if (!a) return null;
  const b = find(text, last.src, a.index);
  // The last paragraph must end at or after the first one starts; an earlier
  // copy found by the fallback search would give an empty or wrong span.
  return b && b.index >= a.index ? text.slice(a.index, b.index + b.length) : null;
}
function lineStart(text: string, line: number) { let at = 0; for (let i = 1; i < line; i++) { const n = text.indexOf('\n', at); if (n < 0) break; at = n + 1; } return at; }
// A paragraph's source skips comment lines, so allow them between its lines.
function find(text: string, src: string, from: number) {
  const re = new RegExp(src.split('\n').map(l => l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\n(?:[ \\t]*%[^\\n]*\\n)*'), 'g');
  re.lastIndex = from;
  const m = re.exec(text) || (re.lastIndex = 0, re.exec(text));
  return m ? { index: m.index, length: m[0].length } : null;
}
