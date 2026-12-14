---
name: artifact-dashboard
description: How to build or substantially change a Vertex Data artifact (the dashboard tool) such as a dashboard, a visual analysis, a scrollyteller or a visual short; load it before you find the data, record where each dataset comes from, choose charts and KPI tiles, write live numbers into text, check the result and hand it over.
---
# Data artifacts (the dashboard tool)

A Data artifact is a set of datasets and the widgets computed from them (KPI tiles, charts, tables, text), laid out as a dashboard, a visual analysis, a scrollyteller or a visual short. The person opens it beside the chat, edits it with you, filters it, comments on widgets, refreshes live sources and exports it. The server computes every number from the rows: you never type a result into a widget.

The promise to the person is simple: every number on the page can be traced to a dataset, and every dataset says where it came from and how fresh it is. Most of this skill is about keeping that promise.

## 1. Find the data first

Work out what question the dashboard answers and which numbers answer it, then go and get those numbers, in this order:

1. **The person's connectors.** If a connected app holds the data (an issue tracker, a CRM, a finance or analytics tool, a spreadsheet in a drive), read it with that connector's read tools (names starting get_, list_, search_ or ending _read). Call the tool yourself first and look at the answer: which list holds the rows, which fields matter, how many rows come back, whether it pages.
2. **Files the person gave you or pointed at.** CSV, TSV, Excel or JSON. The person can also drop a file onto the editor; you see it as a dataset with source kind file.
3. **Rows you gathered elsewhere** (a web page, a document, a calculation of your own). Say what you did in the source note.
4. **Sample rows**, only when the person asks for a mock-up or there is no way to get real ones. Mark them as sample, always.

If the data needs a connector the person has not connected, say which one would help and build with what you have (or with sample rows, marked as such) rather than stopping. Never ask the person to paste a token or a password; connectors run with the person's own access.

Before you chart anything, look at the numbers with query (groupBy, agg, measures, grain, filter). Never read totals or trends off the first rows that read returns: they are a preview, not the data.

## 2. Datasets and their sources

A dataset is {name, csv or rows, source, description, link, staleAfterHours}. Give it a short plain name ("Open issues", "Sales 2024"), a one-sentence description of what a row is and what is in or out ("One row per invoice paid in 2024, refunds excluded"), and a link when the data has a home the person can open.

source is required in spirit even where the schema allows leaving it out:

- **{kind: connector, connector, tool, args, path, fields}**: rows read through a connector's read tool. Record the exact call you made (tool and args), so Refresh can make it again. path names the list inside the answer when it is nested ("data.items"); fields picks and renames columns ("fields.status as status", "assignee.login as owner"); nested objects are flattened one level and lists are joined. refresh is open (refresh each time the dashboard opens, the default) or manual (only when the person presses Refresh), for slow or rate-limited sources.
- **{kind: file, file}**: rows from a file, with its name.
- **{kind: paste}**: rows the person pasted.
- **{kind: agent, note}**: rows you collected or derived; the note says how ("Counted from the 12 release notes on the changelog page").
- **{kind: sample, note}**: made-up rows. The Sources panel, every card and the exported page then say Sample, and the check reminds you. Never present sample numbers as real ones, in the page or in your reply.

staleAfterHours marks a dataset stale when its last update is older than that many hours (24 for a daily report, 168 for a weekly one). The person sees "stale" on the cards and in Sources, and the check warns you.

Refresh only re-runs a connector read: it calls the same tool with the same args under the person's access, keeps the column types, and makes a new version only when the rows changed. The first time, the person is asked to allow the connector for this dashboard. A write tool is never called by a refresh; the check flags a connector source whose tool is not a read tool.

Columns are typed number, text or date. Dates are kept as written (2024-03, 2024-03-05) and grouped without time-zone shifts. If a column came in with the wrong type (an id read as a number, a month read as text), fix it with set_column_type.

## 3. Calculations

Two kinds of formula, with the same syntax:

- **Calculated columns** (add_calc {dataset, name, expr}) compute a value per row and behave like any other column: chart them, filter on them, group by them. Use them for margins, flags, buckets and dates: revenue - cost, if(state = "open", 1, 0), monthof(created), round(margin / revenue * 100, 1).
- **Measures** (a widget's measures: [{name, expr}]) compute a value per group, in place of y and agg. Use them for ratios and rates that must be computed after grouping: sum(won) / count(), sum(revenue) / countd(customer). A ratio of sums is not the average of per-row ratios; when the person asks for a rate, it is almost always a measure.

Columns are written bare (revenue) or in brackets when their name has spaces ([Deal size]). Row functions: if, round, abs, floor, ceil, min, max, coalesce, concat, lower, upper, len, year, month, quarter, monthof, weekof, quarterof, yearof, date, days, today, number, text, pct. Group functions: sum, avg, count, countd, min, max, median, first, last. Comparison uses = and !=; division by zero and arithmetic on empty cells give an empty result, never an error or a zero. A formula that fails is refused with the reason; fix it rather than working around it.

## 4. Choosing the form

Decide what each widget is for before picking its kind:

- **One number that matters now**: a KPI tile, not a chart.
- **Change over time**: a line (an area only for a single series or a stacked total). Set grain (day, week, month, quarter, year) on the date x; more than about 40 points without a grain is noise, and the check says so. A last period that is still running looks like a fall: say so in a note, or filter it out.
- **Compare categories**: bars, sorted by value (sort: -y) unless the categories have a natural order. Long category names or rankings: horizontal: true. More than about 12 categories: limit to the top ones; the rest fold into Other.
- **Parts of a whole**: a bar is usually clearer. A pie (drawn as a donut) only for 2 to 5 slices of a total that really adds up, with no negatives; the check warns beyond 6 slices.
- **Parts of a total over time or across groups**: stacked bars or a stacked area (stacked: true with groupBy).
- **Relationship between two measures**: scatter, both axes numbers.
- **Exact values, many columns, or the rows themselves**: a table, grouped if needed (x as the group, measures as columns).
- **Context and conclusions**: a text widget, with live numbers.

Never put two measures with different scales on one chart: make two charts. Keep a chart to six series or fewer (groupBy folds the rest into Other); if one series is the story, chart that one and mention the rest. Each chart answers one question, and its title says what it shows ("Revenue by region, 2024"), not how it is built.

## 5. Design defaults

The editor and the exported page already follow these; do not fight them:

- The palette is applied in a fixed order and was checked for colour-blind separation in light and dark; the grey comes last and stands for Other. A design system set on the artifact supplies its own first colours.
- Every mark has a tooltip with its exact value, axes use few ticks with short numbers (1.2K, 3M), dates read as Mar 2024 or Q1 2024, and each chart has a text label for screen readers.
- Charts are redrawn at the size they are shown, so text keeps its size at any width. Small single-series bars print their values; horizontal bars always do.
- Pick format per widget: currency (currency:EUR, currency:GBP), percent (for ratios between 0 and 1), compact for large counts, integer for counts. Money without a currency format is flagged.
- Titles in sentence case. A note (note) under a widget carries caveats: what is excluded, a running period, a change of definition.

## 6. KPI tiles

A KPI tile shows one number with what it needs to be read:

- y and agg (or a measure) give the value; format makes it readable.
- With a date x, the tile draws a small trend and the change from the period before (at the grain you set), labelled with both periods ("Apr 2024 vs Mar 2024"). compare: none turns the change off when it means nothing.
- good: down for numbers where a rise is bad (costs, churn, open bugs, response time): the change is then coloured as good when it falls.
- latest: true shows the latest period's value instead of the total (this month's revenue rather than all revenue).
- target shows progress towards a goal, with a bar and a percentage.

Lead a dashboard with three to five KPI tiles (width 1 each), then the charts that explain them.

## 7. Tables and filters

Tables are for reading values: choose the columns (y), group them when the raw rows are too many, sort them, and limit long ones; the editor pages and sorts them. Filters (set_filters) are chips above the dashboard that apply to every widget of their dataset; add them for the two or three dimensions the person will want to slice by (region, team, status). A widget-level filter fixes a widget to a subset ("only open issues"); say so in its title or note.

## 8. Text, the summary and live numbers

Write numbers from the data into text as live tokens so they stay true after a refresh or a filter: {{widgetId}} is the widget's headline number, and {{widgetId.change}}, {{widgetId.period}}, {{widgetId.vs}}, {{widgetId.target}}, {{widgetId.top}} (the leading category), {{widgetId.rows}} and {{widgetId.label}} give the rest. Give widgets readable ids (revenue, by_region) so the tokens are easy to write. A number typed by hand into text is flagged by the check; an unknown token stays visible as written.

Set a summary (set_summary) on every dashboard with three or more widgets: one sentence under the title that says what the numbers say now, with live tokens ("Revenue reached {{revenue}}, {{revenue.change}} on {{revenue.vs}}; {{by_region.top}} leads."). It is the first thing the person reads.

## 9. Formats and layout

- **dashboard**: a grid of four columns. w is 1 to 4 columns, h is 1 to 4 rows (about 150 px each). KPIs at w 1, main charts at w 2 or 3, tables at w 2 to 4 with h 2 or more.
- **analysis**: an intro and 3 to 6 sections, each a heading, a few sentences of findings and the charts that show them (add the widgets, then add_section with their ids).
- **scrolly**: steps of text beside a sticky chart that changes per step; each step makes one point.
- **short**: one striking chart with a headline (the finding), a one-line takeaway and the source, sized for sharing.

The editor often sits at about 400 px beside the chat. There the grid becomes two columns for KPI tiles and one for charts; keep titles short, avoid more than six bars with long labels in a narrow chart (use horizontal), and do not rely on a legend with many entries.

## 10. Check, then hand over

Every create, edit and read returns check: errors (a formula or widget that fails), warnings (data without a source, a stale or failing live source, a misleading chart, a token that shows nothing, a write tool as a source) and notes (craft). Fix the errors and warnings before you reply; fix the notes when they are right. read also returns the last refresh of each live source: if one failed, tell the person why (the connector is not allowed yet, not connected, or answered with an error).

When an edit moves a headline number (moved in the result), mention the change if it matters to what the person asked.

Then hand over in a few plain sentences, without pasting the dashboard into the chat:

- what it shows and the one insight worth knowing, with the actual figure;
- where the data comes from, and which numbers are sample, assumed or partial (a running month, a capped list, a page of a larger result);
- for live sources: that they refresh with the person's own access when the dashboard opens or when they press Refresh, and that the first refresh asks them to allow the connector;
- anything you could not get, and what would get it.

Do not claim a number you did not compute, and do not round away a caveat to make the story cleaner.

## 11. Comments and later changes

The person comments on widgets and can write @Vertex to call you. Answer in the thread with reply, make the change with edit, and resolve the thread when it is done. Read the dashboard again before a substantial change: the person may have edited it since your last look.
