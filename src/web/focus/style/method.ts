/* The rewriting method the author settled on, built into the focus view: a
 * storyline the author writes once (the brief), award papers as style
 * anchors, several versions side by side, and a diagnosis against concrete
 * craft rules. This module holds the types, the anchor choice and every
 * prompt; the data files load on first use. */
import type { Paragraph } from '../latex.ts';

export interface Exemplar {
  id: string; title: string; venue: string; award: string; year: number; url: string; tags: string[]; contrast?: boolean; era: string; abstract: string;
  counts: { abstract_numbers: number; abstract_sentences: number; intro_paragraphs: number; intro_numbers: number; results_numbers_per_paragraph_median: number | null };
  intro_moves: string[]; experiments: { organization: string; outline: { level: string; title: string }[] };
}
export interface CraftRule { id: string; scope: string; title: string; name_zh: string; rule: string; check: string; bad?: string; good?: string; source: string[] }
export interface StyleData { exemplars: Exemplar[]; craft: CraftRule[]; tags: string[] }

/** One way of rewriting: which agent and model, and what it is told to do. */
export interface Strategy { id: string; name: string; agent: string; model: string; how: string; on: boolean }
export interface Variant {
  id: string; label: string; strategy: string; name: string; agent: string; model: string; how: string;
  status: 'running' | 'done' | 'failed'; latex: string; why_zh: string; exemplar: string; error?: string; at: number; usedModel?: string; base?: string; ask?: string;
}
export interface Finding { quote: string; rule_id: string; exemplar: string; problem_zh: string; fix_zh: string }
/** One selected passage, its versions and its diagnosis, kept in the focus state. */
export interface Comparison {
  id: string; at: number; file: string; line: number; keys: string[]; range: [number, number]; sections: string[]; scopes: Scope[];
  original: string; anchors: string[]; variants: Variant[]; applied?: string;
  diagnosis?: { status: 'running' | 'done' | 'failed'; items?: Finding[]; error?: string; agent: string; model: string };
}
export type Scope = 'abstract' | 'intro' | 'experiments' | 'other';

let loading: Promise<StyleData> | null = null;
export const loadStyle = () => loading ||= Promise.all([import('./exemplars.json'), import('./craft.json')]).then(([e, c]) =>
  ({ exemplars: e.default.entries as unknown as Exemplar[], craft: c.default.entries as unknown as CraftRule[], tags: e.default._about.tags as string[] }));

const SAME_THINKING = 'Map the passage onto the move sequence of the first style anchor (listed with it), adapted to this paper\'s own content, and match the anchor\'s sentence economy and number density. Restructure freely within the passage.';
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

/** Craft rules for the passage's parts, in full; whole-paper and sentence rules as one line each. */
export function craftText(craft: CraftRule[], scopes: Scope[]) {
  const want = new Set<string>(scopes.flatMap(s => s === 'other' ? [] : [s]));
  const full = craft.filter(r => want.has(r.scope)).map(r => `${r.id} ${r.title}: ${r.rule} Check: ${r.check}`);
  const brief = craft.filter(r => r.scope === 'paper' || r.scope === 'paragraph').map(r => `${r.id} ${r.title}: ${r.rule}`);
  return [...full, ...brief].join('\n');
}
export const craftFor = (craft: CraftRule[], scopes: Scope[]) => {
  const want = new Set<string>([...scopes, 'paper', 'paragraph']);
  return craft.filter(r => want.has(r.scope));
};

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

export interface PassageContext { latex: string; file: string; line: number; sections: string[]; scopes: Scope[]; anchors: Exemplar[]; craft: CraftRule[]; macros: Record<string, string> }
const passage = (c: PassageContext) => {
  const used = macrosIn(c.latex, c.macros);
  return `Style anchors (award papers):\n${anchorText(c.anchors, c.scopes) || 'none'}

Craft rules for this passage (${c.scopes.join(', ')}):\n${craftText(c.craft, c.scopes)}

Numbers in prose:\n${NUMBERS}
${used ? `\nNumber macros in the passage and their current values: ${used}\n` : ''}
The passage (${c.file}, from line ${c.line}; sections: ${c.sections.join(', ')}):
<<<
${c.latex}
>>>`;
};

export const variantPrompt = (how: string, c: PassageContext) => `Strategy: ${how}\n\n${passage(c)}`;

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
Report at most 12 findings, most important first: argument and structure (move order, gap, claim, finding first, storyline) before wording. Never suggest adding numbers, results or claims the passage lacks. Do not use tools.`;
export const diagnosePrompt = (c: PassageContext) => passage(c);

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
