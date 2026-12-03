# Writing Toolkit

The focus view checks a paper at five levels, from the largest unit to the smallest. Each rule lives at exactly one level, and the same rule ids are used by the code detectors, the model diagnosis, the multi-version rewrite and the writing check panel (写作体检).

| Level | Chinese | What It Judges |
| --- | --- | --- |
| `story` | 故事 | The one central claim: problem, gap, idea, evidence and implication; the same claim in title, abstract, last introduction paragraph and conclusion; claims sized to evidence. |
| `framework` | 框架 | What each section is for and what belongs where: mechanism in the method, every concrete setting in the setup, findings in the results, reference material in the appendix; section proportions by paper type; each subject and each number in one place; headings and floats. |
| `paragraph` | 段落 | One point per paragraph, a first sentence that states it, a last sentence that lands it, transitions, length. |
| `narration` | 叙述 | How sentences follow each other and at what altitude: given-to-new order, register (report, not engineering documentation or marketing), mechanism rather than inventory, numbers presented once and interpreted, and the narrative habits of generated text (contrast framing, staged reveals, signposting, summary closers). |
| `wording` | 用词 | Word choice: one name per concept, plain verbs, calibrated hedges and boosters, "significant" only with a test, acronyms, spelling variety. The de-AI lexicon and rules in `src/web/focus/deai/` belong to this level and are referenced, not copied. |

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

- `applies_to` lists the section roles a rule is written for (`abstract`, `intro`, `method`, `setup`, `results`, `discussion`, `limitations`, `related`, `conclusion`, `any`). Roles come from section titles (`src/web/focus/levels/doc.ts`, `roleOf`); an unnamed section between the introduction and the results counts as the method.
- `section_profiles` (framework only) holds the measured section shares of reference papers per paper type. The panel offers two profiles: technical report (`benchmark-report`) and conference paper (`award-paper`).
- `deai_partition` (wording only) assigns every entry of the de-AI rules to the level that owns it; the de-AI files stay where they are.
- The rules of the former `craft.json` keep their ids. Old N5 was split: framework keeps N5 ("each subject in one place") and wording has WD-19 ("one name per concept").
- Examples (`bad`, `good`) are synthetic. Evidence quotes are at most 25 words from public arXiv papers, with the arXiv id.

## Detectors

A detector has a `kind`:

- `regex`, `metric` and `structural` detectors run in code on every paper (`src/web/focus/levels/engine.ts`). A declarative `run` spec drives the generic runner; detectors that need more logic name an `impl` function in `engine.ts`.
- `model` detectors are not run automatically. Their `spec` text is given to the model as a checklist when a level is diagnosed.

The paper is read from the abstract to the appendix or bibliography, with `\input` files inlined, comments removed and floats kept apart (`buildDoc` in `doc.ts`). Paragraphs carry the focus view's keys, so a finding can jump to its paragraph. Sentences are split on the LaTeX source (outside braces and math, at `\item`), and each sentence also has a plain-text form with number macros resolved.

A `run` spec has these fields (one spec or a list of specs):

| Field | Meaning |
| --- | --- |
| `unit` | `sentence`, `first` (first sentence of a paragraph, after a run-in head), `last`, `paragraph`, `lead` (first sentence of a section), `heading`. |
| `on` | `plain` (default) or `latex` (use for patterns on `\cref`, `\cite` and other commands). |
| `match`, `flags` | A JavaScript regular expression; flags default to `i`. |
| `deai` | Ids of de-AI rules whose patterns are reused. |
| `also`, `unless`, `unless_prev` | The unit must also match; the unit must not match; the previous sentence must not match. |
| `sections`, `skip`, `skip_title` | Roles to include or exclude; a regular expression on the section and subsection title to exclude. |
| `group`, `min` | `group: "section"` reports hits only when a top-level section has at least `min` of them. |

`problem_zh` and `fix_zh` are the Chinese texts shown with a finding; `{detail}` is replaced by what the detector measured.

Each finding has the shape `{ level, rule_id, detector, severity, quote, match?, paragraph?, section, problem_zh, fix_zh }`. A level's score (0-100) costs each rule its severity weight (high 3, medium 2, low 1) per finding, counting at most five findings per rule, against the paper's length.

## In the Focus View

- **写作体检** in the header opens the check: one tab per level with its score, its principles and the code findings grouped by rule, each with a jump to its paragraph. The story tab compares the claim in title, abstract, introduction and conclusion; the framework tab charts section proportions against the chosen paper type, with total length and float count.
- **模型诊断这一层(全文)** on the story and framework tabs sends that level's diagnose prompt, rules, model checks and code findings with a condensed paper (story: title, abstract, introduction, conclusion; framework: outline, section leads and shares) to the selected agent.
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
3. Add a detector. Prefer a `run` spec; write an `impl` in `engine.ts` only when the check needs structure (sections, floats, references, pairs of paragraphs). If only a reader can decide, use `kind: "model"` and describe the check in `spec`.
4. Name the false positives you know in `false_positives`, and run the check once on a real paper to see that its findings are worth reading.
5. If the rule changes what a rewrite should do, update the level's `rewrite_prompt`.
