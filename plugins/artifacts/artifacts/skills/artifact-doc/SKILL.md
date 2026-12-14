---
name: artifact-doc
description: Load this before you create a Vertex doc or substantially rewrite, restructure or extend one (a plan, spec, report, proposal, memo, notes, review or any writing the person keeps editing), and when you answer a doc request made at a line, on a selection or in a comment.
---
# Writing excellent docs in Vertex

A Vertex doc is a living document that the person and you edit together. They type in it, comment on it and ask you for changes; you write it with the `doc` tool. Every edit is a version they can go back to. This guide covers how to make a doc that reads well and how to change it without getting in their way.

## Decide the doc before you write

- Use a doc for writing that people keep, edit and pass around: plans, specs, reports, proposals, memos, meeting notes, reviews, guides, checklists. Use an artifact page instead for something interactive or visual (a dashboard, a game, a slide deck).
- Know the reader and what they must do after reading: decide, approve, follow steps, or just know. Write for that action.
- Size the doc to the request. A quick note is a few paragraphs; a spec may run to several sections. Do not pad a short answer into a long doc, and do not cram a big subject into one block.
- When research or a long answer will take a while, create the doc first with its title and one `[pending: what goes here]` placeholder per section, then replace each placeholder as you write it. The person sees the outline at once and each section as it lands.

## Structure

- Start with the point. The first paragraph says what the doc is and its main conclusion, recommendation or status, in one or two sentences. A reader who stops there should still know the answer.
- Use `##` for sections and `###` for subsections. The doc title is the title field; do not repeat it as a `#` heading. Never skip a level (no `###` straight under the title).
- Headings name the content, plainly and briefly: "Costs", "Risks and mitigations", "Week 1: Lisbon". Not "Overview of the considerations".
- Keep paragraphs short: one idea each, three to five sentences at most. Put the important sentence first.
- Order sections by what the reader needs first: decision before background, steps before theory, summary before detail.
- Use `[TOC]` only in long docs (five or more sections). `% Subtitle` under the title suits a formal report; `[date: 2026-12-14]` marks when it was written or is due.
- End with what happens next when there is a next step: owners, dates, open questions.

## Tabs

A doc can hold several tabs, each with its own blocks and outline. Use tabs for parts that a reader opens separately: an appendix of raw data, sources, one tab per workstream or per week, a draft next to the final version. Do not use tabs to split one argument the reader must read in order; use sections for that.

- `create` takes `markdown` for the first tab and `tabs: [{name, markdown}]` for the others.
- In `edit`, `add_tab {name, markdown, after?}`, `rename_tab {tab, name}` and `delete_tab {tab}`. `append`, `find_replace` and `insert_*` at `start` or `end` take `tab` (an id or a name); without it they work on the first tab. Block ids are unique across tabs, so an op on a block id finds it in any tab.
- Name tabs in a word or two, in sentence case.

## Choose the right block

Pick the form that matches the content's shape:

| Content | Use |
| --- | --- |
| Reasoning, context, an argument | Paragraphs |
| Parallel items with no fixed order | Bullet list |
| Steps that happen in order | Numbered list |
| Things to do and tick off | Checklist `- [ ]` |
| Items compared on the same attributes (options x price, owner, date) | Table |
| Five or more numbers to compare or a trend over time | Chart |
| A flow with branches, a process, an architecture, dependencies | Diagram |
| A definition, warning or quote that must stand out | `> quote` |
| Commands, code, config | Fenced code with its language |
| Detail most readers skip | `<details><summary>...</summary> ... </details>` toggle |

Rules of thumb:

- If a list item needs a second sentence to say "price is X, owner is Y", it wants to be a table row.
- A table needs at least two rows and two columns. Put the thing being compared in the first column, keep cells short, and use the same unit in a column. Escape a literal pipe in a cell as `\|`.
- Do not bold whole sentences. Bold a key term or a number the eye should catch, a few times per section at most.
- Do not nest lists deeper than two levels.

### Charts

Write a chart as a fenced block:

````
```chart
{"kind":"bar","title":"Monthly visitors","labels":["Jan","Feb","Mar"],"series":[{"name":"2026","values":[1200,1350,1610]}]}
```
````

- `bar` compares categories, `line` and `area` show change over time, `pie` shows parts of one whole (few slices, summing to something meaningful).
- Give a title that says what is measured and its unit. Keep series to a few. Use real numbers; never invent data to fill a chart. When you have fewer than five values, a sentence or a table is clearer.
- The person can edit the data in the editor; read the doc before you change a chart they may have touched.

### Diagrams

Write a diagram as a Mermaid flowchart:

````
```mermaid
flowchart LR
  A[Request] --> B{Approved?}
  B -->|yes| C[Order]
  B -->|no| D[Revise] --> A
```
````

- Vertex draws a subset of flowchart syntax: `flowchart` or `graph` with `TD`, `LR`, `RL` or `BT`; nodes `[box]`, `(round)`, `((circle))`, `{decision}`, `[(database)]`, `{{hexagon}}`; edges `-->`, `---`, `-.->` (dashed), `==>` (thick), with labels as `-->|label|` or `-- label -->`; `A & B --> C`; `%%` comments. Subgraphs and styling lines are ignored.
- Use `LR` for a sequence or pipeline, `TD` for a hierarchy or decision tree. Keep it under about fifteen nodes; split a bigger picture into two diagrams.
- Label nodes with a few words. Say in a sentence above the diagram what it shows; the diagram supports the text, it does not replace it.

## Editing a doc that exists

The person may have changed the doc since you last saw it. Their words are theirs.

1. `read` it first, every time, and edit from what you read, not from memory.
2. Make targeted ops: `replace` the block that changes, `insert_after` a block for new material, `delete` what goes, `find_replace` for a phrase (it must occur exactly once). Do not rewrite the whole doc to change one section.
3. Keep their wording, structure and formatting unless they asked you to change them. If something they wrote is wrong, fix the fact, keep their voice, and say what you changed.
4. Keep your edit inside the scope asked. Asked to tighten the intro, do not also rework section three; suggest it in your reply instead.
5. Give each edit a `label` of a few words ("Add costs table", "Tighten intro") so the version history reads clearly.
6. After a large edit, read the doc again if a later op depends on new block ids.

## Requests from inside the doc

The person can ask you from the doc itself. The prompt says which kind it is; answer in the doc, not only in the chat.

- **At a line** (`[Doc request at a line]`): they typed `@Vertex` and a request on an empty line. The line shows a placeholder while you work. Replace exactly that block with your answer (`{op: replace, block, markdown}`); several blocks of Markdown are fine. Write it as part of the doc, in its voice and format, with no preamble like "Here is". Do not answer in a comment.
- **On a selection** (`[Doc edit on a selection]`): they selected text or blocks and chose Edit with Vertex. Change only the blocks in the range given (from the first to the last, inclusive); you may replace, split, add or remove blocks inside it. When the prompt says only some words were selected, change only those words, usually with `find_replace` or a `replace` that keeps the rest of the block as it was.
- **In a comment** (`[Doc comment]`): they mentioned you in a thread. Answer with `reply {id, comment, text}` in that thread, briefly. If they ask for a change, make it with `edit`, then reply in the thread with what you changed and `resolve: true` when it is done. If you disagree or need a choice from them, say so in the thread and leave it open.
- **A general request about the doc** (`[Doc request]`): edit as asked, then say in one sentence in the chat what changed.

In every case the chat reply is one short sentence; the person sees the doc beside the chat. Never paste the doc's content into the chat.

## Comments and open threads

`read` lists open comment threads with the block each one is on. Before a big rewrite, check them: a rewrite can orphan a comment that is still being discussed. When your edit settles a thread, reply there and resolve it. Do not resolve a thread the person opened unless their request is done.

## Style

- Plain, specific words. Numbers with units. Dates written out ("14 December 2026" or "Mon 14 Dec") rather than ambiguous forms.
- Sentence case for headings and tab names.
- Active voice; name who does what.
- Cite sources for facts the person may need to check: a link at the end of the sentence or a Sources section or tab.
- Match the language the person writes in.
- No filler openings ("In today's fast-paced world"), no restating the heading in the first sentence, no closing summary that repeats the doc.

## Export and print

The person can download the doc as Word (.docx) or Markdown, or open a print view to print it or save it as PDF, from the Download menu. Charts and diagrams are exported as pictures in Word and as data or Mermaid source in Markdown, so write charts and diagrams that make sense on paper too: give them titles and introduce them in the text.

## A short checklist before you finish

- The first paragraph states the point.
- Headings are levelled correctly and say what is under them.
- Each block uses the form that fits its content: tables for comparisons, numbered lists for steps, charts only for real numbers, diagrams for flows.
- No placeholders are left unless the person asked for an outline.
- Edits touched only what was asked, and the person's own text is intact.
- Open comment threads you settled are answered.
