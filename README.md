# Control Room

Run a software project with a team of AI agents. You act as founder/CTO; agents are the engineers.

Describe a project once. A planner agent breaks it into tasks, developer agents build them in
parallel and open pull requests, a QA agent tests, a reviewer agent reviews, and merge rules decide
what auto-merges. Agents stop and ask you only when your rules say a decision needs you.

## Requirements

- Node.js 22+ and npm 10+
- git

## Getting started

```bash
npm install
cp .env.example .env
npm run dev
```

- Web UI: http://127.0.0.1:5173 (Vite dev server, proxies `/api` to the server)
- API: http://127.0.0.1:4317

## Scripts

| Script              | What it does                            |
| ------------------- | --------------------------------------- |
| `npm run dev`       | Server (watch mode) + web dev server    |
| `npm run build`     | Production build of the web app         |
| `npm start`         | Server; also serves the built web app   |
| `npm run lint`      | ESLint                                  |
| `npm run format`    | Prettier (write)                        |
| `npm run typecheck` | TypeScript in every workspace           |
| `npm test`          | Vitest (shared, server, web)            |
| `npm run check`     | Format check + lint + typecheck + tests |

## Layout

```
apps/server      Node + Fastify API, SQLite, agents, dispatcher
apps/web         React + Vite + React Flow UI
packages/shared  Types shared by server and web
docs/            Architecture and design notes
```
