# Detail Polish

Detail polish is the last pass over a finished paper or post. It does not judge the argument or the prose style; it catches the small things a careful reader notices on the page: a color named in a caption but printed in black, "bold" written about a table that never says what bold means, a hyphen where a minus belongs, a table with three precisions in one column, a heading in the wrong case, a figure placed two sections before anyone mentions it.

The module reads LaTeX, Markdown or HTML source, reports findings by rule id with line numbers, writes a fixed copy for the rules it can repair without changing meaning, and lists the rules that need the compiled PDF, the plot scripts or a person, with the places to look. The 145 rules (DP-01 to DP-145) were collected from award papers, frontier-lab reports and long-form technical posts; [detail-polish-exemplars.md](detail-polish-exemplars.md) lists them with links.

## How to Call It

From the repository root, with Node 22:

```sh
node --import tsx scripts/detail-polish.mts paper.tex
node --import tsx scripts/detail-polish.mts post.md --colors colors.json --glossary names.json --fix --out report.md
```

| Option | What it does |
|---|---|
| `--colors colors.json` | Maps a color word to the color it should be printed in: `{ "red": "#D62728", "light blue": "#9ECAE1" }`. A value can also be a LaTeX color name or a CSS color. Without a map, color words are only reported. |
| `--glossary names.json` | The canonical spelling of model, method and term names: `["DeepSeek-V3", "KV cache"]`, or `{ "KV cache": ["KV-Cache", "kv-cache"] }` to list known variants. Variants that differ only in hyphens, spaces or case are found without listing them. Variants are reported with the canonical spelling as a suggestion; they are never rewritten. |
| `--case title\|sentence\|majority` | House rule for headings, table header labels and bold caption leads. Default `title` (Chicago Title Case). `majority` follows what most of the document already does. |
| `--log paper.log` | Compiler log for unresolved references and overfull lines. For a `.tex` input, a `.log` beside it is read automatically. |
| `--fix` | Writes `<name>.polished.<ext>` next to the input with the fixes that cannot change meaning applied (see [When --fix Applies a Fix](#when---fix-applies-a-fix)). The input itself is never changed. |
| `--out report.md` | Writes a Markdown report: findings grouped by rule, then the checklist. |

The terminal output is one line per finding: `line:col rule-id [fix] message`. `[fix]` means the finding has a safe fix; with `--fix` it reads `[fixed]` once applied. `[suggest]` means the finding carries an edit that could change meaning; the edit is printed after the message and never applied. Fixes are applied as groups per finding; when two fixes touch the same text, the one from the earlier pass wins and the other is left for the next run.

In code, `polish(source, format, options, applyFixes)` from `src/web/focus/polish/index.ts` returns the parsed document, the findings (each with `id`, `line`, `col`, `message`, `excerpt`, an optional `fix` and `apply`, which says whether `--fix` applies it), the checklist and, when asked, the fixed text. `renderReport` in `report.ts` turns a result into the Markdown report.

## Module Layout

| File | Role |
|---|---|
| `src/web/focus/polish/rules.json` | The machine-readable rule list: id, title, area, `level`, `check` kind, pass number, where to look for checklist rules (`locate`) and limits of the fix (`fixNote`). It is the source of truth for which rules are fixed, checked or listed. |
| `src/web/focus/polish/core.ts` | Shared types, the per-format fix styles, Title Case, word lists (metrics, typos, spelling variety, casual register, statistics phrases) and table-cell parsing. |
| `src/web/focus/polish/latex.ts` | Reads LaTeX: comments, math, verbatim, commands and their arguments, paragraphs, headings, run-in heads, floats, captions, labels, tables (with column specs) and lists. |
| `src/web/focus/polish/markup.ts` | Reads Markdown and HTML: code, math, links, emphasis, headings, "Figure N" and `<figcaption>` captions, pipe and `<table>` tables, lists and "Figure N" references. |
| `src/web/focus/polish/checks.ts` | The checks, grouped like the catalog areas. |
| `src/web/focus/polish/index.ts` | Runs the checks, orders findings by pass, applies fixes and builds the checklist. |
| `src/web/focus/polish/report.ts` | Terminal and Markdown rendering. |
| `scripts/detail-polish.mts` | The command line. |
| `examples/detail-polish/` | A synthetic `.tex` and `.md`, a color map and a glossary to try it on. |

Every check works on a "prose mask": a copy of the source in which math, code, command names, reference keys, URLs and markup are blanked to spaces, so a pattern only ever matches running text and every position still points into the original file. That is what makes the fixes plain text edits.

Both parsers also record protected spans: citation keys (`[@key]`, `@key`, `\cite{key}`), refs and labels (`\ref{}`, `\label{}`, `{#sec:x}`), URLs and link targets, code, math, the non-text arguments of LaTeX commands (also raw LaTeX inside Markdown, such as `\definecolor{black}`), table syntax (pipes and separator rows), HTML tags and runs that are already colored (`\textcolor`, a user macro whose body colors its argument, `<span style=...>` or `<span class=...>`). `add()` in `checks.ts` enforces them for every rule except the table, float, math, preamble, link and log rules listed in `MARKUP_RULES`, which inspect markup on purpose: a finding that starts inside protected content is dropped, and so is a finding whose edit would touch any protected span.

## What Is Fixed, Checked or Listed

- **Fixed** (`auto-fix`): checked from source and repaired in the fixed copy: DP-01, 14, 18, 19, 21, 34, 42, 50, 51, 58, 79, 80, 81, 82, 84, 92, 93, 94, 95, 96, 98, 102, 103, 120, 122, 123, 124, 125, 138, 139, 143, 144. Some fix only part of what they check; `fixNote` in rules.json says which part.
- **Checked** (`auto-check`): found from source, left to the author: DP-02, 03, 05, 07, 08, 09, 10, 15, 16, 20, 22, 23, 24, 25, 26, 28, 32, 33, 35, 36, 37, 38, 40, 41, 43, 44, 46, 47, 52, 53, 54, 56, 57, 59, 60, 62, 71, 73, 74, 75, 77, 78, 85, 86, 87, 88, 89, 91, 97, 99, 100, 105, 108, 109, 110, 111, 112, 115, 116, 117, 118, 119, 126, 127, 128, 132, 134, 135, 137, 140, 142, 145. DP-36, 37, 52, 56, 78, 85, 86, 87, 91, 97, 99, 100, 127 and 128 print a suggested edit that is never applied.
- **Listed** (`checklist`): need the rendered PDF, the plot scripts or judgment; the report lists each with the figures, tables, captions or headings to inspect: DP-04, 06, 11, 12, 13, 17, 27, 29, 30, 31, 39, 45, 48, 49, 55, 61, 63, 64, 65, 66, 67, 68, 69, 70, 72, 76, 83, 90, 101, 104, 106, 107, 113, 114, 121, 129, 130, 131, 133, 136, 141.

Markdown and HTML get the same checks where the rule applies to them; preamble, macro, label and math-source rules are LaTeX only.

## When --fix Applies a Fix

`--fix` is conservative: an edit is applied only when it cannot change what the text says. `applies()` in `index.ts` holds the policy, and it has three parts:

1. The rule is `auto-fix` in rules.json. A rule whose edit could change meaning is `auto-check` and only suggests its edit: rewriting a name from the glossary (a variant can be a repository id or a quoted string), correcting a typo (a near-miss can be another word), filling or unifying missing-value markers (a blank or "N/A" can mean something different from "--"), inferring a metric direction, changing tense, upright subscripts (a subscript can be an index), unifying two glyphs (they can be two symbols), turning a word into a macro, and renumbering appendix floats.
2. The check did not mark the edit unsafe. Within auto-fix rules, mixed k/K suffixes (DP-34) and repeated words (DP-144) are suggested only.
3. For the case rules (DP-50, 98, 102, 103), the edit only capitalizes. An edit that would lowercase a word, such as "Plan A" to "Plan a", is suggested.

What is applied, then: typographic marks (multiplication sign, en dash, minus sign, curly quotes, ellipsis), spacing and ties, "e.g.," and "et al.", word ranges ("from 4 to 9"), reference names ("Fig." to the majority form), `\eqref`, booktabs rules and `@{}`, label after caption, final periods of captions and list items, footnote punctuation, microtype and widow penalties, coloring a color word (DP-01, with `--colors`), setting a marker word in its marker (DP-14), capitalization, and one spelling variety (DP-143, never for a word valid in both varieties, such as "analyses"). None of these edits may touch a protected span.

## Pass Order

Findings are reported in this order, and when two fixes collide the earlier pass wins.

1. Hygiene: placeholders, unresolved references, repeated words and ellipses (DP-115, 116, 144), so later passes see final text.
2. Terminology: names, macros, spelling variety (DP-85 to 90, 132, 143), so names are stable before style checks.
3. Tables: rules, numbers, markers, missing values, scale (DP-18 to 46, 119, 135, 145).
4. Captions, color and emphasis (DP-01 to 17, 47 to 60).
5. Typography, math and references (DP-79 to 101, 117, 118, 122 to 128, 139 to 141).
6. Headings, lists and boxes (DP-102 to 114, 137, 138).
7. Figures and plot scripts (DP-61 to 72, 129 to 134).
8. After compiling: placement, overfull lines, widows, final-page balance (DP-73 to 78, 120, 121, 136, 142).
9. The checklist for a person, with the places to look.

## Rule Catalog

Levels: **Fix** = auto-fix, **Check** = auto-check, **List** = checklist. Examples are synthetic.

### A. Color Semantics

| ID | Rule | Example (bad → good) | Level |
|---|---|---|---|
| DP-01 | When prose or a caption names a color that encodes something in a figure or table, print that word in that color. | "errors are marked in red" → "errors are marked in `\textcolor{errc}{red}`" | Fix |
| DP-02 | Define each semantic color once, by value, and give the plotting code the same values. | `\textcolor{red}` in text while the plot uses #D62728 → one `\definecolor{lossc}{HTML}{D62728}` used by both | Check |
| DP-03 | Name colors after their role and wrap them in macros; no raw hue names in the body. | `\textcolor{blue}{fwd}` → `\fwd{fwd}` with `fwdc` defined once | Check |
| DP-04 | A concept keeps one color in every figure, table, heading and equation. | method A blue in one plot, orange in the next → blue everywhere | List |
| DP-05 | Use a muted, colorblind-safe palette, not pure primaries. | `255,0,0` next to `0,255,0` → Okabe-Ito blue and orange | Check |
| DP-06 | Encode each series twice (color plus line style or marker) so it survives grayscale. | four solid lines differing only in hue → solid, dashed, dotted, dash-dot | List |
| DP-07 | Every color, shade, line style or box in a float is explained in its caption. | shaded cells, caption silent → "Shaded cells are our runs." | Check |
| DP-08 | In a caption, put the color in parentheses right after the element it encodes. | "colors show memory types" → "weights (gray) and cache (red)" | Check |
| DP-09 | A concept literally named by a color is highlighted in a pale version of that color. | "the green set" in plain black → pale green highlight | Check |
| DP-10 | If an equation colors or boxes a term, the prose refers to it the same way. | boxed term never mentioned → "only the boxed vectors are stored" | Check |
| DP-11 | In prompt templates and transcripts, color slots, control tokens and output by role. | an all-black transcript → slot in one color, trigger token in another | List |
| DP-12 | Arrow direction shows the change; arrow color shows whether it is good. | a green up-arrow on an error rate → a red up-arrow | List |
| DP-13 | One box style per example class, pale fill with a darker frame of the same hue. | one gray box for every class → a red-tinted box for failure cases | List |

### B. Typographic Self-Reference and Emphasis

| ID | Rule | Example (bad → good) | Level |
|---|---|---|---|
| DP-14 | When text names a marker, set the word in that marker. | "best in bold, second underlined" → "best in **bold**, second <u>underlined</u>" | Fix |
| DP-15 | Bold, underline and italic each mean one thing, stated in the caption or text. | underline is "second best" in one table and "ours" in another → one meaning, stated | Check |
| DP-16 | Italicize a term only where it is defined. | *expert cache* on every use → italic at the definition only | Check |
| DP-17 | A title may mark the letters that form its acronym. | optional | List |

### C. Tables: Rules and Structure

| ID | Rule | Example (bad → good) | Level |
|---|---|---|---|
| DP-18 | Booktabs rules only: no `\hline`, no vertical rules. | `{l\|cc}` with `\hline` → `{lcc}` with `\toprule`, `\midrule`, `\bottomrule` | Fix |
| DP-19 | Group columns with trimmed `\cmidrule(lr)`, never by underlining header text. | two touching `\cmidrule{2-3} \cmidrule{4-5}` → `\cmidrule(lr){2-3} \cmidrule(lr){4-5}` | Fix |
| DP-20 | If rules are thickened, every table uses the same weights. | one table with `\toprule[1.5pt]`, others default → one set | Check |
| DP-21 | Trim outer padding with `@{}` so rules end at the content. | `{lccc}` → `{@{}lccc@{}}` | Fix |
| DP-22 | Group rows with section rows or side labels, not a column that repeats one value. | a "Type" column saying "dense" five times → a "Dense models" section row | Check |
| DP-23 | The proposed method goes last, after a rule. | ours in row 3 of 8 → baselines, `\midrule`, ours | Check |
| DP-24 | Mark the proposed row with one very light tint. | `\rowcolor{yellow}` → `\rowcolor{gray!15}` | Check |
| DP-25 | Reference rows (oracle, random, upper bound) are grayed out and never marked best. | a bold oracle row → a gray oracle row, best marked among real methods | Check |
| DP-26 | If the text cites rows, number them. | "the third row from the bottom" → "row 6" | Check |
| DP-27 | Encode setup as check columns or one-letter codes defined in the caption. | row names listing every training set → codes A, B, C in the caption | List |
| DP-28 | Check marks come from one macro, and every glyph is explained. | ✓ in one table, `\checkmark` in another → `\cmark` everywhere | Check |
| DP-29 | Use a diagonal corner cell when rows and columns are two crossed factors. | empty top-left cell → "Model \ Budget" | List |
| DP-30 | Text-heavy tables use a typographic hierarchy or fixed-width columns, with no empty fields. | wrapped fragments with blank cells → bold group rows and "Not reported." | List |
| DP-31 | A small table can sit beside its plot inside the figure. | a summary table pages away from its plot → panel (c) of the figure | List |

### D. Tables: Numbers

| ID | Rule | Example (bad → good) | Level |
|---|---|---|---|
| DP-32 | One number of decimals per column, and per metric across tables. | 71.25 next to 70.4 → 71.25 next to 70.40 | Check |
| DP-33 | Right- or decimal-align numbers; left-align text. | `{lll}` for scores → `{lrr}` or siunitx `S` | Check |
| DP-34 | One style for large numbers and suffixes, no bare comma in math. | `$12,000$`; "32k" and "32K" → `$12{,}000$`; "32K" | Fix |
| DP-35 | Print ± spread small and muted, and say in the caption what it is. | full-size "71.2 ± 0.4", caption silent → small gray ±0.4, "std over 3 seeds" | Check |
| DP-36 | One missing-value marker, no blank cells. | "-", "N/A" and a blank in one table → "--" everywhere | Check |
| DP-37 | Every metric header carries ↑ or ↓, or the caption says which way is better. | "Latency" → "Latency ↓" | Check |
| DP-38 | Bold marks the true best in each column (lowest for ↓ metrics), never a whole row. | bold on 70.4 while 71.2 is higher → bold on 71.2 | Check |
| DP-39 | Show gains as small deltas beside the key number, not as extra columns. | a separate Δ column → "71.2 (+1.3)" in small type | List |
| DP-40 | Mark numbers from a different protocol and define the mark. | "(65.0)" with no note → "Parentheses: trained on the test domain." | Check |
| DP-41 | In-table citations are black or muted, not bright links. | colored citation links in cells → black citations | Check |
| DP-42 | Approximate values use symbols. | "~20%" in LaTeX (prints a space), "approx. 3 s" → "$\sim$20%" | Fix |

### E. Tables: Spacing and Fit

| ID | Rule | Example (bad → good) | Level |
|---|---|---|---|
| DP-43 | Fit a table by spacing, font size and shorter headers, not by scaling it down. | `\resizebox{\linewidth}` to 60% → `\small` and `\tabcolsep` 4pt | Check |
| DP-44 | Set table density in one scoped macro so it cannot leak into later tables. | a global `\setlength{\tabcolsep}{2pt}` mid-paper → set inside the float | Check |
| DP-45 | Headers do not wrap mid-word; intended two-line headers use `\makecell`. | "Through-put" split by a narrow column → `\makecell{Tokens\\per s}` | List |
| DP-46 | Control row height with `\arraystretch` or struts, not `\\[-2pt]`. | per-row negative spacing → one `\arraystretch` | Check |

### F. Captions

| ID | Rule | Example (bad → good) | Level |
|---|---|---|---|
| DP-47 | Every caption opens the same way, with a bold title phrase. | "This figure shows the loss." → "**Loss Falls with Depth.** ..." | Check |
| DP-48 | Prefer a title that states the takeaway. | "Results on routing." → "Top-2 routing matches dense quality." | List |
| DP-49 | A caption reads alone: metrics, units, abbreviations and marking convention. | an abbreviation defined only in Section 4 → expanded in the caption | List |
| DP-50 | Caption titles follow one case rule. | "**main results on the benchmark.**" → "**Main Results on the Benchmark.**" | Fix |
| DP-51 | Every caption ends with a period; none is cut off. | "Latency per router" → "Latency per router." | Fix |
| DP-52 | Spell-check captions and headings, which checkers often skip. | "Comparsion of routers" → "Comparison of routers" | Check |
| DP-53 | Panel keys match the figure and come in parallel pairs. | "Upper: ... Down: ..." → "Top: ... Bottom: ..." | Check |
| DP-54 | Result captions say what the error bars or bands are. | shaded bands, caption silent → "Bands: 95% bootstrap intervals." | Check |
| DP-55 | Captions of parallel floats follow one template. | each benchmark table phrased differently → "Accuracy on {task}." | List |
| DP-56 | Caption size and spacing are set once in the preamble. | `\footnotesize` inside each caption → one `\captionsetup` | Check |
| DP-57 | Table captions sit on one side of the table throughout. | half above, half below → all above (or all below, per venue) | Check |
| DP-58 | `\label` comes after `\caption`. | `\label{tab:x}\caption{...}` → `\caption{...}\label{tab:x}` | Fix |
| DP-59 | Captions stay at two to four sentences and point to the details. | an eight-sentence caption → three sentences and "Details in Appendix B." | Check |
| DP-60 | At most one parenthetical per caption sentence; panel and color keys, abbreviation definitions such as "Mixture-of-Experts (MoE)" and one-token name parts such as "Qwen3 (8B)" do not count. | "Loss (train) of each run (seed 1) (log scale)" → "Training loss of each run on a log scale." | Check |

### G. Figures and Teasers

| ID | Rule | Example (bad → good) | Level |
|---|---|---|---|
| DP-61 | Figure text matches the body font and caption size. | tiny sans-serif labels in a serif paper → the body serif at caption size | List |
| DP-62 | Plots and diagrams are vector; raster is for photos. | `loss.png` → `loss.pdf` | Check |
| DP-63 | Diagram boxes use a pale fill of their border's hue, one hue per component type. | saturated fills with black text → 10% fills, colored text | List |
| DP-64 | One legend per multi-panel figure, or labels on the lines. | the same legend in four panels → one strip above them | List |
| DP-65 | The teaser sits on page 1 and tells one left-to-right story. | the first figure on page 3 → under the title | List |
| DP-66 | The teaser caption names exactly the panels it has. | caption names two parts, figure has three → three, in order | List |
| DP-67 | Zoom insets are framed and linked to their source region. | loose crops → colored source box, leader line, labeled frame | List |
| DP-68 | Labels inside image tiles sit at one fixed corner. | labels wandering per tile → always top left | List |
| DP-69 | Comparison grids keep one column order and the same crops in every row. | ours in a different column per row → input, ours, baselines | List |
| DP-70 | An overview figure names the sections that describe each part. | module names that never appear as headings → "Router (§3.2)" | List |
| DP-71 | Step numbers come from one circled-number macro, in figures and text alike. | Unicode ① in text, drawn circles in the figure → one macro | Check |
| DP-72 | Recurring category glyphs are one macro, padded to a common width. | glyphs of different widths misaligning rows → one fixed-width macro | List |

### H. Float Placement and Spacing

| ID | Rule | Example (bad → good) | Level |
|---|---|---|---|
| DP-73 | A float lands near its first mention, never sections ahead of it. | a table placed two sections before it is cited → at its first mention | Check |
| DP-74 | Floats are numbered in the order they are first cited, and every float is cited. | Table 4 cited before Table 3; an uncited figure → renumber, cite or drop | Check |
| DP-75 | Numbers in the text match the table they cite. | "reaches 71.3 (Table 2)" while Table 2 says 71.2 → the same number | Check |
| DP-76 | Small figures sit beside their paragraph rather than centered with empty margins. | a half-width plot centered alone → `wrapfigure` | List |
| DP-77 | Few negative `\vspace` hacks; spacing is fixed globally. | 40 `\vspace{-3mm}` → compact caption and list settings | Check |
| DP-78 | Appendix floats get their own numbering. | "Table 14" in the appendix → "Table A.2" | Check |

### I. Cross-References and Citations

| ID | Rule | Example (bad → good) | Level |
|---|---|---|---|
| DP-79 | Reference names come from one driver or one hand-written form. | "Fig. 2" and "Figure 3" in one paper → "Figure" throughout, or `\cref` | Fix |
| DP-80 | A tie keeps the name and its number or citation together. | "Figure \ref{x}", "models \cite{y}" → "Figure~\ref{x}", "models~\cite{y}" | Fix |
| DP-81 | One section-reference style. | "Section 3" and "§4" → one of them | Fix |
| DP-82 | Equations are cited with `\eqref`, and only cited equations are numbered. | "Eq.~\ref{e1}" → "Eq.~\eqref{e1}" | Fix |
| DP-83 | Bibliography entries can link back to the pages that cite them. | optional `backref` | List |
| DP-84 | Author-year citations are consistent: "et al." with its period. | "Lee et al, 2024" → "Lee et al., 2024" | Fix |

### J. Terminology and Macros

| ID | Rule | Example (bad → good) | Level |
|---|---|---|---|
| DP-85 | Every method, dataset and model name is a macro, never typed literally. | "AcmeRoute" in the body with `\method` defined → `\method{}` | Check |
| DP-86 | One spelling per term, everywhere. | "KV-cache" and "KV cache" → "KV cache" | Check |
| DP-87 | Proper names use their official casing. | "Deepseek-v3", "Vllm" → "DeepSeek-V3", "vLLM" | Check |
| DP-88 | Expand each abbreviation once, at first use, then use the short form. | "MoE" in Section 1, expanded in Section 3 → expanded at first use | Check |
| DP-89 | Counts that recur live in one macro. | "512 prompts" in the abstract, "513 prompts" later → one `\nprompts` | Check |
| DP-90 | Prompts and placeholder tokens have one style. | prompts sometimes italic, sometimes quoted → monospace throughout | List |

### K. Typography and Punctuation

| ID | Rule | Example (bad → good) | Level |
|---|---|---|---|
| DP-91 | Small caps for system names, monospace for literals, each used consistently. | `\textsc{Router}` in one place, plain "Router" in another → small caps throughout | Check |
| DP-92 | Factors and sizes use a real multiplication sign. | "3x faster", "512x512" → "3× faster", "512×512" | Fix |
| DP-93 | En dash for numeric ranges; arrows for translation directions. | "pages 4-9", "En-De" → "pages 4–9", "En→De" | Fix |
| DP-94 | Typographic quotes, balanced. | `"greedy"` → “greedy” (``greedy'' in LaTeX) | Fix |
| DP-95 | "e.g." and "i.e." are always followed by a comma. | "e.g. a router" → "e.g., a router" | Fix |
| DP-96 | Load microtype and keep the font setup deliberate. | no microtype → `\usepackage{microtype}` | Fix |
| DP-97 | F$_1$, not F1; fractions and long integers are formatted. | "F1", "45000" → "F$_1$", "45,000" | Check |
| DP-98 | List items start capitalized; labels and table headers follow the house case. | "accuracy" header, "- first item" → "Accuracy", "- First item" | Fix |

### L. Math Notation

| ID | Rule | Example (bad → good) | Level |
|---|---|---|---|
| DP-99 | Operators are declared and word subscripts are upright. | `$T_{opt}$`, `$argmax$` → `$T_{\mathrm{opt}}$`, `$\operatorname*{arg\,max}$` | Check |
| DP-100 | One notation system and one glyph per symbol. | `\epsilon` and `\varepsilon` both used → one of them | Check |
| DP-101 | Symbol-heavy papers give an early notation table. | many symbols defined in passing → a table of symbol, shape, meaning | List |

### M. Headings and Structure

| ID | Rule | Example (bad → good) | Level |
|---|---|---|---|
| DP-102 | All headings use one case scheme (Title Case by default). | "Experimental setup" → "Experimental Setup" | Fix |
| DP-103 | Run-in heads share weight, case and final punctuation. | "Setup:" next to "Results." → "Setup." and "Results." | Fix |
| DP-104 | In results sections, heads state findings so skimming them gives the argument. | "Analysis." → "Routing collapses without the balance loss." | List |
| DP-105 | Headings stay short; a parenthesis in a heading belongs in the first sentence. | a twelve-word heading with an aside → four words | Check |
| DP-106 | When the title lists claims, run-in heads repeat them in order. | title lists three properties, sections discuss them out of order → same order | List |
| DP-107 | Analysis can be framed as numbered questions with short bold answers. | optional | List |
| DP-108 | Contribution bullets share one grammatical form. | "We propose ..." next to "A new dataset" → all "We ..." | Check |

### N. Boxes, Lists and Code

| ID | Rule | Example (bad → good) | Level |
|---|---|---|---|
| DP-109 | Few callout boxes, all in one light style. | five box styles, one per page → one style for the key takeaways | Check |
| DP-110 | One style for all code listings. | one `lstlisting`, one `minted`, one screenshot → one style | Check |

### O. Hyperlinks, Accessibility and Title Page

| ID | Rule | Example (bad → good) | Level |
|---|---|---|---|
| DP-111 | Links use hidden or muted colors, never default boxes. | hyperref with boxed links → `hidelinks` or one muted color | Check |
| DP-112 | Long URLs appear as short link text, can break, and never say "here". | a 120-character URL; "see [here]" → "the code is at `example.org/acme`" | Check |
| DP-113 | Accessibility support where the venue allows it. | optional | List |
| DP-114 | The title block is polished: footnote symbols, emails, project links. | the equal-contribution mark reused for body footnotes → symbols, then numbers | List |

### P. Hygiene

| ID | Rule | Example (bad → good) | Level |
|---|---|---|---|
| DP-115 | Notes, TODOs and placeholders compile to nothing in the final version. | "TODO: add numbers", "Fig. X" → removed | Check |
| DP-116 | No unresolved references or citations. | "Figure ??" → "Figure 3" | Check |

### Q. Owner-Raised Writing Details

| ID | Rule | Example (bad → good) | Level |
|---|---|---|---|
| DP-117 | A sentence keeps its academic register to the end. | "Latency drops by 18%, which is pretty nice." → "Latency drops by 18% because fewer experts are fetched." | Check |
| DP-118 | Statistics boilerplate is stated once, in the setup or a caption, and CI is defined first. | "(95% CI)" in every paragraph → "Intervals are 95% bootstrap confidence intervals (CIs)." once | Check |
| DP-119 | Comparison tables have every value, or the caption says why one is missing. | a model row with half its cells empty → filled, or "--: the API hides logits." | Check |

### R. Fine Typesetting, Language and Figure Details

| ID | Rule | Example (bad → good) | Level |
|---|---|---|---|
| DP-120 | No widows, orphans, one-word last lines or stranded headings. | one line of a paragraph alone atop a column → penalties set, paragraph reworded | Fix |
| DP-121 | The last page of the body and of the references are balanced. | a final page holding two lines → balanced columns | List |
| DP-122 | Number and unit are joined by a thin unbreakable space; differences of percentages are points. | "8ms", "16 GB" → "8\,ms", "16\,GB"; "3% higher" (70% to 73%) → "3 pp higher" | Fix |
| DP-123 | A real minus sign and a leading zero. | "-0.4", ".07" → "−0.4" ($-0.4$), "0.07" | Fix |
| DP-124 | Hyphen joins words, en dash marks bare ranges, "from/between" ranges use words, em dashes are avoided. | "from 4-9 layers", "the gain---large---holds" → "from 4 to 9 layers", "the gain is large and holds" | Fix |
| DP-125 | Displays are punctuated as part of the sentence. | a blank line before "where", no comma at the display's end → no blank line, "...b," | Fix |
| DP-126 | Spell out small numbers consistently; never start a sentence with a numeral or symbol. | "3 seeds" and "three seeds"; "$k$ controls ..." → "three seeds"; "The value $k$ controls ..." | Check |
| DP-127 | Present tense for what floats show and what the paper does. | "Table 2 showed" → "Table 2 shows" | Check |
| DP-128 | Hyphenate compound modifiers before a noun, never after an -ly adverb. | "highly-sparse layer", "long context model" → "highly sparse layer", "long-context model" | Check |
| DP-129 | Legend order matches the visual order of the series, in every figure. | alphabetical legend over curves in the opposite order → top-to-bottom order | List |
| DP-130 | Axis labels carry quantity, unit and scale. | an unlabeled axis with "1e6" in the corner → "Tokens (Millions)" | List |
| DP-131 | All plots share one style file and are sized to the column. | one plot at 14pt labels squeezed small, another at 6pt → one style | List |
| DP-132 | No code identifiers in figures and tables. | "model_v2_final" in a header → "AcmeRoute" | Check |
| DP-133 | Math in figure labels matches math in the text. | upright "k" on the axis, italic $k$ in text → $k$ in both | List |
| DP-134 | Subfigures are aligned, labeled one way and referenced one way. | "Figure 3(b)" and "Figure 3b" both → one form | Check |
| DP-135 | Per-cell remarks go in table notes, with markers defined once. | a † in a cell with no note → "† Reported by the original authors." under the rule | Check |
| DP-136 | Tables are set at natural width, neither stretched nor cramped. | four short columns spread across the page → natural width, centered | List |
| DP-137 | Heading hierarchy is well formed: no lone subsection, no heading directly under a heading. | a sole "4.1"; "4 Results" followed at once by "4.1 Setup" → two subsections, an opening sentence | Check |
| DP-138 | List items are punctuated one way. | two items with periods, one without → all with periods | Fix |
| DP-139 | Footnote marks follow punctuation with no space; footnotes are sentences; none in captions. | "cache \footnote{...}." → "cache.\footnote{...}" | Fix |
| DP-140 | Appendix pointers name the section, and every appendix section is cited. | "see the appendix" → "see Appendix C.2" | Check |
| DP-141 | Bibliography entries protect name casing and use one venue form. | "Bert: pre-training ..." → "{BERT}: Pre-training ..." | List |
| DP-142 | No overfull lines in the final log. | a long identifier poking into the margin → reworded or broken | Check |
| DP-143 | One spelling variety and one serial-comma rule. | "modelling" and "modeling" → "modeling" | Fix |
| DP-144 | Proper ellipses, no doubled words, no space before punctuation. | "the the", "...", "results ." → "the", "…", "results." | Fix |
| DP-145 | A metric keeps one scale (fractions or percentages) everywhere. | 0.712 in one table, 71.2 in another → 71.2 with "Acc. (%)" | Check |

## Limits

The checks read source, not the typeset page. They do not see where floats actually land, how wide a table renders or whether a color is legible; those rules are in the checklist. Pattern checks can misfire on unusual sources (a color word that names a product, a heading word that is a lowercase brand), so read each finding before accepting its fix; the fixed copy sits beside the input for a diff. `examples/detail-polish/` holds synthetic cases for the corruptions earlier versions made (citation keys renamed by the glossary, a marker appended after a table's closing pipe, "analyses" rewritten, a comma between clauses taken for a list, "A" lowercased after a section number, a colored word wrapped twice); a run on them should leave every one of those places unchanged. Brands that keep lowercase belong in the glossary so case rules leave them alone.
