# cli-open-mcp report

Issue #115 (open a worktree's review from other tools), stream WS5 (`apps/cli`). This report covers **part 1, the
`octopus-diff open` command** (PR 1, branch `feat/cli-open-command`, 2026-11-30). Part 2, the `octopus-diff mcp`
server, lands in PR 2 (branch `feat/cli-mcp-server`, stacked on this one) and adds its own sections here. Not pushed,
no PR yet. DECISIONS #631-#637.

## Shipped

- **`octopus-diff open [path] [--scope <kind>] [--print]`** (`apps/cli/src/commands/open.ts`, `runOpen`):
  1. resolves the worktree root from `path` (default `.`, any file or directory inside it), before contacting the
     daemon;
  2. connects with `connectToDaemon`, unchanged, so a missing or unverified daemon fails like `add` (exit 1);
  3. finds the worktree by path in `GET /api/projects`; when no present row has that path it registers the
     repository with `POST /api/projects` (stderr: `registered: <name> <path>`, only when the answer says
     `created: true`) and waits, bounded, until it is listed;
  4. builds `<daemon url>/?worktree=<id>&scope=<kind>`;
  5. with `--print`, writes exactly that link and a newline to stdout; otherwise prints `opening <name> · <branch>
     (<root>) at <link>` and hands the browser the link plus `#token=` through the 0600 launcher file. A browser that
     fails to open is a warning that never contains the token (exit 0).

  Exit codes: 0 opened or printed; 1 not inside a git worktree, path missing, invalid `.git` file, no daemon,
  unverified daemon, registration or discovery failure; 2 usage error.
- **Worktree lookup** (`apps/cli/src/worktree-lookup.ts`): `resolveWorktreeRoot`, `gitEntryKind` (stops where git's
  discovery stops: symlinked `.git` followed, a `.git` directory needs `HEAD` and a common dir with `objects/` and
  `refs/` or the walk goes on, a `.git` file needs a valid `gitdir:` line within 4096 bytes or the walk fails, a `.git`
  that exists but cannot be read ends the walk), `worktreeCommonDir` (the realpath'd common git dir), `samePath` (case-insensitive on win32 only),
  `findWorktree` (present rows only), `locateWorktree` (GET; for a new worktree of a scan-discovered project, a poll
  and no POST; otherwise POST only when needed, then a poll bounded by 5 s of `deps.now()` and 20 polls). No `git` process.
- **Links** (`apps/cli/src/urls.ts`): `OPEN_SCOPES` (`review`, `working`, `staged`, `unstaged`, `branch`; checked
  against the contracts' `ScopeKind`), `isOpenScope`, `worktreeUrlFor` (token-free; `branch` adds `working=1`),
  `withAuthFragment` (only ever passed to the opener).
- **Arguments and help** (`apps/cli/src/args.ts`, `apps/cli/src/cli.ts`): `OpenFlags`, `parseOpen` (help first, then
  at most one non-empty path, then `--scope`; `commit` gets an explanation), the usage row and `help open`.
- **`CliDeps.sleep`** (default `node:timers/promises` `setTimeout`; the test deps resolve at once).
- **Tests**: `test/urls.test.ts` (9), `test/worktree-lookup.test.ts` (33), `test/open.test.ts` (30 with the
  `it.each` rows), `open` cases in `test/args.test.ts`, one real-daemon case in `test/integration.test.ts`, and
  `test/readme.test.ts` now also checks every `help open` option and every scope against the README. Every `open`
  test asserts the fake token is absent from stdout and stderr, including one where the opener throws an error that
  contains the tokenized URL. Exported test helpers: `fakeDaemonRoutes`, `worktreeItem`, `projectWith`
  (`test/helpers.ts`).
- **Docs**: README (usage line, commands table row, the section "Open a worktree's review from other tools" with
  the shell alias, T3 Code project script and herdr watcher use cases, and `open` in the security model), DECISIONS
  #631-#637.

Commits (one-line Conventional Commits, no trailer, per the user's instructions):

- `5264e71 refactor(cli): move openOrWarn to a shared module`
- `55c2d78 feat(cli): build token-free worktree deep links`
- `08d0dfb feat(cli): resolve worktree roots and look them up by path`
- `dae5520 feat(cli): add the open command`
- `3714068 docs(cli): document the open command` (this report, README, DECISIONS, the README test)

Review fixes (the verifiers' findings on the commits above):

- `6c4ab15 fix(cli): report registered only when the daemon created the project`: `locateWorktree` returns
  `registered: added.created`, so a new linked worktree of a project the daemon already knows no longer prints
  `registered:`, and the give-up error says "<name> is already registered but …" in that case (DECISIONS #634, #637).
- `0abdebe fix(cli): stop the worktree walk-up where git stops`: `isGitEntry` became `gitEntryKind`; an empty or
  broken `.git` directory is skipped (it used to be taken as the root, so `open` POSTed it and the daemon registered
  the enclosing repository), and a regular `.git` file without a valid `gitdir:` line, or larger than 4096 bytes, is an
  error instead of a silent walk to the parent (DECISIONS #635, README).
- `98e17ea docs(cli): fix open's exit codes and launcher lifetime`: `help open` lists "the path does not exist" among the
  exit-1 causes, and the README no longer calls the launcher file short-lived for one-shot commands (`open`,
  `status --open` exit before its one-minute timer; the next open removes it).

Code review fixes (a high-effort review of the whole branch):

- `04c0b6a fix(cli): harden the worktree lookup of open`: a new linked worktree of a project that came from a scan
  root is waited for (poll of `GET /api/projects`) and never POSTed, since the POST would set `scanRootId = null`
  and detach the project from its scan root without a word; a `.git` that exists but cannot be read (dangling
  symlink, `EACCES`, `ELOOP`) ends the walk with exit 1 instead of climbing to a parent repository; a `.git`
  directory's `commondir` must point to a directory with `objects/` and `refs/`; the unused `register: false`
  option is gone (DECISIONS #634, #635, README).
- `f290e4f refactor(cli): keep openOrWarn in serve`: `open` never used the shared module, so the move is undone.
- `c47219e fix(cli): validate open --scope with the contracts schema`: `--scope` goes through `ScopeKindSchema`
  (AGENTS.md: validate inputs with the contracts' zod schemas), then is narrowed to the five kinds (#636).

## Verification

macOS (Darwin 24.6.0), Node 26, pnpm 12.16.1. All commands from the worktree root.

| When | Command | Result |
|---|---|---|
| Baseline, before part 1 | `pnpm --filter octopus-diff test` | 12 files passed, 2 skipped; 178 passed, 19 skipped |
| Commit 1 (openOrWarn move) | `pnpm --filter octopus-diff lint` / `typecheck` / `test` | pass / pass / 178 passed, 19 skipped (unchanged) |
| Commit 2 (links) | same | pass / pass / 13 files; 187 passed, 19 skipped |
| Commit 3 (lookup) | same, plus `pnpm --filter @octopus-diff/desktop typecheck` | pass / pass / 14 files; 213 passed, 19 skipped; desktop typecheck pass. Two new expectations were wrong on the first run (an escaped `\n`, a gitfile line cut by the bounded read) and were corrected |
| Commit 4 (`open`) | same, plus desktop typecheck | pass (52 files) / pass / 15 files passed, 2 skipped; 250 passed, 19 skipped; desktop typecheck pass |
| Commit 4 | `vitest run test/integration.test.ts` | 2 passed, 2 skipped (the built-bin cases, no `dist/` yet) |
| Commit 5 (docs) | `pnpm --filter octopus-diff lint` / `typecheck` / `test` | pass (52 files) / pass / 15 files passed, 2 skipped; **252 passed, 19 skipped** (+2: `help open` options and the scopes row in `readme.test.ts`) |
| Commit 5 | `pnpm lint` (whole repo + `credits:check`) | exit 0; "credits: up to date (156 shipped packages, 19 dev tools)"; 4 Biome warnings and 1 info, all in `apps/daemon/test` and `apps/web/test`, untouched here |
| Commit 5 | `pnpm check` (199 s) | **exit 1**. Lint, `credits:check`, typecheck (every package) and build (every package, desktop included) passed; contracts 151, forge 101 (+5 skipped), web 551 passed. Then 4 timeouts under the parallel load, all in packages this PR does not touch: git-core `lanes`, `untracked-heavy`, `diff-from-summary` (2), and fixtures `merge-noise`, `readonly-proof` (2) ("Test timed out in 5000ms" / 20 s); the recursive run then stopped the other packages |
| Commit 5, after `pnpm check` | each package alone: `pnpm --filter <pkg> test` | git-core 37 files, 534 passed, 23 skipped; fixtures 6 files, 58 passed, 1 skipped; **cli 17 files, 271 passed, 0 skipped** (with `dist/` built, the two built-bin integration cases run too); daemon 59 files, 608 passed, 6 skipped; desktop 27 files, 475 passed, 1 skipped; e2e (vitest) 5 files, 27 passed; `pnpm test:scripts` 34 passed |

| Review fixes, each commit | `pnpm --filter octopus-diff lint` / `typecheck` / `test` | pass (52 files) / pass / 17 files; 274 passed (fix 1), then 277 passed (fix 2 and the docs commit), 0 skipped. The new tests failed before each fix (4 for fix 1, 5 for fix 2) |
| After the review fixes | `pnpm --filter octopus-diff build`, then `vitest run test/integration.test.ts` | build pass; 4 passed (real daemon `open --print` from a subdirectory and a linked worktree, and the built-bin cases against the rebuilt `dist/`) |
| After the review fixes | `pnpm lint` (whole repo + `credits:check`) | exit 0; 692 files, no fixes; "credits: up to date (156 shipped packages, 19 dev tools)"; the same 4 warnings and 1 info outside this PR |
| After the code review fixes | `pnpm --filter octopus-diff lint` / `typecheck` / `build` / `test` | pass (51 files) / pass / pass / 17 files, **283 passed**, 0 skipped (the built-bin integration cases included). The new scan-project tests fail on the code before the fix (it POSTs) |
| After the code review fixes | `pnpm --filter @octopus-diff/desktop typecheck`, `pnpm lint` | pass; exit 0, 691 files, "credits: up to date (156 shipped packages, 19 dev tools)" |

So `pnpm check` is not green on this machine in one run: the failing tests are timing-bound git-core and fixtures
tests that pass when their package runs alone, and no file they test changed here. It must be green (or the
timeouts explained by the lead) before the PR is opened. Not done yet: the manual run against a dev daemon on :7429 (`pnpm dev`) from a main worktree, a linked worktree, a
subdirectory, an unregistered temp repository and a directory outside any repository. The real-daemon integration
test covers the subdirectory and linked-worktree cases with `--print`.

## Decisions

DECISIONS #631-#637: a new `open` command, `serve` unchanged (#631); no daemon means exit 1 with `add`'s hint, no
auto-start (#632); the desktop app's daemon still gets the system browser, window focus is a WS6 follow-up (#633);
`open` registers unknown repositories, `--print` included, and POSTs only when GET has no present row, because POST
makes a scan-discovered project explicit (#634); lookup by real path, missing rows never match (#635); token only in
the launcher's fragment, `--print` and every message token-free, the opener's error never echoed (#636); the bounded
wait after registering (#637). Question 4 and the MCP server's registration policy are decided in PR 2.

## Contract changes

None. `OPEN_SCOPES` is a CLI-side subset checked with `satisfies readonly ScopeKind[]`.

## Dependencies

None added or removed; no `package.json` or lockfile change, so `pnpm credits` was not needed and `pnpm credits:check`
passes.

## Known gaps

- **Desktop focus**: with the desktop app's daemon, `open` opens the system browser, not the app window (#633).
- **Every `open` opens a new browser tab**; there is no "reuse the tab that shows this daemon".
- **`--print` links carry no token**: a browser that never signed in at that exact origin shows "Not authorized"
  until `octopus-diff status --open` is run once in it (README).
- **`--print` may write to the registry** (it registers an unknown repository); documented, by design (#634).
- **No Windows ↔ WSL path translation**: run `open` on the side the daemon runs on.
- **Latency**: each `GET /api/projects` may wait up to about 5 s for first summaries and reviews, so the first `open`
  on a busy daemon can be slow; the poll after a POST is bounded but each GET is not.
- A bare repository, or a path inside a bare git dir, is reported as "not inside a git worktree".
- The MCP server (part 2) is not in this PR.

## Notes for integration

- The verifiers' `pnpm check` also went red on flakes outside this PR, which is not allowed to touch them:
  forge `test/details.test.ts:487` ("retries with the basic variants on unknown fields") times out at 5000 ms under
  the parallel run (passes alone, 101 passed / 5 skipped), and git-core `test/untracked-heavy.test.ts:745` failed
  once in a serial run (numstats 2 expected, 1 received; passes alone). Suggested fixes for their owners: a per-test
  timeout (for example 15 s) or a higher `testTimeout` in `packages/forge/vitest.config.ts`, and a look at the
  load sensitivity of the git-core case (WS1).

- Merge order: PR 1 first, then rebase PR 2 (`feat/cli-mcp-server`) onto `main`. Neither touches contracts, daemon,
  web, desktop, `package.json` or the lockfile.
- DECISIONS numbers #631-#637 assume #630 is still the highest on `main`; renumber if `main` gains entries first. PR 2
  continues from #638.
- Commit messages follow the user's global instructions (one-line Conventional Commits, `feat(cli): …`, no trailer)
  instead of AGENTS.md's `<area>: <what>` with a `Co-Authored-By:` trailer.
- For PR 2: `locateWorktree(client, root, deps, { register })` already supports a read-only lookup
  (`register: false` throws a CliError naming `open`/`add`), `LookupClient` is
  `Pick<ApiClient, 'listProjects' | 'addProject'>` so the token never reaches it, and `fakeDaemonRoutes` in
  `test/helpers.ts` serves health and `GET`/`POST /api/projects`.
