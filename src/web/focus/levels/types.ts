/* Types of the five-level writing toolkit (style/levels.json) and of the
 * findings its code detectors produce. */

export type LevelId = 'story' | 'framework' | 'paragraph' | 'narration' | 'wording';
export const LEVEL_IDS: LevelId[] = ['story', 'framework', 'paragraph', 'narration', 'wording'];
/** What a section is for, read off its title. */
export type Role = 'abstract' | 'intro' | 'method' | 'setup' | 'results' | 'discussion' | 'limitations' | 'related' | 'conclusion' | 'other';
export type Severity = 'high' | 'medium' | 'low';

export interface Evidence { paper: string; quote: string; note?: string }
export interface LevelRule {
  id: string; level: LevelId; applies_to: string[]; title: string; name_zh: string; rule: string; check: string;
  bad?: string; good?: string; evidence?: Evidence[]; source?: string[]; severity: Severity; migrated_from?: string; note?: string; deai_refs?: unknown;
}
/** How the generic runner applies one regex detector (see engine.ts). */
export interface RunSpec {
  unit: 'sentence' | 'first' | 'last' | 'paragraph' | 'lead' | 'heading';
  on?: 'plain' | 'latex'; match?: string; flags?: string; deai?: string[];
  also?: string; unless?: string; unless_prev?: string;
  sections?: Role[]; skip?: Role[]; skip_title?: string; group?: 'section'; min?: number;
}
export interface Detector {
  id: string; rule_id: string; kind: 'regex' | 'metric' | 'structural' | 'model'; spec: string; threshold: string; false_positives: string; note?: string;
  run?: RunSpec | RunSpec[]; impl?: string; scope?: 'paragraph' | 'document'; problem_zh?: string; fix_zh?: string;
}
export interface Level {
  id: LevelId; name: string; name_zh: string; principles_zh: string; rules: LevelRule[]; detectors: Detector[];
  diagnose_prompt: string; rewrite_prompt: string; section_profiles?: SectionProfiles; deai_partition?: unknown;
}
export interface ProfileType { papers: string[]; ranges: Record<string, [number, number]>; median?: Record<string, number>; total_chars: [number, number]; floats_main_text?: [number, number]; note?: string }
export interface SectionProfiles { method: string; papers: Record<string, { type: string; total_chars: number; share: Record<string, number> }>; types: Record<string, ProfileType> }
export interface LevelsData { _about: { title: string; note: string }; levels: Level[] }

/** The paper types a section-proportion check can be judged against. */
export type ProfileId = 'benchmark-report' | 'award-paper';
export const PROFILES: { id: ProfileId; name_zh: string }[] = [{ id: 'benchmark-report', name_zh: '技术报告' }, { id: 'award-paper', name_zh: '会议论文' }];

/** One problem a code detector found. `paragraph` is the focus view's
 *  paragraph key (absent for whole-paper findings such as the title). */
export interface Finding {
  level: LevelId; rule_id: string; detector: string; severity: Severity;
  quote: string; match?: string; paragraph?: string; section: string;
  problem_zh: string; fix_zh: string;
}
