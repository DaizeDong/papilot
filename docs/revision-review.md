# Revision Review

The revision review page shows a whole document with every change of a revision marked in place. Open it at `/?view=revisions` on a running Papilot server, or from **更多操作 → 修改审阅** in the focus view; `/?view=revisions&example=1` opens the bundled example.

## Input

Paste or choose three things; the first is required, plus at least one of the other two:

- **Revised document.** Markdown or plain text. Headings, lists, bold and italics are rendered; fenced code, `$$` math and tables are shown as source.
- **Change log.** JSON lines, one change per line:

  ```json
  {"stage": "Polish", "file": "paper.md", "location": "Section 2, paragraph 1", "before": "are used widely", "after": "widely used", "reason": "Shorter.", "owner_text": false}
  ```

  `before` and `after` are required. `stage` groups and colours the change (stages keep the order in which they first appear), `owner_text` marks a change to the author's own wording, and a `file` whose name differs from the document's file name puts the change in **Changes Outside the Text**.
- **Earlier version.** The document before the revision. With a log, every word-level difference is assigned to the smallest log line whose `after` text it touches, and differences no line covers are listed under **Unlogged**. Without a log, every difference is shown as its own change.

With a log and no earlier version, each line is placed where its `after` text first occurs, and the highlighted words come from comparing its `before` and `after`. A line whose `after` text is missing from the document is listed outside the text with the reason.

## Reading and Deciding

- Each change is highlighted in its stage's colour and numbered by its log line (`?1`, `?2` for unlogged differences). A deletion shows as `⌫`.
- Selecting a number or a highlight opens a card with the stage, file and location, the reason, a word diff and an **Author's text** badge where it applies. On a phone the card opens at the bottom of the screen.
- The stage chips at the top show one stage at a time. The list of changes by stage stays beside the text on wide screens and follows it on narrow ones.
- **Accept** and **Reject** record a decision per change. Decisions are kept in this browser for the same document and log. **Download Result** saves the document with rejected changes put back as they were; **Export Decisions** saves one JSON line per change with its decision.

## Example

[`examples/revision-review`](../examples/revision-review) holds a made-up note (`draft.md`, `revised.md`) and its change log (`changes.jsonl`) with three stages, a change to another file and one unlogged difference.

## Code

`src/web/revisions/model.ts` builds the review (hunks in the current text, assignment to log lines, reverting rejected changes); `src/web/revisions/revisions.tsx` renders the page. The page runs entirely in the browser and sends nothing to the server.
