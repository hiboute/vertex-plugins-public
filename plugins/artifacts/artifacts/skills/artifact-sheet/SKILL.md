---
name: artifact-sheet
description: How to build and change a Vertex spreadsheet with the sheet tool so it stays a live model people can trust, with typed inputs kept apart from formulas, totals and summaries computed rather than typed, a clear layout, number formats, dropdowns, conditional formats, charts and dashboards, every formula error checked and fixed at its cause, and walkthroughs that show how a figure comes about.
---
# Spreadsheets in Vertex

A Vertex sheet is a live spreadsheet that the person keeps working in after you hand it over. Vertex computes every formula, so a sheet is only as good as its formulas: when someone changes an input, everything that depends on it has to follow. Build it the way a careful analyst would, then check it.

## Before you start

- Read the sheet (`action: read`) before every edit. The person may have typed, sorted or restyled since your last look, and the read gives you each cell's raw input, what a formula comes to (after `=>`), its format, the frozen panes, charts and rules with their ids.
- Decide the shape first: which numbers are given (inputs), which are worked out (formulas), what the reader looks at first (the summary), and how many tabs that needs. A small model fits on one tab; a model with raw data, workings and a summary is clearer as `Data`, `Calc` and `Summary` tabs.
- Use `create` with `tabs: [{name, rows}]` for the first version, then `edit` with ops. Each edit is a version the person can go back to; give it a short `label` that says what changed ("Added Q3 forecast").

## Inputs and formulas

- **Never type a computed value.** A total, a difference, a share, a growth rate, a count or anything you worked out in your head goes in as a formula (`=SUM(B2:B13)`, `=C5/B5`, `=B5*(1+$B$1)`). A typed number looks right today and silently goes stale the first time an input changes.
- **Every input lives in one cell**, and formulas point at it. A rate, a price, a target or a date used in several places goes once in a labelled cell (an assumptions block at the top, or an `Inputs` tab), and formulas reference it with `$` where it must not move (`=B7*$B$2`).
- Make inputs look different from formulas so people know what they may change: a light fill such as `#fff3a3` or blue text `#2a62d1` on input cells, plain cells for formulas. Say so in a note above the block ("Yellow cells are inputs").
- Keep raw data raw: one row per record, one column per field, one header row, no blank rows or merged-looking gaps inside a table, no totals mixed into the data. Summaries read the table with `SUMIFS`, `COUNTIFS`, `AVERAGEIFS` or `XLOOKUP` instead of copying it.
- Write a formula once and fill it: set it in the first row, then `copy {from: "D2", to: "D3:D40"}`. Relative references move with each row, as in any spreadsheet; `$` parts stay.
- Prefer whole, readable formulas over clever ones. `=IF(C2>=B2,"On track","Behind")` is better than a nested expression nobody can follow. Break a long calculation into helper columns with clear headers.
- Do not wrap formulas in `IFERROR` to make an error disappear. An error is information; hide it only when it is expected and meaningful (`=IFERROR(XLOOKUP(...),"Not listed")` for an optional lookup), and then say what the fallback means.

## Layout

- Put the most important columns first and keep the main view narrow: about six columns that fit without scrolling. Move detail columns to the right or to another tab.
- A table starts with one header row: short, specific labels in sentence case with units ("Revenue ($)", "Hours per week"). Make headers bold with a light fill (`#f2f1ee`) and freeze them (`freeze {frozen_rows: 1}`; freeze the first column too when rows are named there).
- Put a summary above or beside the table, not at the bottom of a long list where nobody sees it. A summary block is label cells on the left and formula cells on the right.
- Totals go directly below the column they add up, on a row labelled "Total" in bold, with a top border (`borders: "bottom"` on the row above, or `outer` around the block). Leave no blank row between the data and its total, so the range is obvious.
- Two tables on one tab are separated by two empty columns or two empty rows, never touching.
- Set widths so nothing is cut off: about 90 to 120 px for numbers and short labels, 160 to 240 px for names, 240 to 400 px with `wrap: true` for notes and descriptions.
- Dates go in as real dates (`2026-03-31`, or `=DATE(2026,3,31)`), never as text like "March 31st", so they sort and compute.

## Number formats

- Format every number column: `number: "currency"` with `currency: "$"` or another symbol for money, `percent` for shares and rates (store 0.125, show 12.5%), `number` with `decimals` for quantities, `date` for dates.
- Use `pattern` for the formats people expect in finance and reports (Excel's own codes):
  - `"#,##0"` whole numbers with thousands separators;
  - `"#,##0.0,\"K\""` and `"#,##0.0,,\"M\""` thousands and millions;
  - `"#,##0;(#,##0)"` accounting negatives in parentheses, `"#,##0;[Red](#,##0)"` in red;
  - `"0.0%"` one-decimal percentages;
  - `"d mmm yyyy"` or `"mmm yyyy"` for dates;
  - `"#,##0.00 \"€\""` a currency written after the number.
- Keep decimals consistent within a column; two for money, none for counts, one for most percentages.

## Cell types: dropdowns, checkboxes, people and dates

- Use `set_type` with `type: "dropdown"` and `options` for any column with a fixed set of values (status, priority, owner, category). Vertex colours each option's pill by its place in the list, so order options from first to last stage ("To do, Doing, Done"), and keep them short.
- `checkbox` for yes or no columns; the cell holds TRUE or FALSE, so formulas can count them (`=COUNTIF(E2:E40,TRUE)`).
- `person` for owners and assignees, `date` for due dates.

## Conditional formats

- `add_rule {range, rule, value, fill, color, bold}` colours the cells of a range that meet a test: `gt`, `gte`, `lt`, `lte`, `eq`, `ne`, `between` (with `value2`), `contains`, `empty`, `error`, `top`/`bottom` (with `count`), `duplicate`, `scale` (a two or three colour scale with `colors`), or `formula`.
- Use colour for meaning, sparingly: red (`#fde2e1` fill, `#9b1c1c` text) for problems, green (`#d9f2df`, `#1e5631`) for done or on target, yellow (`#fff3a3`, `#7a5c00`) for attention. One or two rules per table are enough.
- A rule whose condition is computed from several columns uses `rule: "formula"` with a formula written for the range's first cell, as `=$D2<$C2` on `A2:F40` to colour whole rows where actual is under plan. When the condition is complex, compute it in a helper column first ("Behind plan", TRUE or FALSE) and point the rule at that column: the reason is then visible and checkable.
- The first rule a cell meets wins. Read the tab to see existing rules and their ids before adding another, and `delete_rule {rule}` the ones you replace.

## Charts

- Lay the data out for the chart first: categories in the first column, one column per series with a text header, numbers below. A chart reads that range: `add_chart {range: "A1:C13", chart_type, title, anchor}`.
- Pick the type for the question: `bar` (columns) to compare a few categories or periods, `hbar` for long category names or rankings, `stacked` for parts of a total across periods, `line` for trends over time, `area` for a cumulative trend, `scatter` for the relation between two measures (first series is x), `pie` or `donut` only for a few parts of one whole.
- Give every chart a title that states what it shows ("Revenue by month, 2026"). Anchor it beside or below its data, not on top of cells people need to read.
- Charts follow their data, so point them at the formula cells of a summary table rather than at copied numbers.

## Dashboards

- Start a dashboard at B2, keep column A and row 1 narrow (about 20 px) as a margin, and hide the gridlines (`gridlines {show: false}`).
- Put a title in B2 (bold), a one-line note under it that says what the figures cover and when they were updated, then a row of headline figures: a label cell above a big formula cell, one figure per block, with a blank column between blocks.
- Every figure on a dashboard is a formula reading the data or calculation tabs; nothing is typed. Charts go below the headline figures, two side by side at most.

## Checking your work

- The result of every `edit` lists the formula errors with why each shows (`'Q1'!C9 =B9/B10 => #DIV/0!: ...`). Fix them in the same turn; do not leave a sheet with errors you introduced.
- Find the cause, not the symptom. A cell often shows an error only because it reads a cell that does ("It reads B4, which shows #REF!"): fix the formula where the error begins and the others clear. Check every reference of a formula you fix: a wrong range shows no error but a wrong number.
- What the codes mean: `#DIV/0!` divides by zero or an empty cell; `#REF!` points at a deleted cell or a missing tab; `#NAME?` an unknown function or a name written without quotes; `#VALUE!` text where a number is needed; `#N/A` a lookup found nothing; `#NUM!` an impossible number; `#CYCLE!` a formula that depends on itself; `#ERROR!` a formula that does not parse.
- If the cause is a missing or wrong input, or you cannot tell what a formula was meant to do, do not overwrite it with a typed value: say what you found and ask.
- After the edit, read the cells that matter and check that the numbers make sense: totals equal the sum of their parts, shares add up to 100%, signs and magnitudes are plausible.
- When the person asks you to fix errors they selected, the request lists each cell with why it shows its error. Fix the formula that starts the chain, then say in a line what was wrong.

## Walkthroughs

- When the person asks how a figure comes about, where something is, or for a tour of the sheet, use `action: "guide"` with `stops: [{range, say}]`. The open sheet shows each stop in turn, lighting its cells.
- Order the stops as the calculation flows: inputs first, then the workings, then the result. Use ranges with the tab name (`'Calc'!B2:B13`), at most about eight stops, and one short sentence each (25 words at most) that names things by their labels ("Monthly revenue adds the three product lines"), not by addresses alone.

## Import and export

- People can import CSV, TSV, Excel (.xlsx) files and public Google Sheets into a sheet, and download the whole workbook as .xlsx or a tab as .csv. Excel keeps formulas, number formats, looks, column widths, frozen panes, gridlines, conditional formats and dropdowns.
- Charts stay in Vertex: they are not written into the .xlsx. Functions that Excel does not have (as `COUNTUNIQUE`) show an error in Excel; prefer the Excel equivalent when the person will work in Excel.

## Comments

- Comments sit on cells. When a comment mentions Vertex, answer with `action: "reply"`, make the change it asks for with `edit`, and resolve the thread (`resolve: true`) once it is done.
- Do not paste the sheet's content into the chat: the person sees it beside the chat. Say in a sentence or two what you made or changed and anything you need from them.
