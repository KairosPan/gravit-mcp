# AGENTS.md — for coding agents

Read by Codex, and by Claude Code through `CLAUDE.md`.

- Four packages, each with its own lockfile: the root (the hub, `src/`), `market/`, `account/` and `face/`.
  `profile/` and `desk/` are texts the face serves and reads.
- Keep every suite green: `npm test && npm run typecheck` at the root; after a change under `market/`, its
  suite and `account/`'s (account's tests import `../market/src`), one at a time (both bind ports 4701–4705 and
  4800); after a change under `account/`, its own; after a change under `face/`, `profile/` or `desk/`, the
  face's (`cd face && npm test && npm run typecheck`; `tests/profile.test.ts` reads `profile/` and `desk/`).
- The services' own READMEs (`market/README.md`, `account/README.md`, `face/README.md`) are the facts on
  mechanism.
- A service never gains power through the hub: the hub forwards calls, it does not sign, hold keys, or widen
  a seat's grant. Writes stay off unless `--writes`/`GRAVIT_WRITES=1`.
- `face/` keeps no dsh and calls no model: no `@deepseek-ai/` import, dependency or lockfile entry
  (`face/tests/no-dsh.test.ts`). A model's work is the connected agent's.
- Tests never reach a real Account, Market, memory or home: point them at a dead URL (`http://127.0.0.1:9`), a
  temporary `HOME`, `GRAVIT_HOME` and `GRAVIT_MEMORY_HOME`, and `PORTFOLIO_SEAT_KEYS=sim`. A face test that
  starts the face's MCP or the desk imports `./helpers/no-market.ts` then `./helpers/no-memory.ts` first.
- Never start `npm run desk` against the owner's Account or home: it sends to the owner's phone. A desk you
  start runs on a temporary `GRAVIT_HOME` with `FACE_ACCOUNT_URL=http://127.0.0.1:9`, or a fake phone.
- `market/`, `account/`, `face/`, `profile/` (gravit-agent's `dsh/` and `roles/`) and `desk/` are copies of
  gravit-agent's; gravit-agent keeps its own and is not changed from here. A change to a tool's name or shape
  here does not reach gravit-agent's prompts.
- Merging from gravit-agent again: `git subtree split --prefix=<dir> <gravit-agent ref>` then
  `git subtree merge --prefix=<dir> <split>` for `market`, `account`, `face`, `desk`, and `profile` (from `dsh`)
  and `profile/roles` (from `roles`). In `face/`, the files gravit-mcp deleted come back as delete/modify
  conflicts: keep them deleted. The files cut in place keep their names (`desk.ts`, `desk-tools.ts`,
  `desk-session.ts`, `desk-conversation.ts`, `conversation.ts`, `annotator.ts`, `firing.ts`, `room-rules.ts`,
  `routines.ts`, `news-judge.ts`, `market-row.ts`, `account-seat.ts`, `account-proxy.ts`, `market-proxy.ts`,
  `upstream-proxy.ts`, `seat.ts`, `channels.ts`, `strategy-memory.ts`, `memory.ts`, `version.ts`, the analog
  and read-through rows): take upstream's change to what they kept, and none to what they cut.
- Commit messages go in a file and through `git commit -F`.
