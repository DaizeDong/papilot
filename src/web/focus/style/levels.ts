/* Bridge from the AI enhancer to the five-level writing toolkit (story,
 * framework, paragraph, narration, wording; see ../levels/index.ts). The
 * enhancer calls newViolations() to make sure a rewrite adds no violation at
 * any level that can be checked on a passage. */
import { levelViolations as check } from '../levels/index.ts';
import type { LevelId } from '../levels/types.ts';

export type WritingLevel = LevelId;
export interface LevelViolation { level: WritingLevel; ruleId: string; message_zh: string }

/** The level-rule violations in a LaTeX passage, optionally for one level only. */
export async function levelViolations(latex: string, opts: { section?: string; level?: WritingLevel; macros?: Record<string, string> } = {}): Promise<LevelViolation[]> {
  const found = await check(latex, { section: opts.section, macros: opts.macros });
  return found.filter(f => !opts.level || f.level === opts.level).map(f => ({ level: f.level, ruleId: f.rule_id, message_zh: f.problem_zh }));
}

/** Violations in `after` that `before` did not have, matched by level and rule. */
export async function newViolations(before: string, after: string, opts: { section?: string; level?: WritingLevel; macros?: Record<string, string> } = {}): Promise<LevelViolation[]> {
  const seen = new Map<string, number>();
  for (const v of await levelViolations(before, opts)) seen.set(`${v.level}:${v.ruleId}`, (seen.get(`${v.level}:${v.ruleId}`) || 0) + 1);
  return (await levelViolations(after, opts)).filter(v => { const k = `${v.level}:${v.ruleId}`, n = seen.get(k) || 0; if (n) { seen.set(k, n - 1); return false; } return true; });
}
