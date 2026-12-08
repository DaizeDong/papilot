# Writing Process

[writing-philosophy.md](writing-philosophy.md) says what good paper prose is, and [writing-toolkit.md](writing-toolkit.md) checks a draft against it. This page is the order of work that produces such a draft: who writes, what is read before writing, and which reads happen after. It exists because drafts written without a method fail in the same three ways every time:

- **No exemplars.** The draft invents its own shapes (tables of prose, counted headings, a conclusion that recaps the method) because nobody looked at how strong papers in the same area write the same parts.
- **No backward read.** The writer reads front to back once and never checks, from the conclusion back, that every claim was set up and every promise delivered.
- **No new reader.** The writer knows the project, so terms, counts and results are used before the text introduces them, and the problem is never stated for someone who has not met it.

Steps 1 to 4 prevent these, steps 5 to 9 catch what slips through. Each step names its output, so a step that was skipped is visible.

## The Steps

| Step | What Happens | Output |
| --- | --- | --- |
| 0. Freeze the Abstract | The author's abstract is the contract. It is not rewritten by any agent; a change to it is proposed to the author, never applied. | The frozen abstract. |
| 1. Exemplar Study | Read about 10 influential papers in the same area and genre before writing (template below). | One exemplar note per paper and a summary of the shared moves. |
| 2. Abstract Map | Split the abstract into its parts (background, bottleneck, usual fix, question, approach, scale, each finding, implication) and name the section and paragraph that delivers each part. | A table: abstract part, delivering section, status. |
| 3. Write | Claude writes, starting from the text the author approved. Codex reviews and suggests; its suggestions are applied by the writer one by one, never as a wholesale rewrite. Gemini 4 only polishes sentences, through the enhancer gate ([ai-detection.md](ai-detection.md#enhancer)). | The draft. |
| 4. Backward Read | Read from the conclusion back to the introduction (template below). | A list of unset claims, unkept promises and orphan sections. |
| 5. First-Time Readers | Three or four simulated readers with different backgrounds read front to back with no other context (template below). After the fixes, two fresh readers who never saw the earlier draft read it again. | Each reader's lost points, with the sentence that lost them. |
| 6. Five-Level Check and De-AI | Run the writing check (写作体检) at all five levels and the de-AI analyzer; diagnose with the model where a level needs a reader. | Findings by rule id, each fixed or answered. |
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

Then summarise the moves that at least half of the papers share, and list where our draft
departs from them.

Papers: <list of about 10, with links>
```

The summary is the reference for steps 3 and 4: a structure the exemplars do not use needs a reason.

## Step 2: Abstract Map

Each part of the frozen abstract must be delivered by the body, and each section of the body must serve a part of the abstract.

| Abstract Part | Delivering Section | Status |
| --- | --- | --- |
| Background: image datasets carry mislabeled examples | Introduction, paragraph 1 | Delivered |
| Finding 1: a disagreement filter removes most label errors | Results, first subsection | Delivered |
| Finding 2: the filter helps less on fine-grained classes | None | Missing: add an analysis or narrow the abstract (ask the author) |
| Implication for dataset curators | Conclusion, paragraph 2 | Delivered |

A missing row is a gap in the body, never a reason to edit the frozen abstract. A body section that serves no row is secondary (move it to an appendix or cut it) or a sign that the abstract misses a finding, which goes to the author.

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

Others need a reader and stay manual: whether the structure matches the exemplars (step 1), whether each abstract part has a home (step 2), whether the problem is stated for someone who has not met it, and whether the conclusion repeats the abstract's parts in order rather than only its claim. Steps 4 and 5 are those checks.
