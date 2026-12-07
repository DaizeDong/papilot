/* Fork-owned code detectors of the five-level writing check.
 *
 * Each export of FORK_IMPLS is the `impl` of one detector in style/levels.json
 * and runs once per level run (engine.ts calls it with the level's context).
 * They live here, not in engine.ts, so the upstream file stays easy to merge.
 *
 * What an impl receives (`c`):
 * - c.doc: the paper. c.doc.paras are paragraphs in reading order, each with
 *   role ('abstract' | 'summary' | 'intro' | 'method' | 'setup' | 'results' |
 *   'discussion' | 'limitations' | 'related' | 'conclusion' | 'other'),
 *   section and subsection titles, body (LaTeX without the run-in head),
 *   runin (plain text of a bold or \paragraph lead such as "\textbf{Setup.}",
 *   '' when there is none), src (the paragraph's full LaTeX, run-in head
 *   included), sentences ({ latex, plain }[]), plain, words, list (has \item),
 *   sec (index of the top-level section), recap (TL;DR, Key Takeaways or an
 *   FAQ answer). c.doc.sections hold title, role and text (the section's
 *   LaTeX, floats included); c.doc.floats hold env ('table', 'figure' ...),
 *   caption, label and pos; c.doc.title is the title; c.doc.passage is true
 *   when a rewrite passage is checked instead of a whole paper (document-scope
 *   detectors do not run then).
 * - c.profile: 'benchmark-report' | 'award-paper' | 'blog'.
 * - c.emit(p, quote, detail?, opts?): report a finding on paragraph p (null for
 *   a whole-paper finding). `quote` must contain the offending sentence, term
 *   or table caption; `detail` fills {detail} in the detector's problem text;
 *   opts may set severity ('high' | 'medium' | 'low'), match (the offending
 *   span) and confidence (0-1).
 * - c.tools: helpers shared with engine.ts: toPlain(latex, macros) gives the
 *   plain text of LaTeX, content(plain) the set of content-word stems,
 *   jaccard(a, b) their overlap, numberTokens(latex, doc) the reported numbers
 *   in a LaTeX span (citations, labels and versions left out), cited(latex)
 *   whether a span carries a citation.
 *
 * An impl must never throw on unusual input, must make no network call and
 * must stay deterministic.
 */
import type { Doc, Para } from '../doc.ts';
import type { Finding, ProfileId, Severity } from '../types.ts';

export interface ForkTools {
  toPlain: (latex: string, macros?: Record<string, string>) => string;
  content: (plain: string) => Set<string>;
  jaccard: (a: Set<string>, b: Set<string>) => number;
  numberTokens: (latex: string, doc: Doc) => string[];
  cited: (latex: string) => boolean;
}
export interface ForkCtx {
  doc: Doc; profile: ProfileId; out: Finding[]; tools: ForkTools;
  emit: (p: Para | null, quote: string, detail?: string, opts?: { severity?: Severity; match?: string; confidence?: number }) => void;
}
export type ForkImpl = (c: ForkCtx) => void;

export const FORK_IMPLS: Record<string, ForkImpl> = {
  // NR-18: sentences of near-equal length and tidy parallel rhythm inside a paragraph.
  uniformRhythm() {},
  // NR-18: most paragraphs of a section open with a bold lead-in.
  boldLeadIns() {},
  // NR-19: "clause; clause" joins in prose (not in citations, math or code).
  semicolonJoins() {},
  // NR-20: "Claim: explanation" colon constructions used as a habit.
  colonClaims() {},
  // NR-21: "X, not Y" and "rather than" contrast frames used as a tic.
  contrastTic() {},
  // NR-22: narrator and signposting sentences that describe the text instead of the work.
  narratorSentences() {},
  // FW-18: text-only tables whose cells are prose phrases.
  proseTables() {},
  // NR-23: a count, group name, term or result used before the reader has met it.
  forwardReferences() {},
  // NR-24: prose that lists numbers instead of stating the conclusion they support.
  numbersWithoutClaim() {},
  // ST-12: jargon in the abstract or summary box before it is defined.
  summaryJargon() {},
  // ST-13: the central claim worded differently in the abstract, the end of the introduction and the conclusion.
  claimDrift() {},
};
