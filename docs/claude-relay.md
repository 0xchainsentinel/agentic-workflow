# Claude relay (personal feature)

Use **Claude Code on the web** — cloud sessions running on your claude.ai account — as Control
Room's `claude` provider when there is no Claude Code login on the machine running Control Room.
GitHub carries the messages. This lives on the `feat/claude-relay` branch and is meant to be merged
into whatever branch you run, so it is kept self-contained (see "Isolation" below).

## How it works

```
Control Room ──comment (request)──▶ mailbox PR ──GitHub event──▶ Claude cloud session
     ▲                                                                   │
     └────────────── polls PR comments ◀──comment (reply)────────────────┘
```

1. **Settings → Agents → Claude connection** = `Relay (Claude on the web via GitHub)`. Every role
   whose provider is `claude` (in any project) then goes through the relay. `direct` (default)
   keeps the Claude Agent SDK login.
2. Per project (GitHub repos only, live mode with a token): Control Room creates branch
   `control-room/relay` from the base branch with a small `.control-room/README.md`, and a **draft
   PR** "Control Room ↔ Claude" into the base branch. This PR is the mailbox. It is never merged by
   Control Room.
3. You start one Claude Code on the web session on the repo and paste the **setup prompt** the
   project's Claude tab shows. That session handles requests. It is woken by a small background
   watcher it runs itself (`gh api …/issues/<pr> --jq .comments` every 20 s; the command exits when
   the comment count changes). PR activity subscriptions alone are not enough: they wake a session
   for CI results and reviews, not for plain comments from your own account, so in the live test
   the first request was answered but later ones were not. With the watcher, replies arrive in
   about 20 to 60 seconds.
4. Control Room posts **requests** as PR comments with your token, and polls the PR's comments for
   **replies**.

## Protocol

Request comment (posted by Control Room):

```
<!-- control-room:request {"id":"rq_…","kind":"develop","branch":"task/19-save-slots","base":"main","issue":19} -->
### Control Room → Claude · develop #19 Save slots
…human-readable summary…
<details><summary>Instructions</summary>

…the role's system prompt and the full prompt Control Room would give a local agent…
</details>

Reply with one comment that starts with `<!-- control-room:reply {"id":"rq_…"} -->`.
```

Reply comment (posted by the Claude session):

````
<!-- control-room:reply {"id":"rq_…"} -->
…text…
```json
{ …the JSON block the role's instructions ask for… }
````

```

- `id`: random (≥ 96 bits), unguessable. Replies are matched by id and accepted only from the
  token owner's login or a login in `replyAuthors` (settings). Anything else is ignored.
- Kinds:
  - `chat` — a planning message. The reply is free text. Claude may update `docs/architecture.md`
    (and anything under `docs/`) on the relay branch.
  - `plan` — "finalise": the planner prompt; the reply ends with the plan JSON (same schema as the
    local planner). Control Room saves it as the draft plan → normal plan review.
  - `develop` — Control Room first pushes the task worktree's HEAD to `branch` on GitHub. Claude
    checks out that branch, implements, runs tests, commits and **pushes to that branch only**
    (never the base branch, never opens a PR), then replies with the developer JSON. Control Room
    fetches the branch into the worktree and continues its normal pipeline (it opens/updates the
    PR, QA, review, merge gate).
  - `qa`, `review` — the QA / reviewer prompt for an existing PR; reply with that role's JSON.
- One session handles requests in order, oldest unanswered first. A new session (e.g. after the old
  one was reclaimed) starts by answering every unanswered request on the PR.

## Server pieces (`apps/server/src/relay/`)

- `settings.ts` — `connection` + `replyAuthors` stored in the existing `settings` key/value table
  under keys `relay.connection`, `relay.replyAuthors` (no migration).
- `github.ts` — a small Octokit wrapper using `config.GITHUB_TOKEN` (create branch/file, draft PR,
  list/create PR comments, read a file on a branch, token owner login). Separate from
  `GitHubClient` on purpose.
- `mailbox.ts` — per project: ensure branch + draft PR, post requests, collect replies, state in
  the `settings` table under `relay.project.<projectId>` (JSON: prNumber, requests, messages,
  lastReplyAt, error).
- `provider.ts` — `RelayProvider implements AgentProvider` (`id: 'claude'`): posts the request,
  waits (polling; honours `signal`), for `develop` pushes before and fetches after, returns the
  reply text (cost 0, `costEstimated: true`).
- `service.ts` — background poller for projects with pending requests; publishes events
  (`relay.reply`, `relay.error`) so the UI updates over SSE; finalise → `planner.savePlan`.
- `routes.ts` — `GET/PUT /api/relay/settings`, `GET /api/projects/:id/relay`,
  `POST /api/projects/:id/relay/start`, `POST /api/projects/:id/relay/messages` `{ body }`,
  `POST /api/projects/:id/relay/finalise`.
- `prompt.ts` — the setup prompt for the Claude session.

### Server details

- Cancelling: when a run is cancelled (pause, shutdown, task cancel) Control Room stops waiting,
  marks the request `cancelled` and posts `<!-- control-room:cancel {"id":"rq_…"} -->`; the session
  skips requests with a cancel comment. On restart, requests of runs that died with the old process
  are cancelled the same way; chat and finalise requests stay open (their replies are still used).
- Replies must start with the reply marker (first line). The first reply per id from an allowed
  author wins; replies to answered or cancelled requests are ignored.
- Polling: `RELAY_POLL_MS` (default 10000). One poll per project at a time, shared by the background
  loop and every run waiting on that project; only projects with open requests are polled.
- `develop`: before posting, an in-progress (conflicted) merge of the base is aborted and the
  worktree's HEAD is pushed to the task branch (non-force). After the reply the worktree (Control
  Room's scratch clone under `DATA_DIR/repos/`) is reset to the fetched branch. The pipeline then
  commits nothing, pushes nothing new and opens/updates the PR as usual. If Claude pushed nothing
  on a new task, you get the usual "finished without changing any files" decision.
- Request comments are cut to fit GitHub's 65536-character limit (long review diffs are truncated).
- Run requests find their project from the run's working directory (`DATA_DIR/repos/<projectId>/…`).
- API: `PUT /api/relay/settings` takes `{ connection?, replyAuthors? }` and returns
  `RelaySettingsResponse`. Every project route returns `ProjectRelay`: `start` 200, `messages` 201,
  `finalise` 202. Errors: 404 unknown project, 400 relay not available / bad body, 409 finalise when
  the project is planning, active or done, or a finalise is already open, 502 GitHub failed.
- Events: `relay.request`, `relay.reply`, `relay.error` (and `plan.ready` after a finalise).

## Web pieces (`apps/web/src/relay/`)

- `ClaudeConnectionCard` — in Settings → Agents: Direct login / Relay, reply authors, short how-to.
- `ProjectClaudePage` — project tab **Claude** (shown when connection = relay): start the relay,
  copy the setup prompt, PR link + status (last reply, pending requests), the planning chat,
  `docs/architecture.md` from the relay branch, **Finalise plan**.

## Isolation (merging into other branches)

Core files touched, each with a one- or two-line hook:
`packages/shared/src/index.ts` (export), `apps/server/src/engine.ts` (wrap providers + start
the relay service), `apps/server/src/index.ts` (register relay routes), `apps/web/src/App.tsx`
(route), `apps/web/src/layouts/ProjectLayout.tsx` (tab), `apps/web/src/pages/Settings.tsx`
(card). Everything else is new files.
```
