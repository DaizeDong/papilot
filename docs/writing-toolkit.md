# Writing Toolkit

The focus view checks a paper at five levels, from the largest unit to the smallest. Each rule lives at exactly one level, and the same rule ids are used by the code detectors, the model diagnosis, the multi-version rewrite and the writing check panel (写作体检).

| Level | Chinese | What It Judges |
| --- | --- | --- |
| `story` | 故事 | The one central claim: problem, gap, idea, evidence and implication; the same claim in title, abstract, last introduction paragraph and conclusion; claims sized to evidence. |
| `framework` | 框架 | What each section is for and what belongs where: mechanism in the method, every concrete setting in the setup, findings in the results, reference material in the appendix; section proportions by paper type; each subject and each number in one place; headings and floats. |
| `paragraph` | 段落 | One point per paragraph, a first sentence that states it, a last sentence that lands it, transitions, length. |
| `narration` | 叙述 | How sentences follow each other and at what altitude: given-to-new order, register (report, not engineering documentation or marketing), mechanism rather than inventory, numbers presented once and interpreted, and the narrative habits of generated text (contrast framing, staged reveals, signposting, summary closers). |
| `wording` | 用词 | Word choice: one name per concept, plain verbs, calibrated hedges and boosters, "significant" only with a test, acronyms, spelling variety. The de-AI lexicon, rules and rare-word check in `src/web/focus/deai/` ([ai-detection.md](ai-detection.md#ai-trace-check)) belong to this level and are referenced, not copied. |

## Altitude

Every section of a paper has an altitude, and most of what reads as machine-written in a draft is text at the wrong one. The abstract and introduction speak at the concept level: the problem, the insight that makes the idea work, the headline evidence and what it means. The method speaks at the mechanism level, through general abstractions (task, solution, verifier, environment, reference) and what each part is for. The experimental setup is the first place where the artifacts of one instantiation appear (patches, repositories, containers, file formats, tool and model names, costs), and it maps each abstraction to its concrete form once. Results report findings with their numbers; the discussion says what they change.

Three rules carry this, and the rewrite prompts carry it too:

- **FW-15, each section speaks at its altitude** (framework). A code detector flags engineering vocabulary in the abstract, introduction and method.
- **AB10, the abstract carries the concept and its headline evidence** (story). A code detector flags cost and upkeep sentences in the abstract.
- **IN15, introduce the method through its insight** (story). The model diagnosis checks that the paragraph presenting the method opens with the observation that makes it work instead of walking through the pipeline.

**NR-17, the authors narrate their own work in the first person** (narration) belongs with these: what the authors did, decided and observed is told as "We ..." in the active voice, and a code detector flags author actions written in the passive voice. The narration and framework rewrite prompts ask for the same.

Every passage rewrite and diagnosis prompt states the altitude of the passage's section (`ALTITUDE` in `style/method.ts`), and the framework rewrite prompt lifts low-altitude words before it moves anything.

## Data File

All rules live in `src/web/focus/style/levels.json`:

```json
{
  "_about": { "title": "...", "note": "...", "levels": ["story", "framework", "paragraph", "narration", "wording"] },
  "levels": [
    {
      "id": "framework", "name": "Framework", "name_zh": "框架",
      "principles_zh": "...",
      "rules": [ { "id": "FW-1", "level": "framework", "applies_to": ["method"], "title": "...", "name_zh": "...",
                   "rule": "...", "check": "...", "bad": "...", "good": "...", "evidence": [ { "paper": "2601.11868", "quote": "...", "note": "..." } ],
                   "source": ["..."], "severity": "high" } ],
      "detectors": [ { "id": "FW-D1", "rule_id": "FW-1", "kind": "structural", "spec": "...", "threshold": "...", "false_positives": "...",
                       "impl": "methodSettings", "scope": "document", "problem_zh": "...", "fix_zh": "..." } ],
      "diagnose_prompt": "...", "rewrite_prompt": "...",
      "section_profiles": { "types": { "benchmark-report": { "ranges": { "method": [24.2, 36.9] }, "total_chars": [22959, 30541] } } }
    }
  ]
}
```

- `applies_to` lists the section roles a rule is written for (`abstract`, `intro`, `method`, `setup`, `results`, `discussion`, `limitations`, `related`, `conclusion`, `any`). Roles come from section titles (`src/web/focus/levels/doc.ts`, `roleOf`); an unnamed section between the introduction and the setup counts as the method, and one after the setup counts as results until limitations, discussion or the conclusion begin. Checks that need to know a section really reports results (run-in heads, promised results subsections) use only sections whose title says so.
- A paragraph in a TL;DR or Key Takeaways box has the role `summary`: it is not an abstract, and the abstract-shape rules do not apply to it. FAQ answers (a bold question as run-in head under an FAQ heading) are recap blocks, where repetition is the point.
- `section_profiles` (framework only) holds the measured section shares of reference papers per paper type. The panel judges a document by genre: technical report (`benchmark-report`), conference paper (`award-paper`) or blog / essay (`blog`, no section ranges and no length cap). The benchmark reports' section ranges, length cap and float budget apply to a technical report only in a benchmark context (`benchmarkContext` in `engine.ts`: a benchmark, leaderboard or test suite named in the title or summary, or the word used at least five times); other technical reports have no length bounds. **自动识别** (the default) reads the genre off the document (`detectGenre` in `doc.ts`): an abstract environment, a TL;DR or Key Takeaways box, question headings, a venue style in the preamble, a report self-reference and a Related Work section; the author can pick a genre instead.
- `deai_partition` (wording only) assigns every entry of the de-AI rules to the level that owns it; the de-AI files stay where they are.
- The rules of the former `craft.json` keep their ids. Old N5 was split: framework keeps N5 ("each subject in one place") and wording has WD-19 ("one name per concept").
- Examples (`bad`, `good`) are synthetic. Evidence quotes are at most 25 words from public arXiv papers, with the arXiv id.

## Detectors

A detector has a `kind`:

- `regex`, `metric` and `structural` detectors run in code on every paper (`src/web/focus/levels/engine.ts`). A declarative `run` spec drives the generic runner; detectors that need more logic name an `impl` function in `engine.ts`.
- `model` detectors are not run automatically. Their `spec` text is given to the model as a checklist when a level is diagnosed.
- Every code detector carries `fp_impl`: how the false positives listed in `false_positives` are handled in code, and what is left to a reader. A detector whose exemptions only a reader can apply runs at low `severity` or lower `confidence`, or moves to `kind: "model"`. `config` holds detector settings such as the synonym classes of WD-19 and the field-wide acronym whitelist of WD-4 and PA11; `genres` limits a detector to some genres.

The paper is read from the abstract (or the untitled opening of a post) to the appendix or bibliography, with `\input` files inlined, comments removed and floats kept apart (`buildDoc` in `doc.ts`). Paragraphs carry the focus view's keys, so a finding can jump to its paragraph. Sentences are split on the LaTeX source (outside braces and math, at `\item`), and each sentence also has a plain-text form with number macros resolved.

LaTeX converted from Markdown is read as its author wrote it: `{[}3, 4{]}` is a citation; display math set as its own block joins the paragraph it belongs to (and the text after it when that starts in lower case); a reading guide after a figure (`\emph{How to read:} ...`) is part of that figure's caption; a bold lead ending in punctuation (`\textbf{Training Details.} ...`) is a run-in head; a reference list typed as a section ends the body. Numbers are counted as reported values only: citations, labels (`N = 16`, Section 5, layer 4), model versions and formula content are left out, and a range ("0.4 to 0.6") is one value where a rule asks for distinct claims.

A `run` spec has these fields (one spec or a list of specs):

| Field | Meaning |
| --- | --- |
| `unit` | `sentence`, `first` (first sentence of a paragraph, after a run-in head), `last`, `paragraph`, `lead` (first sentence of a section), `heading`. |
| `on` | `plain` (default) or `latex` (use for patterns on `\cref`, `\cite` and other commands). |
| `match`, `flags` | A JavaScript regular expression; flags default to `i`. |
| `deai` | Ids of de-AI rules whose patterns are reused. |
| `also`, `unless`, `unless_prev` | The unit must also match; the unit must not match; the previous sentence must not match. |
| `unless_latex` | The unit's LaTeX (citations and math visible) must not match. |
| `low_if` | A hit whose unit also matches is reported at low severity. |
| `skip_cited`, `skip_recap`, `skip_roadmap` | Skip units with a citation (statements about cited work), recap blocks (TL;DR, Key Takeaways, FAQ answers), and the introduction's roadmap paragraph. |
| `sections`, `skip`, `skip_title` | Roles to include or exclude; a regular expression on the section and subsection title to exclude. |
| `genres` | Genres the spec runs in. |
| `group`, `min` | `group: "section"` reports hits only when a top-level section has at least `min` of them. |

`problem_zh` and `fix_zh` are the Chinese texts shown with a finding; `{detail}` is replaced by what the detector measured. A hit inside quotation marks, and code in `\texttt`, is never matched.

Each finding has the shape `{ level, rule_id, detector, severity, quote, match?, paragraph?, section, problem_zh, fix_zh, confidence?, cap? }`. A level's score (0-100) costs each finding its severity weight (high 3, medium 2, low 1) times its detector's confidence, caps each rule at 6 (two high findings) so one noisy rule cannot sink a level, and sets the total against the paper's length: `100 * exp(-penalty / (30 + 10 * max(1, words / 1500)))`. A finding below confidence 0.6 is a candidate for a reader (bridge gaps, the ST-4 claim trace, the ST-6 spine check) and costs nothing. A finding with `cap` holds the level score at or below it: a missing required section caps its level at 75, so it costs at least as much as a cluster of high-severity findings.

The code score only sees what the detectors see. After a model diagnosis of a level, the panel also shows **含模型诊断**: the same score with the model findings folded in, each rule counted once at its severity times 0.6 (`scoreWithModel` and `MODEL_CONFIDENCE` in `engine.ts`; a model diagnosis has false positives of its own), skipping model findings that repeat a code finding of the same rule on the same text.

Absence is reported, not read as a pass: ST-D33 reports a missing abstract, introduction or conclusion (a blog: a missing closing section), each with its own message, and EX20 a missing limitations section. A recognised TL;DR or Key Takeaways box counts as the abstract in every genre.

Three story checks trace the headline numbers: ST-D34 compares numbers in the title and figure titles with the summary's numbers (a single value inside a summary range, with no model or aggregate named, does not trace); ST-D35 reports a summary range over a population (nine models, every model) whose two ends come from different table rows or sentences when the text declares a second sample base (a smaller cohort, not directly comparable, a count in a different unit); ST-D36 reports a sentence that states as settled what a caption, reading guide or FAQ answer calls still running. Claims stronger than their evidence and missing premises (a condition such as a sampling temperature that the headline claim depends on) need a reader; every level's diagnose prompt asks for them explicitly, and the story and narration prompts also ask for pending analyses stated as conclusions.

## Fork Detectors

Eighteen rules of this fork, and one extra detector of NR-8, catch habits of generated prose that word lists miss. They follow the six principles in [writing-philosophy.md](writing-philosophy.md), which every rule, threshold and exemption must be justified by. Their `impl` functions live in `src/web/focus/levels/fork/detectors.ts` (`FORK_IMPLS`), which `engine.ts` registers next to its own, so the upstream engine stays close to upstream.

| Rule | Level | Detector | What It Flags |
| --- | --- | --- | --- |
| NR-18 | narration | `uniformRhythm`, `boldLeadIns` | A paragraph of four or more sentences of nearly equal length; a section where most paragraphs open with a bold lead-in (setup, appendix and FAQ sections are exempt). |
| NR-19 | narration | `semicolonJoins` | "clause; clause" joins in prose. Semicolons in citations, math, code, lists and comma-laden series are ignored. Low severity. |
| NR-20 | narration | `colonClaims` | "Claim: explanation" sentences and staged reveals ("The reason is simple: ..."). Colons that open a list, a quotation, a ratio or a time are ignored. |
| NR-21 | narration | `contrastTic` | Two or more "X, not Y", "not X but Y", "rather than" or "instead of" frames in a paragraph, or three in a section. A single contrast is left to NR-10. |
| NR-22 | narration | `narratorSentences` | Short sentences about the text or that tease a finding without stating it ("This section separates the two.", "Two results stand out."). The roadmap paragraph is exempt. |
| FW-18 | framework | `proseTables` | A table with at least four body cells, half or more of them are phrases of three or more words without a number. |
| NR-23 | narration | `forwardReferences` | A counted group ("across the twelve datasets"), a pointer to later material ("the oracle at the end of this section") or a term used before the text introduces or defines it. A term explained where it is first used counts as introduced. |
| FW-19 | framework | regex `run` spec (`FW-19.D1`) | An abstract or introduction sentence that sends the reader to a later section or the appendix for a definition, reason or intuition it never gives itself ("which we define in Section 3", "see Section 5 for why"). A sentence that carries the gist (an "as a ..." definition, a because clause) and the roadmap paragraph pass. |
| NR-24 | narration | `numbersWithoutClaim` | Sentences or paragraphs that list many numbers with no sentence saying what they show; a conclusion paragraph with four or more numbers. Setup sections are exempt. |
| ST-12 | story | `summaryJargon` | A term or symbol the body defines (`we define`, `we call`, `\emph{}` with a definition cue, `we denote by $x$`) that the abstract or TL;DR uses without explaining it. |
| ST-13 | story | `claimDrift` | The central claim stated with different numbers, a different subject or a different strength in the abstract, the end of the introduction and the conclusion. |
| NR-25 | narration | `parentheticalAsides` | Sentences and captions with two or more parenthetical asides, or paragraphs where most sentences carry one. Citations, references, units, math, member lists, abbreviation definitions and glosses that say what a symbol or term is (its meaning, index or unit) are ignored; an aside counts when it steps out of the sentence with a clause, a hedge or a long side phrase. |
| NR-26 | narration | `registerDrift` | Two or more sentences in a paragraph or section that open in formal register and slide into casual speech. Not implemented yet. |
| NR-27 | narration | `statBoilerplate` | The same statistics phrase ("95% CI") repeated in three or more captions or most result sentences beyond one statement of the convention. Each phrase kind (confidence intervals, mean plus or minus a dispersion, averages over seeds or runs, significance thresholds, error-bar notes) is matched by its shape, so the level, the dispersion name and the seed count may vary. |
| NR-28 | narration | `repeatedSkeleton` | One sentence skeleton (", so", ", which", ", while", "not only ... but", "By doing X, we", "This means", a sentence-initial "Thus" or "In other words") that recurs several times in a document at a rate per 1,000 words well above its rate in real human papers. One table drives all of them: four or more uses and a rate above a threshold calibrated on three 2019 arXiv papers; other senses of the same words (so that, so far, which of, while as during, a list-closing "and these") are not counted. |
| PG-17 | paragraph | `runinLabels` | In a paper (not a blog), labelled paragraphs of three or more sentences (`\paragraph{}`, a bold lead) in the introduction, method, results, discussion, limitations or conclusion, once per section; any pilcrow used as a label or pointer (high). Setup, related work, back matter and one- or two-sentence definition items keep their labels. |
| FW-20 | framework | `thinSubsections` | A subsection with fewer than three sentences of prose, or a validation check (agreement, audit, sanity, faulty items) of at most six sentences that reports one number: it belongs in one sentence with an appendix pointer. Medium in results and discussion, low elsewhere. |
| FW-21 | framework | `laterDefinitions` | A sentence after the introduction that defers a definition or reason to a `\ref` whose label sits in a later section or outside the main text (the appendix), unless it gives the gist; a symbol defined with "we denote ... by $x$" that an earlier section already uses. |
| NR-8 | narration | `macroOveruse` (`NR-8.D3`) | A number macro used more than twice in the main text, abstract and conclusion included (three is low, four or more medium). Integer counts that the setup states are identifiers and skipped. |

Every passage rewrite and diagnosis prompt lists these rules with the others of their level, so the model checks them as well.

`evals/writing-toolkit/` holds a synthetic eval set for these detectors: positive cases for each failure class and human-style control documents, all invented for the eval. `python -m pytest evals/writing-toolkit` runs it. A positive case that a detector misses is reported as xfail. A control fails when it draws more findings of these rules than it did when the set was frozen, and is reported as xfail by `test_control_quiet` while it draws any. Cases follow the philosophy: a single semicolon or a single claim colon is a control, not a positive (principle 5), and the `vis_*` to `vis5_*` cases were generated from the philosophy and the rule definitions alone; the `vis4_*` controls use parentheses the philosophy exempts (glosses of a term or symbol, abbreviation definitions and lists, units and references, math), and the `vis5_*` controls use connectors at human rates or in other senses (so that, so far, which of, while as during). `python evals/writing-toolkit/score.py evals/writing-toolkit/cases.json` prints recall per class and the share of flagged controls. It needs `npm install` in the checkout (a git worktree borrows the main checkout's `node_modules`).

## In the Focus View

- **写作体检** in the header opens the check: one tab per level with its score, its principles and the code findings grouped by rule, each with a jump to its paragraph. The story tab compares the claim in title, abstract, introduction and conclusion; the framework tab charts section proportions against the chosen genre (no ranges for a blog), with total length and float count. **文体** picks the genre; **自动识别** shows what it detected and why.
- **模型诊断这一层(全文)** on every tab sends that level's diagnose prompt, rules, model checks and code findings with the paper (`paperParts` and `paperPrompt` in `style/method.ts`): story reads the title, abstract or summary box, introduction and conclusion first and then the main text with figure captions; framework reads the outline, section leads, shares and captions; paragraph, narration and wording read the main text paragraph by paragraph. **用** picks who runs it: a Gemini 4 model of the Papilot Writer is the default when one is listed, then Claude (the agent `PAPILOT_CLAUDE_BIN` points to). A Gemini 3.x model is never used. When the Gemini 4 call fails (429, 503, or an answer from a model other than Gemini 4), the same diagnosis reruns with Claude and the result names the model that actually ran.
- In the selection bar, **目标层级** picks the level for **按范文诊断** (the level's diagnose prompt and rules) and **多版本改写** (the level's rewrite prompt leads the instruction). With all levels, the diagnosis uses every level's rules for the passage's sections. The paper brief and the exemplars are used as before.
- Each version card shows the code findings of the original and of the version at the targeted level, and names the rules the version breaks more often.

## Checking a Rewrite

`levelViolations(text, ctx)` in `src/web/focus/levels/index.ts` runs the paragraph-scope code detectors on a LaTeX passage and returns its findings. A module that rewrites text compares the findings before and after:

```ts
import { levelViolations } from './levels/index.ts';

const before = await levelViolations(original, { section: 'Results' });
const after = await levelViolations(rewrite, { section: 'Results' });
const added = after.filter(f => after.filter(g => g.rule_id === f.rule_id).length > before.filter(g => g.rule_id === f.rule_id).length);
```

- `ctx.section` is the section title the passage sits in; it decides which section-scoped detectors apply. Without it, only detectors that apply everywhere run.
- `ctx.macros` maps number macros to their values, so a macro counts as a number.
- Whole-paper checks (claim consistency, proportions, number homes, acronyms, name forms) need the whole document and are skipped. Model detectors never run here.
- The call is deterministic and makes no network request; the first call loads the data files.

## Adding a Rule

1. Pick the one level the rule belongs to. If a problem crosses levels, the rule lives where it is decided and the other level mentions it in its prompt.
2. Add the rule to that level's `rules` with a new id (`ST-`, `FW-`, `PG-`, `NR-`, `WD-` plus a number), `applies_to`, a checkable `check`, a synthetic bad/good pair and a severity.
3. Add a detector. Prefer a `run` spec; write an `impl` in `engine.ts` (or, for a rule this fork adds, in `fork/detectors.ts`) only when the check needs structure (sections, floats, references, pairs of paragraphs). If only a reader can decide, use `kind: "model"` and describe the check in `spec`.
4. Name the false positives you know in `false_positives`, and run the check once on a real paper to see that its findings are worth reading.
5. If the rule changes what a rewrite should do, update the level's `rewrite_prompt`.
