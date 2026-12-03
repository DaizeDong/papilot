/* Types of the five-level writing toolkit (style/levels.json) and of the
 * findings its code detectors produce. */

export type LevelId = 'story' | 'framework' | 'paragraph' | 'narration' | 'wording';
export const LEVEL_IDS: LevelId[] = ['story', 'framework', 'paragraph', 'narration', 'wording'];
/** What a section is for, read off its title. */
export type Role = 'abstract' | 'summary' | 'intro' | 'method' | 'setup' | 'results' | 'discussion' | 'limitations' | 'related' | 'conclusion' | 'other';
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
  /** Tested on the LaTeX of the unit (citations, math and references visible). */
  unless_latex?: string;
  /** A hit whose unit also matches this is reported at low severity. */
  low_if?: string;
  /** Skip a unit that carries a citation (statements about cited work). */
  skip_cited?: boolean;
  /** Skip recap paragraphs: TL;DR, Key Takeaways and FAQ answers. */
  skip_recap?: boolean;
  /** Skip the introduction's roadmap paragraph (owned by IN10). */
  skip_roadmap?: boolean;
  sections?: Role[]; skip?: Role[]; skip_title?: string; group?: 'section'; min?: number;
  /** Genres the spec runs in (all when absent). */
  genres?: ProfileId[];
}
export interface Detector {
  id: string; rule_id: string; kind: 'regex' | 'metric' | 'structural' | 'model'; spec: string; threshold: string; false_positives: string; note?: string;
  run?: RunSpec | RunSpec[]; impl?: string; scope?: 'paragraph' | 'document'; problem_zh?: string; fix_zh?: string;
  /** How the false_positives above are handled in code, and what is left to a reader. */
  fp_impl?: string;
  /** 0-1: how often a hit of this detector is a real problem; weights the score (default 1). */
  confidence?: number;
  /** Overrides the rule's severity for this detector (a detector whose exemptions only a reader can apply is low). */
  severity?: Severity;
  /** Genres the detector runs in (all when absent). */
  genres?: ProfileId[];
  /** Detector-specific settings (synonym classes, acronym whitelist ...). */
  config?: Record<string, unknown>;
}
export interface Level {
  id: LevelId; name: string; name_zh: string; principles_zh: string; rules: LevelRule[]; detectors: Detector[];
  diagnose_prompt: string; rewrite_prompt: string; section_profiles?: SectionProfiles; deai_partition?: unknown;
}
export interface ProfileType { papers: string[]; ranges: Record<string, [number, number]>; median?: Record<string, number>; total_chars: [number, number]; floats_main_text?: [number, number]; note?: string }
export interface SectionProfiles { method: string; papers: Record<string, { type: string; total_chars: number; share: Record<string, number> }>; types: Record<string, ProfileType> }
export interface LevelsData { _about: { title: string; note: string }; levels: Level[] }

/** The genres a document is judged as: section proportions, length caps and
 *  genre-specific exemptions follow from it. A blog or essay has no length
 *  cap, reads a TL;DR or Key Takeaways box as a summary rather than an
 *  abstract, and may title sections with questions. */
export type ProfileId = 'benchmark-report' | 'award-paper' | 'blog';
export const PROFILES: { id: ProfileId; name_zh: string }[] = [{ id: 'benchmark-report', name_zh: '技术报告' }, { id: 'award-paper', name_zh: '会议论文' }, { id: 'blog', name_zh: '博客 / 长文' }];
/** What the author picked in the panel: a genre, or auto-detection. */
export type ProfileChoice = ProfileId | 'auto';

/** One problem a code detector found. `paragraph` is the focus view's
 *  paragraph key (absent for whole-paper findings such as the title). */
export interface Finding {
  level: LevelId; rule_id: string; detector: string; severity: Severity;
  quote: string; match?: string; paragraph?: string; section: string;
  problem_zh: string; fix_zh: string;
  /** 0-1, from the detector: how much this finding weighs in the score. Below 0.6 it is a candidate for a reader and costs nothing. */
  confidence?: number;
  /** The level score cannot exceed this while the finding stands (a missing required section). */
  cap?: number;
}
