# Automation tasks addons

Extras for dsh's own **Automation tasks** (`@deepseek-ai/dsh-schedule` and its
page, `@deepseek-ai/dsh-client-ui-schedule`). dsh's page stays the place
where a task is created, scheduled, paused, run now and deleted, and where
its deliveries are listed. This bundle adds, on those same tasks:

| Addon | What it does |
| --- | --- |
| GitHub event trigger | A signed GitHub webhook (push, pull request, review, issue, comment, release, workflow run, check suite, create, delete), filtered by `owner/repo` and actions, starts a run with the event summary and payload. |
| API trigger | A `POST` with `Authorization: Bearer <secret>` starts a run; a JSON `{"input": "..."}` (or a text body) is handed to it. |
| Model and permission mode | Each run's new session uses the task's model and permission mode (only that session; the person's default model does not change), plus a capability profile and the background lane of the model queue when those plugins are there. |
| Acceptance checks | After the run's turn ends, the task's checks (`@local/vertex-kit/acceptance`: files, Git state, HTTP, PR and CI) run in the session's folder: `verified`, `unverified` (no checks) or `failed`, with the evidence. |
| Result webhook | After every run, or only after failures: `{title, message, task, run}` in JSON, with ntfy `title` and `tags` headers. |
| Auto-pause | Three failed runs in a row pause the task; resuming it on dsh's page clears the note. |

There is no separate page. Open a task on dsh's Automation tasks page (or in
its right-sidebar tab) and its **Rule** tab ends with an **Addons** section:
the triggers, model, permission mode, checks and result webhook of the task,
the webhook address and secret, its last runs with their check evidence, and
an *Edit addons* button. AI drafting of a task is dsh's own: *New* on its page
opens a chat where the agent writes the task.

dsh's task panel has no extension point, so the client finds it in the page
(the `<aside id=X>` whose tabs are `X-rule-tab` and `X-records-tab`, the
selected row naming the task in `aria-describedby`, the sidebar tab matched by
title) and renders the section into the Rule tab through a portal from a
`shell.overlay` entry. A dsh release that changes that markup needs a check
here before `engines.dsh` is widened.

## How it sits on dsh

Only public seams of dsh 0.2.3, no dsh file is changed:

- Triggers call `schedule.submit(id, {text})` (dsh's source delivery): the
  run is one more delivery of the task, with dsh's own admission (a task
  delivers at most once a minute; a busy task answers `202 {ignored}`). A task
  with only GitHub or API triggers holds a single dsh run on 1 January 9999,
  which the addons read as "no schedule".
- The run's settings are applied in the `schedule/resolve-agent` waterfall,
  when dsh creates the run's session and before it sends the instructions.
  For a task that creates a session at every run, the session id dsh reserved
  is read from the Schedule domain the service opened (`schedule.ready`).
- Outcomes: on `schedule/changed`, a new `lastDelivery` of a task becomes a
  run, followed in its session until the turn that answers the delivered
  message ends (at most 6 hours, then `uncertain`).

Not carried over from the older Automation tasks plugin: multi-step workflow
tasks (dsh always sends a prompt to a session; they stay in `tasks.json`),
the connector subset note (dsh sends the task's prompt as it is), and drafting
from a sentence (dsh's *New* does it with the agent).

## Tasks of the older plugin

At its first start, the bundle moves the tasks of the older Automation tasks
plugin (`$DSH_HOME/automations/tasks.json`) into dsh's list: same name,
instructions and schedule, a new session at every run in the same workspace,
paused when they were paused or disabled, with their triggers, model,
permission mode, checks, webhook, secret and run history as addons. Their
webhook address stays the same. The file is renamed
`tasks.moved-to-dsh.json`; workflow tasks stay in `tasks.json`.

## HTTP API

Kept for the iPhone and Mac apps, the project settings and the gate. Behind
dsh's own auth, except the hook route, reached through the gate's
`POST /__hooks/<login>/<task>` door (`gate/hooks.mjs`).

| Route | Body | Answer |
| --- | --- | --- |
| `GET /api/automations/state` | | `{tasks: Task[], options}` |
| `POST /api/automations/act` | `{action: 'create', task}` | `{task}` (a dsh task, its addons) |
| | `{action: 'update', id, task}` (partial) | `{task}` |
| | `{action: 'pause' \| 'resume' \| 'rotate', id}` | `{task}` |
| | `{action: 'run', id, input?}` | `{run, task}` |
| | `{action: 'verify', id, runId}` | `{run, task}` |
| | `{action: 'delete', id}` | `{deleted}` |
| `POST /api/automations/hook?task=<id>` | GitHub webhook or API call | `202 {ok, run}`, `202 {ok, ignored}`, `200 {pong}` or `404` |

`Task`: `id` (dsh's), `name`, `prompt`, `status` (`active | paused | disabled
| ended`; `disabled` = paused by the addons), `schedule` (the kit's rule:
hourly, daily, weekdays, weekly, monthly, once; or null), `custom` (true when
dsh's timing is one the rules cannot say), `github`, `api`, `secret`,
`permission`, `model`, `workspaceId`, `cwd`, `target`, `checks`, `notify`,
`projectId`, `capabilityProfileId`, `nextRunAt`, `runs` (newest first: `{id,
trigger: schedule | manual | github | api, startedAt, finishedAt, status:
running | verified | unverified | failed | uncertain | interrupted, sessionId,
error, receipt}`), `running`, `label`, `hookPath`, `disabledReason`,
`createdAt`, `updatedAt`.

A rule becomes dsh's `daily`, `weekly` (weekdays), `cron` (hourly, monthly),
`rrule` (the 31st: the last day of the month) or `at` (once). dsh's own
guided rules read back as rules.

## Storage

`$DSH_HOME/automations/addons.json` (file 0600, directory 0700, atomic
writes): the addons by dsh task id. The addons of a task deleted on dsh's page
go with it.

## Tests

`node plugins/automations/automations/test.mjs`: rules to dsh timings and
back, task checks, hook verification, the move of older tasks.
