# AGENTS.md

Guidance for the AI agents working on this repository (Control Room reads this file).

## Project

One paragraph: what this is, the main modules and where they live.

## Commands

- Install: `npm ci`
- Test: `npm test`
- Lint: `npm run lint`

## Conventions

- Language/style rules the code follows.
- Where tests go and what they must cover.
- Things never to do (e.g. edit generated files, commit secrets).

## Review checklist

- The change does what the issue asks, and nothing unrelated.
- Tests cover the new behaviour and pass.
- No new dependency or build/CI change unless the issue asks for it.
- Public interfaces (exports, APIs, file formats, save data) are unchanged unless the issue asks.
- Errors and edge cases are handled; no secrets, debug leftovers or dead code.
