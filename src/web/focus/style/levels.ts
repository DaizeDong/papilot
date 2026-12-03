/* Hook for the five-level writing toolkit (story, framework, paragraph,
 * narration, wording), designed separately. The enhancer and the focus view
 * call levelViolations() to make sure a rewrite adds no violation at any
 * level. Until the toolkit lands it reports none. */

export type WritingLevel = 'story' | 'framework' | 'paragraph' | 'narration' | 'wording';
export interface LevelViolation { level: WritingLevel; ruleId: string; message_zh: string; start?: number; end?: number }

/** The level-rule violations in a passage of plain text, optionally for one level only. */
export function levelViolations(_text: string, _level?: WritingLevel): LevelViolation[] {
  return [];
}

/** Violations in `after` that `before` did not have, matched by level and rule. */
export function newViolations(before: string, after: string, level?: WritingLevel): LevelViolation[] {
  const seen = new Map<string, number>();
  for (const v of levelViolations(before, level)) seen.set(`${v.level}:${v.ruleId}`, (seen.get(`${v.level}:${v.ruleId}`) || 0) + 1);
  return levelViolations(after, level).filter(v => { const k = `${v.level}:${v.ruleId}`, n = seen.get(k) || 0; if (n) { seen.set(k, n - 1); return false; } return true; });
}
