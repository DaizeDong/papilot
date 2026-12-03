/* Public entry of the five-level writing toolkit.
 *
 * levelViolations(text, ctx) is the contract other modules (such as an AI
 * enhancer that rewrites a passage) use to make sure a rewrite does not add
 * violations at any level:
 *
 *   const before = await levelViolations(original, { section: 'Results' });
 *   const after = await levelViolations(rewrite, { section: 'Results' });
 *   // a rule id that occurs more often in `after` is a new violation
 *
 * - `text` is LaTeX source of one or more paragraphs (blank lines between
 *   paragraphs). \section/\subsection lines inside it change the section;
 *   floats are skipped; comments are ignored.
 * - `ctx.section` is the section title the passage sits in ("Introduction",
 *   "Experimental Setup", "Results", "Related Work", ...). It decides which
 *   section-scoped detectors apply (for example settings in a method section).
 *   Without it the passage is treated as a section of unknown role and only
 *   detectors that apply everywhere run.
 * - `ctx.macros` (optional) maps number macros to their values, as the focus
 *   view loads them, so a macro counts as a number.
 * - Only code detectors (kind regex, metric, structural) with paragraph scope
 *   run: whole-paper checks (story consistency, section proportions, number
 *   homes, acronyms, name forms) need the whole document and are skipped.
 *   Model detectors never run here.
 * - The result is deterministic, has no side effects and makes no network
 *   call. Each Finding carries level, rule_id, detector, severity, quote (the
 *   offending sentence, at most 240 characters), match (the matched span when
 *   there is one), section, problem_zh and fix_zh; `paragraph` is the hash key
 *   of the paragraph in the passage (latex.ts hashText of its source).
 * - The first call loads style/levels.json and the de-AI rules (a dynamic
 *   import); later calls reuse them.
 */
import type { Finding, LevelsData, ProfileId } from './types.ts';
import { passageDoc } from './doc.ts';
import { checkPassageWith, type DeaiRules } from './engine.ts';

export type { Finding, LevelId, Level, LevelRule, LevelsData, Detector, ProfileId, ProfileChoice } from './types.ts';
export { LEVEL_IDS, PROFILES } from './types.ts';
export { buildDoc, passageDoc, detectGenre, resolveProfile, type GenreGuess } from './doc.ts';
export { runLevels, score, scoreWithModel, type Report, type LevelReport, type ModelItem } from './engine.ts';

let loading: Promise<{ data: LevelsData; rules: DeaiRules }> | null = null;
/** The level data and the de-AI rules the regex detectors reuse, loaded once. */
export const loadLevels = () => loading ||= Promise.all([import('../style/levels.json'), import('../deai/rules.json')])
  .then(([l, r]) => ({ data: l.default as unknown as LevelsData, rules: r.default as unknown as DeaiRules }));

export async function levelViolations(text: string, ctx: { section?: string; macros?: Record<string, string>; profile?: ProfileId } = {}): Promise<Finding[]> {
  const { data, rules } = await loadLevels();
  return checkPassageWith(data, rules, passageDoc(text, ctx.section || '', ctx.macros || {}), ctx.profile);
}
