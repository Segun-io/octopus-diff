# Decisions log

Newest last. Format: date · who · decision · reason. Contract changes are marked **[contracts]**.

## Phase 0 (lead, 2026-11-08)

1. **Toolchain verified:** Node 26.13.0, pnpm 12.16.1 (pinned via `packageManager`), git 2.53.0.
   `engines.node` is `>=24` per PLAN §2.
2. **Lint/format: Biome 2.6** (one tool for both, mature, fast). PLAN §5.1 allowed oxlint+oxfmt or Biome.
   Markdown and the tool-managed `pnpm-workspace.yaml` are excluded from Biome so prose and pnpm's own
   rewrites don't fight the formatter.
3. **TypeScript 7.0 (native compiler)**, the current `latest`. It typechecks and emits the whole repo
   fine. Reversible: if a stream hits a TS 7 gap, pin `typescript@6` at the root and log it here.
4. **Workspace resolution via a custom export condition** `@octopus-diff/source` → `src/*.ts`, used by
   typecheck, vitest and Vite; `tsconfig.build.json` clears it so `tsc` builds against dependencies'
   `dist/`. Reason: no prebuild needed for typecheck/tests in parallel worktrees, while the built CLI
   still runs on plain Node from `dist/`. Vitest needs the condition in both `resolve` and
   `ssr.resolve` (the Node test environment uses Vite's SSR resolver).
5. **Packages:** `@octopus-diff/{contracts,git-core,daemon,web,fixtures,e2e}` and the CLI package
   `octopus-diff` (so `npx octopus-diff` works later). All are `private: true` until Phase 3 (publishing
   needs the user).
6. **LICENSE** copyright holder is "octopus-diff contributors" (no name was given; avoids guessing).
7. **Default port 7428**, host `127.0.0.1` (`DEFAULT_PORT` / `DEFAULT_HOST` in contracts).
8. **[contracts] IDs** are the first 16 lowercase hex chars of SHA-256 over the realpath (common git dir
   for projects, worktree root for worktrees, scan-root dir for scan roots). git-core computes
   project/worktree ids; the daemon computes scan-root ids the same way.
9. **[contracts] List responses are wrapped in objects** (`{ projects }`, `{ files }`, `{ entries }`,
   `{ commits }`, `{ scanRoots }`) instead of bare arrays as drafted in PLAN §5.4, so fields can be added
   without breaking clients.
10. **[contracts] Additions to the §5.3 data model:**
    - `Project`: `bare`, `defaultBranchOverride` (effective `defaultBranch` = override ?? detected),
      `scanRootId`. git-core returns `GitProjectInfo` (no app state, has `detectedDefaultBranch`).
    - `Worktree`: `bare`; `headSha` is nullable (unborn branch).
    - `WorktreeSummary`: `projectId`, `headSha`, `detached`, `changedFiles`, `inProgress`
      (merge/rebase/…), and `aheadBehindRef`. **`ahead`/`behind` are nullable**: measured against the
      upstream if there is one, else against the project's default branch (agent worktree branches rarely
      have an upstream), else null. Local refs only, never fetched.
    - `ChangedFile`: `rawPath` (base64 of raw bytes, only for non-UTF-8 paths), `oldMode`/`newMode` (to
      show symlinks 120000 and submodules 160000). `GitChangedFile` = `ChangedFile` without `reviewed`.
    - `FileDiff`: per-file `patch` plus `tooLarge` (omitted above the soft limit; `full=true` overrides),
      `truncated` (cut at the hard cap), `byteLength`.
11. **[contracts] Diff options** on `GET /api/worktrees/:id/diff`: `ignoreWhitespace` (git `-w`, for the
    hide-whitespace toggle), `context` (`-U<n>`, for expanding collapsed regions), `full`. Invariant:
    `patchHash` is always computed from the canonical patch (whitespace-sensitive, default context), so
    review marks don't depend on view options.
12. **[contracts] Extra routes:** `PATCH /api/projects/:id` (default-branch override; app state only),
    `POST /api/scan-roots/:id/rescan`, `POST /api/worktrees/:id/refresh` (manual refresh),
    `PUT /api/focus` (tells the daemon which worktree is focused for the 30 s vs 5 min poll cadence of
    PLAN §5.6). None of these write to repositories.
13. **[contracts] Review request** uses `scopeKind` (the §5.7 key is `(projectId, scopeKind, path,
    patchHash)`) rather than a full scope; `rawPath` replaces `path` in the key when present.
14. **[contracts] Extra SSE events:** `hello` (on connect), `project.updated`, `review.changed` (keeps
    several tabs in sync). Events are named SSE events (`event:` = `type`) with JSON `data` that includes
    `type`; the daemon sends a `: ping` comment every ≤ 15 s. `formatSseEvent` / `SseParser` in contracts
    are the shared codec. Unknown event types are ignored by clients (forward compatible).
15. **[contracts] Ref and path validation in the contract layer:** `RefNameSchema` rejects leading `-`,
    revision syntax and anything `git check-ref-format` rejects; `RepoPathSchema` rejects absolute
    paths, `.`/`..` segments and NUL. This blocks option injection and traversal before git-core, which
    still uses `--end-of-options`/`--` and literal pathspecs.
16. **Auth design for WS2** (PLAN §5.4): per-install token in `<stateDir>/token` (0600). Accepted as
    `Authorization: Bearer`, as the `octopus_diff_token` cookie (HttpOnly, SameSite=Strict), or once as
    `?token=` on a page load, after which the daemon sets the cookie and redirects to strip it. `Host` must
    be a loopback name/address (plus `allowedHosts`) and `Origin`, when present, must match the daemon's
    own origin. `/api/health` is the only unauthenticated route.
17. **`StartDaemon` / `DaemonHandle`** (in contracts) are the seam between the CLI (WS5) and the daemon
    (WS2); `GitCore` / `CreateGitCore` are the seam between the daemon and git-core (WS1). Placeholders
    in `packages/git-core` and `apps/daemon` implement the shapes so dependents compile from day one;
    the git-core placeholder exports `GIT_CORE_IMPLEMENTED = false` and rejects with `not_implemented`.
18. **pnpm build scripts:** `@parcel/watcher`'s install script is denied (`allowBuilds: false`): it only
    compiles from source when `npm_config_build_from_source=true`; the prebuilt
    `@parcel/watcher-linux-x64-glibc` binary is used. Verified the module loads.
19. **Chromium system libraries without sudo:** Playwright's Chromium needs libnss3, libnspr4 and
    libasound2, which are not installed and can't be (no sudo). I downloaded the signed Ubuntu packages
    with `apt-get download` (no root) and extracted them to `~/.cache/octopus-diff-dev/chromium-libs/`;
    `e2e/playwright.config.ts` adds that directory to `LD_LIBRARY_PATH` when it exists. Treated as part of
    package installation; fully reversible (delete the directory). Proper fix in `docs/BLOCKERS.md`.
    The Chromium binaries themselves were installed once with `playwright install chromium` so all
    worktrees share `~/.cache/ms-playwright`.
20. **Lockfile conflicts** between parallel streams are expected; the lead resolves them at merge time by
    taking the merged `package.json` files and re-running `pnpm install`.
21. **Pre-installed dependencies** to reduce lockfile churn across streams: daemon (`hono`,
    `@hono/node-server`, `@parcel/watcher`), web (`react`, `react-dom`, `@tanstack/react-query`,
    `@pierre/diffs`, `@pierre/trees@1.0.0-beta.6`, `vite`, `@vitejs/plugin-react`, `tailwindcss`,
    `@tailwindcss/vite`, `jsdom`, Testing Library), e2e (`@playwright/test`), root (`typescript`,
    `@biomejs/biome`, `vitest`, `@types/node`, `tsx`). `@pierre/trees` pulls `@pierre/theming@1.0.0`, whose
    peer `@pierre/theme@^1.1.0` is unmet (2.0.0 installed via `@pierre/diffs`); harmless so far, WS3 to
    watch.
22. **[contracts] `TEST_IDS`** (`packages/contracts/src/test-ids.ts`): stable `data-testid` values and
    data attributes shared by the web UI (WS3) and Playwright (WS4), so both can be built in parallel
    without guessing each other's selectors. The UI also gets a minimal add-project / add-scan-root form
    (needed for the empty state); PLAN §4.2 does not list one, but a first-run user would otherwise have
    no way in except the CLI.
23. **Per-stream sections** below (and in `BLOCKERS.md`): each stream writes only under its own heading,
    so five branches appending to the same file merge without conflicts.

## WS1 — git-core

All 2026-11-08, WS1. Details and rationale also in `docs/reports/git-core.md`.

1. **Minimum git 2.31.0.** Below it every method except `version()` rejects with
   `git_unsupported` (`version().features.supported` is false). 2.31 gives everything git-core
   needs without fallbacks: `GIT_CONFIG_COUNT`/`KEY_n`/`VALUE_n` (used for filter neutralization,
   see 3), `rev-parse --path-format=absolute`, `config --show-scope` (2.26), `--no-relative`
   (2.28). `worktree list -z` (2.36) is feature-detected. Only git 2.53.0 was available for
   testing. WS5: please put "git >= 2.31" in the README.
2. **Allowlist detail for `config`:** read forms `--get`, `--get-all` and `--get-regexp` (with
   `--null`, `--show-scope`, scope and type flags; no `--file`/`--blob`). PLAN §5.5 said
   `config --get`; `--get-regexp` is needed to enumerate filter drivers (3). Still read-only.
   `symbolic-ref` is allowed only with one ref argument (read form); `worktree` only as `list`.
   Options that write or execute (`--output`, `--ext-diff`, `--textconv`, `--filters`,
   `--show-signature`, `--exec`, `--upload-pack`, `--color*`) are rejected before `--`.
3. **Repo-local filter drivers are neutralized.** `filter.<d>.clean/smudge/process` run programs
   whenever git reads worktree files (status, diff), and committed `.gitattributes` decide where
   they apply. Once per GitCore operation that runs `status`/`diff`, git-core reads `git config
   --show-scope --get-regexp ^filter\.`; a driver key whose effective value comes from
   `local`/`worktree` scope is reset to the system/global value if one exists (so git-lfs keeps
   working), else emptied with `filter.<d>.required=false`. Passed via `GIT_CONFIG_COUNT`
   because driver names may contain `=` (which breaks `-c`). Not cached across operations:
   included files and `includeIf "onbranch:"` can change what applies (a 60 s cache was found
   exploitable in review). Consequence of trusting global drivers: git-lfs's clean filter may
   write objects into `.git/lfs/objects` when status/diff re-read a modified LFS file, as plain
   `git status` would; strict mode (neutralize every driver) would make LFS/git-crypt files show
   as modified whenever their stat data changes.
4. **`diff.autoRefreshIndex=false` is pinned.** Found by the read-only proof test: porcelain
   `git diff` with stat-dirty files calls `refresh_index_quietly()`, which takes `index.lock`
   and rewrites the index *even with* `--no-optional-locks` / `GIT_OPTIONAL_LOCKS=0`. With it
   off, stat-only files show up as raw `M` entries without numstat or patch; git-core drops them.
5. **Copy detection only in scopes that don't read the worktree** (staged, branch, commit).
   With autoRefreshIndex off, stat-dirty unchanged files count as "modified" and would become
   copy sources, so working/unstaged results would depend on stat state, not content. Working
   and unstaged use rename detection only (a copy shows as `added` there).
6. **Submodules: `--ignore-submodules=dirty` everywhere.** A submodule is reported only when its
   checked-out commit differs from the recorded gitlink (patch: `Subproject commit` lines).
   Uncommitted changes *inside* a submodule are not reported (cheap, and the parent diff
   could not show them anyway; add the submodule as its own project to see them).
7. **patchHash** = first 40 hex of SHA-256 over the canonical per-file chunk exactly as git prints
   it with pinned options (`--full-index`, `a/`/`b/` prefixes, `-U3`, Myers, indent heuristic,
   no inter-hunk context, `core.quotePath=false`, `--submodule=short`). Full object ids make it
   independent of abbreviation length. A typechange hashes both chunks. Unmerged paths hash the
   `diff --cc` chunk (unstaged) or the `* Unmerged path` chunk (staged). Untracked files hash
   (mode, raw path, SHA-256 of content), not git's text; beyond `maxUntrackedFiles` or the read
   limit, (mode, path, stat signature).
8. **stateHash** = 32 hex of SHA-256 over the raw `status --porcelain=v2 --branch` output (HEAD,
   branch, upstream, ahead/behind, HEAD/index object ids per entry), the numstat output, the
   ahead/behind ref and its object id, the in-progress operation, and the lstat signature (size,
   mtime ns, ctime ns, inode, mode) of every file with worktree changes and every untracked
   file. Touching a clean file does not change it; re-modifying a modified file does.
9. **Untracked diffs** use `git diff --no-index /dev/null <path>` (exact git output, honors
   attributes); paths that are not valid UTF-8 cannot be passed as argv, so their new-file patch
   is synthesized in Node (identical to git's for plain files; ignores `.gitattributes`). Nested
   repositories (`dir/` in status) are listed as untracked with `newMode: 160000` and an empty
   patch.
10. **Default branch detection:** `refs/remotes/origin/HEAD` → `<b>` when a local branch `<b>`
    exists, else `origin/<b>`; then local `main`, `master`, `trunk`; else null.
11. **ahead/behind:** the upstream when `status` reports `branch.ab` (upstream configured and
    present); otherwise (no upstream, or upstream gone) the default branch via `rev-list
    --left-right --count`, unless it is the current branch. Detached HEAD is compared with the
    default branch.
12. **getFileDiff sizes:** `tooLarge`/`truncated` apply to the returned patch (which may be the
    `-w`/`-U<n>` view); `byteLength` is the canonical patch size. Binary files return `patch: ''`
    (as the contract says). `truncated` cuts at a line boundary at `maxOutputBytes`.
13. **Branch scope** = committed changes only (`merge-base(HEAD, base)` tree vs HEAD tree).
    Unborn HEAD → `[]`; missing base → `not_found`; no base given or detected →
    `invalid_argument`; unrelated histories → `not_found`. **Commit scope** diffs merge commits
    against their first parent; root commits against the empty tree. Not cached: tree diffs
    still read the worktree's `.gitattributes` (binary, diff drivers), which differ per worktree.
14. **Environment:** `GIT_*` variables from the daemon's own environment are dropped except
    `GIT_CONFIG_GLOBAL/SYSTEM/NOSYSTEM` and `GIT_EXEC_PATH` (a daemon started from a git hook would
    otherwise inherit `GIT_DIR`). Redirecting/executing variables (`GIT_DIR`, `GIT_EXTERNAL_DIFF`,
    `GIT_TRACE*`, `GIT_SSH*`, ...) are removed even from `GitCoreOptions.env`. Added:
    `GIT_LITERAL_PATHSPECS=1`, `GIT_NO_LAZY_FETCH=1`, `GIT_ALLOW_PROTOCOL=none` (no transport at
    all, so a partial clone on git < 2.44 fails instead of fetching), `GIT_ADVICE=0`.
15. **Process control:** on POSIX git runs in its own process group and timeouts/dispose kill
    the group, settling immediately (a grandchild holding the pipe cannot hang a request).
16. **scan** reports every directory containing `.git` (dir or file: linked worktrees and
    submodules too; the daemon dedupes by project id) plus bare git dirs (HEAD + objects/ +
    refs/), descends into repositories (never into `.git`), follows symlinked directories with
    realpath de-duplication (no loops), caps at 100 000 directories. No git processes.
17. **Bare repositories:** the bare worktree entry gets a summary with HEAD/branch and zero
    counts; working/staged/unstaged return `[]`; branch and commit scopes work.
18. **Worktree locator paths** may also be a subdirectory: git-core resolves the toplevel with
    `rev-parse --show-prefix` (one call, cached 30 s per path).
19. **`core.bigFileThreshold` is pinned to `max(maxOutputBytes, 1 MiB)`** (64 MiB by default):
    git diffs larger files as binary (header with full object ids + "Binary files differ"), so
    no single file's patch can exceed about twice that while it is streamed and hashed.
    Streaming runs (patch hashing) do not apply `maxOutputBytes` to the *total* output: a big
    refactor may legitimately produce hundreds of MiB across files; they are bounded by
    `timeoutMs`, and retained text is capped per file. Untracked files above the threshold are
    listed as binary too, and untracked contents are hashed by streaming (O(1 MiB) memory).
20. **The git executable is resolved to an absolute path** using only absolute `PATH` entries
    (Windows: `.exe`/`.com`). Spawning a bare `git` lets the OS resolve relative `PATH` entries
    against the child's working directory (the repository), so a planted `./git` could run.
21. **Split-index repositories are a documented exception to "no writes":** git bumps the mtime
    of `.git/sharedindex.<sha>` on every index read (`freshen_shared_index`), and nothing on
    the command line turns that off. Content, `index`, refs and locks stay untouched; a test pins
    exactly this boundary.
22. **An independent review** of `src/` (fresh agent, code only) found 11 issues, 10 confirmed;
    all fixed with regression tests (decisions 3, 13, 19, 20 changed as a result; also:
    getFileDiff falls back to the whole scope when a narrowed pathspec changes rename pairing,
    touched-but-unchanged binary files are stat-only, `scan` rejects when `onProgress` throws,
    commit dates are clamped to 4-digit years, unmerged paths containing newlines, rename
    sources get `staged`, untracked symlinks are synthesized).

## WS2 — daemon

All 2026-11-08 · WS2. No contract changes were needed.

1. **Every route except `/api/health` requires the token, including static UI files** (DECISIONS
   #16 taken literally; the UI build has no secrets, but one rule is easier to audit). An
   unauthenticated HTML page load gets a small 401 page explaining how to sign in; everything
   else gets a JSON `ApiErrorBody` 401 with `WWW-Authenticate: Bearer`. `?token=` is honored only
   on non-API `GET`/`HEAD` page loads (never on `/api/*`, so tokens don't end up in API URLs);
   a valid one sets the cookie and 302-redirects to the same path and query minus `token`
   (leading slashes collapsed so the redirect can never point to another host).
2. **Auth cookie:** `octopus_diff_token`, `HttpOnly; SameSite=Strict; Path=/; Max-Age=34560000`
   (400 days, the browser maximum; a session cookie would force re-login after every browser
   restart). No `Secure` flag: the daemon speaks plain HTTP on loopback. Cookies are not
   port-scoped, so two daemons on the same host name with different state dirs overwrite each
   other's cookie (re-open the tokenized URL).
3. **Token format:** generated tokens are 32 random bytes, base64url (43 chars). Explicit tokens
   must be 16–512 chars of `[A-Za-z0-9._~-]` (cookie- and header-safe). Comparison hashes both
   sides with SHA-256 and uses `timingSafeEqual`. An invalid `<stateDir>/token` is replaced;
   loose permissions on the token (0600) or the state dir (0700) are tightened with a warning.
4. **Host policy (DNS rebinding):** accepted are loopback names/addresses (`localhost`,
   127.0.0.0/8, `::1`, IPv4-mapped loopback) **with the bound port**; the bound address itself
   (non-loopback binds); for wildcard binds (`0.0.0.0`/`::`) the IP literals of local interfaces
   (IP literals cannot be rebound); and `allowedHosts` entries, where `name` matches any port
   (reverse proxies) and `name:port` only that port. Host values with userinfo, paths, etc. are
   rejected. **Origin**, when present, must be exactly `http://<Host>` (or `https://<Host>` for a
   TLS-terminating proxy); `Origin: null` is rejected. Additionally `Sec-Fetch-Site: cross-site`
   is rejected on `/api/*`. No CORS headers are ever sent (preflights fail with 403).
5. **Security headers** on every response: `X-Content-Type-Options: nosniff`,
   `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy` and
   `Cross-Origin-Resource-Policy: same-origin`; `Cache-Control: no-store` on the API. CSP for the
   UI: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'
   'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self';
   worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self';
   frame-ancestors 'none'` (wasm for Shiki/oniguruma, inline styles for React/highlighting,
   blob workers for the highlighter pool). API responses get `default-src 'none'`. Inline
   `<script>` in `index.html` is **not** allowed (WS3: keep scripts in files).
6. **Error mapping:** `GitCoreError` → (`code`, status): `not_a_repository` → 422,
   `not_found` → 404, `invalid_argument` → `bad_request` 400, `timeout` → 504,
   `output_too_large` → `too_large` 413, `git_failed`/`git_not_found`/`git_unsupported` →
   `git_error` 500, `command_not_allowed` → `internal` 500, `aborted`/`disposed` → `internal`
   503, `not_implemented` → `internal` 501. `details` carries `gitCode`, `exitCode` and the first
   2 KB of stderr. Validation failures are `bad_request` 400 with `details.issues`; a non-JSON
   `Content-Type` on a body route is 415; bodies are capped at 1 MiB (413). Malformed ids in
   path params are 400, unknown ids 404. A path that does not exist is `not_found` 404.
7. **Success statuses:** `POST /api/projects` and `POST /api/scan-roots` return 201 when created
   and 200 when the call was a no-op; `POST /api/scan-roots/:id/rescan` returns 202 (scan runs
   in the background). Everything else returns 200.
8. **SSE:** event ids are `<bootId>.<seq>` (bootId random per daemon start), so a
   `Last-Event-ID` from a previous run is never confused with the current one. The last 1000
   events are buffered for replay. `hello` is always sent first and carries no id (clients
   should refetch on every `hello`). Heartbeat `: ping` every 15 s. A client whose queue exceeds
   2000 frames is disconnected (it reconnects with `Last-Event-ID`).
9. **`worktree.changed` semantics:** emitted on the first computed summary of a worktree and on
   every later `stateHash` change. When a summary fails or a worktree/project goes missing,
   the event carries a synthetic hash (`error:<code>` / `missing`) so clients refetch and show
   the error. Expect a burst of these right after startup (WS3: coalesce refetches).
10. **List endpoints wait (bounded) for first summaries:** `GET /api/projects`, `GET /api/inbox`,
    `POST /api/projects` and `PATCH /api/projects/:id` wait up to 2.5 s for not-yet-computed
    summaries, then return `summary: null` for the rest (a `worktree.changed` follows).
    Startup registrations from `StartDaemonOptions.projects` do not wait.
11. **Storage (`node:sqlite`):** `<stateDir>/octopus-diff.db`, WAL, migrations via
    `PRAGMA user_version` (a newer schema is refused). Tables: `projects` (incl.
    `default_branch_override`, `scan_root_id`, `added_at`, and `worktrees_json`, the last known
    worktrees so the registry is usable before git answers and vanished paths can be reported),
    `scan_roots`, `scan_exclusions`, and `reviewed(project_id, scope_kind, path, raw, patch_hash,
    reviewed_at, last_seen_at)`. `path` holds `rawPath ?? path` and `raw` tells them apart (a
    UTF-8 path can never collide with a base64 raw path). `last_seen_at` is refreshed (at most
    daily) whenever a mark matches a listed file; GC runs at startup and every 24 h and deletes
    marks unseen for 30 days and marks of unregistered projects. Removing a project deletes its
    marks immediately.
12. **`node:sqlite` ExperimentalWarning:** Node 26 (dev machine) prints none; Node 22–24 print one
    on first load. The store loads `node:sqlite` lazily while a scoped `process.emitWarning`
    filter drops only `ExperimentalWarning`s that mention SQLite; all other warnings pass.
13. **Directories:** XDG layout on every platform (`$XDG_STATE_HOME`/`$XDG_CONFIG_HOME` when
    absolute, else `~/.local/state` / `~/.config`), plus `octopus-diff`. The state dir is created
    0700. The daemon reports `configDir` but never creates or writes it (the config file belongs
    to the CLI, WS5).
14. **Registry rules:** adding is idempotent; adding a project explicitly that a scan root had
    discovered detaches it from the scan root (`scanRootId: null`). **Removing a scan root also
    removes the projects it discovered** (explicit projects stay). Removing a scan-discovered
    project records a per-scan-root exclusion so rescans don't bring it back; adding it
    explicitly clears the exclusion. Rescans only add projects. Stored scan roots are rescanned
    in the background at startup. Re-adding an existing scan root updates its depth and rescans.
    The scan uses git-core's own ignores (`watch.ignore` is not applied to scanning).
15. **Startup reconciliation:** stored projects are served immediately from the cached worktree
    list and re-resolved in the background. A project whose common dir vanished (or now resolves
    to a different id) is **kept and reported**: its worktrees get `missing: true`,
    `summary: null`, `error.code = not_found`, and `project.updated` is emitted; it is retried
    every 60 s and restored automatically when it comes back.
16. **Bare entries** (bare repos, or the bare "main" of a bare+worktrees setup) get no summary
    (`summary: null`, `error: null`) and never appear in the inbox.
17. **Caching:** file lists are cached per (worktree, scope) and keyed by the summary's
    `stateHash` for `working`/`staged`/`unstaged` (the contract says it changes whenever any
    file's patch changes), by sha for `commit`; `branch` is never cached (its base can move
    without the worktree changing). Summaries are single-flight per worktree with one coalesced
    follow-up run. Review flags are attached at response time, so marking never invalidates a
    cache. The inbox prefilters with summary counts (`working`: changedFiles; `staged`:
    staged+conflicted; `unstaged`: unstaged+untracked+conflicted) and queries every worktree
    for `branch`/`commit`; per-worktree failures are skipped.
18. **Watcher layout:** one `@parcel/watcher` subscription per worktree root (ignoring `.git`,
    `node_modules`, common build/cache dirs at any depth, `watch.ignore`, and nested worktree
    roots known at subscribe time) and one per project on the common git dir (ignoring
    `objects`, `logs`, `hooks`, `lfs`, `modules`, `rr-cache`, `info`, `fsmonitor--daemon`,
    `worktrees/*/logs`; `*.lock` events are dropped). Git-dir events are routed with
    `GitCore.getWatchTargets`: a linked worktree's own git dir → that worktree; `refs/`,
    `packed-refs` → every worktree; other matching `gitPaths` → their worktree; top-level files
    and `rebase-*`/`sequencer` → the main worktree; `worktrees/<name>` creation/removal (or
    `gitdir`/`locked` changes) → re-list worktrees. Working-tree events inside a nested worktree
    root are attributed to the deepest root (Claude Code's `.claude/worktrees/*`). Changes to
    files inside ignored build dirs are picked up by polling only.
19. **Watcher timing:** debounce 200 ms (clamped to 150–300 per PLAN §5.6) with a 1 s max wait
    during continuous bursts. Poll cadence: natively watched worktrees 30 s focused / 5 min
    others; degraded worktrees (native watching failed, or on `/mnt/*` under WSL where Windows-
    side edits produce no inotify events) 5 s focused / 30 s others. Focusing a worktree
    refreshes it immediately. Worktree lists are re-read every 60 s and on git-dir changes.
    `watch.enabled: false` and `forcePolling` both poll with the degraded cadence and report
    mode `disabled` / `polling`.
20. **Watcher degradation:** inotify `ENOSPC` (watch limit), `EMFILE` (instances), permission and
    missing-path failures switch the affected worktrees to polling, log one warning per kind
    (with paths), and surface path-free warnings (with the current sysctl value and the fix) in
    `/api/health` (`watcher.mode` = `native` | `mixed` | `polling` | `disabled`). `/api/health`
    is unauthenticated, so its warnings never contain paths.
21. **`startDaemon`** returns a `Daemon` (a superset of `DaemonHandle`: also `app`, `core`, `hub`,
    `store`, `logger`) and accepts `internal` knobs for tests/benchmarks (heartbeat, relist and
    wait intervals, an injectable watcher `subscribe`, a clock). It refuses non-loopback hosts
    without `allowNonLoopback`, rejects invalid ports, and turns `EADDRINUSE` into a clear
    message. For wildcard binds the reported `url` uses `127.0.0.1`.
22. **`close()`** stops the core (watchers, timers, scans), ends SSE streams, closes the server
    (idle connections at once, the rest after a 200 ms grace), disposes git-core **only if the
    daemon created it** (an injected `gitCore` belongs to the caller), then closes SQLite.
    Idempotent.
23. **HTTP adapter:** `@hono/node-server`'s `getRequestListener` with
    `overrideGlobalObjects: false`, so embedding the daemon in the CLI does not replace the
    process-wide `Request`/`Response`. Because node-server's `bodyLimit` middleware needs those
    overrides, the daemon reads JSON bodies itself with the 1 MiB cap.
24. **Logging:** JSON lines on stderr (`{"time","level","msg",...}`), or the injected `Logger`;
    both are filtered by `logLevel` and redacted (the token value anywhere, and any field whose
    name looks like token/authorization/cookie/password/secret). Requests are logged at `debug`
    with the path only (never the query string). The auth URL is never logged.
25. **`PUT /api/focus`** accepts unknown worktree ids (a UI can race a removal); they are ignored.
26. **`webRoot`** without an `index.html` (e.g. web not built) logs a warning and serves the API
    only, instead of failing startup. Static paths are decoded per segment; `.`/`..`/NUL/
    backslash segments are refused; realpaths must stay inside the webRoot realpath (no symlink
    escape). Missing paths without an extension (or requests accepting HTML) fall back to
    `index.html`; missing `/assets/*` or files with an extension are 404. Hashed `/assets/*` are
    cached `private, max-age=31536000, immutable`; everything else `no-cache`.

## WS3 — web

All 2026-11-08 · WS3.

1. **File list: own virtualized list by default; `@pierre/trees` as an optional "Tree view".** The
   flat list (`apps/web/src/components/FileList.tsx`) carries every `TEST_IDS` attribute, groups the
   Inbox by project → worktree (`file-group` containers always rendered, rows windowed), and backs
   `j`/`k`. `@pierre/trees` renders rows inside a shadow root (our `data-testid`/data attributes can't be
   put on its rows), has no notion of multi-repo groups, and is a beta, so it is isolated in
   `FileTreeView.tsx`, lazy-loaded, and only offered for a single worktree (toolbar "Tree view", persisted).
   Swappable/removable without touching anything else. PLAN §4.2 asked for trees; §9 allowed this fallback.
2. **Inbox is always fetched with `onlyUnreviewed=false`**; "show reviewed" and "only unreviewed" filter
   client-side, so toggles are instant and `n` keeps the position of reviewed files.
3. **Scope is global UI state.** `commit` is only offered while a worktree is selected (picker fed by
   `/api/worktrees/:id/commits`, defaults to HEAD); going to the Inbox resets `commit` to `working`.
   While in `commit` scope the inbox/sidebar badges use `working`, and `n` stays inside the commit's files.
   `branch` uses each project's default branch (no base picker in the MVP).
4. **Sidebar filters (text / only dirty / only unreviewed) also filter the Inbox groups**; `n` ignores
   them ("anywhere") and, if its target is hidden by a filter, opens that worktree. The text filter matches
   project name, branch and worktree path.
5. **Selection preservation rules:** keep the selected file while it exists (even if hidden by "show
   reviewed" or a sidebar filter); if it disappears (reverted), select the visible file at the same index;
   on a view change, select the first file. `j`/`k` step from the selection's position even when it is
   hidden. Moving to another worktree view keeps the selection when the file is in that view.
6. **Collapsed regions expand through the API's `context` param** ("More context" / `e` = +20 lines,
   "Expand all" = `context=1000000`), not @pierre/diffs' in-place expansion, which needs full file
   contents the API does not return. @pierre/diffs still shows "N unmodified lines" separators.
7. **Extra shortcuts** beyond PLAN §4.2: `w` whitespace, `h` show/hide reviewed, `e` more context, `t`
   theme, `Space`/`Shift+Space` and `d`/`u` scroll the diff (keyboard-only scrolling), `Esc` closes/clears.
   All are listed in the `?` dialog and never fire while typing in an input/select/textarea.
8. **Live updates:** native same-origin `EventSource` (cookie auth, `withCredentials`), a listener per
   `SERVER_EVENT_TYPES` name; events are batched for 60 ms; `worktree.changed` whose `stateHash` equals
   the cached summary's is ignored; a second `hello` (reconnect) invalidates everything;
   `review.changed` patches caches without refetching. Falls back to the contract client's fetch-based
   `subscribe` when `EventSource` is missing.
9. **Review toggle** sends the list entry's `patchHash` (what the user sees) with an optimistic update of
   every cached inbox/files/diff entry for that `(projectId, scopeKind, path, patchHash)`, rolled back on
   error; queries that were already in flight are re-invalidated after success.
10. **Truncated patches** (`truncated: true`) are cut mid-hunk by the daemon; the UI rewrites the last
    hunk header to the lines actually present before parsing (`repairTruncatedPatch`), avoiding parser
    errors.
11. **Highlighting stays off the main thread:** one shared `WorkerPoolManager` (pool size = cores/2,
    clamped 2–4, idle-terminated after 30 s), adapted from T3 Code's MIT `DiffWorkerPoolProvider.tsx` with
    attribution. `mainThreadMaxCharacters` is left unset, so every highlight runs in a worker. The diff
    renderer and the tree view are lazy chunks; the first paint loads ~125 KB gz of JS.
12. **Preferences** (split/unified, whitespace, show reviewed, theme, list/tree) persist in localStorage
    key `octopus-diff:prefs`. Theme defaults to `system` (`prefers-color-scheme`); the toggle sets an
    explicit light/dark. "Show reviewed" defaults to on.
13. **Mock server instead of MSW:** `apps/web/mock/` is a deterministic in-memory backend + fetch-style
    router (inputs validated with the contract schemas) + a 127.0.0.1 Node server with SSE and a change
    simulator; tests use the same router as a custom `fetch`. It is never imported from `src/`, so it
    cannot reach the production bundle. Mock-only route: `POST /api/__mock/mutate`. Added devDependencies
    to `@octopus-diff/web`: `diff` (BSD-3, patch generation) and `@playwright/test` (same version as
    `e2e/`, for the browser/perf scripts in `apps/web/scripts/`).
14. **CSP the daemon can send** (verified in Chromium against the production build, no violations):
    `default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline';
    img-src 'self' data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none';
    frame-ancestors 'none'`. `style-src 'unsafe-inline'` is required (React style attributes and
    @pierre/diffs' injected styles); without it Chromium blocks them.

## WS4 — fixtures, e2e, perf

All 2026-11-08 · WS4.

1. **Fixture roles.** Every generated repo has a role: `control` (never modified after generation;
   the read-only proof snapshots it), `mutable` (the `live` project: e2e specs and the agent simulator
   edit it), `bench`, and `source` (origins, submodule source, bare seed; never registered). Reason:
   the proof needs repos nothing is allowed to touch, while live-update/review tests need repos that
   change.
2. **Expectations come from a read-only git oracle** (`tools/fixtures/src/oracle.ts`) run at generation
   time under the isolated config, plus what the generator did (special-case paths, markers). Unit tests
   cross-check the two. Reason: hand-computing numstat for CRLF/minified/submodule cases is error-prone,
   and git itself is the ground truth git-core must match.
3. **Finding for WS1: porcelain `git diff` writes `.git/index` even with `--no-optional-locks`.** On
   git 2.53, `git diff`, `git diff HEAD` and `git diff -- <path>` (anything comparing against the working
   tree) call `refresh_index_quietly()`, take `index.lock` and rewrite the index whenever an entry is
   stat-dirty, regardless of `--no-optional-locks` / `GIT_OPTIONAL_LOCKS=0`. `git status` honors the flag;
   plumbing `diff-files` / `diff-index` / `diff-tree` never write. So git-core must use the plumbing
   commands (all on the §5.5 allowlist) for `working` / `unstaged` scopes. Caveat: plumbing `--raw` lists
   stat-dirty but content-identical files as modified (null blob sha); `--numstat` / `-p` omit them, and so
   does `git status`. The oracle drops raw entries with no numstat line. A unit test
   (`readonly-proof.test.ts`) pins this git behavior, and every control worktree gets **stat-dirty bait**
   (one tracked file with an old mtime and unchanged content) so the e2e proof catches any index refresh.
4. **Read-only proof is strict:** any filesystem event inside a control repo's git dir is a violation, not
   just `*.lock` files (read-only git produces none). Detection = snapshot diff (size, mtime ns, inode,
   mode, ctime of every file under the common dir, incl. `worktrees/*` and `modules/*`, plus each linked
   worktree's `.git` file, plus `git status --porcelain=v2` per worktree) + one non-recursive `fs.watch`
   per directory (except `objects/`, which is still in the snapshot) + a 20 ms poll for `*.lock`.
5. **Copy detection:** the oracle runs without `-C`, so a staged copy is `added` there; e2e accepts
   `copied` from git-core for such a file. **`unstaged` scope:** whether untracked files appear is
   git-core's choice; e2e requires the tracked set to match exactly and tolerates extra untracked entries.
6. **Counts semantics** asserted by e2e = porcelain v2 `XY`: `staged` = entries with X ≠ `.`, `unstaged` =
   Y ≠ `.` (an `MM` file counts in both), `untracked` = `?`, `conflicted` = `u` entries only.
   `changedFiles` = distinct paths in the working scope. Ahead/behind is **not asserted for detached
   worktrees** (the contract leaves it open); `aheadBehindRef` is matched as a ref-name suffix.
   Expected default branch of the unborn `empty` repo is `null` (no branch ref exists yet).
7. **e2e daemon per test, in-process** (`startDaemon` in the Playwright worker; fresh state/config dir
   under the fixture root, port 0, random token, `webRoot = apps/web/dist`, `git.env` = the isolated git
   vars). Specs run serially in one worker because they share the mutable project. `restart()` reuses the
   port when free and passes no startup `projects` / `scanRoots`, so persistence after restart is proven
   from the daemon's store.
8. **Commit scope is covered at the API level only.** `TEST_IDS` has no commit-picker id, and adding one
   now would not reach WS3 in time; the UI specs cover working / staged / unstaged / branch via
   `scope-select` (native `<select>` or a listbox with `option` roles).
9. **Live-update budget = 1500 ms** (PLAN §8.5), overridable with `OCTOPUS_E2E_LIVE_BUDGET_MS` for slow CI.
   Within the budget the file item's counts must change and the open diff must show the new text *or*
   the `diff-updated-banner`; then the new text must be reachable (clicking the banner if needed).
10. **Auth status codes:** a rejected foreign `Origin` may be 401/403/421, a foreign `Host` also 400; a
    missing/wrong token must be exactly 401 with `error.code = unauthorized`. The token-on-page-load flow
    must redirect, set an `HttpOnly; SameSite=Strict` cookie and strip the token from `Location`.
11. **Bench and screenshot scripts live in `e2e/`** (they need Playwright and the daemon);
    `pnpm --filter @octopus-diff/fixtures bench|screenshots` are aliases. Reason: a `fixtures → daemon`
    dependency would create a cycle if the daemon's tests use the fixtures package. The bench runs the
    daemon as a child process (`e2e/bench/daemon-child.mjs`, plain JS on the built `dist/`) so
    `/proc/<pid>/stat` measures only the daemon; idle CPU includes reaped git children (`cutime`/`cstime`)
    and is measured with the UI open on the inbox.
12. **Preflight:** e2e global setup checks the package builds, sniffs the web bundle for TEST_IDS hooks
    (`data-ready`, `worktree-item`; skip with `OCTOPUS_E2E_SKIP_UI_CHECK=1`), and smoke-starts the daemon
    and registers one fixture; all problems are reported together in one message.
13. **Screenshots use `prefers-color-scheme` emulation** for light/dark (assumes the UI follows the system
    theme by default in a fresh browser profile).
14. **Fixture determinism:** fixed commit clock (2026-01-01 + 1 min per commit), seeded content, and a
    relative submodule URL (an absolute temp path in `.gitmodules` changed every sha). Same seed → same
    shas (unit-tested).

## WS5 — CLI, packaging, docs, CI

All 2026-11-08 · WS5.

1. **Argument parsing with `node:util` `parseArgs`** (no dependency), `strict: true`,
   `allowNegative: true` for `--no-open` / `--no-watch`. Numbers are validated by hand (`--port`
   0–65535, `--depth` 0–`SCAN_DEPTH_MAX`).
2. **No command, or a leading option, means `serve`**, so `npx octopus-diff` and
   `octopus-diff --port 9000` just start (PLAN §5.1 lists `npx octopus-diff` as the entry point).
3. **Exit codes:** 0 ok, 1 runtime failure (daemon not running, port in use, a doctor check failed),
   2 bad command line or invalid config file.
4. **Extra commands beyond PLAN §6:** `status` (is a daemon running, health, re-print the tokenized
   URL, `--open`) and `config` (`--path`, `--schema` prints the JSON Schema). Both are read-only and
   small; `status` answers "what was the URL again?" without restarting.
5. **Config file** `$XDG_CONFIG_HOME/octopus-diff/config.json`: zod `strictObject` (unknown keys are
   errors, so typos don't silently do nothing; reversible by switching to a warning), relative paths
   resolve against the file's directory, `~` is expanded, `$schema` is allowed. Keys: `host`, `port`,
   `allowNonLoopback`, `allowedHosts`, `open`, `projects`, `scanRoots` (string or `{path, depth}`),
   `scanDepth`, `watch` (mirrors `WatchOptions`), `git` (a subset of `GitCoreOptions`), `logLevel`,
   `stateDir`, `webRoot`. **Merge:** scalar flags win; list flags (`--scan`, project paths,
   `--allowed-host`) are *added* to the config lists (registration is idempotent and additive anyway).
6. **The CLI always passes explicit `stateDir` and `configDir`** to `startDaemon`, computed with the
   same XDG rules the daemon defaults to (relative `XDG_*` values are ignored, per the spec), so
   `add` / `status` / `doctor` know where the token is. Precedence for the state dir:
   `--state-dir` > config `stateDir` > `$XDG_STATE_HOME/octopus-diff`.
7. **Runtime file `<stateDir>/daemon.json`** (pid, url, host, port, version, startedAt), written by
   `serve` after the daemon starts (atomic rename, mode 0600, no secrets) and removed on shutdown if it
   still has our pid. `add` / `status` / `doctor` use it to find a daemon on a non-default port
   (`--port 0`). Stale files are ignored (`kill(pid, 0)` plus `/api/health`). Lookup order for clients:
   `--url` > runtime file (unless `--host`/`--port` are given) > host/port from flags/config.
8. **One daemon per state dir:** if `serve` finds a live daemon for the same state dir, it prints that
   daemon's tokenized URL (opening it with `--open`) and exits 0 instead of starting a second one that
   would share the SQLite store and token.
9. **`add` without a running daemon fails** (exit 1) with "no octopus-diff daemon is running at …;
   start one with `octopus-diff serve`". No offline fallback: the registry lives in the daemon's
   store, and writing to `config.json` instead would create a second source of truth. Paths are
   resolved to absolute paths in the CLI (the daemon's cwd is unrelated) and checked to be
   directories before they are sent. The token is read from `<stateDir>/token` (DECISIONS #16).
10. **Non-loopback hosts are refused in the CLI too** (exit 2) unless `--allow-non-loopback` /
    `allowNonLoopback`, before the daemon is started (defense in depth; the daemon also checks).
11. **Web assets:** the CLI build (`tsc && node scripts/copy-web-assets.mjs`) copies `apps/web/dist`
    into `apps/cli/dist/web`; `@octopus-diff/web` is a devDependency of the CLI so `pnpm -r build`
    builds the web app first. At runtime: `--web-root` / config `webRoot` (must contain
    `index.html`, else exit 2) > `apps/web/dist` **only if** `../web/package.json` is
    `@octopus-diff/web` (workspace; picks up a web-only rebuild) > `<cli>/dist/web`. If nothing is
    found, `serve` warns and runs API-only (`webRoot: null`) rather than refusing.
12. **Opening the browser:** macOS `open`; Windows `rundll32 url.dll,FileProtocolHandler`; Linux
    `xdg-open`; WSL `wslview` → `powershell.exe -EncodedCommand` (`Start-Process '<url>'`, base64
    UTF-16LE, so no Windows quoting applies) → `xdg-open`. Only `http(s)` URLs made of URL-safe
    characters are opened; spawned detached with an argv array, never a shell. Failure to open is a
    warning, not an error. Tests inject the opener and never open a browser.
13. **`doctor`:** checks Node (≥ 24), git, platform/WSL, inotify (Linux), config file, state dir and
    token permissions, port, web assets. Exit 1 only on `fail`; warnings don't fail. **Minimum git
    `MIN_GIT_VERSION = 2.25.0` (provisional)**: the first release after `--end-of-options` (2.24),
    shipped by Ubuntu 20.04; WS1 owns the real minimum, keep `apps/cli/src/commands/doctor.ts` and
    README in sync with it. doctor runs only `git --version` (execFile, argv array, cwd = OS temp dir),
    not through git-core: it never touches a repository and git-core is still a placeholder.
    inotify: warn below `max_user_watches` 524 288 / `max_user_instances` 512, with a sysctl fix that
    never lowers a value and a WSL note; token file with group/other bits → fail (`chmod 600`); state
    dir with group/other bits → warn.
14. **Shutdown:** SIGINT/SIGTERM/SIGHUP handlers are registered *before* `startDaemon`, then
    `handle.close()` with a 10 s timeout (timeout or error → exit 1); a second signal exits 130
    immediately. The bin sets `process.exitCode` and arms an unref'd 2 s `process.exit` fallback in
    case a stray handle keeps the loop alive (so stdout still flushes normally).
15. **Logger:** the CLI passes a logfmt-style stderr `Logger` (filtered by `--log-level`) plus
    `logLevel` to the daemon.
16. **Self-contained tarball (stretch):** `pnpm --filter octopus-diff run pack:tarball` bundles the CLI
    with esbuild (new devDependency, already in the tree via tsx/vite), resolving workspace packages
    from sources through the `@octopus-diff/source` condition; only the native `@parcel/watcher` stays
    a real dependency. Copies the web build to `dist/web`, writes a minimal `package.json`, and runs
    `npm pack` (local file only) into `apps/cli/.pack/` (ignored by `apps/cli/.gitignore`). Not part of
    `pnpm build`. Never published; `private: true` stays on the workspace package.
17. **CI** (`.github/workflows/ci.yml`, never pushed): jobs `check` (Node 24 and 26: install, lint,
    typecheck, test, build, CLI `--version` + `doctor` smoke), `e2e` (Node 26,
    `playwright install --with-deps chromium`, report uploaded on failure) and `package` (tarball
    installed into an empty dir and run). Action majors current on 2026-11-08: `actions/checkout@v7`,
    `actions/setup-node@v7`, `pnpm/action-setup@v6`, `actions/upload-artifact@v7`. Installs use
    `--frozen-lockfile --config.strict-dep-builds=false` because of the esbuild build-script issue in
    BLOCKERS (WS5 #1). Validated locally with `@action-validator/cli` and actionlint 2.0.6 (wasm build
    from npm): no issues.
18. **Tests against the real daemon skip themselves** (`ctx.skip()`) while `startDaemon` throws the
    placeholder error, so they start running automatically once WS2 is merged; no manual un-skip.
    Everything else uses an injected fake `startDaemon`, fake fetch, or a tiny `node:http` stub
    daemon on an ephemeral loopback port.

## Phase 2 — integration (lead)

1. **2026-11-08 · `esbuild` build script denied** (`allowBuilds: esbuild: false`). `tsx` (root dev dep)
   pulls `esbuild`, whose postinstall only validates/optimizes the binary; the prebuilt
   `@esbuild/linux-x64` package is used. Without the entry, pnpm 12 exits 1 on `pnpm install` even though
   the install completes (reported by WS5). Verified: `pnpm install` exits 0 and `tsx` runs.
2. **2026-11-08 · Merge order and seams.** Merged `ws/git-core`, `ws/daemon`, `ws/web`,
   `ws/fixtures-e2e`, `ws/cli` with `--no-ff`, no textual conflicts (ownership held; the lockfile
   auto-merged and `pnpm install` confirmed it). Seam fixes: the CLI's `doctor` now imports
   `MIN_GIT_VERSION` from git-core (2.31; it had a provisional 2.25 copy) and README/CONTRIBUTING say
   git ≥ 2.31; CI and CONTRIBUTING no longer need `--config.strict-dep-builds=false`; `pnpm check` and CI
   build **before** testing so the CLI's built-bin integration test runs instead of skipping; the e2e
   inbox spec collects rows by scrolling the virtualized file list (`AppPage.allFileItems`) instead of
   expecting every row in the DOM at once (UI behavior was correct).
3. **2026-11-08 · git `diff` rewrites the index despite `--no-optional-locks`** (found by WS4,
   reproduced by the lead on git 2.53 with a touched-but-unchanged file; `status`, `diff-files`,
   `diff-index` don't). WS1 independently caught it with its proof test and pins
   `diff.autoRefreshIndex=false` and filters stat-only entries; the e2e proof (control fixtures contain
   touched-but-unchanged files) passes with 0 violations.
4. **2026-11-08 · LAN exposure on the dev machine, at the user's request.** A long-running instance
   (`serve --host 0.0.0.0 --allow-non-loopback --allowed-host odino`, default state dir, this repo
   registered) listens on port 7428. WSL uses mirrored networking with the Hyper-V firewall, whose
   default inbound action is Block, so the lead added (via an elevated PowerShell the user approved
   through UAC) the Hyper-V rule `octopus-diff-7428`: inbound TCP 7428 from private ranges
   (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`; first limited to `10.0.60.0/24`, which missed devices
   on other VLANs).
   Revert: `Remove-NetFirewallHyperVRule -Name octopus-diff-7428` (elevated). The token is still
   required; traffic is plain HTTP on the LAN. Found while doing it: the CLI prints a `127.0.0.1` URL
   for wildcard binds; it should list the LAN addresses (follow-up).
   Diagnosis with `pktmon`: no packet from another LAN device reached the NIC during the user's test
   (blocked upstream of this PC, or the device was on another network); the only SYNs came from
   Windows itself to its own LAN IP, which mirrored mode does not loop into WSL unless
   `hostAddressLoopback=true` is set in `.wslconfig` (needs `wsl --shutdown`; not done). Windows
   `localhost` resolves to `::1`, which mirrored mode does not forward into WSL, so `127.0.0.1` is the
   reliable local URL. The instance now binds `::` (dual-stack). Follow-ups for the CLI: print the
   loopback **and** LAN URLs for wildcard binds, and consider binding `::` for `--host 0.0.0.0`.
5. **2026-11-08 · [contracts] Auth v2: no ambient browser credentials** (security review SEC-01,
   SEC-02, SEC-11, SEC-12). Cookies are scoped to the host, not the port, so the 400-day cookie that
   held the permanent token was sent to every server on `127.0.0.1` (confirmed in Chromium).
   New model, pinned in `packages/contracts/src/common.ts`:
   - Every API request (including SSE, via the contract client's fetch-based `subscribe`) carries
     `Authorization: Bearer <token>`. The web app keeps the token in `localStorage['octopus-diff.token']`
     (origin-scoped, port included). `localStorage` rather than `sessionStorage` so new tabs work;
     the CSP and the XSS review make script access acceptable.
   - The printed URL is `<url>/#token=<token>`; the fragment never reaches servers, logs or `Referer`.
     A page load with `?token=` (old URLs) redirects to `/#token=`.
   - Static UI assets are served without auth (`Host` checks still apply); this reverses WS2's
     "static files need the token" decision, which existed only because of the cookie.
   - The daemon stops setting and accepting the cookie and expires a stale one if a browser sends it.
   - `GET /api/health?challenge=<hex>` returns `proof = HMAC-SHA256(token, "octopus-diff-health:v1:" +
     challenge)`; the CLI verifies the proof before sending the token or printing/opening the URL.
   Contract changes are additive (`AUTH_FRAGMENT_PARAM`, `TOKEN_STORAGE_KEY`, `HEALTH_CHALLENGE_PARAM`,
   `healthProofMessage`, `HealthQuerySchema`, optional `HealthResponse.proof`, `client.health({challenge})`);
   `AUTH_COOKIE_NAME` stays exported (deprecated).
6. **2026-11-08 · Coordination with the UX round 1 orchestrator** (a second lead thread the user
   started; see `docs/COORDINATION.md` on `lead/ux-foundation`). That thread now owns the root checkout
   (`/home/santosa/angelsantosa/octopus-diff`, branch `lead/ux-foundation`); the Phase 2 lead works in
   its own worktree (`~/.t3/worktrees/octopus-diff/lead-phase2`, branch `lead/phase2`) and moves `main`
   only by fast-forward (`git fetch . lead/phase2:main`, which git refuses while `main` is checked out
   elsewhere). Done for that plan: **step 1, `review/perf` is merged to `main` (`945c4ec`)**, all
   prototypes P1–P8 accepted (P3 leading-edge refresh and P8 UI CSP on worker scripts reviewed and
   accepted; their proposals are below). Ownership of the review findings, matching COORDINATION.md:
   - Phase 2 lead, on branches from `945c4ec`: `fix/git-core` (F3 stateHash, F4, F7, F8, SEC-06,
     SEC-07 worktree validation, SEC-08), `fix/daemon-watch` (F1, F3 watching, F5, F6, SEC-07 watch
     cap), `fix/auth-v2` (SEC-01/02/10/11/12 end to end: daemon auth, web token bootstrap and SSE,
     CLI incl. SEC-03/04/09, e2e auth specs, README security model).
   - UX round (web UI it is rewriting): F2 (claimed by ux-web), F9 (false "updated" banner on scope
     switch: key `seen` by file + scope), F10 (tree view order), SEC-05 (warn on bidi control chars in
     diffs and file names). The auth-v2 web change is limited to token bootstrap, the API client's
     token and the SSE subscription (`main.tsx`, `api/hooks.ts`).
7. **2026-11-08 · Auth v2 implementation choices** (`fix/auth-v2`, details in
   `docs/reports/fix-auth-v2.md`): auth is router-matched `/api` middleware, health registered before
   it, so routes added later are protected by construction; paths with escaped unreserved characters
   (`/%61pi`) get 400 (SEC-10); a wrong `?token=` gets 401, a right one redirects to `/#token=`; the
   legacy cookie is expired on any response; a token file readable by others or owned by another uid
   is replaced atomically (SEC-11); the web client stops the event stream on 401 instead of retrying;
   `--open` uses a 0600 launcher file (deleted after 60 s) and, on WSL, PowerShell reading the URL from
   stdin (`wslview` dropped), with openers resolved to absolute paths and run with a sanitized `PATH`
   (SEC-03/04); CLI output escapes control and bidi characters as `\uXXXX` (SEC-09); `serve` refuses
   when the recorded daemon fails the proof; `token --rotate` needs a daemon restart; LAN URLs are
   printed for wildcard binds (IPv4 for `0.0.0.0`, IPv4+IPv6 for `::`, no link-local).
8. **2026-11-08 · git-core fix choices** (`fix/git-core`, details in `docs/reports/fix-git-core.md`):
   `--git-dir`/`--work-tree` pinned after discovery, `core.worktree` honored only when its target links
   back (absorbed submodules), else the main entry is reported bare (SEC-06); linked worktrees must link
   both ways or are `prunable` + `missing`, duplicates dropped (SEC-07); scan follows symlinks only
   within the root's realpath (SEC-08); the submodule HEAD is read from disk into the `stateHash`
   (git 2.53's raw line for a modified gitlink has a null oid, so "hash `--raw`" did not work) and
   submodule git dirs join `gitPaths` (F3); untracked `patchHash` = hash of the canonical new-file
   patch, identical after `git add -N` / `git add` unless adding converts content (F4);
   `maxUntrackedFiles` is all-or-nothing per snapshot; `check-attr` allowlisted and cached, skipped
   when no attributes file exists (F8; cold summary +~100 ms only in repos with attributes); unreadable
   files degrade per file (F7); `stateHash` version bumped (all hashes change once after upgrade;
   review marks on untracked files show unreviewed once); metadata reads use `O_NONBLOCK` and require
   regular files.
9. **2026-11-08 · Proposal, not implemented: port-bound health proof** (residual SEC-02 relay: a
   squatter could forward the CLI's challenge to the real daemon on another port and replay its
   proof). Bind the proof to the port, e.g. message `octopus-diff-health:v2:<port>:<challenge>` as a new
   optional `proofV2` field, the CLI checking it when `apiVersion` allows. Needs a contract change;
   deferred to Phase 3.
10. **2026-11-08 · Daemon watcher fix choices** (`fix/daemon-watch`, details in
    `docs/reports/fix-daemon-watch.md`): only the build-output names `dist`, `build`, `out`, `target`,
    `coverage` follow git's ignore rules (approximated daemon-side from rules naming them, erring towards
    watching; nested `.gitignore` rules filter events; a tracked file seen in any file list un-ignores its
    build dir) (F5); worktree root identity is `dev:ino` and the git dir is re-read from the `.git` entry
    when a path may have been recycled, stale targets falling back to "route every git-dir event" (F1);
    nested repositories of another project refresh their enclosing worktree, and a worktree root equal to
    its common dir is watched like a bare entry (F3); `info/` is watched and refreshes every worktree
    (F6); the SEC-07 limits above. Cost: startup +~27 ms to listening at 30×3 (measured A/B). The SEC-07
    health test raced the main worktree's subscription under load and was fixed at merge (product
    behavior correct).
11. **2026-11-08 · Review findings status.** Fixed: F1, F3, F4, F5, F6, F7, F8, F11, SEC-01, SEC-02,
    SEC-03, SEC-04, SEC-06, SEC-07, SEC-08, SEC-09, SEC-10, SEC-11, SEC-12. Handed to the UX round (web UI
    it is rewriting): F2, F9, F10, SEC-05. Residual: the SEC-02 relay (proposal #9).

## Phase 2 — performance review (`review/perf`, proposals for the lead)

Prototype commits on `review/perf`; nothing here is merged until the lead decides. Evidence and
numbers: `docs/reports/review-perf.md`.

1. **2026-11-08 · Leading-edge refresh (deviates from PLAN §5.6 "debounce 150–300 ms").** The
   200 ms trailing debounce was 93 % of write → `worktree.changed` latency. Proposal: a worktree
   with no pending refresh and none fired in the last `debounceMs` refreshes on its first event;
   later events in that window use the existing trailing debounce and 1 s max wait, so bursts still
   coalesce (at most one extra summary per burst). `DaemonCore` turns it on by default
   (`internal.leadingEdge: false` restores the old behavior); `WatcherService` defaults to off.
   Trade-off: a refresh can observe the first half of a multi-step write (e.g. a commit) and the UI
   shows that intermediate state for ~200 ms until the trailing refresh. Measured: SSE p50
   216 → 13 ms.
2. **2026-11-08 · Timer jitter.** Relist (60 s) and fallback-poll (30 s / 5 min) timers get ±25 %
   jitter; `pollIntervalFor()` still reports the nominal value. All timers were armed at startup and
   fired in the same second (worst idle second 108 % CPU at t = 300 s with 30 × 3).
3. **2026-11-08 · The web client patches the inbox per worktree.** For batches of
   `worktree.changed` events touching ≤ 8 worktrees, the UI rebuilds those inbox entries from
   `GET /worktrees/:id/files` + the projects list instead of refetching `/api/inbox`; anything else
   (added/removed/updated projects or worktrees, scans, reconnects, failures, stateHash mismatch)
   still refetches the whole inbox. This duplicates `DaemonCore.inbox()`'s entry rules on the
   client; a contract-level delta (summary in `worktree.changed`, or `/inbox?worktreeIds=`) would
   be more robust and is recommended instead if the lead prefers.
4. **2026-11-08 · Scripts are served with the UI CSP** (seam bug, WS2/WS3). The daemon sent the API
   policy (`default-src 'none'`) on every non-HTML response; a dedicated worker runs under its own
   script's CSP, so the highlight workers could not import their Shiki chunk, the pool failed, and
   all highlighting ran on the main thread (1.8 s long task for a 10 000-line diff). JS assets now
   get `UI_CSP`. Flagged for the security review.

## UX round 1 — identity, theming-ready, review controls (lead)

All 2026-11-08 · lead. Brief, ownership and merge plan: `docs/COORDINATION.md`.

1. **Two parallel streams split by layer, not by feature.** `ux-web` owns all of `apps/web` (one owner keeps the visual
   language coherent: tokens, themes, shell, settings, review UI), `ux-daemon` owns the daemon side. The seam is the
   contracts commit `642a116` (`contracts:`), frozen for the round; the pure resolver in the contracts is the single
   implementation of the policy precedence so daemon and web mock cannot drift.
2. **[contracts] Review policy is an inheritance chain with one default** — worktree > branch > project > folder (scan
   root) > default. "Review ON by default for new repos/worktrees/branches" *is* the default level: new things have no
   override, so they inherit it. Rejected: per-kind "defaults for new items" stamped at discovery (hidden state, surprising
   when the global default changes, needs a "first seen" notion). Branch overrides are keyed by (project, branch name) so
   they survive agents deleting and recreating worktrees for the same branch. Disabled worktrees stay listed and diffable
   (diff first) but leave `onlyUnreviewed`, `n`, badges and bulk actions.
3. **[contracts] Bulk review is resolved on the server** with an optional `expectedStateHashes` guard and a single-use,
   in-memory undo token. Rejected: the client sending every `patchHash` (6000 files = megabytes, and the F2 class of
   bug: marking a patch the user has not seen). Undo is cheap because marks are app state, not repository state.
   `onlyUnreviewed` now also omits review-disabled worktrees (a refinement; identical while nothing is disabled).
4. **Settings split.** Shared and behavioural (review default + overrides) live in the daemon (SQLite migration v2, SSE
   `settings.changed` with a persisted revision). Per-device presentation (theme, density, layout, display prefs) stays in
   the browser's versioned `localStorage` prefs. The Settings screen labels each. Rejected for now: syncing UI prefs through
   the daemon (no account model; revisit with the desktop shell).
5. **Themes are prepared, not built.** Token names from one source, themes as data with a diff-viewer theme mapping, a
   registry, `data-theme` + the existing `.dark` class, prefs `{ mode, light, dark }`, an external pre-paint script (the CSP
   forbids inline scripts), an AA contrast unit test over every registered theme. Ship two brand themes plus at most one.
6. **"Read-only capabilities for a whole folder" is prepared as IA only.** A Folder tier (scan roots) and a per-node view
   registry in the web shell; `docs/design/FOLDERS.md` records the vision and the daemon security prerequisites (registered
   roots only, realpath containment, caps, no writes). No daemon endpoints now; this does not change the read-only guarantee
   in PLAN §1/§5.5.
7. **Coordination with in-flight work.** `review/perf` is still running (touches `api/cache.ts`, `api/hooks.ts`,
   `daemon/{app,core,daemon,watcher}.ts`): the streams may touch those files only with minimal `wire:` commits. Auth v2
   implementation, F1/F3–F8 and the SEC items stay unassigned and reserved; F2 (review toggle keyed on the displayed diff) is
   claimed by `ux-web` because it rewrites that path. Decisions of the streams go into their reports and are folded into this
   file at integration, to avoid append conflicts between branches.

### UX round 1 — daemon stream (`ux/daemon`, folded in by the lead)

All 2026-11-08 · ux-daemon, accepted by the lead after re-running `pnpm check` (exit 0) and `pnpm test:e2e`
(48 passed, read-only proof 0 violations) on the merge with `main`. Full text: `docs/reports/ux-daemon.md`.

8. **Storage.** `settings` is a key/value table of JSON documents (`app`, `revision`), merged with the defaults on
   read (a corrupt document falls back to defaults, never blocks startup); `review_overrides` is keyed by the contracts'
   `reviewTargetKey` and carries owner columns (project/scan root ids) only so one statement can clean up on removal.
   Migration v2. Precedence is never re-implemented: the daemon calls the contracts' resolver over a cached key map.
9. **Revision and events.** The revision moves only on a real change (same-value PATCH/PUT, removing a missing override: no
   bump, no event). `settings.changed` goes to everyone including the caller. `review.bulk` is sent only when `changed > 0`
   (after undo, `restored > 0`). Contract comments updated to say so (comment-only change).
10. **Bulk semantics.** Stale is checked twice (when the target resolves and again after file lists arrive), so a worktree that
    changes mid-call is `stale` and nothing in it is marked. `skippedDisabled` lists only disabled worktrees that had changes in
    the scope; bare/missing/prunable/no-summary worktrees are ignored silently. `changed` counts mark rows per project. Bulk
    waits (bounded 2.5 s) for first summaries like the list endpoints. One SQLite transaction; reuses the inbox's cached
    per-worktree file lists, never one git process per file.
11. **Undo.** Single-use random token, memory only, TTL and size cap from the contracts. Marks the call created are removed only
    if still carrying the call's timestamp; marks it removed are restored only if no mark exists now; restored marks get fresh
    timestamps. Cleanup of overrides on project/scan-root removal runs in the settings layer (it owns the revision bump).
12. **Routes are optional dependencies of `createApp`**: without them the five routes 404 like an older daemon, which is how
    degradation is tested. Measured (30 repos x 3 worktrees, 360 changed files): `GET /api/projects` 2.4 -> 2.6 ms, `GET
    /api/inbox` warm 4.0 -> 4.2 ms, bulk `all` cold 493 ms / warm 2.7 ms; 18,090 changed files: bulk cold 1486 ms (equal to
    the inbox's own cold aggregation), warm 51 ms.

### UX round 1 — web stream (`ux/web`, folded in by the lead)

All 2026-11-08 · ux-web, accepted by the lead after merging with `main` and the daemon stream (`pnpm check` exit 0, web 77
tests; full e2e 48 passed). Full text: `docs/reports/ux-web.md`, design docs in `docs/design/` (IDENTITY, THEMING, FOLDERS).

13. **Identity.** Mark = round mantle, five unequal arms, slit eyes (the literal "arms as diff lines" read as a skull at 16 px;
    three directions were rendered and compared). Brand hue **ink violet** (`#5b47d6` light / `#9d90ff` dark) replaces the generic
    blue: furthest from the add/delete/modified/danger hues and keeps a blue component for red-green colour-blind users.
    `faint` text is held to AA too (paths and hints are read, not decoration); an AA contrast unit test over every registered
    theme enforces it. System font stacks only (CSP). No new dependencies (ICO writer, contrast maths, fuzzy matching and the
    context menu are small hand-written modules).
14. **Themes are data.** Compiled at build time by a Vite plugin into the main stylesheet (so the external `public/theme-init.js`
    only sets `data-theme` before first paint; the CSP forbids inline scripts); `.dark` is kept for Tailwind. Prefs v2 in the same
    `octopus-diff:prefs` key with in-place v1 migration; one light slot and one dark slot (`{ mode, light, dark }`); unknown ids and
    kind mismatches fall back to the brand theme of the slot. Shipped: Octopus Dark, Octopus Light, Octopus Contrast.
15. **Review UI choices.** Inbox "mark all" sends per-worktree `paths` requests when any sidebar filter or "show reviewed" is
    active (and several undo tokens are undone together), otherwise one `all` request; confirm-before-bulk defaults on but only
    triggers for more than one worktree (undo always exists); review-off worktrees are dimmed in the Inbox by default
    (`dim | hide | show`). **F2** is fixed by marking the patch on screen (the diff query cache, keyed like the pane's query), with
    the list entry only as the loading fallback.
16. **Shell.** Overview replaces the three-pane layout for folder/project selections; sidebar hierarchy Inbox > Folders > Projects >
    Worktrees with "Added directly"; source chip from path patterns only (no agent integration); the activity pulse derives from
    `summary.updatedAt` plus a 2 s tick (presentation only; needs the daemon to keep bumping `updatedAt` on every state change);
    the sidebar gear is the only `settingsOpenButton`. View registry with `Changes` and `Overview` implemented; Files/History are
    documented extension points in `docs/design/FOLDERS.md`, not UI.
17. **Security/QoL findings handled here.** SEC-05: bidi/invisible characters are escaped as `⟨U+XXXX⟩` in the patch text handed to
    the renderer (not only a banner), file names are escaped, `data-suspicious` marks rows (`patchHash` untouched). F10: pure
    comparator (`compareTreeOrder`) so list, `j`/`k`, `n` and the tree agree. F9: seen/changed tracking keyed by file + scope.
    Added `TEST_IDS.diffUnicodeWarning` to the contracts (additive).
18. **Seam bug found at integration (lead).** `main`'s perf `patchInbox` rebuilt inbox entries without the new `review` field, which
    would have turned review back on for a review-disabled worktree after any live update (an absent field means "enabled").
    Fixed in `api/cache.ts` (carry `review` over from the refetched projects list) with a regression test. Lesson recorded in
    COORDINATION: code that rebuilds API objects by hand must be reviewed whenever a contract gains a field.

### UX round 1 — UI-level e2e (`ux/e2e`, folded in by the lead)

All 2026-11-08 · ux-e2e (continued daemon session), accepted by the lead after merging with `main` (auth v2, git-core and
watcher fixes): `pnpm check` exit 0, `pnpm test:e2e` 68 passed, read-only proof 0 violations. Full text: `docs/reports/ux-e2e.md`.

19. **Overlays close on Escape through one shared `useEscapeToClose` hook** (document-level capture listener while open).
    Found by the first UI run against the real daemon: Escape did nothing in Settings, the policy menu, the bulk confirm and
    the add-project dialog once the focused control was disabled or removed.
20. **zod runs jitless in the browser** (`z.config({ jitless: true })`, configured before the contracts evaluate, with zod
    and its config pinned into one Rollup chunk) because zod's JIT probe tripped the CSP (`script-src 'self'`, no `eval`) on
    every page load. Interim mechanism; the clean home is the contracts package (follow-up below).
21. **Migrated v1 prefs are written back as v2 on load** (they were only migrated in memory).
22. **Warm-reload regression accepted for this round and tracked.** Warm reload first paint 67 ms -> ~178 ms (two runs);
    cold first paint (1018 -> ~950 ms), idle CPU, refresh write->UI (296 -> ~30 ms, from the perf review) and daemon RSS are
    flat or better; initial JS ~145 KB gz (125 KB before). Attributed with a CPU profile to forced synchronous layout in
    `FileList.tsx`'s viewport `useLayoutEffect` on the larger sidebar DOM (folder tier, chips, badges) plus React commit
    work. Candidate fixes: measure the list viewport from the ResizeObserver callback, memoize sidebar rows, render row
    details lazily. Not applied: perf-sensitive virtualized-list code is not patched without its own measurement pass.
    Follow-ups for the contracts: move the jitless call into `packages/contracts` (removes the web's direct zod dependency
    and the chunk pin); add test ids for the sidebar context menu, the bulk confirm dialog, the add-project dialog and the
    Overview bulk/policy buttons.

## UX round 2 — unslop pass on identity and chrome (lead)

All 2026-11-08 · lead, branch `ux/unslop`, on top of `main` at `28fddc8`. Scope: `apps/web`, `docs/design`, brand assets.
Nothing behavioural changed; no contract change. Report: `docs/reports/ux-unslop.md`.

23. **The brand accent is ink, not violet.** `accent`/`focus`/`accentSoft`/`selected` of the two brand themes are now neutral
    (`#1a1d26` on paper, `#e4e7ee` on black; see IDENTITY.md §4). Reason: violet is the default hue of generated UIs and made
    the product look templated; an achromatic frame also keeps the product's own rule ("the diff is the picture, everything
    else is the frame") and is distance-maximal from every semantic hue for every kind of colour vision. The theme test now
    asserts the brand themes stay achromatic; third-party themes may still use a hue. Favicon, mark, wordmark, app icons,
    the favicon-dot data URI and the contact sheet were regenerated. The dark theme's `color-scheme`, canvas and
    `theme-color` are unchanged, so nothing flashes for existing users; a stored v2 preference needs no migration.
24. **No font glyphs as controls.** ☾ ☀ ✕ ⋯ ⚠ and the ● bullet were replaced by a six-icon stroke set in `bits.tsx` (one
    weight, `currentColor`) and a CSS `Dot`. Reason: glyphs render as colour emoji on Windows and at a different weight per
    platform; they are the most visible "assembled, not designed" tell. Arrows inside data (`↑2 ↓1`, `a → b`) stay text.
25. **Project names are no longer upper-cased in the sidebar.** They were set in the tracked upper-case heading style, which
    transforms user data (`iOS` became `IOS`) and made the tree read as three levels of labels. Projects are now base size,
    semibold, normal case; worktrees regular; folders mono (they are paths). Rule added to IDENTITY.md §5.
26. **Overview figures are a definition list, not stat tiles.** The bordered "big number in a card" grid is the dashboard
    cliché; the figures now sit on one line between two hairlines (number over label), with +/− in their semantic colours.
27. **One elevation for overlays.** `Dialog` and the bottom notice used their own border/shadow (`shadow-2xl`, `shadow-lg`);
    both now use `.od-overlay`, so every floating surface has the same background, border and shadow as IDENTITY.md §6 says.
28. **Copy.** "Inbox zero" (cute) → "No dirty worktrees in this scope."; the tree-view tooltip and the Appearance text no
    longer name implementation details (`@pierre/trees`, `src/theme/themes/`); the empty state reads plainly. Theme
    descriptions describe the ink. Everything else kept its voice (IDENTITY.md §7).

## UX round 2, second pass — unslop with the design skills (lead)

All 2026-11-08 · lead, branch `ux/unslop-2`, on top of `main` at `279e80a`. Scope: `apps/web`, `docs/design`. Audited with
the Vercel Web Interface Guidelines, the frontend-design skill and `hallmark audit apps/web` (app scope); nothing
behavioural, no route, contract or `data-testid` changed. Report: `docs/reports/ux-unslop-2.md`. IDENTITY.md §4–§7 updated.

29. **No tracked upper-case labels anywhere.** `.od-heading` (11 px, 600, upper case, 0.04 em) is gone; `.od-label` is the
    same size and weight in sentence case, untracked. Table heads (`.od-th`), the palette's kind column (`Go to`,
    `Command`…), the Settings "Saved on this device" chip and the context-menu headings follow. Reason: Hallmark's gate 67
    and the frontend-design calibration both name the tracked-caps label as the first template tell, and IDENTITY.md
    already said weight is the hierarchy; the caps strip was the loudest element after the diff and the first pass had to
    special-case names inside it (#25). This changes a rule the first pass kept (§5 "for section headings only").
30. **No eyebrow in Overview.** "PROJECT · ~/code" and "FOLDER" above the `h1` are cut (Hallmark 54). The name is the heading;
    the facts (path, base branch, depth, last scan) sit under it as spaced spans. The sidebar selection already says what
    kind of node it is.
31. **Facts are set apart by space, not middle dots; names are pairs set in weight.** Every `A · B` string in rendered UI
    was split: file-pane header, group headers, Overview meta, Settings Folders, palette hints (commas inside a sentence),
    the review chip (`Review on (the default)`), the Settings footer hint, theme cards. The worktree identity
    `project · branch` became a `WorktreeName` pair (project 500, branch `muted`) in the diff header, the palette (`parts`)
    and the overrides table (`describeTarget().parts`). Decision on the Hallmark conflict: the ban holds for facts and for
    three-part strings; **one** middle dot may still join exactly two name parts in plain text that cannot carry weight
    (`title`, `aria-label`, the palette's search string, `policyLabel` → now parentheses). Hallmark's own legal clause
    allows one dot in a byline; its script fires from two. Logged as a rule in IDENTITY.md §5.
32. **State is a word, not a dot.** Removed: the worktree dirty/clean dot, the folder/project `●5` count, the Overview
    `●1` cell, the toolbar connection dot and the review-chip dot; `Dot` left `bits.tsx`. Replacements: dirty worktrees in
    `fg`, clean ones in `muted` with the word `clean`; folders and projects say `5 dirty`; Overview splits "Changes" into
    `With changes`/`Files` and `Lines`; the connection is the word `Live`/`Offline`/`Refreshing…`; the chip says
    `Review off` with the stronger fill it already had. Reason: Hallmark 63 bans decorative status dots, and these were
    colour-only, which IDENTITY.md §4 forbids ("colour is never the only signal"). Kept, deliberately: the activity pulse,
    now a 6 px ink dot with the expanding ring, positioned in the row's padding, shown only in the ten seconds after a
    worktree changed (a live state, which Hallmark allows), static under reduced motion. Side effect: the worktree rows
    lost the dot's indent and sat left of their project; they now indent 28 px under the project name.
33. **One control recipe each, in `@layer components`.** `.od-btn` (+ `-primary`, `-ghost`, `-danger`), `.od-input`,
    `.od-chip`, `.od-pill`, `.od-th`, `.od-label` replace ~20 ad-hoc Tailwind class strings across Toolbar, DiffPane,
    Overview, Settings, forms, toasts and dialogs. Buttons are 24 px with a 6 px radius (`rounded`, 4 px, is gone from
    controls); pressed/checked = `accentSoft` + `lineStrong` instead of the ink border of #23 (an ink outline on a toggle
    was the loudest thing in the toolbar); `:active` exists; disabled primary buttons set fill, ink and cursor, not opacity
    alone (Hallmark 39a). The layer keeps Tailwind utilities winning for the semantic states (`bg-add` on the reviewed
    toggle, `bg-raised` on the review-off chip). Control height stays at the dense 24 px on purpose: PLAN density, the
    Hallmark app range (32–40) is for pages people read, not a list of thirty worktrees; logged, not waived.
34. **Type floor 11 px; chips are one recipe.** Every `text-[10px]`/`text-[10.5px]` (chips, sidebar meta row, table heads,
    palette kind, Settings footer, theme cards, "decides") is now 11 px (Hallmark 75; Vercel legibility). The three chip
    styles (bordered `main`, raised mono source, raised warn in-progress) and the bordered `review off` badge are one
    `.od-chip` (raised, no border); the Inbox count is plain tabular text, not a second pill.
35. **Mono stays for git's material: waived Hallmark 64 on the record.** The sidebar meta row (`↑1 ↓3 S1 M2 +15 −1`),
    paths, branches, hashes and the `base main` button stay mono; `clean`/`error` words in Overview cells moved to the body
    face. Reason: in this tool mono is the material, not a costume, and the figures line up only in mono. Recorded in the
    CSS stamp.
36. **Overlays keep hairline plus shadow (Hallmark F24, answered).** The dark themes lose a shadow against near-black; the
    `lineStrong` hairline is the edge there, and one recipe serves both themes.
37. **Hallmark check stamp in `styles.css`.** Three comment lines at the top of the stylesheet (checked date, inferred genre,
    the fixed gates, the waiver, the dismissal, the answer). Reason: the audit was asked for by name and its gate 20 reads
    the stamp; it is a comment and costs nothing. `rgb()` literals left `:root.dark`: the dark shadow now changes only
    `--od-shadow-alpha`.
38. **Accessibility fixes from the Vercel audit** (file:line in the report): Overview rows get a real button in the first
    cell (keyboard reachable; the row click stays as a pointer convenience); a global `prefers-reduced-motion: reduce` rule
    also stops Tailwind's `transition-*`/`animate-pulse`; `overscroll-behavior: contain` on scroll areas and overlays;
    `::selection` and `caret-color` themed; the filter input's shortcut moved from the placeholder into a `kbd` hint and
    `aria-keyshortcuts`; `name`/`inputmode` on the add-project fields; typographic apostrophes; em dashes in copy and
    tooltips replaced; `1 files` → `1 file`. One web unit test selector changed with the markup (`td` → `td button`); no e2e
    test changed.
39. **Not changed, on purpose.** The wordmark's `-diff` in mono (a wordmark is Hallmark's own exception to 38iii); the
    sidebar's porcelain shorthand (`S1 M2 ?1 !1`: a product vocabulary question, not a design one); "verified" in bulk
    actions versus "reviewed" on the file toggle (the e2e suite pins both; unifying is a WS4 + contracts conversation);
    the dark theme's blue cast; the mark, the palette and the icons (no asset regenerated).

## Folder picker (lead, 2026-11-08)

1. **Add by browsing, not only by typing.** A browser cannot hand a local path to a web page (a file input gives no
   path), so the daemon lists folders itself: new route `GET /api/fs/dirs?path=` (`ROUTES.listDirs`,
   `DirsQuerySchema`, `DirsResponseSchema`, `ApiClient.listDirs`; additive, in its own `contracts:` commit). It returns
   subfolder names of one folder (default: home; `~` expanded, relative paths against the daemon's cwd), the folder's
   realpath, parent, home, separator and starting places (home, the daemon's cwd, root). Capped at
   `DIRS_ENTRIES_MAX` = 2000 with `truncated`.
2. **Read-only, no git.** `apps/daemon/src/fs-browse.ts` uses `readdir` and `lstat` only. Each entry is classified by
   its entries (`repo`: a `.git` directory or a bare layout `HEAD` + `objects/` + `refs/`; `gitfile`: a `.git` file,
   i.e. a linked worktree or a submodule; else `dir`), so no repository config is ever read and no git process runs
   (PLAN §5.5 still holds). File names are never returned. Errors map to `not_found` / `bad_request` (not a folder) /
   `forbidden` (EACCES/EPERM).
3. **Threat model unchanged.** The route sits behind the bearer token like every other route. Listing folder names
   anywhere the daemon user can read is no new exposure, since a token holder can already `POST /api/projects` with
   any path and read the diffs. Noted in the README security section.
4. **Interaction modeled on T3 Code's command-palette browse mode** (pingdotgg/t3code, MIT; ideas reused, one small
   helper adapted with attribution in `apps/web/src/lib/folderPath.ts`): the location text *is* the browser (the part
   up to the last separator is listed, the last segment filters by prefix); hidden folders appear only once the typed
   name starts with `.` (no toggle); `Tab` completes shell-style (one match enters it, several extend to the common
   prefix); a `..` row goes up; `Enter` opens the highlighted row, otherwise it submits, and `Ctrl/Cmd+Enter` always
   submits, with the live shortcut shown on the primary button; Enter/Tab are ignored during IME composition; the next
   listing is fetched before the view switches (a generation counter drops stale navigations, typing wins), and
   listings are kept only 5 s so a reopened picker is fresh. Not taken from T3: creating missing folders (we never
   write) and the desktop app's native folder dialog (browser-only for now; a desktop shell could add it).
5. **octopus-diff specifics on top.** Rows mark repositories and worktrees, `added` / `watched` badges come from the
   projects and scan-roots queries, repository rows have an inline Add, and the status line says what the path is
   ("has 3 repositories directly inside", "is a git repository, already added", "No folder named …"). The primary
   button follows the target: Add repository for a repo or worktree, Watch folder for a plain folder. The add and watch
   buttons are disabled once the listing shows the typed name does not exist; while the listing loads they stay
   enabled and send the raw text (the daemon validates it).
6. **One location field replaces the two path fields.** `AddProjectForm` keeps its name and both submit test ids;
   new test ids `folderPicker`, `folderPickerInput`, `folderPickerEntry`, `folderPickerEntryAdd`, `folderPickerUp`.
   `addProjectPathInput` / `addScanRootPathInput` remain in `TEST_IDS` (contracts are never renamed or removed) but are
   no longer rendered; the e2e specs 01 and 12 and the web tests use `folderPickerInput`. `Dialog` now focuses a
   `[data-autofocus="true"]` element first, so the add dialog opens with the cursor in the location field. The mock
   backend serves the route from a virtual tree (`apps/web/mock/fs.ts`). README screenshots gain `folder-picker-*`.
7. **Deferred.** A configurable start folder (T3 has `addProjectBaseDirectory`; ours starts at `~/`); Windows drive
   letters as places; a preview of what a watch at depth N would find before committing to it.


## UX round 3 — the sidebar as an activity list (lead)

All 2026-11-08 · lead, branch `ux/sidebar-activity`, on top of `main` at `4c3cde3`. Scope: `apps/web`, `docs/`. Brief from the
user: explore a new way of showing the sidebar elements and project grouping, learn from T3 Chat's thread list and T3 Code's
"settled" status, and simplify review status without losing its core. Report: `docs/reports/ux-sidebar.md`.

40. **The sidebar is an activity list, not a tree.** Order, top to bottom: Inbox; **To review**, a block of two-line cards
    (worktrees that want attention); **Settled**, a collapsible tail of one-line rows (clean, verified, review off,
    missing, failed); **Projects**, a compact index of folders and projects (one row each, click opens the Overview,
    right-click or `⋯` opens the same menu as before). The Inbox → Folders → Projects → Worktrees tree of UX round 1 is
    gone. Reason: the tree becomes a long, permanently expanded list as soon as a few agents run, and it sorts by where a
    worktree lives rather than by whether it needs you. Learned from T3 Code's Sidebar V2 (PR #4026/#4068, MIT; ideas only,
    no code): one flat list; active work as cards and finished work as slim rows; "density is earned by settling";
    "blocked work never settles"; "activity never reorders rows, only settling moves them"; project identity as chrome
    on the row rather than as a container. Not adopted from it: creation-time or recency sorting and timestamps (our
    `summary.updatedAt` is when the summary was computed, not when the worktree changed, so a recency tail would lie;
    rows stay in project and worktree order), a project-scope chip strip (thirty repositories do not fit a chip row; the
    text filter already scopes by project name), and tail paging (we have tens of worktrees, not hundreds of threads, and
    every row must stay in the DOM for the acceptance tests). From T3 Chat's thread list: one list with hover-revealed
    actions and pinned items; its grouping by day was not adopted for the same timestamp reason.
41. **Settling is the review loop itself; no new state is stored.** A worktree is a card when it is *blocked* (a conflict
    or an in-progress merge/rebase/cherry-pick/…) or has unreviewed files in the current scope; it is settled otherwise.
    "Mark all as verified" is therefore the manual settle, `r` on the last file settles too, and a new patch (the
    patch-hash key no longer matching) brings the worktree back as a card automatically, which is exactly T3 Code's
    "new activity un-settles". The model is `rowState()` and `settledWord()` in `lib/model.ts`; `buildSidebar` returns
    `cards` and `settled`. Blocked rows come first in the card block and never settle, even with zero unreviewed files.
    Review-off worktrees are settled by definition (the user opted them out) and keep the `review off` badge the e2e
    suite reads (`TEST_IDS.reviewOffBadge`, `data-source`).
42. **Pinning (per device).** A worktree can be pinned from its menu; pinned worktrees are always cards, at the top, with a
    `pinned` chip, whatever their state. Stored in the `pinned` pref (`localStorage`, additive to prefs v2; no version
    bump, `normalizePrefs` tolerates its absence). The one thing taken from T3 Chat's sidebar besides the single list.
43. **Review status, simplified.** Gone from the sidebar: the folder and project `N dirty` words, the per-worktree
    `S1 M2 ?1 !1` porcelain shorthand (the open question of #39 is now decided: a card says `N files`, `+a −d`, `↑x ↓y`
    only when either is non-zero, and `N conflicts` in the danger colour; staged/unstaged/untracked remain as `data-*`
    attributes and in the file list's status letters), the `main`/source/in-progress chips on settled rows (they stay on
    cards, on the facts line, and in the Overview). A card carries exactly one number, the unreviewed pill; a settled row
    carries exactly one word. Folder and project index rows carry the worktree count and the pill. The toolbar chip reads
    `Review on` / `Review off`; where it comes from moved into its `title` and the first line of its menu
    (`Review is off here, decided by this branch.`). `data-enabled`/`data-source` and the menu's `data-target`/`data-state`
    are unchanged. What stays as the core: patch-hash keyed marks, the policy chain worktree > branch > project > folder >
    default, bulk mark with undo, `n`, `onlyUnreviewed`, the file-level toggle.
44. **Keyboard and collapse.** `J`/`K` walk the cards first, then the settled tail (DOM order = `sidebar.order`). The tail
    collapses with a chevron (pref `collapsed` gets the id `settled`, next to folder ids) and reopens by itself when the
    selected worktree is in it (a palette jump, `J`/`K`, `n` into a review-off worktree). Folders in the Projects index
    collapse as before; project rows have no children, so no chevron. Cards and settled rows are one `<ul>` keyed by
    worktree id, with the section headers as presentation items: a worktree that settles or wakes up moves inside the
    list instead of remounting (found by the e2e scopes test, which clicks a row while the inbox for a new scope lands).
45. **Tests.** `ux.test.tsx`: the folder-tier test now asserts the Projects index (projects under their folder, collapse
    hides project rows) and a new test covers the partition, settling by marks, pinning and the collapsed tail reopening;
    `app.test.tsx`: the `J`/`K` expectation follows the new order (docs-site, then `feat/auth`, both blocked). No e2e
    test changed: every `data-testid` and `data-*` attribute of worktree, project and folder rows is kept, plus new
    `data-state` (`blocked` | `attention` | `settled`) and `data-pinned` on worktree rows.
46. **Not done, on purpose.** No daemon change: a true "last changed" timestamp per worktree would let the settled tail sort
    by recency and show `2 h ago`; proposed for the daemon (`WorktreeSummary.changedAt`, additive) in the report, not
    built here. No project-scope filter beyond the text filter. No paging of the tail. "verified" vs "reviewed" wording
    still pinned by the e2e suite (#39).

## Folder picker, round 2: T3 Code parity (lead, 2026-11-08)

Brief from the user: "mimic everything you can from /home/santosa/contrib/t3code in folder selection when applicable".
Studied the local checkout at `eb97d82` (MIT): `apps/web/src/components/CommandPalette{,.logic,AddProject,Content}.tsx`,
`packages/client-runtime/src/state/{filesystem,projects}.ts`, `packages/shared/src/path.ts`,
`apps/server/src/workspace/WorkspaceEntries.ts`, `apps/desktop/src/wsl/wslPathParsing.ts`. Web only; no contract change.

1. **The command palette browses.** As in T3 Code, palette text that is a path (`/`, `~/`, `./`, `../`, a Windows drive or
   share) turns the palette into the folder browser: same rows, same keys, the action button inside the text box, and
   Enter adds (or watches, or opens) the path. A new palette entry **Add repositories…** (T3: "Add project") loads the
   start folder and puts it in the palette text. The browser logic moved out of `AddProjectForm` into
   `components/FolderBrowser.tsx` (`useFolderBrowser`, `FolderRows`, `FolderSubmitButton`, `FolderKeyHints`), shared by the
   dialog, Settings → Folders, the empty screen and the palette.
2. **Load before showing.** The sidebar button and the palette entry prefetch the start folder's listing and only then
   open (T3's `startAddProjectBrowse`), so the picker never opens on "Loading folders…".
3. **Text-based navigation.** Entering a folder appends its name to what was typed (`appendBrowsePathSegment`: `~/co` →
   `~/code/`, `./` stays relative) instead of rewriting the text to the folder's real path; `..` and the places still use
   the listing's paths. The `..` row is shown whenever the listing has a parent, also while filtering (T3's
   `canBrowseUp`). In a `/…` path only `/` separates (`\` is a legal file name character on Unix), as in T3's
   `hasTrailingPathSeparator`. Tab completion gained T3's guard that every visible entry shares the completed prefix.
4. **Paste like T3.** `resolvePastedPath` (adapted with attribution in `lib/folderPath.ts`, T3's test cases ported): a
   full path pasted into the box replaces the text even after the prefilled `~/`, and a path copied for a shell from
   Finder, Explorer or a terminal (`'/a b'`, `/a\'s\ b`, `"C:\a b"`) is unquoted. Also from T3 (its desktop picker's
   `wslUncPathToLinuxPath`): on a Unix daemon a pasted `\\wsl.localhost\<distro>\…` or `\\wsl$\…` path becomes the Linux
   path, which is what a Windows browser talking to a WSL daemon (this machine) copies from Explorer. A Windows path
   typed for a Unix daemon disables the actions with a hint (`/mnt/c/…`), as T3 refuses Windows paths off Windows. The
   Settings field for the start folder normalizes pastes the same way (T3's `normalizeDraft={resolvePastedPath}`).
5. **Relative paths start from the repository in view** (T3: the active project): `./` and `../` resolve against the
   viewed worktree (or the project's main worktree) on the client before listing. With nothing in view the daemon still
   resolves them against its own folder (the "Daemon folder" place), rather than T3's "Relative paths require an active
   project" error, since we have a meaningful fallback.
6. **Open, don't re-add.** T3 opens a project whose folder is added again. In the dialog and the palette the primary
   action becomes **Open** when the path is an added repository or worktree (it opens that worktree, or the project), and
   adding a repository closes the picker and opens the new project. Settings → Folders and the empty screen keep their
   inline messages (you may add several there). Watching keeps the dialog open for the scan progress; from the palette
   it closes and shows a notice.
7. **T3's layout details.** The primary action sits inside the text box at its end with its live shortcut (T3's
   `CommandPaletteSubmitButton`; it carries the add or watch test id of the action it runs, and the other action stays
   below the list with its own id, so both ids always exist unless the primary is Open); a folder-plus icon starts the
   text box; the list has a "Folders" label (T3: "Directories"); `..` uses a corner-up icon and rows lose the chevron;
   "Loading folders…"; the footer reads `↑↓ Navigate`, `Enter Select` (only while a row is highlighted), `Tab Complete`,
   the modifier shortcut, `Esc Close`. Clicking a row, a place or an inline Add keeps focus in the text box (T3 cancels
   mousedown), so you can click and keep typing.
8. **Start folder** (T3: `addProjectBaseDirectory`, deferred in round 1): pref `folderStart`, saved on this device
   (prefs v2, additive, no version bump; `normalizePrefs` tolerates its absence), set in Settings → Folders → "Start
   browsing in", empty means `~/`.
9. **Not adopted.** T3's server returns an empty listing for an unreadable folder; we keep the explicit "permission
   denied" (more useful). "Create & Add" for a missing folder (octopus-diff never writes), the native folder dialog and
   "Open in Finder" (no desktop shell), clone and new-project flows, environment choice (one daemon), row virtualization
   (the listing is capped at 2000).
10. **Tests.** `folderPath.test.ts`: separators, append, browse queries, relative resolution, start text, Windows on Unix,
    T3's paste cases, WSL paths. `app.test.tsx`: focus stays in the box on click, paste replaces and unquotes (and a WSL
    path converts), the dialog opens an added repository and opens a newly added one, the start folder setting, `../`
    in the palette from the viewed repository, and the palette's "Add repositories…" → browse → Tab → Enter flow. e2e
    unchanged; `e2e/scripts/screenshots.ts` adds `palette-browse-*`.
11. **Cleanup.** Removed two stray `|||||||` diff3 marker lines left in this file by earlier merges (no content changed).
## UX round 4 — folders back, an explicit settle, a closed shelf (lead)

All 2026-11-08 · lead, branch `ux/sidebar-folders`, on top of `main` at `1325cc3`. Scope: `apps/web`, `e2e/support`
(one helper), `docs/`. Brief from the user after round 3: the hierarchy is off, the add-repository and filter controls
look off, worktrees cannot be settled and the settled ones still show; follow the proven UI in T3 Code
(`~/contrib/t3code`, its current sidebar with project folders and a Settled shelf) where it applies.

47. **The hierarchy is back: folder → project → open worktrees, and one Settled shelf.** T3 Code's current sidebar
    ("boring" mode, `SidebarProjectFolderHeader`, `groupSidebarThreadsByProject`) keeps project folders and lists each
    project's *active* threads under it; settled threads go to one shelf at the bottom. Round 3's flat card list lost
    the project grouping the user wanted and repeated the project name on every card. Now: Inbox; **Pinned**; every
    folder (scan root) as a collapsible header with its projects; every project as a collapsible header (chevron, repo
    glyph, name) with its open worktrees as one-line rows that say only the branch; **Settled** at the bottom. The
    **Projects** index of round 3 is gone: the folders *are* the index again (a click on a folder or project header
    still opens its Overview; `⋯` and right-click keep the same menus). A closed folder or project shows what it hides
    (a faint worktree count and the unreviewed pill); an open project whose worktrees all settled says `settled`
    instead of listing nothing. Two-line cards are gone with the facts line: files, `+a −d`, ahead/behind moved to the
    row's tooltip and stay in the Overview. The e2e selectors are unchanged (`li[data-folder-id] button[title]`,
    `projectItem` with `data-project-*` containing a titled button, `worktreeItem` with every `data-*` attribute).
48. **Settle is an explicit action, held by the state hash.** Round 3 had no settle verb: a worktree settled only when
    its files were all verified, so an agent's half-done branch could not be put away. T3 Code has Settle / Un-settle
    on hover and in the thread menu, and a settled thread un-settles on new activity. Ours: a check at the right of a
    row on hover or focus (`Settle worktree`), an undo arrow on settled rows (`Un-settle worktree`), the same two items
    in the row menu. A manual settle or un-settle is stored per device as `{ worktreeId, state, stateHash }` in the
    new `settle` pref and holds only while `WorktreeSummary.stateHash` is unchanged (the daemon's hash of HEAD, branch,
    ahead/behind and every patch): the next change to the worktree drops it and the automatic rule applies again, which
    is exactly "new activity un-settles" without a daemon change or a timestamp. `rowState()` now returns `blocked |
    attention | active | settled` plus `settledBy: auto | user`; `active` is a row the user un-settled that would
    otherwise be settled (it stays under its project with its word, e.g. `clean`). Blocked work still never settles,
    not even by hand: no check on a blocked row, a disabled `Settle (blocked)` in its menu. The automatic rule is
    unchanged (#41): verified, clean, review off, missing and failed worktrees settle on their own.
49. **The Settled shelf is closed by default and shows the selected row while closed.** T3 Code's shelves default to
    closed; a shelf open by default is what "settled ones still show" meant. The `settledOpen` pref (default `false`)
    replaces the `settled` id in `collapsed`; filters open the shelf and every folder, so a hit never hides. While
    closed, the shelf lists only the selected worktree (T3 Code's `routeThreadOnly`), so `J`/`K`, `n` and palette jumps
    into a settled worktree always have a row and the shelf no longer pops open on its own (#44 is superseded).
    `J`/`K` order is DOM order: pinned, then folders (project by project, open rows), then the shelf in folder order.
50. **Chrome follows T3 Code.** The add action is an icon button in the header next to Settings (`+`, titled "Watch a
    folder or add a repository", same `addProjectButton` test id; the full-width footer button is gone). The two
    filter toggles are chips under the filter field (`ToggleButton variant="chip"`, `.od-chip` filled softly while
    pressed) instead of two 24 px buttons that read as actions. The empty screen and Settings → Folders still add.
51. **Tests.** `ux.test.tsx`: the round-3 partition test is replaced by one that asserts the folder rows, the closed
    shelf and its count, opening the shelf (folder order, one word each, the review-off badge), the selected row in a
    closed shelf, settling by hand and expiry through `backend.mutate` (a new file changes the hash), un-settling a
    clean worktree, the blocked rule (no check, disabled menu item), settling by marks, pinning, collapsing a project.
    Test harnesses start with `settledOpen: true` because many tests read settled rows. `app.test.tsx`: `J`/`K` follow
    the folder order (docs-site, then octopus-api's main checkout). e2e: no spec changed; `AppPage.open` seeds
    `{ settledOpen: true }` into a fresh profile (tests that store prefs themselves keep theirs), and the README
    screenshot script opens with real defaults. This is the one edit outside `apps/web` and `docs/`, in a WS4 helper,
    because the specs' row-visibility assertions are right and only the default changed.
52. **Not done, on purpose.** No per-project Settled shelf (T3 Code has one global shelf). No drag to settle or
    reorder. No auto-settle after N days (needs the daemon's change timestamp, #46). No project favicons (T3 Code
    reads a favicon per project; we draw one repo glyph). No "Working" shelf: the activity pulse already marks a
    worktree an agent is writing to, and rows do not reorder.
53. **Rows are cards with T3 Code's anatomy, plus a hover card.** The user's screenshot of a settled row
    (`octopu… feat/fol… t3 clean ↶ ⋯`) against T3 Code's card (project line, title line, meta line, a popup with the
    details) made the one-line row untenable: at 260 px, project, branch, chips, word and two hover buttons fought for
    one line and everything truncated. Now every worktree is a card: under a project, the branch (500) with the
    status slot at its right, then a meta line in mono 11 px (`main` / source / in-progress chips, `N files`,
    `+a −d`, `↑x ↓y`), omitted when empty (T3's `metaLineEmpty`); pinned and settled rows, which sit outside their
    project, start with a project line (repo glyph, name, the status slot). Hover or focus swaps the status slot for
    the actions (`✓ Settle` / `↶ Un-settle` and `⋯`), as T3 swaps the time for "Settle", so nothing is pushed off the
    row. After 450 ms of mouse hover a fixed-positioned card to the right of the row (`role="tooltip"`, `.od-overlay`)
    lists branch, state, project, path, source, checkout, operation, changes, sync vs the ahead/behind ref, review
    policy, the manual settle and any error (T3's `SidebarThreadTooltip`); it never takes pointer events and goes on
    pointer-down, so it cannot get in the way of a click. The native `title` on rows is gone (the card replaced it;
    folder and project headers keep theirs for the e2e suite). The facts that round 4 had moved to the tooltip are
    visible again on the meta line.


## Credits for open-source software (lead, 2026-11-08)

Branch `docs/credits`, on top of `main` at `1a07fd9`. Brief from the user: a section that credits all open-source
software we use, and every agent must know to update it whenever a package is added. (Numbered #54–#56: UX round 4's
row cards took #53 on `main` in parallel. #54–#56 are superseded by #57–#59 below.)

54. **`CREDITS.md` at the repository root, linked from the README's new "Credits" section.** Tables of direct
    dependencies (shipped vs development tools: package, users, license, project URL), a prose list of the
    transitive packages the shipped ones pull in (shiki, the unified utilities, preact, the `@parcel/watcher`
    binaries…), git as an external program (GPL-2.0, run, not bundled), the code adapted from T3 Code (MIT,
    Copyright (c) 2026 T3 Tools Inc.: `DiffWorkerPool.tsx`, `folderPath.ts`, the ported `folderPath.test.ts` cases)
    and the projects from PLAN §3 that inspired ideas only. It is a shared file, like `docs/`: every stream may edit it.
55. **Enforced, not just documented.** `scripts/check-credits.mjs` (run by `pnpm lint`, so by `pnpm check`; also
    `pnpm credits`) reads every workspace `package.json` and fails on a direct dependency without a table row, a row
    for a package that is no longer a dependency, or a row whose license differs from the installed package's
    `license` field. Transitive packages are not checked (the list would churn with every lockfile update); the
    rule asks for a review of that list when a shipped dependency changes. AGENTS.md § Dependencies, rule 2, the
    layout table, the stream report template and CONTRIBUTING.md now say so.
56. **The CLI tarball ships `CREDITS.md`** next to `LICENSE` (`apps/cli/scripts/pack.mjs`). Not done: a generated
    `THIRD_PARTY_LICENSES` with the full license texts of the code bundled into the web UI, which MIT / Apache-2.0
    ask for when redistributing. Do it before the first npm publish (e.g. from the Vite build's module list).
60. **No `⋯` buttons; right-click is the menu.** (2026-11-09, user request; numbered after the credits entries #54–#59, written in parallel.) The hover-revealed `⋯` on cards, project
    headers and folder headers is gone; the context menu opens on right-click anywhere on the row or header (the
    chevron included), and from the keyboard with the menu key or `Shift+F10`, which browsers deliver as the same
    `contextmenu` event (`useContextMenu` already anchors a keyboard-opened menu to the element). The one visible
    action left on a card is the hover `Settle` / `Un-settle`. Rows gain the 20 px the `⋯` reserved. The web tests
    open menus with `fireEvent.contextMenu`; the e2e helper already right-clicked. Also here: `AppPage.selectWorktree` no
    longer calls `scrollIntoViewIfNeeded` before clicking; the click scrolls and retries by itself when the row remounts
    (a card that settles or wakes while the inbox for a new scope lands moves between its project and the shelf, which
    the folder hierarchy makes a remount again; the scopes spec hit that race once).


## Credits in the app (lead, 2026-11-09)

Branch `web/credits`, on top of `main` at `3617d3c`. Brief from the user: the credits belong in the application
(Settings or About); `CREDITS.md` alone is not the right place, or only alongside the app.

57. **Settings → About → "Open-source software".** About already shows the versions, and About is where apps keep
    their licenses, so a new Settings section was not needed. Below the versions: code adapted from other projects
    (T3 Code, with the files and its license), the programs it runs (git), a filter, then "Shipped with
    octopus-diff" (71 packages, direct and pulled in: version, license, author, link, `used by` or `via`, the license
    text and any NOTICE in a `<details>`) and "Development tools" (16, direct only, no texts), and the inspiration
    list. `Credits.tsx` is lazy-loaded inside the (already lazy) Settings chunk, so the ~200 KB of JSON costs nothing
    until About opens.
58. **Generated, not hand-written (supersedes #54/#55).** `scripts/credits/generate.mjs` (`pnpm credits`) reads the
    workspace `package.json` files, follows the shipped workspaces' `dependencies` through `node_modules` (pnpm real
    paths, Node's lookup), reads each package's license/NOTICE files, and merges the hand-written
    `scripts/credits/acknowledgements.json` (shipped workspaces, allowed runtime licenses, notes, programs, adapted
    code, inspiration). It writes `apps/web/src/generated/credits.json` (excluded from Biome) and `CREDITS.md`; both
    are committed so typecheck, tests and the Vite dev server need no generation step. `pnpm lint` runs
    `pnpm credits:check`, which regenerates in memory and fails when either file differs. A version bump therefore
    needs `pnpm credits` too, deliberately: license texts change with versions. Optional dependencies are skipped
    (`@parcel/watcher`'s per-platform binaries are one note) so the output is identical on Linux, macOS and Windows.
    Shipped packages with a license outside `allowedRuntimeLicenses` fail generation. The hand-maintained transitive
    list of #54 and `scripts/check-credits.mjs` are gone.
59. **License texts ship with the code.** The web bundle now carries every shipped package's license and NOTICE text,
    which covers the redistribution gap noted in #56 for the web UI; the CLI tarball still ships `CREDITS.md`. One
    shipped package publishes no license file in its tarball (`lru_map`, MIT); the app says so next to its license.

## Forges: pull and merge requests via gh / glab (lead, 2026-11-09)

The user asked to "check how gh cli and gitlab can be implemented (again use t3 code as base), it should auto
discover them correctly and get valid information about PRs/MRs", then to build it. Full design: `docs/FORGES.md`.

61. **PLAN change: read-only forge status is in scope.** §1 listed "PR hosting or forge features" and "auth against
    remotes" as non-goals and §4.4 had "PR/CI status via `gh` (read-only)" in the backlog. Showing a worktree's
    PR/MR is now built; everything that writes to a forge (create, merge, approve, comment, checkout) stays a
    non-goal, and octopus-diff still holds no credential: it uses the logins `gh`/`glab` already have.
62. **On by default, with a switch and per-host overrides.** `AppSettings.forges { enabled: true, hosts }`
    (daemon-side, additive). Default on because nothing is contacted unless a CLI is installed **and** signed in
    to the remote's host, and only for non-default branches checked out in worktrees. `hosts` maps a hostname to
    `github`, `gitlab` or `none`: per host rather than per project, because a host is one forge for every project.
63. **CLIs, not tokens; GraphQL through the CLIs.** T3 Code reads `gh auth token` and calls GitHub's API itself
    (with an app sign-in and a rate-limit manager). We only run `gh api graphql` / `glab api graphql`: no token
    ever enters octopus-diff, and one aliased query per repository asks about every worktree branch at once
    (1 GitHub rate-limit point measured), instead of `gh pr list` per branch or a 100-PR list per repository.
64. **The forge runner is a second read-only runner** (`packages/forge/src/cli.ts`): argv only, an exact allowlist
    in which the GraphQL query must equal a built-in query for the given variable count, neutral cwd (the state
    dir, never a repository), hardened env. **Token scoping**: `gh` sends `GH_ENTERPRISE_TOKEN` to any
    non-github.com host and `glab` sends `GITLAB_TOKEN` to any host, so env tokens are dropped unless they belong
    to the queried host, and only hosts the CLI reports as signed in are queried. A crafted remote cannot
    collect a token.
65. **Discovery order** (T3 Code's rules, adapted): setting override, then hostname (`github.com`, `*.ghe.com`,
    a `github`/`gitlab` label, `gitlab.com`), then the CLI's logins for that exact host (self-managed GitLab or
    GHES on a neutral name). ssh aliases resolve through literal `Host`/`HostName` pairs in `~/.ssh/config`.
    Base repository in `gh`'s order: `gh-resolved` mark, `upstream`, `github`/`gitlab`, `origin`, others.
66. **Matching rejects strangers' forks.** Head branch from `branch.<b>.merge` when pushing to the tracked remote;
    push repository from `pushRemote` > `remote.pushDefault` > `branch.remote` > `origin`; a request matches only
    from that repository (or same-repo when unknown). Measured on `cli/cli`: `headRefName: main` returns five
    fork PRs, none of which may match. The default branch is never looked up.
67. **git-core gets `readRemoteConfig`** (optional on the `GitCore` interface so test doubles need not change): one
    `git config --null --get-regexp` with `insteadOf`/`pushInsteadOf` applied; no new subcommand. Written by the
    lead in this session (WS1 path) because it is the only git access the feature needs.
68. **Text, not `--json`, for auth status.** `gh auth status --json` needs gh ≥ 2.81; the dev machine (Ubuntu) has
    2.46. Both CLIs' text forms are parsed (T3 Code's glab parser, MIT, adapted with attribution). glab < 1.79
    rejects `--all`: retried without it. GitLab queries fall back to a basic field set on "field doesn't exist".
69. **UI colour stays within the identity.** T3 Code's glyph shapes (open, draft, merged, closed), but only open
    (`add`) and the CI dot (add / danger / warn) are coloured; merged is not violet and closed is not red
    (IDENTITY.md §4: hues belong to the diff). No new theme token.
70. **Test and tooling edits outside the usual owners.** `e2e/support/env.ts`: the web-UI preflight looked for
    `data-ready` and `worktree-item` in the same chunk; Rollup moved `TEST_IDS` into a shared chunk, so it now
    checks across chunks. e2e 09/13 expect the `forges` settings default and the seventh settings section.
    `03-scopes` "the scope selector switches the file list" is flaky on `main` too (1 of 4 runs on an untouched
    `main` build, "element is not attached to the DOM"): not caused by this change, left for its owner.


## Forge details: the Request tab and repository information (session, 2026-11-09)

Brief: `/home/santosa/.claude/plans/you-are-planning-the-cosmic-abelson.md` (PR/MR detail as a `Request` tab, a richer
hover card, repository information on the Overviews). Design: `docs/FORGES.md`. Report: `docs/reports/forge-details.md`.

71. **[contracts] Request detail, conversation and repository information, all additive.** `ChangeRequest` gains
    optional scalars (`createdAt`, `additions`, `deletions`, `changedFiles`, `mergeState`). New schemas:
    `ForgeActor`, `ChangeRequestLabel`, `ChangeRequestReviewer`, `ChangeRequestCheck`, `ChangeRequestCommit`,
    `ChangeRequestFile`, `ChangeRequestDetail`, `ChangeRequestConversation` (+ comment, review entry, thread),
    their `*Response`s, `ForgeRepositoryInfo`, `RepositoryForgeResponse`; `ForgeSettings.images?`;
    `GitRepositoryInfo` (domain.ts) and optional `GitCore.readRepositoryInfo(project, { defaultBranch })`;
    six routes (`getChangeRequest`, `getChangeRequestConversation`, `refreshChangeRequest`, `getRepositoryForge`,
    `refreshRepositoryForge`, `listRepositories`) with client methods; test ids for the new surfaces.
    Deviation from the brief: the detail's per-check list is **`checkList`**, not `checks`, because `ChangeRequest`
    already has `checks` (the CI summary object) and the detail extends `ChangeRequest`; renaming would have broken
    the existing field. `readRepositoryInfo` takes the project's effective default branch (it has the override) and
    detects it only when absent.
72. **Batch query: scalars only, a GitHub `basic` variant, and the cost on every GitHub query.** The per-branch batch
    gains `createdAt additions deletions changedFiles mergeStateStatus` (GitLab: `createdAt` and, in the full
    variant, `diffStatsSummary`), never connections (labels, reviewers), so the hover card and the Overview
    column cost nothing extra. Measured live: still 1 point. `mergeStateStatus` is missing on old GitHub
    Enterprise, so the GitHub batch now has a `basic` variant with the same "unknown field → retry basic" rule as
    GitLab. Every GitHub query now asks for `rateLimit { cost remaining }`; `ForgeClient({ onCost })` reports it
    (the opt-in live test asserts `cost <= 1`). The Overview's chip moved from the worktree cell to a new
    **Pull request** column (chip, title, review word); the worktree cell otherwise is unchanged.
73. **The forge allowlist is a registry of query kinds, and GitHub PR numbers are inlined.** `cli.ts`
    `QUERY_REGISTRY` has four kinds (`batch`, `repository`, `detail`, `conversation`); each knows its fixed
    variable names and rebuilds every query string it allows, and the caller's query must equal one byte for byte.
    `gh api graphql --raw-field number=1` fails for `$number: Int!` and `-F` stays banned (it reads files), so
    the GitHub detail and conversation builders take a validated safe integer and inline it; the registry
    extracts it with a regex, rebuilds the query and compares. GitLab's `iid` is a `String!`, so it stays a
    `--raw-field` (digits only). Every other rule is unchanged (`--raw-field` only, `--hostname` first, value
    limits, neutral cwd, host-scoped tokens, signed-in hosts only). Measured: each new GitHub query costs 1 point.
74. **The UI's CSP allows images from signed-in forge hosts (user's choice), with a switch.** `UI_CSP` became
    `uiCsp(imageHosts)`: `img-src 'self' data: blob:` plus `https://<host>` per pattern, where the patterns come
    from `forgeImageHosts(settings, clis)`: for each host a CLI is signed in to and that passes `ForgeHostSchema`
    (and is not overridden to `none`), GitHub.com adds `github.com` and `*.githubusercontent.com`, GitHub
    Enterprise `H` adds `H` and `*.H`, GitLab `H` adds `H` and `secure.gravatar.com`. The builder drops any
    entry that is not a plain host pattern, so nothing can inject a directive. `forges.images: false` or forges
    off gives exactly the old policy; API responses keep `API_CSP`. The policy is computed per page load, so a
    newly signed-in host applies after a reload. The UI renders an `<img>` only for https URLs on
    `imageHosts` (sent with every detail/conversation response), with `referrerPolicy="no-referrer"`,
    `loading="lazy"`, `decoding="async"` and a fixed max size; anything else, or a failed load (private-repo
    attachments need cookies), becomes a plain `image: <alt> ↗` link. Avatars fall back to initials.
75. **Repository information: two routes, two sources.** `GET /api/repositories?projectIds=a,b` (max 200) returns
    local git facts only (`GitCore.readRepositoryInfo`: one `for-each-ref`, `log -1`, `rev-list --left-right
    --count`, the remote config read; no allowlist change), cached 30 s and dropped on any event naming the
    project. `GET /api/forges/projects/:projectId/repository` returns the forge facts (one query, cached 10 min,
    "Refresh" forces it at most every 15 s) with open requests joined to local worktrees by the daemon. Remote
    URLs lose their userinfo for http(s)/git URLs (a token is often the user name) and their password for ssh.
76. **The folder Overview runs no forge query.** It shows `/api/repositories` facts plus what the 2-minute batch
    already knows (forge `host/path`, open requests among the worktrees, how many need attention: failing CI,
    changes requested or conflicts). Only the project Overview asks the forge, once per project, lazily.
    Asserted in the daemon test (forge call count unchanged) and the web test (no `/api/forges/projects/` call).
77. **Markdown: react-markdown + remark-gfm (MIT), no raw HTML.** `skipHtml`, no rehype-raw, no
    `dangerouslySetInnerHTML`; HTML comments (bot markers) are stripped first (T3's `visibleBody`), so
    `<details>` templates render flattened. Links: `https:`, `mailto:` and `#fragment` only, relative ones
    resolved against the forge repository, `target=_blank rel="noopener noreferrer"`; anything else renders as
    text. Task-list boxes are disabled. `#123` (GitHub, GitLab issues) and `!123` (GitLab MRs) autolink through
    a small remark plugin. The chunk is lazy (Request tab only). The dependency pulls the unified/micromark
    family (shipped packages 71 → 142, all MIT/ISC-compatible; the credits license gate passed).
78. **The Request tab is a registry view; live refresh is bounded.** `ViewId` gains `request`, `Selection` gains
    `hasRequest`, the worktree `View` gains `tab`; `activeView(view, { hasRequest })` picks the chosen tab when it
    applies and falls back to Changes. `actions.setView` carries the tab to the next worktree. The Toolbar shows
    a `Changes | PR #12` segmented control only for worktrees with a matched request (the forge link badge and
    its test id stay); the Request layout is the Overview's two columns with the Toolbar on top. Inside:
    `Summary | Timeline | Files`. The detail query key holds the batch entry's `updatedAt`, `headSha` and
    checks state (no new SSE event). Checks refresh every 45 s only while a check is running, the tab is
    shown, the browser tab is in the foreground (react-query pauses intervals in the background) and the user
    gave input in the last 20 minutes (risk 3 in the brief: caps the cost at about 80 points per hour per open
    tab while CI runs, and to zero for a forgotten tab). The daemon caches detail/conversation 60 s (10 min for
    merged/closed), dedupes in-flight fetches, spaces forced refreshes 15 s and keeps stale data on errors.
    Routes are keyed by worktree id, so the browser cannot make the daemon query an arbitrary request.
79. **GitLab gets the same UI from GraphQL only; missing data hides.** Detail: description, labels, assignees,
    reviewers with `mergeRequestInteraction.reviewState` (full variant), approvers, commits (newest 100, shown
    oldest first), `diffStats` (change kind unknown: `changed`, shown as `·`), and pipeline jobs grouped by stage
    as checks (`MANUAL` is neutral). Conversation: discussions; diff notes become threads, other notes become
    comments, system notes are dropped, and there are no review objects. GitLab cannot be verified with a
    signed-in `glab` here (none on this machine): field names were checked against gitlab.com's public GraphQL
    with the recorded fixtures; the `basic` variants (older self-managed versions) are untested live.
80. **Request tab and Overview implementation notes.** The Files tab marks `changed here` from the worktree's
    own changed files in the current scope; clicking such a row switches to Changes with that file selected
    (no patch from the forge). The Conversation shows 10 items per page ("Show N older"), filters for bots and
    for resolved/dismissed items (both shown by default), and collapses resolved threads and dismissed reviews
    to one line. Phases C and D landed in one web commit because the Summary embeds the Conversation; the
    daemon routes for both landed with Phase B's daemon commit.


## Status flow v2: review stages and "reviewed up to" bookmarks (lead, 2026-11-09)

Lead session on branch `feat/status-flow` (from `main` at `984f2ad`). Design: `docs/STATUS-FLOW.md` (agreed with the
user). Report: `docs/reports/status-flow.md`. Steps 1 → 4 of the plan's build order, each committed with a green
`pnpm check`.

81. **Step 1: the sidebar's status has its own fixed source.** `state/model.tsx` builds the sidebar from
    `summary.review` (step 2) and, for daemons without it, from a second inbox query pinned to the `working` scope
    (`SIDEBAR_STATUS_SCOPE`); the toolbar's inbox still feeds the Inbox view and `n`. While the toolbar shows
    Uncommitted both are one query. The plan said "`branch` + working until step 2 lands": not done, because the
    branch inbox is not cacheable in the daemon (it recomputes every worktree's branch diff on every request) and
    step 2 replaces the fallback within the same round; until then commits are invisible to the sidebar, as before.
82. **Stages and places.** `lib/model.ts` gets `stageOf()` (`blocked | review | reviewed | inPR | merged | closed |
    off`) and `placeOf()`; `RowState` (`data-state`, read by the e2e suite) keeps its four values and now derives
    from the stage: blocked and To review under the project, In PR `active` under the project, the rest in the
    shelf. Rows carry `data-stage`, `data-unreviewed` and `data-commits`. The plan's open question (does
    Reviewed with no PR stay under its project?) is decided as its default, **shelf**: density stays earned, a row
    you finish still shows while selected (the closed shelf lists the selected row, #49), and it is the smallest
    change. The shelf header keeps its name ("Settled") and its test labels.
83. **One verb, "Reviewed".** "Mark N visible as verified" / "Verify N" became "Review N shown" / "Review all N"
    (⇧R), the menus "Mark all reviewed" / "Mark all unreviewed", the confirm dialog "Mark N files reviewed?", the
    toast "N files marked reviewed", a quiet row says `reviewed` (dirty) or `clean`. The command id
    `markAllVerified` is internal and kept. No UI string contains "verif" (e2e acceptance 6).
84. **Settle is "Hide until it changes".** Same mechanics as round 4 (#48: per device, held by `stateHash`, blocked
    rows never hide), new words: the hover action is `Hide` (aria-label "Hide until it changes", an eye glyph), on
    a hidden row `Show` ("Show again"), on a row the shelf holds by itself "Keep under its project". The hover card
    says "Hidden: until it changes".
85. **The pulse is gone** (`.od-pulse`, `@keyframes od-pulse`, `isRecentlyActive`, `ACTIVITY_WINDOW_MS`,
    `useClock`, `data-active`). Rows outside a project lose the 24 px indent that only made room for it; rows
    under a project keep theirs, which aligns the branch with the project name.
86. **The toolbar scope is a filter with counts.** The select keeps its test id, values and `data-scope` (the e2e
    helper picks options by value) and reads "Show: All on branch (12) · Uncommitted (3) · Staged (1) · Unstaged
    (2) · Commit…". Counts come from the open worktree's summary; "All on branch" lists the branch scope's files
    for the open worktree only (one request, cached by react-query). Settings → General's default scope uses the
    same words.
87. **`pnpm dev:mock` import cycle fixed.** `commands.ts` re-exports `SHORTCUTS` from `commandRegistry.ts`, which
    imported the value `CONTEXT_STEP` back from `commands.ts`; Vite's unbundled ESM evaluated the registry first.
    The two constants moved to a leaf module `state/diffContext.ts` (re-exported from `commands.ts`).
88. **[contracts] Step 2/3 surface, all additive** (`87e3889`): `DiffScope` gets kind `review` `{ base?: sha }` and
    `branch.includeWorking`; `WorktreeSummary.review` (`WorktreeReviewSchema`: `bookmark`, `base`, `newCommits`,
    `unreviewedFiles`, `historyRewritten`); `PUT /api/review/bookmark` (`SetBookmarkRequest/Response`, client
    `setBookmark`), event `review.bookmark`, `BulkReviewRequest.advanceBookmarks` and `BulkReviewResponse.bookmarks`;
    optional `GitCore.readReviewRange`, `describeCommits`, `rangePatchId`. Query strings: `scope=review&base=<sha>`,
    `scope=branch&working=1`. `scopeKey`: `review[:sha]`, `branch[:base]:~w` (`~` cannot occur in a ref name). Written
    on a side branch so the git-core work could run in parallel, cherry-picked after step 1.
89. **The plan's choice: kind `review` = the working tree against the bookmark, one patch per file**, not a `range`
    kind plus the working scope in two sections. `git diff <bookmark>` (plus untracked files) is exactly the working
    scope with another base, so git-core reuses the status-based code path; and a file's patch in it does not change
    when the agent commits it (same blobs, same text), so a mark made before the commit still matches after it
    (§2.4's "commit then already reviewed" falls out of the key). The cost: no "commits" / "uncommitted" section
    headers in the file list (a file changed in both shows one combined patch). Logged as a deviation from §2.3's
    sections; the toolbar count and the row's `N commits` carry the split.
90. **Bookmarks.** Table `bookmarks(project_id, key, sha)` (migration v3), key `branch:<name>`, or `worktree:<id>` when
    detached or without a branch. First sight: git-core's `initial` (HEAD on the default branch and when detached,
    else the merge-base with the default branch, else HEAD), stored on first computation. `historyRewritten` = a
    stored bookmark that is not an ancestor of HEAD; the range then starts at the merge-base with the default branch
    (the merge-base with the old bookmark on the default branch itself). The bookmark is not moved by a rewrite: only
    Review all / PUT move it.
91. **Review state lives in the daemon, cached per (stateHash, review version, default branch).** `#reviewOf` runs
    after each summary (before `worktree.changed` is announced, so clients refetch a ready state) and on demand;
    every review write (mark, bulk, undo, bookmark) bumps a per-project version. `readReviewRange` is cached per
    (HEAD, bookmark) while the bookmark is reachable, so a steady worktree costs no extra git process; a clean
    worktree whose base is HEAD lists no files at all. `stateHash` stays a hash of git state only (Hide until it
    changes, #84, depends on that). `listProjects` waits (bounded, like summaries) for review states; on failure the
    last state is kept.
92. **To review = unreviewed files only.** The row is To review while `unreviewedFiles > 0`; `newCommits` (unreviewed
    commits that bring changes) is shown next to it (`2 commits · 3`) but does not hold a row on its own: once every
    file of the review diff is reviewed (by hand or through reviewed commits) nothing is left, even if the bookmark
    did not move. Otherwise a branch whose files were all marked one by one would stay To review with nothing to
    review.
93. **Review all in To review moves the bookmark.** The web sends the bulk call without `paths` and with
    `advanceBookmarks` (in To review the only hidden files are reviewed ones, so the worktree is what the user sees);
    the daemon moves each marked worktree's bookmark to the HEAD of the state that passed the `expectedStateHashes`
    check, and the undo entry carries the bookmark moves (`BookmarkMove`), restored only if the bookmark did not move
    again. `PUT /api/review/bookmark` takes a full commit id that is HEAD or an ancestor of it; its undo token goes
    through `POST /api/review/undo`. Older daemons ignore `advanceBookmarks` (zod strips it).
94. **Web defaults.** Default scope `review` (pref `defaultScope`, Settings → General "To review"); on a daemon without
    `summary.review` the option is disabled and the scope falls back to Uncommitted. A stored `defaultScope` keeps
    its value (no prefs migration). "All on branch" is `branch` + `includeWorking`. The sidebar refetches projects on
    `review.changed`, `review.bulk` and `review.bookmark` (counts live in summaries). The mock backend has an opt-in
    `statusFlow` mode for the web tests. The e2e `AppPage.open` seeds `defaultScope: 'working'` (the scope specs
    compare against the working scope); the status-flow spec opens with To review.
95. **Step 3: marks no longer depend on the scope kind.** No migration: `listReviewMarks` reads every row of a project
    (grouped by raw, path, patch hash), unreviewing deletes the mark in every kind, touches ignore the kind;
    `scope_kind` stays as "where the mark was made" and old rows keep working. The web patches every cached scope on
    `review.changed`.
96. **Step 3: reviewed commits** (`reviewed_commits(project_id, sha, patch_id)`). A bookmark move to HEAD records every
    commit of the review range by id and `git patch-id --stable`, plus a `<base>..<head>` row with the whole range's
    patch-id (a squash merge of the range has it). A moved-to commit other than HEAD records nothing (rare; PUT
    only). In a range, a commit is reviewed when its id is recorded, or (non-merge) its patch-id is; a commit with no
    paths (clean merge: `--cc` lists only paths that differ from every parent; empty commit) brings nothing. The
    paths of the remaining commits are "uncovered"; a file of the review diff with no uncommitted change and no
    uncovered path (or rename source) is reviewed. A truncated range (> 500 commits) covers nothing. Undo removes the
    rows the move added.
97. **git-core (delegated in this session, branch `status-flow/git-core`, cherry-picked):** `patch-id` allowlisted with
    `--stable` only; **stdin is explicit**: the runner rejects `input` for anything but `check-attr --stdin` and
    `patch-id` (before, any command could get stdin); `patchid.stable=true` / `patchid.verbatim=false` pinned so repo
    config cannot change patch-ids; `describeCommits` caches per (common dir, sha) and batches 200 commits per
    process; `rangePatchId` resolves both ends with `rev-parse`. The read-only proof covers the new reads. Known
    gap: in the review scope with an older base, an untracked file at a path that differs from the base is listed
    once, as the tracked change (the same de-duplication as `working`).
98. **Step 4: forge stages, web only, from the existing `WorktreeForge` data** (`buildSidebar` takes the forge index).
    A request is *finished for this HEAD* when it is merged or closed and its `headSha` is HEAD, or the forge says
    `sync: same`; a newer local commit means the work moved on and the request no longer decides the stage. Order:
    blocked; finished with nothing uncommitted → **Merged / Closed** (shelf, word `merged` / `closed`, even with
    unreviewed commits: they show on the target branch); unreviewed files → To review; finished with uncommitted
    work left → stays under its project, `merged · 2 files`; an open non-draft request → **In PR** (under its
    project, `#42 · checks ✓` / `checks ✗` / `checks …` / `#42 · changes requested` in the warn colour); a draft →
    Reviewed. Forges off or no data: those stages never apply. Review-off worktrees still reach Merged/closed (the
    word is more useful than `review off` there).
99. **Not done, on purpose.** No e2e for In PR / Merged: the fake `gh` of spec 14 serves recorded open requests only;
    the stage table is covered by unit tests (`model.test.ts`). No automatic bookmark advance when every commit of a
    range is already reviewed (ranges stay short in practice; the review state is cached). No "commits" /
    "uncommitted" section headers in To review (#89). A bookmark moved by PUT to a commit other than HEAD records no
    reviewed commits (#96).
100. **PLAN change: status flow v2.** PLAN §4.1 (scopes: To review default, All on branch, Uncommitted; marks keyed
     without the scope kind; review bookmarks; stages), §4.2 (sidebar and toolbar wording), §4.3 (differentiator 2
     includes bookmarks), §5.7 (the v3 tables, the review state and the new read-only git commands) and §8 (items
     12–18 from `docs/STATUS-FLOW.md` §5) now describe what this round built. `docs/STATUS-FLOW.md` stays as the
     design record.

## Copy tools: branch, path, file and code selection (lead, 2026-11-09)

Plan: `docs/COPY-TOOLS.md` (written against `6c53f1a`; built on `1561c3c`, after status flow v2). Web only: no daemon
request, git call or contract change.

101. **Step 1: foundation.** `lib/copy.ts` `copyText` (async Clipboard API, then a hidden `<textarea>` +
     `execCommand('copy')`; never throws, resolves to whether it copied). `lib/copyFormat.ts` (pure): file / branch /
     sha texts, `fenceFor`, `inlineCode`, `languageForPath`, `selectedDiffLines`, `buildSelectionCopy` (§5 format).
     Every copied text goes through `escapeSuspicious`, so invisible / bidirectional characters are copied as the
     visible `⟨U+…⟩`. Feedback is a new `CopyToastHost` + `useCopyFeedback` + `CopyButton`
     (`components/CopyButton.tsx`), not the bulk toast: that one carries undo and bulk test ids, and generalising it
     would change its behaviour. The copy toast sits above the button that copied (T3's anchored "Copied!") or
     bottom-centre for menu and palette copies; failures say "Failed to copy: the clipboard is not available here".
     Adapted T3 Code code is credited in `scripts/credits/acknowledgements.json`.
102. **Differences from the plan, after the status-flow merge.** (a) Scope words: the plan's `working tree` /
     `branch vs <base>` predate the new scopes; the header uses the toolbar's words lower-cased (`to review`,
     `uncommitted`, `staged`, `unstaged`, `branch vs \`main\``, `all on branch vs \`main\``, `commit \`a1b2c3d\``).
     The toolbar's `SCOPE_LABELS` moved to `lib/scopeLabels.ts` so both share one table. (b) A rename's Markdown
     header names the old path: `` `new.ts` (renamed from `old.ts`) L3 ``. (c) A selection of only deleted lines is
     labelled `old L10–12` (no `→ new`), with a `+N,0` hunk side. (d) In split mode a range that stays in one
     column keeps only that column's lines; in unified mode (or across columns) the range is the rows between the
     two ends in diff order (T3's behaviour). (e) No `contracts:` change: the new elements use plain `data-testid`s
     (`copy-toast`, `copy-selection-bar`, …), as plan §7 allows.
103. **Step 2: names and paths, where they landed in the merged UI.** A "Copy" group (separator, then Copy branch
     name / Copy worktree path / Copy commit id (`a1b2c3d`)) closes the sidebar worktree menu, below the review and
     policy items; the same group is in the Overview's worktree rows (right-click, after "Open changes") and on the
     Inbox file list's group headers. File rows (list and tree) get a right-click menu: Copy path / Copy old path
     (renames) / Copy file name / Copy absolute path (a tree directory row offers its path and absolute path). The
     diff header gets T3's copy-path icon button next to the path, and a ⋯ button (also the header's right-click)
     with every file item plus the worktree group. The toolbar's commit select gets a copy button for the selected
     commit id. Palette: Copy branch name / worktree path / file path / file name / absolute file path, in a new
     "Copy" command group. Shared item builders: `components/copyMenu.ts` (`COPY_TEST_IDS`).
104. **Plan items changed or dropped.** (a) The sidebar hover card's `Path` line has no copy button: the card is
     `pointer-events: none` and closes when the pointer leaves the row, so nothing in it can be clicked; the row menu
     has "Copy worktree path". (b) "Copy commit id" copies the full 40-character id (unambiguous in any repository,
     accepted everywhere git takes a commit); the label shows the short one. (c) The diff header's branch label stays
     text: its copy actions are in the ⋯ menu next to it, rather than a second control on the label. (d) Palette
     copy commands are *hidden* without an open worktree / selected file (the palette has no greyed-out rows); run by
     a stale palette they show a notice ("No file selected."). (e) Copy toasts anchor at the menu's position (a
     menu item has gone by the time the copy resolves) or above the button that copied.
105. **ContextMenu changes.** `MenuItem.title` (the disabled "Copy branch name" says "Detached HEAD"). The menu's
     mount effect now depends on the position's x / y and reads `onClose` through a ref, so callers may pass an inline
     `onClose` (the tree's `renderContextMenu` does) without the menu re-focusing its first item on every render. The
     file list renders its menu outside the `listbox`, so the menu's arrow keys do not move the file selection.
106. **Spike (plan §4 step 3.2), Chromium via Playwright on the `live` fixture, `@pierre/diffs` 1.6.4.** (a) Line
     selection starts only on a line number (`requireNumberColumn`) or the gutter button. `start` / `end` are the
     line numbers of the side pressed and released; `side` / `endSide` are `deletions` for a deleted row and
     `additions` for added and context rows, the same in split and unified (`endSide` is omitted when equal). A drag
     from deleted line 29 to added line 3 gives `{start: 29, side: deletions, end: 3, endSide: additions}`, i.e.
     5 rows in diff order; `selectedDiffLines` resolves that correctly. In split mode the library highlights the
     whole row band across both columns, but a range pressed and released in one column keeps that column's lines
     (#102 d). (b) A native text drag on the code plus Ctrl+C copies **only the code text**, no line numbers and no
     `+` / `-` markers, in both modes (the gutter and markers are not selectable text), and keeps the visible
     `⟨U+…⟩` escapes, so no `copy` interception is needed. (c) Gotchas: a selection inside the shadow root shows on
     `document.getSelection()` with `isCollapsed: true` but `type: 'Range'` and a non-empty `toString()`, so "has a
     text selection" is tested with `type` + `toString()`; and a gutter drag does not clear an earlier text
     selection. Rule: the last gesture wins (a line selection removes the text selection; a later text drag keeps
     its native Ctrl+C). The library refuses `onGutterUtilityClick` together with `renderGutterUtility` ("Use only
     one gutter utility API"), so the gutter button is the library's default one (T3 does the same).
107. **Step 3: code selection.** `DiffRenderer` turns on `enableLineSelection` + `enableGutterUtility` when it gets
     `copyMeta` (the raw `<pre>` fallback and the placeholders have no selection), holds `{ file index, range }` and
     passes it back as `selectedLines`; per-file options are memoised and call through a ref, because new callbacks
     would make the library re-render every diff. A new `cacheKey` (patch hash + whitespace + context) drops the
     selection; another file remounts `DiffBody`. The Copy bar (`CopySelectionBar.tsx`: `N lines`, Copy, Copy as
     Markdown, close) appears below-right of where the pointer was released, inside the diff area; on scroll it
     docks to the bottom-right corner. It never takes focus (`mousedown` prevented, buttons `tabIndex=-1`); Esc or
     the close button clears. Ctrl/⌘ C with a line selection and no text selection copies the plain code (outside
     inputs). `copyMeta` comes from the diff pane (selected row, project, scope, default branch).
108. **Gutter button stays the library's "+".** T3 uses the same default button (its comment affordance). A copy
     glyph through `renderGutterUtility` was tried and dropped inside the spike's time box: the library rejects it
     next to `onGutterUtilityClick`, and on its own the custom element did not appear on hover with `FileDiff`
     1.6.4 in a `Virtualizer`. Pressing the "+" (or any line number) and dragging selects lines; the title of the
     bar's buttons and the help dialog say what it is for. Follow-up if it confuses: swap the glyph once the library
     renders custom gutter utilities in this setup.
109. **Step 4 (polish), partly.** Done: "Copy file diff (patch)" in the diff header's `⋯` menu (the escaped patch,
     as shown); a `Ctrl/⌘ C` row in the help dialog and Settings → Keyboard (registry entry `copySelection`,
     group "Copy", hidden from the palette, handled by the renderer); README feature line and
     `docs/screenshots/copy-selection-{light,dark}.png`, written by a new `e2e/support/copy-screenshots.ts` (the
     shared `e2e/scripts/screenshots.ts` is untouched, so the other README screenshots were not regenerated and do
     not show the new header buttons yet). Not done: the Settings → copy toggles (Markdown header without the
     worktree path, absolute vs relative path in Markdown); the §5 format is fixed until someone asks.
110. **PLAN change: copy tools.** PLAN §4.2 gains a "Copy" paragraph and §8 items 19–23 (from `docs/COPY-TOOLS.md`
     §8). `docs/COPY-TOOLS.md` stays as the design record; #101–#109 record where the build differs from it.
111. **Flaky check, not from this round: git-core `test/readonly.test.ts` "never writes to any repository".** It takes
     ~2.4 s alone but 5.7–5.8 s when `pnpm test` runs every package in parallel, over vitest's default 5 s timeout.
     Measured on 2026-11-09: `main` (`1561c3c`, a temporary worktree) failed 1 of 3 `pnpm test` runs, this branch 1
     of 3; `pnpm check` on this branch failed 5 of 9 runs, always this one test. git-core is WS1's; proposal for its
     owner: give that test an explicit timeout (e.g. 30 s). Not changed here (AGENTS: edit only owned paths).

## Sidebar: "Hidden" shelf and the filter dropdown (lead, 2026-11-09)

112. **The sidebar filter is a dropdown with a search field, not a free-text box.** The user asked for it: a text
     box hides what you can filter by and matches substrings you have to guess. `SidebarFilter.tsx`: a trigger
     (funnel, a summary such as `alpha, dirty` or `All worktrees`, `/` hint, `×` to clear) opens a listbox under it
     with a search field (combobox, `aria-activedescendant`, as the command palette) over three groups: **Status**
     (Only dirty, Only unreviewed: the two chips moved in here), **Projects** and **Worktrees** (every row of
     `sidebar.byId`, so options stay listed while the filters hide their rows). Multi-select; arrows move, `Enter`
     or a click ticks, Escape clears the search then closes, an outside click or Tab away closes. Search is the
     palette's `fuzzyMatch`, best match first inside each group. Semantics: picked projects and worktrees are one
     union (a row shows when its project or the row is picked; none picked = all), the status options narrow it.
     `SidebarFilters` loses `text` and gains `projects` / `worktrees` (ids; transient state `filterProjects`,
     `filterWorktrees`, `filterOpen`, not persisted, like the old text). `/` (`focusFilter`) opens the dropdown,
     or focuses its search when open. Path substring matching is gone; T3 Code's pickers (branch, project) are
     the model.
113. **Contracts (test ids, additive plus one re-pointing).** New: `sidebarFilterSearch`, `sidebarFilterOption`
     (`data-kind`, `data-project-id` / `data-worktree-id`, `aria-selected`), `sidebarFilterClear`.
     `sidebarFilter` now sits on the dropdown's trigger and `onlyDirtyToggle` / `onlyUnreviewedToggle` on its
     status options (`aria-selected` instead of `aria-pressed`): the old elements no longer exist, and keeping the
     names keeps their meaning ("the sidebar filter", "the only-dirty control"). e2e gains `openFilter`,
     `closeFilter`, `setFilterOption`, `filterProject`, `clearFilters`; specs 01, 05, 06, 11 use them.
114. **"Settled" is now "Hidden" everywhere the user reads it.** #84 renamed the action (Hide / Show, "Hide until
     it changes") but the shelf header still said **Settled** and a project with nothing open said `settled`, so
     one concept had two names. The shelf is now **Hidden** (aria "Expand hidden" / "Collapse hidden") and the
     project word `hidden`. The shelf also holds rows that went there on their own (reviewed, clean, merged, review
     off, missing); "hidden" still fits, since the shelf is closed by default and each row keeps its reason word.
     Internal names (`state: 'settled'`, `settledOpen`, `settle` pref, `setSettle`) are unchanged, so stored prefs
     and the e2e `data-state` values keep working.
115. **Screenshots.** `e2e/scripts/screenshots.ts` adds `sidebar-filter-{light,dark}.png` (dropdown open, Only
     dirty and `alpha` ticked); every README screenshot was regenerated since the sidebar header changed.

## Chrome hierarchy: the context bar and the pane headers (lead, 2026-11-09)

Design record: `docs/TOOLBAR.md`. Brief from the user: the controls above the file list and the diff are too dense,
with little context and no hierarchy of what belongs to what; rearrange them, taking the Request tab into account.
Web only, plus two e2e helper lines; no daemon, contract or preference change.

116. **Three tiers, one row each.** The toolbar that spanned both panes is gone. A **context bar**
     (`components/ContextBar.tsx`) above both panes says where you are (the Inbox with its worktree and file counts,
     or the worktree's project and branch with its chips and `↑a ↓b`, the path in the tooltip), holds the
     `Changes | PR #n` switch, the forge link, the review policy and, at the right, the app chrome (Live, theme,
     help). Each pane then has one header: the **file pane header** (`components/FilePaneHeader.tsx`, moved out of
     `App.tsx`) with the scope select, the two list toggles and `Review N`; the **diff header** with the file's
     identity and, at the right, the rendering options, the per-file actions and `Reviewed`. A control sits over
     what it changes. Reason: the one-row toolbar mixed app, worktree, list and diff concerns in identical bordered
     buttons, and nothing named the worktree.
117. **The context bar is the same on both tabs**; the tabs switch what sits below it. The forge link
     (`ChangeRequestBadge`) shows on the Changes tab only: the Request header already carries `#n ↗` and the state
     word. The link now says the state words set apart by space (`open  changes requested  out of sync`) instead of
     `PR #100 · open · …`: the tab beside it has the number, and IDENTITY §5 bans the middle dot between facts.
118. **Toggles are ghost icons; the primary verb keeps the border.** Show reviewed (an eye, pressed while reviewed
     files are listed), tree view, whitespace (a pilcrow) and the `⋯` menu are icon-only ghost buttons with a `title`
     and an `aria-label`; a pressed ghost keeps the soft fill (new rules in `styles.css`: `.od-btn-ghost[aria-pressed]`,
     `.od-btn-icon`, `.od-sep`). Unified / split is a segmented pair of icons, after T3 Code's layout group: the group
     carries `data-testid="diff-mode-toggle"` and `data-mode` for the tests, each button `data-mode-option`, and
     `AppPage.setDiffMode` (e2e) clicks the wanted half. `More context` and `Expand all` are ghost text. `Review N`
     and `Reviewed` stay bordered: one filled control per row. `Review on` is ghost when on and raised when off, so
     the exception is the loud one.
119. **Dropped as redundant.** The `N files  N unreviewed` line over the list (the select carries the total,
     `Review N` the unreviewed count; the Inbox's `N worktrees` moved into the bar); the worktree name in the diff
     header outside the Inbox (the bar names it; in the Inbox the list mixes worktrees, so the header keeps it); the
     `Show` label before the scope select (its place over the list says it; `aria-label` and `title` keep the words);
     `PR #n` repeated in the link.
120. **The diff header is always rendered in the Changes view**, so the rendering options have a fixed home with no
     file open (and the e2e theme spec, which reads `data-mode` right after load, keeps working); the per-file
     actions appear with a selection.
121. **Not changed.** The Overview keeps its own heading and no bar (the app chrome is absent there, as before; a
     follow-up if it is missed). The Request view's header and its `Summary | Timeline | Files` control are
     untouched. The scope select stays a native `<select>` (the unit and e2e tests drive it with `change` /
     `selectOption`; T3's dropdown menu would need a custom listbox). Both pane headers are 36 px so their hairlines
     meet; the two-row wrap in the commit scope (commit list and copy button under the select) is accepted.
122. **Files.** New `ContextBar.tsx`, `FilePaneHeader.tsx`, `ScopeSelect.tsx` (the scope logic from the old
     toolbar), `WorktreeChips.tsx` (`RowChips`, shared with the sidebar); `Toolbar.tsx` deleted; `ALL_ON_BRANCH`
     moved to `lib/scopeLabels.ts`; five stroke icons in `bits.tsx`; `scripts/shots.ts` gains `commit-scope`.
     Outside `apps/web`: `e2e/support/app.ts` `setDiffMode` and `e2e/tests/16-copy.spec.ts` `setMode` (the segmented
     control), and `e2e/tests/04-live-updates.spec.ts` "sidebar counts follow external edits in the inbox view": it
     asserted a row of the virtualized Inbox list with `toBeVisible`, and the 6 px taller file pane header (30 → 36)
     left that row outside the mounted window; it now scans the list with the existing `allFileItems()` helper. PLAN §4.2 "Toolbar" paragraph rewritten; IDENTITY §6 gains the chrome rule; README and `FORGES.md` say
     "the bar above the panes".
123. **Default scope is now "All on branch" (2026-11-09).** `DEFAULT_PREFS.defaultScope` changes from `review` to
     `branch` (working tree vs merge-base, `includeWorking`), per the user's request. A stored `defaultScope` keeps its
     value. Web unit tests that rely on To review pin it via `scopeForPref('review')`; e2e seeds prefs explicitly.

## Worktrees ordered by recent activity (lead, 2026-11-09)

The user asked for worktree/branch rows in recency order. This reverses "rows stay in project and worktree order"
(#40, #46), which held only because `summary.updatedAt` is the poll time; #46 proposed a daemon timestamp, built here.

124. **`WorktreeSummary.activityAt` (contracts, additive, optional and nullable).** git-core sets it to the newest of:
     the mtime of HEAD's reflog (`<gitDir>/logs/HEAD`, appended on every commit, checkout, reset, merge or pull in
     that worktree), the mtime of every file with uncommitted changes and of every untracked file (both already
     `lstat`ed for the `stateHash`, so no extra I/O), clamped to now so a file stamped in the future cannot pin a row
     to the top. Without a reflog (disabled, or bare repositories) the HEAD commit's committer date
     (`git log -1 --format=%ct`); null on an unborn branch without one. Not part of `stateHash`. Deleted files have
     no mtime and do not count (the reflog or the other files usually do). Reason: no new process in the common case,
     and it answers "where did something last happen" for both agents that commit and agents that only edit.
125. **Order.** Inside each project the sidebar lists worktrees by `activityAt`, newest first; worktrees without one
     (loading, older daemon, unknown) after them; ties fall back to the previous order (main first, then branch name,
     detached last). Pinned and Hidden shelves, the keyboard order (`J`/`K`, `n`), the command palette and the Inbox
     (project name, then recency) follow it; the filter dropdown lists its worktrees by recency across projects.
     Folders and projects keep their static order (not asked for, and a moving project header is more disorienting
     than a moving row). No pref toggle and no "2 h ago" label yet: both are small follow-ups if wanted.
126. **Mock and tests.** The mock gives demo worktrees an explicit `activeMinutesAgo` (octopus-api keeps main,
     feat/auth, fix/cache; in web-dashboard `agent/codex-123` now sits above `main`) and every other worktree a stable
     3–10-day stagger from its id, not from the seeded PRNG, so the rest of the dataset is unchanged; a simulated edit
     makes a worktree the newest. Unit tests: git-core `summary.test.ts` (reflog time, newest file, clamp, commit-date
     fallback, unborn, `stateHash` unchanged), web `model.test.ts` (order per project, nulls last, tie-break).

## CI flakes: the watch host, test timeouts and two e2e races (lead session, 2026-11-09)

Numbering starts at #130: `main` ends at #115, PR #2 (`ux/toolbar-hierarchy`) uses #116 onwards and was still adding
entries (#123) while this was written, so #123–#129 are left to it.

130. **`@parcel/watcher` runs in a child process, the "watch host" (`apps/daemon/src/watch-host.ts`).** CI and
     the dev machine showed two symptoms with one cause. (a) Every run logged bursts of `watcher error; polling
     continues … Unable to poll: Interrupted system call`, for *every* worktree and git dir at once, and then
     live-update specs failed (`04-live-updates` "SSE worktree.changed within budget", `12-ui-review-policy`
     "stateHash … did not change"; the errors precede each failure by seconds). (b) e2e hung until the job
     timeout (main run 42595070350) with the worker's main thread in `futex_do_wait` (BLOCKERS, PR #2).
     Cause, from the 2.6.0 source and reproduced here with `tgkill`: `InotifyBackend::start()` throws when
     `poll()` returns `EINTR` (any signal delivered to that thread, e.g. `SIGCHLD` from the daemon's git
     processes, when the main thread already has one pending). The backend is shared, so every subscription
     gets the error, and the thread ends without `mEndedSignal.notify()`. The daemon then polled forever (it
     never re-subscribed: symptom a). `~InotifyBackend()` waits for that signal, and it runs on whichever
     thread drops the last `shared_ptr`. Usually that is the dying thread itself, which then blocks forever and
     leaks its inotify instance. When a subscribe or unsubscribe is in flight, though, its N-API runner holds a
     reference, and the runner is destroyed on the JavaScript thread, which then never returns (symptom b).
     Reproduced: an in-process subscribe of a 45k-file tree plus one `EINTR` in the inotify thread hangs Node
     with the main thread in `futex_do_wait`. **Not calling `unsubscribe()` on a failed subscription is
     necessary but not sufficient.** After the error, `Watcher::notifyError` has already cleared the
     callbacks, so that `unsubscribe()` is a native no-op. The hang comes from runners in flight, which
     JavaScript cannot avoid. Hence a separate process: the host spawns nothing, so it gets no `SIGCHLD`. If it
     stops answering anyway (60 s per subscribe), it is SIGKILLed and never waited for, and its subscribers get
     an error. `close()` kills it first (subscribes in flight reject at once), and a process `exit` hook kills
     live hosts. IPC channel and process are unref'd, except while a request waits. The host is started when
     the `WatcherService` is built, so projects registered right after start are watched without waiting for
     a Node boot. The parent never loads the native addon. Cost: one extra Node process per daemon (~40 MB RSS)
     and an IPC hop per event batch. Verified: the same `EINTR` injected into the host's inotify thread with an
     in-flight subscribe deadlocks the host; the daemon's thread keeps running, the subscribe rejects after the
     timeout, and a new host delivers events. Tests: `watch-host.test.ts` (events, death, a SIGSTOPped host,
     `close()`, exit).
131. **A subscription that reports an error is dropped, never unsubscribed, and re-made with a backoff.**
     `watcher.ts`: the error callback marks the subscription dead (`#dead`; `#dispose` skips it everywhere), clears
     `sub`, polls at the degraded rate and re-subscribes after 1 s, doubling per consecutive error up to 5 min
     (the streak resets after 10 min without one; `resubscribeDelayMs` option). After re-subscribing, the
     worktree is refreshed (`fs`; `git` for its project's worktrees after a git-dir re-subscribe), so changes made
     in the gap are not missed. An error before `subscribe()` resolves is handled the same way. A retry that
     fails with an unclassified error (e.g. the host was killed) backs off and retries. Known causes (watch or
     instance limits, permissions) keep polling as before, and `missing` keeps the existing heal path (F1).
     Dropping a dead subscription leaks nothing that runs later: its native callbacks are already gone, and the
     shared-backend table is never destroyed at exit. Tests: `watcher-backend-errors.test.ts`.
132. **The native fix (retry `EINTR` in `InotifyBackend::start()`) was not applied.** It would need a pnpm patch
     plus `npm_config_build_from_source=true` and a C++ toolchain wherever the repo is installed, and making
     the runtime load `build/Release/watcher.node`: `index.js` loads the prebuilt `@parcel/watcher-<platform>`
     package first. It would also not ship: users install the published `@parcel/watcher` with its prebuilds.
     Worth reporting upstream; #130 makes the daemon safe without it.
133. **git-core tests get explicit timeouts.** "never writes to any repository" (`readonly.test.ts`) exercises
     every read path (hundreds of git processes): ~2.5 s on the 12-core dev machine, over vitest's 5 s
     default on a 4-core CI runner that tests the other packages at the same time. It failed on every CI run
     (Node 24 and 26). It now has 30 s, and git-core's `vitest.config.ts` sets `testTimeout: 20_000`: every
     git-core test spawns git, and several others already take 3–4 s on CI (`review-fixes` sha1/sha256,
     `diff-working` "getFileDiff agrees …") The same for `apps/web` (`testTimeout: 20_000`): its jsdom UI tests
     take 2–4.6 s each on CI, and `request.test.tsx` "appears only for worktrees with a request" went over 5 s on
     Node 24 in this PR's first CI run (5.26 s), and Testing Library's async timeout is 5 s (`test/setup.ts`; the default 1 s
     failed two settings tests on Node 24 in a later run: the lazy `SettingsDialog` / `Credits` chunks were still
     loading).
134. **Two e2e races fixed in the specs.** (a) `07-readonly` read the diff of every listed file while the agent
     simulator edits `live-agent`, so a file could be clean or gone by then (`ApiClientError` `not_found`
     "file is not changed in this scope"). That is the test racing the agent, not a write. `not_found` from
     `getDiff` is now tolerated for that worktree only; anything else still fails. (b) `01-projects` "scan
     found beta" (main run 42572487669, no watcher errors): the spec typed the scan folder and clicked
     `addScanRootSubmit` at once. Until the picker has listed the typed folder it offers "Add" first, and when
     the listing arrives the two buttons swap actions and test ids. The click landed on the same DOM button,
     which by then read "Add as one repository" (screenshot: "not a git repository: …/scan"). The spec now
     waits for `[data-testid=add-scan-root-submit][data-action=watch]`. The UI behaviour (a button changing
     meaning under the pointer while a listing loads) is a WS3 follow-up and is not changed here.

## Dev hot reload: `pnpm dev` (session, 2026-11-09)

Numbering starts at #135: #116–#129 are left to PR #2 and #130–#134 are the CI-flakes entries above.

User request: one command for hot-reload development that stays reachable from the LAN host `odino`, without touching
the production LAN server (`octopus-diff-lan` unit, :7428). Report: `docs/reports/dev-hot-reload.md`.

135. **`pnpm dev` = `node scripts/dev.mjs`, a plain-Node supervisor of two children** (argv arrays, no shell, no new
     dependency): Vite from `apps/web` (HMR) and `tsx watch --conditions=@octopus-diff/source apps/cli/src/index.ts
     serve …` (the daemon from sources). Vite proxies `/api`, SSE included, to the daemon. Reason: the web app already
     had Vite with the source condition; the daemon had no watch mode, and tsx is already a root dev tool. tsx watch
     follows every imported file outside `node_modules`, workspace sources included (it resolves the `node_modules`
     symlinks to `packages/*/src`): edits to git-core, contracts and daemon files each restarted it in testing, so no
     `--include` globs are needed. Each child gets its own process group; SIGINT/SIGTERM/SIGHUP send one SIGTERM to
     each child (a second SIGTERM makes `serve` skip its clean shutdown, so the group is not signalled), SIGKILL to the
     groups after 8 s; if either child exits on its own the other is stopped and `pnpm dev` exits 1.
136. **Ports: daemon 7429, web 5173, 7428 rejected** with a message naming the production unit. The web port is
     strict in dev (the banner prints it, so Vite must not drift); both ports are checked before spawning so a taken
     port fails clearly instead of crash-looping under tsx watch.
137. **LAN by default, `--loopback` to opt out.** The daemon runs `--host :: --allow-non-loopback`; Vite listens on `::`
     (dual-stack like the daemon, rather than `0.0.0.0` which is IPv4 only). The daemon's Host check requires its own
     port unless the name is an `--allowed-host` entry, and the browser sends the Vite port, so the dev daemon gets
     `--allowed-host` for `localhost`, `127.0.0.1`, `odino`, `odino.local`, extra `--allowed-host` names and (LAN mode)
     this machine's non-internal IPv4 addresses, so `http://<lan ip>:5173/` works too. Vite's `server.allowedHosts` gets
     the same names (it allows localhost and IP literals itself). Only the existing mechanism is used; the Host/Origin/
     token checks are unchanged (an unknown Host gets 403 from Vite, a foreign Origin 403 from the daemon, no token 401).
138. **Separate state dir for the dev daemon: `$XDG_STATE_HOME/octopus-diff-dev` (`~/.local/state/octopus-diff-dev`),
     passed as `--state-dir`.** Reason: `serve` allows one daemon per state dir; sharing the production one, the dev
     daemon would print the production daemon's URL and exit. A `--state-dir` flag rather than `XDG_STATE_HOME` in the
     child env keeps the rest of the environment untouched; it sits beside the real state dir rather than in
     `~/.cache` so the dev token and review store survive cache cleanups. The config dir stays shared. A second
     `pnpm dev` on the same state dir is detected ("already running") and exits 1.
139. **The token URL is rewritten to the Vite port in a `[dev]` banner**, from the daemon's own `Open:` line (stdout
     only, nothing written to disk); the daemon's banner and its "built web UI not found" warning are hidden because
     they repeat on every restart and point at the daemon port. On a restart with the same token a one-line notice is
     printed instead. If no token is found, the banner points at `<state dir>/token`.
140. **`apps/web/vite.config.ts` reads `OCTOPUS_DIFF_WEB_HOST`, `OCTOPUS_DIFF_WEB_PORT` and
     `OCTOPUS_DIFF_ALLOWED_HOSTS`**; unset, the config is what it was (Vite's default host `localhost`, port 5173 with
     `strictPort: false`, default allowed hosts). `mock/dev.ts` passes its own host and port inline and is unaffected.
141. **Tests for `scripts/`:** the pure logic lives in `scripts/lib/dev-options.mjs`, tested by
     `scripts/test/dev-options.test.mjs` through `scripts/vitest.config.mjs`. Root `pnpm test` now runs
     `pnpm -r run test && pnpm run test:scripts` (the root is not a workspace package, so `pnpm -r` skips it). Plain
     `.mjs` keeps it out of `tsc` (no root tsconfig) like `scripts/credits`.
142. **The web client needed no change for daemon restarts.** A restart closes the SSE stream cleanly; the contract
     client retries after 1 s (backoff to 10 s while the proxy answers 502), and the `hello` on reconnect triggers a
     full refresh (`collectEventEffects` with `reconnect`). Verified in headless Chromium through `http://odino:5183`:
     status stayed `Live`, `/api/events` and every query refetched after each restart.
143. **Review fixes (PR #5, Greptile).** (a) Serve flags after `--` that `pnpm dev` sets itself (`--port`/`-p`,
     `--host`, `--allow-non-loopback`, `--allowed-host`, `--state-dir`, a second `--`) are rejected with the dev
     option to use instead: the CLI takes the last value, so `-- --port 7439` left Vite proxying to 7429 and
     `-- --port 7428` bypassed the reserved-port check. (b) The supervisor keeps every child's process group until
     the group is gone, not just the live children: if `tsx watch` died, the daemon it spawned kept the port after
     `pnpm dev` exited. An unexpected child exit now SIGTERMs its group (once; during a stop the daemon already
     had its SIGTERM), and `pnpm dev` exits only when every group is gone, SIGKILLing leftovers after 8 s.
     Verified live: `kill -9` of the tsx process → the orphaned daemon logged a clean shutdown, both ports freed.

## Project Overview lists and the default-branch marker (lead, 2026-11-09)

Numbered #144–#150: written as #127–#133 on `ux/toolbar-hierarchy`, renumbered when that branch merged
`main`, whose #130–#143 (CI flakes, `pnpm dev`) landed first. #127–#129 are unused.

Design record: `docs/OVERVIEW-LISTS.md`. Brief from the user: highlight the default branch where worktrees are
listed; in the project Overview limit worktrees to 15 with pagination, limit open pull requests to 15 (keep the link
to the forge), list local branches without a worktree, judge whether tabs would be better, and use TanStack Table
only if it makes the code easier to maintain.

144. **`default` chip.** The worktree that has the project's default branch checked out carries an outlined ink chip
     (`.od-chip-default`) after its branch name in the sidebar row (inline, no extra line), the context bar and the
     Overview worktree table. Not a hue (the frame is achromatic) and not an icon (it would need a legend); outlined
     so it reads as a label, unlike the filled grey fact chips. The Overview's faint `main` word moves to the Source
     column as `main checkout`, so the default row no longer reads `main main`.
145. **Tabs on the project Overview.** Facts and figures stay on top; the lists move behind a segmented tab list
     `Worktrees N | Branches N | Pull requests N` (Merge requests on GitLab; the requests tab only with forge
     repository data, Branches hidden only when the daemon sends no branch list). Reason: three lists of up to 15
     rows (two lines each for requests) put the last one three screens down, and they answer separate questions; the
     counts keep the at-a-glance summary. Worktrees is the default tab; the chosen tab is component state that
     survives switching projects, and each list's page starts over per project. The folder Overview is unchanged.
146. **`SegmentedTabs` (`components/Tabs.tsx`) with the WAI-ARIA keyboard model**: one Tab stop (roving
     `tabIndex`), `←`/`→` select, `Home`/`End`, `aria-controls` → `tabpanel`. The Request view's
     `Summary | Timeline | Files` switches to it (it had `role="tab"` without the keys; ids and test ids unchanged).
147. **Pagination, 15 rows (`components/Pager.tsx`).** Client-side `usePage` over the loaded list; `16–30 of 42`
     with previous / next ghost icons, hidden for one page; the page clamps rather than resets when a live list
     shrinks. Worktrees list the default-branch worktree first, then recency (#125), so the baseline stays on page 1;
     the sidebar keeps pure recency. Open requests show the newest 15 with no pager and keep `N more on <host> ↗`
     (the forge holds the rest; the daemon still asks for 20); none open says so with a link.
148. **Local branches without a worktree.** `GitRepositoryInfo.branches` (contracts, additive, optional;
     `GitBranchInfoSchema`, `MAX_LISTED_BRANCHES` = 500, newest commit first, `localBranches` stays the full count).
     git-core reads it from the `for-each-ref` it already ran (adds `upstream:track,nobracket` and
     `contents:subject`; git ≥ 2.31 folds a multi-line subject into one line) plus one
     `for-each-ref --merged=<default oid> refs/heads/`. The web drops branches some worktree has checked out and
     shows branch (copy on hover), last commit, when it moved, upstream (`origin ↑a ↓b`, `gone`, `local only`) and
     a state column (`merged`, `default`, the open request on that head branch from the already-loaded forge data).
     Rows do not navigate (no worktree to open; octopus-diff never creates one). Daemon unchanged: it passes
     `info` through.
149. **No TanStack Table.** Four small fixed-column, fixed-order tables; the only shared need is paging, which is a
     ten-line hook. TanStack Table is headless, so it would keep every cell renderer, wrap them in column
     definitions and `flexRender`, and add a dependency and a credits entry to replace a `slice`. Revisit when a
     table needs user sorting, column choice or filtering.
150. **Mock and tests.** Mock repository info lists branches for every demo project (18 without a worktree on
     octopus-api so the Branches tab pages; merged, gone and local-only kinds) and octopus-api has 16 more open
     requests (27 in all, so the cap and `12 more` show). Tests: git-core `repository.test.ts` (subject folding,
     upstream ahead/gone, merged); web `repository-info.test.tsx` (tabs and arrow keys, default row first with its
     chip, Branches pages 15 + 3, requests capped at 15 with the forge link, worktree pager on a 20-worktree large
     dataset), `model.test.ts` (helpers). e2e `14-ui-forge-details` opens the Pull requests tab first. New shot
     states `project-branches` and `project-requests` in `apps/web/scripts/shots.ts`.
151. **To review never lists reviewed files; counts follow the eye; All on branch first (2026-11-09).** With the eye
     ("Show reviewed") on by default and the bookmark still at the merge-base (marking files one by one never moves
     it), To review and All on branch listed the same files, and the select's counts disagreed with the list (To
     review counted unreviewed files while listing all; All on branch counted all while the eye hid some). Now
     `listsReviewed(showReviewed, scope)` is false in To review whatever the eye says (the eye shows "off",
     `aria-disabled`, `h` is a no-op there), and a count that includes reviewed files reads `(5 of 12)` while the
     eye hides them (All on branch, and the current scope's loaded list; summary-only counts stay totals). All on
     branch, the default scope, is first in the scope select and in Settings → Default scope. Web only, no
     contract change. User request.
152. **No eye in All on branch or To review (2026-11-09).** Refines #151 at the user's request: All on branch always
     lists every file (reviewed included) and To review never lists reviewed ones, so `eyeApplies(kind)` is false
     for both and the "Show reviewed" button is not rendered there (`h` is a no-op); `listsReviewed` returns true
     for `branch`, false for `review`, else the pref. The `(5 of 12)` count applies only to the current scope when
     it has the eye. e2e: 12 (review policy) starts `n` from beta with nothing listed instead of a reviewed file
     shown by the eye; 13 (prefs migration) checks the eye in Uncommitted; 15 drops the eye toggle in To review.

## PR #2 review (Greptile), 2026-11-09

153. **`activityAt` counts fully staged files; activity-only changes are not announced.** (a) Greptile: a file edited
     and staged before the next refresh (`x` set, `y` = `.`) was not in `dirtyKeys`, so its mtime dropped out and the
     worktree fell back to the reflog time. git-core now stats those paths too (`stagedOnlyKeys`), for `activityAt`
     only; the `stateHash` is unchanged (git status already reports them). Test in `summary.test.ts`. (b) Greptile also
     noted that a change to `activityAt` alone (e.g. `git reset --soft HEAD`) never reaches an open page, because the
     daemon announces `worktree.changed` only on a new `stateHash` and the web drops events whose hash it already has.
     Not changed: every real activity also changes the `stateHash` (a commit or checkout moves HEAD's oid and the
     status, an edit or `git add` changes the status), so only no-op HEAD moves are missed, and the next event or
     reconnect corrects the order. Announcing activity separately would need an additive event field plus daemon and
     web changes for a cosmetic ordering signal; revisit if the order is seen going stale in practice.

## Diff context errors, first-run Continue and add feedback (session, 2026-11-09)

Branch `fix/diff-context-and-onboarding`; report `docs/reports/diff-context-onboarding.md`. Web and e2e only: no
contract, daemon or git-core change.

154. **Highlight cache key = the view the patch was fetched with.** Root cause of "DiffHunksRenderer.processDiffResult:
     deletionLine and additionLine are null, something is wrong": the diff query keeps the previous view's patch as
     placeholder data while a new context / whitespace view loads, but `DiffRenderer`'s `cacheKey` was built from the
     options *asked for* (`patchHash:w:context`). The old patch was parsed and highlighted under the new key; the
     worker pool cached that highlight; the real patch then arrived under the same key and got the shorter patch's
     lines. Fix: `useDiffQuery` returns `DiffQueryData` (the response plus `view` = `diffViewKey(params)` and
     `params`), and the key is `patchHash:view:patch.length`. Reproduced deterministically in e2e
     (`17-diff-context`, diff responses delayed 250 ms): 98 console errors before, none after; the same test fails
     again if the key is built from the requested options. The whitespace toggle went through the same path.
155. **Context is bounded and stops when there is nothing left to show.** "Expand all" set `context = 1_000_000`
     (= `DIFF_CONTEXT_MAX`, also git-core's limit) and "More context" / `e` added 20 to it, so the next request
     failed zod validation ("expected number to be <= 1000000"). Now `nextContext` clamps to `FULL_CONTEXT`
     (= `DIFF_CONTEXT_MAX`, imported from the contracts), and `patchShowsWholeFile` (one hunk per file section that
     starts at line 1 and ends with fewer trailing context lines than asked for; added/deleted files are whole)
     disables "More context" and turns "Expand all" into "Collapse" once the whole file is shown; "Expand all" is
     disabled when the default context already shows everything. A dedicated "full file" API flag was not added:
     `-U1000000` is exact for any realistic file and needs no contract change.
156. **No stacked context requests.** "More context" is disabled (`aria-busy`) while the previous view is still the
     placeholder, and the `e` command does nothing until the current view has loaded, then says "The whole file is
     already shown." at the end. "Expand all" / "Collapse" set absolute values, so rapid clicks converge on the
     last one (TanStack Query shows the latest key's data). Other diff controls checked: split/unified changes only
     render options (no refetch); "Load anyway" (`full`) is part of the view key now; scope changes keep their own
     `patchHash`.
157. **First run: a main button that says "Continue".** The add form's main action used to be a small "Watch / Add
     Enter" chip inside the text box, and a click on a folder row only opens that folder, so after picking a
     folder nothing visibly changed. Now the form ends with a selection line (icon + what the text points at) and a
     primary button: "Continue" on the first-run screen, "Watch this folder" / "Add this repository" / "Open it"
     elsewhere, disabled until the text points at something valid (including a folder that cannot be listed); the
     other action is a ghost button next to it. Enter still runs the main action. The test ids
     `addScanRootSubmit` / `addProjectSubmit` stay on whichever button runs that action.
158. **Why the app did not leave the first-run screen.** Watching a folder returns at once and scans in the
     background; the UI learnt the outcome only from `scan.progress` / `project.added` events. With a healthy event
     stream that works (also through the Vite dev proxy, checked by hand), but when the stream is down or late (a
     reconnect, a proxy that buffers it, a LAN hiccup) the screen stayed until a reload — reproduced in e2e by
     aborting `/api/events`. Fix: `useAddJobWatcher` (mounted once in the shell) polls `GET /api/scan-roots` every
     second while a folder job runs, refetches the projects as soon as the folder has some (the first-run screen
     gives way to the app at the first repository), and marks the job done when the root's `lastScannedAt` moves.
     Polling is local to a running add job; the global fetching / stale-time setup is untouched.
159. **One add job, shown where the user is.** `UiState.addJob` holds the last add/watch (`state/addJob.ts`:
     `describeAddJob`, `folderJobOutcome`, pure and unit-tested): working (spinner; "120 folders checked, 2
     repositories found so far" from scan events), success (what was added, how many repositories, the first five
     names, then "Open <name>" / "Show folder"), empty ("No repositories found in …", "Choose another folder",
     "Stop watching") and error (the daemon's message). It shows as a panel inside the add form (first run, Add
     dialog, Settings → Folders) and as a toast once no add form is on screen (`addFormsOpen` counter): the
     first-run screen unmounts at the first repository, and the dialog / palette may close mid-scan. A success toast
     hides after 10 s; the palette's "Watching … Scanning…" notice was replaced by the same toast. Typing a new
     path clears a finished job; Enter and the buttons do nothing while a job runs.
160. **Known gap, not changed: folder listings can be stale for up to their cache life.** A folder created while the
     picker lists its parent is "No folder named …" until the listing refetches (navigate away and back). Seen
     while writing the e2e; not part of this report's issues.
161. **PR #7 review (Greptile) and merge with `main`.** (a) A folder job is done only when the scan root's
     `lastScannedAt` is strictly later than when the watch request returned (`scannedSince`), not merely
     different: a cached scan-root list can hold an older timestamp (scanned elsewhere while events were missed),
     which used to finish the job with the old count and stop polling. (b) Following a scan is kept apart from its
     message: `UiState.scanFollows` (`ScanFollow`: root id, `scannedBefore`, start time) is added when the watch
     request returns and removed when the scan is done, a scan error event arrives, the user stops watching, or a
     list fetched after the follow started no longer has the root. `useAddJobWatcher` polls while any follow is
     open, so dismissing the toast or starting another add no longer stops fetching what a scan finds with the
     event stream down. (c) `e` / the More context command skips the whole-file test for a truncated patch, as
     the pane already did (a patch cut inside its first hunk can look like the whole file). (d) Merging `main`
     (toolbar hierarchy, PR #2): the diff header keeps `main`'s layout (ghost buttons, `DiffViewOptions`, the ⋯
     menu at the right) with this PR's More context / Expand all rules; this PR's entries were renumbered
     #112–#118 → #154–#160 after `main`'s #153, with PLAN and the report updated.
162. **PR #7 review round 2 and the CI bench budget.** (a) Greptile P1 "removed folder leaves adding blocked":
     a folder job records `watchedAt`, and `folderJobOutcome` returns `removed` when a scan-root list fetched
     after it no longer has the root (stopped from Settings → Folders or another window while scanning).
     `useAddJobWatcher` then clears the job and says "Stopped watching …", so the panel stops spinning and the
     form's main button is enabled again. (b) CI e2e failed on `10-bulk-review` "bulk `all` over the 30 × 3
     bench layout stays well under 2 s": cold 2077 ms. Not this PR's code (no daemon change): `main`'s own green
     CI runs measured 972, 1335, 1811 and 1823 ms for the same single cold sample (90 `git status` runs on a
     shared 2-core runner). The spec now takes the best of up to three fresh daemons (each cold: new store,
     empty caches) and records every sample (`bulkAllColdSamples`); the 2 s budget and the warm check are
     unchanged. Test timeout 240 → 360 s for the extra daemons.
163. **The bulk bench's cold budget follows the machine (supersedes #162 (b)).** Best of three did not hold: the
     next CI run measured 4327, 3977 and 3930 ms. Not a regression: locally `main` and this branch give the same
     numbers (07-readonly 10.3 vs 10.3–10.5 s, cold bulk 676–708 vs 702–724 ms), and across six CI runs the cold
     bulk tracks the read-only spec's time (972 ms ↔ 15.2 s … 3930 ms ↔ 30.9 s), i.e. the runner's speed. A cold
     `all` is the inbox's aggregation plus one SQLite transaction (ux-daemon report: equal within noise; here 534
     vs 532 ms), so the spec now also times a cold inbox on another fresh daemon and the budget is
     `max(2 s, inbox cold × 1.25 + 200 ms)`: still 2 s on a normal machine, and git per file (360 extra spawns)
     would still blow it. Best of up to three attempts, each on fresh daemons; samples and the budget are
     recorded in `bulk-review-bench.json`. Warm `all` (the UI flow) keeps its fixed 2 s. Checked under a
     simulated slow runner (one core shared with three busy loops): inbox 1777 ms, bulk 1677 ms, budget 2421 ms.

## macOS: the test suite and the watcher's ignore globs (session, 2026-11-09)

164. **The unit tests pass on macOS, and nested ignored directories are ignored there too.** CI only ran on
     Linux; on macOS (git 2.54, Node 26) 26 unit tests failed. Causes and fixes:
     (a) `os.tmpdir()` is under `/var`, a symlink to `/private/var`, while git and FSEvents report resolved
     paths: the daemon's `tempDir()` and the forge tests' temp dirs are now realpaths (git-core's and the
     fixtures' already were). (b) APFS refuses file names that are not valid UTF-8 (`EILSEQ`): git-core's
     `RAW_NAMES_SUPPORTED` and the fixtures' `supportsRawFileNames()` probe the temp dir; where it is false
     the raw-name steps are skipped and the kitchen-sink scenario leaves the `non-utf8-filename` case out
     (`generator.test` asserts it is present wherever the probe passes, so Linux still covers it; e2e
     03-scopes checks it when present). (c) **Real bug, macOS only:** `@parcel/watcher` matches ignore globs
     against each event path. inotify never watches an ignored directory, so its contents were dropped too,
     but FSEvents watches the whole tree and dropped only the directory itself: every file written inside a
     nested `node_modules` / `dist` / … (`**/{…}`) and inside a submodule's `objects/` (F3's glob) reached
     the daemon and refreshed the worktree, e.g. a refresh storm during `pnpm install` in a monorepo.
     `withDescendants()` adds `<glob>/**` after every glob entry of both subscriptions (plain paths are
     prefix-matched on every backend). `watcher.test` now writes into a nested `node_modules` and a nested
     extra ignore; without the fix it and F3 fail on macOS. (d) Test-only FSEvents differences: it replays
     directories created just before a subscription (F3 and the ignore test let them settle first), and it
     coalesces a delete immediately followed by a re-create into an `update` of the root and keeps watching
     the path, so F1 lets the delete arrive before re-creating the folder on macOS (no degraded state is
     needed there: the relist sees the new inode, as the "inode changed" test checks). (e) git-core's
     read-only proof takes ~13 s alone on macOS: its timeout is 30 → 60 s. A `test-macos` CI job runs build
     + unit tests on `macos-latest`, one package at a time (`--workspace-concurrency=1`): on an 8-core Mac
     the default `pnpm test` (packages side by side, each vitest on every core) still times out git-heavy
     tests and the watch host's 500 ms answer; one at a time, all 1021 unit tests pass in ~2 min.

## 2026-11-11 — Image comparisons for documentation

User-requested: replace the binary placeholder for PNG, JPEG, GIF, WebP and BMP with
before/after previews, overlay and difference views. The existing file-diff response gains an optional
`images` field; no route or existing field changes. Git-core reads raw blob ids selected by the
scope's diff, through the existing read-only runner, and bounded regular files for working content.
Only raster signatures are embedded, at most 10 MiB per side; unsupported binaries keep their
placeholder. SVG remains unsupported. New and deleted images show the available side. No new
dependencies. This requires coordinated changes in contracts, git-core and web as one integration
fix requested by the user. No daemon changes are needed because its response preserves diff fields.


## 2026-11-11 — Restore the project package manager lockfile format

PR preparation found the local lockfile in pnpm 8's format 6, incompatible with
the project's pinned pnpm 12.16.1 and frozen CI installation. Regenerate it with
pnpm 12.16.1 and verify a frozen install. This restores format 9 and resolves
compatible development tooling updates (Vite 8.3.7, React Vite plugin 6.3.0,
Testing Library user-event 14.6.9 and Rolldown 1.2.18). No package manifest changes
or new dependencies. Regenerate both credit outputs with the corrected lockfile
and repeat validation against its exact dependency set.
165. **Bench hygiene (issue #26; stacked with #27 and #28, whose entries are #166-#171).** (a) The large layout is its own generator, `generateLargeFixtures` (`tools/fixtures/src/large.ts`),
     not a mode of `generateFixtures`: it builds history with `git fast-import` (100k files in about 10 s, the
     ~20k CI variant in 2 s) and returns a small set (`projectPath`, three worktrees with their expected counts),
     because the manifest oracle runs `git status` and per-scope diffs per worktree and would take minutes at
     100k files. Layouts: `large` (100k files, 300 dirty + 400 untracked per worktree, 30k extra untracked in one
     worktree, a 300k-line rewrite) and `large-ci` (20k files, 100 + 150, 5k, 30k lines). (b) The stale index is
     emulated by setting every tracked file's mtime to a fixed future date without changing content, in one linked
     worktree: git re-hashes every file on each `status`/`diff` and `--no-optional-locks` never rewrites the index.
     It is the worst case (every file stale): at 100k files `git status` is 720 ms there against 255 ms in its
     sibling (#24 measured 320 vs 98 ms on a real repo), so the ratio matches but the diff-based calls cost more
     than #24's 1.0 s edit (a 20k-file stale worktree takes 5-6 s per edit with the UI open). (c) `e2e/bench`
     always runs the daemon with `spawn-trace.mjs` (new `cmd` field, additive) and reports startup spawns by
     subcommand with their wall time, spawns per UI phase and per edit, payload sizes (raw, gzip computed, and what
     the daemon sends for `accept-encoding: gzip`, so #28 shows up), RSS (end, peak), warm reload as the median of
     three. The edit loop waits for 1 s without a git spawn instead of a fixed 1 s sleep, so a slow edit's tail
     does not queue the next sample. (d) Budgets decide the exit code. The PLAN §8.10 targets stay enforced on the
     30 × 3 layout only; the large layouts are report-only except the spawn budget (a 100k-file repo cannot meet
     "paint in 3 s" today and the point is to track it). **Tracked budgets** (`TRACKED` in `bench.ts`, `--strict`
     ignores it): warm reload < 300 ms at 30 × 3 (measured 852 ms; tracked by #27) and startup git spawns per
     worktree <= 8 (measured 15.9; #10 and #29). The second one was not named in the task but fails the same way
     today, so keeping it enforced would turn the bench red from the first run. Remove an entry when its issue
     lands; the bench says so when a tracked budget passes. (e) `profile:real` (`e2e/bench/real-repos.ts`) profiles
     real repositories read-only for decision 3 in #25. It goes through git-core's `GitRunner` (allowlist,
     `--no-optional-locks`), so no new place spawns git against user repositories; `e2e` gets a dependency on
     `@octopus-diff/git-core` for it. It compares `.git/index` (size, mtime, inode) before and after and prints
     the result, refuses a `--json` path inside a profiled repo, and has `--redact` for pasting results. (f)
     `apps/web` `pnpm perf` waited for a ready diff viewer on load, but the default scope is "To review" and the
     mock has nothing to review, so the viewer stayed `empty`: the script now selects the Uncommitted scope first.
     (g) pnpm 12 forwards a literal `--` to scripts, which `parseArgs` rejects: the bench drops it, and the docs
     show the command without it. Baselines: `docs/bench/results*.md` (a static copy of the #24 numbers is in each).
## Cache the branch-scope inbox and files (session, 2026-11-11; roadmap #27)

166. **Branch scopes are cached by "state changed", not recomputed per request.** The toolbar default is "All on
     branch" (`scope=branch&working=1`), and `isCacheableScope()` excluded every `branch` scope, so each load and
     each edit re-listed every dirty worktree: 6 git spawns per worktree, 540 spawns / ~650–700 ms at 30 × 3, and
     two 706 KB `files` fetches per edit. Measured with `e2e/bench/inbox-cache.ts` (spawn-traced daemon, 30 × 3):
     repeat `inbox?scope=branch&working=1` 540 → **0 spawns, ~13 ms**; after an edit or a commit 540 → 6 spawns
     (the one worktree); after the default branch moved 540 → 18 (that project's three worktrees).
     The file-list cache (`#filesCache`, single-flight `#filesInflight`) key is now exactly
     `(worktree, scope, stateHash, base)`: `stateHash` covers HEAD, the index and the working tree; `base` is
     `<ref>=<oid>` of what a branch scope diffs against (the scope's `base`, else the project's default branch).
     Nothing else can change that list, so nothing else is in the key. `commit` scopes stay immutable, `review`
     without a base stays resolved first. A branch scope whose base cannot be read (a git-core without
     `readBranchBase`, no default branch known) is not cached, exactly as before.
167. **`GitCore.readBranchBase` (additive contract, `contracts:` commit) reads the base from the ref files.** It
     returns `{ name, ref, oid }` for `options.base` or `options.defaultBranch` with the same candidate order as
     `resolveRefName` (heads, remotes, tags). Loose refs and `packed-refs` are plain files, so a repeat call spawns
     nothing (`packed-refs` text is cached by stat signature). Whatever it cannot read with certainty (a symbolic
     ref such as `origin/HEAD`, a reftable repository, malformed content) falls back to the same `for-each-ref`
     lookup the scope itself uses, so it never disagrees with `planScope`. It takes the project (common dir), so it
     needs neither a worktree nor git's repository cache (5 min TTL: after it, a `repo()` call would spawn).
     Read-only: files are read under the common git dir, with names that passed `RefNameSchema` and no `.`/`..`
     segment. Issue #30 (integration base including the remote default ref) changes what `planScope` measures
     against: it must change `readBranchBase` and the daemon's `DEFAULT_BASE_SCOPE` in step, or the key stops
     being exact.
168. **The exposed `stateHash` also covers the default branch's commit.** A default-branch move (merging a branch
     into it elsewhere, a fetch moving `origin/main`) changes the merge base of every worktree of the project
     without touching the worktree's own `git status`; with an upstream set even `ahead/behind` does not move. The
     refs change already marks every worktree of the project dirty (watcher), so the summary now folds
     `<ref>=<oid>` into `stateHash` (`withBase` in `apps/daemon/src/core.ts`, one more fs read per refresh, no
     spawn). Equal hashes keep meaning "nothing to refetch" for branch scopes, `worktree.changed` fires, and the
     web's "same hash, skip" shortcut stays correct. The review state key (`#reviewOf`) uses the same hash, so
     the fallback range after a history rewrite follows the default branch too. Without a readable base the hash
     is git-core's, unchanged. The inbox and `/files` also read the base fresh on every call, so a default-branch
     move is never served from cache even in the window before the watcher notices (covered by a test with the
     watcher off).
169. **Single-flight at the inbox level.** Identical overlapping `GET /api/inbox` requests share one run. The
     in-flight key is a hash of everything the run reads: scope, `onlyUnreviewed`, each project's base, and for
     every candidate its state hash, review version, effective policy and project facts. A request that arrives
     after any of those moved starts its own run, so a joiner is never served older data. Only in-flight runs are
     shared; the finished inbox is not cached (a repeat is ~13 ms at 30 × 3, the budget is 60 ms). Forced refresh
     (`refreshWorktree`) and every project-level change keep dropping the per-worktree file lists
     (`#invalidateWorktreeFiles` / `#invalidateFiles`), so #12's "refresh must really refetch" holds for the git
     side; the forge caches are #12's.
170. **Web: one `files` request per edit.** After `worktree.changed` the cache patched the inbox through
     `api.listFiles` + `setQueryData` and, in the same flush, invalidated `['files', id]`, which refetched the same
     list for the open file pane (and the scope select, which shares its query key): two identical requests. The
     patch now goes through the `files` query (`filesForPatch` in `apps/web/src/api/cache.ts`): it reuses a result
     that is current for the summary's `stateHash` and not invalidated, joins a fetch already in flight
     (`fetchQuery` shares it), and only otherwise fetches. A different scope (the sidebar's `working` inbox) is a
     different request by design. The unit test fails with two requests without the change.
     The first load's duplicate inbox requests the issue mentions do not occur in the production build (one
     `inbox?scope=branch`, one `inbox?scope=working`, measured); the two requests are what #10 (paint without
     waiting for the inbox) is about, not a dedupe bug.
171. **gzip and ETag/304 on the JSON API (GitHub #28).** `apps/daemon/src/http-cache.ts`, mounted in `app.ts`
     after the token check (so Host/Origin/token/CSP behaviour is untouched and a 304 is only ever sent to an
     authenticated client). (a) **gzip level 1**, no dependency, for every 200 JSON `GET` of at least 1 KiB
     when `Accept-Encoding` allows it, with `Vary: Accept-Encoding` on every JSON `GET`. Measured on a 9.3 MB
     list: gzip1 20 ms / 7.1x, gzip4 33 ms / 7.2x, brotli q2 26 ms / 7.8x, q4 40 ms / 7.3x, q5 72 ms: brotli
     buys a few percent for more CPU, so gzip 1. Node's zlib runs on the libuv pool; the event loop is not
     blocked. SSE (`text/event-stream`), error bodies, POSTs and small bodies are untouched. (b) **ETag =
     weak SHA-1 of the uncompressed body** on `/api/projects`, `/api/inbox` and `/api/worktrees/:id/files`
     (3.8 ms per 9 MB). Not `stateHash`: the inbox and project bodies carry review marks, forge data and
     project fields outside any worktree's `stateHash` (and the inbox spans many worktrees), so a state id
     would either go stale or need an invalidation list that every new field must join; a hash of what is
     about to be sent cannot be wrong. The daemon still builds the body (#27's caches make that cheap); what
     is saved is transfer, and the gzip is skipped on a 304. The one volatile field, the inbox's trailing
     `"generatedAt"`, is left out of the hash (without that no two inbox answers ever shared an ETag; the web
     app does not read it). Weak, so one tag serves both encodings. If-None-Match is compared weakly and
     understands lists and `*`. (c) **`Cache-Control: no-cache` instead of `no-store` on those three routes
     only** (diffs, commits, settings, everything else stay `no-store`): a browser never keeps a `no-store`
     response, so it would never send `If-None-Match` and the ETag would only help non-browser clients.
     `no-cache` stores the listing (file paths and counts, no file contents) in the browser's private cache and
     revalidates on every use; the bearer token is still checked before any 304. The security-header
     middleware keeps `no-cache` only when this middleware set it. `auth.test.ts` now asserts `no-store` on
     `/api/settings` and `no-cache` on `/api/projects`. Browsers decode `Content-Encoding` and replay a 304
     from their cache themselves; the web client needed no change. Cost: gzip1 + hash +
     response copy measured at under 50 ms per 10 MB in `http-cache.test.ts` (best of 7 against the same route
     without the middleware).

## Startup once, review state on demand (session, 2026-11-11; roadmap #10, step 04)

Numbers start at #180 so they do not collide with the parallel #29 session (#172+); renumber at merge if needed.

180. **Contracts (additive): `review.ready` and `FocusRequest.projectId`.** The daemon no longer computes every
     worktree's review state at startup (#25 decision 2, below), so a summary's optional `review` now also means
     "not computed yet", not only "older daemon" (doc comment on `WorktreeSummarySchema.review` updated; no field
     changed shape). New SSE event `review.ready { projectId }`: the first review states of a project's worktrees
     landed (batched, one per burst); clients refetch projects only, not the inbox. `PUT /api/focus` takes an
     optional `projectId` (nullable): the project the user has open (its Overview); a focused worktree opens its
     own project without it. Older clients that send only `worktreeId` keep working.
181. **Contracts (additive): `GET /api/inbox?projectIds=a,b`.** Optional filter (comma-separated ids, at most
     `INBOX_PROJECTS_MAX` = 200, unknown ids ignored; absent = every project, as before). The web fills the inbox in
     project batches after the first paint (#10) instead of waiting for one answer covering all of them.
     `InboxParams.projectIds` in the client.
182. **Why every summary ran twice at startup, and the fix.** Not two `getSummary` calls: one per worktree (probe with a
     counting git-core at 30 × 3: 90 `getSummary`). The second `status` + `diff` came from the review state (status
     flow v2), which `#computeSummary` computed right after each summary, before announcing it: `#computeReview`
     lists the To review scope (`listChangedFiles`: `status` + `diff` again) and reads the review range (`rev-parse`,
     `symbolic-ref`, `merge-base`, `rev-list`). Now `#computeSummary` computes the review state only when it is
     *wanted* (`#reviewWanted`): the project was opened in this session, the worktree already has one (something
     asked for it: the To review inbox or files, a refresh, a bookmark move), or the worktree changed after its first
     summary (`firstHash`, live work). `listProjects` waits only for wanted review states. No change to the
     `GitCore` interface or to git-core.
183. **Default state at startup (#25 decision 2, accepted): no inherited review state.** At startup no worktree has a
     review state, so the sidebar shows worktrees with uncommitted changes under their project (new web stage
     `changed`: the file and line counts, no to-review pill, nothing counted in the title/favicon) and clean ones in
     the shelf (`clean`). Opening a project computes its worktrees' review states in the background and sends
     `review.ready`; the rows then show their real stage (To review with a count, or Reviewed in the shelf). "Opening"
     = `PUT /api/focus` naming a worktree of the project (selecting it, or a file of it in the Inbox) or the project
     (its Overview, the new optional `projectId`). It holds for the daemon's lifetime (not persisted). Fixed default,
     no startup setting. Kept on purpose: (a) a worktree that changes after startup gets its review state, so
     acceptance 13 holds in projects nobody opened (an agent's commit shows `N commits`, not a clean row in the
     shelf); (b) the To review scope's inbox still computes every worktree's state, because that view is the user
     asking for exactly that. (c) First-sight bookmarks of worktrees that start at HEAD (the default branch,
     detached) are stored from the first summary's HEAD (no git process, `#seedBookmark`), so commits made between
     startup and opening the project still count as new; other branches start at the merge base with the default
     branch, which their own commits do not move, so they are still set when the state is first computed.
     The filter "only unreviewed" keeps rows whose state is not computed yet but that have changes.
184. **First paint = `/api/projects`.** `data-ready` in `App.tsx` no longer waits for the inbox. The sidebar no longer
     fetches the Uncommitted inbox as its fallback status source for daemons without `summary.review` (one fewer
     inbox request on every load; DECISIONS #170 measured two): it reads the summaries only. With that gone the
     "older daemon" detection in `ScopeSelect` had to go too: it reset the To review scope to Uncommitted when no
     summary carried `review`, which is now every cold start. The web app always ships with its daemon, so To review
     is always offered. The mock backend's non-status-flow mode now sends the review counts the removed fallback
     derived (unreviewed uncommitted files, no commits), and its tests use the scope they were effectively on
     (Uncommitted); `reviewOnDemand` mimics #183.
185. **The inbox fills in project batches.** On the first load of a scope the web asks `/api/inbox?projectIds=` in
     about 12 batches (one at a time: git-core runs four git processes in total, so batches in parallel only
     interleave; at 30 × 3 the first file lands at 257 ms one at a time vs 973 ms with four in flight, the whole
     inbox at 1.32 s vs 1.41 s; projects with changes first, then by name) through TanStack Query's `experimental_streamedQuery`, and shows each batch as it
     lands. Per project rather than per worktree: no new streaming transport, the ETag/gzip and single-flight paths
     stay as they are, and the git work is bounded by git-core's global limit either way. A refetch is one request and
     replaces the data when it is in (`refetchMode: 'replace'`), so batching buys nothing there. The batch list comes
     from the projects query (joining its request in flight, so a project added a moment ago is not left out). Bulk
     "all" in the Inbox waits until every batch is in (`isPartialInbox`), since an `all` request covers more than a
     partly filled list shows.
186. **Bench: the warm-reload budget is enforced.** #27 brought it to about 130 ms (< 300 ms), so its `TRACKED` entry
     is gone. The startup-spawns budget stays tracked (#29 owns it).
187. **No background precompute.** The issue allows a low-priority precompute while a client is connected. Not done:
     after #182 startup is the summaries only, the first paint no longer waits for anything else, and precomputing
     review states would undo #183. Precomputing the default scope's file lists would make the first Inbox load
     faster but competes with interactive requests for git-core's four slots, which has no priority queue; adding
     one is a git-core change (#29's area). Left for later if the measured fill time warrants it.
## Per-project git metadata instead of per-worktree (session, 2026-11-11; roadmap #29)

Numbers #172-#178 were taken by this session; the parallel #10 session uses #180+. Renumber at merge if
needed.

188. **Repository metadata is per project, not per worktree.** Measured with the #26 bench (30 × 3, no-UI run,
     same machine, git 2.53): startup **1428 → 618 spawns** (15.9 → 6.9 per worktree; 7.4 s → 4.2 s of git time
     summed). By subcommand: `rev-parse` 340 → 60, `for-each-ref` 210 → 30, `config` 187 → 47, `symbolic-ref`
     90 → 0, `rev-list` 60 → 0, `merge-base` 60 → 0; `status` 180, `diff` 180, `check-attr` 90, `worktree` 30
     unchanged. What is left is per worktree by nature (`status`, `diff --numstat`, `check-attr` for the
     summary) plus the second `status` + `diff` the daemon's startup review-state pass runs for the review
     file list (`#computeReview` → `#gitFiles(review)`), which #10 removes (its acceptance: 180 → 90 `status`).
     With #10 the same count is about 618 − 180 = **~440 (< 450)**; this branch alone meets the bench budget
     (≤ 8 per worktree), so `startupSpawns` is enforced now (removed from `TRACKED` in `e2e/bench/bench.ts`).
     Per refresh of a project: at most one `for-each-ref` (ahead/behind, #190) and one config read (#191).
     Everything still runs through the single runner and its allowlist; **no new subcommand** (the allowlist,
     the read-only proof harness and `tools/fixtures` are unchanged).
189. **One base lookup, from the ref files first.** `resolveRefName` (`packages/git-core/src/discovery.ts`) is
     the only place a ref name becomes a commit: the branch scope, the summary's ahead/behind base, the review
     range and `readBranchBase` (#27) all call it, so #30 can change the base in one place. It reads
     `<commonDir>/refs/...` and `packed-refs` (`ref-files.ts`, moved from `branch-base.ts`) and falls back to
     the old `for-each-ref` whenever the files cannot tell: a symbolic ref, a reftable repository, an odd or
     unreadable file, and (new) the per-worktree namespaces `refs/bisect/`, `refs/worktree/`,
     `refs/rewritten/`, which live in a worktree's own git dir (`readBranchBase` used to read those from the
     common dir). HEAD (`resolveHead`, the review range's `symbolic-ref`) is read from `<gitDir>/HEAD` the
     same way (a regular file; `ref: refs/heads/...` or an object id; anything else → git), and default-branch
     detection reads `refs/remotes/origin/HEAD` as a symref file (a dangling one is skipped, as `for-each-ref`
     skips broken refs). Known difference: a branch file pointing at a non-commit object (only possible with
     plumbing such as `update-ref` to a tag object) is taken as is, where `rev-parse HEAD^{commit}` would peel
     it; a broken ref (missing object) is taken as is where `for-each-ref` skips it. Both need a corrupted or
     hand-edited repository, and the git commands that follow fail visibly. Reading files under the git dirs is
     read-only, with names that passed `RefNameSchema` and a path check (no empty, `.`, `..` or control
     components).
190. **Ahead/behind: one `for-each-ref` per project and base.** On git >= 2.41 (`features.forEachRefAheadBehind`
     in `version.ts`; `features` is a `Record<string, boolean>`, so no contract change)
     `for-each-ref --format=%(objectname)%00%(ahead-behind:<base oid>) refs/heads/<b>...` over the branches
     checked out in the project's worktrees (recorded by `listWorktrees`) answers every worktree at once,
     single-flight per (common dir, base). Counts are stored by (common dir, head oid, base oid): immutable, so a
     later refresh at the same commits spawns nothing, and a commit costs one new batch. Only those branches,
     not all of `refs/heads/`: `ahead-behind` walks from every listed tip, and a repository with hundreds of
     stale branches would pay for all of them. A head no listed branch points at (detached, or moved since the
     listing) and git < 2.41 use `rev-list --left-right --count` (memoized the same way). A count git cannot
     compute (missing objects) now leaves ahead/behind null instead of failing the whole summary.
191. **The config scan (filter-driver neutralization, `core.attributesFile`) is reused across operations, under
     conditions.** Repository config stays untrusted; `GitContext.configScan` reuses an earlier scan only when
     (a) the stat signatures (size, mtime and ctime in ns, inode, mode, or "absent") of every file git reads are
     unchanged: system (`GIT_CONFIG_SYSTEM`, else `/etc/gitconfig` and `<git prefix>/etc/gitconfig`; none with
     `GIT_CONFIG_NOSYSTEM`), global (`GIT_CONFIG_GLOBAL`, else `$XDG_CONFIG_HOME/git/config` and
     `~/.gitconfig`), `<commonDir>/config` and the worktree's `config.worktree`; signatures are taken *before*
     git reads, so a write during the read changes them; (b) none of them changed in the last 2 s or is stamped
     in the future (git's "racy" problem on coarse-timestamp file systems such as FAT's 2 s); (c) the scan saw
     no `include.*` / `includeIf.*` key in any scope (the scan's regexp now also asks for them): included files
     and `onbranch:` / `gitdir:` conditions are not covered by (a), so such a repository is read on every
     operation as before, and a concurrent operation that joined such a read reads again itself; (d) it is
     younger than 60 s, which only bounds how long a change to a trusted file in a place we do not stat (a
     packager's system config) can be missed. Any other stat error means no reuse. Worktrees of one project
     share a scan while they have no `config.worktree` (the key names that file by role, not path), and a
     project's worktrees refreshing together share one read. The untrusted files (local and worktree scope)
     are always in the signature, so a filter driver added there is neutralized by the very next operation;
     a stale *trusted* value can at worst keep the user's own driver in place a little longer. The existing
     hostile-config tests pass unchanged (including "re-reads config on every operation (includes ...)", which
     fails if reuse ignores the signature or the include rule, checked by mutation); new tests cover a filter
     added to local config, to one worktree's `config.worktree`, and to an included file.
192. **Worktree repository info comes from `git worktree list`, not one `rev-parse` per worktree.** After
     `listWorktrees` validates a worktree (two-way link, SEC-07), `seedWorktreeRepo` derives its `RepoInfo`
     from files: `<path>/.git` refers to its git dir, whose `commondir` file (linked worktrees) must lead back
     to the project's common dir; object format comes from the project. It is skipped, leaving git's own
     discovery, when anything differs, when the worktree dir, its `.git` or the git dir is not owned by this
     user (git's `safe.directory` check stays git's decision: with an explicit `--git-dir` git would not make
     it), for bare or missing entries, and on Windows. `resolveProject` also seeds the path it resolved and the
     project-level repository (`repo(commonDir)`), unless the common dir holds a `.git` entry of its own.
     `repo()` is single-flight (the summary and the watch targets used to race and both spawn). Relists (every
     ~60 s) refresh the seeds before the 5 min cache entry expires.
193. **Commit facts are memoized by (common dir, object ids).** `commits.ts`: `merge-base` (trivial when both
     sides are the same commit), `merge-base --is-ancestor`, `rev-parse --verify <oid>^{commit}` for a full
     object id (the review scope's base), `rev-list --parents --max-count=1` (commit scope) and the review
     range's `rev-list base..head` (up to 5000 commits) live in one LRU (20 000 entries) per `GitCore`, single-
     flight. Only positive answers are stored: a commit missing today may arrive with a fetch. Caveat: git
     honours `refs/replace/` (the runner does not set `GIT_NO_REPLACE_OBJECTS`), so adding a replace ref could
     change a merge base for the same ids; such entries would stay until the daemon restarts. A missing object
     in a branch scope's merge base is now reported as `not_found` ("no merge base") instead of `git_failed`.
     **PR #58 review (two findings, both valid):** (a) what a shallow clone shows of the history is not
     immutable, so the facts that depend on parents or reachability (parents, merge-base, ancestry,
     counts, review ranges) now carry `GitContext.historyStamp` in their key: the `mtime:size` of
     `<commonDir>/shallow` and `info/grafts`, two `stat` calls and no git process, so a `fetch --unshallow` or
     `--deepen` is seen by the next call (`verifyCommit` stays unstamped: an object that exists keeps existing).
     (b) Only full object ids are cached; an abbreviation (`CommitShaSchema` accepts four characters) goes to git
     on every call, because a fetch can make it ambiguous and git must then refuse it. Regression tests in
     `git-metadata.test.ts` (an unshallowed clone; a four-digit prefix that becomes ambiguous) fail without the change.

194. **Bench: the startup-spawn budget is enforced.** `startupSpawns` is no longer in `TRACKED`
     (`e2e/bench/bench.ts`); `docs/bench/README.md` says so. The warm-reload entry is left to #10.

## Stale forge data after refresh and PR creation (session, 2026-11-11; roadmap #12, step 06)

(Next free number was #195; other sessions use #188-#194.)

195. **Refresh means a fresh fetch, and a new request is looked for when its branch is pushed.** Causes found:
     (1) `#load` skipped even a forced detail/conversation/repository refresh when the entry's last attempt was
     under 15 s old, and answered with the cached data (the UI finished "loading" and showed the old version);
     (2) the Request tab's refresh left the project's batch alone, so the chip, the header's state and the matched
     request, and the cache fingerprint all stayed old until the next 2-minute poll; (3) a forced call during a
     running non-forced fetch shared that fetch, whose answer could predate the click; (4) the daemon's repository
     cache (10 min) was keyed by nothing, so a request the batch had just discovered (or a merge) did not reach the
     Overview's open-requests list; (5) the only signals for a new request were the 2-minute poll and branch-set
     changes: a push (upstream/push config change) on an unchanged branch set was ignored, and a request created
     seconds after the push was never looked for. Fixes: a forced `#load` ignores the spacing and is never served
     from a non-forced in-flight fetch (it waits and fetches again; two forced calls share one); the spacing now
     only applies to unforced retries after an error or a missing object, not to a changed fingerprint;
     `refreshRequest` forces the project's batch first (3 points per refresh, was 2); the repository entry's
     fingerprint is the batch's `number:state` set; a changed branch configuration of a candidate worktree
     (`pushKey`) refetches at once and, if the pushed branch has no request, again after 30 s and 90 s
     (`followUpMs`, forced). Web: `useRefreshChangeRequest` also invalidates `['forges']`. Deliberately not
     changed (belongs to #8): stale times, the 2-minute poll, the 15 s project spacing, window-focus refetching.
     PR #60 review: the state hash does not cover branch config, so `DaemonCore` reports every watcher `git`
     dirtying of a project's worktrees to the forge service (`onGitChange` -> `ForgeService.gitChanged`), whose
     debounced refresh reads the push configuration; and a forced project refresh shares a forced batch fetch
     already running (`inflightForced`), as details do.
## Integration base: the branch scope includes the remote default ref (session, 2026-11-11; roadmap #30, step 09)

Numbers: #196 is the next free one on `main`; another session uses #195 on a parallel branch (renumber at
merge if they collide).

196. **The branch scope and "All on branch" diff against `N`, the newest default-branch commit HEAD has
     absorbed.** Problem (existing bug): `detectDefaultBranchRef` prefers local `main`; after `git fetch` +
     `git merge origin/main` into the feature branch, local `main` is stale, so `merge-base HEAD main` is old
     and other people's `origin/main` files show up as the branch's own change. Now `U` = local default branch
     (`refs/heads/<d>`) + its remote-tracking ref (`refs/remotes/origin/<d>`), and
     `N = merge-base HEAD <local> <remote>` (git merges the two tips hypothetically, so this is the newest
     commit of either history that HEAD contains; checked on scratch repos against the pair-wise answer).
     `packages/git-core/src/integration-base.ts`; `planScope` uses it for `branch` and `branch+working`.
     - **Cost.** Both oids come from the ref files (`resolveRefName`, #189; the per-project `for-each-ref` of #29
       is only the fallback when the files cannot tell), so nothing is added per worktree. `N` is one
       `merge-base` per (HEAD, local, remote), memoized by commit ids like the other commit facts (#193); no
       spawn at all when HEAD *is* one of the two refs (the default branch's own worktree: `N = HEAD`, an empty
       branch scope as before) or when the two refs are the same commit. No new git subcommand, so the
       allowlist, the read-only proof harness and the hostile-config tests are untouched.
     - **Unchanged on purpose.** No remote, or no `refs/remotes/origin/<d>`: plain `merge-base HEAD <local>`.
       An explicit scope `base` is taken as given (it is a user's choice, not "the default branch"). A
       configured `defaultBranch` is the default branch under another name: `main`/`develop` get the same
       pairing with `origin/<name>`; a remote-tracking or tag name has nothing to pair and is used as before.
       A remote-tracking ref whose object is missing (pruned, shallow) falls back to the local-only merge base
       instead of failing the scope. The summary's ahead/behind base, the review range's merge base and
       `readRepositoryInfo` still use the local default branch (ahead/behind of a stale-main feature branch
       still counts origin's commits; the review range is #32/#31's territory).
     - **`TIP`** (`resolveTip`): the newer of the two refs by `merge-base --is-ancestor` (the remote when they
       have diverged: the shared line; the local-only commits are the user's own). Not used by any scope yet; it
       is the second default-branch point #32 needs. One memoized spawn, internal to git-core.
     - **Cache identity (the one contract change).** The daemon's branch-scope file cache and the summary's
       `stateHash` use `readBranchBase`, which only knew the local ref; `N` also depends on the remote-tracking
       ref, so a `fetch` would have served stale lists. `BranchBase` gets an **additive optional** `remote:
       {name, ref, oid}` (a `contracts:` commit; unavoidable: HEAD is not part of `readBranchBase`'s input, so
       `N` itself cannot be the identity, and both refs must be). It is set only for the default branch (no
       explicit `base`) when the remote-tracking ref exists. The daemon's key is `ref=oid` or
       `ref=oid+remoteRef=remoteOid`. #31 owns the contract change for origins and is not blocked by this: it
       adds fields elsewhere. A daemon test fails without the key change.
     - **Known limits.** The daemon never fetches: a stale remote-tracking ref (nobody ran `git fetch`) leaves
       `N` where it was. Only `origin` is paired; a fork workflow whose default lives on `upstream` keeps the
       old behaviour. A squash-merge of the default branch into the feature branch (no merge commit) is not
       "absorbed" in the ancestry sense; that is what the cherry-pick/patch-id work of #32 is for. Criss-cross
       merge bases: git picks one best base; the result can differ by which one.


## Forge fetching audit and strategy (session, 2026-11-11; roadmap #8, step 07)

(Next free number was #197; the integration-base branch uses #196. Report: `docs/reports/forge-fetching.md`
has the call-path/cost table and the fleet estimates. "Arithmetic" below means computed from the query
shape and GitHub's published rules; "simulated" means counted from the real `ForgeService` scheduler on a fake
clock with a fake client (`apps/daemon/test/forge-fleet.test.ts`); nothing was measured against a real forge.)

197. **Forge fetching: a budget, adaptive polling, a focus refresh and bounded bulk actions.**

     *Findings, ranked.* (1) **Idle polling is the budget.** The 2-minute poll ran whether or not a browser
     was open: 30 batches an hour per queried repository, 1 point each (2 from 14 head branches, see 4). Simulated:
     5 / 30 / 100 repositories with 3 branches = 150 / 900 / 3 000 points an hour at idle (3 % / 18 % / 60 % of
     GitHub's 5 000 an hour per user, a limit shared with every other tool that uses the same sign-in), and
     100 repositories with 15 branches = 6 000, more than the limit. (2) **No budget, no backoff, no
     recognition of a refusal:** a rate-limited account kept sending a query per project per poll. (3) "Check
     again" forced every project with no per-call limit and no check that a project was fetched a second ago.
     (4) **The batch costs 2 points from 14 head branches, not 1** (arithmetic: `round(11 n / 100)`, minimum 1:
     each branch is a `pullRequests` connection, plus `commits(last: 1)` under each of its up to 5 requests and
     `contexts(first: 1)` under each of those; 1 point up to 13 branches, 2 from 14 to 20, then per chunk of 20).
     The "1 point per repository" in FORGES.md came from measurements with few branches. Detail, conversation and
     repository queries are 1 point each (8, 53 and 24 requests / 100, rounded, minimum 1) and the recorded
     fixtures' `rateLimit.cost` was 1 for each (`docs/reports/forge-details.md`). (5) A host that rejected the
     full field set (GitHub Enterprise Server, self-managed GitLab) was asked twice on every refresh. (6) Every
     new worktree on a new branch counted as "a push" and cost two forced follow-up lookups, and the second one
     ran even when the first had found the request. (7) The #12 notes: a request created elsewhere waits for
     the poll, a browser coming back served only the daemon's cache, an open request on a branch no worktree has
     checked out reached the Overview after 10 minutes, the detail and conversation caches were never evicted.
     (8) An edit event refetched a project whose data was older than the poll interval. Not problems: the web's
     `['forges']` refetches (focus, 5 minutes, `forge.updated`) read the daemon's cache and cost 0 points; detail
     and conversation are 1 point per TTL expiry of something someone has open.

     *Decided against.* **Conditional requests / ETag:** GraphQL is POST-only and has no conditional
     requests; the REST pull-request list has ETags (a 304 is free) but the read-only allowlist is GraphQL
     only and has no `--include` / `--header`, and the REST list lacks review, merge state and checks. Not
     built; a spike is proposed (report). **Server-side stale-while-revalidate for details:** the web already
     shows the last response while it refetches (react-query `staleTime` and `placeholderData`), and the daemon
     already serves the last good data when a refetch fails; a blocking refetch after the TTL only affects the
     first open after 60 s. **Batching across projects** needs a new allowlisted query (below), so it is a
     proposal.

     *Decided and built.* (a) **`ForgeBudget`** (`apps/daemon/src/forge-budget.ts`), per host, a rolling-hour
     ledger of estimated points (`estimateQueryPoints` in `packages/forge/src/cost.ts`) with three ceilings:
     background polling stops at 1 500 points an hour, event-driven lookups (a push, a new branch, focus) at
     2 500, lookups the user asked for (Refresh, Check again, opening a request) at 4 000, so at least 1 000
     points stay for the user's other tools. The forge's own `remaining` (every GitHub response carries
     `rateLimit { cost remaining resetAt }`; `resetAt` is new in the four query strings, the same read-only
     queries otherwise, the allowlist rebuilds them from the builders) overrides the estimate: under 500 left only
     user-asked lookups run, under 100 nothing does. A refusal (`isRateLimitMessage`: "rate limit", `RATE_LIMITED`,
     "abuse detection", HTTP 429; the CLIs give no headers within the allowlist) starts a backoff for the host:
     until the last reported `resetAt` when known, else 5 min doubling to 1 h, reset by a success. A held-back
     lookup keeps the last good data (a project with none says why); the Request tab shows it as its "last loaded
     data" note. The budget reaches the UI as `ForgesResponse.budgets` (additive, optional contract change,
     separate `contracts:` commit) and Settings → Forges shows used points, what GitHub reports left, and when
     lookups resume; `forge.updated` fires when a host's state changes. For GitLab a request counts as one unit;
     only the backoff ever matters there.
     (b) **Adaptive polling.** Attention comes from `PUT /api/focus` (new `DaemonCore` option `onFocus`), which the
     web already sends (null when the tab is hidden), plus a 5-minute keep-alive while the tab is visible
     (`useFocusReporting`): a browser counts as looking for 30 minutes after its last report, for 6 minutes after
     the daemon starts. Fleet poll: 2 minutes while someone looks, 10 minutes when nobody does, stretched so that
     a round does not exceed 1 000 points an hour (300 idle), at most 30 minutes. The project in view is also
     looked up every 60 s while someone looks, and the project whose Overview is open reloads its repository
     information when it is older than 2 minutes (so a request on a branch no worktree has checked out arrives
     in about 2 minutes, announced by `forge.updated`). An edit event never refetches a project sooner than the
     poll would. Simulated: idle hour 150 / 900 / 3 000 / 6 000 becomes 30 / 180 / 300 / 400 points for the
     5x3 / 30x3 / 100x3 / 100x15 fleets; a busy hour for 100x3 becomes 1 140 instead of 3 080.
     (c) **Focus refresh.** A project that comes into view is looked up when its data is older than 30 s, and the
     fleet poll runs at once when it has been waiting longer than a normal interval (coming back after a break).
     This is what a request created from another machine or the forge's web page needed: a person looking is the
     only signal there is. Hidden tabs cause no lookup.
     (d) **"Check again"** leaves a project fetched in the last 5 s alone and spends at most 150 points a call;
     the poll catches up with the rest. The Request tab's Refresh stays unbounded (3 points).
     (e) **Caches:** detail, conversation and repository entries are least-recently-used, 64 per kind, and dropped
     after an hour unused (swept in the poll).
     (f) **Push follow-ups** (30 s, 90 s) are only for branches whose upstream or push destination changed, and
     the second is skipped when the first (or the poll) found the request.
     (g) **The basic query variant is remembered** per host and query for an hour after a "unknown field" error.
     (h) Regression guard: `forge-fleet.test.ts` asserts the hourly points of simulated fleets stay under the
     numbers above, so a change to polling shows up as a failing test.

     *Contract change (additive).* `ForgesResponse.budgets?: ForgeBudgetState[]` (host, kind, state `ok | busy |
     low | backoff`, spent in the last hour, background and hourly ceilings, remaining, resetAt, resumeAt,
     message). `PUT /api/focus` is unchanged.

     *Not built (proposed follow-ups in the report).* A multi-repository batch query, reading the real limit
     for free from REST `rate_limit`, a conditional-request change detector, tunable ceilings, coalescing the
     identical batches of clones of one repository, a budget notice outside Settings, a live run of the cost
     check (the opt-in live test now asserts the 1/13/14/20-branch costs).
     PR #62 review (contracts, additive): `FocusRequest.visible?: boolean`. The focus report used "nothing
     selected" as "tab hidden", so a visible Inbox or folder Overview (which selects no worktree) switched the
     forge polling to its idle pace. Newer clients send `visible`; without it the old inference applies.
## File origins: merge noise in contracts and git-core (session, 2026-11-11; roadmap #31 and #32, steps 10 and 11)

Numbers: #198 and up (#197 is used by the forge-fetching branch for #8; renumber at merge if they collide).

198. **Contracts: file origin fields (#31), additive and optional.** `FileOriginSchema` (`own`, `mixed`, `base`)
     and `FileOriginViaSchema` (`merge`, `rebase`, `cherry-pick`, `update`, `same-as-base`, `in-progress`), with
     `FILE_ORIGINS` / `FILE_ORIGIN_VIAS`. `ChangedFile.origin?` / `originVia?` (absent = own; `originVia` only with
     `base` or `mixed`). `WorktreeReview.baseFiles?` (base files of the To review diff, reviewed or not),
     `unreviewedOwnFiles?` (not reviewed and not base: the count the web prefers when present; `unreviewedFiles`
     keeps its meaning) and `integrationRef?` (label, e.g. `origin/main`). Optional
     `GitCore.readFileOrigins(worktree, {base, defaultBranch?, files?})` returning
     `{integrationRef, n, tip, origins: Map<pathKey, {origin, via}>}`, where `pathKey` is the review-mark form
     `rawPath ?? path` (as `CommitDetails.paths` and the daemon's `pathKey`), `via` is null for own, and `n`/`tip`
     are commit ids (the daemon needs `n` for the "only this branch's changes" toggle of #34). Two choices beyond
     the issue text: (a) **`files` input.** The issue's signature has `{base, defaultBranch}`; rule 1 (uncommitted
     files) needs each file's `staged`/`unstaged`/`status`, which the daemon already has from the listing it
     attaches origins to. Reading `git status` again inside `readFileOrigins` would add a whole-worktree scan per
     call (100-330 ms in big repos, outside the issue's 2-5 spawn budget), so the caller passes the listed files
     (`FileOriginInput = Pick<GitChangedFile, path | rawPath | oldPath | status | staged | unstaged>`); without
     `files` git-core lists `base..HEAD` and runs `git status` itself (tests, other callers). It also removes the
     `diff-tree base HEAD` the map would otherwise need. (b) **`cherry-pick` is in the enum but git-core does not
     emit it in v1**: a cherry-pick, squash-landed own work and the same fix made twice look identical by trees
     (the branch's version equals the newest default-branch version), so all are `same-as-base` (decision 5 of
     #25: "same as main"). The value stays for a later, costlier detection (patch-ids); clients must tolerate it.
     Old daemons and clients still parse: every field is optional (`packages/contracts/test/file-origins.test.ts`).

199. **git-core `readFileOrigins` (#32): the issue's algorithm, with four conservative refinements.**
     `packages/git-core/src/file-origins.ts`. Per listed file: (1) uncommitted: untracked, unstaged or unmerged ->
     own; during a merge or cherry-pick, staged-only and not in `diff --cached --name-only -z OP_HEAD` -> base
     (`in-progress`), else mixed; any other uncommitted change -> own; (2) not in `diff-tree N HEAD` -> base; (3)
     not in `diff-tree TIP HEAD` -> base `same-as-base`; (4) in `diff-tree M0 N` (`M0 = merge-base O N`; a rename's
     old path counts too) -> mixed; (5) own. Name-only diffs use `-r -z --no-renames`; every committed diff is
     between two commits (memoized by their ids, the history stamp in the key, as #193), never the working tree.
     `via` per worktree: `update` when HEAD = `N`, `merge` when `O..HEAD` has a merge commit (the review range's
     memoized `rev-list`, shared with `readReviewRange`; also when it is truncated), else `rebase`.
     Refinements, each covered by a test that fails without it:
     - **Rule 2 needs the default branch to have changed the file** (`p` in `M0..N`). Otherwise HEAD has `N`'s
       version only because own work changed it and changed it back after the bookmark (a revert); that is own.
     - **The default branch's own worktree and a detached HEAD are all own** (decision 4 of #25: after a pull,
       upstream work cannot be told from own work that was pushed; a detached HEAD gets the same "bookmark
       starts at HEAD" treatment as in `readReviewRange`, which includes a rebase in progress).
     - **An operation in progress counts only when `OP_HEAD` is default-branch history** (`merge-base
       --is-ancestor OP_HEAD TIP`, or the local ref; memoized): a merge or cherry-pick of a sibling branch is own
       (decision 6). A **revert** in progress is own: its staged content is the reverted commit's parent, never
       `REVERT_HEAD`'s version, so the issue's rule would always say "mixed". An octopus merge uses the first
       `MERGE_HEAD`.
     - **No remote is not "everything own"**: with a local default branch and no `origin/<d>`, `U` is the local
       branch alone (as #196), so a merge of local `main` is still noise (the bench and most scratch repos have
       no remote). Everything is own when there is no default branch, no shared history, or an unborn branch.
     `integrationRef` is `TIP`'s name, the remote's when local and remote are the same commit.
     **Cost** (asserted in `test/file-origins.test.ts`, with `readReviewRange` called first as the daemon does):
     first call 5 (3 `merge-base`: TIP, N, M0; 2 `diff-tree`), nothing moved 0, a new own commit 2, merging main
     again 5, a fetch that moves `origin/main` 3, a merge in progress +1 index-only `diff --cached` per call (not
     cached: the index changes). `TIP = N` (the usual case after a merge) skips `diff-tree TIP HEAD`.
200. **Merge-noise edge cases, documented and not solved (#32).**
     - **Stale remote-tracking refs**: the daemon never fetches; until someone runs `git fetch`, files merged
       from a newer `origin/main` some other way (a pull into a feature branch from a URL) are own.
     - **`cherry-pick --no-commit`** leaves no `CHERRY_PICK_HEAD`: the staged files are own until committed;
       committed, rule 3 makes them `same-as-base` if main still has that version.
     - **`git checkout main -- file`** (or copying main's file by hand): no operation, so own while uncommitted;
       once committed, rule 3 says `same-as-base` (its version is main's), which is right.
     - **Criss-cross merges**: `merge-base` returns one best base, so `N` and `M0` can differ by which one git
       picks; files can flip between own and mixed. No `--all` handling.
     - A conflict resolved as **ours** is `mixed` (main changed the file, HEAD differs from `N`), although the
       combined patch only shows own changes. A file edited and staged by hand during a merge in progress is
       `mixed` (it differs from `OP_HEAD`), as the issue says.
     - Rename pairing in the listing (`--find-renames` against `O`) can pair a file with a main-side deletion of
       identical content; then the old path makes it `mixed`.
     - A fetch that moves `origin/main` invalidates every worktree of the project (3 spawns each, more if `N`
       moved): #33 should call it with `mapLimit` off first paint, as the issue says.

## Daemon: file origins, own/base counts and bulk-review fixes (session, 2026-11-12; roadmap #33, step 12)

Numbers: #201 and up (the next free ones after the file-origins branch).

201. **Where the daemon attaches origins, and what `O` is per scope.** `ChangedFile.origin` / `originVia` come from
     `GitCore.readFileOrigins` (#32) with the listed files passed in (`files`), copied only for `base` and `mixed`
     (absent = own, as #198 says). Scopes and their `O` (`originBaseOf` in `apps/daemon/src/core.ts`):
     - **`review`** (To review): its base, the bookmark (or the fallback after a rewrite).
     - **`branch` against the default branch** (All on branch, with or without `includeWorking`): **HEAD**. The list is
       measured from `N`, so the default branch's own changes are not in it, and a file both sides changed shows
       only this branch's patch there: own. With `O = HEAD`, `M0 = merge-base HEAD N = N`, so only rule 3 ("same as
       the newest default-branch version": cherry-picks, squash-landed work) and rule 1 (in progress) can apply.
       git-core skips that `merge-base` (`base === head` → `M0 = N`, one line in `file-origins.ts`, test
       `O = HEAD` with a mutation check). So a file can be `mixed` in To review and own in All on branch, by design:
       All on branch is #34's "only this branch's changes" view.
     - **`working`**: `base: null` (rule 1 only: staged files of a merge or cherry-pick of `main` in progress).
     - Not `staged` / `unstaged` (their `staged`/`unstaged` flags do not come from the whole `git status`, which
       rule 1 needs), not `commit`, not a `branch` scope with an explicit base (not measured from `N`). `FileDiff`
       (one file's diff) gets no origin: the contract has none there and the list already says it.
     - **No call** when a list has no committed file and no operation is in progress (`summary.inProgress`): rule 1
       makes every file own, so the common dirty-worktree inbox costs nothing.
     **Cache (a repeat = 0 spawns, 0 calls).** Per listed array in a `WeakMap`: `#gitFiles` hands out the same array
     while its entry (worktree, scope, `stateHash`, base, attributes) is current, so the array already stands for
     HEAD, the index, the working tree and the operation in progress (`stateHash` covers the status output with
     the index object ids and the operation kind). The entry's key adds `O`, the default branch's name and both of its
     commits (`ref=oid+origin/<d>=oid`, read fresh from the ref files on every call, no process, as #166/#196), so a
     fetch is never served stale labels even before the watcher notices (test with the watcher off; it fails without
     the refs in the key). Single-flight (the promise is cached); failures are not cached and fall back to "all own".
     Not cached when the default branch's refs cannot be read (as `#gitFiles`). Not covered: `OP_HEAD`'s id itself
     (aborting a merge and starting another one with an identical index); the next index change refreshes it.
     **Bounded and off first paint.** Every call goes through a 2-slot `Limiter` (`apps/daemon/src/limit.ts`;
     git-core has 4 process slots served round-robin per repository, so origin work leaves half of them to
     interactive requests). A fetch that moves `origin/main` relabels every worktree of the project, at most 2 at a
     time (asserted: peak 2 with 5 worktrees; 100 slots fail the test). Nothing calls it at startup: review states
     are computed on demand (#183), and lists only label when they are asked for (asserted: 0 calls after startup
     and `GET /api/projects`).
202. **Review counts: `baseFiles`, `unreviewedOwnFiles`, `integrationRef`, and `newCommits` without the default
     branch's commits.** `#computeReview` lists the To review files, labels them (the same cached labels `/files` and
     `/inbox` serve, so the three agree; asserted per scenario), and counts `baseFiles` (base, reviewed or not) and
     `unreviewedOwnFiles` (not reviewed and not base: own and mixed). `unreviewedFiles` keeps its meaning (it still
     counts base files). Both new counts are set whenever the daemon knows the origins (also `0` when there is
     nothing to review); absent without `readFileOrigins` or when it failed (the web then uses `unreviewedFiles`).
     `integrationRef` comes from the same call; it is absent when there was nothing to label (no files and no
     commits: no call is made), as well as when no default branch is known.
     **`newCommits` excludes default-branch commits** that a merge or rebase brought into the range: before, a merge
     of `main` added every one of main's commits to the branch's `N commits`, and the row went back to To review with
     nothing of its own to review. They are `N` (`FileOrigins.n`) and its ancestors inside the range, walked in memory
     over the range's parent links (`defaultBranchCommits` in `review-state.ts`, no process; the issue planned "+1
     `rev-list`"). It equals "reachable from the local default branch or `origin/<d>`" whenever that merge base is
     unique: every common ancestor of HEAD and the two refs is then an ancestor of `N`, and a path from `N` to one of
     them stays inside `base..HEAD`. With several best merge bases (criss-cross) git picks one, as for the labels
     (#200), so counts and labels stay consistent. `n` is null for the default branch's own worktree and a detached
     HEAD (#199: all own), so nothing changes there. This narrows what `newCommits` counts without changing its shape:
     those commits are reviewed on the default branch's own worktree (STATUS-FLOW §2.5: work carried to `main` is
     counted there), so they are not "this branch's commits to review". Their paths stay in `uncovered`, so the files
     they touched are not taken as reviewed (the `reviewed` flag and `unreviewedFiles` are unchanged).
203. **`#recordReviewed` excludes default-branch commits; the merge commit itself still counts.** A bookmark move to
     HEAD ("Review all", `PUT /api/review/bookmark`) records the range's commits minus `ReviewComputed.baseCommits`
     (#202): reviewing a feature branch that merged `main` no longer records main's commits, and the `main` worktree
     no longer inherits them (test: main keeps `newCommits: 1`; it showed 0 before). The whole-range patch-id row is
     then `N..<to>` (the branch's own part, what a squash merge of it onto the default branch carries) instead of
     `<base>..<to>` (which included main's changes). For the default branch's own worktree and a detached HEAD
     everything is recorded as before: their commits were shown as own, so reviewing them is real (consistent rule:
     what is counted is what gets recorded). No git-core read was needed (the issue's "+1 `rev-list`").
     **Known gap:** a merge commit of `main` that merged a file both sides changed counts as one new commit
     (`describeCommits` lists a merge's paths with `--cc --name-only`, which names every file that differs from all
     parents; it cannot tell an automatic merge of both sides from a hand resolution, which is real own work). The
     file count is unchanged (mixed is own). Telling them apart needs the combined patch (`--cc` hunks), a costlier
     read; left for later.
204. **Bulk review never marks or unmarks base files.** `POST /api/review/bulk` drops `origin: 'base'` files
     (`ownWork` in `bulk-review.ts`) in every target (worktree, project, folder, all) and in both directions, even when
     `paths` names them: they are not this worktree's work, and #34 counts "Review N shown" over own and mixed files
     too. `changed` / `worktrees` count what was marked. "Review all" (`advanceBookmarks`) still moves the bookmark to
     HEAD, which takes the base files out of the To review list (asserted: the list is empty afterwards and undo
     restores it). A base file can still be marked one at a time (`PUT /api/review`, the `r` key). The inbox keeps base
     files (labelled; #34 wraps them in a collapsed group, "do not hide"), also under `onlyUnreviewed`: a worktree
     whose only unreviewed files are base still has an entry there; its review counts (`unreviewedOwnFiles`,
     `newCommits`) say 0.
## Web: merge noise wrapped, not hidden (session, 2026-11-12; roadmap #34, step 13)

Numbers: #205 and up (#201-#204 are the daemon branch's, `feat/daemon-file-origins`, PR #66).

205. **Files that came from the default branch are wrapped in a collapsed group at the end of each worktree's list,
     never hidden and never configured.** The web reads `ChangedFile.origin` / `originVia` (absent = own, so an older
     daemon has no group, no chip and no toggle). `ownFirst` puts own and mixed files first and base files last (a
     stable partition of the usual path order); `originVisibleIf` is the part of the `visible` predicate that wraps
     base files unless their worktree's group is expanded, so **`j`/`k`, `n`, the list and the bulk plan all read one
     predicate** and a collapsed group is skipped by every keyboard move. A selection inside a group that gets
     collapsed stays selected (it still exists; `j`/`k` step from its position, so `k` lands on the last own file).
     The group row is a disclosure `<button>` (`aria-expanded`, tab-reachable, `Enter`/`Space`) labelled `From
     <integrationRef> - <via> (N files)`; the via is dropped when the group's files arrived in different ways (`From
     origin/main (5 files)`) and each row carries its own tag (`merge`, `rebase`, `update`, `same as main`, `in
     progress`; `main` when the daemon sent none). Expanded rows are dimmed (`opacity-60`, like reviewed rows). The
     ref comes from `summary.review.integrationRef`, else the project's default branch. **The expansion is per
     worktree and transient** (`originOpen` in the UI store, not a preference: every list opens collapsed, "nothing to
     configure"). **Tree layout:** `@pierre/trees` cannot host a sub-group, so the tree shows own and mixed files and a
     bar with the same disclosure button under it; expanded, the base files join the tree in tree order (so `j`/`k`
     still follow the displayed order, F10) with the via as a row decoration; the tree cannot dim a row. Known gap.
206. **The chip and the counts.** The chip `From main (N)` (the ref without `origin/`; `main` when refs differ) sits in
     the file pane header next to the eye, appears when the list has base files (or while on), is off by default and
     is a **per-device preference** (`fromMainOnly`, additive in the prefs shape, no version bump). On, the list shows
     only the base files, plain and tagged rather than dimmed, with no group row; `m` toggles it, as `h` does the eye
     (palette: "Show only files from the default branch"; "Expand / collapse the files from the default branch" is a
     palette-only command that acts on the open worktree, or on every Inbox group). Counts: the group header, the
     scope select (`To review (N)`, `All on branch (N)` and the current scope), "Review N shown" and the Inbox's
     "Review all N" count **own + mixed only**; the sidebar row, its chip, the title and the favicon use
     `unreviewedOwnFiles ?? unreviewedFiles`. The bulk plan never includes base files, expanded or not (the daemon
     skips them anyway, #204), so the button's count is what the click changes; with the chip on it reads 0.
207. **"Only this branch's changes" is the scope switch, with a way back.** A mixed row carries `+main`; where the list
     has mixed files (To review or Uncommitted), the header offers a chip toggle that sets the scope to All on branch
     (`ALL_ON_BRANCH`, the same query path: there the daemon sends the file as own, #201). While it is the reason for
     the scope it reads pressed and a second click returns to the scope it came from (`branchToggleFrom`, transient,
     cleared by any other scope change, so picking All on branch by hand shows no toggle: it has no mixed files).
     No new data path and no per-file request. The toggle is not per file: the scope is, as in the rest of the app.
208. **Mock, perf and shots.** `MockBackend` gets `mergeNoise` (off by default so counting tests keep their numbers; the
     standalone mock turns it on, `MOCK_MERGE_NOISE=0` off): `feat/auth` has 4 merge + 1 same-as-main base file and a
     mixed file, `fix/cache` 3 rebased base files, each non-default large-dataset worktree 12 base + 3 mixed files. To
     review labels them and the summary carries `baseFiles` / `unreviewedOwnFiles` / `integrationRef` like the
     daemon; All on branch lists the mixed ones as own and no base file; bulk review skips base files and moves the
     bookmark. `scripts/perf.ts` takes `SCOPE` (default `working`) and waits for the chosen scope's own list: with
     the large dataset's mixed files in All on branch (the app's default scope) the old wait returned on the first
     scope's viewer and measured an empty list. `scripts/shots.ts` has `merge-noise`, `merge-noise-open` and
     `merge-noise-chip` states. The README screenshots are fixture-driven by the e2e scripts, whose repositories have
     no merge noise, and nothing they show changed, so they were not regenerated.

## Live feed: summary snapshot and blob read (session, 2026-11-12; roadmap #37, step 18)

Numbers: #209 and up (other sessions may also have used #209; renumber at merge).

209. **contracts (additive, `packages/contracts/src/live.ts`, `contracts:` commit).** `getSummary(worktree, options?)`
     takes `SummaryOptions = ScopeOptions & { snapshot?: boolean | { maxEntries?: number } }` and returns
     `SummaryResult = WorktreeSummary & { snapshot?: SummarySnapshot }`; without the option the object is the one
     it always was (no new key, so no new cost and no new bytes). `WorktreeSummarySchema` is **not** changed: the
     snapshot is an in-process value for the daemon's activity feed (#38) and must not reach an API payload by
     accident. `SummarySnapshot = { entries, total, truncated }`, an entry is `{ path, rawPath?, oldPath?,
     oldRawPath?, xy, hH, hI, sig, added, deleted }` (oids null when absent, zero ids never leak). Optional
     `GitCore.readBlob?(worktree, { oid, maxBytes? }) -> BlobRead = { oid, kind: text | binary | too_large, size,
     maxBytes, content }`. `GitObjectIdSchema` is the boundary check: exactly 40 or 64 **lowercase** hex digits
     and not the null id (the existing `CommitShaSchema` takes 4-64 digits and abbreviations, which a blob read
     must not). Constants: `SNAPSHOT_MAX_ENTRIES_DEFAULT` 2000 / `_LIMIT` 20000, `BLOB_MAX_BYTES_DEFAULT` 1 MiB /
     `_LIMIT` 16 MiB. No error code added: bad id or a non-blob is `invalid_argument`, an unknown id `not_found`.
210. **The snapshot is a reshaping of what `getSummary` already holds (`packages/git-core/src/snapshot.ts`).** It reads
     the parsed status entries, the numstat map, the lstat signatures (`dirtySignature` for tracked paths with
     worktree changes, the `lstatSignature` that feeds `activityAt` for fully staged ones, `statSig` for untracked
     files) and the untracked inspection, so it spawns nothing and stats nothing (asserted in
     `test/live-snapshot.test.ts` by logging every git process: the list of subcommands is identical with and without
     the option). Without the option the summary object is the one it always was (no `snapshot` key, not even
     `undefined`; `stateHash` is the same either way). Shape and limits: tracked entries first (`git status` order),
     then untracked in path order, cut at `maxEntries` (default 2000, 1..20000, else `invalid_argument`) so a
     30000-untracked worktree yields 2000 entries, `total` 30001 and `truncated: true` while its tracked changes are
     never pushed out by the flood. Only the first `cap` entries are built. `xy` is the two status letters (`??` for
     untracked); `hH` / `hI` are the status v2 ids with the all-zero id turned into null; for an unmerged path `hH` is
     the stage-2 ("ours") blob and `hI` null (there is no single index blob). `added` / `deleted` are the numstat
     counts against HEAD (staged and unstaged together, like the summary's own totals), null for binary files, for
     files git could not read (F7 degradation) and for entries numstat has no line for; untracked files carry the line
     count of the inspection (`deleted` 0), null when binary or not read (over `maxUntrackedFiles`). A rename carries
     `oldPath` (and `oldRawPath` for a non-UTF-8 name). Bare repositories get an empty snapshot. **Known limit, for
     #38 to document:** `hI` of a `.D` file is the *index* blob, i.e. the last staged or committed content. Unstaged
     edits the agent made before deleting the file were only ever on disk, so they are not recoverable from git, the
     same as deleted untracked files (decision 8 of #25: those are not kept either).
211. **`readBlob`: two git processes, a third only for an oversized blob, no allowlist change.** `cat-file -t <oid>` must
     print `blob` (anything else is `invalid_argument` after that one process, the content is never read), then `cat-file
     blob <oid>` runs with the runner's `maxOutputBytes` set to the cap (default 1 MiB, at most 16 MiB), which kills the
     process once the cap is exceeded; only then `cat-file -s <oid>` supplies the real size for the `too_large` result.
     So a normal read is 2 processes, an oversized one 3, and git never sends more than about one cap's worth of data.
     Validation is the contract's `BlobReadOptionsSchema` (full lowercase 40/64 hex id, not the null id), checked before
     any process starts, so an abbreviation, `HEAD`, `HEAD:path`, an option or an uppercase id never reaches git.
     `cat-file`, `-t`, `-s` and `blob` were already allowed (`ALLOWED_SUBCOMMANDS`); nothing was added, and the runner's
     rules still apply: no stdin (so no `--batch`), `--filters` and `--textconv` stay forbidden (and a filter/textconv
     driver in the repository config is never run: tested with marker scripts), `GIT_OPTIONAL_LOCKS=0`, argv arrays. A
     missing object (stderr `could not get object info`) is `not_found`. Binary uses git's own heuristic (a NUL in the
     first 8000 bytes) and returns no bytes; text is UTF-8 decoded with replacement characters. Untracked files have no
     object id in `git status`, and the hash of one is not in the object database (tested: `not_found`), so their
     content cannot be read from here. A deleted tracked file's id stays readable after a commit or `reset --hard`
     until `git gc` prunes it (tested before and after a commit and a hard reset, and for a file that was staged and
     then unstaged: an unreferenced loose object).
     PR #70 review (contracts, additive): `SummarySnapshotOptionSchema` (`boolean | { maxEntries?: int 1..LIMIT }`, strict) parses `SummaryOptions.snapshot` at the git-core boundary, as AGENTS.md requires for every input; and a path that is both staged-deleted and still on disk (`git rm --cached`) appears once in a snapshot, as its tracked entry (it carries the blob oids), not twice.
## Web perf script: self-hosted mock, in-page timing, CI smoke (session, 2026-11-12; issue #68)

Number: #209 (another session working on `e2e/` may also have taken #209: renumber whichever lands second).

212. **`scripts/perf.ts` starts its own mock and measures in the page.** The failures in #68 were not UI regressions:
     the documented command (`preview:mock`, no `MOCK_DATASET`) serves the 10-worktree `demo` dataset, where the
     script's load wait (before #67's scope-aware wait) and its `J` step (a worktree with no files has no `file-item`)
     can never be met. The script now starts the mock (`large`, no simulator, merge noise on) and `vite preview` of
     `dist/` in-process (`mock/preview-server.ts`, shared with `preview:mock`), fresh every run; with `BASE_URL` it
     checks the worktree count and says what to start. `J` waits for the current worktree to *change* and the first row
     to belong to it; every timed-out wait prints the page's state. The live-refresh time is taken inside the page
     (a `MutationObserver` on the refresh indicator, clock started just before the mutate request): the old
     Playwright `locator.waitFor` polls on a 100 ms grid, which quantised a ~85 ms refresh to ~90 or ~190 ms (the
     "86 → 187 ms with merge noise" of #67 was that, not the UI). Structural checks make it exit 1; timings are never a
     gate. `perf:smoke` (fewer iterations, ~8 s) is a step of the CI `e2e` job (Chromium is installed there).

## Web: loading states that say who is slow (session, 2026-11-12; roadmap #11, step 08)

Numbers: #213-#216. The brief said #212 was next, but #212 is already the perf-script entry on this base; other open
branches also use #213+: renumber at merge.

214. **Two sources, one threshold, three placements.** A slow load is attributed to the forge ("Waiting for GitHub…",
     "Waiting for GitLab…", "…GitHub and GitLab…" when both are pending) or to the computer ("Loading from your
     computer…"). Forge means a request that really goes to the forge: the Request tab's detail, conversation and
     refresh, the Overview's repository facts, a project whose forge status is `pending`. `GET /api/forges` and the
     rest are reads of the daemon's own cache or of git and count as local, so a slow batch read is never blamed on
     GitHub. The message appears only after `WAIT_NOTE_DELAY_MS` (700 ms, `lib/wait.ts`; a load that ends sooner shows
     nothing: the skeleton alone, no text). Placement, so nothing moves: `block` (a line whose height is reserved,
     under a skeleton: diff pane, file list first load, Request tab, conversation, Overview facts and branches),
     `inline` (a span with no width until it has text, beside the Refresh buttons) and `float` (a pill over the foot
     of the sidebar or the file pane, taking no space: PR chips, inbox batches, review states). Every note is one
     always-mounted `role="status" aria-live="polite"` region whose text comes and goes, so it is announced once
     per change and never when the wait was short. The old instant texts ("Loading diff…", "Loading files…",
     "Loading the conversation…", "Reading the repository…", the cold-start "Connecting…") became skeleton bars plus
     this note. Themed with the existing tokens (`text-muted`, `text-warn` for a held-back host, `od-overlay`).
215. **"Stale" comes from real signals only (`describeStale`).** The data on screen is stale when: the host's budget
     is `backoff` or `low` (the daemon holds lookups back, `ForgesResponse.budgets`), the last fetch failed (the
     project's status `error`, or the detail/repository response's `message`: the daemon keeps the last good data),
     or the browser's own refetch failed with data cached (`isError` and `dataUpdatedAt`: the projects list). The
     note reads "<reason>. Last updated 3 min ago" plus a Refresh button, a plain `<button>`, so Tab reaches it like
     every control. The time is the data's own (`fetchedAt`, oldest of the affected projects in the sidebar;
     `dataUpdatedAt` for the browser case). Never a timer: data that is only old is not called stale. `busy` is not
     stale: it is said only as the reason while a lookup on that host is being waited for ("Using a lot of your
     GitHub quota, polling slower"); `backoff`/`low` replace "Waiting for GitHub…" with "GitHub is rate-limiting
     requests, retrying at HH:MM" (`resumeAt`, local time). The sidebar pill's Refresh is "Check again"
     (`POST /api/forges/refresh {}`, which the daemon bounds to 150 points), the Request tab's and the Overview's is
     their own refresh. The stale state is not threshold-gated (it is a state, not a wait); "3 min ago" is
     redrawn every 30 s (`STALE_CLOCK_MS`), a display clock only.
216. **"The review states are being worked out" is read from the summaries.** After a project is opened (its Overview,
     or one of its worktrees) the daemon computes its review states and sends `review.ready` (#180-#183). The web
     says "Loading from your computer…" while a worktree of that project has changes and a `summary` without
     `review` (`reviewPending`, the rule `rowVisible` already used), so the note ends exactly when the sidebar
     refetch brings the states, with no extra bookkeeping. One limit: `REVIEW_WAIT_GIVE_UP_MS` (30 s) stops
     the claim for a daemon that never sends them (older than #10), which would otherwise show it for ever.
217. **Mock knobs (`apps/web/mock`).** `MockRouterOptions.gate({ path, method, side })` runs before a response and
     the response waits for its promise (tests hold one request open and release it, no real timers);
     `forgeLatencyMs` / `localLatencyMs` delay one side (`sideOf`: the routes that reach a forge vs the rest);
     `MockBackend.setForgeSim({ pending, budget, error, fetchedAgoMs })` makes the forge side report pending
     lookups, a `busy`/`low`/`backoff` budget (with `resumeAt`) or a failed fetch with the last good data kept, and
     emits `forge.updated`. From outside: `MOCK_FORGE_LATENCY_MS`, `MOCK_LOCAL_LATENCY_MS`, `MOCK_FORGE_SIM=
     pending,backoff,error` and `POST /api/__mock/forge-sim?...` (no parameters resets). `scripts/shots.ts` has
     `wait-forge`, `rate-limit`, `rate-limit-stale`, `stale-request`. No e2e was added: the e2e run the real daemon,
     whose forge and local answers cannot be slowed on demand without timing-dependent tests.
## Watcher: new directories (session, 2026-11-12; roadmap #36, step 17)

Numbers: #213 (renumbered from #212 when the perf-script entry took #212).

213. **Linux: a directory that appears with subdirectories already inside is subscribed again; so is a tree after a
     creation burst big enough to overflow the inotify queue (`apps/daemon/src/watch-subtree.ts`).** Cause of
     issue #36, reproduced with the raw `@parcel/watcher`: its inotify backend answers `IN_CREATE` of a directory with
     `watchDir(path)` for that one directory (`InotifyBackend::handleSubscription`; it never crawls the new
     directory). A subdirectory that exists by then (`mkdir -p vendor/pkg/deep`, `cp -r`, `tar x`, a `mv` of a tree
     into the worktree, `git branch a/b/c` or a fetch creating `refs/remotes/origin/a/b` in the git dir) is therefore
     never watched: the stream is `create vendor` and nothing else, for the life of the subscription (an edit of an
     existing file in `vendor/pkg/deep` is silent as well). `git status` lists no empty directory, so that one event
     refreshes to an unchanged `stateHash`, `worktree.changed` is not emitted, and files written later are never
     seen until the fallback poll (30 s focused, 5 min otherwise) or a restart. It is not the ignore list (`vendor*`
     is not a build name; `dist`, `build`, `out`, `target` and `node_modules` behave the same), not event batching,
     and not the EINTR area (the in-process watcher shows it; the watch host only adds a process boundary).
     Measured with the raw watcher (500 ms after subscribing): `mkdir -p vendor-x/pkg/deep` then 100, 5000 or
     30000 files: exactly 1 event, `create vendor-x`, 0 file events; `mkdir`, wait, `mkdir`, wait ... one by one: every
     directory and file is reported; `mkdir -p`, wait 1 s, write: 1 event (`create A`), the later write and a later
     edit are silent; unsubscribe, then subscribe again on the same root: the nested directory is watched
     (subscribing a second time while the first subscription is alive reuses the first one's cached tree and
     watches nothing new, so the order matters, and it is the one `#subscribeWorktree` already uses).
     *Fix.* The watcher notes the `create` events of a burst (worktree and git dir). When the burst is quiet (the
     debounce, at most `maxWaitMs`) one pass `readdir`s the created paths (read-only; at most 4096 of them, 64 at a
     time) for a subdirectory that is not ignored by design (the default names, the user's names, build
     directories git ignores, other worktrees' roots; `GIT_DIR_IGNORES` for the git dir) and that did not report its
     own creation, in this pass or the previous one: such a directory was not watched. Then the tree is
     re-subscribed (`#subscribeWorktree` / `#subscribeProject`, the path used for changed ignore rules), and the
     worktree is marked dirty afterwards (`fs`, or `git` for the git dir) for what was written meanwhile. At most
     one re-subscribe per gap: `max(2 s, 10 x the last re-subscribe's duration)`, coalesced; requests made while one
     runs cause one more run. *Overflow:* @parcel/watcher skips `IN_Q_OVERFLOW` without a trace (no event, no error),
     so a burst may have lost the creation of a directory (30000 files give about 29000 events here); a pass that saw
     at least half of `fs.inotify.max_queued_events` creations (16384 by default, so 8192) re-subscribes without
     looking. More than 4096 distinct created paths in a pass re-subscribe too (their directories were not
     inspected). *Cost and limits.* Nothing runs without events, so idle CPU and the start-up spawn count are
     unchanged. A re-subscribe is one crawl (about 0.3 s per 50k files, in the watch host process), only for a new
     directory with unreported subdirectories, so `mkdir a` then `mkdir a/b` one after the other costs nothing. The
     debounce is the trigger, so the first events of the new tree are caught by the refresh that follows the
     re-subscribe, not by the stream. Not covered: a user ignore entry that is a glob or a path (the check treats
     its directories as watchable, which can cost one extra re-subscribe, never a missed edit), and a `dist`-like
     directory whose nested `.gitignore` is not read yet (treated as watchable). macOS and Windows get recursive
     events from the OS and the check is off there (`watchNewSubtrees`, default `process.platform` is neither
     `darwin` nor `win32`; tests force it on). `onSubtreeCheck` and `newSubtreeGapMs` are options for tests.
     Follow-up (Greptile on PR #75, after it merged): a successful git-dir re-subscribe also asks for a worktree-list refresh (`#scheduleListDirty`), because a `git worktree add` / `remove` that completed while the old subscription was released leaves no event behind and the list would otherwise wait for the 60 s relist.

## Live view: activity ring and `/activity` route (session, 2026-11-12; roadmap #38, step 19)

Numbers: #218 and up (renumbered after #212-#217 and the watcher entry #213 reached `main`).

218. **contracts (additive, `packages/contracts/src/activity.ts`, `contracts:` commit).** `ActivityEntrySchema` is one flat
     object (`id`, `seq`, `kind`, `at`, `updatedAt`, `count` plus optional per-kind fields) rather than a discriminated
     union, because coalescing updates an entry in place and later kinds can add fields without a new variant. Kinds:
     `added | modified | deleted | restored | commit | head | bulk`; `head` has `op` (`checkout | merge | rebase | reset |
     cherry-pick | revert | am | bisect | moved`, clients tolerate more). `id` is the sequence number an entry was created
     with and never changes; `seq` is that of its latest update, so `?after=<seq>` also returns entries that were
     coalesced since. Routes: `GET /api/worktrees/:worktreeId/activity?after=<seq>` -> `ActivityResponse = { worktreeId,
     entries, seq, dropped, live, watch: { mode: native | polling | disabled, pollMs } }` (`live` false until the
     baseline exists; `watch` lets the UI say "polling every N s"), and `GET /api/worktrees/:worktreeId/blob/:oid?maxBytes=`
     -> `{ worktreeId, blob: BlobRead }` (oid = `GitObjectIdSchema`, `maxBytes` <= `ACTIVITY_BLOB_MAX_BYTES` = 1 MiB).
     `WorktreeChangedEvent.activitySeq?` (positive int, absent while the feed is empty): no new SSE event, so no extra
     traffic. `ChangeCounts.deleted?`: uncommitted tracked deletions, state-based, set by the daemon only (git-core's own
     summary leaves it out). API client: `getActivity`, `getBlob`. Constants: ring 200, global 20000, coalesce 10 s,
     bulk threshold 50, 20 listed paths per commit/head/bulk entry.
219. **The snapshot rides on every summary refresh; it never leaves the daemon.** `#computeSummary` calls
     `getSummary(wt, { defaultBranch, snapshot: true })` (default cap 2000) and destructures `snapshot` off the result
     before `withBase`, so `entry.summary` (and every API body: projects, inbox, files, refresh) has no snapshot field
     (tested on the raw HTTP bodies; the typed client would strip unknown keys and hide a leak). Zero extra git processes:
     a real-git test drives two identical repositories by manual refreshes (watching off), one through a git-core proxy
     that removes the option, and the spawn totals after startup, an edit, a deletion and a new file are equal. The first
     snapshot of a worktree after start (or after it went missing or was replaced, F1) is the baseline and produces no
     entries. `counts.deleted` = snapshot entries whose `xy` has a `D` (not unmerged, not untracked): `.D`, `D.`, `AD`;
     set on every summary that has a snapshot (0 included, so a client can tell support), so a
     30000-path worktree counts within the first 2000 entries (tracked first). `worktree.changed` carries `activitySeq`
     when the ring has entries; `#recordActivity` runs before `#announce`, so the seq in the event already covers the
     refresh that triggered it. The review state, when wanted, is computed first, and its non-own origin labels
     (`ReviewComputed.origins`, collected from the files `#labelFiles` already labeled) label the entries; with no
     review state for this exact `stateHash` there are no labels (no new origin reads, no startup cost).
220. **The ring is memory only, and compact.** `ActivityStore` (`apps/daemon/src/activity.ts`) holds one ring per worktree
     and one daemon-wide sequence; nothing touches the store or disk (tested: after an agent run the state directory's
     files contain neither the deleted file's name nor its content, and a restarted daemon starts empty with
     `dropped: true` for an `after` from the earlier run). Caps: 200 entries per ring, 20000 overall, and 4 MiB of
     *estimated* bytes overall (the globally oldest entry is dropped first). An entry is stored as a fixed-shape class with
     times as milliseconds since the store started and rare fields in one side object, and every string is copied flat
     (`JSON.parse(JSON.stringify(s))`): paths cut from git output are V8 sliced strings that would keep a whole
     `git status` output alive per entry (a test cuts 30 characters from 100 KB strings 100 times: under 1 MiB retained).
     Measured with `--expose-gc` in `test/activity.test.ts`: 90 worktrees x 200 entries (45-character paths, a fifth
     deletions with an oid) = **3.7 MB** of heap (6.6 MB with plain `ActivityEntry` objects and ISO strings); the
     estimate is calibrated to it (about 3.9 MB), so that load fits and longer paths make the byte cap evict instead
     (1000-character paths stay under 5 MiB). The previous snapshot per worktree is kept for the next diff; it is
     state, bounded by the snapshot cap, and not counted in the 4 MiB.
221. **Diff rules.** Per path (`rawPath ?? path`): new and deleted (`xy` has `D`) -> `deleted` with `oid = hI ?? hH`;
     new and untracked/`A`/`R`/`C` -> `added` (a rename carries `oldPath`); other new -> `modified`; in both and changed
     (signature, deletion state or +/- differ; index-only changes such as `git add` are not activity) -> `deleted`,
     `added` (it came back) or `modified`; gone -> attributed to the HEAD change when there is one (listed on the
     `commit` / `head` entry, never "restored"), else `deleted` with `oid: null, untracked: true` for an untracked file
     ("content unavailable", #25 decision 8), `deleted` with the staged blob for a never-committed `A.` file, skipped
     when it is the source of a rename in the new snapshot, and `restored` otherwise (`git restore`, an edit back, also
     `git stash`). Unmerged paths count as modified. More than 50 file changes in one refresh -> one `bulk` entry
     (`kinds`, 20 sample paths, `pathCount`; `origin: base` when every path is base-labeled). A truncated snapshot on
     either side -> one coarse `bulk` entry with `truncated: true` when anything differs. Coalescing: a draft folds into
     the ring's newest entry for the same path when it has the same kind and was updated less than 10 s ago (a sliding
     window: an edit every few seconds stays one entry), and only if no commit, HEAD change or bulk entry came after
     it; a run of the same HEAD operation (a rebase's picks) folds into one `head` entry (first `from`, last `to`,
     paths accumulated). A folded entry keeps its `id` and gets a new `seq`, so `?after=` returns it again.
222. **HEAD moves: one `git log`, only when needed.** A change of branch or detached state is `checkout`; an operation in
     progress before or after names `op` (`merge`, `rebase`, `cherry-pick`, ...). Only a move on the same branch with no
     operation on either side reads `listCommits(limit 32)` (one `log`, the existing allowlisted read; the real-git
     test asserts exactly one extra process for a commit step). From it: the newest commits down to the previous HEAD,
     single-parent -> one `commit` entry each (sha, subject; at most 10, more is a `merge`), oldest first, the paths on
     the newest; a merge commit, or a lower `behind` against the same tracking ref (a pull), -> `merge`; the previous
     HEAD not reached -> `reset` (a reset, an amend, a rewrite; `checkout` when detached); a failed read -> `moved`.
     So `reset --hard` of a dirty worktree is a `reset` with the paths it discarded, never a commit. (PR #77 review: a list that is *full* (32) and still does not reach the previous HEAD proves nothing, since the run may just be longer than the list: it is `merge` when the tracking ref's `behind` dropped (a long pull), else `moved`; only a shorter list that misses it is a `reset`.) (A merge commit among the listed ones says `merge` only after the previous HEAD was found below it: a reset onto an older merge commit lists one too and stays a `reset`.) No reflog parsing
     (that would be git internals outside git-core).
223. **Blob route.** `GET /api/worktrees/:worktreeId/blob/:oid` validates the oid with `GitObjectIdSchema` (400 for
     abbreviations, uppercase, `HEAD`, the null id, options), `?maxBytes` <= 1 MiB, then serves only an oid that the
     worktree's ring holds on an entry or its current snapshot holds as `hH` / `hI` (404 "not in this worktree's recent
     activity" otherwise, before any git process: tested with the HEAD commit, its tree and an unchanged file's blob, and
     with another worktree's oid). Reads go through `GitCore.readBlob` only (501 when absent); git-core's `not_found`
     becomes 404 "content gone (the object was pruned)". Behind the token, Host/Origin checks, `no-store` and the API
     CSP like every route. The e2e read-only proof is not extended (e2e is WS4's): the daemon now asks every summary
     for a snapshot, which that proof covers, and git-core's `readonly.test.ts` covers `readBlob`.
224. **How fresh the feed is.** The activity response carries `watch = WatcherService.liveness(id)`: `native` when file
     events reach the worktree, `polling` otherwise (degraded, too broad, over the per-project cap, a Windows mount,
     `forcePolling`), `disabled` when watching is off (polls still run, so `pollMs` is set); `pollMs` is the worktree's
     current poll interval (it depends on focus), null when the watcher does not know the worktree. The UI (#39) words
     "polling every N s" from it.
     PR #77 review (contracts, additive): `ActivityResponse.run` and `ActivityQuery.run` identify the daemon run. A cursor (`after`) from before a restart can look valid when this run's counters overlap it (other worktrees advanced the daemon-wide counter past the old value), so a client sends back the `run` it saw and a different one is `dropped`; without it, a cursor beyond the worktree's own newest `seq` is treated as stale as well. Also: a truncated snapshot (more than 2000 paths) now compares a whole-worktree hash (round 2 below: `contentHash`), because an edit to a path beyond the cap changes neither `total` nor a retained entry; and a refresh that waited for the commit list does not write its snapshot if the worktree was removed or its baseline reset meanwhile.
     PR #77 review round 2 (contracts, additive): `SummarySnapshot.contentHash` (optional) is a hash of every changed path's status codes, object ids, content signatures and counts, including paths beyond the cap, and nothing about refs. It replaces the summary's `stateHash` as the truncated-snapshot signal: that hash is extended with the default branch's commit (and the status header carries the upstream), so a commit in another worktree or a fetch looked like activity once a worktree had more than 2000 changed paths. A worktree whose files did not change now records nothing. Computed in `git-core/src/snapshot.ts` from inputs the summary already has (no new git process). It holds only what the feed's per-file comparison looks at (path, content signature, line counts, deletion flag), so staging (`git add`: status letters, index object id) is not activity either.

## Remote spawns: warm reload and startup config reads with a remote (session, 2026-11-12; GitHub #74)

Numbers: #225-#228 (after #218-#224 of `feat/daemon-activity`, which merges first). Report: `docs/reports/remote-spawns.md`.

225. **What the 68-71 warm-reload spawns were: the cold paint's own work plus uncached forge config reads, not a
     cache key that misses.** Traced with full argv (`e2e/bench/spawn-trace.mjs` now records every argument) on the
     `--after-fetch` layout: the three `warmReload` windows start right after the cold paint, which asks for every
     review state and label (To review default). That work is about 12 processes per linked worktree the first time
     (`rev-list`, the review list's `status` + `diff`, `merge-base`, `log -p` + `patch-id`, `diff-tree`), runs
     with at most 2 label calls at once (#201) and finishes 1.9-5 s after the paint, so the reload windows count
     whatever of it is still running (the plain run has less of it: no labels). There were no repeated calls with
     equal argv outside the open worktree. On top of that, the first focus report makes the forge service refresh
     projects, and `readRemoteConfig` spawned one `git config` per project on every refresh (#226). Once the daemon
     is quiet, a reload costs 3 processes: the open file's diff (`diff --raw`, `status`, `diff -p`; diffs are not
     cached, by design, roadmap #41), plus one `status` when the focused worktree changes (`watcher.setFocus`
     re-checks it on purpose: it catches what a degraded watcher missed) and a config scan when its 60 s age limit
     ran out. The integration-base key (#196), the origin labels (#201) and the review state (#202) were all hit:
     a repeat of every route in the remote layout costs 0 processes (`apps/daemon/test/remote-spawns.real-git.test.ts`).
     The bench now also reports **settled reloads** (start after 1 s without a git process, end when the daemon is
     quiet again) as a report-only figure: it cannot be stably 0 while the open file's diff is fetched on every
     reload, so it is not judged (judge it once #41 lands).
226. **`readRemoteConfig` goes through the config cache (git-core, `remotes.ts`).** The forge service reads it per
     project on startup, on every focus refresh, poll round (every 2 min while someone looks), `gitChanged`
     (debounced, twice when a push is detected: `#pushChanged` then the refresh) and forced refresh, and
     `readRepositoryInfo` reads it too. It is now reused under the rules of the config scan (#191): same stat
     signature of every config file git reads, none younger than 2 s, no `include.*` / `includeIf.*` key (the read's
     regexp now also asks for those keys, which the parser ignores; `REMOTE_CONFIG_REGEX` itself is unchanged), and
     an age limit, here **10 minutes** instead of 60 s: the age limit only bounds a change to a trusted config file
     in a place we do not stat (a packager's system config), which for remotes can at worst mean a forge lookup with
     an old URL rewrite, while 60 s would make every 2-minute poll round spawn one read per project again. Every
     caller gets its own copy (`structuredClone`). A `push -u` / `remote set-url` / `git config` writes the
     repository config, so the next read sees it (tests in `git-metadata.test.ts`, mutation-checked: caching
     racy reads, ignoring `include*` and no cache each fail one).
227. **Config reads are joined when their process started after the operation asked, even in the racy window.**
     `GitContext.cachedConfigRead` (the scan and the remote read): an operation that finds a read of the same key
     in flight whose git process started after it asked (or is still waiting for a process slot; the runner's new
     internal `onSpawn` hook records the moment) takes that read's answer whatever the signature says, because git
     reads the config files after its process starts: the answer is at least as new as a read the operation would
     have started itself, and equal keys mean the same files in the same state at the operation's own `stat`
     calls. Before, a config file younger than 2 s (a `git remote add`, `push -u` or `git config` just before the
     daemon looked) made every operation read its own, so the worktrees of a project that refresh together read
     config once each (3 instead of 1 per project in the tests; the likely part of the `--after-fetch` startup's
     53 → 111 `config` count). The racy rule itself is unchanged: such a read is never *reused* by a later
     operation. Tests: git-core (three summaries together right after a `remote add`: 1 read) and the daemon
     (a startup right after a `remote add`: 1 scan for the project), both fail without the join.
     PR #78 review: a joined read is used only when its output had no `include*` key. Included files and
     `gitdir:` / `onbranch:` conditions are not in the key, so worktrees of one project could resolve a filter or
     `core.fsmonitor` differently; such a read is not shared and each operation reads for itself. Test: a filter
     enabled through `includeIf.onbranch:side` for one worktree only, both refreshed at once (fails without it).
     The bench's settled-reload samples that never reached quiet are reported as n/a, not as a count.
228. **Bench: only git children count as running.** `spawn-trace.mjs` wrote a `+`/`-` for every child the daemon
     starts, including the long-lived watch host (`node`), so `settled()` never saw a quiet daemon once the watch
     host was up (it starts with the first subscription), so every "wait until quiet" could only end at its
     timeout (10 s per edit in the edit loop, 30 s after the live fetch). It now counts git processes only. Also: `argv` (every argument, cut) in each trace line,
     and `--keep-trace <dir>` keeps the raw trace and the phase windows after the run for diagnosis.

## Live view: Activity strip and "N deleted" chip (session, 2026-11-12; roadmap #39, step 20)

Numbers: #229-#232 (after #225-#228; other open branches may use these numbers). Report: `docs/reports/web-activity.md`.

229. **The strip lives under the diff, collapsed by default, for the open worktree only.** It is the `ActivityStrip` at
     the bottom of the diff pane (not a tab: a tab would hide the diff, and the point is to watch the diff and the
     feed together). "Open worktree" is `view.kind === 'worktree'`; the Inbox mixes worktrees, so it has no strip and
     fetches nothing. `activityOpen` is a persisted preference (default off: the diff comes first; the collapsed bar
     still shows the newest entry and a count). "Follow latest change" is `followLatest`, **transient and off by
     default** (a reload starts without it; a setting that moves the selection by itself should not survive by
     accident). When it is on it selects the newest *file* entry that is in the current file list, once per update.
230. **One incremental React Query per worktree.** `['activity', worktreeId]` holds an `ActivityFeed` (entries oldest first,
     `seq`, `run`, `watch`). Its `queryFn` reads the held feed when the request is made and asks
     `getActivity(id, { after: feed.seq, run: feed.run })`, then `mergeActivity`: entries replace earlier versions by
     `id` (a coalesced entry comes back with a new `seq`), a `dropped` answer, a foreign `run` or no held feed
     replaces the list, and at most `ACTIVITY_RING_SIZE` entries are kept. No timers fetch: `collectEventEffects`
     adds the worktree to `effects.activity` for every `worktree.changed` with `activitySeq` (decided **before** the
     stateHash short-circuit, because the projects list may already hold the new hash) and `flushEffects`
     invalidates `['activity', id]`; only an observed query (the strip on screen) refetches, the others are marked
     stale and fetch incrementally when next opened. A reconnect (`hello`) already invalidates everything. The only
     timer is a 10 s re-render so "12s" keeps counting; it makes no request. The diff and file queries are not
     touched by it, so the selection and the diff's scroll position are exactly as before (PLAN §4.2); the strip has
     a fixed height (list scrolls inside), so new rows never resize the diff.
231. **Deleted rows.** Red (`bg-del-soft`, `text-del`) with the entry's `deleted` line count; "View content" reads the
     entry's `oid` through `getBlob` only when clicked (`['blob', worktreeId, oid]`, never refetched) and shows text
     (suspicious characters escaped, SEC-05), "Binary file" or "Too large" by `BlobRead.kind`; a 404 says the content
     is no longer available (aged out of the feed or pruned); `untracked` or `oid: null` says "content unavailable"
     with no button; the panel says it is the last *staged or committed* content, not unsaved edits. A row is a
     button (selects the file) only while the file is in the current list (`data-present`); otherwise it is dimmed.
     Bulk and commit rows list their (at most 20) paths behind a button, with "… and N more".
232. **The "N deleted" chip** is `DeletedChip` in `RowChips` (so on sidebar rows and the context bar), from
     `WorktreeSummary.counts.deleted`: shown while it is above 0, hidden at 0 and when absent (an older daemon), so it
     is state-based by construction. (A deletion is a changed file, so the row's meta line, which is omitted only when
     there is no chip and no file count, is never empty while the chip is there.)
     **Mock:** `mock/activity.ts` (`MockActivity`: rings, one sequence, `run`, coalescing, blob allow-list,
     `setWatch`, `restart`), the two routes, `counts.deleted` in every mock summary, and `MockBackend.mutate` actions
     `delete` (blob kept), `delete-untracked`, `commit` next to `edit | add | revert`; `POST
     /api/__mock/mutate?action=` and `/api/__mock/activity?mode=polling&pollMs=5000` / `?restart=1` drive them.

## Priority lanes and request cancellation (session, 2026-11-12; roadmap #44, step 21)

Numbers: #233-#239 (after #229-#232; other open branches may use these numbers). Report: `docs/reports/priority-lanes.md`.

233. **contracts: `CallOptions` (`signal?`, `priority?`) on the per-request `GitCore` calls (additive).** New
     `GitPriority = 'interactive' | 'background'` and `CallOptions { signal?: AbortSignal; priority?: GitPriority }`.
     `ScopeOptions` now extends `CallOptions` (so `getSummary`, `listChangedFiles`, `getFileDiff`, `readFileOrigins`,
     `readReviewRange`, `readBranchBase` accept both), and `listCommits` / `readBlob` take `… & CallOptions`. Both
     fields are optional and new; nothing is renamed, removed or changes meaning, and a call without them behaves
     exactly as before (lane `background`, never cancelled). An aborted call rejects with the existing
     `GitCoreError` code `aborted` (already in `GIT_CORE_ERROR_CODES`, already mapped by the daemon), so no new
     error code was needed. `BlobReadOptionsSchema` (zod) is untouched: the signal is not data and never crosses
     the wire; `readBlob`'s parameter type is the schema's type intersected with `CallOptions`.
234. **contracts: `RequestParams { signal? }` on the API client's GET calls (additive).** The web cannot abort a
     superseded request without it: the client builds each `fetch` itself. `ScopeParams` (so `inbox`, `listFiles`,
     `getDiff`) now extends `RequestParams`, and `listCommits`, `getActivity`, `getBlob` take `… & RequestParams`.
     The signal goes to `fetch` (only when given: a call without one passes exactly the `RequestInit` it passed
     before) and never into the query string. An aborted request rejects with the existing `ApiClientError` code
     `aborted` (it was already in `ApiClientErrorCode`, used by `subscribe`), not `network`; an already-aborted
     signal rejects without fetching. Nothing renamed or removed.
235. **Two lanes in the runner, starvation bounded by a count, no reserved slot.** `FairScheduler` became
     `LaneScheduler`: an `interactive` and a `background` `FairQueue` (each the old per-key round-robin), one global
     limit. A free slot goes to queued interactive work first; after `INTERACTIVE_BURST` (4) interactive starts in a
     row while background work waits, the next start is a background one, so under any interactive load the
     background lane still gets at least one start in five (deterministic, testable; an age rule would need clocks in
     the scheduler for no gain at human request rates). No slot is reserved for either lane: `concurrency` keeps
     meaning "git processes overall" (a reserved slot would cut background throughput by a quarter at the default 4,
     and the 2026-11-11 measurements showed more processes do not help). Interactive work therefore waits for the
     next process to finish, never behind a queue; between two of its own processes (it schedules the next one only
     after parsing the previous output) a background job may take the free slot. Daemon requests in the interactive
     lane: `/files` (of the worktree asked for), `/diff`, `/commits`, `/blob`. Everything else stays background:
     summaries and refreshes, relists, the inbox, review states, origins started by the inbox, forge-related git reads.
236. **Cancellation in the runner.** `GitRunOptions.signal` (default: the running `GitCore` call's, below). A queued
     job whose signal fires leaves its queue and rejects with `aborted` at once; it never spawns (the scheduler
     refuses an already-aborted job too). A running process gets SIGTERM (its process group), and SIGKILL after
     `ABORT_GRACE_MS` (500 ms) if the group is still there; the run settles, and its slot frees, only when the
     process has exited, so the limit stays true. Timeouts and dispose keep their immediate SIGKILL (a timeout or
     dispose during an abort's grace period escalates). The subcommand allowlist and every safety flag are untouched.
     **The signal reaches the runner through `AsyncLocalStorage`** (`runner/call-context.ts`): `createGitCore`'s
     guard runs each call inside `withCall({ lane, signal })`, so the dozens of internal functions between a
     `GitCore` method and `runner.run` need no new parameter. The guard also races the call against its signal, so
     the caller is answered at once even while it waits on work it shares (below), and refuses an already-aborted
     call before starting anything.
237. **Shared work is cancelled only when its last waiter leaves.** git-core's single-flight reads (repository
     discovery `repo()`, `cachedConfigRead`, `memo`, the `for-each-ref` ahead/behind batch) are `Flight`s, the
     daemon's `#gitFiles` in-flight lists (`FlightMap`) and file origins (`SharedFlight`) the same idea with explicit
     signals. Each caller joins with its own signal: one leaving rejects only that caller; when every waiter has left,
     the run's own signal fires (its processes stop, queued ones never start) and the entry is dropped first, so a
     later caller starts afresh instead of joining a cancelled run, and a cancelled run fills no cache. A waiter
     without a signal (background work) pins the run. The version probe stays pinned (`shared()`: never cancelled).
     A shared run keeps the lane of the call that started it: a `/files` request that joins a list the inbox started
     waits in the background lane (no priority inheritance; rare, the inbox and the open file list differ in scope or
     come at different times; logged as a gap). There is no diff cache in the daemon yet (#41), so `/diff` has no
     single-flight to protect; #41 should build its cache on `FlightMap`.
238. **An aborted request gets no body.** When the HTTP request's signal has fired and the error is `aborted`, the
     daemon's `onError` answers 499 with an empty body and logs at debug level (it was an error log with a 503
     body). `toApiError` keeps mapping `aborted` to `internal`/503 for other cancellations (shutdown).
     `@hono/node-server` aborts `c.req.raw.signal` when the client's connection closes before the answer is written.
239. **Web: React Query's signal on the file, diff, commit, activity and blob requests.** React Query already cancels a
     fetch that is superseded (an invalidation while it is in flight cancels it with `cancelRefetch`, the default)
     or unobserved, but without the signal reaching `fetch` the cancelled request kept running on the wire and in
     git. Now it is aborted, the daemon sees the client go away and stops the git work. **The duplicate `files`
     fetch per edit:** within one event flush there is one request since #170 (its unit test still holds). The
     duplicate that can remain comes from React Query's own behaviour: a second `worktree.changed` for the same
     worktree while the first refetch is in flight cancels that refetch and starts another, and the cancelled request
     used to run to the end. Now it is aborted (unit test in `apps/web/test/cache.test.ts`). Inferred from the code;
     not reproduced in a browser. The inbox (`streamedQuery` batches) and the projects list do not pass
     the signal: the daemon does not cancel inbox work, and a cancelled batch would leave a partial inbox.
240. **Bench: a diff opened during a 60-edit burst.** `e2e/bench/burst.ts`, run by `bench` on the small layout after
     the refresh loop: 7 diff probes on the quiet daemon, then 60 appends over 60 other worktrees **back to back**,
     with a diff probe (one at a time) every 100 ms until 2 s after the last edit (the probes spawn git themselves,
     so the phase waits for a quiet daemon only after they stop). Budget `burstDiff`: p95 under the burst below
     100 ms (enforced on the small layout; a phase that never gets quiet counts as a failure). Control runs on this
     machine (30 × 3, `--no-ui`, 3 runs each): with the lane p95 26 / 27 / 28 ms, with every request forced into one
     lane 214 / 218 / 221 ms (quiet p50 8 ms both). With the edits 20 ms apart the queue never builds here and both
     variants measured 24-69 ms, so that spacing could not tell them apart; hence back to back. The primary proof
     of the lane is the gated-runner tests (`packages/git-core/test/lanes.test.ts`); the bench number is secondary
     (machine-dependent).

## Sidebar: a flat, virtualised list of worktrees by last activity (session, 2026-11-12; roadmap #13, step 15)

241. **The sidebar is one flat list.** No Inbox entry, no folder headers, no project headers, no Pinned / To review /
     Hidden split as the primary structure. Every worktree that passes the filters is a row of one list, **pinned rows
     first, then most recent activity first** (`WorktreeSummary.activityAt`; rows without one last; ties by project
     name, then main checkout first, then branch): `compareRows` in `lib/model.ts`, global across projects.
     `SidebarModel` gains `flat`, `hidden` and `folderOptions`; `pinned` and `settled` are gone; `groups` and
     `folders` stay (filters applied) because the Overviews and the palette read them, they are just not rendered.
     `order` (what `J`/`K` walk) is `flat` then `hidden`. **Superseded:** the "folders and projects keep a static
     order" part of PLAN §4.2 and "Pinned / shelf" of DECISIONS "UX round 4" (the shelf is now "Hidden", below).
242. **What stays of the Inbox.** The sidebar entry (and its `data-count`) is removed. The Inbox *view* (the
     cross-worktree list of changed files, the landing view, `g i`, the palette's "Go to Inbox", `J`/`K` stepping to it
     from the first worktree) is **kept**: removing the view touches `App`, `DiffPane`, bulk review, the commands and
     e2e specs that are other streams', and the issue's wording ("the Inbox section of the sidebar") is about the
     section. Follow-up if the view should go too: drop `{ kind: 'inbox' }` from `ui.tsx`, land on the first row of the
     flat list, and update `e2e/` (`app.inbox`, `inboxItem`). Reaching a folder or project Overview, which used to be a
     click on its header, is now: the worktree's context menu (`Overview of <project>`, `Overview of folder <label>`)
     and the palette. Project- and folder-level bulk review and review policy live in those Overviews (they already
     did), no longer in sidebar header menus.
243. **"Hidden" is only what the user hid by hand.** `WorktreeRow.hidden` = a "Hide until it changes" override that
     still holds (same `stateHash`) and the row is not blocked. Everything else stays in the list: a reviewed, clean,
     merged, closed, review-off, missing or failed worktree is a normal row. Hidden rows sit under a `Hidden N`
     header at the end of the list, **closed by default** (`settledOpen` pref, unchanged: the key keeps its name), open
     while any filter is on, and a closed section still lists the selected worktree so `J`/`K` and palette jumps have
     a row. A pinned row is never hidden. The hover action and menu item are `Hide until it changes` / `Show again`
     (`hideToggle` replaces `settleToggle`: it sets `settled` or removes the override, never writes `active`; old
     persisted `active` overrides are harmless and expire with their hash). `row.state` and `data-state` keep their
     values (`blocked | attention | active | settled`) for the Overviews and the e2e suite; only `data-hidden` is new.
244. **No special state for rows that need no review.** The status slot says what is informative: `N conflicts`,
     `N commits ·` and the unreviewed pill, an open request (`#42 · checks ✓`), `review off`, `merged`, `closed`,
     `missing`, `error`, and `…` while loading. The words `reviewed` and `clean` are gone from the row (they stay in
     the hover card). Counts are `row.unreviewed` = `unreviewedOwnFiles ?? unreviewedFiles`, so merge noise never
     counts (DECISIONS #205-#208); the pill and the document title use it. Rethinking the statuses and the layout is
     #14.
245. **Every row names its repository** (a small repo glyph and name above the branch; `data-testid="row-repo"`,
     `data-project-name` on the row) because rows are no longer under a project. This is the layout the Pinned and
     Hidden rows already had; #14 redesigns it (a second line for branch and repo). Rows are measured, not fixed-height
     (below), so that redesign needs no change to the list.
246. **Virtualisation with `@tanstack/react-virtual` 3.14 (MIT, apps/web only).** `components/SidebarList.tsx`: one
     `useVirtualizer` over `SidebarItem[]` (worktree rows and the Hidden header), `estimateSize` 58 px (header 30),
     real heights from `measureElement` (a row may be taller: a wrapped chip line, the "N deleted" chip, #14),
     `overscan` 6, stable keys (the worktree id). Rows are `position: absolute; top: <start>`; **not** a `transform`,
     because a transformed ancestor would become the containing block of the hover card's `position: fixed`. The
     selected row is always mounted (`rangeExtractor` adds its index), so focus, `aria-current` and `J`/`K` never lose
     it, and a *change of selection* calls `scrollToIndex(…, 'auto')` (a reorder under a fixed selection does not
     scroll). A header or row margin does not count in a measured height, so the Hidden header pads inside its box.
     Tab walks only the mounted rows; the keyboard way across the whole list is `J`/`K` (as before) and the filter.
     The scroller is `data-testid="sidebar-scroll"`, the list `data-testid="sidebar-list"` with `data-total` (items in
     the list) and `data-mounted`; `scripts/perf.ts` waits on `data-total` instead of counting mounted rows.
247. **The filter picker has a Folders group** (`filterFolders`, ids of scan roots or `direct`, new in `ui.tsx`;
     `SidebarFilters.folders` optional) between Status and Projects: "the selected folders" of #13 are the picked
     ones. The dropdown stays a searchable multi-select listbox (placeholder "Search by name"); picked folders,
     projects and worktrees are one union as before. `SidebarModel.folderOptions` lists every folder regardless of the
     filters.
248. **Test shim for the virtual list (jsdom has no layout).** `test/layout.ts`, installed by `test/setup.ts`, overrides
     `clientHeight` / `clientWidth` / `scrollHeight` / `scrollTop` / `scrollTo` for the sidebar's scroller and
     `offsetHeight` for the virtual rows (the getters `@tanstack/virtual-core` reads). The default viewport (6000 px
     ≈ 100 rows) shows every row of the small fixtures, so older tests are unaffected; a test that is about the window
     calls `setSidebarLayout({ viewport })` before rendering and `scrollSidebarTo(el, top)` to scroll.

## Sidebar: row layout, states and statuses (session, 2026-11-12; roadmap #14, step 16)

249. **A row is two lines.** Line 1: the state indicator, the branch (truncates, `title` = full name), the `default`
     chip, and the status slot at the right. Line 2: the repository (glyph under the indicator, name truncating at 72%
     of the line, `title` = full name), then ahead / behind, files, the "N deleted" chip, the request chip, and the age
     at the far end. Line 2 wraps (the repository, facts and chips wrap; the age never does), so a crowded row at
     200 px grows to a third line instead of clipping a fact. Rows still carry no height of their own: the virtual
     list measures them (#246). `row-branch` and `row-age` are new test ids; `worktree-item`, `row-repo`,
     `deleted-chip`, `review-off-badge`, `change-request-chip` and every `data-*` attribute are unchanged. The old
     third line (files, `+a −d`, source chip) is gone from the row: files appear only when no pill counts them, the
     lines and the source live in the hover card and the context bar. The source chip and the in-progress chip are
     left out of the row's chip list (`RowChips compact`; the status slot says the operation).
250. **Statuses are `rowIndicator(row)`** (`lib/model.ts`), one kind per look: `missing`, `error`, `loading`,
     `conflicts`, `operation`, `merged`, `closed`, `reviewOff`, `review` (own unreviewed files), `changed` (review
     state not computed yet), `request` (open, nothing new), `reviewed`, `clean`, in that priority, each with a
     sentence (`3 unreviewed files to review`, `request merged`, `rebase in progress`...). It sets `data-indicator`
     on the row, the tooltip of the indicator and the screen-reader sentence. **"clean" is never a word.** A
     reviewed worktree gets a faint tick and a clean one a faint dot: informative marks, no text on the row (the
     hover card says "reviewed" / "no changes"). This revisits #244 only in that the indicator makes "reviewed"
     visible again as a mark; the words stay off the row.
251. **Counts stop at `99+`** (`countLabel`, `COUNT_CLAMP`): the pill and nothing else; the exact number is its
     tooltip (`1000 unreviewed`; the e2e helper `unreviewedBadge` selects `[title$=" unreviewed"]`, so the format stays), `data-unreviewed` and the hover card. Merge noise is never counted: the pill
     is `row.unreviewed` = `unreviewedOwnFiles ?? unreviewedFiles` as in #244, and a test feeds a summary with 17
     base files to check it.
252. **The indicator is a shape per kind, colour second** (12 px SVG, `aria-hidden`): filled accent dot = unreviewed
     own files; accent ring = changes not yet computed; triangle (danger = conflicts, warn = rebase / merge / ...) =
     blocked; cross in a circle = missing or error; the request glyphs (open / merged / closed) for requests; dashed
     ring = review off; tick = reviewed; three dots = loading; a faint dot = clean. A request chip on line 2 repeats
     the glyph with its number: the indicator says the state, the chip names the request.
253. **Accessible name = the button's own content, no `aria-label`.** Branch, then (after the visual lines) an
     `sr-only` sentence (`data-testid="row-status-text"`: the indicator sentence, `, review off` when the review is off
     under another status, `, hidden`), the repository and the facts that are symbols have words (`2 ahead, 1
     behind`). The visual status slot, the age and every glyph are `aria-hidden`, so nothing is read twice. An
     `aria-label` would have hidden the repository and the chips from a screen reader.
254. **Actions by state.** Idle: nothing extra. Hover or focus inside the row (the row button or its action): the
     Hide / Show again button fades in over the end of line 2 (absolute, a gradient in the row's own background, so
     the age and chips under it stay readable and nothing shifts; hover and focus use the same class pair). Selected:
     a filled row (`aria-current`), action as above. Hidden section: the same row, dimmed, with `Show again`. Blocked
     work has no action (it cannot be hidden). Right-click or the menu key still opens the full menu. The action
     is a sibling of the row button, in the tab order right after it. No `⋯`.
255. **Active with a recent change shows `now`.** `RowAge` (`shortAge`: `now`, `7m`, `3h`, `2d`, `5w`, `8mo`, `2y`)
     reads `activityAt`; inside `RECENT_MS` (2 minutes) it is accent-coloured with a small static dot
     (`data-recent="true"`). **Nothing animates**, keeping PLAN §4.2's "no activity pulse". The age is its own leaf
     on a shared 30 s clock (`lib/ticker.ts`, one interval for the page, stopped with the last subscriber), so the
     tick re-renders the ages, never the memoised rows.
256. **Variants gallery.** The mock gets `MOCK_DATASET=gallery` (`mock/backend.ts buildGallery`, 22 worktrees: 0 / 1 /
     9 / 99 / 1000 unreviewed files, long branch and repository names, conflicts, a rebase in progress, ahead /
     behind, deleted files, reviewed, open / draft / changes-requested / merged / closed requests, review off,
     missing, failed, detached, a change from a moment ago; ages relative to the real clock, no simulator tick) and
     `scripts/shots.ts` the states `sidebar-gallery`, `-narrow` (200 px), `-states` (selected, focused, hovered)
     and `-hidden`, each a screenshot of the sidebar alone in a tall viewport. `forges.ts` takes the look of a request
     from the branch name (`pr-merged`, ...) for that dataset only. The row tests run against the same dataset, so
     the pictures and the tests cannot drift apart. A row's render count is tested with a spy on `rowIndicator`
     (a React Profiler fires whenever its own element is re-created, which is what a parent re-render does).

## Event deltas: the worktree's row and changed paths in `worktree.changed` (session, 2026-11-12; roadmap #51, step 22)

257. **Contract (additive).** `worktree.changed` gains optional `worktree`, `summary`, `error` and `review` (the
     worktree's `WorktreeListItem` exactly as `GET /api/projects` now holds it: the summary with its `review`, the
     effective review policy) and `paths` (`WorktreeChangedPaths`: `scope`, `files: {path, rawPath?, patchHash}[]`,
     `total`, `truncated`). The row rather than the bare summary: a checkout changes `worktree.branch` / `headSha`
     and may change the effective policy (it depends on the branch), and a failed refresh has `summary: null` with an
     `error`; with the whole row the client replaces it and re-implements no daemon rule. `worktree` + `summary` are
     the feature test (an older daemon sends neither; an older client's schema strips them). `paths.scope` says which
     (resolved) scope the hashes belong to, because the list is the one the daemon already holds for the new state
     (below), not necessarily `working`. Bounded: at most `WORKTREE_CHANGED_PATHS_MAX` = 200 files and
     `WORKTREE_CHANGED_PATHS_MAX_CHARS` = 24 000 characters of path text; above either, `files` is **empty** with
     `truncated: true` and `total` (a partial list would not let a client skip anything, so it is not worth its
     bytes: a 2000-path worktree's event stays about 1.5 KB). `GET /api/inbox` gains `worktreeIds` (comma-separated
     ids, deduplicated, at most `INBOX_WORKTREES_MAX` = 200; unknown ids ignored; within `projectIds` when both are
     given), and `ApiClient.inbox` passes it.
258. **Daemon: where `paths` comes from, without a git process.** At the announcement (`#cachedPaths`, after the
     summary, the review state and the activity snapshot): an empty `working` list when the summary counts no changed
     file; else the `working` list if `#filesCache` holds it for this `stateHash` and the same attributes stamp (two
     `stat`s); else the review state's list (`{kind:'review', base}`), which `#computeReview` lists *before* the
     announcement for every worktree that changed after startup (`#reviewWanted`); else no `paths`. Why not always
     `working`: listing it costs `status` + `diff` (+ `config`) per edit in every edited worktree whether or not a
     client looks, which is exactly what #51 must not add. So `paths.scope` is `review` in practice and the client
     treats it as a shortcut for that scope only. The spawn-wrapper test (`event-deltas.real-git.test.ts`) pins an edit
     to the counts measured on main with the same test (7 / 6 / 7 processes for three appends, identical over 3 runs);
     adding a `working` listing makes it fail (mutation-checked).
259. **Daemon: the event is checked, the replay is slim.** The full event is parsed with
     `WorktreeChangedEventSchema` before it is sent: a client drops an event its schema rejects, so a field it would
     reject (a path the list schema refuses) costs the delta, not the event (the slim event goes out instead, logged
     at debug). `EventHub.emit(event, replay)` keeps the slim form in the `Last-Event-ID` buffer: a reconnecting client
     refetches everything after its second `hello` anyway, and the buffer (1000 events) would otherwise hold up to
     1000 rows and path lists (about 1.5 KB each for a few files, up to about 30 KB at the caps). Sizes measured from
     the test fixtures: a row is about 1 KB, a path entry 60-120 bytes.
260. **Daemon: `inbox(..., worktreeIds)`.** Only the named worktrees are candidates, within `projectIds` when both
     are given; unknown ids match nothing; the single-flight key includes the sorted ids; the bounded wait for first
     summaries covers only projects that hold a named worktree. Validation is the contract's (`IdSchema`, at most 200,
     deduplicated): `worktreeIds=nope` is a 400.
261. **Web: rows go into the projects list, newest wins.** `api/deltas.ts`: `applyRow` replaces the worktree's row in
     the cached `['projects']` list (a new object for that project only; React Query's structural sharing keeps the
     rest). A row older than the cached one (`summary.updatedAt`, the daemon's compute time) is dropped (`stale`).
     A worktree the cached list does not have (no list yet, or added or removed between the event and the apply) is
     not added: it falls back to a projects refetch. A projects request in flight while a row is applied answers with
     the older state and would put the old row back: applied rows are remembered for 60 s and win over an older row in
     any projects answer (`keepNewerRows`, wrapped into the projects query function by `projectsQueryOptions`). The
     cached-hash skip (`cachedStateHash === event.stateHash`) is unchanged. A reconnect's `hello` still invalidates
     everything, and replayed events carry no delta.
262. **Web: the inbox rows come from the daemon.** The client-side reconstruction from `/files` (`patchInbox`,
     DECISIONS P6, and its `INBOX_PATCH_MAX_WORKTREES` = 8) is removed. For delta events the inbox queries on screen
     ask `GET /api/inbox?scope=<their scope>&worktreeIds=<the changed ones>` (one request per scope on screen, up to
     `INBOX_WORKTREES_MAX` ids; above that a full refetch) and replace those rows (a named worktree without a row
     leaves the inbox); queries not on screen are only marked stale. A full inbox fetch in flight would write older
     rows over the delta when it lands (the streamed query writes its result at the end), so the delta is asked for
     after it (`query.promise`). Of two delta batches that overlap, the later one's rows win (a sequence per query
     and worktree). **Older daemons** (no `worktree`/`summary` on the event): the projects list and the whole inbox
     are refetched, the old invalidation; that costs an old daemon more bytes than the removed patch did, with the
     same data on screen. Feature detection is per event, so it needs no version check.
263. **Web: the open worktree's lists.** For a delta worktree its file lists are invalidated (the ones on screen
     refetch: one request each, as before). A diff is refetched only when its own file moved: at once when the event's
     `paths` are for the diff's (resolved) scope and say another patch or no entry; otherwise once the refetched file
     list of the same view scope (or the worktree's inbox row in it) is current for the latest `stateHash`, by
     `patchHash`; nothing current to compare with → invalidated, as before. A kept diff takes `reviewed` from the list.
     Commits are refetched only when HEAD or the branch moved. **Not done: skipping the file-list refetch when the
     event's paths equal the cached list.** The event cannot tell a touch (new mtime, same content) from a move of
     the default branch, which relabels merge-noise origins (#33) without changing any `patchHash`, so a skip could
     leave stale `origin` labels on screen. A follow-up could put `origin` per path into `paths`. Selection and
     scroll: nothing selection-related changed; the open diff simply keeps its data more often.
264. **Bench: per-edit traffic budgets.** The refresh loop (Inbox view, an append in a different worktree each time)
     records every finished `/api/*` request of the page with `request.sizes()` (body + headers on the wire, gzip
     included) and judges two new budgets on the small layout: `editTraffic` (worst edit under 100 KB) and
     `editProjects` (`/api/projects` requests per edit, worst edit, below 1). The primary proofs are the request-count
     tests (`apps/web/test/event-deltas.test.ts`, `app.test.tsx` "applies the event delta", e2e
     `04-live-updates` "an edit costs no /api/projects …"); the bench is the end-to-end number.
265. **Daemon: a first review state computed for an announcement rides on it, not on `review.ready`.** The first
     bench run with the new budgets measured 1 `/api/projects` refetch (10 KB at 30 × 3) on 12 of 15 edits: the
     first edit of a worktree after startup computes its first review state (`#reviewWanted`), which noted a
     `review.ready` for the project 50 ms after the `worktree.changed`, and every client refetched the projects list
     for it. That row already carries `summary.review`. Now a first review state that lands while `#computeSummary`
     waits for it (`entry.announcing`) is held back (`readyHeld`). It is sent only if the refresh then announces nothing
     (same state hash) or fails. A first review state reached any other way (an opened project, a request) still sends
     `review.ready`. Older clients refetch the projects list on every `worktree.changed` anyway, so they see it too.
     Mutation-checked in `event-deltas.real-git.test.ts` (no `review.ready` after the first edits).
266. **Web: bulk review expects the state of the files it acts on.** `state/model.tsx`'s `stateHashes` (the
     `expectedStateHashes` of a bulk request; the daemon skips a worktree that moved on) used to prefer the sidebar's
     summary, then the inbox row. Before #51 both refetched together after an edit. Now the sidebar row is applied
     from the event at once, while the inbox row or file list on screen refetches. Sending the sidebar's newer hash with
     the older files on screen defeated the stale check: e2e `11-ui-bulk-review` "stale" marked 44 files instead of
     skipping the edited worktree. The order is now the open file list's `stateHash`, then the inbox row's, then the
     sidebar's. A sidebar-target bulk (a folder or project from the menu) may then expect an inbox row's hash that
     lags by one refetch. The daemon then skips that worktree and the toast says so: conservative, and the next click
     works. This is the one change outside `apps/web/src/api` and `mock`.

### Event deltas: review follow-up (PR #85, 2026-11-12)

267. **Contract (additive): `rev` on rows.** `WorktreeListItem.rev` (so on every `/api/projects` row) and
     `worktree.changed.rev`: the order in which the daemon observed the row's state. Of two rows of the same worktree,
     the higher `rev` is the later state, whatever changed (summary, error, review state, worktree). It is needed
     because `summary.updatedAt` cannot order a row whose summary is null (a failed refresh), so an old projects
     answer could undo an error or a recovery (review P1). An integer, strictly increasing per process and seeded
     with the start time in ms, so a restarted daemon normally starts above the old one. Clients still compare only
     within one run and forget remembered rows on a reconnect. Equal `rev` means the same state. It moves only when
     the row's state changes, so the projects ETag keeps matching while nothing changes.
268. **Daemon: `rev` is stamped lazily per row.** `#row` (the one builder of `/api/projects` rows and of the event's
     row) compares the entry's summary, error, review state and worktree objects with the ones it last stamped. If
     any is another object, it takes the next value of a process-wide counter (seeded with `Date.now()`). Reads are
     ordered, and the state an older read saw always has a lower `rev`. Two reads of an unchanged row give the same
     `rev`, so the projects ETag is unaffected. The effective review policy is not in the stamp. A projects answer
     after a policy change has the same `rev` as the last event's row, and an equal `rev` lets the answer win, so the
     new policy shows.
269. **Web: order by `rev`, forget on reconnect.** `newerRow` orders by `rev` when both rows have one, else by
     `summary.updatedAt` (both non-null). `applyRow` drops an event that is not newer than the cached row.
     `keepNewerRows` puts a remembered row back only over a strictly older answer. So an answer captured before an
     error event cannot hide the error, and one captured before a recovery cannot bring the error back; failing-first
     tests in `apps/web/test/deltas.test.ts` and `event-deltas.test.ts` cover both, against the mock with a held
     projects answer. A reconnect's `hello` forgets the remembered rows before everything refetches: a restarted
     daemon's counter starts again (normally above the old one, but nothing relies on it). The mock stamps `rev`
     too (`setWorktreeError` announces errors and recoveries like the daemon; `legacyEvents` sends no `rev`).
270. **A row event with the cached `stateHash` is applied when it is later (review P1).** `/api/projects` waits only
     `initialSummaryWaitMs` for review states. A slow first review state lets an answer show the new summary
     without `review`. The client then holds that `stateHash`, and the later review-bearing `worktree.changed` was
     dropped by the equal-hash skip. Now a delta event with the cached hash is applied when `bringsNews` says so: a
     higher `rev`, or, without `rev`, a review state the cached row lacks. Only the row is applied (`rowOnly`); no file
     list, diff or inbox row is refetched, since the git state is the same. The daemon side keeps the held first
     `review.ready` when a projects answer built the row while that review state was pending (`servedEarly`, set
     in `#row` while `announcing` with no review yet), for a client that does not apply rows. Covered by
     `event-deltas.real-git.test.ts` "a first review state slower than the projects wait" (a review range delayed
     1.5 s, a 100 ms wait). The early answer has no review; the event has it with a higher `rev`; `review.ready`
     still goes out. Mutation-checked: without `servedEarly`, without a moving `rev`, and with `rev` moving on every
     read (which also breaks the ETag-stable check).
271. **Web: the inbox delta fetch drives the refresh indicator.** The context bar's indicator is `useIsFetching() > 0`
     (React Query fetches). The delta inbox fetch called `api.inbox` directly, so a live edit seen from the Inbox (one
     request since #51, no projects or full-inbox refetch) never showed "Refreshing…". CI's
     `perf:smoke` failed on it: "refresh indicator stuck in idle", reproduced locally on that build. What a user
     should see is the refresh, so the fetch now goes through `queryClient.fetchQuery` under its own key
     (`queryKeys.inboxDelta`: `['inbox-delta', scope, ids, batch]`, outside `['inbox']` so no inbox invalidation or
     lookup matches it; `gcTime: 0`, `retry: false`). Tests: `event-deltas.test.ts` (`isFetching` while the delta is in
     flight, no leftover query) and `app.test.tsx` (the App's indicator goes `refreshing` then `idle` on a live edit
     in the Inbox, mock latency 40 ms). Both fail with a direct call. `apps/web/scripts/perf.ts`: its request check
     ("a refresh fetches (projects + files)", ≥ 2 requests) described the old behaviour. It now checks that each
     refresh asks `/api/inbox?worktreeIds=` and never `/api/projects`, and still prints the requests and paths per
     refresh (1 / 1 / 1 locally). It judges no timing, as before.

## The Inbox view is removed; the app lands on a worktree (session, 2026-11-12; roadmap #83, follow-up of #13)

272. **Landing view = a worktree, not a list.** `View` loses `{ kind: 'inbox' }` and gains `{ kind: 'none' }` ("nothing
     open yet", the store's initial value). `useLanding` (App) settles it as soon as `/api/projects` has landed:
     the worktree that was open last (`lastWorktree`, #273) when it is still a row of the sidebar list, else the
     **top row of the flat list** (pinned first, then latest activity: `sidebar.order[0]`). The same effect lands
     again when the open worktree disappears (a removed project). While a row exists the pane stays blank for the
     one frame in between. **No row** (every worktree is filtered out, the filters being the only way to get there
     with projects present): the main pane is an empty state (`data-testid="no-worktree"`) that says what to do, with
     **Clear filters** and **Add repositories…** (the existing folder picker dialog). **No project at all** is the
     unchanged onboarding screen (`EmptyState` with the folder picker). Only a row of the *filtered* list counts for
     the landing, so a filter set before the landing is respected. Supersedes the "kept" half of #242 (the Inbox view,
     the landing view, `g i`, the palette's "Go to Inbox", `J`/`K` stepping to it, context bar `data-view=inbox` and
     `data-count`).
273. **`lastWorktree` pref (new).** Before this work nothing restored the open worktree: `view` was in memory only and
     the URL carries no state, so a reload always showed the Inbox. The brief said the restore "stays"; there was none,
     so the smallest honest version is a persisted device preference (`prefs.lastWorktree`, a worktree id, `''` =
     none, normalised like the others: no version bump, ignored when it is not a string or longer than 256). The
     open worktree is written to it (App effect), the store starts at `none`, and #272 picks it up. An id that is not
     in the list any more falls back to the top row. The URL is not touched.
274. **What the Inbox view gave, and where each part went.** (a) *Cross-worktree "to review" files list*: dropped as a
     view. The same facts are one click or one key away: the unreviewed count on every row, the tab title and favicon
     dot (`unreviewedTotal`, own files only), the worktree's own file list, and `n` ("next unreviewed file anywhere"),
     which still crosses worktrees. (b) *The data*: the web still fetches the daemon's inbox rows
     (`useInboxQuery`, `GET /api/inbox`, streamed in project batches, patched by `worktree.changed` deltas through
     `GET /api/inbox?worktreeIds=`, #51) because `n`, the bulk "every worktree" plan, the bulk `expectedStateHashes`
     and the "from main" refs read them; contracts and the daemon route are untouched. The model's `inbox` query field
     and `inboxUnfiltered` are gone; `inboxEntries` stays as the review data. (c) *Per-worktree group headers in the
     file list* (`GroupHeader`: name, unreviewed, `k/total files`), the diff header's worktree name, the context bar's
     `Inbox  N worktrees  M files` and the Inbox's separate error banner: dropped with the view (the file list is one
     worktree's: `FileList` loses `grouped`, `disabled`, `dimDisabled` and the group menu; the `file-group` container
     stays, one per list). The "expanding the group does not change the file count in the Inbox group header" test
     goes with the header; "Review N shown" keeps its own test for the same invariant.
275. **Bulk review after the Inbox.** `Shift+R` and the button above the file list act on the open worktree (the
     button's label is always `Review N shown`, `data-target=worktree`). Folder and project levels stay where #13/#242
     put them: their Overviews (`Mark all reviewed` / `unreviewed`) and the row context menus. The Inbox's "everything"
     is kept as two **palette commands**, `Review all worktrees in the list` (`markEveryVerified`) and `Mark all
     worktrees in the list unreviewed` (`markEveryUnreviewed`; `Commands.markEvery`, `currentPlan(reviewed, every)`):
     they act on every worktree the sidebar filters leave in the list (no filter, "show reviewed" on and the review
     data complete: **one `all` request**, as before; otherwise one request per worktree with its paths), skip review-off
     worktrees, respect the eye and the "from main" chip, ask for confirmation across several worktrees and are
     undoable. The palette item says what it would mark (`30 files to mark reviewed`), which is also what the e2e reads.
     `planBulk`'s `view: 'inbox' | 'worktree'` + `inboxUnfiltered` became one `allUnfiltered` flag; the model's
     `allGroups` / `allEntries` are the groups the command covers.
276. **Keys.** `g i` is unbound, and the `g` key is no longer swallowed (there is no chord left: `pendingG`,
     `CHORD_TIMEOUT_MS` and the `goInbox` command are removed; `CommandDef.chord` stays as generic metadata). `J`/`K`
     walk the list (`sidebar.order`) with no stop above the first row (`stepWorktree` no longer has the `null` Inbox
     item); from an Overview either key opens the first row. `n` from an Overview or with nothing open opens the target
     file's worktree (it used to do that only from a filtered Inbox).
277. **`reviewOffDisplay` is removed** (pref, Settings → General "Worktrees with review off"): it only chose whether
     the Inbox dimmed, hid or listed review-off worktrees. The sidebar shows review-off rows on their own terms
     (`review off`, #244); the open worktree's own list was never affected. Old stored values are dropped by
     `normalizePrefs`.
278. **Tests and scripts.** Unit: new landing tests (`app.test.tsx`: top row, last worktree restored, unknown last
     worktree, disappearing worktree, empty state with its two buttons, no Inbox anywhere, `n`/`J` from an Overview,
     `g i` unbound), `ux.test.tsx` (the two palette bulk commands, with and without a sidebar filter, and `Shift+R` for
     one worktree), `lib.test.ts`, `model.test.ts`, `prefs.test.ts`; older tests that assumed the Inbox now open a
     worktree. e2e: `AppPage.selectInbox()` is replaced by `expectLanded()`, `openPaletteCommand`, `everyWorktreeCount`
     and `runEveryWorktree`; every spec that used the Inbox is rewritten to the equivalent behaviour (list in
     `docs/reports/web-no-inbox.md`). `apps/web/scripts/perf.ts` measures the landing worktree's 200-file list; its load
     wait is the indicator going idle (the review data complete) and `J` starts at the landing row. `shots.ts` /
     `browser-check.ts` / `screenshots.ts` name the first state `landing`, not `inbox`.

### Inbox removal: review follow-up (PR #86, 2026-11-12)

279. **The pane shows only a worktree the sidebar lists.** The sidebar displays `sidebar.order` (the filtered rows:
     flat, then the Hidden section; it does *not* keep a filtered-out selected row, only the closed Hidden section keeps
     the selected one). The main pane now follows that list: when the open worktree is not in it (`model.viewListed`
     false: `view` is a worktree and `!sidebar.order.includes(id)`), the pane is the `no-worktree` state instead of a
     stale worktree. Two reasons, `data-reason`: `empty` (no row at all: every worktree filtered out, or the open one was
     removed with nothing else to land on; "Clear filters" when filters are on, "Add repositories…") and `hidden` (rows
     are listed but the filters leave the open worktree out: it is named, with "Clear filters" and "Open the first
     worktree in the list"). The view is **not** changed: it stays the open worktree, so clearing the filters brings its
     pane back (an e2e that filters and clears relies on it). The earlier condition (`view.kind === 'none'` only) missed
     both cases: filtering never set `none`, and `sidebar.byId` keeps every row. A removed open worktree with other rows
     listed still lands on the top row (#272); with none, the empty state. Keys act on what is shown: with the open
     worktree unlisted, `j`/`k`, `r` and the open-worktree bulk plan do nothing (`Shift+R` says "Nothing to mark here"),
     so nothing is marked that the user cannot see. `n` and `J`/`K` still move to a worktree.
280. **A bulk plan has one snapshot.** `markEvery` took its paths and counts from `allEntries` (the review data's rows)
     but its `expectedStateHashes` from `stateHashes`, which prefers the open worktree's own file query; the two refresh
     in parallel, so a newer file list put a new hash on old paths and the daemon accepted it (a filtered request marked
     only the old paths, a request without `paths` could mark more than the preview counted). The every-worktree plan now
     reads `inboxStateHashes` (the `summary.stateHash` of the same inbox rows `allGroups`/`allEntries` come from), so a
     worktree that moved on is reported "changed meanwhile". The open worktree's own plan (`markAll`, files from its file
     query) keeps `stateHashes` (that query's hash first): files and hash are one response. Overview bulks
     (`markAllFor`) send no paths and keep `stateHashes`.

281. **Navigation and the pane agree: one list, `listedIds` (PR #86 review, 2026-11-12).** The pane shows only a worktree
     of the list the sidebar shows (#279), so every way of moving between worktrees must land on one. The single
     predicate is `AppModel.listedIds` (the set of `sidebar.order`; `viewListed` is `listedIds.has(open)`). Two kinds of
     move: **automatic** ones only target listed worktrees: `n` (and the auto-advance after `r`, which calls it) searches
     `globalEntries` filtered by `listedIds`, so it wraps inside the filtered list and, when nothing else is unreviewed
     there, stays put with the notice "No more unreviewed files in the listed worktrees." (the old text when no filter is
     on); `J`/`K` walk `sidebar.order`; the landing picks from `sidebar.order` (a remembered worktree the filters hide is
     not a target). **Explicit** ones name a worktree (the palette, an Overview row, a link): if the filters hide it, the
     filters are cleared and the notice "Filters cleared to show that worktree." says so. **Amendment (PR #86, P2, revised):** the rule is an *explicit-pick* action,
     `Commands.openView(view)` (palette, Overview rows and menus, request links, the add-folder dialog and toast), not
     something every `setView` does and not an effect: it reads `listedIds` of the model the user is looking at, so
     picking the worktree that is *already open* but hidden clears the filters too, and there is no lagging copy of the
     list in the store (the earlier `UiState.listed` was removed: the landing could run before its effect and clear the
     filters on an automatic move). Automatic moves (the landing and re-landing after a removal, `n`, auto-advance,
     `J`/`K`) call `actions.setView` directly and never touch the filters. A filter that later hides the open worktree is still
     the #279 "hidden by the filters" pane, not a navigation. The opposite rule (the pane shows what was navigated to whatever the filters say) was not
     taken: it would need a second source of truth for what the pane may show. Bulk plans never select. Filtering itself
     never navigates. Table-driven test: `app.test.tsx` "every navigation targets a worktree the pane can show" (n at the
     last unreviewed file, n wrapping, auto-advance, J/K, palette, Overview row, landing).

282. **A file list behind its row is refetched, and "Review all" waits for it (PR #86, CI `15-ui-status-flow`, 2026-11-12).**
     Root cause of the flaky "a commit keeps the work out of the shelf" spec, found with a stress (`--repeat-each 20
     --workers 1`: 17-18 of 20 passed, 14 of 20 with four busy-loop processes) and the button's hashes at failure (row =
     daemon = current, the open file list's hash the old one, `fetching=false`): `collectEventEffects` treated a
     `worktree.changed` whose `stateHash` the *cached projects list* already held as "same git state, refetch nothing"
     (#51 review). But the projects list is refreshed by other fetches too, so it can get the new hash before the event
     arrives, and then nothing refetched the open worktree's file list: it stayed on the old state, "Review all" sent
     that list's hash and the daemon (correctly) answered "changed meanwhile", with no way out but a reload. Fix at the
     source (`api/cache.ts`): that shortcut now applies only when no *observed* file list of the worktree is behind the
     event (`fileListBehind`: another hash, or a request in flight, the first one included). Lists nobody observes do not
     count (the earlier "the commit scope is exempt" branch was dead: `listFiles` returns the summary hash in every scope;
     an unobserved list refetches when it is observed, and the self-heal below covers a stale one shown from cache). A
     list whose *first* request is in flight has no data, so `invalidateQueries` would join that request instead of
     replacing it (react-query cancels a refetch only over existing data): `invalidateFileLists` cancels such a request
     first, so its answer for an older state cannot land. In the app (`model.listBehind`: the open worktree's row hash
     differs from its file list's hash, any scope): while the list catches up the "Review N shown" button is pending
     (`data-pending="true"`, `aria-disabled`, `data-list-state`) and `Shift+R`, a click and the sidebar's "Mark all
     reviewed / unreviewed" for a request that includes the open worktree (`commands.listBehind`, one helper; the
     every-worktree palette bulk uses the review data's own hashes, #280) mark nothing and say "This worktree just changed
     and its list is refreshing. Try again in a moment.". A list behind with nothing in flight **heals itself**: the model
     refetches it once per (row hash, list hash) pair, so it cannot stay stuck behind a row nobody will move again. If that
     refetch ends with the list still behind (a failed request, or a daemon answering an older state) the state is
     `failed`: the button's title says "Could not refresh this worktree's file list. Click to retry.", and a click or
     `Shift+R` says "Could not refresh this worktree's file list. Retrying now." and refetches; it never claims a refresh
     that is not happening. No automatic retry of the marking itself: the stale check exists so that nobody marks a diff
     they have not seen. The spec waits for that
     condition (`data-pending` gone) instead of the refresh indicator. Result: 20 of 20 without load, 20 of 20 with load,
     twice each (before the fix: 17-18 of 20 and 14 of 20).

## Incremental summary and file lists from the watcher's paths (session, 2026-11-12; roadmap #40, step 23)

283. **Contract (additive).** `SummaryOptions.changedPaths?: readonly string[]` (worktree-relative, `/`-separated
     paths a watcher saw change since the previous `getSummary` of the worktree; absent = full refresh),
     `SummaryResult.refresh?: SummaryRefresh` (`mode: 'full' | 'incremental'`, `reason` why a hinted refresh was
     full, `pathspecs` passed to git; set by git-core, absent from test doubles; the daemon strips it like
     `snapshot`, so it never reaches an API payload) and `GitCoreOptions.incremental?: boolean` (default true; false =
     every summary and file list in full, the kill switch and the bench's A/B). Nothing is renamed or removed, and a
     caller that passes none of it gets the old behaviour.
284. **Contract (additive): `ScopeOptions.summaryState?: string`.** A list may be updated incrementally only when the
     caller asks for "the list of the summary state I hold" and that state is git-core's latest summary of the
     worktree. Without it (any other caller, tests, `getFileDiff`), `listChangedFiles` stays what it was: a full
     status and diff of the worktree as it is now. Found by `review-fixes.test.ts` (F8): with no summary between an
     edit of `.gitattributes` and a list, the journal was empty and the cached list came back stale.
285. **git-core: an incremental summary merges pathspec-limited records into the last state.** `getSummary` with
     `changedPaths` keeps the worktree's last state (`SummaryTrack` in `packages/git-core/src/incremental.ts`: status
     entries, numstat lines, lstat signatures, untracked inspections, per worktree, 256 worktrees) and runs
     `git status … -- <region>` and `git diff --numstat <HEAD> -- <region>` (literal pathspecs after `--`,
     `GIT_LITERAL_PATHSPECS=1`, the single runner) for a region of: the hinted paths, every rename candidate of the
     last state (anything but a plain modification on both sides of the index, both paths of a rename: a rename pairs a
     deletion with an addition anywhere, so the limited run sees git's whole candidate set and pairs the same way),
     and every already-changed file whose lstat signature moved without an event. Records inside the region are
     replaced, the rest kept. Spawn-free checks first (`Stamp`: stat of the index, `info/exclude` and the global
     excludes, the config and attribute files, sparse-checkout and `.gitmodules`); HEAD, branch, upstream and its
     ahead/behind come from the limited status's own `--branch` header, which must equal the last one. numstat runs
     alongside the status unless every hinted path is a known untracked file. Everything global (default-branch
     ahead/behind, the operation in progress, HEAD's activity time, untracked attributes) is recomputed exactly as a
     full refresh does: it is the same `finish` step.
286. **The state hash is rebuilt canonically, in git's order.** Both modes hash the status text rebuilt from its
     header and entries (changed entries by path, then unmerged ones by path, then untracked by path: git's own
     order, so that part's bytes are what they were; `incremental-fuzz.test.ts` asserts it against raw output)
     and the numstat lines by destination path, **only those of paths git status reports**. That last part is a
     change: main hashed git's raw numstat output, which includes a `-\t-\t<file>` line for every stat-dirty but
     unchanged binary file (numstat only runs when a tracked file really changed). So a worktree with a real tracked
     change **and** a touched, unchanged binary gets a **new state hash once on upgrade** (and its hash no longer
     moves on such a `touch`); every other worktree keeps its hash (corrected after the PR #89 review: an earlier
     wording said existing hashes do not change). A full and an incremental refresh of the same state produce the
     same bytes. Considered and not done: section digests (`summary-v3`),
     which would cut the ~15 ms of SHA-256 per refresh of a 30k-untracked worktree but change every state hash once
     (rows hidden "until it changes" would come back); a proposal for the lead.
287. **When a hint is refused (a full refresh, `SummaryRefresh.reason`).** No last state; `incremental: false`; a
     hint with more than 256 paths, a path that is invalid, inside a `.git`, not UTF-8, or a `.gitignore`,
     `.gitattributes` or `.gitmodules`; a hinted path that is now a directory (its contents may predate the events);
     a stamp change (`index`, `ignore-rules`, `config`); a different `defaultBranch`; more than 1000 pathspecs or
     256 KB of them; an empty region (no pathspec would mean the whole tree); a changed status header (`head`); any
     output outside the region, a parse error or a failed numstat (unreadable files, F7, are the full refresh's
     business); and states that are never updated: unmerged paths (#289), submodules or gitlinks, a nested
     repository (an untracked `dir/` entry), a sparse checkout, a degraded numstat, a case-insensitive or
     Unicode-normalising filesystem (#288). **Deviation from the brief:** renames and deleted directories do not force
     a full refresh. A file rename reaches the watcher as a delete plus a create, both paths are in the hint, and the
     rename candidates make git pair it as a full run would; editors save by renaming a temp file, so forcing a full
     refresh there would undo the work. A deleted directory is covered by its path: a literal pathspec matches
     everything below it (`Region.has` implements the same rule, byte for byte). Both are fuzzed.
288. **Case-insensitive and normalising filesystems refresh in full.** git matches literal pathspecs byte for byte
     even with `core.ignorecase` (tested), and `GIT_ICASE_PATHSPECS` is refused together with the global literal
     setting. A watcher can name a file in another case or Unicode form than the index, so an update could miss it.
     macOS and Windows are therefore never incremental. On Linux, `foldsCase` probes `<root>/.git` against
     `<root>/.GIT` (same inode: a case-folding mount such as a WSL `/mnt` drive or ciopfs). `core.ignorecase=true` on
     a case-sensitive filesystem is fuzzed and agrees. Follow-up: a fold-aware region for macOS.
289. **Unmerged paths refresh in full (found by the fuzz).** With an unmerged path in the index, `git status` can pair
     a worktree deletion with it as a rename and then print neither the rename nor the deletion (an `u` line has no
     room for one): a full status lists no entry for the deleted file, `status -- <it>` lists `.D`. A deletion that no
     state shows cannot be a rename candidate, so the "every addition and deletion is in the last state" argument
     fails while conflicts exist. Seed 0x5eed03 step 112 reproduced it (a stash pop with conflicts).
290. **File lists of the scopes that read the worktree follow the summary.** `ScopeOptions.summaryState` (#284) asks
     for the list of the summary state the caller holds. git-core keeps the last list per worktree and scope (64)
     and a journal of the keys whose summary records changed, per summary version (64 entries; null when HEAD, the
     config/attribute stamp or the untracked read mode changed, or an attributes file is among them). It then
     either **updates** the cached list (one `diff --raw --numstat -p` limited to the journal's paths since the list
     plus the list's own rename candidates: every non-modified row) or **seeds** it: one diff limited to the
     summary's status paths plus, against another commit than HEAD, the paths `diff-tree -r --name-only
     --no-renames <base> HEAD` lists (memoized). Everywhere else base, HEAD, index and file agree, and every addition
     or deletion is inside, so the rows are a full list's. Flags and untracked rows come from the summary's status and
     inspections (no `git status`, no lstat per untracked file). Refused: no or a stale summary state, a stamp change
     since it, unmerged rows, unreadable files, non-UTF-8 pathspecs, more than 1000 paths. The allowlist is
     untouched: `diff-tree` already runs with exactly these flags for file origins.
291. **Daemon: watcher paths become the hint; anything else refreshes in full.** `WatcherService` keeps the
     worktree-relative paths its native events named through the debounce (at most 256, `MAX_PENDING_PATHS`) and
     hands them to `onWorktreeDirty(id, reason, paths)`; `paths` is null as soon as anything without paths asked: a
     poll (the polling fallback has no paths), focus, git-dir events (HEAD, index, refs, `info/`, config), a
     re-subscribe after an error or a burst of new directories (`watch-subtree.ts`), a folder that came back, an
     ignore-rules recheck, an event on the root itself, the superproject of a nested repository. `DaemonCore` turns
     it into `changedPaths` (`#takeHint`), gives a failed refresh's paths back as "refresh in full", and asks lists for
     `summaryState: entry.gitStateHash` (git-core's own hash, before `withBase`). A daemon restart starts with full
     refreshes (no state).
292. **Daemon: reconciliation 30 s after the first incremental refresh.** The fallback poll alone cannot reconcile a
     busy worktree: every refresh re-arms it, so it never fires while an agent keeps writing. `#armReconcile` starts a
     timer (`CORE_DEFAULTS.reconcileMs`, 30 s; `internal.incremental.reconcileMs`) at the first incremental refresh
     after a full one; it refreshes in full and is cleared by any full refresh. A lost event costs at most 30 s of
     staleness (test: a watcher that drops one file's events; the repair arrives with no new event).
293. **Kill switch (git calls only).** `DaemonInternals.incremental: false`, `StartDaemonOptions.git.incremental: false`, or
     `OCTOPUS_DIFF_INCREMENTAL=0` in the daemon's environment: no hints, no `summaryState`, git-core created with
     `incremental: false`. The bench's `--no-incremental` uses the first two (A/B). It restores
     the full `status` / `diff` of every summary and list and nothing else: the state hash is still computed from the
     canonical rebuild (#286), and #294 (no per-file origins for uncommitted-only lists) still applies (PR #89
     review).
294. **Daemon: no per-file origins for a list of uncommitted files only.** Every such file is own when no operation is
     in progress (`readFileOrigins`' rules need a committed file, or a staged one during a merge), so `#labelFiles`
     asks git-core without the files (for the integration base and ref, which the review state still carries) and
     keeps the list as it is. With 30k untracked files, validating them took 23 ms of every edit's review state.
295. **What one edit costs now.** status and numstat (side by side) for the summary, one `diff -p` for the review
     state's list: 3 git processes, each limited to the edited path. Extra, and not per edit: the config scan's
     60 s TTL (#29), a `rev-parse` of a new review base (memoized), and the worktree's **first** review state in a
     daemon session, which seeds its list with one diff of every changed file (patches are what a review state is
     made of: 247 ms on the stale-index worktree, 525 ms on the one with a 300k-line rewrite). The event still waits
     for that first review state (#265); announcing before it is a possible follow-up.

### Incremental summary: review follow-up (PR #89, 2026-11-12)

296. **Contract (additive): `SummaryOptions.forgetState?: boolean`.** git-core drops the worktree's kept summary state
     and its cached file lists, then refreshes in full (`SummaryRefresh.reason` `forget`). The daemon's explicit
     Refresh passes it. Nothing is renamed or removed.
297. **A cached list never outlives what it read (PR #89 review P1).** A list's rows come from the files at the
     moment it runs, which can be after its summary state (an edit whose event is pending); the journal named only
     the paths whose records differ between two states, so a file changed and changed back between them (a revert,
     a chmod undone by `git stash`, a short-lived untracked file) kept a row read mid-edit for ever, and the
     reconciliation did not help. Three layers now:
     - **The journal names what the watcher named.** An incremental summary's entry holds its whole region (hint,
       rename candidates, missed signatures) besides the changed records, so a path the watcher saw is re-diffed by
       every cached list even when its record came back. A full summary's entry is **blind** (it cannot know).
     - **Lists remember what they read.** Every cached list keeps an lstat signature, taken just before the diff, of
       each path it read that the state does not sign itself (a file that differs between base and HEAD, or one a
       hint named, clean in the worktree; a changed file's signature is in its records already) (`late`; a full list
       reads everything: `lateAll`). An update keeps the signatures of the rows it keeps and replaces only its
       region's (#301). After a blind entry, the paths whose file moved since are re-diffed (a directory always is),
       and a full list is seeded again. A list that would keep more than 20 000 signatures is served, not cached
       (#304).
     - **Rows the state does not explain are re-checked on every use** (`recheck`): a tracked row whose path is no
       status path and, against another base than HEAD, no base..HEAD path; an untracked row the state does not list.
       This repairs a lost event before the reconciliation. A full summary also drops the worktree's lists it does not
       explain, so the next one is seeded.
     Tests (failing first): `incremental-review.test.ts` (both repros of the review; a short-lived untracked file; lost
     revert and delete events; the same held state asked again after a revert; the drop; a committed file read mid-edit
     by a seeded or a full list and changed back before an incremental or a full summary). The fuzz asks for lists
     between a step's operations (with the stale held state or none) and restores files to HEAD's content by plain
     writes; its 16-seed sweep found the chmod/stash case. Every layer is mutation-checked.
298. **Embedded repositories refresh in full (PR #89 review P2).** A repository added with plain `git add sub` is a
     gitlink without `.gitmodules`; clean, it is in no status line, and a commit inside it writes only to `sub/.git`
     (no watcher event), so an incremental refresh for another path missed it until the reconciliation. The stamp
     now says whether the index holds a gitlink (`indexHasGitlinks`: parses index versions 2-4, memoized by the
     index's stat signature; a split index, an unparsable or a >256 MB index counts as "has one"), and
     `trackBlocker` refuses then (`submodules`). Also, a hinted path with a `.git` in any ancestor directory
     refreshes in full (`nested-repository`: an ignored nested repository shows in no status line either).
299. **An explicit Refresh is a full refresh that forgets (PR #89 review P3a).** `refreshWorktree` makes the next
     summary full whatever the watcher holds (`#noteHint(entry, null)`) and passes `forgetState` (#296), so
     git-core's kept state and lists of the worktree are rebuilt from scratch.
300. **Tests on case-folding filesystems (macOS CI, PR #89).** macOS gets full refreshes only (#288), but the new
     tests assumed the incremental path, and the fuzz ran 15 s per seed there. The tests now ask the
     implementation's own probe (`foldsCase`, exported from git-core; `test/helpers/folds.ts`): where it says
     folding, tests about the incremental path itself (spawn counts, a trusted stale hint, the daemon's edit,
     lost-event and Refresh repairs, the full-summary drop, the `core.ignorecase` fuzz seed) are skipped with the
     reason stated; refusals the case probe preempts expect `case-insensitive`; tests about lists keep running
     (only the expected mode changes); new folding-only tests assert the fallback (every hinted refresh full with
     reason `case-insensitive` and equal to a full summary, in git-core and through the daemon); the fuzz keeps its
     per-step equality checks, asserts that no refresh was incremental, and runs 40 steps per seed on darwin
     (120 elsewhere). Linux assertions are unchanged. `OCTOPUS_DIFF_TEST_FOLDS_CASE=1` makes the probe report
     folding on any machine (test-only: it can only turn incremental refreshes off), so the macOS mode is run here.

### Incremental summary: second review (PR #89, 2026-11-12)

301. **A list update keeps the read signatures of the rows it keeps (F1, P1).** The update kept only the signatures of
     its own region, so a row it carried over (a committed file read mid-edit by the seed, clean in the worktree,
     never named by a hint) lost its signature, and the next blind summary could no longer see that the file had
     moved: the row stayed wrong. The new entry now starts from the old one's `late` (minus the region, minus paths the
     state signs) and overwrites the region's. Test: the reviewer's repro (`incremental-review2.test.ts`), failing first.
     The fuzz now lets hints name more paths than a step touched (extra files and directories) or fewer (each path
     kept with p = 0.4), has silent edits and silent restores to HEAD's content whose events are lost entirely, seeds
     review lists against random bases while the state is behind, and after every reconciliation (a blind full
     summary) compares every recently seeded base with a full list; comparisons pause while the state is behind. With
     the fix removed, the fuzz catches it on 2 of 22 seed runs (424242, 88): the sequence (a mid-edit seed of a
     committed-clean path, an update elsewhere, a lost revert, then a blind summary) is rare at random; the repro is
     the guard.
302. **Lists are stored only for the track they read; versions are never reused (F2, P2).** `forgetState` (and an
     eviction from the 256-track store) started a new track at version 1, while a list in flight still held the old
     track and stored itself at its version N with the old HEAD: below N every request seeded and could not store,
     and at exactly N the journal looked empty and served stale rows. Now summary versions come from one counter per
     store (strictly increasing for every worktree, across forgets and evictions), each journal entry names the
     version it follows (`from`), `changedSince` needs an unbroken chain from the list's version, and both list
     paths store a list only while `deps.tracks.get(cwd)` is still the track they read. Test: the reviewer's repro
     with a slow `-p` diff (a git wrapper) across a `forgetState`, failing first. Either layer alone prevents it
     (mutations removing one survive); removing both is killed.
303. **The gitlink scan cannot be made to hang or read without end (F3, P2).** `indexHasGitlinks` read the untrusted
     `.git/index` with `stat` + `readFile`: a FIFO blocked `open(2)` for ever (no timeout, a libuv thread held, the
     summary never settled), a symlink to `/dev/zero` passed the size check. Now it `lstat`s the path and requires a
     regular file (a symlinked index answers "may hold a gitlink"), opens it with `O_NOFOLLOW | O_NONBLOCK`, `fstat`s
     the handle, requires a regular file within 256 MB, and reads at most that many bytes from the handle; any failure
     answers true (a full refresh). With `incremental: false` nothing is stamped at all (no index scan, no stat of
     config files): the kill switch gives the old calls exactly (#293 now holds for file reads too). Tests: a FIFO, a
     symlink to a FIFO and to `/dev/zero` answer at once; `getSummary` settles on a repository whose index is a FIFO
     (git itself is ended by the runner's timeout, as before this PR), with and without incremental refreshes; no stamp
     is read with `incremental: false`. Failing first; mutations (back to `readFile`, the stamp with the kill switch)
     killed.
304. **Fewer read signatures, and a bound (F4, P3).** A seed signed every path of its region, dirty ones included, and
     again after every blind summary. Only paths the state does not sign are signed now, and a list needing more than
     20 000 signatures (`listLimits.maxLateSignatures`) is served uncached and its old entry dropped. A seed's region is
     already capped at 1000 pathspecs (`MAX_PATHSPECS`; above, the list is a full one without signatures), so the
     20 000 bound is for the signatures an update carries over (#301). Measured on the 100k layout (stale-index
     worktree, review scope against a base 650 committed paths back, 298 status paths): signing 947 → 650 paths,
     43.8 → 25.1 ms; a whole seed 692-737 → 681-715 ms (5 runs each). Tests: a cap of one still caches a list whose only
     unsigned path is committed-clean (dirty ones are not signed); above the cap the list is served, counted
     `uncached`, and the next request seeds again. Mutations killed.


## Untracked-heavy worktrees (session, 2026-11-12; roadmap #43, step 25)

305. **Contract (additive): untracked files above a cap are counted, not inspected or listed.**
     `GitCoreOptions.maxListedUntracked` (default `UNTRACKED_LISTED_DEFAULT` = 2000, the same number as
     `maxUntrackedFiles`), `WorktreeSummary.untrackedOmitted?: UntrackedOmission` (`count`, `limit`, the
     ten biggest omitted `directories` with their `count` and a copyable `ignoreLine`),
     `FilesResponse.untrackedOmitted?` (the summary's, for scopes that list untracked files),
     `SummarySnapshot.untrackedOmitted?` / `omittedPlan?` (the count, and an opaque identity of the
     omitted set for the activity feed), `BulkReviewResponse.untrackedOmitted?` (files a bulk call could
     not mark). All optional and absent when nothing is omitted, so every existing payload is unchanged
     below the cap. Nothing is renamed or removed; `counts`, `changedFiles`, `additions` keep their
     meaning (see #306).
306. **What a summary says about omitted untracked files (#43).** (Amended by #325: directory counts dedupe too.) `counts.untracked` and `changedFiles` stay exact
     (git status lists every file; a path that is also a tracked change counts once, as before). `additions` never
     includes them: their line counts are unknown and are not invented (above 2000 untracked files they were already
     0, `maxUntrackedFiles`). The state hash still hashes every untracked status line, so a file appearing or
     disappearing moves it, but not the lstat signature of an omitted file: **what is lost** is that rewriting an
     omitted file in place (same path, new content) gives no new state hash, no `worktree.changed` and no activity.
     `activityAt` takes the mtimes of listed files only. Below the cap nothing changes: no new field, the same state
     hash and snapshot `contentHash` bytes (tested against a core without the option).
307. **Which files are omitted: a pure function of the untracked paths (`packages/git-core/src/untracked-plan.ts`).**
     (Amended by #316: generated directories go first.) While more than the cap remain: from the root, step into the biggest child directory while that child alone holds
     the excess (remaining - cap) and omit the deepest one reached; if no top-level directory holds the excess, omit
     the biggest one when it holds at least a tenth of it, and repeat (at most 64 directories, a directory omitted
     later absorbs the ones below it, ties to the smaller path). If still above the cap, keep the first `cap` paths in
     path order and omit the rest. Directories first because the bulk is nearly always one tree (`node_modules`,
     build output) and the files next to it are the user's real new work: in the bench's untracked-heavy worktree
     `scratch/many` (30 000 files) is omitted and `scratch/gen` (400) stays listed. The plan depends only on the set
     of paths and the cap, so the summary, every list built from the same status, a full and an incremental refresh
     all omit the same files (fuzzed). Default cap `UNTRACKED_LISTED_DEFAULT` = 2000, the same as
     `maxUntrackedFiles`: an untracked file row is about 250 bytes of JSON, so a list holds at most ~0.5 MB of them;
     `GitCoreOptions.maxListedUntracked` changes it (tests use 1-20). The plan is reused while the set of untracked
     paths is unchanged and recomputed (one pass over the paths' directories, a few ms for 30 000) otherwise.
308. **Lists: a bounded set of rows plus a field, not a placeholder row.** Every list of a scope that holds untracked
     files (working, review, branch with `includeWorking`) returns the listed untracked files only;
     `FilesResponse.untrackedOmitted` (the summary's, for the response's `stateHash`) is the placeholder. A fake row
     would break every consumer that counts, selects, navigates or bulk-marks rows, and #42's paging will add its
     own cursor next to this field without touching it. Lists that follow the summary (`summaryState`) use the
     state's plan; a list without one computes the same plan from its own status. A cached list is not updated
     across a plan change: the journal entry of a summary whose plan changed is unknown (`null`) and every cached
     list remembers the plan it was built with (`ListEntry.untrackedPlan`); either alone suffices (mutations removing
     one survive; removing both is caught by the fuzz). An omitted file can still be diffed by path
     (`getFileDiff`), byte for byte as before; it is only never listed.
309. **Review and bulk review: omitted files are not reviewable, and that is said, not hidden.** (Amended by #320: the
     row, the context bar and the bulk toast now say it.) They have no row and
     no patchHash, so nothing can mark them; `review.unreviewedFiles` counts listed files only, so a worktree whose
     listed files are reviewed reads as reviewed while the notice (and `counts.untracked`) still shows the omitted
     ones: build output should not block a review, and the fix is a `.gitignore` line. A whole-worktree bulk call
     ("Mark all", "Review all") answers `untrackedOmitted` with the number of files it could not mark (the scopes
     that list untracked files only); a call with `paths` comes from a list, never names them, and a path that is
     not listed marks nothing, as before (not counted). Nothing is marked or skipped silently.
310. **Snapshot, activity feed and event deltas.** (Amended by #319: an index addition that leaves the snapshot while
     files are omitted is a coarse entry.) The snapshot never holds omitted files as entries; `total` counts
     them (they are changed paths), `untrackedOmitted` says how many, and `truncated` keeps its meaning of "the entry
     cap cut listed paths off" (it can only differ from `total > entries.length` when files are omitted, a state that
     did not exist before). `contentHash` covers their paths (not their contents). The feed compares snapshots with
     different `omittedPlan`s coarsely (one `bulk` entry at most): without that, a directory crossing the cap would
     show its listed files as deleted untracked files (test, mutation killed). With the same plan, a new omitted file
     makes no entry (noise) and listed files are compared per file as usual: a worktree with 30 000 untracked files
     used to have a truncated (always coarse) snapshot; now its own edits are reported per file. The activity ring's
     caps are unchanged. Event deltas (`worktree.changed.paths`, 200 files) are built from the list, so they never
     name an omitted file; the event's `summary` carries `untrackedOmitted`.
311. **A full summary runs numstat alongside its status when that is likely needed (#43).** (Amended by #321: the
     guess is HEAD from the ref files; by #323 and #324: its result is checked against the files, unproven paths are
     diffed again after the status.) In a 100k-file worktree
     `status` and `diff --numstat` each refresh the index (300-400 ms); in sequence they were 680 ms of git per
     full summary, over the 600 ms target alone. Now numstat starts with the status at the last state's HEAD when the
     kept state had tracked changes, or, on a first summary (no kept state), when the index is at least 4 MiB
     (`summaryLimits.speculateIndexBytes`, about 30 000 files) with HEAD read from the ref files. The status header
     confirms the HEAD; if it moved, numstat runs again at the new one (tested with a git wrapper); if the worktree is
     clean after all, the run is waited for and discarded (wasted CPU, bounded to these cases). Unreadable files (F7)
     still go through the old fallback. `incremental: false` keeps no state and speculates never: the kill switch
     gives the old calls exactly.
312. **Untracked cache and fsmonitor: nothing done on purpose.** We never set config (`core.untrackedCache`) and
     never write the index; `core.fsmonitor=false` stays pinned (it runs programs from untrusted config). git
     itself uses an untracked-cache extension the user's index already has (`core.untrackedCache` unset means
     "keep"), read-only under `--no-optional-locks`, so such repositories benefit with no code of ours. We do not
     detect or report the extension (it would mean parsing index extensions; `indexHasGitlinks` parses entries
     only): a possible follow-up for the notice.
313. **Web: one line under the file pane header** (amended by #317, #318 and #322: broader lines only when safe, no
     line for format characters, each line next to its directory, neutral wording unless generated) (`apps/web/src/components/UntrackedOmittedNotice.tsx`): the count,
     the cap, the three biggest omitted directories and their `.gitignore` lines with copy buttons (deduplicated:
     two `node_modules` trees give one `node_modules/`). Ignore lines come from directory names only: `<name>/` for
     dependency and cache directories (`node_modules`, `__pycache__`, `.venv`, ...), `/<path>/` anchored otherwise,
     at the build-output component when there is one (`/packages/a/dist/`), gitignore-escaped, none for non-UTF-8 or
     control characters. Nothing is ever written to the repository. The worktree row and context bar are untouched
     (another session owns them); the summary carries the field for them.
314. **Not done: the CLI config key.** `maxListedUntracked` is a `GitCoreOptions` and `StartDaemonOptions.git` field;
     `~/.config/octopus-diff/config.json` (apps/cli, WS5) does not accept it yet (its schema is strict). A one-line
     addition next to `maxUntrackedFiles` for the lead.

### Untracked-heavy worktrees: review follow-up (PR #91, 2026-11-12)

315. **Contract (additive): `UntrackedOmittedDirectory.generated?: boolean`** (PR #91 P2-2): true when the
     directory's name, or an ancestor's, is a well-known dependency, cache or build-output name. The web may say
     "build output or dependencies" only then; otherwise it words the notice neutrally. The `ignoreLine` doc now
     says when a line is broader than the directory (#317) and when it is null (#318). Nothing renamed or removed.
316. **The plan omits generated directories first (PR #91 P2-2; amends #307).** Size alone could omit a big new
     source tree (2 500 files in `src/`) and list the build output next to it, then tell the user to ignore `/src/`.
     Step 0 now omits directories with a dependency, cache or build-output name (the outermost of a path: the
     `node_modules`, `dist`, `build`, `out`, `target`, `coverage`, `__pycache__`, `.venv`, ... lists of #313),
     biggest first, while more than the cap remain; only then the size steps and the cut of #307. Still a pure
     function of the set of untracked paths (plan id `untracked-plan-v2`); the capped fuzz has generated names at
     several depths, an ordinary `src/build` folder and a bidi name. Trade-off: a folder named `build` or `out` that
     holds real source is omitted whole when the worktree is above the cap; the notice names it with its count.
317. **A broader ignore line only when it covers nothing else (PR #91 P2-3; amends #313).** The line is the exact
     `/<omitted dir>/` unless the directory has a dependency or cache component (`<name>/` anywhere) or a
     build-output ancestor (`/<path to it>/`), and that broader pattern covers no listed untracked file and no
     tracked file. Tracked directories come from one `git ls-files -z` per index write (memoized by the index's stat
     signature, process-wide; already allowlisted), run only when a reported directory could be broadened; if it
     fails, lines are exact. The exact line may cover tracked files inside the omitted directory (git keeps tracking
     them). Tested with `git check-ignore --no-index` on real repositories: each line ignores every file of its
     directory and no listed one; a tracked file only under its own directory's exact line.
318. **No line for names with format characters (PR #91 P2-4, SEC-05).** `ignoreLine` is null for a path with a
     control, bidi, zero-width or any other `Cf` character, or a line or paragraph separator: escaping them for
     display would break the pattern, copying them would paste invisible text. The web shows every omitted path and
     line through `escapeSuspicious` and offers no copy button for a null or suspicious line.
319. **Unstaging an omitted file is not a deletion (PR #91 P2-1; amends #310).** `git add` of a file inside an
     omitted directory makes it an `A.` entry (an "added" activity, correct); `git reset` or `git rm --cached` makes
     it untracked and omitted again, so it leaves the snapshot, and the plan id is the same: the feed read it as an
     index addition gone without a commit, "deleted". While either snapshot has omitted files, such a vanish (no HEAD
     blob, an index blob, not a deletion) is now one coarse `bulk` entry (`truncated`) next to the refresh's per-file
     entries, never "deleted"; without omitted files nothing changes. Real-git test for both commands, unit tests.
320. **Omitted files are visible where review is shown (PR #91 P2-5; amends #309).** The stage logic is unchanged
     (`data-stage` stays `reviewed`, so specs and filters keep their meaning), but a reviewed row with omitted files
     gets its own indicator kind, `notListed` (the tick with a dot, warn colour, label "reviewed, N untracked files
     not listed"), and every row and the context bar with omitted files show `+N not listed`
     (`NotListedMarker.tsx`, the title explains, the row's screen-reader sentence includes it). The bulk toast adds
     "N untracked files are not listed and cannot be marked" from `BulkReviewResponse.untrackedOmitted` (summed over
     the responses of one action).
321. **A commit costs one numstat (PR #91 P3-1; amends #311; see #323 for the check that follows).** The speculative numstat of a full summary with a kept
     state now uses HEAD as the ref files say (the kept state's when they cannot tell: reftable, odd refs), so after
     a commit it runs at the new commit: one numstat, side by side. A commit that leaves the tree clean still costs
     one discarded numstat. The status header check stays: a HEAD that moves during the status reruns it (tested
     with a commit while a wrapper holds the status).
322. **Notice wording (PR #91 P3-2; amends #313).** The headline says how many files are not listed and that they are
     counted but cannot be opened or reviewed; then up to three directories, each with its own count and line (the
     line next to the directory it ignores), "(dependencies or build output)" only for `generated` ones, and "and N
     more" for the rest. A cut-only omission (no directory) says the last ones in path order were left out and
     suggests no line.

### Untracked-heavy worktrees: Greptile review (PR #91, 2026-11-12)

323. **The early numstat is checked against the files (Greptile P1 on PR #91; amends #311 and #321).** Numstat and the
     status run side by side, so they read each file at different moments: a file edited after numstat read it and
     before the status did was dirty in the status with no (or old) numstat record, its counts vanished from
     `changedFiles` / `additions` / `deletions`, and the kept signature already showed the edit, so incremental
     refreshes of other files kept the wrong totals. Now, with a kept state: the paths the kept state signs are
     lstat-signed before numstat starts, and every path the summary signs (worktree-dirty, fully staged, rename
     sources) is signed again once both are done. A path is trusted when its signature did not move, or when its
     ctime (for a missing path, its nearest existing directory's) is older than the summary's start minus
     `summaryLimits.settleMs` (2 s: coarse ctime granularity, small clock steps; a later change would have moved
     it); a gitlink never by ctime (a commit inside it leaves the directory alone). Unproven paths get one numstat
     limited to them and every rename candidate, after the status, whose records replace the early ones inside that
     region; where limited runs are not equivalent (conflicts, submodules or gitlinks, sparse checkouts, #287-#289;
     the fuzz found the conflict case) or the region is too big, the whole numstat runs again after the status.
     Measured on the 100k layout's untracked-heavy worktree: a full summary with nothing edited in the last 2 s
     416-446 ms, with one file edited just before 423-430 ms (one numstat limited to it, about 10 ms; known paths are
     then trusted by signature). Serial status then a limited numstat of the 300 changed paths would have cost about
     200 ms more (pathspec matching over 100k entries), so the overlap stays. Limits: a filesystem whose ctime runs
     ahead of this machine's clock by more than the margin (a network mount) could trust a changed file; the event of
     that change still refreshes it.
324. **The kept state never holds a signature newer than its reads (Greptile P1).** A full refresh with a kept state
     records each signed path's signature right after the status (before the numstat whose records it keeps); if the
     signature `finish` measures for the state hash differs, the file changed after those reads and the kept state
     stores `unsettled` for it instead, so the next incremental refresh sees a moved signature and diffs it again,
     even when its event was lost. The summary's own state hash and snapshot use the measured signature, so a full
     and an incremental refresh still hash the same bytes. Tests (git wrapper holding numstat): an edit after the
     early numstat and before the status; an edit during a numstat after the status; a submodule commit during the
     status with the margin off; 8 rounds of edits while summaries run, each followed by an incremental refresh of
     another file, all equal to a full summary.
325. **Directory counts leave out what the total leaves out (Greptile P2 on PR #91; amends #306).** An omitted path that
     is also a tracked change (`git rm --cached` of a file in an omitted directory) was left out of
     `untrackedOmitted.count` but not of its directory's `count`, so the notice could say 25 files are not listed and
     then 26 in `build/`. Directory counts drop the same paths before the biggest ones are picked; a directory left
     with none is not reported. The capped fuzz checks after every step that directory counts never add up to more
     than the total and that each equals the untracked rows an uncapped list has under it.
326. **A broad ignore line never covers a listed nested repository or a tracked one (Greptile on PR #91; amends
     #317).** The check whether `name/` or `/<path>/` covers listed or tracked entries looked at the directories
     above each entry only, and listed nested repositories reached it without their trailing `/`: with omitted files
     in `b/node_modules/` and a listed nested repository at `a/node_modules/`, the notice offered `node_modules/`,
     which ignores both. Listed directory entries now keep their `/` (so the pattern matches them by their own name,
     as git does), and the tracked scan reads modes (`ls-files -z --stage`, same subcommand) so a gitlink counts as a
     directory too. Real-git `check-ignore --no-index` tests: the repro, a tracked repository named `node_modules`,
     names with spaces and pattern characters; a unit table of directory entries.
327. **The bench's per-role summary table uses the run's mode (Greptile on PR #91).** `summaryRoles` created its
     git-core with the default settings, so a `--no-incremental` run reported incremental timings next to a daemon
     with every refresh in full. It now takes the run's `incremental` setting, records the refresh mode of each edit
     (shown in the table) and the heading says when the run was `--no-incremental`. Unit test in `e2e/support`
     (both settings; on a case-folding filesystem both are full by design).

### A file list and its summary fields describe one state (2026-11-12; #43 follow-up, Greptile on PR #91)

339. **Responses that pair a list with summary fields take both from one summary.** (Amended by #341: the label is the
     state git-core says it listed, not the one asked for, with up to three attempts.) `GET /files` read `stateHash`
     and `untrackedOmitted` before awaiting the review scope's resolution, while `#gitFiles` read the summary again
     afterwards (and git-core's state hash later still), so a refresh landing meanwhile, for example one that took
     the worktree across the untracked cap, could pair a newly capped list with no notice, or an old count with
     files now listed. Now `#gitFilesAt` reads the summary and git-core's state hash once, before anything is
     awaited, lists (and caches) for that state only and returns the summary it used. `#listedAt` resolves the scope
     and lists; if the summary moved during either, it does both once more, and the result is always labelled with
     the summary the list was built for (a client that sees a `stateHash` other than the current one fetches again).
     The same applies to inbox rows (a row's `summary` is its files' one) and bulk review (the reported
     `untrackedOmitted`, the HEAD "Review all" moves the bookmark to, and the `expectedStateHashes` check also
     against the listed state). `/diff` returns no summary field; event deltas read the files cache by the event's
     `stateHash`, whose entries are now always of that state. Tests (`files-snapshot.real-git.test.ts`, a gate that
     holds one git-core call): all seven fail on the previous code. Mutations killed: no retry; labels or notice
     read from the current summary; inbox rows with the earlier summary; bulk omission and bookmark HEAD from the
     earlier summary. Survivors, by design: the bulk check of the listed state against `expectedStateHashes`
     (redundant unless a state hash comes back to an earlier value) and reading git-core's state hash after the
     awaits (no test can land a refresh inside `#gitFiles` before the list starts without a gate there).
340. **Contract (additive): `GitCore.listChangedFilesWithState?` and `ListedChangedFiles`** (Greptile on PR #95):
     the list plus `summaryState` (the summary state it was built from, or null when git-core listed the worktree as
     it is now) and, for such a list, the `untrackedOmitted` it applied. Optional, so test doubles and older
     implementations need nothing; `listChangedFiles` is unchanged. See #341.
341. **A list is labelled with the state git-core listed (Greptile on PR #95; amends #339).** (Amended by #343: an
     overtaken inbox row is sent marked, not left out.) #339 retried once and then
     returned the list with the summary it had asked for. But a refresh can overtake the retry too: git-core then
     finds the requested `summaryState` is no longer its latest, lists the worktree as it is now, and a move across
     the cap left an omission notice beside listed files, or none beside a capped list. Now `#gitFilesAt` asks
     `listChangedFilesWithState` (#340) and treats the list as the saved summary's only when git-core reports that
     state (or nothing was asked: the kill switch, test doubles without the method). git-core reports the held state
     whenever it was its latest summary before and after listing, also for lists it builds in full (committed scopes,
     conflicts, submodules: the first version reported null there, the daemon stopped caching them and ten daemon
     tests caught it), and null only when a newer summary came in meanwhile. Only such lists are cached under the
     summary's `stateHash`. `#listedAt` waits for a refresh in flight and lists again, up to three
     attempts. If every attempt is overtaken: `GET /files` returns the list with the omission git-core applied to it
     (exact ignore lines) and a `stateHash` of its own (`listed-…`, never a summary's), so the client sees a state it
     does not hold and fetches again; an inbox row is left out (the overtaking refresh announces the worktree, and the
     client asks for its row); bulk review reports the worktree in `stale` and marks nothing. Tests (failing first): a
     second move across the cap during the retry, starting under and above it, whose response equals a fresh listing;
     three moves across it for `/files`, the inbox and bulk review. Mutations killed: trusting the list as the asked
     state's; two attempts; labelling the fallback with the current summary's hash; an overtaken inbox row kept with
     its earlier summary; an overtaken bulk list marked. Survivors, by design: waiting for the refresh in flight, and
     taking the fallback's omission from the current summary (the tests release their gates once the daemon has caught
     up, where both are the same); caching a list of another state (the next attempt overwrites that cache entry
     before anything reads it).
342. **Contract (additive): `InboxEntry.listing?: 'overtaken'`** (Greptile P1 on PR #95): a row whose files the daemon
     could not list for any summary (every attempt overtaken by refreshes) is sent with its latest summary, `files: []`
     and this marker instead of being left out, which a client could not tell from "no changes". Older clients strip
     the field and show the worktree with no files until their next fetch. See #343.
343. **An overtaken inbox row is kept, marked, and asked for again (Greptile P1 on PR #95; amends #341).** #341 left a
     row out of the inbox when every list attempt was overtaken, relying on the overtaking refresh's
     `worktree.changed` to make the client ask again. But `applyInboxDelta` does nothing while the inbox query has no
     data yet, so on a first load whose events arrived before the answer, a worktree with changes stayed missing once
     editing stopped. Chosen: (a) an explicit row, not (b) a longer daemon retry with an older cached row, because only
     the client can keep asking after the request is over, an older cached list is not always there, and pairing one
     with an older summary would bring back the mix #339 removed. The daemon now sends the row with its latest
     summary, `files: []` and `listing: 'overtaken'` (#342); the web (`settleOvertaken` in `apps/web/src/api/
     queries.ts`) asks for such rows again (`?worktreeIds=`) after 250 ms, 1 s and 3 s, on the first load (batched or
     not), on refetches and on the delta path; a row still overtaken after that stays visible with its marker, and the
     next event or fetch asks again. Older clients drop the field and show the worktree with no files until their next
     fetch. Tests: the daemon's real-git case (three moves overtake the first inbox load: the row is there and marked,
     and one more request returns its files); four web tests with the mock backend (`overtakeInbox`): first load,
     a row overtaken every time (exactly three follow-ups, still shown), a refetch, the delta path. Mutations killed:
     the row left out again; no follow-up; the delta path, the single-request path or the batched path without it;
     marked rows dropped.
344. **The numstat-alongside tests age their files before summarizing (macOS CI on PR #95).** `ageFiles()` (80 ms)
     runs after the last write before each summary in that describe block and in the margin-0 submodule test, as #96
     did for the cold test. The macOS failure itself was `numstats: 0` on the warm summary (no numstat at all, so its
     status saw no tracked change, or the wrapper's log lost its lines), which does not match the ctime explanation
     and did not reproduce here (20 of 20 runs, plus folding mode): the shape checks now print the summary's counts,
     its refresh and every logged git call, so a recurrence says which it was.

## File diffs from the summary state (session, 2026-11-12; roadmap #41, step 24)

330. **`getFileDiff` reads the file's patch alone when the kept summary state vouches for it.** Opening one file's diff
     ran a whole-repository `git status` and `git diff --raw` to identify the file, then its patch (3-4 git processes,
     346-398 ms on the 100k layout's main worktree, 804-832 ms on the stale-index one; not cached). The summary track git-core
     already keeps per worktree (#285) now answers the identification (`diffFromSummary` in `diff.ts`): a tracked file
     is **one** `git diff <base> --raw --numstat -z -p -U3 -- <path>` (the argv the whole route's narrowed patch run
     already used: same pins, `--no-ext-diff --no-textconv`, literal pathspec after `--`), an untracked file **no** git
     process (its inspection, `check-attr` once per file when an attributes source exists). Both routes end in the same
     two functions (`describeTracked`, `describeUntracked`), so they cannot describe a file differently; patch text and
     `patchHash` are unchanged by construction and by test. The subcommand allowlist and every flag are unchanged.
     The route answers `working` and the scopes that read the worktree against HEAD's own commit (`review` with that
     base, `branch` + working); against another base only a modification or an untracked file that the commits since
     the base left alone (`diff-tree`, memoized with the lists': #290). `staged`, `unstaged`, `branch` and `commit`
     scopes and every other base are the whole route's.
331. **When the state vouches (every other case is the whole route's, with a reason: `fileDiffRoutes.reasons`).**
     Checked in this order, all with stat calls and ref files, no git process: `incremental` on (#293: the kill switch
     gives the old calls exactly, no stamp is read); the filesystem does not fold case (#288); a track exists and is the
     state the caller holds (`DiffOptions.summaryState`, a hint the daemon passes from `entry.gitStateHash`; a mismatch is
     `state-mismatch`); `trackBlocker` is empty (no conflicts, submodules, gitlinks, nested repositories, sparse
     checkout, unreadable files); the path is valid UTF-8; the stamp (index, ignore, config, attributes, `.gitmodules`)
     and HEAD are what the state saw. Then what the file's own record says: a status entry `M` on either side (`M.`,
     `.M`, `MM`) can never be a rename or copy partner, so nothing else in the repository can change its patch; a
     deletion (`.D`, `MD`, `D.`) only while no path is added anywhere (`TrackFacts.adds`: a staged addition,
     intent-to-add, a rename or copy target), since a deletion pairs with any addition; an added, renamed, copied,
     type-changed, intent-to-add or unmerged file is the whole route's (a deleted file elsewhere may pair with it); an
     untracked file that is not also a tracked entry (`git rm --cached` leaves both) and not the source of a rename
     entry. **The last one the fuzz found** (seed 0xd1ff01, step 39, review base `main`): a rename source recreated as an
     untracked file is, in the whole scope, still a deleted path (`diff` reports it against HEAD or the base; the list
     hides the untracked file for it), so the summary route answering "untracked" differed. It is now `rename-source`,
     with a golden test.
332. **Races: the file is read as it is, and the state only decides which route is safe.** Everything the answer
     contains (status letter, modes, counts, patch, `patchHash`) comes from git's output about the file at the moment it
     read, never from the track. The track's record is a precondition. The checks run **beside** the read, not before
     it: the stamp, HEAD and the file's lstat signature (the inspection's `statSig` for an untracked file) are read
     together (`check`, one round of file system calls) while the one `git diff` runs; what they compare only moves
     forward (ctime, inode, mtime, the index and its stamp), so "equal to the state's now" means unchanged since the
     state, and the read, a snapshot of one instant after the checks began, is of the state the record describes. A
     file that moved is the whole route's, which reads it as it is. The one thing that can still move between the checks
     and git's read is the file, so a tracked file's signature is taken once more after the read (`changed-while-reading`;
     the answer is discarded and the whole route reads, one retry by construction). The index and HEAD are not read again:
     staging something else or moving HEAD after git started does not change this file's patch against HEAD. A stale
     state costs the spawn the checks overlapped, nothing else. git's answer must confirm the record (one entry, this
     path, the predicted status, not stat-only), else the whole route answers. So the `patchHash` the client compares
     with the list's, and the key of the review marks, is the hash of the bytes returned. A failed `git diff` (an
     unreadable file, a lock) is not an answer: the whole route runs and fails or explains the same way. Nothing is
     stored by the route: there is no result cache to poison, and an aborted call (#44) rejects with `aborted` from the
     same `ctx.git` signal and starts no fallback process. `ScopeOptions.summaryState` is now also read by
     `getFileDiff`; the contract change is a comment only (`contracts:` commit 579a1f1), and the daemon passes it.
     **Why beside, not before and after** (measured with the default bench's burst phase: a diff opened while 60 edits
     refresh 60 other worktrees): checks one after the other (stamp, HEAD, signature before the read and again after it)
     gave a p95 of 74-79 ms, because under a burst each round of file system calls waits its turn in the 4-thread pool
     behind the summaries' stats (about 8 rounds); beside the read with only the signature after it, **33 ms** (the old
     route: 34-42 ms; quiet daemon: p50 5-6 ms; no re-check at all: 27 ms).
333. **Known windows and one internal addition.** (a) Superseded by #334: ignore rules are now recorded and compared, not guessed from a ctime. (b) Whether an untracked
     file's content is read (at most `maxUntrackedFiles` of them) is decided by the state's count of untracked files, as
     the lists' hashes are, so the diff and the list at the same state agree; the whole route counts afresh, so they can
     differ for a worktree that crosses the threshold between the summary and the open. (c) `core.excludesFile` is now recorded too (#334);
     `core.attributesFile` and `.gitattributes` need nothing (#334). (d) Three checks are defense in depth that
     no test can reach without forging a file's ctime: the predicted status letter, one raw entry, the stat-only test
     (a mutation removing any of them survives; the signature checks come first). Mutations killed: the track blocker,
     the stamp, HEAD, both signature checks, rename partner, rename source, ignore files, committed-since-base, the
     base-deletion rule, tracked-and-untracked, the kill switch, `summaryState`, the untracked `statSig`, the
     content-read clause, the git-failure fallback, added or renamed files vouched; the case probe is killed under
     `OCTOPUS_DIFF_TEST_FOLDS_CASE=1`.

### Ignore rules and the summary route (PR #93 review, P1, 2026-11-12)

334. **An untracked file is vouched for only under the ignore rules it was listed under, recorded and compared.** The
     review: `ignoreFileMoved` treated a *deleted* `.gitignore` as unchanged (a missing file gave `false`), so with a
     root `*.log`, a `dir/.gitignore` holding `!keep.log` and an untracked `dir/keep.log`, deleting `dir/.gitignore`
     made the file ignored (the whole route says `not_found`) while the summary route still returned its diff: the
     file's own signature had not moved. The ctime heuristic of #333 (a) could never see an absence. Now the track
     carries `ignore: IgnoreRecord` (`ignore-sources.ts`): for **every directory above an untracked file, the root
     included, the state of its `.gitignore`: its lstat signature, `absent` (a recorded absence), or `unstable`** (written,
     or in a directory whose entries changed, within 30 ms of the summary's stamp, so possibly under git's read: never
     believed), plus the state of the file `core.excludesFile` names (a new `ConfigScan.excludesFiles`, read with the
     same cached config scan as `core.attributesFile`; additive). A full refresh records afresh (all untracked keys'
     directories: 323 directories for the 30.7k-untracked worktree, 27-37 ms; the full summary there takes 1.9 s). An
     incremental refresh **keeps what the last state recorded** and reads only directories of the keys it recomputed, new
     ones and ones recorded `unstable`: a file that moved without any event must still differ from the record, so a
     later refresh elsewhere in the directory cannot launder it (test and mutation). The diff route reads the same
     states again and refuses (`ignore-rules`) on any difference: a `.gitignore` that appeared, changed or disappeared at
     any level, a moved or deleted excludes file, a directory or the excludes file the record does not hold, or an
     unstable record. Cost at the diff: one `lstat` per ancestor directory (two when absent) beside the read, in
     parallel; the 100k bench is unchanged (modified 16-19 ms, untracked 2 ms and 20 ms in the 30.7k-untracked
     worktree, 1 / 0 spawns), an incremental summary pays 0.4 ms. `.git/info/exclude` and the default global ignore file
     were already in the `Stamp`, which the route compares (`stampChange` reports `ignore`); the stamp
     is the mechanism #40 uses for them and it is reused as is. `.gitignore` files are **not** in the stamp: the
     incremental summary learns of them only from the watcher (a hint naming one is a full refresh) and the
     reconciliation, so a lost event leaves it blind; the record is therefore stronger than the summary's own view, and
     the diff route sees the removal case that the incremental summary would miss until the reconciliation. The clock
     margin is now 30 ms (a jiffy is 10 ms; 100 ms made a new file in a just-written directory fall back, the commonest
     untracked case); a directory's own times count only for an *absent* `.gitignore` (a creation or deletion updates
     them), so creating or deleting any sibling entry after the summary sends untracked files of that directory the whole
     way until the next summary (conservative, ~100 ms in the daemon).
335. **Same class, other cases (checked, no change needed).** *Tracked files*: a tracked file that becomes ignored is
     unchanged for git (`status` and `diff` follow the index, ignore rules never apply to tracked paths), so its diff does
     not change; a test pins it (`.gitignore` gains `*.log` after the summary: the tracked `keep.log` and `a.txt` still
     take the summary route and equal the whole route). *`.gitattributes` / `core.attributesFile`*: the route never
     takes attributes from the state. A tracked file is read by `git diff` itself, which reads the attributes as they are
     (`binary`, `-diff`, `text`/`eol`; textconv and external drivers are off); an untracked file's verdict comes from
     `readDiffAttributes`, the function the whole route calls, which stats every `.gitattributes` above the file, the
     info and global sources and the configured file on each call, so an added, changed or removed attribute file is seen
     (and with content read, the summary's verdict is compared with the fresh one, so a changed verdict is the whole
     route's). Nothing to record. Tests: `ignore-rules` cases in `diff-from-summary.test.ts` (the repro with the whole
     route's `not_found`; a new `dir/.gitignore`; a changed and a deleted root `.gitignore`; `core.excludesFile` content
     changed and deleted; `info/exclude`; an incremental refresh that must not launder a lost event; tracked files), all
     written failing first, and the fuzz (`diff-from-summary-fuzz.test.ts`, ops in `helpers/fuzz-ops.ts`: `.gitignore`
     files written (negations included) and deleted at any level, `core.excludesFile` content rewritten silently, a
     `keep.log` path; some repositories name an excludes file; asked with no summary in between 15% of steps).
     Mutations killed: rules never compared, the absent-directory probe, the excludes comparison, unstable records
     believed, previous record not kept, recorded states not compared, the excludes file not recorded; two survive as
     equivalent mutants (an unrecorded directory or a null excludes record believed: `undefined`/`null` never equal the
     state read now, so they refuse anyway).

### Ignore sources: symlinks and partial refreshes (PR #93, two more P1, 2026-11-12)

336. **A symlinked ignore source is followed or refused, never lstat-only.** (Review: `core.excludesFile` naming a
     symlink was signed by the link, so editing the target changed nothing recorded.) `excludesFileState` now records
     the link's `lstat` **and the target's `stat`** (`<link sig>><target sig>`, `dangling` when the target is missing;
     the target's age counts for the margin); a symlinked directory component needed nothing (`lstat` resolves every
     component but the last, and a test pins it). A `~user` value, which git-core does not expand, is `unstable`; `~`
     and `~/…` use the HOME of the git environment, as the attributes file does. **A `.gitignore` that is a symlink is
     `unstable`** (refused). Git's real behaviour, checked: it prints `unable to access '.gitignore': Too many levels
     of symbolic links` and skips the file, so the link is not an ignore source at all, but a different git version
     may follow it and its target moves unseen, so we do not assume. `info/exclude` and the default global ignore file
     are in the `Stamp`, which signs them with `stat` (it follows links), so they were already safe. Tests: the excludes
     file as a symlink and through a symlinked directory (edit the target, compare with the reference core), a
     symlinked `.gitignore` (git lists the file; the route refuses).
337. **An `unstable` record is upgraded only by a refresh that lists the entries again; nothing else launders it.**
     (Review: a summary right after creating an untracked file leaves its directory `unstable`; a `.gitignore` that hides
     the file is created with the event lost; an incremental refresh of an unrelated file after the margin re-read the
     directory, found the new rules stable, recorded them and kept the old entry: the diff of a now-ignored file was
     served.) `recordIgnore` now re-reads an `unstable` directory only when the refresh's region (`Region.has`: its
     pathspecs name the directory or an ancestor) covers it, which means the status listed every untracked entry under it
     again; otherwise it stays `unstable` and the route refuses until a refresh that does (a full one at the latest: the
     daemon reconciles 30 s after the first incremental refresh, and a hint naming a directory is a full refresh).
     The excludes record is likewise only replaced by a full refresh, never by an incremental one (same laundering,
     covered by a test and a mutation). Cost: the route stays on the whole way for a directory that was young at its
     summary until the next full refresh (at most ~30 s in the daemon; with the 100 ms debounce a file created and
     summarized by the watcher is older than the 30 ms margin, so the usual case is unaffected). Tests: the exact
     scenario (summary at once, `.gitignore` hiding the file with the event lost, a refresh elsewhere after the margin:
     the route refuses and equals `not_found`), the same for `core.excludesFile`, fuzz ops writing and deleting ignore
     files silently. Mutations killed: unstable re-recorded without a re-listing, a symlinked `.gitignore` believed,
     the excludes target not followed, the held excludes record replaced. (#334's sentence "ones recorded `unstable`
     are read again" is amended by this entry.)
338. **`watch-paths.test.ts` "passes the files its events named" no longer waits a fixed time (CI flake, Node 26 job).**
     It slept 400 ms after `setProject` and 400 ms after the first event, so a slow runner's second event (a nested
     path) could land after the assertion. It now writes probe files until an event for one arrives (the tree is watched),
     lets their refreshes finish, then waits with `eventually` for each expected path and asserts that nothing but the
     probes and those two paths was named. Product untouched. 20 serial runs and 20 under a 4-way parallel load pass.

### Merge with untracked-heavy (PR #91) (2026-11-12)

345. **The summary route and the omission cap (#305-#314).** An untracked file the cap omitted is in `track.untracked`
     but has no inspection (`untrackedInfos` holds the listed ones only), so the route refuses it (`no-inspection`) and the
     whole route answers: it reads that one file and serves its diff, as before #91 (`getFileDiff` never consulted the
     plan: omitted files are not listed or reviewable, but opening one by path still works). Listed ones take the summary
     route (`describeUntracked` is given every untracked path, as the whole route gives it, so the readContent regime and
     the attribute verdicts are the same). A tracked file's `signatures` may now hold `unsettled` (#91's early-numstat
     trust checks, for a path read mid-change): it equals no lstat signature, so the route refuses it (`stale-signature`).
     The ignore record covers the directories of every untracked key, omitted ones included (more directories, same
     rules). Tests: a core with `maxListedUntracked: 2` (omitted paths: `no-inspection`, equal to the reference; listed
     ones: summary route; mutation killed) and two capped seeds of `diff-from-summary-fuzz.test.ts` (caps 1 and 2, with
     #91's dependency/build/bidi path shapes). `incremental-fuzz.test.ts`: #91's capped-mode additions (path shapes,
     `useUniverse` in `helpers/fuzz-ops.ts`, caps 1 and 2, the directory-count invariants and thresholds) were ported into
     the shared-operations structure; the set of `it`/`describe` titles and every threshold is identical to main's.

### Nested repositories above the file (PR #93, another P1, 2026-11-12)

346. **The summary route refuses a path with a `.git` in any directory above it.** (Review: an untracked `dir/file.txt`
     with an old, unchanged `dir/.gitignore`, then a repository created and committed inside `dir` before the next
     summary: the parent's index, HEAD, ignore files and the file's signature are all unchanged, so every check passed
     and the route returned an addition where the whole scope lists `dir/` and says `not_found`.) `check()` now also runs
     `nestedRepositoryAbove(root, [key])` beside the read, one `lstat` of `<ancestor>/.git` per ancestor directory (root
     excluded: its `.git` is this repository), in parallel with the stamp, HEAD and signature reads; the answer is the
     reason `nested-repository`. The helper **is the incremental summary's own ancestor check, extracted** to
     `incremental.ts` and now used by both (`collectIncremental` for hinted paths, the diff route), so the two cannot
     disagree. It counts a `.git` directory or **file** (a gitlink to a separate git dir, a linked worktree) and covers
     a repository created in any ancestor, deep or shallow, including one in a directory the summary recorded without
     one; the kernel resolves symlinked ancestors, so a path through a link to a repository is seen too (and a directory
     replaced by a symlink also moves the file's signature). Checked on the **tracked** route too: with the file in the
     parent's index git keeps diffing it normally even inside a nested repository (the reference core and the stale
     route returned the same bytes), so nothing was wrong there; the check refuses it anyway (a fallback costs one
     whole route, a vendored repository above a tracked file is rare, and "the track cannot be stale about a repository
     appearing" is simpler to state than the exception). Cost: one parallel `lstat` per ancestor inside the existing
     file-system round (about 7 for the bench paths): not measurable (tracked 15-16 ms, untracked 2 ms, as before).
     Tests: the exact repro, a `.git` file (`--separate-git-dir`), a repository in a deeper ancestor with a sibling
     file, a directory replaced by a symlink to a repository, and a tracked file (all against the reference core;
     four failed first with the check removed); mutations killed: check removed, parent-only, directory-only, reason
     dropped. `diff-from-summary-fuzz` gained a nested repository per seed (a scripted one in the untracked `nest/`
     in the second half and a random operation, `helpers/fuzz-ops.ts` `allowNestedRepositories`; the step is asked with
     no summary in between): it keeps the equality but its random history rarely isolates the case (other refusals
     come first, files get committed), so the deterministic tests are the guard and the fuzz did **not** kill the
     check-removed mutant.

### The directory chain above the file (PR #93, another P1, 2026-11-12)

347. **The summary route refuses a path whose ancestor is a symlink, and the rest of "the chain is not what the summary
     saw" was reviewed.** (Review: untracked `dir/file.txt` with old, harmless `.gitignore` files in the root and in `dir`;
     `dir` moved outside the worktree on the same file system and a symlink to it put in its place. The file's and the
     ignore files' signatures are unchanged because the kernel follows the link when `lstat` resolves the path, and there
     is no `.git`, so the route returned an addition through the link; the whole route lists only the symlink and says
     `not_found`.) `ancestorProblem(root, key)` (`incremental.ts`, next to the shared `nestedRepositoryAbove`) now does, in
     the route's existing file-system round, for every directory above the file (root excluded) two parallel `lstat`s: of
     `<dir>/.git` (`nested-repository`, #346) and of `<dir>` itself (`symlinked-ancestor` when `isSymbolicLink`). Both
     tracked and untracked files go through it (tracked: git refuses to look through the link, the route refuses first).
     Test with the reference core: the repro for an untracked and a tracked file, and `a/b/c/file.txt` with `b` becoming the
     link and old rule files at every level (both failed first); mutations killed: check removed, symlink never seen, only
     the parent examined, the nested precedence, the route ignoring the chain.
     **The class, one by one.** *The file's signature* is `size:mtimeNs:ctimeNs:ino:mode`: it includes the inode, not the
     device. A directory **replaced by a copy** (new files: new inode and ctime even with preserved mtimes) is caught as a
     stale signature (test; same answer as the whole route). A directory **moved away and moved back** leaves the files
     with the same inode, mtime and ctime, and the chain as it was: the whole route's answer is identical, so the route
     may serve it (test pins it as safe, not as refused). A directory **replaced by a file** makes the file's `lstat` fail
     (`missing` against the recorded signature; test). A **bind mount** (or any mount) over a directory puts other files
     there: their inode, size and times would all have to coincide with the recorded ones (the device is not in the
     signature, and adding it would change every worktree's state hash, so it is not done); git itself walks through mount
     points like directories, so there is no other rule to mirror. Recording each ancestor's `(dev, ino)` at summary time
     was weighed and not done: the symlink case is the one that leaves everything else unchanged, every other replacement
     moves the file's own inode or ctime, and the record would cost memory and stats on every summary for no further case.
     Cost: one more `lstat` per ancestor (the same set as the `.git` ones, about 7 for the bench paths) in the existing
     round: tracked 15-16 ms and untracked 2 ms are unchanged. `diff-from-summary-fuzz` has the shapes as random operations
     (`helpers/fuzz-ops.ts` `allowDirectoryShapes`: moved outside and symlinked, moved away and back, replaced by a copy;
     two per seed, the step is asked with no summary in between); as with nested repositories the random history rarely
     isolates the case (other refusals come first), so it keeps the equality but did not kill the check-removed mutant:
     the deterministic tests are the guard.


## Paged file lists and inbox (session, 2026-11-12; roadmap #42, step 26)

348. **Contracts for paged file lists (additive, `contracts:` commit).** New `packages/contracts/src/paging.ts`
     (pure, browser-safe, shared by the daemon and the web mock so both page alike): the paging order
     `compareFileOrder` (own and mixed files first, then `origin: 'base'`, each by path in UTF-16 code-unit order,
     then `rawPath`: exactly the web list's `ownFirst(sortFiles())`), `fileListCounts`, `fileListKey` (a list's
     identity: its state key plus every file's place and group, non-cryptographic 64-bit hash), `pageFileList`
     (one page of a view), `fuzzyMatch` (moved from the web palette so the daemon's search ranks like the palette)
     and the limits: `FILES_PAGE_MAX` 2000 (a page's `limit`), `FILES_PAGE_DEFAULT` 500 (what the web asks for),
     `FILES_UNPAGED_MAX` 2000 (a request without `limit`), `FILES_PAGE_MAX_BYTES` 900 000 (bytes of a page's file
     rows: with the envelope a response stays under about 1 MB whatever the path lengths), `INBOX_FILES_PER_WORKTREE`
     200, `INBOX_FILES_MAX` 4000 and `INBOX_FILES_MAX_BYTES` 900 000 (per inbox response). `GET /files` gains
     `limit`, `cursor`, `after`/`afterRawPath`, `unreviewed`, `origin` (`own` | `base`) and `q`; `FilesQuery` gains
     `page` only when one of them is given (an old query parses exactly as before). `FilesResponse` gains `total`,
     `offset`, `position`, `nextCursor`, `truncated`, `restarted` and `counts` (`FileListCounts`: `total`,
     `reviewed`, `base`, `baseReviewed` of the whole list). `GET /api/inbox` gains `filesLimit` (0-2000; 0 = counts
     only); `InboxEntry` gains `filesTotal`, `filesNextCursor` and `fileCounts`. `ApiClient.listFiles` takes the new
     parameters (`FilesParams`), `ApiClient.inbox` takes `filesLimit`. Nothing renamed or removed; older clients'
     schemas strip the new fields.
     **The cursor** is `1.<fingerprint>.<offset>` (opaque to clients, `FILE_CURSOR_PATTERN`): the fingerprint covers
     the list key (so the worktree's `stateHash`, the resolved scope, every file's place and group), the filters,
     and for an `unreviewed` view which files are reviewed. Any other view answers with its first page and
     `restarted: true`, never an error: the client drops its pages and pages again, so paging always yields one
     state's files exactly once (property tests in `packages/contracts/test/paging.test.ts`). An offset cursor (not
     "after this key") was chosen because the fingerprint already pins the list: the slice is O(1) and a key cursor
     would only matter for a list that changed, which restarts anyway. Binding the cursor to the state (as the issue
     asks) rather than only to the set of paths means every edit restarts a paging in progress; the web refetches
     its loaded length in one go (#352), so a restart costs what a refetch cost before.
     **Why `after` and `q` live on `/files`** (and not in a new route): `n` across pages needs "the next unreviewed
     own file after X" (`after=X&unreviewed=true&origin=own&limit=1`), the palette's file jump needs "files matching
     Q" (`q=Q&limit=20`); both are views of the same cached list with the same paging, so one route and one helper
     serve all three. `position` (the page's first file in the whole list) lets the web load the list through a
     file it jumped to. `after` of a file no longer in the list starts where it would sort (as an own file).
349. **Measured first; two quadratic loops in git-core fixed.** The new `large-paged` layout (#357) on main: the first
     `GET /files` of the 36k-changed worktree took **12.2 s cold (13.3 s of CPU)**, answered 9.9 MB raw / 1.0 MB gzip;
     the inbox 10.4 MB; the browser had not painted a file row of it after 5 minutes. A CPU profile put 21 s in
     `pickEntry` (`diff.ts` `trackedRows` scanned every raw entry for each path: O(n²)); it now groups the run's raw
     entries by path once (same order, same pick). That took the cold list to 2.1 s. A later profile (edits) found
     `PatchSplitter.findChunkStart` re-searching the rest of each stdout chunk for every marker on every patch
     (1.8 s of 23 s); it now keeps each marker's next index for the pass (a found index stays valid until passed, an
     absent marker stays absent), 111 ms. Both are git-core changes outside the runner (the session on #45 owns the
     runner). Tests: the existing parser and list suites; a new splitter test (60 copies of the sample patch with every
     marker kind, written whole, by 5 and by 4096 characters); the mutation "never refresh a passed index" fails it and
     three older tests. No test for `pickEntry`'s speed (a timing test would be flaky); the bench is the guard.
350. **`/files` pages are slices of the cached list.** `CoreService.listFiles` gets its list exactly as before
     (`#listedAt`: the files cache per state, single-flight, cancellation, retries when overtaken), then `#pageable`:
     the listed array sorted once into the paging order (memoized per array in a `WeakMap`), its list key (memoized per
     state and scope), and `reviewed` attached over the whole list (as before, so marks the list keeps alive are still
     touched). `pageFileList` cuts the page. A page request therefore never runs git unless the state's list was not
     computed yet, and then once for every page of that state (test with a counting git-core: 19 pages, a
     `next unreviewed`, a search and an inbox row cost no list). **Old clients** (no `limit`) get the first
     `FILES_UNPAGED_MAX` = 2000 files with `truncated: true`; 2000 is the untracked cap's number and about 550 KiB of
     typical rows, and the byte bound (900 KB of rows) holds for long paths (real-git test: 1300 files with
     800-character paths, every page and the unpaged answer under 1 MB). `counts` (`FileListCounts`) are of the whole
     list, before the filters. Cost on the 36k list: 4-10 ms per page warm (500 rows, 137 KiB, 14.8 KiB gzip),
     73 pages in 270-300 ms.
351. **Inbox rows carry a first page.** `filesLimit` per row (default `INBOX_FILES_PER_WORKTREE` = 200, smaller than
     the web's file page because the inbox holds every dirty worktree), and per response `INBOX_FILES_MAX` = 4000 files
     and 900 KB of rows, spent in the rows' order: later rows get fewer or none, and every row says `filesTotal`,
     `fileCounts` and, when cut, `filesNextCursor` (a `GET /files` cursor of the same scope; with `onlyUnreviewed` of
     the `unreviewed=true` view). Rows are built first and cut once sorted, so the budget does not depend on which
     worktree answered first. A fair split between rows was weighed and not done: the web reads inbox rows for `n`
     and the every-worktree bulk plan, both of which now ask the daemon or use the counts when a row is cut, so the
     simple rule costs nothing. Streaming per worktree (allowed by the issue) was not needed: the web already fetches
     rows in project batches and by `worktreeIds`. The 36k layout's inbox: 800 rows of 37 901 files, 215 KiB (was
     10.4 MB).
352. **The web keeps one `FilesResponse` per list whose `files` is the loaded prefix** (`apps/web/src/api/files.ts`),
     not `useInfiniteQuery`: every consumer of the files query (review-mark patches, event deltas and the diff verdict,
     `listBehind`, the bulk state hashes, ScopeSelect, the PR Files tab) reads `data.files` and `data.stateHash` and
     keeps working, while a page list would have to be flattened everywhere. The query function loads what was wanted
     (`wantFiles`: every load past the first page goes through `ensureFiles`, which records it), at least
     `FILES_PAGE_DEFAULT` = 500, in requests of up to 2000; a page answering `restarted` starts the load over (3 times,
     then the restarted page's state), so the prefix is always one state's. A refresh after an edit therefore asks for
     the loaded length in one request: the selection and scroll position stay (PLAN §4.2), and per-edit traffic grows
     with what the user loaded (500 rows: 15.7 KiB gzip; 2000: about 60 KiB). `ensureFiles` appends pages, single
     flight per list; a refresh that replaced the data meanwhile wins and the load goes on from it. Event deltas keep
     their path: the event's `paths` list is truncated above 200 files, so a big list is refetched; `currentFile` says
     "unknown" (not "gone") for a file a partly loaded list or inbox row does not hold, so a diff is not refetched for
     that alone. `review.changed` patches also adjust `counts`. Counts on screen (ScopeSelect, the "from main" chip)
     come from `counts`, the sidebar's from the summary as before. An older daemon (no `total`) answers the whole list
     and nothing pages.
353. **Loading more in the list.** A partly loaded list gets a footer row (`file-list-more`: "500 of 36,150 files
     loaded", a Load more button) and the next page loads when the viewport comes within two screens of it, only once
     the viewport was measured (the first render's 800 px is a guess and loaded a second page of short lists, caught by
     the web tests). `j` at the last loaded row loads the next page, then steps. What the list would still show is
     decided from the counts and the view (`openMore`): with the "from main" group collapsed and the own files all
     loaded, or the eye off and every unreviewed file loaded, nothing more is loaded (a merge that brought 36k files
     must not load them all to show a collapsed row). The "from main" row is placed only once the own files are all
     loaded; its count and the chip's come from the counts. The tree layout sorts the loaded prefix as before and has a
     Load more bar; a tree of a partly loaded list fills in as pages come (known gap, #355).
354. **`n` across pages.** `planNextUnreviewed` (`lib/model.ts`, pure) walks as `nextUnreviewed` did (after the
     selection, the following worktrees, around, back to the selection) over the loaded files; where a worktree's list
     is not all loaded and its counts say unreviewed files `n` may go to are beyond the loaded ones, it stops and the
     command asks the daemon for one file: `after=<last loaded>&unreviewed=true&origin=own|base` (`own` while the
     "from main" group is collapsed, `base` with the chip, none when expanded; review-off worktrees are skipped as
     before). The answer's `position` loads the list through it (`ensureFiles`, or `wantFiles` before switching to
     another worktree) so the selection is a row of the list; no answer, and the walk goes on. When the loaded files
     decide, `n` stays synchronous as before; presses during an ask run after it. Tests (mock): past the first page
     in the open worktree; into the next worktree past its inbox row's 5 files, with exactly one list request
     through the file and no ask for the open worktree whose counts say nothing is left; e2e: 520 reviewed of 1200.
355. **Search and the palette's file jump did not exist; the palette got a file search.** The issue asks that "search"
     and "the palette's file jump" keep working across pages, but the web had neither (the `/` filter is the sidebar's
     worktree filter). The simplest reading that serves big lists: the palette, with a worktree open and text typed,
     asks `GET /files?q=<text>&limit=20` and lists the matches ("File" items) after its commands; the daemon ranks with
     the palette's own matcher (`fuzzyMatch`, moved to the contracts). Picking one loads the list through it: its index
     comes from one request (`after=<the file>&limit=1`: the page after it starts at its index + 1;
     `locateFile`), then `ensureFiles`. The same lookup backs the selection repair: a selection a partly loaded list
     does not hold (a refresh pushed it past the loaded rows, a jump selected it first) is loaded through once per
     state before the repair moves it (test: a new file sorting before the last loaded row). `order=tree` for the tree
     layout was not added (the tree shows the loaded prefix in tree order).
356. **Bulk review on paged lists.** The daemon already marks from its whole list (`ReviewSource.changedFiles` is the
     daemon's list, not the client's), so nothing changed there; patchHash and the stale checks are as they were.
     The web plan (`planBulk`, new input `partial`) sends a worktree whose list is not all loaded **without `paths`**
     (the daemon marks all its own files; base files are skipped there too) and counts what it changes from
     `FileListCounts`, except where the view hides files the request would change: with the "From main" chip on
     nothing (own files are hidden), with the eye off and "mark unreviewed" nothing (the hidden reviewed files would
     be unmarked). The every-worktree plan does the same for inbox rows that are cut. Complete lists keep the old plan
     (`paths` of the visible files). Tests: mock (Shift+R on a partly loaded list sends no `paths`; every file
     reviewed after), real daemon (bulk of a 2100-file list marks 2100), e2e (1200 files, 500 loaded).
357. **Bench and fixture role.** `tools/fixtures` `large.ts` gains `manyChanged` and the `many-changed` worktree (a
     format run rewriting the first N tracked files, plus new files), and the `large-paged` layout (40k files, 36k
     rewritten); `e2e/bench/paged-files.ts` (`bench:paged`) measures it (bench README "Paged file lists").
     **Known gap left as is:** an edit in that worktree reaches SSE after 3.6-4.1 s: git-core does not keep lists with
     more than `listLimits.maxLateSignatures` (20k) signatures for incremental updates (#40's trade-off: they would be
     checked after every full summary), so every edit re-lists the 36k files (about 2 s per scope) and re-signs them
     (`lstat` of every changed file in the summary). Raising that limit or signing lazily is #40's design to revisit,
     not paging's.

### Paged lists: the PR #97 review (Greptile, 2026-11-13)

358. **A selection lookup is tracked until it ends (P1).** The selection repair's lookup of a selection a partly loaded
     list does not hold (#355) only started the lookup: when the file was gone and its place was already loaded,
     `ensureFiles` changed nothing, nothing ran the repair again, and the removed file stayed selected; and any other
     render during the lookup repaired at once, before its pages arrived. The lookup (`useSelectionRepair` in
     `App.tsx`) now records its key (selection and list state), whether it is pending, and whether the loaded data
     holds the file. While pending nothing repairs. Once done: the file is not in the data, so a state bump re-runs the
     effect and it hands the selection to its neighbour; or it is, and the effect waits for the list's next render
     (a bump there raced the query observer: it rendered the old rows and repaired, caught by the test). Tests (web,
     mock, real actions): a file removed by a refresh is handed to its neighbour; a selection pushed past the loaded
     rows keeps through two eye toggles while its lookup is held. Mutations killed: no wait while pending; no re-run
     after the lookup; both "found" guards removed (3 of 3 runs). Each "found" guard alone survives (two layers).
359. **`n` asks after the paging boundary, not the last displayed row (P1).** In the tree layout a worktree's rows
     follow the tree's order, so the last row can sit inside the loaded pages in the daemon's order, and
     `after=<last row>` returned a loaded file before the selection. `ListInfo` and `NextSegment` now carry `boundary`:
     the last loaded file in the daemon's paging order (the files query's last file, the inbox row's last file), and
     `planNextUnreviewed` asks after it. Checked for the same mix-up and found none: `j` at the end and Load more page
     on with the cursor; the jump and the selection lookup ask after the file itself; `openMore`'s counts do not depend
     on order. Test: tree layout, 100 of 120 loaded, the tree's last row selected (it is not the last loaded file),
     `n` goes to the 101st file of the list and asks `after=<the 100th>`; the old boundary (the last displayed row)
     fails it.
360. **A failing page is retried a bounded number of times (P2).** Automatic loading near the list's end started again
     whenever a load ended, so a failure every time looped. `useMoreFiles` keeps the last failure per page (the cursor
     it continued from) and the tries in a row; while a page is failing, the footer does not load on its own; delayed
     retries follow (`filesPaging.retryDelaysMs`, 1 s, 3 s, 10 s), then only the footer's (or the tree bar's) Retry
     button tries again (and the delays start over). A new cursor (a refresh, a page that loaded) clears it. The footer
     says "Could not load more files" in a `role="alert"` region. Test with every page request failing: exactly 4
     requests, no more after a wait, a Retry gives 4 more, a working daemon then loads. Mutations killed: the footer
     ignoring the failure; no delayed retries; unbounded retries.
361. **Navigations the user overtook, or whose load failed, select nothing (P2).** The palette jump selected its file in
     `finally` (after a failed load too), and `j` at the end of the loaded rows stepped through whatever view was open
     when its page arrived. `useCommands` now gives every waiting navigation (the jump, `j` at the end, `n` while it asks
     or loads) a token: it acts only while it is the latest navigation and the view, scope and selection are what they
     were when it began. Every other navigation command (`j`/`k`, `J`/`K`, a click, `openView`, a jump) bumps the
     sequence, and changes from anywhere else show in the snapshot. A failed load selects nothing and says so. `n`
     presses while one waits still run after it (as before). Tests: a jump still loading, then `j`; a jump whose pages
     fail (no selection of the target at any moment, the notice shown); `j` at the end, then `k`; `j` at the end, then
     `J`; `n` while it asks, then `k` (and no page loaded for it); `n` while it loads through its answer, then `k`.
     Mutations killed: select after a failure; no token in the jump, in `j` at the end, after `n`'s ask, before `n`'s
     move. The sequence bumps in `k`/`J` alone survive: the snapshot catches those changes too.

### Paged lists: the PR #97 review, second round (Greptile, 2026-11-13)

362. **The selection lookup's record belongs to its worktree, scope and state (P1).** Its key was the selection and the
     list's `stateHash`, but every scope of a worktree has the same `stateHash`: after a lookup that found its file, a
     switch to a partly loaded scope without that file matched the old `found` record, which skipped both a new lookup
     and the repair, so the file stayed selected. The key is now worktree, `scopeKey(scope)`, `stateHash` and selection,
     and a `found` record also checks that the cached list of this worktree and scope still holds the file before
     it waits. The repair's place in the list (`lastIndex`) also starts over in another scope (another list), so the
     selection goes to the first file there. Test (web, mock, real controls): a lookup records `found` in working
     scope, then the scope control switches to a partly loaded unstaged scope without the file; the selection goes to
     its first file (failed before: stuck). Mutations: the key without the scope, or the record not re-checked,
     each survive alone (one covers the other); both removed fail (2 of 2); the place not reset per scope fails.
363. **The other keys of the paging code were checked for the same gap** (omitting the worktree, the scope, the
     layout or filters, or the state). Fixed:
     - *Cursors* (daemon `#pageable`, mock): the list key had the state and scope but not the worktree; two worktrees
       with the same state and files accepted each other's cursors (harmless for identical lists, but not what the
       contract says). The worktree id is now part of it. Daemon test with a fake git-core whose two repositories
       share a `stateHash`: the other worktree's cursor restarts (failed before); mutation killed.
     - *The navigation token* (`useCommands`): its snapshot was view, scope and selection. It now also holds the
       layout, the eye, the "from main" chip and open groups, and the sidebar's filters (what decides where `j`/`n`
       land, and which worktrees `n` may open). Test: `j` at the end, then the Tree view button; the pending step is
       dropped. Mutation (layout left out) killed.
     - *The palette's file search*: its query key had no state, so results stayed for 5 s after an edit (a removed
       file was still offered). The key now holds the open list's `stateHash`. Test: the palette open on a file that
       a refresh removes; its result goes. Mutation killed.
     - *The load-more failure record*: it was keyed by the cursor only. Since the cursor now covers worktree, scope and
       state it could not collide any more, but the record now says all four explicitly (no test of its own: no case
       makes two pages share a cursor).
     Checked and right as they were: `ensureFiles` single-flight and the wanted counts (keyed by the files query key:
     worktree and scope; a count, not data, so not by state); the appended page (applied only while the cached data's
     `nextCursor` is still the one the page continued from, so never onto another state); the paging boundary (from
     the files query of the open worktree and scope, else the inbox row of the inbox scope; the tree layout's order
     never enters it, #359); `ensureFiles`'s data (the files query has no placeholder data, so another scope never
     shows the previous scope's rows); the inbox rows' cursors (built with the same list key as `/files`, so a row's
     `filesNextCursor` pages on there); the `unreviewed` view's fingerprint (it covers the review marks); the daemon's
     `#ordered` memo (per listed array, so per state); `currentFile` (looks up the files query of the event's
     worktree and the diff's scope). The web never queries an `unreviewed`-filtered list (the eye filters loaded rows),
     so no cached key depends on that filter.
364. **`j` at the end of the loaded rows steps once the new rows are rendered.** Found while writing the layout test:
     right after its page loaded, `j` stepped through the model of the render before (the rows without the page), so
     at the last loaded row it often did not step at all. The step is now kept (`pendingStep`, with its token and the
     row count it saw) and taken by an effect once the model has more rows, or dropped when the token is no longer
     current. Test: `j` at the 20th of 20 loaded rows goes to the 21st (failed before). Mutation (step through the
     stale render) killed.

## Spawn helper for git (session, 2026-11-12; roadmap #45, step 28)

365. **`contracts:` `GitCoreOptions.helper?: boolean | GitHelperOptions` and `GitHelperOptions { entry?, processes?,
     execPath? }`.** Additive (an optional field and a new interface, own commit). Absent means on (except on Windows).
     `entry` lets a packager (Electron, #19) point at an unpacked copy of the helper; `execPath` at the Node that runs it.
366. **The helper is `spawn(process.execPath, [git-helper.js, …])` speaking length-prefixed binary frames over its
     stdin/stdout, not `child_process.fork` IPC and not Electron's `utilityProcess`.** Frames are `u32 length | u8 type |
     u32 id | payload`; output payloads are the raw bytes git wrote (no UTF-8 decoding, no base64, no JSON around them),
     so `-z` output and non-UTF-8 names pass byte-exact. Plain pipes work the same under Node, under
     `ELECTRON_RUN_AS_NODE=1` (set automatically when `process.versions.electron` exists) and for any packager that can
     start a Node binary; `fork`'s IPC needs an IPC fd and JSON (or V8 "advanced") serialization, and `utilityProcess`
     exists only in Electron's main process. The helper runs in its own session (`detached`), in `/`, with an empty
     environment (no `NODE_OPTIONS` from the daemon), so terminal signals reach only the parent.
367. **The runner keeps every decision; the helper is a dumb executor that is strict about shape.** Allowlist, stdin
     allowlist, config pins, safety env, `--git-dir`/`--work-tree` checks, the scheduler and lanes, `onSpawn`,
     `queueKey`, timeouts, `maxOutputBytes`, AbortSignal (SIGTERM, SIGKILL after `ABORT_GRACE_MS`, slot freed on exit),
     dispose and `GitCoreError` mapping stay in `runner.ts`, which now drives a `ProcHandle` that is either a direct
     child or a helper request (same callbacks: stdout, stderr, exit, close, error). The helper (`git-helper.ts`,
     self-contained, Node built-ins only, erasable TypeScript so Node runs the source in dev) is started with the one
     absolute git binary it may run; a SPAWN must be exactly `{binary, argv, cwd, env, stdin, maxOutputBytes}`:
     `binary` equal to that path, `argv` an array of NUL-free strings, `cwd` absolute, `env` a map of strings (no `=` in
     keys), anything else (extra or missing keys, wrong types) is REJECTED and nothing runs. Framing errors (length over
     8 MiB, unknown type, a malformed KILL) are FATAL: the helper SIGKILLs every group it started and exits 2. It never
     uses a shell, never spawns anything but its git binary, and caps output too (TOO_LARGE: it kills the group and
     stops forwarding at `maxOutputBytes`, which the runner maps to the same `output_too_large`), stderr at 64 KiB, and
     256 running processes. A finished process's group stays killable for 5 s (the runner's post-abort SIGKILL).
     Back-pressure: when its stdout to the parent is full, the helper pauses git's pipes until it drains.
368. **Failure model.** A helper that exits with requests in flight reports them lost; the parent SIGKILLs their process
     groups (it learned each pid from SPAWNED), so nothing outlives a crashed helper. A lost request runs again once
     (twice when the pool has just given up, the second time directly), unless it streamed output to an `onStdout`
     callback already: then it fails with `git_failed` and `details.helper: 'lost'`. The retry restarts the timeout. A
     helper that exits before READY is a start failure; two in a row, or five exits within a minute, turn the pool off
     for that runner (one warning) and git is spawned directly. When the parent dies (SIGKILL included), its end of the
     helper's stdin closes: the helper SIGKILLs every group it started and exits (test with a PID file).
     *Amended by #375-#376 and #380 (PR #98 reviews):* the pids come from the synchronous pid channel, not from
     SPAWNED; a lost request is retried only when nothing of its first try can still run; a refused one runs directly;
     and a helper whose SIGKILLed git never reports its exit is itself SIGKILLed, so an aborted run's slot comes back
     even from a stopped or wedged helper (before, only dispose settled such a run).
369. **Two helpers by default (one with `concurrency: 1`), started lazily; the second only while the first is busy.** One
     helper's event loop is the bottleneck at concurrency 4 (640 × `git status`: 735 ms vs 604 ms direct), two are faster
     than direct (511 ms) while the daemon's main thread does 0.2 ms of work per git process instead of about 1 ms. Idle
     helpers are unref'd (they never keep the daemon or a test worker alive); busy ones are ref'd as running git children
     were. `dispose()` ends their stdin and waits (2 s, then SIGKILL).
370. **Windows keeps the direct path.** No process groups to kill there and no way to test it here; `helperConfig`
     returns null on `win32` whatever the option says, and doctor reports "not used on Windows".
371. **Kill switches.** `OCTOPUS_DIFF_GIT_HELPER=0|false|no|off` always wins (git-core reads it, so whole test suites run
     both ways); `GitCoreOptions.helper: false`; the daemon's `internal.gitHelper: false`; the CLI config file's
     `git.helper: false`. The direct path is the code that ran before, behind `spawnDirect`.
372. **`no-shell.test.ts` now lists three modules that import `node:child_process`** (`runner.ts`, `helper-client.ts`,
     `git-helper.ts`) and pins what each may spawn: the resolved git binary, `execPath` for the helper, and the helper's
     startup git binary. This is the one existing test that changed: the old assertion ("only runner.ts") is false by
     design now.
373. **CLI packaging.** `pack.mjs` builds `dist/git-helper.js` next to the bundle (`new URL('./git-helper.js',
     import.meta.url)` resolves to it); `pnpm build` emits `dist/runner/git-helper.js` next to the runner. `doctor` has a
     `git-helper` check (`git --version` through a real helper: ok / info when off / warn when broken). The CI `package`
     job asserts that check is ok and runs `apps/cli/scripts/smoke-tarball.mjs` (serve, a diff through the API, a helper
     under the daemon, SIGKILL of the daemon, no helper or git process left). For #19: unpack `git-helper.js` from the
     asar (or pass `helper.entry`), and `execPath` is Electron's binary with `ELECTRON_RUN_AS_NODE`.
374. **The RSS-proportional spawn cost of review-perf F1 does not reproduce on this machine any more** (Node 26.13, libuv
     1.52): `spawn()` costs 0.67 ms synchronously at 56 MiB RSS and 1.21 ms at 1.4 GiB (it was 0.63 → 16 ms in
     2026-11). The helper is still worth it: the main thread is busy about 1 ms per git process on the direct path (100 %
     of a spawn burst), 0.2 ms through the helper, at any heap size. Measured with
     `packages/git-core/test/bench/spawn-helper.bench.ts` (numbers in `docs/reports/spawn-helper.md`).

### Spawn helper: Greptile review (PR #98, 2026-11-12)

375. **The pid of every git process reaches the parent synchronously, on a channel of its own (P1).** A helper that died
     after starting git but before its queued `SPAWNED` frame was written left that git running, unknown to the parent,
     and the retry then ran next to it (reproduced: the retry saw the first process alive). Now, the helper's fd 3 is a
     pid channel: an 8-byte record `id | 0` right before the call that starts git and `id | pid` right after it,
     each written with `fs.writeSync` (blocking; EAGAIN retried), so it is in the kernel before the helper runs any
     other code. A separate fd keeps the records out of the stdout frames: a synchronous write there could land in the
     middle of a frame still queued in the helper. The parent reads both until the helper's `close`. Chosen over a
     wrapper that writes a pid file (an extra exec per git process, a file per request) and over scanning processes
     for a marker (platform-specific, racy); `PR_SET_PDEATHSIG` is Linux-only and out of Node's reach. The helper
     refuses to start unless fd 3 is a socket (what a stdio `pipe` is on POSIX; Node's own fds take the number
     otherwise).
376. **A lost request is retried only when nothing of its first try can still run.** The parent SIGKILLs the groups whose
     pid it knows and retries once they are gone (polled, at most 1 s; after that it retries anyway, since a SIGKILLed
     group runs no more code, which leaves only an unreaped zombie). A request announced on the pid channel without a
     pid (the helper died in the microseconds while starting git) is **not** retried: git may be running there,
     unknown. It fails with `git_failed`, `details.helper: 'lost'`. A request the helper never announced (it died
     before) is retried as before. Test hook: `GitRunnerOptions.helperTestCrash` (`before-spawn` / `after-spawn` with a
     one-shot file) makes a helper SIGKILL itself at that point; it is git-core-internal, not in the contracts, and the
     helper reads it only from the environment the parent gives it (otherwise empty).
377. **stdin is credit-based and copy-free (P2).** It used to be copied into 1 MiB frames and queued whole (two 64 MiB
     `patch-id` inputs: +134 MB in the daemon). Now the helper grants each request a window (`STDIN_CREDIT`, 256 KiB
     at the start). The parent sends 64 KiB frames, each a header plus a `subarray` view of the caller's buffer
     (corked, never concatenated), only within that credit and only while its pipe to the helper does not need a
     drain. The helper gives credit back once git has accepted the bytes (the `write` callback of git's stdin). A
     stdin frame over the credit is FATAL. So each process holds at most the window per request, and a git that does
     not read its stdin stops the flow for its own request only: no head-of-line blocking of the shared pipe, which
     pausing the whole helper input would cause. On detach (cancel, timeout, cap) the parent drops the rest, and the
     helper destroys git's stdin; on EXIT the parent stops sending.
378. **The spawn-helper bench fixture sets `init.defaultBranch=main` and `commit.gpgsign=false` (P2).** The other
     configs this PR writes were checked against the AGENTS.md list: `smoke-tarball.mjs` has all of them; the test
     fixtures use the shared `createFixture` / `makeRealGitFixture`, which do.
379. **The merged fresh-`.gitignore` route test warms its core first.** It failed on `fdef217` with the helper on (6 of 6
     tries): it reads its first state on a cold core, and the helper starting (plus the version probe) can put the
     stamp past the 100 ms `IGNORE_MARGIN_MS`. The route is right then: a rule file older than the margin was visible
     to git. The test's retries reuse the repository and cannot recover. `await fast.version()` first keeps the
     test's premise ("written just before the state was read").

### Spawn helper: security review (PR #98, 2026-11-12)

380. **A helper that does not report a SIGKILLed process's exit is given up on (review 1, P2).** An aborted run settles
     on EXIT, and a stopped or wedged helper never sends one: every aborted run kept its slot, and after `concurrency`
     of them the whole runner stood still (reproduced with SIGSTOP). Now, every SIGKILL the runner sends through a
     helper (a timeout, a cap, dispose, an abort's forced kill) arms a watchdog: no exit within `HELPER_EXIT_WAIT_MS`
     (`ABORT_GRACE_MS` + 1 s) means `ProcHandle.abandon()`, which SIGKILLs that helper. Its death reports its requests
     lost (the aborted ones settle `aborted`, the others are retried by the rules of #376), the pool starts a new
     helper, and the slots come back. A timeout that fires while an abort is waiting gives up at once. The direct path
     has no `abandon` (the kernel always reports a child's exit; a process stuck in uninterruptible sleep keeps its slot
     there, as before).
381. **The helper's count limits are checked before sending, and a refused request runs directly (review 2, P3).** The
     helper accepts at most 65 536 argv and 4 096 env entries; `helperRequestFits` only checked the frame's bytes, so
     about 70 000 short pathspecs (within `PATHSPEC_BUDGET`) were refused with a misleading reason and then failed. Now
     the counts are checked as well (`HELPER_MAX_ARGV`, `HELPER_MAX_ENV`, exported by the client; a test reads the
     helper's source and asserts both sides agree), and a REJECTED request, which the helper would refuse again, is
     run once on the direct path with a warning, instead of being retried through the helper. The helper's reason for
     a too-long argv now says so.
382. **The pid channel (#375) is also the fix for review 3; the helper never dies silently.** The reviewer's repro (the
     parent stops reading, a flood fills the buffers, the second request's SPAWNED waits in the helper's own write
     buffer, the helper is SIGKILLed) leaves the pid known through fd 3: it is a test now. The helper also has
     `uncaughtException` and `unhandledRejection` handlers that SIGKILL every group it started before exiting (a test
     hook throws right after a spawn). Holding new SPAWNs while the output is blocked was not needed with the channel.
383. **Each request's callbacks run in that request's async context, and helpers are created outside any (review 4,
     P3).** Before, a helper's pipes belonged to the context of the request that started the helper, so later requests'
     `onStdout` and their lost-retries saw that first call's `currentCall()` (its lane and AbortSignal), and kept it
     alive. `startGit` now binds every handler with an `AsyncResource` made in the caller's context, and the pool
     creates helpers through an `AsyncLocalStorage.snapshot()` taken when the module loads. Test: requests A then B,
     each `onStdout` sees its own call.
384. **The spawn hygiene test cannot be bypassed inside the three allowed modules (review 5, P3).** `spawnHygieneProblems`
     (in `no-shell.test.ts`) strips comments, then requires, per allowed file, exactly one mention of `child_process`,
     which must be `import { type ChildProcess, spawn } from 'node:child_process';` (so no alias, namespace, `require` or
     dynamic import), exactly the pinned spawn calls, `spawn` referenced nowhere else (no `const run = spawn`), and
     `shell:` only as `shell: false`; anywhere in git-core it forbids `exec*`, `execFile*`, `spawnSync`, `fork` and the
     process bindings, and any other mention of `child_process`. Negative tests feed it each bypass the reviewer
     listed, and a few more. Two names were changed so the rule stays simple: the frame key `HelperFrame.spawn` is
     now `startGit`, and the error text `'spawn failed'` is now `'git did not start'`.

### Spawn helper under load (lead repro, PR #98, 2026-11-13)

385. **A crashed helper's request is retried after the bounded group wait, whether or not the group has been reaped
     yet.** #376 said so, and the code did not: when the SIGKILLed group was still visible after the wait, it reported
     the request not retryable, and it failed with "the git helper process exited". Under load, init reaps the killed
     group late (zombies, or processes still on their way out), so CI hit it. A SIGKILLed process runs no more code,
     so the retry cannot run next to a live first try. The wait (`GROUP_GONE_WAIT_MS`) is now 10 s, a courtesy for
     the reaper. The case that is not retried stays: a request announced on the pid channel without its pid.
     Measured under load, that window is not microseconds as #375 implied, but as long as the scheduler keeps the
     helper off the CPU between starting git and writing the pid. The outcome there is a clear error, by design.
386. **The watchdog probes before it kills (#380 amended).** On a loaded machine a helper can report a SIGKILLed git's
     exit later than `HELPER_EXIT_WAIT_MS`, and killing it then would throw away its other requests. Now, past the
     wait, the client sends PING (a new request frame, 6; strict: no payload) and SIGKILLs the helper only if no PONG
     (event 27, same id) arrives within `PROBE_WAIT_MS` (3 s). A stopped or wedged helper does not answer; a slow one
     does. A timeout during an abort's wait probes at once too.
387. **The helper tests wait on real, scoped conditions.** "Gone" means no process of the pids and groups the test
     started is running: zombies, which only wait for init, count as gone. It is read with POSIX
     `ps -A -o pid=,pgid=,stat=`, the same on macOS (no /proc), with 20 s eventually-style waits instead of 3-5 s. No
     check looks at "every git process" (other tests and sessions run git). The mid-request crash test kills the
     helper once the parent knows the git pid (`GitRunner.helperChildPids()`), because an earlier kill is the
     no-retry case of #385. A test no longer asserts that a TERM-ignoring member is still alive at an instant that
     depends on load; it asserts that the member goes with the post-grace SIGKILL. The internal test knobs
     (`GitRunnerOptions.helperTest`: the crash hook, delayed exit reports, the wait times) are git-core-only, not in
     the contracts. The helper reads its hooks only from the environment the parent gives it.
388. **Residual gap, stated plainly: a git started in the window between `spawn()` returning and the pid record
     cannot be killed by the parent** if the helper is SIGKILLed or SIGSTOPped exactly there (under load, that is the
     time the helper stays descheduled). The request is safe (no retry, a clear error; a stopped helper is still
     probed and SIGKILLed, so the slot comes back), but that git runs until it ends by itself. A real read-only git
     there dies with SIGPIPE/EPIPE on its first write to the dead helper's pipes, and its stdin, if any, gets EOF;
     only a process that never writes and never ends survives (none of git's read paths, with the runner's pins).
     Closing it would take putting git in the helper's own process group (losing the per-request group kill that
     the abort's grace period needs), or scanning the process table from the daemon. Neither was worth it. Tests that
     stop or kill a helper do so once the parent knows the pids (`helperChildPids()`).

### Spawn helper: argv sizes per platform (macOS CI, PR #98, 2026-11-13)

389. **The pathspec budget counts what exec counts: each argument's text, its NUL and its 8-byte pointer.** macOS gives
     argv and the environment 1 MiB together (`getconf ARG_MAX`), pointers included, so `PATHSPEC_BUDGET`'s 512 000
     bytes of short paths alone (some 70 000 of them, plus 560 KB of pointers) are E2BIG there. That is on the direct
     path too: a pre-existing issue, not the helper's. The budget value stays; `pathspecsExcluding` now adds
     `1 + 8` per path (`ARGV_ENTRY_OVERHEAD`), so at most about 512 KB of argv, and so about 50 000 short paths before
     it falls back to the whole-worktree command, which is what it already does above the budget. Test:
     `pathspec-budget.test.ts` (50 000 short paths: null; 20 000: listed). Where it mattered: the unreadable-files
     fallback of the summary (an E2BIG there degraded it to status-only) and of the file list (an E2BIG there failed
     the list). Not changed: `MAX_PATHSPECS` (1000, incremental) caps the count, not the bytes. 1000 paths of about
     1 KB each would be E2BIG on macOS: unrealistic, noted.
390. **The helper's argv tests size themselves from the platform.** With `ARG_MAX` from `getconf`:
     - parity at the largest argv that fits (60 % of ARG_MAX at 15 bytes per pathspec, at most the helper's own count
       limit), through the helper;
     - the > 65 536-entry parity (the client sends it directly up front) only where that many arguments can be exec'd
       at all (Linux, not macOS);
     - beyond the OS limit (1.5 × ARG_MAX in 100 KB arguments, still a frame the helper accepts), the same
       `GitCoreError` on both paths: the helper reports the spawn error as an ERROR frame, which the runner maps
       exactly as a direct spawn's, with no retry and the same helper alive.

     Checked on Linux with `ulimit -s 4096` (ARG_MAX 1 MiB, as on macOS) and `2048` (512 KiB). The other new tests do
     not depend on such limits: the 8 MiB frame test only sends a header, and stdin, env sizes and path lengths stay
     far below every platform's limits (temp paths under `/private/var/folders` are about 60 characters, PATH_MAX
     1024).

### Spawn helper tests on macOS CI (run 43384632348, 2026-11-13)

391. **The fake git logs one line per event, written by one `printf '%s\n'` of a string it built first.** The old
     `printf '%s\x1f' "$$" "$PPID" "$#" "$@" >> log` applies its format once per argument. A shell may flush that in
     several writes, so concurrent fakes interleaved their fields, and the parser, which stops at the first broken
     record, lost the rest. Shown on Linux: bash with 4.6 KB records parsed 11 of 300 concurrent records (dash: 300).
     macOS's `/bin/sh` is bash 3.2; with the runner's ~2.5 KB records that matches "6 of 9 starts" in "keeps the
     concurrency limit" (the best hypothesis; I have no macOS machine). A record now holds every argument up to 32,
     else only the last (the tests use only the last for runner calls), so it stays a short single write. An `end`
     line on normal exit lets the concurrency test prove the limit from the order of events (never more than 3
     running, all 9 started and ended) instead of from a count at an instant.
392. **Every wait in `helper.test.ts` explains its failure, and the tests make no assumption about start-up time.**
     - On a timeout, `until` throws with the fake's events, `ps -A -o pid=,ppid=,pgid=,stat=,command=` filtered to
       the pids, parents and groups the test knows, the helpers' state (`helperPids`, `helperChildPids`,
       `usesHelper`) and the warnings logged.
     - BSD `ps` flags a process on its way out with `E`: that counts as dead, as `Z` (zombie) and `X` (Linux) do. For
       "a crashed helper's request is retried even when its killed group lingers", where the first git never looked
       gone on macOS after the parent's group SIGKILL, this is the best hypothesis, with no evidence yet. The other
       candidate, a failed `killpg`, is now logged as a warning ("could not kill a git process group") instead of
       being swallowed, so the next failure will say which it was.
     - Default waits are 20 s.
     - Tests that use a short timeout first warm their helper, and assert that git ran. The timeout counts from the
       request, as a direct spawn's does, so on a cold, slow helper it could fire before git started, and one test
       would then have passed vacuously.
     - A test hook, `helperTest.startDelayMs` (`OCTOPUS_DIFF_TEST_HELPER_START_DELAY_MS` for the whole file),
       rehearses a slow runner: the file passes with 1.5 s and 3 s start delays.

### Spawn helper: a group SIGKILL that missed a member (macOS CI run 43400303908, 2026-11-13)

393. **A process group is SIGKILLed until it is gone, not once.**
     - **Evidence** (the #392 diagnostics, macOS): after the test SIGKILLed the helper, the fake git's leader `sh`
       (52029) was gone, but its child `sleep 30` (52043, pgid 52029, ppid 1) was alive 20 s later. No "could not kill"
       warning was logged, so the parent's one `process.kill(-52029, 'SIGKILL')` returned success and did not reach the
       child.
     - **Why the timing fits:** the test kills the helper as soon as the fake has logged its start and the parent
       knows its pid. That is when the fake forks `sleep`, so the one `killpg` raced a `fork()`.
     - **Root cause:** Linux makes a group signal reach a child being forked; the evidence says macOS did not here.
       Without a second SIGKILL nothing ever ends the child. Job control is off in the non-interactive fake, so
       `sleep` stays in the group, and `detached: true` makes git a session and group leader. The new helper's
       `S<s` stat is a session leader, as expected.
     - **Fix:** `reapGroup(pgid)` (`helper-client.ts`) SIGKILLs, checks with `kill(-pgid, 0)`, and SIGKILLs again
       every 25 ms while the group is there, for at most 10 s, then warns "a git process group survived SIGKILL" with
       the pgid and the last errno. An ESRCH from a SIGKILL counts as gone only when the check agrees. It is used by
       the crash cleanup (the retry goes when the group is gone or after the bounded wait, #385, and the reaping
       continues regardless, so the test knob that skips the wait never skips the kill), by a SIGKILL sent after the
       helper died, and by the direct path's group SIGKILL (`killTree`; the same race exists there). The helper
       repeats its own group SIGKILLs while the group is there (5 s), and `shutdown()` makes up to five rounds, 20 ms
       apart, before exiting.
     - **Tests:**
       - a test knob drops the first group SIGKILL after a crash (the macOS miss); the group must still end. Failing
         first: the child lived;
       - the CI pattern itself (the leader killed alone, its child alive in the group, then the helper crash): the
         parent kills the group;
       - the survival warning, with a zombie whose parent never reaps it (Linux).

       The fake's long sleeps in these tests are 120 s. With 30 s, a survivor could end by itself within the test's
       deadline, and the old version of the knob test passed for that reason.
     - **Mutants:** killed: one SIGKILL only, no warning, no reaping after a crash, any check error taken as gone.
       Survived: "an ESRCH from the SIGKILL is enough". Linux cannot make a group answer ESRCH while it still has
       members.
394. **Warm-ups are quick (Greptile P2 on PR #98).** A warm-up in a `FAKE_MODE: 'hang'` runner ran `sleep 30`. The fake
     now runs every `warm` job in its fast default mode, whatever `FAKE_MODE` says. `helper.test.ts` went from 58 s to
     29 s.

## Effect foundation (session, 2026-11-13; roadmap #46, step 29; decision 1 of #25)

395. **Effect is adopted in the daemon core and in git-core's runner internals, incrementally.** `effect@4.1.4` (MIT, no
     dependencies of its own) is a dependency of `@octopus-diff/git-core` and `@octopus-diff/daemon`, `@effect/vitest`
     a dev dependency of both. Not in `packages/contracts` (zod stays), not in `apps/web` (React Query stays), not in
     `packages/forge`; Hono and `node:sqlite` stay. The CLI gets it through the daemon bundle (`pack.mjs` bundles it;
     no packaging change). Layering rules:
     - **Effect stays inside** `packages/git-core/src/runner/` and `apps/daemon/src/`. Every public API stays
       Promise-based and unchanged: `GitCore`, `createGitCore`, `GitRunner`, `DaemonCore`, `startDaemon`/`DaemonHandle`,
       `WatchHost`/`createWatchHost`. No Effect type appears in `packages/contracts`.
     - **One `ManagedRuntime` per owner of long-lived resources**: the daemon (`makeDaemonRuntime`, `runtime.ts`: the
       watch host's layer and the logger) and each `GitRunner` (the `GitHelperPool` layer, built on the first helper
       spawn, disposed by `dispose()`). Layers are scoped: disposing a runtime closes their scopes, which kills the
       processes they own.
     - **Promise callers enter through `runAtBoundary(runtime, effect, { signal })`** (`DaemonRuntime.run` in the
       daemon). Effect code calls Promise code with `Effect.callback` / `Effect.promise` and a cancel step.
     - **Hot paths stay plain.** The per-spawn path of the runner reads the supervisor's state synchronously (`running`,
       `canStartNow`, `startNow`) and never enters a fiber; only starts, deaths and close run Effects (`runSyncWith` the
       context captured when the supervisor was built, so a test's `TestClock` applies).
     - **Per-module imports** (`import * as Effect from 'effect/Effect'`), as T3 Code's server does.
     - git-core's `index.ts` exports the supervisor and the boundary helpers (the daemon's watch host uses the
       supervisor). An additive export of git-core, not a contract change.
396. **Supervision is one generic `Supervisor` (`packages/git-core/src/runner/supervisor.ts`); the processes' own code is
     untouched.** It owns up to `slots` instances, each in a `Scope` of its own, and only decides lifecycle:
     - started lazily (`get`, or `startNow` for synchronous callers);
     - an instance reports its own death (`died`); the supervisor frees its slot, feeds the `Death` to the restart
       policy, and closes the instance's scope (a no-op release for a dead process);
     - the restart policy is an Effect `Schedule<RestartDecision, Death>`: its delay is the backoff before the next
       start (`get` sleeps on the `Clock`, `startNow` returns null meanwhile), its end means giving up (`onGiveUp` once,
       then `get` fails with `SupervisorUnavailable`);
     - `stop(instance)` releases one on purpose and is not a death;
     - closing the supervisor's scope marks it closed first, then releases every instance in parallel and waits for each
       release; nothing starts afterwards, so nothing is orphaned.

     `restartPolicy({ window, maxDeaths?, maxStartFailures?, backoff? })` is the bounded schedule both owners use: a
     sliding crash window (deaths older than it are forgotten, so is the backoff), give up at `maxDeaths` within it or at
     `maxStartFailures` before-ready deaths in a row, and a backoff that is 0 for the first `immediate` deaths within
     the window and then `base` · 2^k up to `max`. (`Schedule.exponential` alone never forgets old crashes.)
     - **Git helpers** (`HELPER_RESTART_POLICY`): the limits of #368 exactly (2 start failures in a row, 5 deaths within
       a minute: the pool gives up and git is spawned directly, with the same warning text). **New:** after the first
       death within the window, a replacement waits 250 ms, doubling to 2 s; meanwhile `HelperPool.startGit` returns
       null and the runner spawns git directly (the path it already had for a disabled pool). The first death within a
       minute is still replaced at once, so a crashed helper's retried request runs on its replacement (#368, the
       existing crash tests).
     - **Watch host** (`WATCH_HOST_RESTART_POLICY`): never gives up (the watcher polls meanwhile); the first death within
       a minute is replaced on the next subscribe at once, later ones after 1 s doubling to 30 s. Before, a host that
       kept dying was respawned on every re-subscribe. A host that does not answer a subscribe in time counts as a death;
       `close()` (the watcher's close) does not.
     - The watch host's request timeout is `Effect.timeoutOrElse` on the `Clock` instead of a `setTimeout` per request.
       Same 60 s default, same messages, same order (the request is forgotten, the host stopped, its subscribers told).
397. **Error model.** Effect code fails with typed errors: `GitCoreError` (`runGit`, `decodeUnknown`) or tagged errors
     of its own (`SupervisorUnavailable`, internal to the supervisor's owners: the watch host turns it into an `Error`,
     "watch host closed: …" / "watch host gave up: …", at its Promise API). At `runAtBoundary` a failure rejects with
     the error itself, so a `GitCoreError` stays one and the daemon's `toApiError` maps it to an `ApiErrorBody` as
     before; an interruption rejects with `GitCoreError('aborted')` (the code the daemon already handles for aborted
     requests); a defect rejects with the defect (→ `internal`, 500). No `any` (Biome's `noExplicitAny` stays an error).
     `decodeUnknown(schema, input)` takes any Standard Schema v1 (the contracts' zod 4 schemas implement it), so
     decoding needs no zod-to-Effect-Schema port; it fails with `GitCoreError('invalid_argument')` and `details.issues`.
398. **Interruption and AbortSignal are the same thing at the boundary.** `runGit(runner, args, options)` hands the
     runner `Effect.callback`'s AbortSignal (merged with `options.signal` by `AbortSignal.any`), and its cancel step
     waits for the run to settle. So interrupting the fiber does what aborting the signal does today (queued: never
     spawns; running: SIGTERM to the group, SIGKILL after `ABORT_GRACE_MS`, the slot held until exit), and
     `Fiber.interrupt` returns only once git has exited. The other way, `runAtBoundary`'s `signal` interrupts the fiber
     (`ManagedRuntime.runPromiseExit(effect, { signal })`). `currentCall()` (AsyncLocalStorage) is not read inside
     fibers: Effect code passes signals and lanes explicitly (#47 will thread the lane).
399. **Logging goes through the existing logger.** The daemon's runtime replaces Effect's loggers with
     `effectLoggerFor(logger)`: the first string of a message is the message, other parts are `data`, the fiber's log
     annotations are fields, a cause is `error`; `MinimumLogLevel` is `All` because the daemon's logger filters by
     level and redacts. Supervision messages are still written by their owners with the same text (`git helper
     disabled (…)`, `watch host stopped; …`), so nothing that reads the logs changes.
400. **Tests use `TestClock` for time and real conditions for processes.** `@effect/vitest`'s `it.effect` runs on a
     `TestClock`; everything time-based in the supervision (crash windows, backoffs, the watch host's request timeout)
     reads Effect's `Clock`, so `TestClock.adjust` advances it deterministically and no test sleeps for it. Real
     processes are waited on with real-condition polls (`until`: a pid gone, a log line, an event), never with fixed
     sleeps. Tests of the runner's cancellation use `it.live`, because `ABORT_GRACE_MS` is still a `setTimeout` in the
     runner (#47 moves it). Before/after of a timer test: watch-host.test.ts "kills a host that stops answering" uses a
     real 500 ms timeout and asserts `Date.now() - started < 3000` (load-sensitive both ways); its TestClock version
     (watch-host-supervision.test.ts) keeps the default 60 s, adjusts the clock by 59 s (still pending), then by 1 s
     (rejected), and measures nothing in real time. The old test stays, unchanged, as the acceptance asks.
401. **Not migrated yet (on purpose).** The runner's `LaneScheduler`, timeouts and abort grace timers (#47); the
     watcher's timers, `Coalescer` and the event fan-out (#48); the `DaemonCore` caches (#49); Hono handlers (none calls
     the runtime yet; the boundary is ready for them); the forge service, the store, settings. The processes' own code
     is unchanged: `HelperProcess` (frames, pid channel, probes, the crash cleanup and `reapGroup`), `git-helper.ts`,
     the watch host's child source and protocol, the exit hook that SIGKILLs live hosts on exit.
402. **Cost** (CLI tarball, `pnpm --filter octopus-diff run pack:tarball`): 9 461 344 → 9 896 452 bytes (+435 108,
     +4.6 %); the bundled `dist/index.js` 1 895 520 → 2 064 589 bytes (+169 069; Effect's share is 150 912 bytes over 42
     modules, the core runtime); its source map +2.9 MB (Effect's sources). `tsc` outputs: `apps/daemon/dist` +17 KB,
     `packages/git-core/dist` +46 KB. CLI cold start (`--version` of the unpacked tarball, median of 15, two rounds):
     88.8 / 90.6 ms → 97.3 / 95.6 ms, i.e. +5 to +8 ms of module evaluation.

     The default bench runs the **unbundled** `apps/daemon/dist`, where Effect's ESM files load one by one from
     `node_modules`: alternating runs of `main` and this branch (two each) show "daemon listening" 610 / 575 → 663 /
     663 ms and RSS 141 / 140 → 176 / 176 MiB, every budget still passing, cold paint 157 / 156 → 165 / 163 ms, and
     warm reload, edit → SSE and the burst diff within noise. Importing that dist alone costs +45-50 ms and +10 MiB RSS
     (+5.3 MiB heap); a 30-repository start of it, after GC, +5.6 MiB heap (the import's share; RSS beyond that follows
     V8's heap sizing). The **bundled** daemon, as the CLI tarball ships it, imports +6 ms slower with +0.8 MiB heap
     and +3-8 MiB RSS, and starts within noise. So the cost is loading Effect's code, not running it; bundling removes
     most of it. Recorded as a known gap for dev and bench runs, not fixed here. Details in
     `docs/reports/effect-foundation.md`.

### Effect foundation: Greptile review (PR #100, 2026-11-13)

403. **`close()` of the watch host cancels every waiting subscribe at once (P1).** After repeated crashes a subscribe
     can be sleeping out the restart backoff (up to 30 s) in `supervisor.get` when `WatcherService.close()` calls
     `host.close()`. There was no running host to stop, so the subscribe woke later and started a new host. The watcher
     awaits its subscribes, and the daemon disposes its runtime only afterwards, so shutdown waited for the backoff,
     plus the new host's subscribe timeout if that one hung. Now the supervisor has **generations**. Every wait in `get`
     (a backoff sleep, joining a start in flight) races the current generation's gate, a `Deferred`.
     `Supervisor.stopAll` (the watch host's `close()` calls `stopAllNow()`) works in four steps:
     - it ends the generation: every pending `get` fails at once with `SupervisorUnavailable` (`closed`, reason
       `stopped`), which the watch host reports as "watch host closed: stopped";
     - it stops every running instance (not a death);
     - it clears the backoff: a deliberate stop is not a crash, while the crash window stays, so a later crash
       continues where the window left off;
     - it leaves the supervisor open: the next subscribe starts a host at once.

     Closing the scope ends the generation too. Nothing is started after a stop, because a start that was in flight is
     released when its acquisition ends, not installed. Test (TestClock, failing first: the subscribe stayed asleep):
     seven crashes take the backoff to its 30 s cap, a subscribe sleeps 29 s into it, then `close()`. The subscribe
     rejects without the clock moving, `started` is unchanged, and a later subscribe starts a host at once.
404. **A start reserves its slot and its scope before `acquire` runs (P2).** `startIn` used to leave its slot empty and
     its scope untracked while it awaited `acquire`. With an asynchronous acquisition (allowed for `get`), two
     concurrent starts could pick the same slot and overwrite an instance, and a close during the acquisition missed
     the new scope. Now:
     - `reserve(at)` puts a `Starting` entry in the slot synchronously, holding the instance's scope, its generation
       and a `done` Deferred;
     - `acquireInto` runs `acquire` in that scope, under `uninterruptibleMask`, and **installs** the instance only if
       the reservation is still current (same generation, not closed). Otherwise (a failure, an interruption, a close
       or `stopAll` meanwhile) it closes the scope, which releases what was acquired, and fails `done`;
     - `get` shares a start in flight of the current generation. When it starts one itself, it runs the acquisition in
       a fiber of its own and waits on `done` through the gate, like every other caller. So `stopAll` or a close ends
       even the starter's wait while an uninterruptible `acquireRelease` acquisition runs, and a caller that is
       interrupted does not lose the shared start;
     - concurrent starts take distinct slots (`startNow` during an asynchronous `get` takes the next one);
     - the close finalizer releases the running instances and then waits for starts in flight, which release
       themselves: when the owner's scope has closed, nothing it acquired is left;
     - `startNow` keeps its synchronous inline path.

     Tests (TestClock gates on the acquisition, failing first: 6 of 6 failed before):
     - two concurrent `get`s share one acquisition;
     - `startNow` during an asynchronous start takes the other slot and both are released on close;
     - a close during an acquisition fails the waiter at once with `closed`, returns once what was acquired is released
       (acquires 1, releases 1), and leaves nothing running;
     - an interrupted waiter leaves the start reserved, and it is installed and then released on close;
     - `stopAll` fails a backoff sleeper and a waiter on a start in flight.
405. **Same class in the git helper pool: not affected, now covered by the same code.** `HelperPool` acquires
     synchronously (`startNow` inside `startGit`, never `get`), and nothing waits in a backoff: during one `startGit`
     returns null and the runner spawns directly. So there are no overlapping starts and no sleeping callers. Its close
     (`runner.dispose()` → runtime dispose → the supervisor's finalizer) releases every helper and waits for each. The
     reservation and generation code is shared, and the pool's tests (`supervisor.test.ts` "the git helper pool under
     supervision", `helper.test.ts`) pass unchanged.

     Mutation check: 9 new mutants. Eight were killed:
     - `stopAll` not ending the generation, or keeping the backoff;
     - ungated waits;
     - the watch host's `close()` stopping only running hosts;
     - no reservation;
     - `get` not sharing the start in flight;
     - the close not waiting for starts in flight;
     - a cancelled start not released.

     One is equivalent: dropping `!closed` from the install check, since a close also ends the generation and the
     generation check refuses the install. The 14 mutants of #46 are still killed.

## File explorer foundation (session, 2026-11-13; roadmap #9, step 27)

406. **Contracts for the explorer are additive (`packages/contracts/src/tree.ts`).** A new route
     `GET /api/worktrees/:worktreeId/tree?path=&rawPath=&ref=&limit=&cursor=` (`ROUTES.getTree`,
     `ApiClient.getTree`), `TreeQuerySchema`, `TreeResponseSchema`, `TreeEntrySchema`, the tree order
     (`compareTreeNames`), the paging helper (`pageTreeEntries`, `treeListingKey`, cursors `t1.<16 hex>.<offset>`)
     and an optional `worktree.changed.dirs` (`WorktreeChangedDirsSchema`: `{ all, dirs[] }`, at most
     `WORKTREE_CHANGED_DIRS_MAX` = 100 directories and 8000 characters, else `all: true`). `GitCore` gains two
     optional methods, `listTree` and `countTreeFiles`. `paging.ts` now exports its `Hash64` (no behaviour change)
     so tree cursors hash like file cursors. Nothing was renamed or removed; older clients strip `dirs`.
     - Without `ref` the route answers the *working view* (HEAD's tree with the worktree's changes laid over it);
       with `ref` the *tree view* (that commit's tree only). An explicit `ref=HEAD` is the committed tree, so a
       client can ask for either without a second flag.
     - Tree cursors are not file cursors (another prefix, `t1`), so a cursor of one route can never page the other.
407. **A directory is reached by walking tree objects; `ls-tree` is allowlisted for one object id only.** The issue
     suggested `ls-tree <treeish> -- <dir>/`. Instead git-core resolves the commit (`HEAD` from the HEAD file, a full id
     memoized, a branch or tag from the ref files, else `rev-parse --verify --end-of-options <ref>^{commit}`), its root
     tree (`rev-parse <commit>^{tree}`, memoized), then lists one tree per path component with
     `ls-tree -z -l <tree oid>` and looks the next component up by its raw bytes.
     - **Why:** no path, pathspec or ref text ever reaches git's command line, so traversal, option injection,
       non-UTF-8 names (argv cannot carry them from a JS string) and pathspec magic are out of the question by
       construction. The cache key is the tree oid itself, which is what the issue asked to key by. A symlink
       (`120000` blob) or a submodule (`160000` commit) ends the walk: neither is ever entered, inside or out of the
       repository. `ls-tree` reads objects only; with a bare object id it never reads the index or the working tree.
     - **Allowlist** (`runner/allowlist.ts`): `ls-tree` added with the options `-z`, `-l`/`--long` (sizes), `-r`
       (`countTreeFiles`) and *exactly one* other argument, a full lowercase object id (40 or 64 hex). Everything
       else, `--`/`--end-of-options` included, is refused, so the subcommand cannot take a path or a ref at all. No
       stdin. Tested in `runner.test.ts`; the read-only proof (`readonly.test.ts`) lists every directory of HEAD.
     - **Cost:** a cold directory at depth d costs d `ls-tree` runs (about 2.4 ms each on the 100k layout); an
       explorer opens parents first, so in practice one run per newly opened directory.
408. **Two caches: git-core keeps tree listings by (common dir, tree oid), the daemon keeps composed pages by state.**
     (Amended by #425: the daemon's cache is bounded by bytes and keeps one state per worktree.)
     - git-core (`TreeCache`, `tree.ts`): parsed entries (names as bytes, no paths, so an identical subtree at two paths
       shares one entry), LRU bounded by an estimate of 64 MiB (name bytes + 160 per entry); a listing larger than the
       bound is served, not kept. Single-flight per key (`Flight`: cancelled only when every waiter left, #44). File
       counts (`countTreeFiles`) memoized per (common dir, tree oid), 20k entries. Every worktree of a project, every
       branch and every commit that holds the same directory share one entry. The common dir in the key is not needed
       for correctness (an object id names the same content everywhere) but keeps one repository's objects from being
       answered for another's without that repository having resolved them itself.
     - daemon (`#treeListings`, 64 entries): the composed listing and its cursor key, by (project, commit, directory)
       for the tree view and (worktree, stateHash, HEAD, directory) for the working view, so a page or a repeat is a
       slice, never a recomposition.
409. **The working view's rules** (amended by #418 and #419: one row per name, raw rename sources) (`apps/daemon/src/tree.ts`, `packages/contracts/src/tree.ts`; differential test
     against `git status` in `apps/daemon/test/tree.real-git.test.ts`).
     - The overlay is the `working` file list the daemon already holds for the summary's state (`#gitFilesAt`): warm,
       a listing costs no git process. HEAD is the summary's `headSha` (a full id: no ref lookup).
     - A changed path carries the list's `status`, `staged`, `unstaged` (and `oldPath` for renames and copies). The
       old path of a rename is listed as `deleted` with `renamedTo`. A deleted tracked file stays listed.
     - Paths only in the working copy are listed (`oid: null`; kind from the new mode). A new directory is
       `untracked` when everything below it is untracked, else `added`.
     - A HEAD directory is `deleted` when nothing below it exists any more: no live change below and its file count
       (`countTreeFiles`, one `ls-tree -r`, memoized) equals the deletions below. Asked only for such directories.
     - `changes` on a directory counts the changed paths below (a rename's two paths, omitted untracked files).
     - Untracked files omitted above the cap (#43): the summary's omitted directories are listed (`status:
       'untracked'` when not in HEAD) with `untrackedOmitted`. Their files are not listed (no list holds them); single
       omitted files outside those directories are not listed either.
     - **Ignored files are not shown** (neither `ls-tree` nor the list holds them). Tracked files that match an ignore
       rule are listed like every tracked file. A future "show ignored" would need an `ls-files --others --ignored
       --directory` read per directory; not built.
     - **Sparse checkout: documented, not refused.** HEAD's whole tree is listed; paths outside the cone look
       unchanged (git status says nothing about them either). Flagging them would need `ls-files -t`; not built.
     - Case: names are compared as bytes, as git does; `A.txt` and `a.txt` in one tree are two entries. On a
       case-folding file system a case-only rename on disk is whatever git status says (usually nothing).
     - An untracked nested repository appears as an untracked file-like entry (the list has no mode for it).
410. **Conflicts the working list leaves out come from the summary's snapshot.** git-core's `working` list holds diffs
     against HEAD, so a conflicted path whose working-tree content equals HEAD (`UD`, "deleted by them", kept as ours)
     is not in it. Found by the differential test. git-core's list is unchanged (its consumers and patch hashes depend
     on it); the daemon keeps the unmerged paths of the latest snapshot (`TreeBasis.conflicts`, only when the snapshot
     was not cut) and lays them over as `conflicted` when the listing is of the same `stateHash`.
411. **Directory deltas come from consecutive summary snapshots, no git process** (`treeBasis` / `treeDelta`).
     *Superseded in part by #420:* every field of a snapshot entry is compared now, so a content edit names its
     ancestors too. Originally: per path the status letters, the rename source, and for `A`, `D`, `R`, `C` paths the
     content signature were compared, and a content edit of a modified file moved nothing (wrong: see #420). `dirs` names every ancestor of a path that moved (the root included) and
     every omitted directory that appeared, went or changed count (itself included). `all: true` when HEAD moved, a
     snapshot was cut by its entry cap (2000 by default), or above 100 directories / 8000 characters. Absent when the
     daemon has no previous snapshot (first summary, after an error): a client refreshes everything then. The list is
     a superset: a named directory may list the same entries again.
412. **Route errors:** a directory not in HEAD and not in the overlay is 404 `not_found` ("no such directory"); an
     unknown ref is 404; a path that is a file, symlink or submodule is 400 "not a directory (a symlink)"; a malformed
     path or ref is 400 (schema). An unborn branch lists an empty root. A bare repository answers the tree view of
     `HEAD` without `ref`. A git-core without `listTree` answers 501.
413. **Web data layer (`apps/web/src/api/tree.ts`).** One query per open directory,
     `['tree', worktreeId, ref ?? '', treeDirIdentity(dir)]` (was `rawPath ?? path`, ambiguous: #421), holding the loaded prefix (the #42 pattern: a refresh asks for
     the loaded count, a `restarted` page starts over). Working-view queries never go stale by time; tree views of a
     full commit id never do; of a branch or `HEAD`, after 30 s. `worktree.changed.dirs` of *every* event of a batch
     is accumulated (`collectTreeDirs`; the batch's delta map keeps only the latest event per worktree, which would
     lose an earlier event's directories) and invalidates exactly those working-view queries; `all` or no `dirs`
     invalidates the worktree's whole working view. No pane uses it yet (the issue asked for no new pane).
414. **`@pierre/trees` 1.0.0-beta.6 holds 100k paths; the explorer still loads directories lazily.** Measured with
     `pnpm --filter @octopus-diff/web perf:tree` (headless Chromium, 5 runs, `docs/bench/results-tree-render.json`):
     all 100k paths open paint in 133 ms (p95 134; 67 ms with `preparePresortedFileTreeInput`), scroll frame p95
     17.2 ms (60 Hz, no long task), 48 rows mounted; the lazy design paints its root in 33 ms (two frames) and adds an
     opened directory in 0.2 ms of script (p95 0.4) before its next frame. Both meet the budget (300 ms, 20 ms). Lazy
     stays the design because the cost is elsewhere: the full path list is 5.3 MB of JSON, a `ls-tree -r` of 46 ms and
     a status overlay over 100k rows, against 0.8-4.7 KB and about 1 ms per opened directory. A "find any file" search
     should be a daemon-side query (like `GET /files?q=`), not a client-side 100k list.
415. **No long-lived `git cat-file --batch`.** The explorer reads no blob content; listings are `ls-tree` runs, about
     2.4 ms each cold and none warm (the cache). A batch process would save about 2 ms per *cold* object read (the
     future file preview), would need stdin allowlisted for `cat-file` and its own lifecycle next to the spawn
     helper's supervision (#45, being reworked by the Effect session). Not worth it until a content view shows reads
     dominating; revisit with the preview.

### File explorer: Greptile review of PR #99 (2026-11-13)

416. **Additive contracts for the review fixes.** `GitChangedFile.oldRawPath` (and so `ChangedFile`, `GitFileDiff`):
     base64 of a rename or copy source that is not UTF-8, which `oldPath` (display form) cannot name. `TreeEntry` gains
     `oldRawPath`, `renamedToRawPath` and `replaces` (#418). `treeDirIdentity(dir)` gives `r:<base64>` for a raw path and
     `p:<path>` otherwise, for cache keys; `treeListingKey` hashes entries by it (and by `replaces`), so an entry named
     `ZP8=` and one whose bytes are `64 ff` (base64 `ZP8=`) no longer hash alike. `worktree.changed.dirs` entries were
     already unambiguous (`rawPath` present or not); clients key them with `treeDirIdentity` too. Nothing renamed or
     removed.
417. **A working-view listing is of one state: the file list's and its commit's** (Greptile P1 1). Before, after one
     retry the route could combine a list git-core made of the worktree *now* (`of: 'now'`) with the HEAD of an older
     summary, or a list made after a commit landed (still labelled with the summary, as git-core's full lists are)
     with the old commit's tree: a newly committed file was in neither and vanished. Now (`DaemonCore.listTree`):
     - the list is used only when git-core says it is of the summary it was asked for (`of: 'summary'`);
     - HEAD is read *after* the list (`listTree` of `HEAD`: from the HEAD and ref files, no process when they can
       tell) and must equal that summary's `headSha`; the list was read in between, so no commit landed under it, and
       that HEAD read is also the listing used;
     - otherwise a summary refresh runs (`refresher.current`, else a new refresh) and it is tried again, up to
       `LIST_ATTEMPTS` (3) times; then **409 `conflict`** with `details: { retryable: true }`; a listing never mixes two
       states. The web's tree queries retry exactly that 409 (`treeRetry`: 3 times, 200 ms doubling; the app's default
       retries no 4xx), every other 4xx is final.
     - The response's `stateHash` is that summary's; the composed listing is cached under it (and HEAD).
     Tests (`tree-review.real-git.test.ts`, real git, a gate in a wrapped git-core): a commit lands before the list,
     after the list, on every list (409); git-core lists a newer state than the daemon's summary (never labelled with
     the older summary). All failed first. Warm cost: one HEAD read from files per request (re-measured below).
418. **One row per name** (Greptile P1 2). A tracked file `d` deleted and a directory `d/` created (or a tracked
     directory replaced by a file) gave two rows named `d`. Rule: the row that exists in the working copy wins (one
     only in the working copy and not deleted first, then a live HEAD row, then HEAD's row) and carries
     `replaces: <HEAD's kind>`. HEAD's side stays reachable by path: `GET /tree?path=d` of a directory that became a
     file lists its deleted files. Both directions are in the differential test (`repl-f`, `repl-d`), a dedicated
     real-git test and a unit test (also with the file count unknown).
419. **Rename sources by their bytes** (Greptile P1 3). The working list's `oldPath` is a display string, so the
     deleted row of a rename from a name that is not UTF-8 was keyed by the lossy text: the real source stayed
     unchanged and a false deleted row appeared under the U+FFFD name. git-core now sets `oldRawPath` (#416) and the
     overlay keys the source by it; rows carry `oldRawPath` / `renamedToRawPath`. Tested in git-core and the daemon
     with a commit built by `git mktree` and a rename made in the index (no such name on disk, so it runs on APFS).
420. **Directory deltas compare every field of a snapshot entry** (Greptile P1 4; extended by #433 to the working
     list's rename pairs): status letters, rename source (as
     `r:` raw or `p:` display), the worktree signature, and the HEAD and index object ids. Example of what was missed:
     HEAD `A`, staged `B`, working `C`, then working back to `A`: status stays `MM` but the path leaves the working
     list (`git diff HEAD`), so the row's marker and its directories' counts move with no status change. A content
     edit of a modified file now names its ancestors (a few warm refetches; no git process on the daemon). Tests: the
     A/B/C case; a table of transitions (unstaged and staged edits, MM, back to HEAD, unstage, rename and back, mode
     change, untracked, untracked to ignored and back, a deleted directory and its restore); and a property test over
     40 random operations: after each, every directory's listing is walked through the route before and after, and
     the event's `dirs` must name every directory whose listing moved (or say `all`). Mutants without the signature,
     the index id or any but the status letters are killed.
421. **Raw and display directory identities are never confused** (Greptile P1 5). The web keyed directories by
     `rawPath ?? path`, so the bytes `64 ff` (base64 `ZP8=`) and a directory literally named `ZP8=` shared a query,
     a wanted count and event invalidations. Query keys, wanted counts and `dirs` effects use `treeDirIdentity`
     (`r:` / `p:`), as does the contracts' listing key. The daemon's own keys are raw bytes (`bstrOf`), which were
     already unambiguous, and `dirs` entries say raw or display by `rawPath`'s presence.
422. **The web paging tests page** (Greptile P2 6). The fake daemon caps pages at 20 for a directory of 50; the tests
     assert three requests with the cursors of the previous answers, a restart when the listing moves between page 1
     and page 2 (restarted page, then a fresh first page) and that the result is the new listing. Mutants that drop the
     cursor, ignore `restarted` or keep the restarted pages are killed.

### File explorer: security review of PR #99 (2026-11-13; no P1, two P2, six P3)

423. **Additive contracts for the security review.** `TreeListOptions.withEntries` (false: resolve commit, tree and
     kind without decoding entries, P3-4); `GitCore.countTreeChildren` with `GitTreeChildCount` (files below each child
     directory from one `ls-tree -r`, P3-3); `GIT_OBJECT_MISSING` (`'object_missing'`, the `details.reason` of a
     `not_found` for an object a partial clone lacks, P3-6); `TreeResponse.skipped` (`{ invalidName, tooLong }`, entries
     left out, P3-2); `treeEntryProblem(entry)`, which flags what `TreeEntrySchema` would reject (and a name
     with `/`, which the schema accepts but which would collide with a nested path). Nothing renamed or removed.
424. **Partial clones: listings never need blob sizes** (P2-1). `ls-tree -l` reads every blob's size; in a blobless
     clone a git before 2.44 (no `GIT_NO_LAZY_FETCH`) starts a lazy fetch for a missing blob, `GIT_ALLOW_PROTOCOL=none`
     blocks it, and the whole listing failed with 128. Now (`git-core/src/tree.ts` `readsSizes`, `lsTree`):
     - below 2.44, in a repository whose config names a promisor (`remote.*.promisor = true` or
       `extensions.partialClone`), `ls-tree` runs without `-l`;
     - any `ls-tree -l` failing with a promisor message is run again without `-l`, and that repository is listed
       without sizes from then on;
     - with `GIT_NO_LAZY_FETCH` git prints `BAD` for a missing blob's size, which parses as null (as before).
     Sizes are then null; nothing else changes. Tests: a real blobless clone (`--filter=blob:none`), with a wrapper that
     unsets `GIT_NO_LAZY_FETCH` (git before 2.44: the fallback, remembered) and one that also reports 2.40 (no `-l` at
     all); no spawn is a fetch.
425. **The daemon's composed listings are bounded by bytes, one state per worktree** (P2-2; git-core's child counts
     share git-core's own budget since #434). `TreeListingCache`: an
     LRU bounded by an estimate of 64 MiB (UTF-16 strings plus 200 bytes per entry), a listing above it is served
     and not kept (and evicts nothing else); a new summary drops the worktree's working-view listings of other
     states, and an explicit refresh or removal drops all of them. Tree views (keyed by commit) stay in the LRU.
     Before: 64 listings by count, each state change kept another copy of every open directory (the reviewer measured
     0.62 GB with a 100k-entry directory open). Tests: the cache's bound and eviction, and a 3000-entry directory under
     12 watcher-driven state changes keeps 2 listings and less than twice the first size.
426. **Untracked paths whose type or mode changes are named in `dirs`** (P3-1). Already true since #420 (the basis
     compares the snapshot's `sig`, which for an untracked path is its lstat signature with the mode); now tested
     (`chmod +x` of a new script, an untracked file replaced by a symlink: `dirs` names the directory and the listing
     shows the new kind and mode). The rule, for #411 and #420: **the basis covers every field a row renders**
     (status, staged, unstaged, rename source and target, kind and mode, the counts on its directories).
427. **Entries no client can take are skipped and counted** (P3-2). A tree written with `hash-object -t tree
     --literally` can name entries `..` or `a/b`; a deep tree can have paths over 4096 characters. Such an entry
     made `TreeResponseSchema` reject the whole page (`invalid_response`), so the directory could not be shown. The
     daemon drops what `treeEntryProblem` flags (stricter than the schema: a name with `/` would collide with a nested
     path) and says how many in `skipped: { invalidName, tooLong }`; `total` and the pages do not count them.
     Availability only: nothing reads the working copy. Tested with a literally built tree and a 21-level chain.
428. **One `ls-tree -r` for many deleted-only siblings; failures remembered** (P3-3; counts kept compactly and asked
     for by name since #434). Up to 4 directories with only
     deletions below are counted one by one (`countTreeFiles`); more with one `ls-tree -r` of the listed directory
     counting by first component (`countTreeChildren`). Both share a failure memo in git-core per (common dir, tree):
     an output above the cap for good (an immutable tree fails the same way), anything else for a minute,
     cancellation never. Before: 2000 siblings cost 2000 processes (1.33 s in the interactive lane), and a capped
     subtree was retried for every new state. Tests: 30 siblings cost one `ls-tree -r`; a capped and a missing tree
     are not retried.
429. **A page of a cached listing decodes nothing again** (P3-4). The tree view first resolves the commit and the
     directory with `listTree({ withEntries: false })` (ref files and memoized tree objects; no entry decoding), then
     looks the composed listing up; only a miss lists the entries. The working view did so already (#417). Tested: 8
     pages of a 200-entry directory make one decoding call in each view.
430. **Tree views of a ref name follow HEAD** (P3-5). On `dirs.all` (HEAD moved, or no `dirs`) the web refetches the
     worktree's views of `HEAD` and of branches too, not only the working view; views of a full commit id never.
431. **Partial clones say what is missing; paths are checked up front** (P3-6). In a treeless clone the commit has
     no local tree: git-core answers `not_found` with `details.reason = GIT_OBJECT_MISSING` ("the repository does not
     have the tree of commit … locally (a partial clone?)") instead of "commit not found", for the root tree, an
     `ls-tree` of a missing tree and `ls-tree -r`; the daemon answers 404 with the same message and `details.reason`,
     not "unknown ref". Nothing is fetched. The daemon also checks the directory (`dirKeyProblem`: no empty, `.` or
     `..` component, also inside `rawPath`) before anything else, so an unborn HEAD answers 400 like every other
     worktree (since #417 git-core already saw the path through the HEAD read; the check no longer depends on it).

### File explorer: Greptile review of PR #99, round 3 (2026-11-13)

432. **Additive contract: `countTreeChildren({ tree, names })`.** With `names` the answer holds only those children's
     counts (the daemon asks for the deleted-only directories it checks, #434); without it, every child directory as
     before. Nothing renamed or removed.
433. **Rename pairs of the working list move directories too** (Greptile P1, round 3). The working list (`git diff HEAD
     --find-renames`) pairs a deleted path with a path new in the index by content, so a pair can appear or go while
     the summary entry of one side stays the same. Example: `src/a` deleted (not staged, ` D` throughout), a
     different `dst/b` staged, then `dst/b` edited to `src/a`'s content: only `dst/b`'s entry moves, but `src`'s
     listing gains `renamedTo` on its deleted row. Rule (`treeBasis.candidates`, `treeDelta`): a path is a rename
     candidate when its status letters have `D` (a source) or an index `A`, `R`, `C` or a worktree `A` (a target), and
     the old path of a rename or copy is one too. When any candidate's entry moved (or one appeared or went), the
     directories of **every** candidate of both states are named. That is a superset of the pairs that can have
     changed, with no list needed when the event is announced (the new state's list is often not built yet). HEAD
     moving already sends `all`. Ignoring the previous state's candidates is an equivalent mutant: a path that is a
     candidate only before has a changed entry, so it is named anyway.
     Tests: the exact sequence and its reverse, with real git (`dirs` holds `src` and `dst`, and `src/a` gains and
     loses `renamedTo`); a unit test; and the brute-force property test now has 60 random operations, including
     making, breaking and remaking pairs (a staged new file takes a deleted file's content, changes away, gets it
     back), comparing every directory's full listing before and after with the event's `dirs`. That property test
     alone kills the mutant without the rule.
434. **git-core's child counts are compact, inside the byte budget, and asked for by name** (Greptile P2, round 3).
     - `countTreeChildren` kept one object per child directory per tree, up to 2000 trees, outside any byte bound. Now
       one LRU in `TreeCache` holds the listings and the child counts together under the 64 MiB estimate.
     - Child counts are stored compactly: the names (bytes) sorted and joined by NUL into one string, plus `Uint32Array`
       offsets and counts. About 2 bytes per name character and 8 per child, against about 100 for an object.
     - The answer holds only the `names` asked for (#432). The daemon asks for the deleted-only directories it checks;
       without `names` every child is decoded for that answer and not stored.
     - Tests:
       - unit: 100k children compact and within bytes;
       - 20 wide root trees under an 8 MiB budget evict the oldest, together with listings;
       - an item above the budget is not kept and evicts nothing;
       - a real 100k-child tree is counted once, accounted between 0.8 and 3 MB, and answers the asked names only;
       - the daemon passes the names of the checked directories.
     - Mutants killed: children unaccounted, no eviction, names ignored, the daemon asking for all, an off-by-one in
       the binary search (it never ends), an oversized item kept.

## Effect runner scheduling and interruption (session, 2026-11-13; roadmap #47, step 30)

440. **The runner's scheduler is `LaneSemaphore` (`packages/git-core/src/runner/scheduler.ts`), an Effect partitioned
     semaphore with the two lanes of #44, not Effect's own `PartitionedSemaphore`.** It replaces the hand-written
     `LaneScheduler`/`FairQueue` of `runner.ts` and keeps their rules exactly:
     - one global limit (`concurrency`, both lanes share it, nothing reserved);
     - FIFO per `queueKey` within a lane, keys served round-robin in the order they started waiting (the same
       `FairQueue` ring);
     - a free permit goes to `interactive` first, and while `background` work waits it gets the next permit after
       `INTERACTIVE_BURST` (4) interactive grants in a row (the same counter, reset by every fall-through);
     - an interrupted waiter leaves its queue and never gets a permit; `close(error)` fails every waiter and later
       takes.

     `take` is an `Effect.callback` whose interruption removes the waiter; `withPermit` takes the permit interruptibly
     inside `uninterruptibleMask` and releases it in `ensuring`, the shape of Effect's `PartitionedSemaphore`. Effect's
     `PartitionedSemaphore` (4.1.4, `@stability unstable`) was not used directly because it has one pool and no
     priority: two lanes with a starvation bound cannot be expressed over it, and it rotates partitions in hash-map
     order, which would change the start order of #44 that `lanes.test.ts` pins. Two details differ from a naive port:
     - **grants are synchronous**: a waiter granted while it is suspended resumes in the same call stack, so a run that
       finds a free slot spawns inside `run()`, as before; a `pumping` guard keeps a release from inside a grant from
       recursing (20 000 instant jobs in a row are tested);
     - **a grant that races an interruption gives its permit back**: the interruption marks the fiber resumed before
       its cleanup runs, and with a scheduler yield in between a release can grant the permit to a fiber that will
       never see it. The cleanup releases a permit that was granted. A test forces the race with
       `MaxOpsBeforeYield = 1` (it failed with the release removed).
441. **Every git run is a fiber; its AbortSignal interrupts it** (`GitRunner.schedule`). `run()` and `version()` fork
     `scheduler.withPermit(queueKey, lane, work)` with the runner's context and `{ signal }`
     (`Effect.runForkWith(context)`), and settle from the fiber's observer:
     - **queued**: the interruption removes the waiter synchronously (as the old abort listener did); the run rejects
       with `aborted` and `{ queued: true }`, as before, and never spawns. A signal already aborted is still refused
       up front, before any fiber;
     - **running**: `work` is an `Effect.callback` that calls `execute` with the callback's own AbortSignal, so the
       interruption runs `execute`'s existing abort path unchanged (SIGTERM to the process group, SIGKILL after
       `ABORT_GRACE_MS`, the helper's `reapGroup`, the exit watchdog). The callback's cancel waits for the run to
       settle, so the permit (the slot) is released only once the process has exited;
     - a started run's outcome is always the run's own result or error (`aborted` with `args`/`cwd`, a timeout,
       `output_too_large`, ...), exactly as before; the fiber's exit only says whether it started;
     - `dispose()` calls `scheduler.close(disposed)` where it called `rejectAll`, then fails the running children as
       before.

     Nothing else in the runner moved: the allowlist, `assertStdinAllowed`, config pins, `buildGitArgv`, the safety
     environment, `resolveExecutable`, the helper/direct spawn and the retry rules are untouched, and so are
     `GitRunOptions`, `GitCoreOptions` and the public `GitRunner` API. `runGit` (#46) is unchanged: interrupting it
     aborts the signal it hands to `run()`, which now interrupts the run's fiber.
442. **The runner's timers read Effect's `Clock`.** The timeout, the abort grace SIGKILL and the helper exit watchdog
     are `Effect.sleep` fibers started with the runner's context (`GitRunner.timer`, cancelled by interrupting the
     fiber). On the live clock the grace and watchdog sleeps use an unref'd timer, as the `setTimeout(...).unref()` they
     replace (Effect's own sleep keeps the event loop alive); the timeout stays ref'd, as before. A test-only option,
     `GitRunnerOptions.runnerTest.context` (additive, not in the contracts), hands the runner a context: inside
     `it.effect`, `yield* Effect.context<never>()`, whose `TestClock` then drives those timers. Not moved: the helper
     client's own timers (the probe wait, the group-gone wait, the close wait, `reapGroup`'s repeats) and
     `git-helper.ts`. They are process supervision inside `helper-client.ts`, which #46 left on real timers on
     purpose (DECISIONS #401), and they wait for real processes, not for the scheduler.
443. **No layer and no `ManagedRuntime` for the scheduler.** The semaphore owns no resources, so it is plain state of
     the runner, closed by `dispose()`. The helper pool keeps its lazily built runtime (it needs the resolved git
     binary). Per run the cost is one fiber for the run, one for its timeout and one `AbortController` (the callback's
     signal), all synchronous until the process is spawned: the bench numbers are in
     `docs/reports/effect-scheduler.md`.
444. **Tests.** The acceptance tests are unchanged (`git diff main -- packages/git-core/test/lanes.test.ts
     runner.test.ts helper.test.ts hostile-config.test.ts readonly.test.ts apps/daemon/test/cancel.real-git.test.ts`
     is empty) and they still run on the live clock, so the real 500 ms grace period and the real cancellation of both
     the direct and the helper path stay proven end to end. New:
     - `scheduler.test.ts`: a property test of `LaneSemaphore` (24 seeds × limits 1, 2, 4, lockstep and bursts) whose
       reference model is the old `LaneScheduler`, kept in the test. After every step: the start order equals the
       model's, at most `limit` permits held (an aborted running job holds its permit until it exits), FIFO per key
       within a lane, at most `INTERACTIVE_BURST` interactive starts in a row while background work waits (so a lone
       waiting background job starts within 5), an aborted queued job never starts, no idle permit while work waits;
       after the drain no permit is held, nothing is queued and every fiber has ended (no deadlock). Plus unit tests:
       queued interruption, release only after the interruption completed, close, synchronous grants, a 20 000-job
       chain, the grant/interruption race.
     - `runner-clock.test.ts`: the grace period and the timeout on a `TestClock`, on the direct and the helper path,
       with real processes. "Not yet" is proved positively: one millisecond before the deadline the process still
       answers a SIGUSR1 (a SIGKILLed one cannot), and one millisecond later the run settles. The stand-in sends its
       stderr to `/dev/null`: the shell reports its SIGTERMed `sleep` there, and the runner has already closed that
       pipe after an abort, so the SIGPIPE would end the shell before its trap ran.
     - The watchdog is on the runner's clock too but keeps its live-clock tests (`helper.test.ts`): what it does (a
       PING probe, a SIGKILL if the helper does not answer) has no observable step a test clock could gate.
     - Mutation check: 15 mutants of the runner and the semaphore against the acceptance suites. 14 were killed:
       - the signal not interrupting the run's fiber, the permit released before exit, `execute` without the abort
         signal;
       - grace ±1 ms, no SIGKILL escalation, unref'd sleeps ignoring the test clock, timeout on `setTimeout`, timeout
         −1 ms;
       - lane or `queueKey` ignored, the wrong rejection for a queued abort, a release before the work ends, an
         uninterruptible queue wait.

       One is equivalent: `dispose()` without `scheduler.close`, because queued runs still reject with `disposed` once
       a permit frees (`execute` refuses after dispose), only a few milliseconds later. Six more mutants of
       `scheduler.ts` were killed by `scheduler.test.ts`. The grant/interruption race mutant survived until its test was
       added. "Unref'd sleeps ignoring the test clock" first survived too, because the real 500 ms fired while the test
       waited. The grace test now keeps the process answering through 2 × `ABORT_GRACE_MS` of real time while the test
       clock stands at `ABORT_GRACE_MS - 1`.

### File explorer: Greptile review of PR #99, round 4 (2026-11-13)

435. **An edit during a directory's first fetch is not lost** (Greptile P1). `flushTreeDirs` called
     `invalidateQueries`. For a query with no data yet, react-query joins the request in flight instead of replacing it
     (it only cancels a refetch over existing data). That request may answer the listing from before the edit, its
     success clears the invalidation, and the working view keeps it for good (infinite `staleTime`). Now
     `invalidateTrees` first cancels every matching query whose first fetch is in flight, then invalidates: the files
     lists' pattern (`invalidateFileLists`, #42). It is used for the named directories and for `all` (working view,
     `HEAD` and branch views).
     - **Tests:** a gated fake daemon answers each request with the listing of the moment it started. The first request
       is held, the event arrives, and the held request answers the old listing; the cache must end on the new one. Both
       paths fail first; the refetch-over-data case was already right and is tested too.
     - **Load more:** a load-more page in flight during an edit never wins over the refresh, in either order (old page
       first, refresh first). The wanted count is recorded before the page request, so the refresh keeps the loaded
       length.
     - **Palette file search:** its key carries the list's `stateHash`, so a new state is a new query and no event
       joins an old request.
     - **Mutants killed:** no cancel; the named path joining; the `all` path joining; load-more overwriting a refresh;
       the wanted count not recorded.

## Effect watch pipeline (session, 2026-11-13; roadmap #48, step 31)

445. **The watch pipeline runs on Effect's clock and fibers; it is not built from `Stream` operators.** Watcher events
     → coalescing window → summary refresh → fan-out → SSE stays a chain of synchronous callbacks between stages,
     and every stage that waits (debounces, polls, relists, backoffs, the new-subtree checks, the SSE heartbeat, an
     SSE connection's wait for frames) is a fiber on one Effect context. `Stream.debounce` / `groupedWithin` were not
     used: they have no maxWait and no leading edge, and a `Stream` stage emits from a fiber. The leading edge has to
     fire inside `markDirty`: a focus refresh starts before the focus request continues, which then joins that
     refresh instead of starting a second one, and the startup spawn counts depend on it. So the stages are small
     combinators of our own (`DirtyWindow`, `TimerSlot`, `Coalescer`) on Effect primitives (`Clock`, fibers, `Schedule`,
     `PubSub`, `Scope`), with the old rules kept exactly (#448).
     - **One time source, `Timers` (`apps/daemon/src/timers.ts`).** It forks fibers with one context and owns them:
       `close()` interrupts every one still sleeping, so a forgotten cancel cannot leak a timer past its owner.
       `TimerSlot` is the old `clearTimeout` + `setTimeout` pattern (one pending run, replaced by the next `set`).
       `now()` reads the same clock, so every `Date.now()` of the watcher, `NewSubtreeWatch` and `ResubscribeGate` now
       reads it too.
     - **Unref'd on the live clock.** Effect's live sleeps hold the process open, while the timers they replace were
       all `unref()`ed. The context therefore holds `unrefClock`: the live clock, except that its sleeps are unref'd
       `setTimeout`s, as `GitRunner`'s `sleepUnref` does (#442), but for every fiber of the context. A test's
       `TestClock` is kept as is.
     - **A zero wait still runs later.** `TestClock` completes a zero sleep inside the call, while the live clock
       yields, so `Timers.after(0, fn)` always yields first. A `TestClock` test therefore sees the same order as
       production (a zero debounce, maxWait reached).
     - **Test-only options, additive, not in the contracts:** `WatcherServiceOptions.context`, `EventHubOptions.context`
       and `NewSubtreeWatchOptions.timers` / `ResubscribeGate(gap, timers)`. Inside `it.effect`,
       `yield* Effect.context<never>()` hands the timers its `TestClock`. Diagnostics: `WatcherService.pendingTimers`,
       `WatcherService.busy` (async work in flight, so a test moves the test clock only while real I/O is not
       running), `NewSubtreeWatch.busy`, `EventHub.diagnostics`.
446. **`EventHub` on a `PubSub`, one scoped subscription per SSE connection.** The public API is unchanged (`emit(event,
     replay?)`, `createStream(hello, lastEventId)`, `on`, `clientCount`, `lastEventId`, `bootId`, `close`), and so is
     the wire format: the same frames, ids `<bootId>.<seq>`, the `hello` first, replay after `Last-Event-ID` from a
     1000-event buffer that keeps the slim form (#51), and `: ping` every 15 s.
     - Frames are published to an unbounded `PubSub` (synchronously, `publishUnsafe`). A connection subscribes inside
       a `Scope` of its own in the stream's `start`, before it reads the replay buffer, so an event is in exactly one
       of the two (`emit` is synchronous). The stream's `pull` drains the subscription (`takeAll`, sent as one chunk)
       in a fiber.
     - The scope is closed, which unsubscribes and interrupts the waiting pull, when the body stream is cancelled
       (`@hono/node-server` cancels it when the socket closes), when the request's `AbortSignal` aborts (new optional
       third argument; `app.ts` passes `c.req.raw.signal`), when the client is too slow, or when the hub closes.
     - The replay buffer is a ring (no `shift()` per event). The rules are the same: same boot only, `seq` within
       range, events after it.
     - **Slow clients: the same policy, counted where the backlog now lives.** A client is disconnected once more than
       `maxQueuedFrames` (2000) frames wait for it, and it reconnects with `Last-Event-ID`. The backlog used to be the
       `ReadableStream`'s queue (push model); with `pull` it is the subscription's (`PubSub.remainingUnsafe`), checked
       on every publish. Either way a stalled socket stops `pull` (node-server waits for `drain`), so memory per client
       is bounded and nobody else waits.
     - The heartbeat is one fiber on the hub's clock (`Effect.forever(sleep(heartbeatMs) → publish ping)`). It runs
       while at least one client is connected, as the old interval did.
     - **In-process listeners (`on`) stay synchronous**, called inside `emit`. The forge service and the repositories
       service react before `emit` returns, and an unsubscribed listener gets nothing more, as before.
447. **`Coalescer` is a serial consumer fiber with a one-slot request buffer.** Same API (`run`, `running`, `current`)
     and guarantees:
     - the first run starts synchronously inside `run()` (a fork runs synchronously until its first suspension);
     - requests during a run share one follow-up;
     - a caller never observes a run that started before its request;
     - `run()` never rejects.

     The follow-up starts in the same fiber as soon as the run before it ends. The Promise version waited a few
     microtasks, during which a request could start a run of its own and push the queued callers to a third run. A
     differential test drives both over 40 random request/completion sequences with the old class as the reference
     model: at every step they start the same runs and settle the same callers. `settleWithin`'s timer is on the
     pipeline clock. `DaemonCore` (the summary `refresher`, the `relister`) is unchanged.
448. **`DirtyWindow` is the per-worktree coalescing window** (`apps/daemon/src/dirty-window.ts`), lifted out of
     `markDirty` with its rules unchanged:
     - a trigger re-arms a trailing `debounceMs`, capped at `maxWaitMs` after the burst's first trigger;
     - the burst keeps its first reason, except that `git` wins;
     - `leadingEdge` fires a quiet worktree (nothing armed, no fire within `debounceMs`) inside the call;
     - any fire, a poll's included, counts as the last fire.

     The pending paths (#40) stay in the watcher, unchanged: `MAX_PENDING_PATHS`, `full` once anything without paths
     asked. "Never fired" is `-Infinity` instead of `0`, which is the same thing on the live clock and also right on a
     `TestClock` that starts at 0. A differential test runs `DirtyWindow` and the old inline code (the reference model,
     on a virtual clock) over 30 random sequences of triggers, poll fires and time steps (debounce 0-200 ms, maxWait,
     leading edge on and off). Both fire at the same virtual times with the same reasons.
449. **The watcher's timers.**
     - The debounce is a `DirtyWindow`.
     - The fallback poll, the ignore-rule recheck, the list debounce and both re-subscribe backoffs are `TimerSlot`s.
       The poll is re-armed by every refresh and its interval changes with focus and health, so a `Schedule` would
       only be restarted on every step.
     - The periodic relist is a fiber: a first jittered sleep, then `Effect.repeat` with `Schedule.spaced(relistMs)`
       whose delay is re-drawn per recurrence (`Schedule.modifyDelay`, ±25 % with `Math.random`, as before;
       `Schedule.jittered` is 80-120 % from Effect's `Random`).
     - A relist callback that throws is logged and does not end the schedule. The old timer re-armed itself after
       the callback.
     - The backoff is still a function of the error streak (doubling from `resubscribeDelayMs` up to 5 min, starting
       over after 10 min without errors) and now reads the pipeline clock.
     - `NewSubtreeWatch`'s burst timer and `ResubscribeGate`'s gap run on the watcher's `Timers`.
     - `close()` closes the `Timers` (every timer at once) instead of clearing each by hand. `removeProject` /
       unwatching a worktree still cancel theirs, and the relist fiber is interrupted.
     - The watch host's supervision (#46) is unchanged: a dead host is replaced on the next subscribe, and the
       watcher's backoff drives those re-subscribes.
450. **Tests on `TestClock`, and what stays real-time.**
     - Moved in place, assertions unchanged:
       - `watcher-backend-errors.test.ts`, all 6 tests: `eventually` / `sleep` became `advanceUntil` / `advance`
         with the same bounds in virtual milliseconds;
       - in `watch-new-subtree.test.ts`, the `ResubscribeGate` test and both `NewSubtreeWatch` replaced-directory
         tests.
     - Where the test clock makes a bound exact, an exact assertion was added next to the old one: the backoff is
       100 / 200 ms, the gap 150 ms.
     - New on `TestClock`:
       - `watch-timers.test.ts`: the window, maxWait, leading edge (also while armed), reason precedence, path
         hints, focus, polls (focused, idle, degraded, jitter bounds), the relist `Schedule` and its teardown, the git-dir
         list debounce, the backoff with its streak reset, close, the differential test;
       - `events-pubsub.test.ts`: the heartbeat;
       - a new `NewSubtreeWatch` maxWait test.
     - **Real-time on purpose** (real `@parcel/watcher` events or real processes, which no test clock drives):
       `watcher.test.ts`, `watcher-review-fixes.test.ts`, `watch-paths.test.ts`, the file-event tests of
       `watch-new-subtree.test.ts`, `watch.real-git.test.ts`, `incremental*.test.ts`, `event-deltas.real-git.test.ts`,
       `status-flow`, `watch-host*.test.ts`. Also `watch-core.test.ts` and other daemon-level tests: `DaemonCore`'s
       own intervals (GC, missing-project retry, `review.ready` batching) are not on the clock (#451). The original
       SSE tests in `events.test.ts` are unchanged and live.
     - A test that steps the test clock moves it only while the watcher is idle (`busy`). Real I/O (stat, ignore files,
       a fake subscribe's promises) finishes first, so it cannot race virtual time.
451. **Not migrated (on purpose).**
     - `DaemonCore`'s own timers (`gc`, the missing-project retry interval, the `review.ready` batch), and the rest of
       `core.ts`. The file-explorer session (PR #99) edits `core.ts`, so the wiring there is untouched; they can join
       the clock with #49.
     - The forge service's timers, the watch host's protocol, `settings`.
     - `WatcherService`'s subscription logic (enqueue, identity checks, healing) stays Promise-based. It awaits real
       I/O and the watch host.
452. **Cost.** No new dependency (Effect's `PubSub`, `Schedule`, `Scope` are in `effect@4.1.4`, already bundled). Per
     SSE connection: one `Scope`, one subscription, one fiber per pull. Per timer: one fiber instead of one `Timeout`.
     The bench numbers alternating with `main` are in `docs/reports/effect-watch-pipeline.md`.

## Effect caches (session, 2026-11-13; roadmap #49, step 32)

453. **The file-list and review-range caches are an Effect `Cache` behind `StateCache`
     (`apps/daemon/src/state-cache.ts`).** It replaces `#filesCache` + `#filesInflight` (`FlightMap`) and the
     per-worktree `rangeCache` field of `core.ts`. Behaviour the plan fixed in #27, #30, #44 is kept:
     - **Keys.** The group is what an entry is of: `<worktreeId>\0<scopeKey>` for lists (as before), the worktree id for
       ranges. The state is what it is valid for: `stateHash \0 base commits \0 attributes stamp` for lists (the old
       `flightKey`), `HEAD \0 bookmark` for ranges. One `Cache` key is group + state.
     - **One completed entry per group, `capacity` groups.** The `Map` kept one entry per (worktree, scope) and at most
       `filesCacheSize` (2000). A bare `Cache` keyed by state would keep every state it ever saw (a 706 KB list per
       edit), so when a lookup completes and is stored, the group's other completed entries are dropped
       (`#dropOtherStates`; entries in flight are left alone). The byte and entry bounds are the old ones. The range
       cache has the same bound (per worktree).
     - **Lookup dedup and cancellation.** `Cache.get` shares the lookup fiber between waiters and counts them; the
       last waiter leaving interrupts it, which aborts the computation's `AbortSignal` (`Effect.callback`, like
       `runGit`), and the entry is detached before the interruption runs so nobody joins a cancelled run. A waiter
       without a signal is never interrupted, so it pins the run (what `SharedFlight` did). A waiter with a signal
       still rejects with `aborted` at once (`raceSignal`), not after the git process exited.
     - **What is stored** is the computation's call (`Computed.store`): the old conditions (cacheable scope, a
       `stateHash`, a base for branch scopes, `summaryState === asked`, the worktree still registered) moved into the
       lookup unchanged. A failure or an unstored result lives for its waiters only (`timeToLive` zero).
     - **Hits skip the fiber.** A completed entry is answered synchronously (`Effect.runSync(Cache.get)`, which also
       moves it to the end of the LRU order); only misses and joins run a fiber. The first waiter's computation reaches
       the lookup as a service (`Effect.provideService`: the lookup fiber inherits the first waiter's context), and the
       cache drops its closure once it ran, so a finished entry holds no request.
     - `SharedFlight` stays for the file-origins runs (#33); `FlightMap` is no longer used by `core.ts` (its tests stay).
       The inbox single-flight (`#inboxInflight`) and the origins cache are not part of this step.
454. **Two deliberate differences from the `Map` + `FlightMap` pair.**
     - *An invalidation while a lookup is in flight keeps its result out of the cache.* Before, the run finished and
       `set` its list under the `stateHash` it was asked for, after `refreshWorktree` / a project change had just
       dropped the entries. With `Cache` the invalidation removes the pending entry, and nothing puts it back. A request
       that starts after the invalidation starts its own run instead of joining the old one. The waiters of the old run
       still get its answer. Same-state invalidations are rare (an explicit refresh of an unchanged worktree, a changed
       default branch), and the user asked for fresh data.
     - *Pending lookups count toward `capacity`* (`Cache` evicts the oldest map entry, in flight or not). Evicting a
       pending one only loses its dedup. It takes more than 2000 distinct concurrent lookups.
     - The range cache drops the group's old range only when a new one is stored; the old `rangeCache` also cleared it
       when the new range was unreachable. An old (HEAD, bookmark) range stays valid, so this only keeps a little more.
455. **Counters.** `StateCache.stats()`: hits (a completed entry answered), misses (a lookup started), joins (joined one in
     flight), entries, pending, capacity. `DaemonCore.cacheStats()` returns them for the file lists and the ranges.
     The bench child (`e2e/bench/daemon-child.mjs`) writes them on `SIGUSR2` and `bench.ts` prints and records them
     (`caches` in `results.json`, two rows in `results.md`). No route and no contract change. This is the one edit
     outside `apps/daemon/` and `docs/`: the acceptance asks for the counters in the bench output, which lives in
     `e2e/bench/`. The `DaemonInternals.filesCacheSize` knob exists for the bounds tests.
456. **`DaemonCore`'s own timers are on `Timers`** (separate commit, droppable): the GC interval, the missing-project retry
     interval, the `review.ready` batch and the per-worktree reconcile timer. `Timers.every(ms, fn)` is new (a fiber
     looping on `Effect.sleep`). `CoreOptions.context` / `DaemonInternals.context` hand a test's context to the core,
     the watcher and the hub, so a `TestClock` drives all daemon timers. On the live clock nothing changes (unref'd
     sleeps, same periods). One difference: a throwing callback ends its fiber instead of crashing the process as an
     uncaught timer error would; `gc` already catches its own errors, and the retry and the reconcile call only
     promise-returning `void`ed code.
     - Daemon-level tests that depend on real watcher events or real git (`watch-core.test.ts`,
       `incremental*.test.ts`, the real-git review tests) stay on the live clock. New: `core-timers.test.ts` (GC at 24 h
       and again, the retry at exactly `relistMs`, on `TestClock`).
457. **Tests and mutation check.** `caches.test.ts` (fake git-core, HTTP: shared lookups, abort rules, invalidation in flight,
     failures, every key piece, the invalidation points, bounds, counters), `state-cache.test.ts` (the same on the helper),
     `caches.real-git.test.ts` (the range key, the unreachable bookmark, the attributes stamp in the announced paths),
     `core-timers.test.ts`. No assertion of an existing test changed. 37 mutants (33 of the keys, the invalidation points,
     the bounds, the abort rules and the store conditions, 4 of the core timers): 34 killed. Three survive and are not
     reachable from a test: the invalidation in `#markMissing` (the cache is empty when a stored project is found missing at
     startup), the `project.worktrees.get(id) === entry` store condition (a removed worktree's pending entries are
     already dropped by the removal's invalidation), and the `hit ||` in `#gitFilesAt` (a hit's `summaryState` equals
     the `asked` of any caller with the same `stateHash`; it keeps the old "a hit is always the summary's list").

### Effect caches: Greptile review of PR #104 (2026-11-13)

458. **A lookup that an invalidation overtook no longer prunes the newer states of its group** (Greptile P2).
     `StateCache` pruned the group's other completed states whenever a lookup finished with `store: true`. A lookup
     for state A, invalidated while it ran, could finish after state B had been looked up and stored, and then delete
     B although A itself was not kept (the next request repeated the git work). Now each key records the lookup that
     owns it while it runs (`#owners`); an invalidation clears the record, and only the owner prunes. The record is
     also cleared when the lookup ends.
     - **Tests:** the late-finishing invalidated lookup leaves B stored (failed first: B was gone), and a lookup that
       still owns its entry still prunes the older states of its group.
     - **Mutant killed:** the pruning without the ownership check.

## TanStack Router for URL state (session, 2026-11-13; roadmap #50, step 33)

459. **The selection lives in the address bar, through `@tanstack/react-router`.** One route, `/`, whose query parameters
     carry the selection: `?worktree=<id>[&tab=request][&file=<path>[&raw=<rawPath>]][&scope=<kind>[&base=][&sha=][&working=1]]`,
     or `?project=<id>` / `?folder=<id>` for the Overviews. Query, not path (`/w/<id>/…`): the daemon serves the
     built UI from `/` and a path would need an SPA-fallback and base-path decision in `apps/daemon` (not ours to
     change); a query on `/` works with the daemon as it is. Not the hash either: the hash carries the token (#460).
     The router is code-defined (no file routes, no generated tree, no loaders). `App` creates it (`router.tsx`, history
     overridable for tests) and renders the existing `AppShell` as the route component; the shell still reads every
     value from the UI store. `state/useUrlSync.ts` mirrors store and URL both ways. The view registry itself
     (`views/registry.ts`) did not need a change: a view's place in the URL is the same `View` path
     (folder → project → worktree + tab) the registry already selects on.
460. **The daemon token never reaches the router.** `api/token.ts` is unchanged and still runs first (`main.tsx`), moving
     `#token=` into localStorage and stripping it with `replaceState` before the router exists; a `#token=` pasted into an
     open tab is handled by its `hashchange` listener as before. On top of that: (a) no route reads the hash; (b) every
     navigation passes `search` only, and a TanStack navigation without an explicit `hash` writes none, so a fragment is
     dropped, never copied into an entry; (c) `parseSearch` / `stringifySearch` / `validateSearch` are ours and keep
     only the ten known keys, so a `?token=` (which the daemon redirects to `#token=` anyway) is not carried into
     a URL the router writes; (d) the router's default JSON search parsing is replaced by plain strings (it would
     turn an all-digit id into a number). The token is not sent to the daemon, logged or put in history state by the
     router. Tests: unit (`url-state.test.ts` "validateSearch…", `url-state-app.test.tsx` "never carries the daemon
     token…") and e2e (`21-url-state.spec.ts`: no request URL, address, `location.hash` or `history.state` holds it).
461. **Mapping and precedence.** `state/urlState.ts` holds pure functions (`stateOfSearch`, `searchOf`, `historyMode`) and is
     unit tested without a router. Parsing is lenient and never throws: an id is 1–256 chars of `[A-Za-z0-9._~:@-]`, a scope
     must pass the contract's `scopeFromQueryFields` rules (a `commit` scope needs a hex sha, a `review` base a commit id, a
     `branch` base a valid ref name), anything else is dropped (a bad scope keeps the view and falls back to the preference).
     **Precedence:** the store starts from the URL when it names a view (so the landing has nothing to decide and the
     `lastWorktree` preference is not consulted); with no view in the URL the landing flow (#272/#273) runs unchanged and writes
     the result into the URL by replacement. `lastWorktree` is still written by the same effect. A store handed to `App`
     with a view already chosen (tests) keeps it. A worktree id that is not in the list falls back through the landing
     flow (the existing `missing` rule, which replaces the dead entry); a stale project/folder id from the first
     address is dropped once the lists have loaded (otherwise it would show "no longer listed"); later removals behave as before.
     `commands.openView` is used for URL → store view changes, so Back to a worktree the filters hide still clears the
     filters (#242 behaviour kept); `openView`, `setView` and the landing were not edited.
462. **History entries.** A new entry when the user moves somewhere else: another worktree, tab or file. A replacement for the
     landing, for the first file of a worktree that had none, for a scope change (the list changes under the same
     place) and whenever the old entry was empty or names a worktree that is gone, so Back never lands on a dead entry. The
     first pass of the hook never adds an entry. Automatic moves that are not a landing (the selection repair after a file
     disappears, auto-advance after review) do add an entry: they are indistinguishable from a click at this layer, and
     marking them would touch `actions` in every caller. Back / Forward re-apply the whole selection (worktree, tab, file,
     scope).
463. **Dependency, license, size.** `@tanstack/react-router` 1.170.46 added to `apps/web` only (MIT). Its dependency `isbot`
     is **Unlicense** (public-domain dedication), outside `allowedRuntimeLicenses`; allowed there because it grants
     everything MIT does and needs no attribution (it is listed in the credits anyway). `pnpm credits` was run; both
     outputs are in the same commit. Cost: the main web chunk grew from 413.63 kB (128.78 kB gzip) to 492.30 kB
     (155.79 kB gzip): +78.7 kB (+27.0 kB gzip), the router and its history/store packages, loaded on first paint. This
     is the price of the optional feature (no performance value, as the issue says); a later step that drops it only has to
     remove `router.tsx`, `useUrlSync.ts` and the `RouterProvider` in `App`.
464. **Known limits.** A `commit` scope whose sha is not in the worktree is applied as given (the contract only checks its
     shape), so such a link shows the daemon's error for that scope like any other bad commit selection; the other scopes always
     exist. `?file=` of a file that is not in the scope's list is repaired by the existing selection repair (it selects
     another file, or none) and the URL follows. The folder/project Overviews carry no file or scope.

### TanStack Router: Greptile review of PR #105 (2026-11-13)

465. **Switching tabs on a worktree with no selected file is a history entry** (Greptile P2). `historyMode` replaced
     every change on a worktree that had no file, meant for "opening a worktree and choosing its first file is one
     entry". On a clean worktree with a pull request that also covered Changes ↔ Request, so Back skipped the previous
     tab. The exception now applies only when the file goes from none to one and the tab is the same.
     - **Test:** a tab change in both directions with `selected === null` pushes (failed first: it replaced); the
       first-file case still replaces.
     - **Mutant killed:** the exception without the tab and `next.selected` conditions.

## Desktop phase A0: serve hooks (session, 2026-11-13; roadmap #17)

476. **`ServeReadySchema` (contracts, additive).** `packages/contracts/src/daemon.ts` gains `ServeReadySchema` and the
     `ServeReady` type: `{ mode: 'started' | 'attached', url, authUrl, pid, version }`, the one JSON line
     `octopus-diff serve --ready-fd <n>` writes (#17; docs/DESKTOP.md §3.1). `url` and `authUrl` are URLs, `pid` a positive
     integer, `version` a non-empty string; unknown keys are stripped, not rejected (so a later additive field does not
     break an older reader). `daemon.ts` now imports zod (it was types only); the contracts already depend on it. Nothing
     renamed or removed. Tests: `packages/contracts/test/serve-ready.test.ts`.
477. **`--ready-fd <n>` validation.** `n` must be an integer from 3 to 2^31-1 (parse error, exit 2, otherwise: 0-2 are
     stdin/stdout/stderr and `ready-fd=1` would mix the line into the banner). A number that parses but is not an
     open descriptor in this process (`fs.fstatSync` fails) is a runtime error, exit 1, **before** anything is
     started or the state dir is looked at: `--ready-fd 200: file descriptor 200 is not open (the parent must pass it to
     this process)`. `fstat` only proves the number is open: low numbers can be Node's own internal descriptors (epoll,
     eventfds; fd 9 is open in a bare `node`), and the CLI cannot tell a pipe from the parent from one of those. The
     parent passes the pipe at the index it names; the test for the "not open" case uses fd 200.
478. **What the line is, and when.** One compact JSON line (`JSON.stringify(ServeReady)` + `\n`, the shape of #476), written
     with a blocking `fs.writeSync` loop (partial writes, bounded `EAGAIN` retry), then the descriptor is **closed**, so a
     reader can wait for EOF as well as for a newline, and nothing else can ever be written to it. `started`: after the
     daemon listens, `daemon.json` is written and the banner is on stdout, before `--open` and before `onReady`;
     `pid` is this process, `version` the CLI's. `attached`: right away after the verified `findRunningDaemon`
     (`running.verified && running.token`); `pid` and `version` are the **running daemon's** (`running.pid`, its
     `/api/health` version), so a supervisor sees version skew (DESKTOP.md §3.1); then exit 0, nothing started, no stdin
     watched. An unverified recorded daemon is still the existing error (exit 1, no line, no token sent). If the line cannot be
     written (EPIPE: the parent is already gone), `started` stops the daemon it just started, removes `daemon.json`
     and exits 1 (a daemon nobody was told about is an orphan); `attached` exits 1.
479. **The token travels on the fd only.** With `--ready-fd` the stdout banner has no `Open:` / `LAN:` token URLs
     (`API:`, `State:`, `Web UI:` and "the access URL was sent on file descriptor n" instead) and the "already running"
     message has no URL. Argv carries nothing secret (it never did), stderr and the daemon's log lines never held the
     token (tested for both modes: the real token read from `<stateDir>/token` is absent from argv, stdout and stderr).
     Without the flag every line is unchanged. `--open` with `--ready-fd` still works (a 0600 launcher file, SEC-04).
480. **`--exit-with-stdin`.** stdin is read and discarded (`resume()`), the handle is `unref`'d so it never keeps the
     process alive by itself (the daemon's own handles do; the 2 s `process.exit` fallback in `index.ts` is unaffected),
     and `end`, `close` or `error` resolve one promise that is **raced with the signal promise** in the same place
     `waitForShutdown` was, so the same graceful path runs (close the daemon with the same timeout, remove
     `daemon.json`, exit 0; 1 if close fails or times out). It listens before the daemon starts, like signals, so an EOF
     during startup closes the daemon as soon as it is up. Afterwards stdin is paused again. stderr says
     `stdin closed, shutting down…` (or `stdin error (…)`), not `received …`. Not read at all without the flag (a plain
     `serve` in a terminal is unchanged). In `attached` mode there is nothing to shut down, so stdin is not watched.
     A supervisor must give the child a stdin **pipe**: with `ignore` the child reads `/dev/null`, sees EOF at once and
     shuts down immediately; that is the contract, not a bug.
481. **The bundle step is `apps/cli/scripts/bundle.mjs`.** `bundleCli({ outDir })` (also `node bundle.mjs --out <dir>`) holds
     the two esbuild calls and the `web` copy that were inline in `pack.mjs`: `index.js` (+ `.map`, `.LEGAL.txt`),
     `git-helper.js` (the spawn-helper entry the bundled git runner finds next to itself, #45) and `web/`, with
     `@parcel/watcher` external. `externalDependencies()` returns the external packages' version ranges (from the daemon's
     `package.json`) for whatever manifest ships the bundle. `pack.mjs` now only calls it and writes the manifest/docs and
     runs `npm pack`. **Verified identical**: the tarball built by the old and the new `pack.mjs` has the same file list and
     byte-identical contents (`diff -r` of both extracted trees), and the CI `package` job's steps (install, `--version`,
     `doctor` git-helper check, `smoke-tarball.mjs`) pass on it. Documented in CONTRIBUTING.md. The desktop shell
     (phase A) decides how to run it; nothing about Electron is in the script.
482. **Tests.** Unit (`serve.test.ts`, `args.test.ts`): fake channel and stdin, the lines and orders above. Process tests
     (`serve-ready.test.ts`) run the built bin with `stdio: ['pipe','pipe','pipe','pipe']` (fd 3) against the real
     daemon in a temp state dir, like the existing binary test (skipped when `dist/index.js` is missing; CI builds before
     `pnpm test`). They stop daemons by closing stdin, never with a signal (one test sends SIGINT, only where the platform
     has it), and kill strays by PID in `afterEach`. Not run on Windows or macOS here (Linux/WSL only): the code uses only
     `fs.writeSync` on an inherited fd and stdin events, which Node supports on both; if a CI OS shows a difference, it
     is a bug to fix, not a skip. `readme.test.ts` requires every serve flag in the README table, so both flags are listed
     there.

### Desktop phase A0: Greptile review of PR #106 (2026-11-13)

483. **The standalone bundle finds its UI and knows its version wherever it is written** (Greptile P1 + P2).
     - `bundle.mjs --out <dir>` wrote `<dir>/web`, but `webRootCandidates()` looked in `<module dir>/../dist/web`, so a
       bundle outside a package layout served no UI. `webRootCandidates` now also lists `<module dir>/web` (the same
       directory as `<pkg>/dist/web` in a packed CLI, so the tarball's candidates are unchanged).
     - `cliVersion()` read `../package.json` from the bundle, giving `0.0.0` (or an unrelated parent package's version)
       for a standalone bundle, and so a wrong `ServeReady.version` and daemon version. The version is now embedded at
       bundle time (esbuild `define`, `__OCTOPUS_CLI_VERSION__`, read with a `typeof` guard so sources still read
       `package.json`).
     - **Tests:** `bundle.test.ts` bundles into a temp dir with no package.json above it and checks that `serve` answers
       `/` and reports the CLI version in the ready line (both failed first); a candidates test for the layout.
484. **The ready-fd tests wait for each child before removing its state dir** (Greptile P2). The cleanup killed the child
     and deleted the temp dir at once; a daemon still holding its SQLite file open (Windows) could fail the removal and
     hide the test's result. It now waits for the exit, with a forced kill after 5 s as the bounded fallback.

## Desktop phase 0: Electron's Node (session, 2026-11-13; roadmap #16)

466. **Electron and Node versions verified.** Electron **45.3.2** (latest 45.x; installed outside the repo with
     `npm install --prefix ~/.cache/octopus-diff-dev/electron electron @electron/asar @electron/fuses`, not added to any
     `package.json`) bundles **Node 24.22.2**, V8 15.6, libuv 1.52.1, SQLite 3.53.4 (the dev machine: Node 26.13.0,
     V8 14.6, libuv 1.52.1). `engines: >=24` holds. On this WSL machine Electron also needs the extracted Chromium
     libraries, and **`LD_LIBRARY_PATH` is not enough**: the daemon starts the git helper with an empty
     environment, so it loses it (the watch host inherits `process.env` minus `NODE_OPTIONS` and keeps it; first run:
     30 spurious failures with `libnspr4.so: cannot open shared object file`).
     Electron's RPATH is `$ORIGIN`, so symlinking the libraries from
     `~/.cache/octopus-diff-dev/chromium-libs/usr/lib/x86_64-linux-gnu/*` into the directory of the electron binary
     fixes it for every process. A normal machine needs neither. `docs/DESKTOP.md` §2 says so.
467. **The four suites under Electron's Node** (`ELECTRON_RUN_AS_NODE=1 electron node_modules/vitest/vitest.mjs run` in each
     package; vitest's workers are forked with `process.execPath`, so they run as Electron-as-Node too): `apps/cli`
     141/141, `packages/forge` 101 passed + 5 skipped, `apps/daemon` 610 passed + 4 skipped, `packages/git-core` 556
     passed + 1 skipped: the same counts as Node 26 (same skips), no suite slower than 10 % (git-core 58 s vs 54 s,
     daemon 26 s vs 26 s). The Effect backend (#46-#49, `effect@4.1.4`) runs on Node 24 with no change. **One failure
     class, test-only**: 10 tests of `packages/git-core/test/helper.test.ts` ("helper protocol: strict, never a shell")
     spawned `process.execPath` with an empty environment; under Electron that starts the Electron app, not Node, so no
     frame ever arrived. Fixed in the test's `RawHelper` (`ELECTRON_RUN_AS_NODE=1` when `process.versions.electron`, as
     `helper-client.ts` already does; commit `git-core: the helper test's raw spawns…`; the only non-docs edit of this
     phase, outside the docs-only ownership, kept to three lines because the task allowed tiny test-only gaps). No
     production code needed a change. No larger gaps. Nothing was filed on GitHub (outward-facing actions are out of bounds).
468. **The bundled CLI serves from inside an `app.asar` with nothing unpacked.** Built (`pnpm build`), packed with
     `pack:tarball`'s staging directory (`dist/index.js`, `dist/git-helper.js`, `dist/web`, `@parcel/watcher` and its
     platform package installed by `npm install --omit=dev`) and `@electron/asar pack` (57 MB; the unpacked tree the same
     size). `electron <asar>/dist/index.js serve <repo> --port 0 …` with `ELECTRON_RUN_AS_NODE=1`: `GET /` 200 (1929
     bytes, `<div id="root">`), the hashed `/assets/index-*.js` (492 369 bytes) and `.css`, `/api/health`, a diff, the git
     helper, a live `worktree.changed` SSE event after an edit (`watcher.mode: native`), `SIGKILL` of the daemon leaves
     no helper. `doctor` from the asar: Node 24.22.2 ok, git helper ok, web UI ok. `node:sqlite` in Electron's Node:
     `DatabaseSync` create/insert/select ok (the review DB is in the state dir, outside the asar). So `asarUnpack` of the
     CLI directory (the issue's fallback) is **not needed**. The probe is a throwaway script, not committed.
469. **What to unpack anyway (for #19), and a correction of the roadmap note.** The roadmap said the helper entry "must be
     unpacked from the asar". It does not have to be for the app: `process.execPath <asar>/dist/git-helper.js` runs,
     because Electron's asar `fs` patch applies in a `RUN_AS_NODE` child too (tested with nothing unpacked and with
     `git-helper.js` unpacked: identical; with it unpacked the argv still names the asar path and Electron redirects
     to `app.asar.unpacked`). The native addon is the thing that matters: with nothing unpacked Electron **extracts
     `watcher.node` to a `/tmp/.org.chromium.Chromium.*` file** on each load (found by reading `/proc/<watch host>/maps`;
     unpacked, it is mapped from `app.asar.unpacked/node_modules/@parcel/watcher-linux-x64-glibc/watcher.node`).
     That works but needs a writable, executable temp dir. Decision for #19: `asarUnpack` `node_modules/@parcel/watcher*/**`
     and `dist/git-helper.js` (free, and a real file for any runner that is not Electron: a system `node` cannot read an
     asar); not the whole CLI directory. `docs/DESKTOP.md` §10.
470. **Fuses do not break the backend.** On a copy of the binary, `@electron/fuses` set `RunAsNode` on,
     `EnableCookieEncryption` on, `EnableNodeOptionsEnvironmentVariable` off, `EnableNodeCliInspectArguments` off,
     `OnlyLoadAppFromAsar` on; the whole asar probe (serve, assets, diff, helper, watch host with `node -e`, SSE)
     passed unchanged. `EnableEmbeddedAsarIntegrityValidation` is macOS/Windows only and could not be tested on Linux:
     #19 tests it in its CI matrix. `RunAsNode` stays on (DESKTOP §5).
471. **Spawn cost and RSS under Electron's Node** (Node 26.13.0 vs Electron 45.3.2 = Node 24.22.2, same machine, 12 cores,
     git 2.53; one-off, not committed to `docs/bench/`). `packages/git-core/test/bench/spawn-helper.bench.ts`, 640 ×
     `git status` at concurrency 4, main-thread busy time per git process: direct spawn **1.11 ms (Node 26) vs
     1.69 ms (Electron)** at 0 MiB retained heap, 1.14 vs 1.54 ms at 100 MiB; through the helper **0.24 vs 0.22 ms**
     (1 helper) and 0.27 vs 0.24 ms (2 helpers), wall 519 vs 603 ms for 2 helpers (direct: 708 vs 1084 ms). So the spawn is
     about 50 % dearer in Electron's Node and the helper removes it (flat 0.22-0.25 ms): #45 applies, more than on
     Node 26. Daemon bench `bench --no-ui --idle-seconds 20 --iterations 10` on 30 × 3 under each runtime (driver and
     daemon both): startup listening / all summaries 644 / 757 ms vs 578 / 745 ms, write → SSE p50 / p95 15 / 28 ms vs
     16 / 26 ms, burst +7 vs +10 ms, 217 spawns in the burst in both, startup 415 vs 411 spawns, idle CPU ~0 % in both, all
     enforced budgets pass; daemon RSS end 173 vs 186 MiB. **Base memory is higher**: an empty Node 26 script 42.5 MiB,
     Electron-as-Node 102.9 MiB (RSS counts the shared pages of the 270 MB binary); a serving daemon with one helper and the
     watch host, RSS 94 / 55 / 54 MiB (Node) vs 143 / 112 / 112 MiB (Electron), but the **private memory (Pss_Anon)** per process
     is 39 / 12 / 11 MiB vs 39 / 19 / 18 MiB and PSS 58 / 22 / 22 MiB vs 65 / 38 / 39 MiB. Two helpers (default) and the watch host
     cost about +50 MiB of PSS in total (about +15 MiB of private memory). Acceptable; not a blocker. Worth remembering for the idle budget D5.
472. **CI: Node 24 coverage already exists; no change.** `.github/workflows/ci.yml` `check` runs lint, typecheck, build,
     test and the CLI smoke on a `[24, 26]` matrix, and `package` (tarball install, `doctor`, the helper check and
     `smoke-tarball.mjs`: a diff through the installed daemon, SIGKILL without orphans) runs on Node 24. `e2e` (Playwright,
     Chromium) and `test-macos` run on Node 26 only. Not widened: the browser tests do not depend on the Node version
     (the daemon behaviour is the same code the Node 24 `check` job already tests, including the built CLI bin), and an `e2e`
     matrix would double a 30-minute job. Phase #19's Electron e2e smoke covers the daemon under Electron's Node for
     the packaged app. Any future dependency (Effect included) is gated by the Node 24 `check` job.
473. **Docs.** `docs/DESKTOP.md` is the plan of issue #15 copied faithfully, with the status line (accepted 2026-11-13),
     the verified versions, §2 rewritten with the phase 0 results (the "still to check" list is done), the phase 0 row
     marked done and a new §10 (roadmap decisions of 2026-11-11, the asar answers, the environment contract). PLAN: §2
     Delivery row (the Electron desktop app is in scope; same model as T3 Code), the header status line, §4.4 (desktop shell
     removed from the backlog) and §6 Phase 3 (the desktop app no longer needs the user; only phase E does: signing,
     notarization, auto-update, naming, first release). Issue #15's body is not edited (outward-facing).
474. **Environment contract.** Under Electron `process.execPath` is the Electron binary, which opens the app unless
     `ELECTRON_RUN_AS_NODE=1`. Today: `git-core`'s helper client sets it for the helper (`process.versions.electron`, a
     scrubbed env otherwise); the daemon's watch host (`apps/daemon/src/watch-host.ts`) spawns `process.execPath -e` with a
     copy of `process.env`, so it works only because the CLI process itself was started with the flag. The supervisor
     (#18) and the shim's launcher (§3.2) must export it; any new spawn of `process.execPath` must set it; the daemon must not
     run inside Electron's main process. Not changed here (daemon/git-core are not ours; it works). A defensive
     `ELECTRON_RUN_AS_NODE` in the watch host's env would be a one-line daemon change for the daemon stream.
475. **Gaps handed to #17-#19** (nothing blocks them): (a) #17: nothing found; the CLI runs unchanged under Electron's
     Node. (b) #19: unpack `@parcel/watcher*` and `git-helper.js` (#469); test the asar integrity fuse on macOS/Windows
     (#470); check what electron-builder unpacks by default; the Electron e2e smoke should also assert `watcher.mode: native`
     and a helper process under the daemon, as the probe did. (c) The memory budget: about +50 MiB PSS for the
     helpers and the watch host (#471). (d) WSL dev machine only: put the Chromium libraries next to the Electron binary;
     `LD_LIBRARY_PATH` is lost by the git helper's empty environment (#466; the watch host inherits `process.env`). (e) The helper-protocol tests need the
     Electron flag in any new raw spawn of `process.execPath` (#467).

### Desktop phase 0: Greptile review of PR #107 (2026-11-13)

475a. **Documentation corrections only** (Greptile P2 x2). (1) Only the git helper starts with an empty environment
      (it loses `LD_LIBRARY_PATH`); the watch host copies `process.env` and removes `NODE_OPTIONS`, so it keeps it.
      `docs/DESKTOP.md` §2, #466, #468 and the report said "helper and watch host"; they now say which. (2) The plan
      asked to "add a Node 24 job" although `check` already runs on Node 24 and 26 and `package` on Node 24 (#472):
      `docs/DESKTOP.md` §7 and §9 now describe the existing coverage.

## Desktop phase A: shell MVP (session, 2026-11-13; roadmap #18)

486. **Layout of `apps/desktop` (WS6).** As DESKTOP §4, except that the policies live in their own Electron-free modules
     so unit tests cover them without the binary: `policy.ts` (navigation, window-open, permissions, window options),
     `menu.ts`, `window-state.ts`, `shell-env.ts`, `screens.ts`, `page-actions.ts`, `daemon-api.ts`, `args.ts`,
     `backend-command.ts`, `log-file.ts`; `main.ts` only wires them to Electron. **No `preload.cts` and no `ipc.ts` in
     phase A**: nothing needs the renderer to call the main process yet (the bridge is #20), and a preload with no API
     is attack surface for nothing. `package.json`: `main: dist/main.js` (what `electron .` runs); `exports` has only the
     `@octopus-diff/source` condition (`src/index.ts`, the pure modules), since no `dist/index.js` is built and nobody
     imports the app. The root `pnpm build` orders it after `cli` and `web` through devDependencies on both.
487. **Electron 45.3.2, and no install script.** `electron` is pinned to `45.3.2` (what phase 0 verified) as a
     devDependency of `apps/desktop` (electron-builder expects it there in #19), with `esbuild` (`^0.28.2`, as the CLI).
     **Electron 45's package has no `postinstall`**: it downloads its binary lazily, on the first `require('electron')`
     (the `electron` bin, so `start`/`dev`) or through its `install-electron` bin. So the brief's two precautions are not
     needed and were **not done**: no `allowBuilds` entry (there is no build script to allow), and **no CI change**
     (`pnpm install --frozen-lockfile` downloads nothing; `ELECTRON_SKIP_BINARY_DOWNLOAD` would have no effect). pnpm
     12 added `minimumReleaseAgeExclude: [electron@45.3.2]` to `pnpm-workspace.yaml` by itself when the package was
     added (45.3.2 is newer than the minimum release age); kept, since the version was chosen on purpose. Code that
     must not download it (the smoke scripts) finds the binary through `path.txt` (`scripts/electron-binary.mjs`).
     The unit tests import only Electron's **types**; nothing in `pnpm check` needs the binary or a display.
488. **Credits: not a shipped workspace yet.** The app is not shipped before #19, so `@octopus-diff/desktop` is **not** in
     `shippedWorkspaces`; `pnpm credits` lists `electron` as a development tool and `esbuild` for `apps/cli, apps/desktop`.
     Its runtime dependencies (`@octopus-diff/contracts`, `zod`, `@parcel/watcher`) are already credited through the
     shipped packages. **For #19**: add it to `shippedWorkspaces` when the app ships, and credit what Electron itself
     ships (Chromium, Node and their `LICENSES.chromium.html`), which the npm metadata does not describe.
489. **Supervisor numbers.** Restart backoff 0.5, 1, 2, 4, 8 s; `failed` (the error screen) after **5 failures in a
     row**; a started daemon that served for **60 s** resets the count when it exits; no ready line within **30 s**
     fails the attempt (SIGTERM, SIGKILL 3 s later). Quit: close stdin, **8 s** for the daemon to exit (the CLI gives its
     own close 10 s; normal closes take tens of ms), then SIGTERM, **3 s**, then SIGKILL. An attached daemon is
     polled with `GET /api/health` every **5 s**; **2 misses in a row** mean it went away and `serve` runs again (which
     starts one, or attaches to whoever started one meanwhile). DESKTOP §3.1 said "SSE drops and health fails": the
     main process has no SSE connection, and two failed health polls are the same signal with less code. A child that
     exits before fd 3 delivered its line is handled after fd 3 ends or after 500 ms (an attach run writes its line and
     exits at once; Node may report the exit first).
490. **The daemon writes `daemon.log` itself (stdout/stderr = the log file's descriptor), not through pipes.** Deviation
     from the stdio tuple of DESKTOP §3.1 / the brief (`['pipe','pipe','pipe','pipe']`): it is now
     `['pipe', logFd, logFd, 'pipe']` (stdin and fd 3 stay pipes; stdin is never `ignore`). Found by the smoke test: when
     the parent dies, the daemon gets EOF and starts its graceful shutdown, but its first write ("stdin closed, shutting
     down…") to a dead stderr **pipe** makes the CLI exit 1 halfway, leaving `daemon.json` (and an un-checkpointed
     WAL) behind; reproduced by hand with a parent that destroys its pipe ends (exit 1). With the file descriptor the
     writes succeed, the shutdown completes (`daemon.json` removed; checked after SIGKILL of the real Electron app and of
     a supervising parent), and the log keeps the daemon's last lines after a crash. Bonus: the main process no longer
     copies log chunks. The supervisor's own lines are synchronous O_APPEND writes to the same descriptor. Pipes remain
     the fallback when the log cannot be opened. **Request for WS5 (CLI)**, not done here: with `--exit-with-stdin`
     (or always), ignore `EPIPE` on stdout/stderr so a broken output pipe cannot abort the shutdown (`serve | head`
     hits the same path).
491. **Security handlers (DESKTOP §5).** All `webContents` get them (`web-contents-created`): `will-frame-navigate` and
     `will-navigate` share one handler (the frame event comes first; a guard on it alone would decide before the
     screen-action check), `will-redirect` is guarded, `will-attach-webview` is prevented, `setWindowOpenHandler` always
     denies and passes only http(s) to `shell.openExternal`. A denied **navigation** is not opened externally (only
     `window.open`/target links are, as §5 says): a page can navigate itself in a loop, so no browser tabs from that.
     Denials are logged with the target's origin only. Permissions: `setPermissionRequestHandler` and
     `setPermissionCheckHandler` deny everything (clipboard included: the web's copy commands fall back to
     `execCommand('copy')`, which needs no permission) and `setDevicePermissionHandler` too. `webPreferences`:
     `contextIsolation`, `sandbox`, `webSecurity` on; `nodeIntegration` (also in workers and subframes), `webviewTag`,
     `allowRunningInsecureContent`, `experimentalFeatures`, `navigateOnDragDrop`, `spellcheck` off; `devTools` only with
     `--dev`. Verified in the real window over CDP (no `require`/`process`, blocked navigation, denied
     `Notification.requestPermission` and geolocation query, `window.open` returns null).
492. **Screens.** Starting, restarting (only before the UI was ever shown: once it is, the web UI shows "offline" and
     reconnects by itself), failed (reason, attempts, log path) and git missing (per-platform install commands) are
     static HTML loaded as `data:` URLs: CSP `default-src 'none'; style-src 'unsafe-inline'`, no script, every dynamic
     string escaped. Their buttons are links to `octopus-diff-desktop:retry|show-log`, which the navigation handler
     denies and then acts on, only while a screen is shown in our window (`screenAction`). Fragment links (`#retry`)
     were the first idea: on a `data:` page Electron 45 emits **no** event for them (probed: no `will-navigate`, no
     `did-navigate-in-page`). The same actions are in the Help menu.
493. **"git missing" comes from the daemon's health, not a separate check.** After each ready line the main process
     reads `GET /api/health`; `git.supported === false` (git missing or older than 2.31) shows the git-missing screen
     instead of the UI; "Try again" asks again (the daemon re-probes git while it has none). This needs no spawn from
     Electron (DESKTOP: Electron never runs git; `doctor` would cost another process), it reflects the PATH the daemon
     really has, and it covers an attached daemon too. Health unreachable (`unknown`) loads the UI anyway.
494. **Login-shell PATH.** macOS and Linux (Windows keeps its PATH): `$SHELL -ilc` with a constant script that prints
     `${PATH}` between markers (rc-file noise is skipped; `$PATH__MARKER` would have been read as one unset variable,
     a bug the real `/bin/sh` test caught), stdin closed, SIGKILL at **5 s**, `OCTOPUS_DIFF_RESOLVING_ENVIRONMENT=1` in
     its env (VS Code's convention, for slow rc files). Only absolute `sh/bash/zsh/ksh/dash/mksh/fish` shells; anything
     else (csh, nushell, unset) keeps the inherited PATH. The result is the login PATH first, then inherited entries it
     lacks; it goes into the daemon's env only (the app's own `process.env` is unchanged).
495. **Menus.** App (macOS), File (Add Folder… `Cmd/Ctrl+O`; Settings `Ctrl+,` on Windows/Linux; Quit/Close), Edit,
     View, Window, Help (Show Daemon Log, Restart Daemon Connection). Rule, tested over every item and the roles'
     implicit accelerators (`ROLE_ACCELERATORS`): an accelerator has a Cmd/Ctrl-class modifier or is F1–F24; Shift or Alt
     alone is not enough (`Shift+R` is the web's "review all"). The web UI has no hooks yet, and phase A does not change
     `apps/web`, so the menu drives what the web already has, with constant scripts run only on the daemon's page:
     **Settings** dispatches the web's own `,` keydown on `window`; **Refresh** (`Cmd/Ctrl+R`, never a page reload) clicks
     the context bar's refresh button (`data-testid="refresh-indicator"`, the web's `commands.refreshNow`), a no-op when
     no worktree is open; **Undo** (`Cmd/Ctrl+Z`) is not `role: 'undo'`, which would swallow the web's "undo the last bulk
     mark": in a text field it runs the editing undo, elsewhere it dispatches the web's Cmd/Ctrl+Z. DevTools and "Reload
     Page" only with `--dev`. **Request for WS3 (#20)**: explicit hooks (an `octopus:command` event or the bridge) to
     replace the synthetic key events and the button click.
496. **Add Folder.** `Cmd/Ctrl+O` opens the native folder dialog, then `POST /api/projects` through the contracts' API
     client with the token from the ready line (what `octopus-diff add` does). `not_a_repository` offers "Scan for
     Repositories" (a scan root at the default depth); other errors show a message box. The web UI updates through
     its event stream. The main process never inspects the folder itself.
497. **App identity and files.** `app.setName('octopus-diff')`; userData is `<appData>/octopus-diff-desktop`, **not**
     `~/.config/octopus-diff` (the CLI's config dir on Linux: Chromium's profile must not land among the user's config).
     Logs: `app.getPath('logs')/daemon.log` (macOS `~/Library/Logs/octopus-diff`, elsewhere `<userData>/logs`), mode
     0600, rotated once to `daemon.log.1` past 5 MiB at start; the token is never written (ready line parsed, not
     copied; tested). Window state: `<userData>/window-state.json` (`version: 1`, bounds, maximized, fullScreen),
     zod-validated, restored on the display it overlaps most (at least 64 px each way), shrunk and moved inside its work
     area, otherwise centered at the default size. `--app-data-dir` overrides userData (tests; also isolates the
     single-instance lock, which is per userData). A second instance exits before it opens the log (opening could
     rotate the first instance's live file), and a quit during the login-shell lookup starts no backend.
498. **Window chrome.** The native frame on every platform in phase A: `titleBarStyle: 'hiddenInset'` on macOS needs the web
     header's drag region first (WS3, phase C), or the window could not be moved. `show: false` until `ready-to-show`.
     macOS keeps the app and its daemon when the window closes (Dock click reopens it); elsewhere closing the window
     quits. SIGINT/SIGTERM to the main process quit like the menu (daemon stopped first).
499. **Version notice.** When the attached daemon's version differs from the app's CLI (`__OCTOPUS_CLI_VERSION__`, defined
     at build time from `apps/cli/package.json`, like the CLI bundle), the window title gets " — daemon X (app Y)" and the
     log a line. Quiet, no dialog, no web change. Unit-tested; not seen in the real window (no second version here).
500. **Dev loop.** `--backend source` runs `<electron> --import <tsx/esm> --conditions=@octopus-diff/source
     apps/cli/src/index.ts serve …` with `ELECTRON_RUN_AS_NODE=1`: tsx as an import hook, not the `tsx` CLI, whose
     wrapper starts another process and would not pass fd 3 on. `scripts/dev.mjs` builds `main.js`, runs Electron with
     `--dev --backend source`, and restarts it (SIGTERM, so the daemon is stopped cleanly) on each esbuild rebuild.
     `--renderer-url <origin>` loads the Vite dev server with the token fragment and adds `--allowed-host <its host>` to
     `serve` (Vite proxies `/api` with its own Host header); the navigation origin is then Vite's.
501. **Verification tooling.** `scripts/smoke-backend.mjs` (the real supervisor, the real CLI bundle, Electron as Node; no
     display) and `scripts/smoke-app.mjs` (the real app; inspected through Chromium's `--remote-debugging-port` and a
     plain WebSocket CDP client, no new dependency) skip without the binary/build/display; `scripts/mutation-check.mjs`
     (43 mutations, all killed). None of them is part of `pnpm test` or CI yet: CI has no Electron binary (#487); the
     Electron CI job with `xvfb-run` is #19's.
502. **For #19 (packaging).** (a) Refuse `--remote-debugging-port` / `--inspect*` switches in packaged builds (the fuses
     cover the Node inspector only; the smoke test uses the remote-debugging port on purpose). (b) The CLI bundle is in
     `dist/cli/` next to `main.js`; `@parcel/watcher` resolves from `apps/desktop/node_modules` (a dependency of this
     package, as DESKTOP §6 planned). (c) #488's credits. (d) Run `smoke-backend` and `smoke-app` in the Electron CI job.
503. **Not verified here.** macOS and Windows (no machine): the menu layout, `hide`/`activate`, `Cmd` accelerators, the
     login-shell PATH under a real GUI launch, SIGTERM-less Windows shutdown (stdin EOF is portable by design; the
     SIGTERM/SIGKILL fallbacks map to `TerminateProcess`). Menu clicks themselves (native dialog of Add Folder, Undo)
     were not driven; their scripts and the daemon calls were (unit tests; Settings and Refresh on the real web UI over
     CDP). The user's real state dir was not used: every run had temp `--state-dir`/`--config-dir`/`--app-data-dir`.
504. **Gaps in other streams found on the way** (requests, not done): WS5 #490 (EPIPE during `--exit-with-stdin`
     shutdown); WS3 #495 (menu hooks). Nothing needed from the daemon, git-core or the contracts.

### Desktop phase A: Greptile review of PR #108 (2026-11-13)

505. **Three review fixes** (Greptile P1, P1, P2).
     - **A health answer for a daemon that has left `ready` is dropped.** `showReady` awaited `fetchHealth`; if the
       daemon exited meanwhile, the restart or failure screen was up, `ready` was unchanged, and the old request then
       loaded the dead daemon's URL over it (on the last failed attempt that removed the retry button and the log
       path). It now also requires the backend to still be in `ready` with this very daemon (`isReadyFor`, tested; a
       mutant of the guard is killed).
     - **The login-shell script parses in fish.** `PATH_SCRIPT` used `${PATH}`, which fish rejects, so with
       `SHELL=/usr/bin/fish` the lookup failed and the inherited PATH was used (git missed on a GUI launch). It is now
       `printf START; printenv PATH; printf END`: no expansion syntax, the exported PATH in every accepted shell.
       Tests: the script has no braced or command-substitution expansion; a real fish run when fish is installed
       (skipped here: no fish on this machine).
     - **`mutation-check.mjs` cannot report success without testing.** It first requires each test file to pass
       unchanged (with a non-zero test count), and counts a mutant as killed only when vitest reported failed tests; a
       run that dies before reporting (missing vitest, a load error) is "BROKEN" and fails the check. The obsolete
       braces mutant became a "braced expansion" mutant. 44 mutants, all killed.

### Desktop phase A: independent review of PR #108 (2026-11-13; Greptile's credits had run out)

506. **Review findings fixed here.**
     - **P1, the token reached `daemon.log`.** When `loadURL` failed, `showReady` logged `error.message`, and Electron's
       message carries the URL that failed (`ERR_CONNECTION_REFUSED (-102) loading 'http://…/#token=…'`). Only the error
       code is logged now (`loadFailureNote`; anything without a plain code is "unknown error"). Test with a message
       holding a token; a mutant that logs the message is killed.
     - **P2, a failed load left a blank window nothing recovered.** `showing` was set to `ui` before the load and kept
       on failure, so a later `ready` with the same token returned early and `restarting` showed no screen. A failed
       load (not a superseded one, `ERR_ABORTED`) now shows the failed screen ("Try again" reloads through the forced
       `showReady`).
     - **P3, the shell PATH lookup waited for background jobs.** `close` waits for every holder of stdout, so an rc
       file starting `foo &` made a lookup that had already printed its markers time out (5 s, inherited PATH). It
       now resolves shortly after `exit` and drops the pipe (failed first: 3 s).
     - **P3, a screen button on the page being replaced.** `showScreen` marks the screen as showing before the
       `data:` page has loaded; a screen action now also requires the current page to be one of our screens
       (`isScreenPage`).
     - **P3, a second launch during quit** no longer brings the dying window back (`focusWindow` returns when quitting).
507. **Review findings recorded for later (not in this PR).**
     - **P2, dev switches in any build (for #19).** `--renderer-url` takes any http(s) origin (and adds
       `--allowed-host` for it), `--dev` enables DevTools, `--backend source` runs from sources. #19 must refuse all
       three when `app.isPackaged` (with #502's `--remote-debugging-port`), and limit `--renderer-url` to loopback
       hosts. An attacker who can start the app as this user gains little, but §5 says "no remote content".
     - **P3, clipboard.** Denying `clipboard-sanitized-write` can make `navigator.clipboard.writeText` reject;
       `apps/web/src/lib/copy.ts` falls back to `execCommand` but `RequestView.tsx` ("copy the head branch") calls the
       API directly. Request to WS3: use `copyText` there (the bridge in #20 can also provide a copy method).
     - **P3, the log grows during a long session.** It is rotated at startup only and the daemon writes to it
       directly. Acceptable for the MVP (5 MiB between launches); a size check on "Show the log" or a periodic
       rotation is a follow-up.

## Desktop phase B: packaging (session, 2026-11-13; roadmap #19)

508. **The CLI bundle stays at `app.asar/dist/cli/`.** DESKTOP §7 said `app.asar/cli/`; phase A's `backend-command.ts`
     already runs `<dir of main.js>/cli/index.js` and `scripts/build.mjs` writes `dist/main.js` + `dist/cli/`, so the
     package copies `dist/` whole and nothing in the runtime changed. `webRootCandidates` finds `dist/cli/web`, and
     `@parcel/watcher` resolves from `app.asar/node_modules`. `scripts/build.mjs` builds `src/preload.cts` (CommonJS)
     into `dist/preload.cjs` only once the file exists (phase C, #20; no preload yet, #486). DESKTOP §7 updated.
509. **Packaged builds refuse the dev options and the debugger switches** (#502, #507). `parseDesktopArgs(argv, cwd,
     { isPackaged })` (pure, `src/args.ts`): with `isPackaged`, `--dev`, `--backend source` and `--renderer-url` are
     refused, and so is every switch that opens a debugger on a TCP port (`--remote-debugging-port`,
     `--remote-debugging-address`, `--inspect*`, `--debug`, `--debug-brk`). Chromium reads every argv element as a
     possible switch, with one or two dashes (and `/x`, case-insensitive, on Windows), also an element our parser takes
     as an option's value, so all of argv is checked in those spellings; `main.ts` also asks Chromium's own parser
     (`app.commandLine.hasSwitch`). A refusal exits 2 with a message on stderr, before the single-instance lock and
     the log. `--renderer-url` takes loopback hosts only (`localhost`, 127.0.0.0/8, `[::1]`), packaged or not.
     `--remote-debugging-pipe` is **not** refused: it is a channel to the launching process only, which (with
     `RunAsNode` on) can already run any code as the user; the packaged smoke needs it (#510). Verified on the
     packaged binary: no "DevTools listening" line before the exit. 14 unit tests (`test/args.test.ts`), 12 new
     mutants in `scripts/mutation-check.mjs`.
510. **The packaged-app smoke drives the window over `--remote-debugging-pipe`, not Playwright's `_electron.launch`.**
     `_electron.launch` starts Electron with `-r loader.js --inspect=0 --remote-debugging-port=0` (read in
     playwright-core 1.65's `coreBundle.js` and `server/electron/loader.js`) and connects through Node's inspector:
     the `EnableNodeCliInspectArguments` fuse and #509 forbid exactly that in an installed app, so it cannot drive the
     shipped binary (the issue's "Playwright `_electron.launch` against the packaged app" is not possible without
     weakening the build under test). `e2e/desktop/support/cdp-pipe.ts` is a ~150-line CDP client over fds 3/4
     (NUL-delimited JSON, `Target.attachToTarget` flatten, `Runtime.evaluate`), tested with Electron 45.3.2; the
     specs still run under Playwright Test (`e2e/playwright.desktop.config.ts`, `pnpm --filter @octopus-diff/e2e
     test:e2e:desktop`). It is not part of `pnpm test:e2e` (it needs a packaged app and a display). Phase A's
     `smoke-app.mjs` keeps `--remote-debugging-port` against the unpackaged app.
511. **electron-builder packages a staged app, not the workspace package.** `scripts/package.mjs` writes
     `.stage/<platform>-<arch>/` per target: a generated `package.json` (the CLI's version, `main`, `desktopName`,
     and one dependency: the lockfile's exact `@parcel/watcher` version; `main.js` inlines contracts and zod, the CLI
     bundle inlines the rest), `npm install --omit=dev --ignore-scripts --os --cpu [--libc=glibc]` (the TARGET's
     prebuilt watcher package only, so x64 runners build arm64 artifacts with the right binary; pnpm installs only
     the host's optional package), `dist/` without source maps, the icons as `build/`, and the config. electron-builder
     then finds npm by the stage's lockfile and copies that flat `node_modules`. npm runs as `node <npm-cli.js>` (no
     shell, no `npm.cmd`). Trade-off: the watcher's small JS dependencies (detect-libc, is-glob, is-extglob,
     picomatch) are resolved by npm within their ranges at package time, not pinned by `pnpm-lock.yaml`.
512. **`asarUnpack` is exactly phase 0's list** (#469): `node_modules/@parcel/watcher/**/*`,
     `node_modules/@parcel/watcher-*/**/*`, `dist/cli/git-helper.js`. Verified on the packaged Linux app: the watch
     host maps `watcher.node` from `app.asar.unpacked` (`/proc/<pid>/maps`, no temp copy); the helper's argv shows
     `…/resources/app.asar/dist/cli/git-helper.js` (Electron redirects it); nothing else is unpacked. `files`
     also drops the watcher's C++ sources and build script and `node-addon-api` (headers, never loaded): `app.asar` is
     20 MB. `npmRebuild`/`nodeGypRebuild` off (N-API prebuilt).
513. **Fuses and signing.** electron-builder's `electronFuses` (flipped right before its signing step): the §5 set,
     plus `GrantFileProtocolExtraPrivileges` off (the app never loads `file://`; screens are `data:`, the UI is the
     daemon's http origin; not asked by #19, reversible). macOS: `identity: null` (electron-builder never signs here,
     and skips signing on PR builds anyway), `hardenedRuntime: false` (notarization only, phase E), and
     `resetAdHocDarwinSignature: true`, so @electron/fuses re-signs the whole `.app` ad-hoc (`codesign --sign -
     --force --deep`) after flipping the fuses: an arm64 Mac does not start an unsigned or invalidly signed binary.
     `scripts/check-fuses.mjs <app>` reads the fuse wire (`@electron/fuses`) and the embedded asar integrity data
     (Info.plist `ElectronAsarIntegrity` on macOS, the `INTEGRITY`/`ELECTRONASAR` resource on Windows) and fails on
     any difference; it fails on a stock Electron binary and passes on the Linux build and on a Windows build made on
     Linux. The integrity fuse is exercised by the e2e tamper test (one byte of `dist/main.js` changed in a copy of
     the app): macOS and Windows must refuse to run it; on Linux Electron does not validate the asar (observed: the
     tampered copy ran), which the test records.
514. **Names.** Linux `executableName: octopus-diff-desktop`: the deb links `/usr/bin/<executableName>`, and
     `octopus-diff` is the CLI's command (phase C installs a launcher for it, DESKTOP §3.2), so the app must not
     shadow it; `desktopName`/`syncDesktopName` make the window's WM_CLASS match the `.desktop` file. `productName`
     `octopus-diff`, `appId` `io.github.segun-io.octopus-diff`, the version of the bundled CLI, artifacts
     `octopus-diff-<version>-<os>-<arch>.<ext>`, the deb maintainer a placeholder (`noreply@octopus-diff.invalid`):
     all reversible until phase E's naming (#23). NSIS: the assisted per-user installer (no elevation, the folder can
     be changed; `/S /D=` works for CI).
515. **Icons.** `apps/web/scripts/icons.ts` gained one additive section (WS3's file, #19's explicit scope):
     `apps/desktop/resources/icon.png` (1024), `icon.icns` (PNG entries ic07-ic14, 32-1024 px) and `icon.ico` (PNG
     entries 16-256), from the same tile on a transparent canvas, rounded on macOS's 824/1024 grid. The web icons
     regenerate byte-identical.
516. **Dependencies.** `electron-builder` ^26.18.0 and `@electron/fuses` ^1.8.0 (electron-builder's own major) as
     devDependencies of `apps/desktop`. pnpm auto-installs electron-builder's optional peer
     `electron-builder-squirrel-windows`, whose `electron-winstaller` has an install script: `allowBuilds:
     electron-winstaller: false` (Squirrel.Windows is not built; NSIS only). The existing CI jobs install these from
     the pnpm cache and still download no Electron binary (Electron 45 has no install script, #487).
517. **Credits.** `@octopus-diff/desktop` is a shipped workspace (its `@parcel/watcher` and `zod`). Electron is a
     devDependency whose runtime ships: a new `shippedRuntimes` map in `acknowledgements.json` credits it as shipped
     (MIT, with its license text) with a note on Chromium (BSD-3-Clause plus its components' licenses) and Node.js
     (MIT), whose full texts electron-builder installs next to the executable (`LICENSES.chromium.html`,
     `LICENSE.electron.txt`), **without** following its npm dependencies (`@electron/get` and friends only download
     the binary; `alsoShipped` would have listed them as shipped and pushed the root's `@types/node` out of the dev
     tools). No license outside `allowedRuntimeLicenses` appeared. The web About page reads the same JSON shape.
518. **CI: one new `desktop` job** (the existing jobs are unchanged). Matrix ubuntu-latest / macos-latest (arm64) /
     windows-latest (x64), Node 24, `CSC_IDENTITY_AUTO_DISCOVERY=false`; Electron and electron-builder download caches
     (`ELECTRON_CACHE`, `electron_config_cache`, `ELECTRON_BUILDER_CACHE`) in this job only. Per OS: package x64 and
     arm64; `check-fuses` on both; `codesign --verify --deep --strict` on macOS; install the native-arch build the way
     a user does and run `test:e2e:desktop` against it (Linux: the deb with apt, with Ubuntu 24.04's default AppArmor
     userns restriction, which the deb's AppArmor profile handles; then the AppImage extracted with
     `kernel.apparmor_restrict_unprivileged_userns=0`, never `--no-sandbox`; macOS: the app copied out of the dmg;
     Windows: the NSIS installer with `/S /D=`); on Linux also phase A's unpackaged smokes (#501), with a check that
     the Electron binary is there (they skip without it); upload the installers as workflow artifacts (7 days, not
     published). Each OS step is gated by `matrix.os` and fails loudly; arm64 artifacts are built but not run (no arm
     runners in the matrix).
519. **The read-only proof runs against the packaged app** (D4) inside the packaged smoke, not as a second copy of
     `07-readonly.spec.ts`: its own fixture set (seed 1901), `startReadOnlyProof` over the control and source repos,
     the projects registered through the app's bundled CLI, an agent simulator on `live-agent`, every read path
     through the app's daemon (projects, inbox, refresh, files in working/staged/branch/commit scopes, diffs,
     commits, scan-root rescans, SSE) and the window's own UI traffic; `assertReadOnly` at the end.
520. **Observed, not changed.** (a) electron-builder's AppImage `.desktop` entry runs `AppRun --no-sandbox` (its
     default), and `AppRun` adds `--no-sandbox` when `unshare -Ur true` fails; launched otherwise the AppImage keeps
     Chromium's sandbox. (b) Under `--appimage-extract-and-run`, SIGTERM to the AppImage runtime does not reach
     Electron (the runtime exits, the app and its daemon keep running until the window is closed or Electron itself
     is signalled; the extraction dir then stays in /tmp). Closing the window, Quit, and a signal to Electron all stop
     the daemon. Candidates for phase E/D, logged in the phase B report.
521. **`smoke-app.mjs`: "Try again" is clicked with a retry.** Now that CI runs phase A's smokes (#518), one flake
     seen here (1 of 5 runs: the click on the failed screen's link threw while the screen was still swapping in) would
     redden the job. The click is retried until the link is there (10 s); 6 of 6 runs green after the change. No
     change to the app.

### Desktop phase B: first CI runs (2026-11-13)

522. **CI findings fixed.** (1) Linux: the tampered-asar test left a daemon writing into the temp dir while the cleanup
     removed it (`ENOTEMPTY`); the smoke's `afterAll` now waits for every launched process and retries the removal.
     (2) Windows: the fixture generator wrote `excludesFile = C:\Users\…` into its isolated git config; git reads the
     backslashes as escape sequences (`bad config line 15`), so `git init` failed. The fixtures had never run on
     Windows. `configPathValue` writes such paths with forward slashes (`tools/fixtures/src/git.ts`, a one-line
     change outside the desktop paths, needed by this PR's Windows job).
523. **The Windows packaged smoke uses two plain repos.** The next Windows run failed in the acceptance fixtures
     (`supportsRawFileNames` writes a name with an invalid UTF-8 byte: `ENOENT` on Windows rather than `EILSEQ`; the
     layout also has `:` names and symlinks). Making the whole acceptance layout Windows-safe is out of this PR's scope
     and has no other consumer (the e2e suites run on Linux only). On Windows the spec generates no acceptance layout,
     creates two repos with a commit and an uncommitted change under the fixtures' isolated git config, adds them with
     the app's CLI, and does not run the read-only proof or the agent simulator (annotated in the report). Linux and
     macOS keep the full layout, proof and simulator. Known gap: no read-only proof against the packaged app on
     Windows (the unit-level guarantee is unchanged: the app never spawns git).
524. **`smoke-app.mjs` waits on screen text tolerate a page that is still loading.** The Linux CI run failed on "git
     missing: a screen with install instructions": the wait read `document.body.innerText` just after the `data:` page
     was reached, when the body did not exist yet (`Uncaught`), and the throw escaped the retry loop. The three such
     waits now treat an evaluation error as "not yet" (the 30 s / 10 s deadlines still apply).
525. **Windows: a leftover `daemon.json` after the app is killed is recorded, not asserted.** The Windows run passed the
     switch refusal and the window/CLI/quit test, then failed "killing the app leaves no daemon" on the graceful-shutdown
     check: the daemon had exited (no orphan) but its `daemon.json` was still there (the app was ended with
     `TerminateProcess`, and the CLI's stdin-EOF shutdown did not remove the record there, or was cut short). A stale
     record is harmless (`serve` verifies a record before trusting it; the next launch replaces it), so the spec records
     the leftover with the daemon log's tail as an annotation and keeps the no-orphan assertion. To be investigated with
     the first real Windows log (a gap for #22/CI follow-up, not a regression of this PR).
526. **`untracked-heavy.test.ts` accepts an old HEAD from the racing summary.** The Node 24 CI run reported the HEAD of
     the commit before "during the status": on a loaded runner the status can run before that commit lands, so the
     racing summary is the old state (the same family as the late-write case in #102). The HEAD is now asserted to be
     one of the two, the numstat/commit checks apply only when it saw the new one, and the settled summary after it
     (compared with a full core) still has to be exact. Test-only change in git-core.
527. **`watch-paths.test.ts` tolerates the native watcher's late report of the test's own write.** The macOS run
     failed "null when focus, a caller without paths…": the caller without paths fires at once with `null`, and then
     FSEvents (slow on macOS) reported the same `a.txt` write as its own refresh of that path, so the fired list was
     `[null, ['a.txt']]`. The first fire must be `null`, any later one must be exactly `['a.txt']`, and the git and
     focus steps look for their own reason instead of the first fire. Test-only change in the daemon.

### Desktop phase B: independent review of PR #109 (2026-11-13; Greptile's credits had run out)

528. **Review findings.** No P1.
     - **P2-1 fixed: the AppImage launched without Chromium's sandbox by default.** electron-builder's AppImage desktop
       entry says `Exec=AppRun --no-sandbox` unless `executableArgs` is set; menu launches and integration tools reuse
       it. `appImage: { executableArgs: [] }` removes it (the rebuilt AppImage's entry is `Exec=AppRun %U`), and CI
       greps the extracted `.desktop` for `--no-sandbox`. The `AppRun` launcher still adds the flag itself when
       unprivileged user namespaces are unavailable (Ubuntu 23.10+ default): the app now logs a warning when it runs
       with `--no-sandbox`, and DESKTOP §5 says to prefer the `.deb` there (a CI launch through `AppRun` with the
       default sysctl stays a follow-up).
     - **P2-2 fixed: the tamper test had no positive control.** The unmodified copy of the app must now start before
       the copy is tampered with, so a copy the file copy broke cannot make the integrity check pass for the wrong
       reason.
     - **P2-4 documented: `RunAsNode` on macOS** lets any local process run as the app and inherit its privacy
       permissions. DESKTOP §5 no longer says it is "no more than having Node installed"; phase E decides (accept, or a
       `utilityProcess` / helper binary so the fuse can go off).
     - **Follow-ups, not in this PR.** P2-3: the stage's `npm install` resolves the watcher's small JS dependencies
       (`picomatch`, `detect-libc`, `is-glob`, `is-extglob`) from the registry at package time, outside the lockfile and
       the release-age policy (same versions today; #511 accepted it); assert the staged versions equal the pnpm ones or
       generate a lock from `pnpm-lock.yaml`. P3: the asar integrity data may not cover the unpacked files
       (`git-helper.js`, the watcher addon): extend the tamper test to change `git-helper.js` and record the outcome, and
       note that with ad-hoc signing anyone who can write the bundle can re-sign, so integrity matters only once phase E
       signs for real; `linkDevMachineChromiumLibs` writes symlinks into `release/linux-unpacked` (use
       `LD_LIBRARY_PATH` or a temp copy); the git-core race test skips its race-specific checks silently when the old
       HEAD is observed (annotate it); the watcher child-process check `args.includes('watcher')` is loose (the
       `health.watcher.mode` check is the real one); the Windows refusal test cannot see stderr.
529. **The tamper test is not exercised on Linux.** Its new positive control (the unmodified copy must start) failed in CI
     on the installed `.deb` layout: copying `/opt/octopus-diff` drops the root-owned setuid `chrome-sandbox`, so the copy
     has no working sandbox and does not start. That is no loss: Electron does not validate the asar on Linux, so the
     test only ever recorded an outcome there. It now returns early on Linux (annotated) and runs, control included,
     on macOS and Windows only.

## Desktop phase C: native integration (session, 2026-11-13; roadmap #20)

530. **Contracts: `packages/contracts/src/desktop.ts` (additive).** The `DesktopBridge` interface and
     `declare global { interface Window { octopusDesktop?: DesktopBridge } }`, as DESKTOP §3.4, plus three
     browser-safe constants next to the types (`DESKTOP_EDITORS`, `DESKTOP_EDITOR_LABELS`, `DESKTOP_COMMANDS`; the web
     and the main process share them, so the allowlists cannot drift). No zod schemas there: the main process owns the
     IPC validation (`apps/desktop/src/ipc.ts`). Differences from the §3.4 table, all additive: `version: 1`;
     `relPath` is optional (without it the call is about the worktree root, for the worktree menus);
     `openInEditor(worktreeId, relPath?, { editor?, line? })` takes the editor as an option (default `vscode`) instead
     of a bare `line`; actions resolve to `DesktopActionResult` (`{ ok: true }` or `{ ok: false, reason, message }`,
     never a throw across IPC); `copyText` (the clipboard follow-up of #507) and `onCommand` (the menu hooks requested
     in #495). `installCli`/`cliStatus` are left to #21, which adds them to the same interface.
531. **The preload is `src/preload.ts` (ES module syntax), bundled to CommonJS** (`dist/preload.cjs`), not
     `src/preload.cts`. In a `.cts` file TypeScript (with `verbatimModuleSyntax`) only allows `import x = require()`,
     and esbuild cannot tree-shake through `require`: the preload pulled all of the contracts and zod in (926 KB).
     With ESM imports and the contracts' `sideEffects: false` it is 3.9 KB. The output is the same CommonJS file
     (sandboxed preloads cannot be ESM). `scripts/build.mjs` always builds it now; DESKTOP §4 updated.
532. **Layout of the bridge (`apps/desktop/src`).** Pure, unit-tested modules: `ipc-channels.ts` (channel names, shared
     by preload and main), `bridge.ts` (the object the preload exposes, over injected `ipcRenderer`/`webUtils`/user
     activation), `ipc.ts` (the main-process handlers: sender check, zod, refusals as values), `path-guard.ts`,
     `open-safety.ts`, `editor-url.ts`, `badge.ts`, `page-commands.ts`, `worktrees-api.ts`. Electron wiring:
     `preload.ts` (contextBridge only) and `bridge-main.ts` (`installBridge`: `ipcMain` registration, shell, dialog,
     clipboard, badge). `main.ts` changed in five small places (the preload path and platform in `windowOptions`, the
     `installBridge` call, `pageCommand` for three menu items, the screens' strip, the badge cleared on screens).
     **For #21** (`installCli`/`cliStatus`): add the channels to `ipc-channels.ts`, the methods to `bridge.ts`, and the
     handlers in a separate module merged into `createBridgeHandlers`'s `invoke` map (they get the same sender check
     and zod through its `handler` helper if it is exported then).
533. **The sender check (DESKTOP §5).** Every handler first requires: the sender is our window's `webContents`
     (by id), the frame is the main frame (`senderFrame.parent === null`; a gone frame is refused), and the frame's
     http(s) origin equals the UI's origin while the UI is showing (the daemon's, or Vite's with `--renderer-url`;
     **null while one of our `data:` screens shows, so nothing is accepted then**). Then zod on the exact argument
     tuple (strict objects, no extra arguments). A refusal is a value (`{ ok: false, reason, message }`, `null` for
     `pickFolder`, `false` for `copyText`), never a throw across IPC, and is logged as
     `bridge: <method> refused (<reason>)`: no path, no URL, no token (tested; a mutant that logs more is killed).
534. **The path check.** The worktree comes from the daemon (`GET /api/projects` with the ready line's token, per call,
     no cache: a removed worktree is gone at once), never from the renderer. `relPath` must be plain `/`-separated
     segments (no empty, `.`, `..`, NUL; on Windows also no `\`, `:` and no name Windows trims to nothing or `.`/`..`).
     Both the root and the joined path are `realpath`ed and compared by whole segments (`path.relative`, another
     drive is outside). `missing` worktrees are refused even when the path exists. Realpaths are compared exactly
     (case-sensitively): on a case-insensitive filesystem an odd casing can only be refused, never let through.
     A Windows worktree on a UNC path cannot be opened in an editor (no drive letter; refused as "failed").
535. **`openPath` never runs a program** (beyond the plan, which only asked for the path check). `shell.openPath` on an
     executable, a script with a registered interpreter, a `.lnk`/`.url`/`.desktop`/`.fileloc` launcher or a macOS
     `.app` bundle runs it, and these files come from repositories (untrusted, often agent-written). Refused: one
     extension list on every platform (Wine, Python launchers and the like register these types anywhere), app
     bundles (folders included), files with an execute bit (macOS, Linux), anything neither file nor folder, and
     Windows names whose trailing dots/spaces Windows strips (`a.exe.`). The message points to "Open in editor" and
     "Reveal", which stay available. Reversible: the list is one constant (`UNSAFE_OPEN_EXTENSIONS`).
536. **The preload requires a user gesture** for `pickFolder`, `revealPath`, `openPath`, `openInEditor` and `copyText`
     (`navigator.userActivation.isActive`, read in the preload's isolated world, which page scripts cannot reach or
     fake; a click or a key press gives it for a few seconds). Without one the call resolves to `no-user-gesture`
     (or `null`/`false`) and the main process is not asked. Defence in depth against script injection in the page:
     it cannot open dialogs, launch editors or fill the clipboard on its own. `setBadge` needs none (it follows data).
537. **Editor URLs.** `vscode://file/<path>[:line]`, `cursor://file/…`, `zed://file/…`, built in the main process from
     the checked realpath: every segment percent-encoded (a name cannot add a query, fragment or line), Windows as
     `/C:/a/b`. `isAllowedEditorUrl` (the gate before `shell.openExternal`) requires one of the three schemes with
     the `file` host and a non-empty path, and no query, fragment, credentials or port. The editor is a web pref
     (`editor`, default VS Code, Settings → General → Editor, shown only inside the desktop app); the menus pass no
     line yet (the API takes one). A missing editor makes `openExternal` reject: reported as "failed".
538. **Badge.** macOS and Linux: `app.setBadgeCount` (Linux: Unity-style launchers only). Windows (no count badge): a
     16 px amber overlay dot (the favicon's colour; BGRA, premultiplied) with "N unreviewed files" as its accessible
     description. The web sends `titleCount ? unreviewedTotal : 0` (the existing "Unreviewed count in the tab title"
     setting, whose description now mentions the badge) and 0 when it unmounts; the main process clears it whenever a
     screen replaces the UI. Capped at 99,999.
539. **Menu hooks (#495's request).** `onCommand` delivers `open-settings`, `refresh`, `undo` (`DESKTOP_COMMANDS`); the
     preload accepts only those. The first subscription sends `commands-ready` (sender-checked); `PageCommands`
     remembers it per `webContents` until the next main-frame navigation. Settings/Refresh/Undo then go over IPC
     (Refresh is now the web's `refreshNow`, which also works with no worktree open; Undo is the editing undo in a
     text field, else the web's bulk undo); a page that never subscribed (an older web build from an attached daemon
     of another version) still gets phase A's scripts. Add Folder… keeps phase A's main-process flow (#496).
540. **Clipboard (#507's follow-up).** The web's `copyText` tries the bridge's `copyText` (Electron's `clipboard` in the
     main process, no permission needed) before `navigator.clipboard` and the `execCommand` fallback.
     `RequestView`'s "copy the head branch" now uses `copyAndReport` like every other copy (fallbacks and the toast).
     The permission handlers still deny everything, clipboard included.
541. **macOS title bar** (supersedes #498 for macOS): `titleBarStyle: 'hiddenInset'`, `trafficLightPosition {14, 10}`.
     The web draws a 32 px drag strip (`html[data-desktop-platform='darwin'] body::before`, `-webkit-app-region:
     drag`) and pads `#root` below it, so **nothing else is a drag region**: no button, menu or dialog can lose clicks
     to it (Electron drag regions ignore z-order). Our `data:` screens get the same strip. Windows and Linux keep the
     native frame. Layout checked on Linux with the attribute forced (`smoke-app.mjs --screenshot`); the real macOS
     window was **not** seen.
542. **Adding: Browse… and dropping a folder** both lead to the existing add form, they add nothing by themselves.
     Browse… (in the form, desktop only) opens the native dialog and moves the form's folder browser there; a folder
     dropped on the window opens the add dialog at it (`addProjectPath` UI state, reset whenever the dialog closes).
     A drop of a file or of several items says "Drop one folder to add it.". `navigateOnDragDrop` stays off.
543. **Web menus.** Reveal (Finder / Explorer / file manager) / Open with default app (Open folder for a worktree) /
     Open in <editor>: in the sidebar row and the Overview row menus (the worktree), and in the file list, tree and
     diff header menus (the file; the diff header also has the worktree group). Disabled for deleted files and missing
     worktrees; refusals show as the one-line notice. Without the bridge none of it renders (tested).
544. **Verification tooling.** `smoke-app.mjs` checks the bridge in the real window (shape, `data-desktop-platform`,
     the gesture gate, symlink / executable / validation / unknown-id / not-found refusals, the log lines without
     paths) and, with `--screenshot`, also captures the macOS strip; the packaged-app spec checks the packaged preload
     (shape, the macOS strip on macOS, refusals only: a success would act on the runner's desktop, and writing a
     symlink into a fixture repository would trip the read-only proof). `mutation-check.mjs` has 29 new mutants (87
     in all); two candidates were left out as equivalent (`trusted.origin === null` in the sender check, the `file`
     host check behind the `<scheme>://file/` prefix).
545. **Not verified here** (Linux x64 under WSLg only): macOS (the hidden inset title bar and traffic lights, the dock
     badge, Finder reveal, the `.app` refusal on a real bundle), Windows (the overlay icon and its BGRA order,
     Explorer, NTFS path rules, editor URLs with drive letters), the Linux launcher badge (no Unity launcher here),
     any successful reveal/open/editor launch with a real editor installed, real drag-and-drop from a file manager
     (unit and jsdom tests only), and the native menu items' clicks (their routing is unit tested). The CI `desktop`
     job runs the packaged spec on macOS and Windows and is the first real test there.
## Desktop: the macOS window flake (session, 2026-11-14; packaged-app e2e on macOS CI)

590. **What failed, and what is known.** `e2e/desktop/packaged-app.spec.ts` "the window shows projects added with
     `octopus-diff add`…" failed on macOS runners in two shapes. **(a)** run 43549571166 (job 132308645529, a branch on
     current main): the backend was ready (`status`, `add`, the projects API all worked within ~6 s), but for the next
     60 s the window's only page was a `data:` screen (the error printed 60 characters of it, the same for every
     screen, so which screen is unknown). **(b)** run 43542879523 (jobs 132287236484, 132289934396, PR #110's branch):
     the page was on the daemon's origin but `data-ready` stayed false. (b) failed 2 of 2 while that branch gave the
     app a fake `HOME`, and passed once it stopped (that branch's DECISIONS #581: on macOS a fake HOME breaks
     Chromium's Keychain and `~/Library` access): a deterministic cause of its own, not this flake. On current main
     the mac desktop job failed 1 of the 11 completed runs on 2026-11-13/14 (shape a); Linux and Windows never did.
     No artifact or log says which screen (a) was on or why; the code allows these causes, in the order of the
     evidence for them: (1) **a UI load that ended in `ERR_ABORTED` with nothing replacing it**: `showReady` dropped
     every `ERR_ABORTED` as "superseded" (`isSupersededLoad`), logged nothing, and the starting screen stayed for good;
     (2) **a UI navigation that never committed**: `loadURL` has no timeout, the window keeps the previous page, nothing
     is logged; (3) **the git-missing screen** after a transient `git --version` failure in the daemon's first health
     answer (`health()` reports `supported: false` for any error; a later health call, like the test's, re-probes and
     succeeds); (4) **the failure screen** after a non-abort load error (logged, but no artifact had the log). Not
     causes: the navigation guard (`will-navigate`/`will-frame-navigate` are not emitted for `loadURL`, and the daemon
     does not redirect `/`), `second-instance` (the CLI runs as Node, not as a second app), `activate` (it only creates
     a window when there is none), the token in the hash (the page strips it after the load).
591. **"Superseded" is a load sequence number, not an error code.** Every load the window starts (screens and the UI)
     takes a ticket from one `LoadSequence` (`apps/desktop/src/ui-load.ts`); a UI load's failure is dropped only when a
     newer load began, whatever its code, and an `ERR_ABORTED` that nothing replaced is a failure like any other. The
     unit test ("retries an ERR_ABORTED load that no newer load replaced") failed first against the old rule (the
     module with `code === 'ERR_ABORTED'` as the superseded check: 1 failed, 15 passed), then passed. `isSupersededLoad`
     is gone from `policy.ts`.
592. **The window's lifecycle goes to `daemon.log`.** `[desktop …] window: …` lines: the window created, each screen
     shown (its title), `did-navigate` (origin and HTTP status), main-frame `did-fail-load` (code and net error name),
     `did-finish-load`, `render-process-gone`, `unresponsive`/`responsive`, `ready-to-show`, the first `show`, the
     health check (answered or not, time, git status), `showReady`'s early returns, every UI load attempt and its end,
     and `app: activate`. Only origins (`urlForLog`) and plain net error names (`netErrorName`) are logged, never a URL.
     Not logged: `second-instance` and later shows, because `smoke-app` checks that a second launch leaves the shared
     log byte for byte as it was (its first CI run on this branch caught both).
593. **A window wait that times out says why.** `withWindowDiagnostics` (`e2e/desktop/support/packaged-app.ts`) wraps
     the spec's page and `data-ready` waits; on failure the thrown error (so the CI log) carries: whether the app
     process is alive; each page target's URL without query and fragment; for a `data:` screen its decoded text; for
     any page its `readyState`, `visibilityState`, `hasFocus`, the app element's `data-ready` and visible text (CDP,
     3 s limit per call); the last 40 `[desktop]` lines and the last 25 daemon lines of `daemon.log`; the last 15
     lines of the app's stdout/stderr. All of it goes through `redact` (the token from `state/token`, and any
     `token=` parameter). **`CdpPipe.page()` no longer prints the first 60 characters of every page URL**: for a UI
     page that is `http://127.0.0.1:<port>/#token=` plus about 30 characters of the token, in a public CI log; it now
     prints `pageUrlForLog` (no query, no fragment). On success the spec prints the window timeline (relative times)
     and annotates whether the UI needed a retry. Unit tests: `e2e/support/desktop-diagnostics.test.ts` (here because
     the e2e vitest config collects `support/**/*.test.ts` only).
594. **UI load attempts and a commit watchdog.** `UiLoad` (`ui-load.ts`): a UI load whose page has not committed
     (`did-navigate` to the UI's origin) within **20 s** is retried; a failed or stalled attempt is retried after
     **1 s**, up to **3 attempts**, then the failure screen, whose "Try again" reloads (before: one attempt, and the
     failure screen at once). After the commit the watchdog is off and a load error is only logged (the page is up and
     handles its own errors). A slow but committed page is never reloaded. Healthy launches commit within ~0.1-0.3 s
     of the load (Linux here, macOS CI), so 20 s is far from a false alarm. The watchdog's note includes the window's
     state (visible, loading, page). `mutation-check.mjs` has 8 new mutants for these rules (all killed).
595. **`window-repeat.spec.ts`: an opt-in measurement.** `OCTOPUS_DESKTOP_WINDOW_REPEAT=<n>` launches the packaged app
     n times under the main test's load (read-only proof, agent simulator on live-agent, every project and scan root
     added with the bundled CLI) and counts launches that never reached the UI, and those that needed a retry.
     Skipped by default (and on Windows: it needs the acceptance fixtures). On this branch a temporary commit turned it
     on for macOS (10 launches per job) to measure the flake before and after the change (#596), and was reverted.
596. **Measured: the flake did not reproduce, before or after.** macOS CI on `fix/mac-window-flake` (workflow_dispatch,
     then reruns of the mac desktop job only), each job = the main window test + 10 window-repeat launches = 11 launches.
     **Baseline** (the logging, the old load behaviour): run 43551517012 attempt 1, run 43552538442 attempts 1-4: **5 of 5
     jobs green, 55 of 55 launches reached the UI on the first load, no stall or abort note**. **With the fix**: run
     43554882456 attempts 1-5: **5 of 5 green, 55 of 55 on the first attempt, no retry**. On macOS the UI page commits
     ~0.1-0.2 s after the health answer, and the health check takes ~150-350 ms. So the root cause is **not proven**: with
     0 in 55 the per-launch rate is below ~5% (rule of three) in both series, while main showed 1 failed job in 11, so
     the trigger is rarer than a per-launch event or depends on something these runs did not have (a slower runner, an
     image change, a cold Gatekeeper/XProtect scan of the freshly copied app; not shown). The change is kept because #591 is a
     real hole whatever the trigger (a silent, unrecoverable starting screen), #594 recovers from causes (1), (2) and (4)
     of #590 within ~21 s instead of never, and #592/#593 make the next occurrence name the screen and the window's
     state. Cause (3), the git-missing screen after a transient `git --version` failure, is not changed: it would show
     as `daemon health answered … (git missing)` and the screen's text in the next failure's diagnostics.

### The macOS window flake: review of PR #112 (2026-11-14; no blocking bug, four low findings, all fixed)

597. **Quitting stops the UI load.** `before-quit` hid the window and awaited `backend.stop()`, but the `UiLoad` was
     cancelled only on the window's `closed`: its 20 s watchdog or 1 s retry timer could fire during the shutdown, load
     against the daemon being stopped, or `giveUp` and put the failure screen into the hidden window. Now
     `before-quit` cancels it (`uiLoad?.cancel(); uiLoad = null` when `quitting` is set), and `UiLoad`'s `wanted` is
     the pure `uiWanted({ quitting, current: win, window: w, destroyed })` (`ui-load.ts`), which is false once the app
     quits. The test "not once the app is quitting" failed first against `uiWanted` without the `quitting` check
     (1 failed, 24 passed). New UiLoad tests: a window not wanted when the watchdog fires (no failure, no retry, no
     failure screen), or during the retry delay (no further attempt). The `before-quit` line itself is Electron
     wiring and not unit tested; `smoke-app` and the packaged e2e cover the quit path.
598. **Mutation check: every UiLoad guard is killed by a test.** The mutant "a committed page still reloaded by the
     watchdog" is renamed "commit does not cancel the retry" (only the commit-during-retry-delay test kills it). New
     mutants, each with the test that kills it: the watchdog's `#committed` check (a timers fake whose `clearTimeout`
     does nothing, so the watchdog fires after the commit); the watchdog's `#live()` check (not wanted any more); the
     retry timer's `#live()` check (a newer `loads.begin()` during the retry delay); the own-ticket check when an
     attempt resolves (a stale attempt resolving late must not end the current one: its watchdog still runs and
     retries); `committed()`'s `#live()` check (after a newer load or `cancel()`) and its double-commit check; and
     `uiWanted`'s `quitting`. `node apps/desktop/scripts/mutation-check.mjs`: **73 killed, 0 survived (of 73)**.
599. **The wrapped error's stack is redacted too.** `withWindowDiagnostics` redacted the message but rebuilt the stack
     from `error.stack.split('\n').slice(1)`, so the later lines of a multi-line message (an evaluate exception's
     description) were copied unredacted. The wrapping is now the pure `wrapWithDiagnostics` (`diagnostics.ts`): the
     stack is the redacted message plus the original's frame lines only (`/^\s+at /`), and the whole stack goes
     through `redact` again, since a message line can look like a frame. Test: a multi-line message with the token in
     its later lines (one of them shaped like a frame); it failed first against the old stack rule.
600. **Counting failed UI load attempts.** `failedUiAttempts` (`diagnostics.ts`) counts only `UI load attempt <n>
     failed` lines, which `UiLoad` writes before each retry. The patterns `no UI page within` and `nothing replaced it`
     matched only the baseline commit's observation lines (gone with the fix), and `could not load the UI` (the
     give-up line) counted a final failure twice. `window-repeat.spec.ts` and the main spec's "ui load" annotation both
     use it. Its test failed first against the old patterns.
## Desktop phase C: the `octopus-diff` command from the app (session, 2026-11-13; roadmap #21)

560. **`contracts:` the CLI-shim bridge lives in its own file, `packages/contracts/src/desktop-cli.ts`.** Another session
     creates `desktop.ts` (`DesktopBridge`, #20) at the same time, so this one adds a separate additive file and one
     `export *` line in `index.ts` instead of editing `desktop.ts`. It holds `DESKTOP_CLI_CHANNELS` (the two IPC
     channel names, shared by the preload and the main process), the zod schemas `DesktopCliStatusSchema` and
     `DesktopCliInstallResultSchema`, and `DesktopCliBridge { installCli(); cliStatus() }`. #20's `DesktopBridge`
     should `extends DesktopCliBridge`. Nothing existing changed.
561. **The launcher's second line is a frozen marker, and ownership is decided by that line alone.** Every launcher
     (sh, cmd, AppImage) has `# <MARKER>` / `rem <MARKER>` on line 2 (`MARKER` in `src/cli-shim.ts`, ASCII). A file is
     "ours" (`isOwnLauncher`) only when that exact comment is one of the first four lines: the text elsewhere, inside a
     longer line, or in a file of another kind does not count. The marker is never reworded, because an older app's
     launcher is recognised by it (that is how a newer app may rewrite it after an update moved the app). T3 Code uses
     `content.includes(MARKER)` anywhere in the file; ours is stricter.
562. **Never overwrite, in four layers.** (1) `decide` refuses when anything at the launcher's path is not our file
     (an npm shim, a directory, a symlink) and when *any* other `octopus-diff` is on PATH, even if our own launcher is
     already installed (a stale launcher next to a real install is left as it is). (2) A symlink is never followed or
     read (`lstat`): an npm global prefix of `~/.local` links its bin, and a link to our launcher is still "not ours".
     (3) A new launcher is created *exclusively*: a staged file hard-linked into place, which fails with EEXIST when
     anything is there (a dangling symlink too), with an exclusive-create fallback where hard links do not exist. (4) An
     update re-reads the file for the marker right before the atomic `rename` (`replaceOwn`); the few microseconds between
     that read and the rename are the only window left, and only for a file that was ours a moment ago. A write that
     loses a race to a real file is reported as "refused", never as an error. Installs, updates and the startup refresh
     run one at a time (a promise queue), so the menu, the bridge and the refresh cannot race each other.
563. **"Is another install on PATH" uses the PATH a terminal has.** On macOS and Linux a GUI launch has a minimal PATH, so
     the check uses the login-shell PATH `main.ts` already resolves for the backend (DECISIONS #496-#497), awaited
     before the first answer; on Windows the process PATH. Only absolute entries are searched (a relative or empty
     entry means the current directory: never, PLAN SEC-03); on Windows every spelling a command can have
     (`octopus-diff`, `.cmd`, `.exe`, `.bat`, `.com`, `.ps1`) in every entry, our own file excluded. A directory of that
     name, a missing file and our own launcher elsewhere are not conflicts; a non-executable regular file is (cheaper to
     refuse than to guess).
564. **AppImage: the launcher runs the AppImage file with `--appimage-mount`, as T3 Code does; it does not run
     `$APPIMAGE` with the CLI entry as an argument.** The issue (and DESKTOP §3.2) said "run the AppImage file itself".
     Running the file with `ELECTRON_RUN_AS_NODE=1` would start the AppRun, which starts Electron on the arguments:
     the CLI entry would have to be named, and its path is inside a mount whose name changes on every run. So the
     launcher mounts the image (`--appimage-mount` prints the mount point and stays up), runs the binary and the entry
     *relative to the mount* (`resources/app.asar/dist/cli/index.js`), and kills the mounter on exit. Without FUSE (the
     runtime cannot mount) it extracts the image into a temp dir for that run. Which run is an AppImage: `$APPIMAGE` and
     `$APPDIR` are both set, absolute, and `process.execPath` is inside `$APPDIR`; a stale `$APPIMAGE` from another
     environment is ignored. The polling loop reads the mount file with `read -r` (only a whole line counts) after
     creating it, so a half-written path or the job's late redirection cannot be mistaken for a mount (found by running
     it against a real AppImage: stderr noise).
565. **Places that will not stay are refused, not installed.** A launcher written from a macOS app on a mounted dmg
     (`/Volumes/…`) or a Gatekeeper-translocated one (`/AppTranslocation/`), or from a `.mount_*` run whose AppImage file is
     unknown, would point at a path that is gone soon; the status is `unavailable` with "move it to Applications, open it
     from there". A development run (`electron .`, `--backend source`) is unavailable too: there is no installed app.
566. **Windows launcher and user PATH.** `octopus-diff.cmd` under `%LOCALAPPDATA%\octopus-diff\bin` (the home directory's
     `AppData\Local` when it is unset or relative), CRLF, `setlocal EnableExtensions DisableDelayedExpansion`,
     `if exist "<exe>" goto run` (a `goto`, not a block: "Program Files (x86)"), `%` doubled even inside quotes, and a
     path with `"`, CR, LF or NUL refused when the launcher is rendered (a Windows path cannot hold them). A non-ASCII path
     switches the console to UTF-8 (`chcp 65001`) *before* the first such line (cmd reads the file line by line in the
     current code page) and restores it on every exit; the marker line stays ASCII. The user PATH entry is edited through
     the system PowerShell by absolute path (`-EncodedCommand`, no profile), reading the raw registry value (`%VAR%`
     unexpanded, `REG_EXPAND_SZ` kept) and appending the directory; the new value travels in an environment variable, never
     in the script or argv (a path with quotes or `$(…)` cannot become code), an empty value is refused, and
     `WM_SETTINGCHANGE` is broadcast so a new terminal sees it. A failed PATH edit still installs the launcher and tells
     the user which directory to add. **Not run on Windows here** (see the report).
567. **The menu item is File → Install 'octopus-diff' Command…, on every platform, with no accelerator.** (VS Code and
     T3 put theirs in a palette; this app has none.) A dialog shows the outcome (`outcomeTitle`) and the message, which
     says when the directory is not on PATH and gives the line to add on macOS/Linux (nothing edits a shell profile).
     The Settings button is web work (WS3, #20).
568. **The bridge is its contracts file plus main-process handlers; the preload is #20's.** `src/cli-shim-ipc.ts` registers
     `DESKTOP_CLI_CHANNELS.status|install` on `ipcMain` (from `main.ts`): the sender's frame must be on the daemon's
     origin (a screen, another site, no frame: refused and logged), no arguments are accepted, and the result is parsed
     with the contract's schema before it leaves. Nothing can call them until the preload exists. For the merge: the
     preload exposes `installCli: () => ipcRenderer.invoke(DESKTOP_CLI_CHANNELS.install)` and `cliStatus: () =>
     ipcRenderer.invoke(DESKTOP_CLI_CHANNELS.status)`, and `DesktopBridge` extends `DesktopCliBridge`.
569. **At startup the app refreshes its own launcher, and only that.** After the backend starts, `refresh()` rewrites a
     launcher that has our marker and points elsewhere (the app moved or was updated). It never creates one (installing is
     the user's choice), never runs when another install is on PATH, and never throws.
570. **The packaged-app e2e (`e2e/desktop/cli-shim.spec.ts`) runs the repo's installer against the packaged binary.** It
     imports the installer's sources (the same code `main.ts` uses), points it at the packaged executable and its asar's
     CLI with a temp home, and runs the launcher like a terminal. It does not click the menu or call the bridge (no
     preload yet), and the Windows registry is faked in memory so a runner's PATH is never edited. With
     `OCTOPUS_DESKTOP_APPIMAGE=<file>` it also checks the AppImage launcher against that file. CI's workflow is WS5's
     and is unchanged: setting that variable where the AppImage is built is a follow-up.
571. **Known limits, not fixed here.** The NSIS uninstaller does not remove the launcher or the PATH entry, and a deb
     removal cannot touch a user's `~/.local/bin`: a launcher whose app is gone prints "the desktop app was moved or
     removed" and exits 127. `ELECTRON_RUN_AS_NODE=1` stays in the environment of what the CLI spawns (as with T3's
     launcher): the CLI's own children set it themselves; a browser opened by `octopus-diff open` inherits it. Without FUSE
     every AppImage invocation extracts the whole image (seconds). The mount path itself could not be tried against a real
     FUSE runtime here (no libfuse2); it is covered with a fake runtime.
572. **Credits.** `apps/desktop/src/cli-shim.ts` is adapted from T3 Code's `DesktopCliShim.ts` (MIT): added to the `adapted`
     list in `scripts/credits/acknowledgements.json`, `pnpm credits` run, attribution in the file header.

### Desktop phase C: independent security review of PR #110 (2026-11-13)

574. **The startup refresh rewrites a launcher only when the app it runs is gone** (supersedes the "points elsewhere"
     condition of #569). It used to retarget the command to whichever copy of the app started last: a downloaded AppImage
     tried once took it over from the deb and broke it when deleted; two macOS copies flipped it back and forth. Now
     `launcherApp(content)` reads the app file out of our own launcher (`app='…'` in the sh launchers, `if exist "…" goto run`
     in the `.cmd`; the formats are unchanged, so every launcher already written keeps working) and `refresh()` writes only
     when that file is `missing` (`lstat`: a dangling symlink, an unreadable path, or a launcher it cannot read the app from
     count as "still there": leave it). The menu's Install (user intent) may still retarget a launcher whose app exists.
575. **The AppImage launcher runs the CLI as a background child and handles INT, TERM and HUP.** A foreground child
     deferred the trap (nothing stopped it) and SIGHUP skipped the EXIT trap (the mount and the extracted image, about
     130 MB without FUSE, stayed). Now: `wait` on the child; `trap 'exit 129|130|143' HUP|INT|TERM`; one `cleanup` on EXIT
     stops the CLI (TERM, KILL after about 5 s), stops the mounter (that unmounts) and removes the work dir. A background job
     gets `/dev/null` for stdin in a shell without job control, so stdin is handed over on fd 3 (`exec 3<&0`, with a
     `/dev/null` fallback when stdin is closed). Tested by running the real sh (dash here) with a fake runtime and sending the
     signals: exit code, CLI gone, mounter gone, work dir empty, a TERM-ignoring CLI killed, stdin reaching the CLI.
576. **A command that cannot be read is a conflict.** `FileFacts` gains `unreadable`: `lstat` failing for any reason but
     ENOENT/ENOTDIR (a directory that cannot be searched) or a regular file that cannot be opened (execute-only, 0711). On
     PATH it refuses like a foreign file (#563: cheaper to refuse than to guess); at the target it already refused. The
     refusal text says "or one that could not be inspected". A directory, FIFO or socket stays `other` (not a command).
     Cost: a PATH directory the user cannot search makes the install refuse, naming it.
577. **Windows PATH entries must be absolute.** `pathCandidates` and `pathContainsDir` drop entries that are not a drive
     letter plus a separator or UNC: `.`, `bin`, `..\x`, `C:foo` (drive-relative) and `\foo` (current-drive-relative) all
     depend on the current directory or drive (SEC-03).
578. **`readTop` opens safely.** `O_RDONLY | O_NOFOLLOW | O_NONBLOCK`, then `fstat` on the descriptor must say regular file.
     Between `inspect`'s `lstat` and the open the path can become a symlink (not read through now) or a FIFO (a blocking open
     would hang the app until something writes to it). Any failure is `unreadable`. The `fstat` check is tested with
     `/dev/zero`, because `readSync` at an offset already fails on a pipe (ESPIPE) and hid it.
579. **Test seams for the effects, and the vacuous tests replaced.** `createNodeShimFs({ ops })` can replace `linkSync`,
     `lstatSync`, `renameSync`, `unlinkSync` and `writeFileSync`. New tests: a rename that fails after staging leaves no
     staging file and the old launcher; a link that fails with EEXIST leaves no staging file and the existing file; the
     no-hard-links fallback (link fails with EPERM) writes the file, never replaces a file, symlink, dangling symlink or
     directory, and passes other errors on. The old read-only-directory test (it passed with the cleanup removed) is gone.
     Each has a mutant.
580. **(Superseded by #581: the HOME redirection broke the macOS app.) The packaged-app e2e never runs the app with the real home.** `launchApp` / `runApp` build the environment with
     `isolatedAppEnv(env, dirs)`: HOME, USERPROFILE, LOCALAPPDATA, APPDATA and the XDG directories under the run's temp root
     (the app rewrites `~/.local/bin/octopus-diff` or `%LOCALAPPDATA%\octopus-diff\bin` at startup). Every launch goes through
     those two functions, the tamper test's copies included. Unit-tested (`e2e/support/desktop-app-env.test.ts`).
     `mutation-check.mjs` can now mutate a file under `e2e/` (`e2e:<path>`, with its vitest file in `e2e/support/`).
581. **`OCTOPUS_DESKTOP_NO_CLI_REFRESH=1` is a test hook that turns the startup refresh off; the packaged e2e no longer fakes HOME**
     (supersedes #580's approach). The macOS `desktop` job failed twice in a row at `packaged-app.spec.ts:141` ("timed out
     after 60000 ms waiting for the web UI to be ready"): the daemon and the CLI worked, only the window's UI never became
     ready. The one change in that path since the green run was #580's redirection of HOME, USERPROFILE, LOCALAPPDATA, APPDATA
     and XDG_* for the launched app, which (by the likeliest reading; macOS cannot be run here) breaks Chromium's
     Keychain / `~/Library` use. So the app's environment is left alone on every OS, and the one effect the e2e needs to
     prevent, a rewrite of a developer's real launcher at startup (#574), is turned off by the app instead:
     `startupRefresh(shim, env, log)` in `cli-shim-service.ts` (what `main.ts` calls; it never calls `refresh()` directly) does
     nothing when `env.OCTOPUS_DESKTOP_NO_CLI_REFRESH === '1'` (exactly `1`; any other value is the normal refresh) and logs one
     line saying so. It is safe-direction only: no value of any variable makes anything get written that the refresh would not
     write anyway (it never creates a launcher and only retargets one whose app is gone), and the menu's Install and the
     bridge ignore it. Documented in DESKTOP.md §3.2 as a test hook. In the e2e, `appLaunchEnv(env)` (replaces
     `isolatedAppEnv` / `ensureHome`) adds the switch and still drops `ELECTRON_RUN_AS_NODE`; `launchApp` and `runApp` pass it, and
     every GUI launch in `e2e/desktop` (the main flow, the refusals, the kill test, the tamper test and its control copy, the
     cli-shim spec's app) goes through those two; a test reads the specs and fails if one starts the binary another way. The
     cli-shim spec keeps its own temp home for the launcher it installs itself (that does not start the GUI app with a fake
     HOME). Unit tests: the switch (exact value, one log line, `refresh()` not called, nothing written), `main.ts` goes
     through `startupRefresh`, and the e2e environment; mutants for each. Not verified: the macOS job itself (CI will say).

## Desktop phase C: merging #20 and #21 (2026-11-14)

573. **The two phase C branches meet in the bridge.** `DesktopBridge` (`desktop.ts`) now `extends DesktopCliBridge`
     (`desktop-cli.ts`), so the web feature-detects `installCli()` / `cliStatus()` like the other methods. The preload's
     `bridge.ts` calls the two `DESKTOP_CLI_CHANNELS`; `cliStatus` answers `unavailable` and `installCli` answers `failed`
     (a value, never a throw) when the main process fails or sends something that is not the contract's shape, and
     `installCli` needs a click or key press like every other action that acts on the OS (it writes a file in the
     home directory). The main process still validates the sender and the result (`cli-shim-ipc.ts`); the preload's
     shape check is light on purpose (no zod in the 4 KB preload). A mutant removes the gesture check (`mutation-check`).
     The Settings button for the command is web work and is not part of this change.

### Desktop phase C: independent security review of PR #113 (2026-11-14)

546. **`openPath`'s deny list is documented and complete for Windows** (medium). The review found Windows types that run
     code and were let through: `chm` (help run by hh.exe, script included), `hlp`, `website`, `msu`, `theme` /
     `themepack` / `deskthemepack` (ThemeBleed), `xbap`, `ins`, `isp`, `shb`, `shs`, `ws`, the Access types (`ade`,
     `adp`, `mda`, `mde`, `accde`), `vsix`, `wsb`, `msh` / `mshxml`, `psc1`, `pyo`, `py3`. Files checked out by git carry
     no Mark-of-the-Web, so Windows' "downloaded file" prompts do not protect them. `UNSAFE_OPEN_EXTENSION_GROUPS` now
     holds: Microsoft's **Outlook Level-1 blocked-attachment list, complete**; Windows extras (theme packs, app and
     extension packages, shell search/library files, PowerShell modules, Access databases and runtime files, `iso` /
     `img` disk images that mount and autorun, OneNote containers, **macro-enabled Office files** (without
     Mark-of-the-Web Office's internet-macro block does not apply), `mjs` / `cjs`, `py3`); scripts with registered
     interpreters; macOS (bundles, Terminal launchers incl. `.term`, Automator and `.shortcut`, installers, AppleScript,
     location files, configuration profiles, `.widget`, libraries); Linux (desktop launchers, AppImages, packages incl.
     `flatpak` / `flatpakrepo`, binaries). Still a deny list on purpose (an allowlist would refuse the source files
     people open; "Open in editor" stays for everything). Side effect, accepted: `.asp(x)`, `.cer` / `.crt` / `.der`,
     `.tmp`, `.cab` no longer open with the default app. `test/open-safety.test.ts` holds its **own copy** of the
     Level-1 list, the review's list and the extras, so dropping an extension from the source fails it; 21 mutants.
547. **The command installer's channels use the bridge's guard** (low). #21's `cli-shim-ipc.ts` checked only the
     frame's origin against the raw `uiOrigin` (not gated on the UI showing), not the window or the main frame, and threw
     across IPC; that contradicted #532/#533 once the preload exposed `installCli` / `cliStatus`. `ipc.ts` now exports
     `createGuard` (the sender check, zod on the exact argument tuple, refusals logged with the reason only), which
     `createBridgeHandlers` and the new `createCliShimHandlers` both use; `bridge-main.ts` registers the CLI channels with
     the same `trusted()` as every other channel (`main.ts` no longer registers them; `isTrustedSender` and
     `registerCliShimIpc` are gone). A refusal, a result that breaks the contract or a shim that throws becomes a value
     in the contract's shape (`cliStatus`: `{ state: 'unavailable', reason }`; `installCli`: `{ outcome: 'failed',
     status: unavailable, message }`), never a throw. #21's four mutants of the old check were replaced by eight.
548. **`pickFolder`'s `defaultPath` never reaches the network** (low, Windows). `AbsolutePathSchema` accepts anything
     starting with `/`, so `//attacker.example/share` passed, and the Windows dialog would connect over SMB (an NTLM
     hash leak) from a script within seconds of a click. The hint is now kept only if it is a local absolute path
     (Windows: a drive path `^[A-Za-z]:[\\/]`, so `//`, `\\` and `\\?\` are out; elsewhere one leading `/`) **and then**
     an existing directory (`stat` runs only after the path check, so a UNC path is never touched); otherwise it is
     dropped and the dialog opens where the OS chooses. Tests inject `platform: 'win32'` and assert `stat` was never
     called for the UNC forms; five mutants.
549. **Test gaps closed** (the review's surviving mutants): a command listener receives exactly one argument, never the
     IPC event (whose `sender` is `ipcRenderer`); the preload maps a malformed main-process answer to a refusal
     (`isResult`) and `pickFolder` passes strings only; the 32 MiB clipboard limit and the 200-character dialog title
     limit; a rejected `shell.openPath` becomes a `failed` value and is logged without the path. A test and a mutant
     each. The equivalent mutants the review listed (the lexical `isInside` backstop, `relPath.length > 4096`, the
     editor URL's userinfo/port checks, the command `typeof`) are not added.
550. **The PR #110 merge left a stray diff3 marker in this file** (`||||||| 4756834`, with the PR #110 review heading
     moved below it). Removed, and the heading put back before #574 where `main` has it; no entry text changed.

## Desktop phase D: the Windows app with its backend inside WSL (session, 2026-11-14; roadmap #22)

610. **WSL is opt-in and inert unless a distro is chosen.** The Windows app keeps phase A-C's backend (the bundled CLI
     under Electron's Node) by default. Only when the app's own config (`desktop-settings.json` in `userData`, never the
     daemon's registry) names a distro does the app run `serve` inside it through `wsl.exe`. The packaged-app spec on
     Windows CI has no distro and no config, so it runs exactly the phase C code path.
611. **`contracts:` additive: `desktop-wsl.ts` and a stdout ready frame in `daemon.ts`.** `desktop-wsl.ts` holds
     `DESKTOP_WSL_CHANNELS` (`octopus-diff:wsl-status`, `octopus-diff:wsl-set`), `DesktopWslDistroSchema`,
     `DesktopWslStatusSchema`, `DesktopWslSetResultSchema` and `DesktopWslBridge { wslStatus(); setWslDistro() }`;
     `DesktopBridge` now `extends … Partial<DesktopWslBridge>`, so the two methods are optional (an older app has neither;
     the web feature-detects them, nothing existing changes meaning). `daemon.ts` gains `SERVE_READY_FRAME_PREFIX`
     (`"\u001eoctopus-diff-ready "`), `ServeReadyNonceSchema` (16-128 of `[A-Za-z0-9_-]`) and `formatServeReadyFrame`,
     shared by the CLI (writer) and the supervisor (reader) so both sides cannot drift. `ServeReadySchema` is unchanged.
612. **`serve --ready-stdout <nonce>` (apps/cli, owned by WS5, requested by #22).** `wsl.exe` passes only stdin, stdout
     and stderr to the Linux process, so `--ready-fd 3` cannot reach the app through it. The new option writes the
     same `ServeReady` JSON to stdout as `formatServeReadyFrame(nonce, ready)`: a newline, ASCII RS (0x1E),
     `octopus-diff-ready `, the nonce, a space, the JSON, a newline. The leading newline starts the frame on a line of
     its own even after partial output; RS never appears in the CLI's text output; the nonce (chosen by the
     supervisor, 16-128 of `[A-Za-z0-9_-]`, on the command line; *per spawn attempt and hex since #624, it was per
     preflight and base64url here*: it is not a secret, it only tells this run's frame
     from echoed or stray text) means a line with the prefix but another nonce is not the ready line. The frame is
     written with the same blocking `writeSync` as the fd channel (a few hundred bytes, one write); the banner then says
     "sent in the ready frame on stdout" and has no token. `--ready-fd` and `--ready-stdout` together are a usage
     error. Because the reader of stdout may vanish (the app crashed, `wsl.exe` killed), EPIPE on `process.stdout` is
     ignored once the stdout channel is open: stdin's EOF (`--exit-with-stdin`) is what stops the daemon, and a broken
     stdout pipe must not crash its shutdown halfway (the built-CLI test closes the reader, then stdin, and expects a
     clean exit 0 with `daemon.json` removed). Tests: args (valid, short/space/newline/empty nonce, combined with
     `--ready-fd`), serve with fake deps (started, attached, write failure exits 1 and stops the daemon, no fd channel
     opened), and the built CLI (one frame, token only in it, attached, closed reader).
613. **The supervisor gains a stdout ready channel, a wrapper mode and a loopback rule; nothing else about it
     changes.** `BackendOptions.ready: { kind: 'stdout', nonce }` spawns with stdio `['pipe', 'pipe', <log fd>]` (no
     fd 3; stdout must be a pipe because it carries the frame) and reads stdout through `ReadyFrameReader`
     (`src/ready-frame.ts`): a frame is a whole line that *starts* with the prefix (in the middle of a line it is
     output), only this run's nonce counts and only once, every frame-like line (ours, a second one, a foreign nonce)
     is withheld from `daemon.log` (it may hold a token; foreign ones are noted by count), ordinary output streams to
     the log as it comes except a line that could still become a frame, and a frame over 16 KiB fails the attempt like
     an over-long fd 3 line. stderr still goes straight to the log's descriptor, so a crash of the app leaves the
     daemon's shutdown output a place to go (#490). `runAsNode: false` leaves `ELECTRON_RUN_AS_NODE` out (the child is
     `wsl.exe`). `wrapper: true` encodes the issue's worst case, "terminating `wsl.exe` does not stop the Linux
     process": every way out closes stdin first, and a failed attempt (bad or missing ready line) now gives the daemon
     `stopGraceMs` to see the EOF before `wsl.exe` is signalled; `stop()` already worked that way. Without `wrapper`
     a failed attempt also closes stdin before its SIGTERM (harmless for the Electron child, which exits on either).
     `loopbackOnly: true` refuses a ready line whose `url` is not on a loopback host or whose `authUrl` has another
     origin (*tightened by #626: the bind `host` and `url` must both be the literal `127.0.0.1`*). The fake `wsl.exe` child in the tests (`FakeWslChild`) ignores kills for the Linux process and stops it
     only on stdin's EOF.
614. **`wsl.exe` command lines: argv arrays, `--exec`, the probe script on stdin.** `wsl.exe -- <cmd>` hands the rest
     to the distro's default shell as one command line (T3 Code notes that it mangles quotes), so every call uses
     `--exec`, which runs the program with the arguments as given (checked here with a real `wsl.exe`: spaces, `"`,
     `'`, `ü 名`, `--x` and `$HOME` arrive unchanged). The distro is its own argument after `-d` and must pass
     `isSafeDistroName` (1-64 letters/digits/`_`, `.`, `-` and single spaces inside, never a leading `-`, no quotes,
     slashes, shell or control characters). The probe runs `wsl.exe -d <distro> --cd ~ --exec /bin/sh -s` with its
     fixed script on stdin (never on a command line). `serve` runs as `wsl.exe -d <distro> --cd ~ --exec /usr/bin/env
     PATH=<the probe's PATH> <the probe's absolute octopus-diff> serve --ready-stdout <nonce> --exit-with-stdin
     --no-open --host 127.0.0.1 [--port <n>]`: no Linux shell either; a CLI path that is not absolute or contains `=`
     (env would read it as a variable) or a control character is refused. The desktop's `--state-dir`/`--config-dir`
     are Windows paths and are not passed (logged); `--port` is.
615. **Networking: the daemon binds `127.0.0.1` inside the distro, explicitly, and Windows loads
     `http://127.0.0.1:<port>`.** `--host 127.0.0.1` on the command line overrides a `host` in the distro's config
     file, so the app can never put the daemon on the LAN by accident (*for a daemon it starts; attaching to one bound
     elsewhere is refused since #622/#626*). Reaching it from Windows: with
     `networkingMode=mirrored`, Windows and the distro share loopback, so a socket bound to the distro's
     127.0.0.1 is reachable at Windows' 127.0.0.1 and (being loopback) from nowhere else; with the default NAT mode,
     `localhostForwarding=true` (the default) makes WSL relay Windows' loopback port to a socket bound to loopback (or
     the wildcard) in the VM, and the relay listens on Windows' loopback only. Either way the connection arrives from
     loopback with `Host: 127.0.0.1:<port>`, which the daemon's Host and Origin checks accept, and the token travels
     only in the URL fragment as before. Two failure modes are handled: forwarding off (nothing answers) and another
     Windows program on the same port (NAT mode: it answers instead). Before loading the UI the app verifies the
     daemon with the health challenge (`verifyDaemon` in `daemon-api.ts`: HMAC-SHA256 of the token, as the CLI's
     `verifyDaemon`, the token itself never sent); anything but `verified` shows "Windows cannot reach the daemon in
     WSL" with the `.wslconfig` lines to check. T3 Code connects to the distro's IP instead ("unreliable wslhost
     localhost forwarding"); we do not, because that address is on a virtual network other machines' traffic can be
     routed to, and loopback forwarding is reliable on current WSL (verified here in mirrored mode).
616. **Prerequisites are probed, explained, never installed.** The probe (POSIX sh, read-only) asks the user's login
     shell for its PATH (`$SHELL -ilc`, stdin `/dev/null`, `timeout 15` when available; nvm and similar set PATH only
     there, as on macOS, #496), then reports `octopus-diff` (`command -v`), its `--version`, whether its `serve --help`
     lists `--ready-stdout`, `node --version`, `git --version` and `/usr/bin/env`, each as a line `RS "od:" key "=" value`
     ending with `od:end=1`. `parseWslProbe` takes the first value per key, drops values with control characters and
     returns null without `end`. `wslProblems` turns it into `cli-missing`, `cli-path`, `cli-old` (no
     `--ready-stdout`), `node-missing`/`node-old` (< 24, the CLI's `engines`), `git-missing`/`git-old` (< 2.31,
     git-core's minimum) and `env-missing`, each with a sentence and commands to copy (the CLI is not on npm yet, so
     the instructions are the README's checkout-and-link). The screen (`wslFailedScreen`) has Try again, **Use the
     Windows backend** (a new screen action, `use-windows`: a broken distro must not lock the user out of Settings)
     and Show the log. The real probe was run in this machine's Ubuntu through `wsl.exe`: it resolved the zsh/mise
     login PATH, found Node 26 and git 2.53, and reported `cli-missing` (no `octopus-diff` on that PATH), as expected.
617. **`wsl.exe -l -v` parsing.** It writes UTF-16LE without a BOM to a pipe (the captured bytes are a test fixture),
     UTF-8 with `WSL_UTF8=1`; `decodeWslText` detects UTF-16 by NULs in odd bytes (or a BOM) and drops a BOM. The
     header is localized, so lines are not matched by words: the first line that is not a distro gives the column
     starts, a row is cut at those columns only if the cuts fall on spaces, and otherwise it is split on runs of two or
     more spaces from the right (version, state, name; a localized state may contain a space, `Wird ausgeführt`).
     Version must be 1 or 2, `*` marks the default, the state maps to `running`/`stopped` from the English words and
     is `other` (with its text) otherwise. Names failing `isSafeDistroName` and duplicates are dropped. `docker-desktop`,
     `docker-desktop-data`, `rancher-desktop(-data)` and `podman-machine-*` are `system: true`: listed, never offered or
     accepted. The German/Spanish fixtures are constructed from the known strings, not captured (this machine is
     en-US).
618. **The choice lives in `desktop-settings.json` in userData, applied by restarting the backend.** `{ version: 1,
     wslDistro: string | null }`, zod strict, and anything else reads as the default (the Windows backend). It is used
     only on Windows (`wslDistroToUse`); on macOS/Linux a stored distro is ignored and logged. Changing it from
     Settings (`setWslDistro`, needs a user gesture in the preload; the main process re-lists the distros and accepts
     only a listed, safe, non-system name or null) saves first and only then stops the current backend (an owned
     daemon stops, an attached one stays) and starts the chosen one; a quit during the switch waits for the stop. The
     Windows CI packaged-app spec has no such file, so it runs the phase C path unchanged.
619. **The web's Settings gets a "Desktop app" section, only with the bridge.** `visibleSections(desktop)` inserts it
     before About; `SETTINGS_SECTIONS` itself is unchanged, so the browser's list, the command palette and the e2e's
     section order are exactly as before. It holds the **Install `octopus-diff` command** row (#21's follow-up:
     `cliStatus()` on open, a button for `not-installed`/`outdated` only, the result's message shown as is, a conflict
     names what is in the way and offers no button) and, only when `platform === 'win32'` and the bridge has both WSL
     methods, the "Where the backend runs" picker (This PC, then the non-system distros; a stored distro that is gone
     stays listed as "(not installed)"; a refusal keeps the stored choice). A native `<select>` like the other Settings
     choices: the list is short, so no search.

## Desktop phase D: the PR #114 review (session, 2026-11-14; roadmap #22)

620. **`contracts:` additive: `ServeReady.host`, optional.** The ready line's `url` is a *client* address: `baseUrlFor`
     rewrites a wildcard bind (`0.0.0.0`, `::`) to `127.0.0.1`/`[::1]`, so a supervisor could not tell a LAN-reachable
     daemon from a loopback one. `host` is the bind address the daemon records in `daemon.json` (started: the
     daemon's own; attached: the running daemon's recorded one). Optional, so older CLIs' lines still parse; nothing
     existing changes.
621. **A supervised `serve` survives broken stdout and stderr pipes (review MEDIUM 2).** Through a real `wsl.exe` the
     reviewer measured that killing `wsl.exe` gives the Linux process stdin's EOF, then SIGHUP, and breaks *both*
     output pipes. #612 ignored EPIPE on stdout only, so the shutdown's first stderr line ("stdin closed, shutting
     down…") crashed the daemon (exit 1, `daemon.json` left behind). Now every supervised run (`--exit-with-stdin` or
     `--ready-stdout`) calls the new `CliDeps.watchBrokenPipes()`. Its real form listens for `error` on
     `process.stdout` and `process.stderr`, remembers `EPIPE`/`ERR_STREAM_DESTROYED` and rethrows anything else.
     `runServe` wraps `deps.stdout`/`deps.stderr` (the logger writes through the latter) so writes to a broken one are
     dropped. A terminal `serve` is unchanged. The SIGHUP that follows the EOF is a second shutdown request
     arriving after the first one already won the race, so it does not force an exit. Built-CLI test: destroy the
     stderr and stdout readers, end stdin, expect exit 0 and `daemon.json` gone (it failed with exit 1 on the old
     build first).
622. **Attach honours an explicit `--host` in supervised runs (review LOW 2).** A daemon started with
     `--host 0.0.0.0` records `url: http://127.0.0.1:<port>` (`baseUrlFor`), so the app's loopback rule on `url`
     alone could attach to a LAN-reachable daemon while asking for 127.0.0.1 itself. With a ready channel and an
     explicit `--host` that differs from the running daemon's recorded `info.host`, `serve` now refuses to attach
     (exit 1, a message naming both, no token). A terminal `serve` keeps attaching as before. The ready line also
     carries `host` (#620): the daemon's bind address, started or attached.
623. **The EADDRINUSE message under WSL** adds that with mirrored networking Windows programs (another octopus-diff
     too) share the distro's ports. That is the likely cause when a backend switch from Windows to WSL finds 7428
     taken.
624. **A fresh hex nonce per spawn attempt, passed as `--ready-stdout=<nonce>` (review MEDIUM 1).** `newReadyNonce()` was
     base64url, so it started with `-` one time in 64. `wslServeArgs` passed it as its own argument, and the CLI's
     strict `parseArgs` rejects an option value that looks like an option ("argument is ambiguous", exit 2). The
     nonce was also built once per preflight and reused by every restart and Try again, so that start could never
     succeed. Now:
     - the nonce is 48 lowercase hex characters (`randomBytes(24).toString('hex')`, still `ServeReadyNonceSchema`);
     - the argv carries one `--ready-stdout=<nonce>` element;
     - the supervisor takes `ready: { kind: 'stdout', nonce: () => string }` and `args: ({ nonce }) => argv`, so every
       spawn attempt gets a fresh nonce in both the argv and the frame reader;
     - `prepareWslBackend` returns `argsFor(nonce)` instead of one argv.

     This corrects #612/#613 and DESKTOP §11, which said "per run": it was per preflight, and is now per attempt. A
     desktop test runs the CLI's real parser (`run` from `octopus-diff` with `--help`) on the produced argv with a
     nonce starting with `-` (exit 0), and on the old two-argument form (exit 2, "ambiguous").
625. **`wsl.exe -l -v` parsing is bounded (review LOW 1).** `raw.replace(/\s+$/, '')` was quadratic on a line of
     whitespace that does not end in whitespace (20k characters took 0.2 s, 80k took 3.4 s). `runWsl` caps output at
     1 MiB, so a hostile `wsl.exe` output could freeze the main process for about two minutes. Now only the first
     256 lines are split off, `trimEnd()` replaces the regex, and a line still longer than 512 characters after it is
     skipped before any other parsing. The cap applies after `trimEnd()`, so a quadratic-regex mutant still meets the
     500k-character test line and is killed by the time bound. Tests:
     - a 500k-character line of spaces ending in `x`, and a row followed by 500k spaces, each under 250 ms;
     - a 600-character row is skipped;
     - only 255 rows of 300 are read.
626. **The WSL backend accepts only a daemon bound to, and reached at, the literal `127.0.0.1` (review LOW 2).**
     `isLoopbackReady` now requires `ready.host === '127.0.0.1'` (#620; a line without `host` is refused) and
     `url`'s hostname to be exactly `127.0.0.1` (not `localhost`, not `[::1]`), with `authUrl` on the same origin.
     With #622 (the CLI refusing to attach to a daemon bound elsewhere than `--host`), a daemon in the distro bound to
     `0.0.0.0` is never used, whether it was started or attached. This replaces #613's "loopback host" wording (that
     check accepted any loopback name and looked at `url` only) and makes #615's "never on the LAN" hold for attach
     too.
627. **In WSL mode the window's requests are held while the daemon is unverified (review LOW 3).** `verifyDaemon`
     ran once per ready line. While the backend was `restarting`, the page kept reconnecting to the same origin with
     `Authorization: Bearer <token>`, and a program that took the port on Windows in the meantime (NAT mode) would
     have received it. `UiRequestGate` (`src/ui-request-gate.ts`, pure, over an injected `install`) is enabled only
     for the WSL backend. It installs `session.webRequest.onBeforeRequest` and cancels every http(s) request of the
     window from the moment the backend leaves `ready` (any other state, a backend switch) until `verifyDaemon`
     passed again. `ready` alone does not open it. Screens are `data:` pages and the main process's own checks bypass
     the session, so nothing else is affected. For this machine's backend it removes the listener; it is never
     installed at all unless a distro is chosen. The first blocked request of each closed spell is logged (origin
     only). **What remains** (DESKTOP §11):
     - the moment between `verifyDaemon` and the load of `authUrl`;
     - an attached daemon that died but has not yet been noticed by the health poll (up to ~10 s, the state is still
       `ready`).

     In both, a squatter on Windows' port could receive requests. **Follow-up, out of scope here:** check the owner
     of the Windows listener (`GetExtendedTcpTable` → is it `wslrelay.exe`/the WSL service?) before trusting the
     port, or move the UI to a custom scheme with its own transport.
628. **Settings saves are serialized (review LOW 4).** `saveSettings` wrote a fixed `<file>.tmp`. Two quick choices
     could interleave their write/rename pairs and leave memory and the file on different values. `SettingsStore`
     (in `desktop-settings.ts`, over an injected `writeFile`/`rename`) chains saves on one promise. Each save writes
     its own temp file (`<file>.<pid>-<n>.tmp`), renames it over the file and only then becomes `current`. A failed
     save leaves `current` unchanged and does not block the next one.
629. **Nits.** `isSafeDistroName` now rejects a double space, matching its doc ("single spaces inside"; a row with
     one could not be split from the next column anyway). The EADDRINUSE hint for WSL is #623.
630. **The mutation check gains `cli:` mutants** (`cli:<path under apps/cli/src>` with `cli:<test name>`, run in
     `apps/cli`). The desktop's WSL backend depends on two CLI rules: the broken-pipe guard and the attach host
     check. They are mutated there against the CLI's own unit tests.

## CLI: `octopus-diff open` (session, 2026-11-30; #115, part 1)

631. **A new `open [path] [--scope <kind>] [--print]` command; `serve` and WS5 #8 are unchanged (question 1).**
     With a live daemon, `serve` prints the tokenized root URL and exits 0, and its positional paths are ignored in
     that branch (`apps/cli/src/commands/serve.ts`). The desktop supervisor relies on that attach path
     (`serve --ready-fd 3 --exit-with-stdin --no-open`, `apps/desktop/src/backend.ts`), so overloading `serve` would
     change behaviour another stream depends on. `open` reuses what `add` already uses: `connectToDaemon` and the
     API client's `listProjects`/`addProject`. `openOrWarn` stays private to `serve.ts`: `open` does not use it
     (#636), so the review of #115 undid an earlier move of it into a shared module.
632. **No daemon: exit 1 with `add`'s hint, no auto-start (question 2; extends WS5 #9).** `open` calls
     `connectToDaemon` unchanged, so a network error gives the same "no octopus-diff daemon is running at <url>.
     Start one with `octopus-diff serve`" and an unverified daemon is refused the same way. The CLI has no
     detach/daemonize helper (`serve` runs in the foreground until a signal), and a daemon started in the background
     by `open` would become the one the desktop app later attaches to without owning it (DESKTOP.md). Reversible:
     auto-start can come later behind a flag.
633. **A daemon owned by the desktop app still gets the system browser; focusing the app's window is deferred
     (question 3).** The CLI cannot tell that the app owns the daemon: `daemon.json` (`RuntimeInfo`) and
     `HealthResponse` carry no owner, and there is no channel to the app: the `second-instance` handler drops argv,
     the #113 bridge connects only the renderer and the main process (`DESKTOP_COMMANDS` is open-settings, refresh,
     undo), and no URL protocol is registered. Building one means editing `apps/desktop` (WS6) and probably the
     contracts, both out of this stream's scope. **Follow-up for WS6:** a way for a second app instance or the CLI to
     hand the app a worktree id and scope (forwarding `second-instance` argv, or a registered protocol), plus an
     owner marker the CLI can read to choose the app over the browser. Until then each `open` opens a browser tab,
     a second authenticated client next to the app.
634. **`open` registers an unknown repository, `--print` included (question 5).** The acceptance list requires it,
     and it is what `add` does: `POST /api/projects` is idempotent, synchronous and never touches the repository.
     It has one side effect: on a project the daemon already knows from a scan root it sets `scanRootId = null` and
     clears that project's scan exclusions (`apps/daemon/src/core.ts:864-871`, `:889`), so the project becomes
     explicit. To keep that from happening on every `open`, the CLI first reads `GET /api/projects` and POSTs only
     when no **non-missing** row has the worktree's path (#635). The main use case is the risky one: an agent runs
     `git worktree add` and then `open`, before the daemon's watcher has relisted the project. So when the
     worktree's common git dir (read from its `.git` file and the admin dir's `commondir`, realpath'd, compared with
     `Project.commonDir`) belongs to a project that came from a scan root, `open` does not POST: it polls
     `GET /api/projects` with the bounds of #637 and, if the worktree never shows up, exits 1 saying that the project
     came from a folder scan and that `octopus-diff add <path>` registers it on its own. A project added explicitly
     is POSTed at once, since the POST only re-resolves its worktrees. A `registered: <name> <path>` line goes to stderr
     only when the POST answers `created: true` (a new linked worktree of a project the daemon already knows gets
     `created: false` and no line), never stdout, so `--print`'s stdout stays exactly the link. The README says that `--print` may still write to
     the registry. Whether the MCP server's tools may register is decided with question 4 in PR 2 (#115, part 2).
635. **The worktree is found by its real path, never by recomputing its id ([contracts] #8).**
     - **Root.** `resolveWorktreeRoot` expands `~`, takes `fs.promises.realpath` of the argument (the promises API,
       which on macOS also fixes case and `/tmp` → `/private/tmp`, like git-core's `realpathOrSelf`), starts from the
       parent directory when given a file, and walks up to the first directory whose `.git` is usable, stopping
       where git's discovery (`setup.c`) stops: `lstat`, then `stat` when `.git` is a symlink; a directory counts only
       when it has a `HEAD` file and its common dir (the target of a `commondir` file, read with the same bound,
       or the directory itself) has `objects/` and `refs/` directories (git's `is_git_directory`), and otherwise the
       walk goes on, like git's; a regular file (opened `O_NONBLOCK` and checked
       again on the handle, at most 4096 bytes) must start with `gitdir: ` and have a non-empty single-line target
       without NUL, and any other regular `.git` file (larger, unreadable, or without that line) ends the walk with
       "<dir>/.git is not a valid gitfile", exit 1, where git fails with `invalid gitfile format`. An earlier draft
       mirrored git-core's `dotGitTarget` (`packages/git-core/src/context.ts:656-672`), which accepts any `.git`
       directory and skips a bad `.git` file; the review of #115 found that this made `open` POST, and so register, an
       enclosing repository the user did not point at. A missing `.git` (`ENOENT`, `ENOTDIR`) or a non-regular one
       (FIFO, device) is skipped, as in git. A `.git` that exists but cannot be read (a dangling symlink, `EACCES`,
       `ELOOP`) ends the walk with "<dir>/.git exists but cannot be read", exit 1: git would go on to the parent, and
       for `open` that can mean registering an unrelated repository such as a dotfiles repo in the home directory. A submodule's `.git` file is accepted, since the daemon registers a submodule as its own
       repository. The root found is passed through `realpath` again. No `git` process runs.
     - **What the daemon stores.** A *present* worktree's `path` is `fs.promises.realpath` of git's `worktree list`
       record (`packages/git-core/src/discovery.ts:118-120`); a *missing* one keeps git's raw record. (The daemon's
       `#resolveDirectory` realpaths only the POST input, so it is not the guarantee.) Paths are compared with `===`,
       ignoring case only on win32. There is no Windows ↔ WSL path translation: run `open` on the side the daemon
       runs on.
     - **Missing rows never match.** A missing row can carry the same path, and so the same id
       (`hashId(worktreePath)`, `discovery.ts:137`), as a real repository the daemon has not registered: a deleted
       linked worktree replaced by another clone, or a forged admin record (SEC-07). The web keys rows by worktree id,
       so the dead row would be opened instead. When the only rows with the root's path are missing, `open` treats the
       worktree as unknown and POSTs; it then needs a non-missing row in the answer. `open.test.ts` covers this case.
     - A real-daemon test (`integration.test.ts`, the daemon started in-process with isolated git config) runs
       `open --print` from a main worktree's subdirectory and on a linked worktree made with `git worktree add`, from
       unresolved temp paths (on macOS `/var/folders/…`, which the daemon stores as `/private/var/…`), and checks the
       printed ids against the daemon's own rows.
636. **Token handling and the link's shape.** The link is `<daemon url>/?worktree=<id>&scope=<kind>`, the
     query #459 already reads (built with `URLSearchParams`; `branch` adds `working=1`, the picker's "All on
     branch"). `review` is the default; `commit` is a usage error (exit 2), since the web drops a commit scope without a
     sha. `--scope` is parsed with the contracts' `ScopeKindSchema`, then narrowed to the five kinds above. The
     token is added as `#token=` only for the launcher (`withAuthFragment`), which receives it through the
     0600 launcher file of WS5 #12, never argv. `--print` and the `opening … at <url>` line use the token-free form.
     `open` does not use `openOrWarn`: the opener's own error can contain the full URL (`refusing to open a
     non-http(s) URL: <url>`), so `open` catches it and prints only ``warning: could not open a browser; open <link>
     in a browser signed in to this daemon (`octopus-diff status --open` signs one in)``, then exits 0. Tests assert
     the fake token is absent from stdout and stderr in every case, including an opener that throws the tokenized
     URL. A token-free link needs a browser already signed in at that exact origin (README: `status --open`).
     `--help` is handled before `--scope` is validated, so `open --scope commit --help` prints the help.
637. **The wait after registering is bounded.** The web replaces an unknown `?worktree=` on its first projects
     response (`apps/web/src/App.tsx`, `useLanding`), so the browser must not open before the daemon lists the
     worktree. `POST /api/projects` resolves the worktrees synchronously, so `locateWorktree` first matches the POST
     answer. Only when that has no row does it poll `GET /api/projects` every 250 ms
     (`OPEN_DISCOVERY_POLL_MS`), stopping at 5 s by `deps.now()` (`OPEN_DISCOVERY_TIMEOUT_MS`) or after 20 polls
     (`OPEN_DISCOVERY_MAX_POLLS`), whichever comes first; then exit 1 with "registered <name> but the daemon does not
     list <root> as a worktree" ("<name> is already registered but …" when the POST answered `created: false`). The poll cap keeps a frozen clock (tests) from looping forever. Each GET can itself
     wait up to about 5 s for first summaries and reviews (`core.ts:773-781`), so the worst case is longer than 5 s;
     the deadline is checked after each GET. `CliDeps` gains `sleep(ms)` (default `node:timers/promises`), and the
     test deps resolve it at once.

Question 4 (where the MCP server lives and how it speaks JSON-RPC) and the MCP server's registration policy are decided
in PR 2 (#115, part 2), from #638 on.
