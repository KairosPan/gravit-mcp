# AGENTS.md — for coding agents

Read by Codex, and by Claude Code through `CLAUDE.md`.

- Three packages, each with its own lockfile: the root (the hub, `src/`), `market/` and `account/`.
- Keep every suite green: `npm test && npm run typecheck` at the root; after a change under `market/`, its
  suite and `account/`'s (account's tests import `../market/src`); after a change under `account/`, its own.
- The services' own READMEs (`market/README.md`, `account/README.md`) are the facts on mechanism.
- A service never gains power through the hub: the hub forwards calls, it does not sign, hold keys, or widen
  a seat's grant. Writes stay off unless `--writes`/`GRAVIT_WRITES=1`.
- Tests never reach a real Account or Market: point them at a dead URL (`http://127.0.0.1:9`), a temporary
  `HOME`, and `PORTFOLIO_SEAT_KEYS=sim`.
- gravit-agent (the face and dsh) is a client of this repo; a change to a tool's name or shape is a change
  to its prompts too.
- Commit messages go in a file and through `git commit -F`.
