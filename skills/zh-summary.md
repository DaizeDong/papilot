---
name: Chinese summary
description: Leave a Chinese summary on every paragraph without editing the manuscript
hint: Which part? Leave empty for the whole paper. Add focus notes, e.g. "also flag report-like writing"
order: 9
output: annotations
---
Read the paper and leave one PDF comment per body paragraph, written in Simplified Chinese, so a Chinese-speaking author can follow the argument at a glance. Do not edit, rewrite, commit, or apply changes to the manuscript.

- Cover the abstract and every body paragraph in the requested scope, in reading order. Skip headings, captions, equations, references and paragraphs shorter than one sentence.
- Anchor each comment to the first line of its paragraph, using Papilot's line IDs.
- Each comment has three parts on separate lines:
  1. `梗概：` one or two Chinese sentences stating what the paragraph claims or does, in plain words. Keep technical terms, model, dataset and method names in their original English form.
  2. `作用：` four to ten Chinese characters naming its role in the argument, such as 提出问题、给出证据、定义概念、对比前人、方法步骤、结论.
  3. `问题：` at most three short Chinese notes on concrete writing problems: proper nouns or fixed terms not written in their official form (give the exact word and the fix), report-like writing (settings or numbers listed without a claim, procedural sentences, findings not interpreted), missing topic sentence, unclear terms or repeated content. Write `无` when the paragraph is fine.
- Summarize what the text says; do not invent results or judge the science beyond what the paragraph states.
- In the task summary, give a short Chinese outline of the whole paper's argument, one line per section, and list the paragraphs with the most serious problems.
