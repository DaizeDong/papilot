# Writing Philosophy

The fork's writing toolkit (detectors, rules, rewrite prompts and their evals) follows six principles. Each one is short enough to hold in mind while reading a rule. A rule, a threshold or an exemption belongs in the toolkit only if one of these principles justifies it; a change that makes an eval pass without serving a principle is overfitting and is rejected.

## The Six Principles

1. **Write for a First-Time Reader Who Reads Front to Back.** Nothing is used before the text introduces it: a count ("the twelve datasets"), a group name, a term, a symbol or a result. A term explained where it first appears counts as introduced, and a roadmap that names later sections is fine.

2. **Lead with the Conclusion, and Let Numbers Serve as Evidence.** A paragraph says what was found and then shows the numbers that support it. A run of numbers with no sentence saying what they show, or a finding held back behind a staged reveal, makes the reader do the author's work.

3. **Machine Flavor Lives in Shape, Not in Single Words.** What makes prose read as generated is its structure: sentences of the same length, "claim: explanation" colons, "X, not Y" contrasts, sentences that narrate the text instead of stating the work, prose packed into tables, every paragraph opening with a bold lead-in, sentences and captions stacked with parenthetical asides, a sentence that opens in formal register and slides into casual speech, the same statistics phrase ("95% CI") repeated in every caption, and one sentence skeleton ("clause, so consequence", ", which ...", "This means ...", a sentence-initial "Thus") recurring far more often than careful human writers use it. A single word is weak evidence; a repeated shape is strong evidence.

4. **One Central Claim, Worded the Same Way Wherever It Appears.** The abstract, the end of the introduction and the conclusion state the same claim, with the same numbers, the same subject and the same strength. A reader who meets two versions does not know which one the paper stands behind.

5. **Human Writing Varies, so Judge Density and Context, Never One Occurrence.** Careful authors use an occasional semicolon, colon, contrast, parenthetical aside or plain spoken phrase, state a statistics convention once in the setup, and join clauses with ", so" or ", which" now and then. A connector or frame is a habit only when the same one recurs several times in a document at a rate well above its rate in real human papers. A style habit is flagged only when it recurs or clusters; a single instance is flagged only when it misleads the reader on its own (a forward reference, a drifted claim). Math, citations, code, quotations, lists and definitions are never flagged.

6. **A Detector Earns Its Place Only If It Would Help a Human Editor.** Every finding should point to text a careful editor would agree to change, with a quote they can find. Silence on careful human prose matters as much as catching generated prose: a detector that fires on good writing is worse than no detector.

## Judging a Change

- Name the principle a rule or threshold serves. If the only reason is a test case, the change is rejected.
- Evals measure the principles; they do not define them. Positive and control cases are written from the principles and the rule's definition, not from a detector's past misses, and a final held-out set is never used to fix anything.
- A density threshold for a common construction is calibrated on real human papers: its rate per 1,000 words there is the baseline, and the threshold sits well above it.
- Real human papers are the false-positive control for principles 5 and 6. Findings per 1,000 words on them must not rise beyond a bound fixed before a change is measured.

The rules themselves live in `src/web/focus/style/levels.json` and are described in [writing-toolkit.md](writing-toolkit.md). The order of work that applies these principles to a draft (exemplar study, abstract map, backward read, first-time readers) is in [writing-process.md](writing-process.md).
