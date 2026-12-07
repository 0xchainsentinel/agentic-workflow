# Agents and model providers

## Roles

| Role      | Access     | What it does                                                                                          |
| --------- | ---------- | ----------------------------------------------------------------------------------------------------- |
| Planner   | read-only  | Reads the brief and the repo; returns milestones and tasks with acceptance criteria and dependencies. |
| Developer | read/write | Works on one task in its own git worktree and branch. Ends with "done" or "needs a decision".         |
| QA        | read/write | Runs the project's test command (and CI checks), then verifies each acceptance criterion.             |
| Reviewer  | read-only  | Reviews the PR diff against the checklist in the repo's `AGENTS.md`.                                  |

Every role ends its reply with a JSON block; the server validates it (`apps/server/src/agents/output.ts`).
Prompts are in `apps/server/src/agents/prompts.ts`.

The platform, not the agent, does the git and GitHub work: it creates the worktree, commits, pushes,
opens the pull request, comments results on the PR and moves the issue's status label. Agents only
change files.

## Providers (v1)

Agents talk to models through one interface, `AgentProvider` (`apps/server/src/providers/types.ts`):

```ts
interface AgentProvider {
  id: ProviderId;
  run(req: AgentRunRequest): Promise<AgentRunResult>; // text + cost + tokens
}
```

v1 ships three implementations. You pick one per project and per role in project settings.

| Provider | SDK                              | Auth (v1)                                                             | Cost reporting                                                  |
| -------- | -------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------- |
| `claude` | `@anthropic-ai/claude-agent-sdk` | The Claude Code login on the server machine (`claude`, then `/login`) | Reported per run by the SDK (an estimate on subscription plans) |
| `codex`  | `@openai/codex-sdk`              | The Codex CLI login on the server machine (`codex login`)             | Tokens only; set `CODEX_USD_PER_MTOK_IN/OUT` to estimate        |
| `mock`   | none                             | none                                                                  | Fixed $0.05 per run                                             |

Sign in once on the machine that runs the server, either in a terminal there or in the app: open
**Terminal** in the rail (or press <kbd>Ctrl</kbd>+<kbd>`</kbd>) and press **Sign in to Claude** (runs
`claude`; then type `/login`) or **Sign in to Codex** (runs `codex login`). The built-in terminal is
on while the server listens on 127.0.0.1; see [Terminal](../README.md#terminal) for its security model
and `ENABLE_TERMINAL`.

Set `AGENT_PROVIDER_OVERRIDE=mock` (with `GITHUB_MODE=fake`) to watch the whole flow without any account.

Both SDKs also accept API keys (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`) if you set them in the
server's environment; v1 is designed and tested around the subscription logins.

## Planned: any model, including local ones

v1 is an MVP limited to Claude and Codex with subscription login. The provider interface is the
extension point for what comes next:

- **Any SDK-based model**: a provider per vendor SDK (OpenAI Agents SDK, Google Gemini, Mistral, …),
  configured with API keys from the settings screen instead of a machine login.
- **Local models**: an OpenAI-compatible provider pointed at Ollama, LM Studio, vLLM or llama.cpp
  servers (`baseUrl` + model name), run through a generic coding-agent loop (read/edit files, run
  commands) since local models don't ship their own agent runtime.
- **Per-provider pricing** so the weekly budget is exact for every backend, and model fallbacks
  when a provider is down or over its limits.

To add one: implement `AgentProvider`, add its id to `ProviderId` in `packages/shared/src/types.ts`,
register it in `apps/server/src/providers/index.ts`, and add it to the provider pickers in the UI.

## Safety

Developer and QA agents can run any command inside their worktree with your user's permissions
(the Claude provider runs with permissions bypassed; Codex uses its `workspace-write` sandbox).
Run Control Room on a machine or VM dedicated to it, with a GitHub token scoped to the project
repositories only. The server listens on 127.0.0.1 and has no login.

## The repo's AGENTS.md

Agents read the repository's `AGENTS.md` (and `CLAUDE.md`) for conventions. The reviewer uses its
`## Review checklist` section if there is one (otherwise the whole file, otherwise a default
checklist). A starting point: [`docs/AGENTS.template.md`](AGENTS.template.md).
