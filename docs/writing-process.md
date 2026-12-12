# Writing Process

[writing-philosophy.md](writing-philosophy.md) says what good paper prose is, and [writing-toolkit.md](writing-toolkit.md) checks a draft against it. This page is the order of work that produces such a draft: who writes, what is read before writing, and which reads happen after. It exists because drafts written without a method fail in the same five ways every time:

- **No exemplars.** The draft invents its own shapes (tables of prose, counted headings, a conclusion that recaps the method) because nobody looked at how strong papers in the same area write the same parts.
- **No backward read.** The writer reads front to back once and never checks, from the conclusion back, that every claim was set up and every promise delivered.
- **No new reader.** The writer knows the project, so terms, counts and results are used before the text introduces them, and the problem is never stated for someone who has not met it.
- **No hierarchy.** Every result the project produced gets its own subsection and figure, so a one-line validation check sits at the same level as the main finding, numbers repeat across sections and the paper reads like project documentation.
- **No prefix read.** The draft is only read whole, so an early section leans on a definition, tier name or symbol that only a later section or the appendix gives, and a reader who stops early cannot follow it.

Steps 1 to 2b prevent these, steps 4 to 9 catch what slips through. Each step names its output, so a step that was skipped is visible.

## The Steps

| Step | What Happens | Output |
| --- | --- | --- |
| 0. Freeze the Abstract | The author's abstract is the contract. It is not rewritten by any agent; a change to it is proposed to the author, never applied. | The frozen abstract. |
| 1. Exemplar Study | Read about 10 influential papers in the same area and genre before writing (template below), including the skeleton of each: its section and subsection tree and where it puts ablations, robustness and validation. | One exemplar note per paper, a summary of the shared moves and an exemplar skeleton table. |
| 2. Abstract Map | Split the abstract into its parts (background, bottleneck, usual fix, question, approach, scale, each finding, implication) and name the section and paragraph that delivers each part. | A table: abstract part, delivering section, status. |
| 2b. Hierarchy | Rank every result as primary, secondary, robustness or validation, or cut (template below), then draft the subsection tree from the ranking and the exemplar skeletons. Only primary claims get subsections. | A ranked list of results and the subsection tree. |
| 3. Write | Claude writes, starting from the text the author approved. Codex reviews and suggests; its suggestions are applied by the writer one by one, never as a wholesale rewrite. Gemini 4 only polishes sentences, through the enhancer gate ([ai-detection.md](ai-detection.md#enhancer)). | The draft. |
| 4. Backward Read | Read from the conclusion back to the introduction (template below). | A list of unset claims, unkept promises and orphan sections. |
| 4b. Prefix Read | For each section k, a reader sees only the text up to the end of section k and reports everything it depends on that only later text gives (template below). | Per prefix: each dependency on later text, with the sentence quoted. |
| 5. First-Time Readers | Three or four simulated readers with different backgrounds read front to back with no other context (template below). After the fixes, two fresh readers who never saw the earlier draft read it again. | Each reader's lost points, with the sentence that lost them. |
| 6. Five-Level Check and De-AI | Run the writing check (写作体检) at all five levels and the de-AI analyzer (in the focus view, or `scripts/deai-scan.mts` for the whole file; see [ai-detection.md](ai-detection.md#ai-trace-check)); diagnose with the model where a level needs a reader. | Findings by rule id, each fixed or answered. |
| 7. Repair Rounds | After any large reorganisation (sections moved, merged, added or removed), repeat steps 2 to 6 twice. A reorganisation checked only by the level score is not checked. | Two clean rounds. |
| 8. Detail Polish | Run [detail polish](detail-polish.md) and apply its findings by hand on the source; check the rendered PDF for float placement and table fit. | The polished source. |
| 9. Fidelity Check | Every number, citation, label and claim strength against the source of truth (results files, the approved draft). | A diff with no unexplained change. |
| 10. Sync | Commit the source to its repository and sync the same revision to the shared editor (for example Overleaf) in the same pass. | One revision everywhere. |

Every agent that reviews or fixes a draft gets the author's binding decisions verbatim (sections that must not come back, parts that must not be touched, tables that must not be invented), and step 7 checks each decision again. A reviewer's generic advice ("add a limitations paragraph") never overrides a decision the author has made.

## Step 1: Exemplar Study

Pick papers that readers in the target area know: award papers, widely cited papers and frontier-lab reports of the same genre (benchmark report, method paper, analysis paper, blog post). Mix older classics with recent ones. Record moves, not wording, and never copy sentences.

```text
You are studying how strong papers in <area> write, before we write a <genre> on <topic>.
For each paper below, read the abstract, the introduction, the first paragraph of each
results subsection and the conclusion, and record:

1. Abstract moves: the job of each sentence, in order (background, bottleneck, usual fix,
   open question, approach, scale, finding, implication). Note which sentence carries the
   first number.
2. Introduction moves: the job of each paragraph, where the gap is stated, where the
   method first appears, and whether it is introduced through its insight or its pipeline.
3. Contributions: how many, how they are named (noun phrase, verb phrase, numbered
   findings), and whether each points to a section.
4. Results order: main result first or setup first, how each subsection opens (question,
   claim or procedure), and how a table is introduced (claim with a pointer, or a pointer).
5. Conclusion: which abstract parts it repeats, in which order, and what it adds
   (implication, a named reader, open problems). Does it repeat the abstract's numbers?
6. Headings: grammar (noun phrase, claim sentence) and whether any uses a "Label: subtitle"
   or a counted form ("Three Lessons").
7. Tables: which tables appear in the main text and what kind of cells they hold.
8. Skeleton: the section and subsection tree with a word count per subsection. Mark where
   ablations, robustness checks and validation of the measurements go (own subsection,
   a paragraph inside the main result, one sentence with an appendix pointer, appendix only)
   and whether any main-text paragraph opens with a run-in label (\paragraph, bold lead).

Then summarise the moves that at least half of the papers share, and list where our draft
departs from them.

Papers: <list of about 10, with links>
```

The summary is the reference for steps 2b, 3 and 4: a structure the exemplars do not use needs a reason. Keep the skeletons as a table, one row per exemplar, so the draft's tree can be laid next to them:

| Exemplar | Results Subsections | Ablations | Validation of Measurements | Run-In Labels in Body |
| --- | --- | --- | --- | --- |
| Paper A | 3, one per claim | Paragraph in the main result, table in the appendix | One sentence in setup, appendix pointer | None |
| Paper B | 4 | Own subsection, last | Appendix only | Setup only |

## Step 2: Abstract Map

Each part of the frozen abstract must be delivered by the body, and each section of the body must serve a part of the abstract.

| Abstract Part | Delivering Section | Status |
| --- | --- | --- |
| Background: image datasets carry mislabeled examples | Introduction, paragraph 1 | Delivered |
| Finding 1: a disagreement filter removes most label errors | Results, first subsection | Delivered |
| Finding 2: the filter helps less on fine-grained classes | None | Missing: add an analysis or narrow the abstract (ask the author) |
| Implication for dataset curators | Conclusion, paragraph 2 | Delivered |

A missing row is a gap in the body, never a reason to edit the frozen abstract. A body section that serves no row is secondary (move it to an appendix or cut it) or a sign that the abstract misses a finding, which goes to the author.

## Step 2b: Hierarchy

The abstract map says which results the abstract needs; the hierarchy says how much space each result gets. Rank before writing, because a result that already has its own subsection, figure and macros is hard to demote later.

```text
Here are the frozen abstract, the exemplar skeleton table and every result the project
produced (one line each: what was measured, the number, where it is reported now).

Rank each result into exactly one class:
- PRIMARY: it is the evidence for a claim in the abstract. Gets a subsection.
- SECONDARY: it explains, qualifies or extends a primary result. Gets a paragraph inside
  the subsection of the primary result it serves; name that subsection.
- ROBUSTNESS/VALIDATION: it shows that a measurement or a result can be trusted (agreement,
  re-annotation, sanity check, seed variance, faulty-item audit). Gets one sentence where
  the measurement is first used, plus a pointer to the appendix.
- CUT: it serves no claim in the abstract. Name what is lost by cutting it.

Rules: at most one primary result per abstract finding; a validation result is never
primary, however much work it took; when in doubt, rank lower. Then draft the subsection
tree from the PRIMARY rows only, and compare it with the exemplar skeletons: say where
our tree has more subsections, more figures or more levels than the exemplars, and why.

Return: a table (result, class, home in the paper, one-line reason) and the subsection tree.
```

A subsection that holds fewer than about three sentences, or one validation number, means the ranking was skipped (FW-20). A number restated in more than two places of the main text, or a paragraph that only works with a label in front of it, is a sign that secondary material was written up as if it were primary (NR-8, PG-17).

## Step 4: Backward Read

```text
Read this paper from the end to the start: conclusion, then discussion, results, method,
setup, introduction, abstract. Do not read front to back first.

1. For each claim in the conclusion, find the result that supports it and quote the
   sentence or table cell. Report a claim with no support, or support weaker than the
   claim.
2. For each result subsection, find where the introduction or method made the reader
   expect it. Report a result that arrives unannounced.
3. For each term, symbol, count or named group in the results, find where it is first
   defined. Report any used before its definition or never defined.
4. For each promise in the introduction (contributions, questions, "we show that"), find
   the section that keeps it. Report a promise never kept.
5. Compare the conclusion with the abstract: the same central claim, the same numbers,
   the same strength, and the abstract's parts in the same order. Report every difference.

Return a list: location, problem, the sentence quoted.
```

## Step 4b: Prefix Read

A paper is read front to back and often abandoned early, so every prefix must stand alone. The test runs once per section: section k's reader sees the paper only up to the end of section k (for the abstract, only the abstract), with every later section and the appendix removed.

```text
You are reading the first part of a paper. You see it only up to the end of section <k>;
everything after it, including the appendix, is hidden and you cannot ask about it.
You have no other context about this project.

Read the visible text front to back. Report every place where understanding depends on
something the visible text does not give:
- a term, tier or group name, symbol or count used without a definition;
- a pointer to a later section or the appendix that stands in for a definition, reason
  or intuition ("defined in Section 6", "see Appendix B for why");
- a result, comparison or number whose meaning needs a setting not yet stated;
- a claim whose reason is promised for later.

For each: quote the sentence, say what is missing, and say whether a plain one-sentence
gist placed here would fix it. Then state in two sentences what the visible part of the
paper claims so far. Do not suggest rewrites of style.
```

Run the prompt for every k, each as a separate call that receives only its prefix. The step is executable: `scripts/prefix-read/prefixes.py <main.tex> <outdir>` cuts the prefixes (abstract alone, then up to the end of each main-text section, appendix never included, simple number macros resolved), and `scripts/prefix-read/prefix-read.workflow.js` runs one cold reader per prefix, a fixer, a second cut and a second read. It is mandatory after every round that changes prose, including rounds driven by other feedback, and before any rewrite is reported as done: a draft that was only read whole by its author has not passed this step. The abstract is read too, even when it is frozen; its issues go to the owner as proposals. A dependency that appears at prefix k is fixed at prefix k: the definition or its one-sentence gist moves to the first use, and the later section keeps only detail and evidence (FW-21, FW-19). The step passes when no prefix reports a dependency on later text.

## Step 5: First-Time Readers

Each reader is a separate model call with no project context: only the paper and the role. Choose three or four roles that together cover the audience, for example:

- **Adjacent-field researcher.** Knows machine learning well but not this subfield; stops at every term that is not defined.
- **Practitioner.** Builds systems and reads for what to do differently; stops where the implication is vague or the setting is missing.
- **Skeptical reviewer.** Knows the subfield; stops at claims stronger than the evidence and at missing baselines or alternatives.
- **Student.** Reads every sentence literally; stops where a sentence refers to something not yet introduced.

```text
You are a <role>. You have never seen this paper or heard of the project. Read it once,
front to back, as a reader would, and do not skip ahead.

Each time you are lost, confused or unconvinced, stop and record:
- the sentence, quoted exactly;
- what you did not know at that point (a term, a count, a result, a reason, the problem
  itself);
- whether the text explained it later, and where.

After the introduction, write in two sentences what problem the paper solves and why it
is hard, in your own words. After the whole paper, write its central claim in one
sentence. Do not suggest rewrites; only report where you were lost.
```

The writer compares each reader's two summaries with the frozen abstract: a summary that misses the problem or the claim marks the place where the text failed. After the fixes, run two fresh readers with roles of their choosing, and repeat until neither reports a sentence that uses something before the text introduces it.

## What the Writing Check Catches

Some failures of these steps are visible in the text, and the five-level toolkit flags them:

| Failure | Rule | Detection |
| --- | --- | --- |
| A term, count or group used before the text introduces it | NR-23, WD-3 | Code |
| Jargon in the abstract that only the body defines | ST-12 | Code |
| The introduction sends the reader to a later section for a definition or reason it never gives | FW-19 | Code |
| A roadmap paragraph that names sections without findings | IN10 | Code |
| A results paragraph that lists numbers without saying what they show | NR-24 | Code |
| A table made the subject, or its encoding walked through in prose | EX6, PG-16 | Code |
| A paragraph that opens on a pointer, announcement or procedure | PG-1 | Code |
| The central claim worded differently in abstract, introduction and conclusion | ST-13, N1 | Code and model |
| A headline claim with no supporting result | ST-4 | Code and model |
| A result the introduction never promised, or a promise never tested | EX18, FW-9 | Code |
| A later section or the appendix holds the first definition of something an earlier section uses | FW-21, NR-23 | Code |
| A subsection of fewer than three sentences, or one validation number | FW-20 | Code |
| Labelled paragraphs (\paragraph, bold or pilcrow leads) in a paper body | PG-17 | Code |
| The same number macro stated more than twice in the main text | NR-8 | Code |

Others need a reader and stay manual: whether the structure matches the exemplars (step 1), whether each abstract part has a home (step 2), whether each result sits at the level its rank allows (step 2b), whether the problem is stated for someone who has not met it, and whether the conclusion repeats the abstract's parts in order rather than only its claim. Steps 4, 4b and 5 are those checks.
