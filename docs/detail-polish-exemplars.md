# Detail Polish Exemplars

The papers and posts studied to build the detail-polish rules in [detail-polish.md](detail-polish.md). The key is the short name the rule catalog uses when it points at an exemplar. A paper can show a practice worth copying and, elsewhere, a slip worth avoiding; the "why" line says which. Nothing here quotes the papers; follow the links to read them.

## NLP (ACL, NAACL, EMNLP)

| Key | Title | Venue | Year | Why |
|---|---|---|---|---|
| ELMo | [Deep Contextualized Word Representations](https://arxiv.org/abs/1802.05365) | NAACL, Best Paper | 2018 | Caption names the metric per task and the column format; F$_1$ typeset properly; caption moved below the table for the venue. |
| LISA | [Linguistically-Informed Self-Attention for Semantic Role Labeling](https://arxiv.org/abs/1804.08199) | EMNLP, Best Long Paper | 2018 | Gold-input rows in italics; variants indented under the parent row. |
| BERT | [BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding](https://arxiv.org/abs/1810.04805) | NAACL, Best Long Paper | 2019 | Booktabs per-file tables, named HEX palette across TikZ/pgfplots, size macros; one Title Case caption among sentence-case ones (bad). |
| BridgingGap | [Bridging the Gap between Training and Inference for Neural Machine Translation](https://arxiv.org/abs/1906.02448) | ACL, Best Long Paper | 2019 | Real arrows for translation directions; counter-example for `$30,000$` and `\hline`/`||` tables. |
| VIB | [Specializing Word Embeddings (for Parsing) by Information Bottleneck](https://arxiv.org/abs/1910.00163) | EMNLP-IJCNLP, Best Paper | 2019 | Fully specified cleveref (§, en-dash ranges), declared operators, `\defeq`, greyed oracle rows. |
| CheckList | [Beyond Accuracy: Behavioral Testing of NLP Models with CheckList](https://arxiv.org/abs/2005.04118) | ACL, Best Paper | 2020 | Visual macro for every recurring object, in-table glyph legend row, rotated group labels; leftover "BLA" captions in source (bad). |
| DontStop | [Don't Stop Pretraining: Adapt Language Models to Domains and Tasks](https://arxiv.org/abs/2004.10964) | ACL, Honorable Mention | 2020 | About 40 small-caps terminology macros, right-aligned numbers with unit suffixes, small URL font. |
| DigitalVoicing | [Digital Voicing of Silent Speech](https://arxiv.org/abs/2010.02960) | EMNLP, Best Paper | 2020 | Typographic-hierarchy summary tables, symbols reused across figures and tables; caption without period and case drift (bad). |
| VOLT | [Vocabulary Learning via Optimal Transport for Neural Machine Translation](https://arxiv.org/abs/2012.15671) | ACL, Best Paper | 2021 | Tuned `\tabcolsep`, `arg\,max`; whole-row bolding and `\hline` mixed with booktabs (bad). |
| AndroidsLaugh | [Do Androids Laugh at Electric Sheep? Humor "Understanding" Benchmarks from The New Yorker Caption Contest](https://arxiv.org/abs/2209.06293) | ACL, Best Paper | 2023 | Color words in their color, "\underline{Underlined}" self-reference, Dark2 palette, ↑/↓ headers, `\nodata`, Q1 to Q7 keyed to rows. |
| DAAM | [What the DAAM: Interpreting Stable Diffusion Using Cross Attention](https://arxiv.org/abs/2210.04885) | ACL, Best Paper | 2023 | Numbered table rows cited as "rows 5--7", multicolumn section rows, one `\parheader` macro, en dashes. |
| PoliticalBias | [From Pretraining Data to Language Models to Downstream Tasks: Tracking the Trails of Political Biases Leading to Unfair NLP Models](https://arxiv.org/abs/2305.08283) | ACL, Best Paper | 2023 | "{\color{blue}Blue} cells" and "in \textbf{bold}" self-reference, graded rule weights, nowidow. |
| KiloGram | [Abstract Visual Reasoning with Tangram Shapes](https://arxiv.org/abs/2211.16492) | EMNLP, Best Long Paper | 2022 | floatrow table plus plot, `@{}` trimming, spacer columns for cmidrules, appendix floats A.1, `\nlstring`. |
| LabelWords | [Label Words are Anchors: An Information Flow Perspective for Understanding In-Context Learning](https://arxiv.org/abs/2305.14160) | EMNLP, Best Long Paper | 2023 | Pale-blue hypothesis box with citable \HOne/\HTwo, parallel section headings, footnote for scare-quoted terms. |
| MissionImpossible | [Mission: Impossible Language Models](https://arxiv.org/abs/2401.06416) | ACL, Best Paper | 2024 | Each language has a fixed HEX color shared by plots and the definition list; token chips; en dashes. |
| Aya | [Aya Model: An Instruction Finetuned Open-Access Multilingual Language Model](https://arxiv.org/abs/2402.07827) | ACL, Best Paper | 2024 | Branded data card with documented colors, colored check generators; 245 `\hline` beside booktabs (bad). |
| Memorisation | [Causal Estimation of Memorisation Profiles](https://arxiv.org/abs/2406.04327) | ACL, Best Paper | 2024 | Concept colors on words and math subscripts, siunitx number macros, circled ① ② tied to equations, explicit cleveref names. |
| NSA | [Native Sparse Attention: Hardware-Aligned and Natively Trainable Sparse Attention](https://arxiv.org/abs/2502.11089) | ACL, Best Paper | 2025 | Bold best and underline second per column, method in last row, 3 decimals everywhere, symbol-variant redefinitions; dangling caption word (bad). |
| ResistAlign | [Language Models Resist Alignment: Evidence from Data Compression](https://arxiv.org/abs/2406.06144) | ACL, Best Paper | 2025 | Semantic color macros used in text, titles and figures; bold caption lead-ins; role-tagged contributions; caption typo (bad). |
| DiffAware | [Fairness through Difference Awareness: Measuring Desired Group Discrimination in LLMs](https://arxiv.org/abs/2502.01926) | ACL, Best Paper | 2025 | Cell color coding with hhline; caption color words left in black (bad). |
| XEUS | [Towards Robust Speech Representation Learning for Thousands of Languages](https://arxiv.org/abs/2407.00837) | EMNLP, Best Paper | 2024 | ✓/✗ transparency table, right-aligned numbers with separators and suffixes, xurl, "\textbf{Bolded}" in caption. |
| DCPDD | [Pretraining Data Detection for Large Language Models: A Divergence-based Calibration Method](https://arxiv.org/abs/2409.14781) | EMNLP, Best Paper | 2024 | Commented per-table spacing, `\heading` macro, `Eq.~\eqref`; `\hline` closing booktabs, left-aligned numbers, "Gb" (bad). |
| ImageSpeaks | [An Image Speaks a Thousand Words, but Can Everyone Listen? On Image Transcreation for Cultural Relevance](https://arxiv.org/abs/2404.01247) | EMNLP, Best Paper | 2024 | Reference macros (\reffig, \reftbl) fix wording; every caption opens with a title phrase; named two-color palette. |

## ML (NeurIPS, ICML, ICLR, TMLR)

| Key | Title | Venue | Year | Why |
|---|---|---|---|---|
| GPT3 | [Language Models are Few-Shot Learners](https://arxiv.org/abs/2005.14165) | NeurIPS, Best Paper | 2020 | 86 `\toprule`, 0 `\hline`; trimmed cmidrules; bold caption labels; bold model completions explained in caption. |
| rliable | [Deep Reinforcement Learning at the Edge of the Statistical Precipice](https://arxiv.org/abs/2108.13264) | NeurIPS, Outstanding Paper | 2021 | Bold claim titles that state the CI method and better direction; small-caps game names; ties before parentheticals; 100+ negative vspace (bad). |
| MAUVE | [MAUVE: Measuring the Gap Between Neural Text and Human Text](https://arxiv.org/abs/2102.01454) | NeurIPS, Outstanding Paper | 2021 | Method name as one small-caps macro; ↑/↓ in headers; left-ruled question box. |
| EDM | [Elucidating the Design Space of Diffusion-Based Generative Models](https://arxiv.org/abs/2206.00364) | NeurIPS, Outstanding Paper | 2022 | Matplotlib tab10 redefined as C0 to C9 so text numbers match curves; config \textsc{a} to \textsc{f} everywhere; struts; ties. |
| Chinchilla | [Training Compute-Optimal Large Language Models](https://arxiv.org/abs/2203.15556) | NeurIPS, Outstanding Paper | 2022 | Sentence-style run-in heads, bold caption titles and panel words, colors explained in captions, 82 `\autoref`. |
| Imagen | [Photorealistic Text-to-Image Diffusion Models with Deep Language Understanding](https://arxiv.org/abs/2205.11487) | NeurIPS, Outstanding Paper | 2022 | One palette across TikZ/pgfplots; 10% fills matching strokes; per-table `\tabcolsep` instead of resizing. |
| Mirage | [Are Emergent Abilities of Large Language Models a Mirage?](https://arxiv.org/abs/2304.15004) | NeurIPS, Outstanding Paper | 2023 | Caption first sentence is the bold finding; panels described in order; finding-style run-in heads; siunitx. |
| DPO | [Direct Preference Optimization: Your Language Model is Secretly a Reward Model](https://arxiv.org/abs/2305.18290) | NeurIPS, Outstanding Paper Runner-up | 2023 | Acronym and full name fixed as macros in commands.tex. |
| VAR | [Visual Autoregressive Modeling: Scalable Image Generation via Next-Scale Prediction](https://arxiv.org/abs/2404.02905) | NeurIPS, Best Paper | 2024 | Light `\rowcolor` macro for ours, small colored delta subscripts, custom link colors, pagebackref. |
| GatedAttn | [Gated Attention for Large Language Models: Non-linearity, Sparsity, and Attention-Sink-Free](https://arxiv.org/abs/2505.06708) | NeurIPS, Best Paper | 2025 | Bold Left/Right panel labels; roman-numeral run-in heads mirroring the title; siunitx with booktabs. |
| 1000Layer | [1000 Layer Networks for Self-Supervised RL: Scaling Depth Can Enable New Goal-Reaching Capabilities](https://arxiv.org/abs/2503.14858) | NeurIPS, Best Paper | 2025 | Positive and negative terms colored in the InfoNCE equation; bold full-sentence caption claims; muted link color. |
| Obfuscated | [Obfuscated Gradients Give a False Sense of Security](https://arxiv.org/abs/1802.00420) | ICML, Best Paper | 2018 | Minimal preamble (booktabs, microtype, siunitx); 33 uniform run-in heads. |
| Disentangle | [Challenging Common Assumptions in the Unsupervised Learning of Disentangled Representations](https://arxiv.org/abs/1811.12359) | ICML, Best Paper | 2019 | Booktabs-only tables with bold headers; short noun-phrase captions; nicefrac. |
| VUsable | [Understanding Dataset Difficulty with V-Usable Information](https://arxiv.org/abs/2110.08420) | ICML, Outstanding Paper | 2022 | The word "red" set in red; small-caps metric names; finding-style heads; cleveref [capitalize,noabbrev]. |
| Watermark | [A Watermark for Large Language Models](https://arxiv.org/abs/2301.10226) | ICML, Outstanding Paper | 2023 | Green-list and red-list highlighters; soft blue teaser box; cleveref nameinlink; mixed run-in head case (bad). |
| Genie | [Genie: Generative Interactive Environments](https://arxiv.org/abs/2402.15391) | ICML, Best Paper | 2024 | Caption layer words colored like their overlays; numbered brand palette; 400+ notation macros. |
| SD3 | [Scaling Rectified Flow Transformers for High-Resolution Image Synthesis](https://arxiv.org/abs/2403.03206) | ICML, Best Paper | 2024 | Bold, underline, italic for 1st to 3rd; phantom-digit alignment macro; cmidrule(lr) pairs. |
| LTH | [The Lottery Ticket Hypothesis: Finding Sparse, Trainable Neural Networks](https://arxiv.org/abs/1803.03635) | ICLR, Best Paper | 2019 | Consistent architecture names, one shared legend, strategy run-in heads; untied "Figure \ref" (bad). |
| ScoreSDE | [Score-Based Generative Modeling through Stochastic Differential Equations](https://arxiv.org/abs/2011.13456) | ICLR, Outstanding Paper | 2021 | Shaded proposed columns, scaled ±std, `\diagbox` header, 345 cleveref uses. |
| Registers | [Vision Transformers Need Registers](https://arxiv.org/abs/2309.16588) | ICLR, Outstanding Paper | 2024 | Tiny gray ±std, bold/underline ranks, finding run-in heads, `\new`/`\old` revision switch. |
| GeomAdaptive | [Generalization in Diffusion Models Arises from Geometry-Adaptive Harmonic Representations](https://arxiv.org/abs/2310.02557) | ICLR, Outstanding Paper | 2024 | Captions open with a topic phrase then define notation; 116 notation macros. |
| SafetyDeep | [Safety Alignment Should Be Made More Than Just a Few Tokens Deep](https://arxiv.org/abs/2406.05946) | ICLR, Outstanding Paper | 2025 | Semantic tcolorbox families per safety class; consistent Title Case captions. |
| LearningDynamics | [Learning Dynamics of LLM Finetuning](https://arxiv.org/abs/2407.10490) | ICLR, Outstanding Paper | 2025 | Judge models colored by identity in prose and figures; muted citation color; maxcitenames=2. |
| CLIP | [Learning Transferable Visual Models From Natural Language Supervision](https://arxiv.org/abs/2103.00020) | ICML | 2021 | Captions explain every non-data line; bold finding as lead sentence. |
| Whisper | [Robust Speech Recognition via Large-Scale Weak Supervision](https://arxiv.org/abs/2212.04356) | ICML | 2023 | Legend markers embedded in captions in their plot colors (matplotlib C2); bold claim leads. |
| InstructGPT | [Training Language Models to Follow Instructions with Human Feedback](https://arxiv.org/abs/2203.02155) | NeurIPS | 2022 | Fixed example scaffold, monospace placeholders, template captions, saved and restored `\tabcolsep`. |
| Flamingo | [Flamingo: a Visual Language Model for Few-Shot Learning](https://arxiv.org/abs/2204.14198) | NeurIPS | 2022 | One caption-size macro, monospace green prompt tokens, color encoding explained, datasheet with section rows. |
| DINOv2 | [DINOv2: Learning Robust Visual Features without Supervision](https://arxiv.org/abs/2304.07193) | TMLR | 2024 | Muted defined green/red, grayed scratch rows, `@{}c@{}` group rows, monospace short names defined once. |

## Vision (CVPR, ICCV, ECCV)

| Key | Title | Venue | Year | Why |
|---|---|---|---|---|
| SinGAN | [SinGAN: Learning a Generative Model from a Single Natural Image](https://arxiv.org/abs/1905.01164) | ICCV, Best Paper (Marr Prize) | 2019 | Teaser above the abstract; terse noun-phrase caption titles; all-vector figures. |
| Symmetric3D | [Unsupervised Learning of Probably Symmetric Deformable 3D Objects from Images in the Wild](https://arxiv.org/abs/1911.11130) | CVPR, Best Paper | 2020 | Headers with unit, scale and direction; tiny ±std macro; numbered ablation rows; consistent prime notation. |
| RAFT | [RAFT: Recurrent All-Pairs Field Transforms for Optical Flow](https://arxiv.org/abs/2003.12039) | ECCV, Best Paper | 2020 | Single-letter training codes defined in caption; underline convention stated; underlined group headers and undefined parentheses (bad). |
| NeRF | [NeRF: Representing Scenes as Neural Radiance Fields for View Synthesis](https://arxiv.org/abs/2003.08934) | ECCV, Best Paper Honorable Mention | 2020 | Lettered pipeline stages, fixed grid order with GT first, caption maps colors to roles, numbered ablations, [t] floats. |
| GIRAFFE | [GIRAFFE: Representing Scenes as Compositional Generative Neural Feature Fields](https://arxiv.org/abs/2011.12100) | CVPR, Best Paper | 2021 | One color semantic (learnable orange, fixed blue) held across figures; direction in caption. |
| MipNeRF | [Mip-NeRF: A Multiscale Representation for Anti-Aliasing Neural Radiance Fields](https://arxiv.org/abs/2103.13415) | ICCV, Best Paper Honorable Mention | 2021 | Pastel red/orange/yellow 1st to 3rd cells; metrics printed on image tiles; parallel teaser panels. |
| SwinT | [Swin Transformer: Hierarchical Vision Transformer using Shifted Windows](https://arxiv.org/abs/2103.14030) | ICCV, Best Paper (Marr Prize) | 2021 | Dense tables via negative tabcolsep and weighted outer rules; "(shown in gray)" ties caption to figure. |
| HardMinimal | [Learning to Solve Hard Minimal Problems](https://arxiv.org/abs/2112.03424) | CVPR, Best Paper | 2022 | Okabe-Ito palette with wrapper macros; body words colored like the figure curves. |
| PDC | [On the Versatile Uses of Partial Distance Correlation in Deep Learning](https://arxiv.org/abs/2207.09684) | ECCV, Best Paper | 2022 | Recolored booktabs rules with matching header tint; bold inline panel keys. |
| VisProg | [Visual Programming: Compositional Visual Reasoning Without Training](https://arxiv.org/abs/2211.11559) | CVPR, Best Paper | 2023 | Every name a small-caps `\mbox`+`\xspace` macro; colored module semantics; teaser in the title block. |
| UniAD | [Planning-oriented Autonomous Driving](https://arxiv.org/abs/2212.10156) | CVPR, Best Paper | 2023 | Numbered ablation matrix with ✓ columns; bold/underline stated in caption; inline relative deltas. |
| ControlNet | [Adding Conditional Control to Text-to-Image Diffusion Models](https://arxiv.org/abs/2302.05543) | ICCV, Best Paper (Marr Prize) | 2023 | Color as state in block diagrams; AUR vs. AHR terminology drift (bad). |
| SAM | [Segment Anything](https://arxiv.org/abs/2304.02643) | ICCV, Best Paper Honorable Mention | 2023 | `\tablestyle`, gray `\mypm`, `\x`, raised-tilde macro, colored check marks, teaser subcaptions mirror caption words, 229/230 tied cites; 64 negative vspace (bad). |
| DreamBooth | [DreamBooth: Fine Tuning Text-to-Image Diffusion Models for Subject-Driven Generation](https://arxiv.org/abs/2208.12242) | CVPR, Best Student Paper Honorable Mention | 2023 | Argument-style teaser caption; consistent "[V]" placeholder; vector figures; heavy [h!] (bad). |
| RichHF | [Rich Human Feedback for Text-to-Image Generation](https://arxiv.org/abs/2312.10240) | CVPR, Best Paper | 2024 | Caption defines every visual mark; bold used only on the operative phrase. |
| GenImgDyn | [Generative Image Dynamics](https://arxiv.org/abs/2309.07906) | CVPR, Best Paper | 2024 | Concept term macro with article-aware twin; symbol macros; curve colors named in captions. |
| MipSplatting | [Mip-Splatting: Alias-free 3D Gaussian Splatting](https://arxiv.org/abs/2311.16493) | CVPR, Best Student Paper | 2024 | Caption words in the exact colors of figure elements; framed zoom insets with labels; 1st to 3rd shading. |
| BioCLIP | [BioCLIP: A Vision Foundation Model for the Tree of Life](https://arxiv.org/abs/2311.18803) | CVPR, Best Student Paper | 2024 | Small-caps names, italic species, `\first`/`\second`/`\faded` macros, siunitx S columns, axessibility, URL breaks. |
| DUSt3R | [DUSt3R: Geometric 3D Vision Made Easy](https://arxiv.org/abs/2312.14132) | CVPR (contrast, not award) | 2024 | Full-width teaser; bold method macro; parenthesized non-comparable numbers. |
| VGGT | [VGGT: Visual Geometry Grounded Transformer](https://arxiv.org/abs/2503.11651) | CVPR, Best Paper | 2025 | Wordless left-to-right teaser; bold/underline ranks; `$\sim$` timings; all-vector figures; mixed caption case (bad). |
| NeuralInverse | [Neural Inverse Rendering from Propagating Light](https://arxiv.org/abs/2506.05347) | CVPR, Best Student Paper | 2025 | Fixed-corner in-image labels in body serif; bold row addressing; role-named table colors. |
| DiT | [Scalable Diffusion Models with Transformers](https://arxiv.org/abs/2212.09748) | ICCV, Oral | 2023 | Bold one-sentence teaser claim; `\gb` gray row macro; deemph gray; finding run-in heads. |

## Systems (MLSys, OSDI, SOSP, ASPLOS, ISCA, EuroSys)

| Key | Title | Venue | Year | Why |
|---|---|---|---|---|
| AWQ | [AWQ: Activation-aware Weight Quantization for On-Device LLM Compression and Acceleration](https://arxiv.org/abs/2306.00978) | MLSys, Best Paper | 2024 | Underlined acronym letters in title; color words in their color; per-table tabcolsep; declared operators. |
| FlashInfer | [FlashInfer: Efficient and Customizable Attention Engine for LLM Inference Serving](https://arxiv.org/abs/2501.01005) | MLSys, Outstanding Paper | 2025 | Overview figure labeled with section numbers; bold claim lead-ins; role-named colors; KV-Cache drift, mixed precision, untied refs (bad). |
| Marconi | [Marconi: Prefix Caching for the Era of Hybrid LLMs](https://arxiv.org/abs/2411.19379) | MLSys, Outstanding Paper Honorable Mention | 2025 | Table as subfigure (c); color names after elements; tight green callout box; hyphen ranges (bad). |
| APOLLO | [APOLLO: SGD-like Memory, AdamW-level Performance](https://arxiv.org/abs/2412.05270) | MLSys, Outstanding Paper Honorable Mention | 2025 | "\textcolor{orange}{orange curve}"; gray algorithm comments; icon links; mixed Fig./Figure, head case, "1.3 B" vs "10K", heavy resizebox (bad). |
| Seesaw | [Seesaw: High-throughput LLM Inference via Model Re-sharding](https://arxiv.org/abs/2503.06433) | MLSys, Outstanding Paper Honorable Mention | 2025 | "Observation N:" claim heads; parallelism macros; circle rating glyphs; vertical rules, resizebox, missing periods (bad). |
| COMET | [COMET: Fine-grained Computation-communication Overlapping for Mixture-of-Experts](https://arxiv.org/abs/2502.19811) | MLSys, Outstanding Paper Honorable Mention | 2025 | `\sysname` macro, uniform `\autoref`, revision colors switched off in one place; heading case drift (bad). |
| EffScaling | [Efficiently Scaling Transformer Inference](https://arxiv.org/abs/2211.05102) | MLSys, Outstanding Paper | 2023 | Bold and underline meanings spelled out; grouped headers without verticals; abbreviations expanded in captions; direct line labels. |
| ReLM | [Validating Large Language Models with ReLM](https://arxiv.org/abs/2211.15458) | MLSys, Outstanding Paper | 2023 | One cross-reference pattern; "e.g.," always with comma; hyphenat for code. |
| Pathways | [Pathways: Asynchronous Distributed Dataflow for ML](https://arxiv.org/abs/2203.12533) | MLSys, Outstanding Paper | 2022 | Color plus underline style double encoding; small-caps name; § refs; mismatched curly quote and heading case (bad). |
| MLEXray | [ML-EXray: Visibility into ML Deployment on the Edge](https://arxiv.org/abs/2111.04779) | MLSys, Outstanding Paper | 2022 | Global caption setup; `\algoref`; claim-sentence subsection titles; heading typo (bad). |
| ROBE | [Random Offset Block Embedding (ROBE) for Compressed Embedding Tables in Deep Learning Recommendation Systems](https://arxiv.org/abs/2108.02191) | MLSys, Outstanding Paper | 2022 | Full-name macros; overlong heading with typo and untied refs (bad). |
| GPUSemiring | [GPU Semiring Primitives for Sparse Neighborhood Methods](https://arxiv.org/abs/2104.06357) | MLSys, Outstanding Paper | 2022 | `\Tstrut`/`\Bstrut` rows; pgfplots figures; caption typo and term drift (bad). |
| DataMovement | [Data Movement Is All You Need: A Case Study on Optimizing Transformers](https://arxiv.org/abs/2007.00072) | MLSys, Outstanding Paper | 2021 | Shape-glyph legend shared by figures, tables and heads; width-equalized glyphs. |
| TTRec | [TT-Rec: Tensor Train Compression for Deep Learning Recommendation Model Embeddings](https://arxiv.org/abs/2101.11714) | MLSys, Outstanding Paper | 2021 | Review markup behind one flag; floatrow; mixed run-in head punctuation (bad). |
| Tiramisu | [A Deep Learning Based Cost Model for Automatic Code Optimization](https://arxiv.org/abs/2104.04955) | MLSys, Outstanding Paper | 2021 | Case-paired name and color macros; 14 wrapfigures; "x" vs `\times` mix (bad). |
| Cortex | [Cortex: A Compiler for Recursive Deep Learning Models](https://arxiv.org/abs/2011.01383) | MLSys, Outstanding Paper | 2021 | TikZ circled steps cited in prose; caption spacing set once; threeparttable notes; vendor macros. |
| Pollux | [Pollux: Co-adaptive Cluster Scheduling for Goodput-Optimized Deep Learning](https://arxiv.org/abs/2008.12260) | OSDI, Best Paper | 2021 | Comment macros emptied for final; microtype; artifact badges; mixed "e.g." forms (bad). |
| vLLM | [Efficient Memory Management for Large Language Model Serving with PagedAttention](https://arxiv.org/abs/2309.06180) | SOSP | 2023 | Teaser beside abstract with color names after each region; italic at first definition; consistent Fig.~ and §; heading case mix (bad). |
| DistServe | [DistServe: Disaggregating Prefill and Decoding for Goodput-optimized Large Language Model Serving](https://arxiv.org/abs/2401.09670) | OSDI | 2024 | Annotated SLA line; run-in head macro family; revision macro off; Upper/Down pair (bad). |
| SarathiServe | [Taming Throughput-Latency Tradeoff in LLM Inference with Sarathi-Serve](https://arxiv.org/abs/2403.02310) | OSDI | 2024 | Sentence-start and mid-sentence term macros so case cannot drift. |
| Alpa | [Alpa: Automating Inter- and Intra-Operator Parallelism for Distributed Deep Learning](https://arxiv.org/abs/2201.12023) | OSDI | 2022 | `\autoref` prints §; per-table `\arraystretch`; makecell headers. |
| SpecInfer | [SpecInfer: Accelerating Large Language Model Serving with Tree-based Speculative Inference and Verification](https://arxiv.org/abs/2305.09781) | ASPLOS | 2024 | Only `\Cref` and §; official-casing name macros; one named gray. |
| Perseus | [Reducing Energy Bloat in Large Model Training](https://arxiv.org/abs/2312.06902) | SOSP | 2024 | Circled numbers tie equation terms to figure marks; en-dash compounds; consistent refs. |
| TPUv4 | [TPU v4: An Optically Reconfigurable Supercomputer for Machine Learning with Hardware Support for Embeddings](https://arxiv.org/abs/2304.01433) | ISCA, Industry Track | 2023 | Italic term with acronym at first use; "x" and "×" mixed (bad). |
| Varuna | [Varuna: Scalable, Low-cost Training of Massive Deep Learning Models](https://arxiv.org/abs/2111.04007) | EuroSys (award not verified) | 2022 | Latin-abbreviation macros; bold caption titles; plain "x" and heading case mix (bad). |

## Technical Reports (Frontier Labs)

| Key | Title | Venue | Year | Why |
|---|---|---|---|---|
| DeepSeekV3 | [DeepSeek-V3 Technical Report](https://arxiv.org/abs/2412.19437) | arXiv | 2024 | Blue-boxed cached vectors echoed in blue prose; full color legend in caption; underline and double-underline key; tied refs. |
| DeepSeekR1 | [DeepSeek-R1: Incentivizing Reasoning Capability in LLMs via Reinforcement Learning](https://arxiv.org/abs/2501.12948) | arXiv (Nature 2025) | 2025 | Red template slot explained in caption; model-name macros; `\hline` mix, untied refs, 1.9pt tabcolsep (bad). |
| DeepSeekV2 | [DeepSeek-V2: A Strong, Economical, and Efficient Mixture-of-Experts Language Model](https://arxiv.org/abs/2405.04434) | arXiv | 2024 | Started the blue-boxed convention with a caption explanation; near-pure booktabs. |
| Qwen25 | [Qwen2.5 Technical Report](https://arxiv.org/abs/2412.15115) | arXiv | 2024 | Gray indented ablation rows; 106/107 tied cites; 128k vs 128K and precision drift (bad). |
| Qwen3 | [Qwen3 Technical Report](https://arxiv.org/abs/2505.09388) | arXiv | 2025 | "\textbf{bold} and \underline{underlined}" legend sentence; template captions; colored chat-template slots. |
| Qwen2VL | [Qwen2-VL: Enhancing Vision-Language Model's Perception of the World at Any Resolution](https://arxiv.org/abs/2409.12191) | arXiv | 2024 | Role-colored agent transcripts; distinct cite and link colors; cleveref. |
| Qwen25VL | [Qwen2.5-VL Technical Report](https://arxiv.org/abs/2502.13923) | arXiv | 2025 | One bold caption template; `\makecell` model-name headers; 110/110 tied cites. |
| Llama2 | [Llama 2: Open Foundation and Fine-Tuned Chat Models](https://arxiv.org/abs/2307.09288) | arXiv | 2023 | Bold claim then statistics in captions; gray off-distribution cells; tgpagella with microtype; hidelinks. |
| Llama3 | [The Llama 3 Herd of Models](https://arxiv.org/abs/2407.21783) | arXiv | 2024 | Name macro; rotated headers; period-ended run-in heads; 40 cmidrule group headers. |
| Gopher | [Scaling Language Models: Methods, Analysis & Insights from Training Gopher](https://arxiv.org/abs/2112.11446) | arXiv | 2021 | 290 small-caps names; 404 `\autoref`; prose maps colors to series. |
| Gemini | [Gemini: A Family of Highly Capable Multimodal Models](https://arxiv.org/abs/2312.11805) | arXiv | 2023 | Prior-best cell box with tiny provenance line; black in-table citations; model card with section rows. |
| Gemma2 | [Gemma 2: Improving Open Language Models at a Practical Size](https://arxiv.org/abs/2408.00118) | arXiv | 2024 | Captions point to details; red bold highlights never explained (bad). |
| GPT4 | [GPT-4 Technical Report](https://arxiv.org/abs/2303.08774) | arXiv | 2023 | Red wrong / green right with "← choice"; bracketed bold headers; caption template; microtype, hidelinks. |
| Kaplan | [Scaling Laws for Neural Language Models](https://arxiv.org/abs/2001.08361) | arXiv | 2020 | Bold Left/Right panels; `\rm` subscripts; 40 `\eqref`; backref. |
| CAI | [Constitutional AI: Harmlessness from AI Feedback](https://arxiv.org/abs/2212.08073) | arXiv | 2022 | Captions explain line styles; monospace prompt tags; fixed caption skip; backref. |
| HHRLHF | [Training a Helpful and Harmless Assistant with Reinforcement Learning from Human Feedback](https://arxiv.org/abs/2204.05862) | arXiv | 2022 | Panels referenced by position and color; comment colors kept apart from semantic colors. |
| SleeperAgents | [Sleeper Agents: Training Deceptive LLMs that Persist Through Safety Training](https://arxiv.org/abs/2401.05566) | arXiv | 2024 | Dark red trigger vs. dark green control; four direction-and-goodness arrow macros; one brand link color. |
| LLaMA | [LLaMA: Open and Efficient Foundation Language Models](https://arxiv.org/abs/2302.13971) | arXiv | 2023 | Bold caption titles; prompt bold vs. output roman; monospace metric notation defined once; no `\hline`. |

## Web Long-Form (Distill, Transformer Circuits, Blogs)

| Key | Title | Venue | Year | Why |
|---|---|---|---|---|
| BiologyLLM | [On the Biology of a Large Language Model](https://transformer-circuits.pub/2025/attribution-graphs/biology.html) | Transformer Circuits | 2025 | Thumbnail visual TOC; prose names diagram encodings by color and shape; bolded injected words; balanced headings. |
| ScalingMono | [Scaling Monosemanticity: Extracting Interpretable Features from Claude 3 Sonnet](https://transformer-circuits.pub/2024/scaling-monosemanticity/index.html) | Transformer Circuits | 2024 | Legend word "orange" set on the orange highlight itself; visible ⏎ in token examples. |
| MathFramework | [A Mathematical Framework for Transformer Circuits](https://transformer-circuits.pub/2021/framework/index.html) | Transformer Circuits | 2021 | Notation table (Variable/Shape/Type/Description); fixed terms of art repeated exactly. |
| MonoSemantic | [Towards Monosemanticity: Decomposing Language Models With Dictionary Learning](https://transformer-circuits.pub/2023/monosemantic-features/index.html) | Transformer Circuits | 2023 | Ranges with true × and en dash plus separators. |
| ToyModels | [Toy Models of Superposition](https://transformer-circuits.pub/2022/toy_model/index.html) | Transformer Circuits | 2022 | Every figure points to its reproducing notebook; summary sections. |
| LoRARegret | [LoRA Without Regret](https://thinkingmachines.ai/blog/lora/) | Thinking Machines | 2025 | Table rows start with colored squares matching plot lines; coined abbreviations; "et al," inconsistency (bad). |
| ThinkNondet | [Defeating Nondeterminism in LLM Inference](https://thinkingmachines.ai/blog/defeating-nondeterminism-in-llm-inference/) | Thinking Machines | 2025 | Units in headers, cumulative ablation table, bold run-in caption titles; repeated "here" links and mixed head case (bad). |
| ModularManifolds | [Modular Manifolds](https://thinkingmachines.ai/blog/modular-manifolds/) | Thinking Machines | 2025 | Every caption color word refers to a visual mark; summary table with math cells. |
| FeatureViz | [Feature Visualization](https://distill.pub/2017/feature-visualization/) | Distill | 2017 | Takeaway-first captions; footnotes for contested terms; straight vs. curly apostrophe (bad). |
| Momentum | [Why Momentum Really Works](https://distill.pub/2017/momentum/) | Distill | 2017 | Inline color swatches in captions act as the legend; gray de-emphasized equation parts. |
| AugRNN | [Attention and Augmented Recurrent Neural Networks](https://distill.pub/2016/augmented-rnns/) | Distill | 2016 | Parallel one-sentence section definitions; identically named closing subsections. |
| MisreadTSNE | [How to Use t-SNE Effectively](https://distill.pub/2016/misread-tsne/) | Distill | 2016 | Numbered claim-shaped headings that summarize the article. |
| BuildingBlocks | [The Building Blocks of Interpretability](https://distill.pub/2018/building-blocks/) | Distill | 2018 | Deliberate layout grid; caveats in gutter captions; parallel question headings. |
| GNNIntro | [A Gentle Introduction to Graph Neural Networks](https://distill.pub/2021/gnn-intro/) | Distill | 2021 | Margin asides; captions name panel positions and how to interact. |
| Checkerboard | [Deconvolution and Checkerboard Artifacts](https://distill.pub/2016/deconv-checkerboard/) | Distill | 2016 | Terse source captions on borrowed images; short parallel headings. |
| ResearchDebt | [Research Debt](https://distill.pub/2017/research-debt/) | Distill | 2017 | Full front-matter grid; asides moved into footnotes. |
| ZoomIn | [Zoom In: An Introduction to Circuits](https://distill.pub/2020/circuits/zoom-in/) | Distill | 2020 | Strictly parallel Claim/Example outline; gray de-emphasized annotations. |
| CTC | [Sequence Modeling with CTC](https://distill.pub/2017/ctc/) | Distill | 2017 | Parallel imperative step captions; one glyph for blank used everywhere. |
| ExploringBO | [Exploring Bayesian Optimization](https://distill.pub/2020/bayesian-optimization/) | Distill | 2020 | Caption maps colors to mean and uncertainty; constraint-to-example table. |
| MemRNN | [Visualizing memorization in RNNs](https://distill.pub/2019/memorization-in-rnns/) | Distill | 2019 | Term-first definition captions. |
| LilDiffusion | [What are Diffusion Models?](https://lilianweng.github.io/posts/2021-07-11-diffusion-models/) | Lil'Log | 2021 | Consistent image-source attributions noting modifications; TOC and citation block. |
| LilAgents | [LLM Powered Autonomous Agents](https://lilianweng.github.io/posts/2023-06-23-agent/) | Lil'Log | 2023 | Overview figure first; sections follow its components in order. |
| LilReward | [Reward Hacking in Reinforcement Learning](https://lilianweng.github.io/posts/2024-11-28-reward-hacking/) | Lil'Log | 2024 | Series colors named after symbols; leftover "Fig. X." placeholders and heading case mix (bad). |
| LSTM | [Understanding LSTM Networks](https://colah.github.io/posts/2015-08-Understanding-LSTMs/) | colah's blog | 2015 | Notation-legend figure before use; same diagram reused with highlights. |
| VisualInfo | [Visual Information Theory](https://colah.github.io/posts/2015-09-Visual-Information/) | colah's blog | 2015 | Each concept defined before use; "Aside:" heading prefix. |
| NNManifolds | [Neural Networks, Manifolds, and Topology](https://colah.github.io/posts/2014-03-NN-Manifolds-Topology/) | colah's blog | 2014 | Consistent Title Case headings with lowercase identifiers kept. |
| GoogleSpec | [Looking back at speculative decoding](https://research.google/blog/looking-back-at-speculative-decoding/) | Google Research Blog | 2024 | Monospace sample with bold-italic tokens; parallel "Observation N" heads; "e.g." mix (bad). |

143 exemplars in total.
