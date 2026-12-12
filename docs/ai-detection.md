# AI-Text Detection and the Enhancer

The focus view (the default page; `/?classic=1` opens the classic view) has an **AI 检测** panel. It scores the selected paragraphs, or the whole paper when nothing is selected, with the detectors ticked in the panel. Local detectors start ticked. API detectors send the text to their vendor, so they start unticked and ask for confirmation the first time one is ticked. Each ticked detector runs as its own request: the panel shows which ones have finished and the time spent, and **取消** stops the rest. Cancelling ends the local sidecar process, which cannot interrupt a model mid-batch; the next detection starts a fresh one. The local detectors share one sidecar process and run one after another, so a whole paper can take several minutes. The panel colours each sentence by the highest detector score and can run the enhancer on the selection. Detector input and finding quotes keep inline math as its symbols, so `$N$` reads as N. Scores are revision aids, not authorship verdicts.

## Providers

| Provider | Kind | Enabled By | Adapter |
| --- | --- | --- | --- |
| GPTZero (`/v2/predict/text`) | API | `GPTZERO_API_KEY` | Verified against docs |
| Pangram (async `/task`) | API | `PANGRAM_API_KEY` | Verified against docs |
| Sapling (`/api/v1/aidetect`) | API | `SAPLING_API_KEY` | Verified against docs |
| Originality.ai (`/api/v3/scan`, model 5.0) | API | `ORIGINALITY_API_KEY` | Unverified: the overall score is inferred |
| Copyleaks (Writer Detector) | API | `COPYLEAKS_EMAIL` + `COPYLEAKS_API_KEY` | Verified against docs |
| Winston AI (`/v2/ai-content-detection`) | API | `WINSTON_API_KEY` | Unverified: the sentence scale is inferred |
| Desklib AI Text Detector v1.01 (MIT) | Local | Python sidecar | Runs here |
| SuperAnnotate AI Detector (SAIPL v1.0) | Local | Python sidecar | Runs here |
| Fakespot RoBERTa AI Detection v1 (Apache-2.0) | Local | Python sidecar | Runs here |
| Model fingerprint | Local | `PAPILOT_FINGERPRINT_MODEL` | scikit-learn joblib pipeline |

"Verified" means the adapter reads only fields that the vendor's public API reference documents. That reference was checked on 2026-12-02. No adapter has been run against a live key here. Copyleaks scores sections rather than sentences, and Pangram scores windows. The hub maps both onto sentences by character overlap. Local detectors judge each sentence inside a window of its neighbours at least 60 words long, because detectors misjudge very short text.

The aggregate's overall score is the mean of the providers' overall scores. Each sentence takes the highest score any provider gave it.

`GET /api/focus/detect/providers` lists every provider, whether it is available and what enables it. `POST /api/focus/:id/detect` takes `{text, providers?}` and returns each provider's result plus the aggregate.

## Environment

- **API keys:** the variables in the table above, set in the environment Papilot starts in. Keys are read when a call is made. They are never logged, stored or sent anywhere but to their own vendor. Keep them out of the repository.
- **`PAPILOT_DETECT_PYTHON`:** the interpreter for `scripts/detect_local.py`. If it is unset, Papilot uses `python` or `python3` from `PATH`.
  - The local models need `torch` (CPU build) and `transformers`.
  - The spelling check needs `pyspellchecker` and `wordfreq`.
- **`PAPILOT_DETECT_CACHE`:** an optional cache directory for the model weights. By default the weights go to the Hugging Face cache (`HF_HOME`), never into the repository.
- **`PAPILOT_DETECT_THREADS`:** the number of CPU threads for the local models (default 8).
- **`PAPILOT_FINGERPRINT_MODEL`:** the path to a joblib pipeline with `classes_` and `predict_proba`. Its classes are model names, and one class may be `human`.
  - Custom feature classes the pipeline was pickled with are imported from `PAPILOT_FINGERPRINT_DIR` (folders separated by the system path separator). Without it, the sidecar adds the model's folder and its parent to Python's path, so a layout of `fingerprint/model/fingerprint.joblib` next to `fingerprint/fpfeatures.py` loads as is.
  - With a `human` class, P(AI) = 1 - P(human). When the pipeline has named steps `norm`, `feats` and `clf` (a linear classifier), the reply also lists the features that push the passage toward its most likely source, and each sentence carries its most likely source.
  - A human class drawn from older text makes the score relative: compare sentences within a passage rather than reading it as a verdict.
  - If there is a `human` class, P(AI) is 1 − P(human) and the remaining classes become attribution bars.
  - Loading a joblib file runs pickle code, so point this only at an artifact you trust.

## Data Handling

An API provider sends the passage to its vendor over HTTPS, and that vendor's retention policy applies. Turn a provider off in the panel to keep a passage away from that vendor. Local providers run in the sidecar on this machine, and the passage never leaves it. The models are downloaded from Hugging Face once, on first use.

## AI-Trace Check

The focus view's **AI 痕迹** toggle runs a rule-based check on every paragraph (`src/web/focus/deai/analyzer.ts`). It needs no model and no network. Each paragraph gets a score from 0 to 100 and a list of findings, each with a reason and a fix; the header shows the paper's mean and the most frequent findings. The enhancer below uses the same findings to pick sentences. The check reads the paragraph as plain text (`deai/plain.ts`), so math, citations, references, labels and URLs are not prose.

| Finding | Data | What It Catches |
| --- | --- | --- |
| Lexicon term | `lexicon.json` | A word or phrase that models use far more often than people do (about 500 entries, each with a weight, a model family and a year). |
| Sentence frame | `rules.json` | A regex rule on a sentence or a paragraph: "not X but Y", a participle tail, numbers piled into one sentence, and collocation rules. |
| Rare word | `common-words.json`, `technical-words.json` | A word that is rare in general English and is not a field term, whether or not the lexicon lists it. |
| Metric | `metrics.json` | A stylometric measure outside the human range: sentence-length spread, hedges, nominalizations and others. |

**Rare Words.** A word is reported when all of these hold:

- It is at least five letters long, alphabetic and written in lowercase. A capitalised word inside a sentence is a name and is skipped; a word that opens a sentence is read in lowercase.
- Neither the word nor a simple stem of it is on a list. The stem drops `s`, `es`, `ed`, `ing`, `ly`, `er` or `est`, then tries restoring a dropped `e`, undoing a doubled consonant and turning a final `i` back into `y`. A stem counts only when it is a clearly common word (Zipf frequency of at least 3.4), a technical word or a glossary word, so a base word at the threshold does not vouch for its rarer inflection: incur does not make incurring common.
- The lists are `common-words.json` (English words with a Zipf frequency of at least 3.3 in [wordfreq](https://github.com/rspeer/wordfreq), written by `python scripts/build-common-words.py`), `technical-words.json` (words that are ordinary in ML and systems papers, such as tokenizer, ablation and runtime, kept by hand) and the glossary the caller passes.
- A hyphenated compound is reported only when one of its parts is rare by the same test.

The focus view passes as glossary the names used across the paper (words capitalised inside a sentence at least twice, and capitalised words the paper never writes in lowercase) and the words a paragraph writes as code (`\texttt`, `\verb`, backticks). When the check reports an ordinary field term, add it to `technical-words.json`; a term of one paper belongs in that paper's glossary.

A rare word is a weak signal. Each distinct word adds 0.5 to the paragraph's vocabulary weight and a paragraph's rare words together add at most 1.5, so they cannot dominate its score. The rest of the score is computed as `metrics.json` specifies.

**Collocation Rules.** A field term can be common and still be used on the wrong kind of noun. Rules with the id prefix `colloc-` catch this. `colloc-held-out-nondata` reports "held-out" followed within one word by agents, models, systems, judges, runs, median, pass rate, ranking or comparison: in papers people write, held-out describes data (a held-out set, split, task or example), and a group of agents is named plainly ("agents outside construction", "external agents").

**Command Line.** `scripts/deai-scan.mts` runs the check on a whole file:

```sh
node --import tsx scripts/deai-scan.mts paper/main.tex --glossary glossary.json --out report.md
```

- **Input:** a `.tex` file, split into paragraphs as the focus view splits it (files it inputs included, from the abstract to `\appendix`), or a `.md` file. `--appendix` reads on to the end of the document. Listings and verbatim blocks are never read.
- **`--glossary`:** a JSON file with the paper's own terms, either an array of names or an object whose keys are names (the format [detail polish](detail-polish.md) uses).
- **Output:** the document score (the word-weighted mean of the paragraph scores), one line per finding as `line:col kind name snippet`, then the rare words and the lexicon terms with their counts, most frequent first. `--out` writes the same report as Markdown.

## Enhancer

`POST /api/focus/:id/enhance` takes `{latex, macros?, providers?, rounds?, maxSentences?, threshold?, context?, model?}`. It works in rounds (three by default):

1. It scores the passage.
2. It picks the sentences whose combined signal reaches the threshold (default 0.4), at most `maxSentences` of them. The signal combines four sources as 1 - prod(1 - weight x strength):
   - **Detectors**, only where they discriminate inside the passage (sentence scores spread by at least 0.3, or an overall score of at least 0.2). On revised technical text the local detectors score everything near zero and cannot say which sentence to fix. Local detectors weigh 0.4, so they never reach the threshold alone; commercial detectors weigh 0.6.
   - **The fingerprint classifier**, relative to the passage (a sentence well above the passage median counts), weight 0.45. Its most likely source model and driving features go into the writer's prompt as hints.
   - **The AI-trace analyzer**: each hit in the sentence adds 0.5, weight 0.5.
   - **The five-level toolkit**: each narration or wording rule the sentence breaks adds 0.5, weight 0.5.
   Each picked sentence records why it was picked (`picked[].signals`).
3. It asks Papilot Writer to rewrite only those sentences at the narration level: plainer, more concrete, with human rhythm. The writer must be a Gemini 4 model (default `model-gateway/gemini-4-hydrogen`). Any other model is refused, including the case where Papilot falls back to a different default.

A candidate is accepted only if all of the following hold:

- **Fidelity** (`deai/fidelity.ts`): numbers, macros, `\cite`, `\ref`/`\cref` and labels are unchanged, and no claim is strengthened.
- **AI-trace score:** the analyzer's score does not get worse.
- **Level rules:** the five-level toolkit hook (`style/levels.ts`) reports no new violation.
- **Detector score:** the aggregate drops.
- **Anti-evasion guard:** the rewrite passes every check in the policy below.

The response gives the passage before and after, and every round's candidates with the reason each was accepted or rejected. Each sentence carries `signal`, its combined signal (the measure that picks sentences), and `ai`, its highest single detector score. The panel shows both columns, with the combined signal first.

### Anti-Evasion Policy

The goal is better prose that also reads less machine-like. Tricks that fool detectors are never the goal. `src/server/detect/guard.ts` rejects a rewritten sentence if it does any of the following:

- **Characters:** adds a non-ASCII character the original did not have (homoglyphs included), or adds a zero-width, invisible or unusual space character.
- **Spelling:** introduces a misspelled word. Words new to the passage are checked against a word list (pyspellchecker, plus common words from wordfreq). Without a word list, a new word of five or more letters that is one or two edits away from an original word counts as a typo.
- **Terms:** changes or drops a fixed term (acronyms, names, terms with digits, inline math), introduces one the passage does not use, or swaps one of the passage's recurring terms for unfamiliar words.
- **Synonyms:** only swaps a word or two for synonyms.
- **Coherence:** keeps less than 30% of its own sentence's content words, reads like another sentence moved into its place, splits into more than two sentences, or returns to an earlier version of the sentence.

Only flagged sentences change. Every other sentence keeps its text and its place.
