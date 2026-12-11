# Genji Ball Ranked

The ranked server: one Cloudflare Worker (TypeScript) that serves the API and the website, with a D1 database. Free tier only.

## Commands

| Command                    | Use                                                                               |
| -------------------------- | --------------------------------------------------------------------------------- |
| `npm ci`                   | Install                                                                           |
| `npm run dev`              | Run locally with a local D1                                                       |
| `npm run check`            | Typecheck, lint and test. What CI runs. **It must pass before a change is done.** |
| `npm run format`           | Prettier over the repo                                                            |
| `npm run db:migrate:local` | Apply migrations to the local D1                                                  |

Tests run inside the Workers runtime (`@cloudflare/vitest-pool-workers`) with every migration applied, so a test can use `env.DB` directly. The `compatibility_date` in `wrangler.toml` can't be newer than the runtime in the installed wrangler supports, or the tests fail to start.

The website is TypeScript and HTML in `site/`, built into `public/` (`scripts/build-site.mjs`): the pages are `site/html/`, and their scripts and styles get hashed names. The region head script and the banners also have Node tests (`test/*.node.mjs`), bundled with esbuild and run with browser globals stubbed. `npm run test` runs both suites.

## Code style

Follow the team's [STYLE.md](https://github.com/Genji-Ball-Team/.github/blob/main/STYLE.md); `@genji-ball-team/style` holds the config, so it's the same in every repo. `npm run check` typechecks with TypeScript 7 (the Worker, `site/` and `scripts/`, each with its own tsconfig) and lints with Prettier, Oxlint (`oxlint.config.ts`, type-aware rules included) and `gb-size`. `npm install` adds a pre-commit hook that runs them on the staged files.

- No `!`: `defined(x)` (`src/defined.ts`, `site/lib/defined.ts`) when the code makes sure a value isn't undefined, `required(x)` when it can't be null either. Both throw, since a missing value there is a bug.
- Files over 600 lines are listed in `.size-exceptions`, to be split. Nothing new goes on it.
- `site/html/` and the ``html`...` `` templates aren't reformatted by Prettier: they're the markup the pages serve.

## Config: no magic numbers

Every tunable lives in `src/config.ts`, with its default and a comment saying what it does: rating parameters, tier thresholds, limits, timeouts, accepted log versions, feature flags. Code reads `config.someValue`, never a literal.

- A wrangler.toml var can override a default (`LOG_LEVEL` overrides `logLevel`). Secrets (`BOT_TOKEN`, any key) are `wrangler secret`s, never in `wrangler.toml` or the repo.
- Unfinished features ship behind a flag in the config, off by default.
- `LOG_LEVEL=debug` should be enough to see why a log was parsed, rejected or rated the way it was. Log through `src/log.ts`, not `console.log`.

## Database

Read [docs/database.md](docs/database.md) before writing to D1: the tables, how copies of one match replace each other, bulk inserts, and the free-tier budget.

- The schema changes only through a new file in `migrations/` (`npx wrangler d1 migrations create DB <name>`). Never edit a migration that's been merged: it may already be applied in production.
- Keep the raw log of every match. Ratings and stats must be rebuildable from the stored logs alone, so a parser or rating fix can be re-run over everything. (The only raw log that may go is a shorter copy of a match whose longer copy is stored: the longer one starts with it.)
- Stay inside the D1 free tier: index what pages query, and never write rows one query at a time (50 queries per invocation): insert a table's rows in one statement from a JSON parameter, in one `db.batch`.

## Public read API

CORS and caching for every public `GET` route are added in one place, `src/public.ts`, not by handlers ([docs/api.md](docs/api.md), "Public API"). A new public route under a new first path segment (`/api/<segment>`) adds that segment to `publicReadRoutes`, and every query parameter a public route reads is listed in `publicReadParams` (the edge cache's key leaves out the rest); routes behind a token (`admin`, `host`, `upload`, `bot`) never get CORS and are always `Cache-Control: no-store`. A `POST` anyone may send (a tourney sign-up) is a public write, listed in `publicWrites`: same origin only, never cached. Public answers show only `accepted` and `void` matches.

## The log format is a contract

The format the game writes is defined in GenjiBall-CE's [`docs/ranked-log.md`](https://github.com/Genji-Ball-Team/GenjiBall-CE/blob/v1.3.3R/docs/ranked-log.md) on the `v1.3.3R` branch. The parser follows that page and never guesses past it. If the parser needs a format change, change the spec there first, in its own PR. Test the parser with the spec's example log.

## PR habits

- One topic per PR, branched from `main`. Fill in `.github/PULL_REQUEST_TEMPLATE.md`, and link the issue (`Fixes #12`).
- Match the surrounding code: `camelCase`, small pure modules where possible (the parser and rating engine don't touch D1), a test for each behaviour.
- Commits are made as `GenjiBallTeam`.

## Other repos

Ranked spans three repos in the Genji-Ball-Team org, cloned side by side in the same parent folder:

| Repo                          | What it is                                                                   |
| ----------------------------- | ---------------------------------------------------------------------------- |
| `GenjiBall-CE`                | The game. Ranked logging and the log format spec are on its `v1.3.3R` branch |
| `genjiball-ranked` (this one) | Cloudflare Worker: upload API, log parser, ratings, website                  |
| `genjiball-host-tool`         | Tauri app: watches the host's Workshop log folder and uploads matches        |

- An issue here may need work in another repo. Check that repo's issues before starting, keep one PR per repo, and link them to each other (`Genji-Ball-Team/GenjiBall-CE#132`).
- A sibling repo that isn't cloned yet: use `gh -R Genji-Ball-Team/<repo>` rather than guessing its contents. Each repo has its own `AGENTS.md`; follow it when working there.
