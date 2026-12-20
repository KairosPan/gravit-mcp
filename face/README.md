# face/ — gravit without dsh and without a model

gravit-agent's face hosted DeepSeek Harness (dsh) and a model, served a page, and ran gravit's conversation, its
tasks, its debates and its desk. This is what is left of it when the model and dsh are taken away: the code that
needs neither, served two ways.

- **`src/mcp.ts`** — a stdio MCP server (the hub mounts it as `face`; any client can mount it alone with
  `npm run mcp`). Its tools, prompts and resources are in the root README. It holds no key, signs nothing, and
  writes only under `GRAVIT_HOME`.
- **`src/desk-main.ts`** — the always-on desk (`npm run desk`): the watch and the phone bridge, with no
  annotation, no judge and no agent. See the root README's "The always-on desk".
- **`scripts/desk.ts`** — the desk's switch and the follows' answers (`npm run desk:ctl -- …`).

## What is here, and from where

| Part | Files | In gravit-agent |
|---|---|---|
| tools | `src/mcp-tools.ts` over `plugins/analog`, `plugins/readthrough`, `src/desk-tools.ts`, `src/news-tools.ts`, `src/follow-tools.ts`, `src/brief.ts`, `src/report.ts` | dsh rows and tools a dsh agent called |
| texts | `src/profile.ts` over `../profile/`, `../desk/STANDING*.md` | `dsh/profile/`, `dsh/skills/`, `roles/`, `GRAVIT.md` |
| the desk | `src/watch.ts`, `src/news-step.ts`, `src/phone-bridge.ts`, `src/phone.ts`, `src/desk.ts`, `src/desk-outlet.ts`, the calendars, the book, the ledgers | the desk inside the face |
| reads | `src/upstream.ts` over `src/upstream-proxy.ts`, `src/market-proxy.ts`, `src/account-proxy.ts` | the page's `/data/*` proxies |

Not here, and why: the page, the conversation, tasks, debates, bots, roles as tools, the desk's model turns
(why-it-moved, plan checks, the brief and report written, routines, the news judge and briefs), Gate 2 and the
memory gate — each was a dsh session or a model call, or a card the page answered. A connected agent does that
work with its own model; `desk_brief`, `desk_report` and the prompts give it what the face gave its own turns.

Many comments in the kept files still describe gravit-agent's face (dsh, the page, `$DSH_HOME`): they are kept so
a merge from gravit-agent stays readable. A file's header says what it is here when it changed. gravit-agent's own
README for the face (its contracts, drills and upgrade notes) is in gravit-agent.

## Tests

```bash
npm test && npm run typecheck     # offline: fakes for the Market, the Account and the phone; temp homes
```
