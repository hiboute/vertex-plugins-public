# project-threads

Projects as in the Claude app: every project has a **project chat** (a session of the
`coordinator` agent preset) and the work is done in **threads**, chat or code sessions the
coordinator starts, follows and reports on. The person can open any thread and talk to it.

- Coordinator tools: `start_thread`, `message_thread`, `read_thread`, `list_threads`,
  `resolve_thread`, `stop_thread`, `list_hosts`, `move_thread`.
- Where a thread runs: `start_thread` takes `host` (`cloud`, the default; `sandbox`, a Coder
  workspace of its own when the Coder dev box plugin is active; or a computer running Vertex for
  Mac, by name such as "Mac mini") and `folder` on that computer (default: the project's first
  folder on it in project settings; with a repository, its clone under `~/Vertex`). The project
  setting "Your computer: Off" keeps threads off the computers. `move_thread` moves a started
  thread between the cloud and a computer with its conversation (environments' move: branch,
  commits, uncommitted changes or files; the old folder is stashed). Every thread view has
  `host: {kind: cloud | sandbox | device | ssh, name, deviceId?, path?}`.
- Thread tools: `update_progress` (a header, a blank line, then one step per line marked
  done, in progress or not started; shown as "3/5" and a checklist) and `message_coordinator`.
- When a thread ends a turn, waits on the person or stops on an error, the project chat is woken
  with a `[Thread report]` notice (debounced, at most 40 an hour per project).
- State: `$DSH_HOME/project-threads/state.json`.
- Routes: `GET /api/project-threads/project?projectId=`, `GET /summary`, `GET /of?sessionId=`,
  `GET /hosts?projectId=[&sessionId=]` (hosts, and where that thread runs and its last move),
  `POST /act` (`coordinator.ensure`, `thread.new` with `host`/`folder`, `thread.move`
  `{sessionId, to: 'cloud' | <computer>, folder?}`, `thread.resolve`).
- **Talk mode** (`talk.js`, `socket.js`): a live voice conversation in the project chat. A button in
  the message box turns it into a voice bar (mute, type instead, end). The voice service (OpenAI
  Realtime protocol, PCM 24 kHz) hears the person, answers aloud and calls the coordinator's tools;
  what is said on both sides, the threads it starts and their reports are written in the project
  chat, because the voice stands in for the chat's model while it is open. `GET /talk` says whether
  it is available; `WS /talk?projectId=` is the conversation (its messages are listed at the top of
  `talk.js`). It needs `VERTEX_TALK_URL` and `VERTEX_TALK_TOKEN`, which Vertex gives when its
  `TALK_BASE_URL` is set; without them there is no button. When the service lists its voices (`GET /realtime/voices`), the +
  of the bar also chooses the one that answers: `GET /talk/voices`, act `talk.voice`, kept for the
  person. One conversation at a time for a person; it ends after ten minutes of silence.
- Web: a project opens on its project chat; the right sidebar has a Threads tab (Threads,
  Artifacts, Project); the strip above the composer shows the project chat's counts, or in a
  thread a way back and the progress pill. iPhone, iPad and Mac: `ios/Harness/UI/ThreadsView.swift`,
  `ThreadBanner.swift`, `ProjectHomeView.swift`.
