import { mkdir, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ProjectListItem } from '@octopus-diff/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { OPEN_DISCOVERY_MAX_POLLS } from '../src/worktree-lookup.js';
import {
  clientFactory,
  type FakeDaemonRoutesOptions,
  fakeDaemonRoutes,
  makeDeps,
  makeTempDirs,
  projectWith,
  type TempDirs,
  type TestDeps,
  worktreeItem,
} from './helpers.js';

const BASE = 'http://127.0.0.1:7428';
const TOKEN = 'secret-token';
const MAIN_ID = 'fedcba9876543210';
const LINKED_ID = '1111222233334444';

let dirs: TempDirs;
let repo: string;
let linked: string;

beforeEach(async () => {
  dirs = await makeTempDirs();
  await mkdir(dirs.stateDir, { recursive: true });
  await writeFile(path.join(dirs.stateDir, 'token'), `${TOKEN}\n`, { mode: 0o600 });
  const cwd = await realpath(dirs.cwd);
  repo = path.join(cwd, 'repo');
  linked = path.join(cwd, 'feature');
  await mkdir(path.join(repo, '.git', 'worktrees', 'feature'), { recursive: true });
  await mkdir(path.join(repo, '.git', 'objects'), { recursive: true });
  await mkdir(path.join(repo, '.git', 'refs'), { recursive: true });
  await writeFile(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  await writeFile(path.join(repo, '.git', 'worktrees', 'feature', 'commondir'), '../..\n');
  await mkdir(path.join(repo, 'src', 'deep'), { recursive: true });
  await mkdir(path.join(linked, 'lib'), { recursive: true });
  await writeFile(
    path.join(linked, '.git'),
    `gitdir: ${path.join(repo, '.git', 'worktrees', 'feature')}\n`,
  );
});
afterEach(async () => {
  await dirs.cleanup();
});

function registeredProject(): ProjectListItem {
  return projectWith(repo, [
    worktreeItem(repo, { id: MAIN_ID, isMain: true }),
    worktreeItem(linked, { id: LINKED_ID, branch: 'feature/x' }),
  ]);
}

function setup(options: FakeDaemonRoutesOptions = {}, overrides: Partial<TestDeps> = {}) {
  const api = clientFactory(fakeDaemonRoutes(BASE, options));
  const deps = makeDeps(dirs, { createApiClient: api.createApiClient, ...overrides });
  const calls = (method: string) =>
    api.requests.filter((r) => r.method === method && r.url === `${BASE}/api/projects`);
  return { api, deps, calls };
}

function expectNoToken(deps: TestDeps): void {
  expect(deps.out.text).not.toContain(TOKEN);
  expect(deps.err.text).not.toContain(TOKEN);
}

const linkFor = (id: string, query = 'scope=review') => `${BASE}/?worktree=${id}&${query}`;

describe('open', () => {
  it('opens a registered main worktree with the token only in the launcher URL', async () => {
    const { deps, calls } = setup({ projects: () => [registeredProject()] });
    expect(await run(['open', repo], deps)).toBe(0);
    expect(deps.opened).toEqual([`${linkFor(MAIN_ID)}#token=${TOKEN}`]);
    expect(calls('POST')).toHaveLength(0);
    expect(calls('GET')).toHaveLength(1);
    expect(deps.out.text).toBe(`opening repo · main (${repo}) at ${linkFor(MAIN_ID)}\n`);
    expect(deps.err.text).toBe('');
    expectNoToken(deps);
  });

  it('defaults to the current directory and walks up from a subdirectory', async () => {
    const { deps } = setup(
      { projects: () => [registeredProject()] },
      { cwd: path.join(repo, 'src', 'deep') },
    );
    expect(await run(['open'], deps)).toBe(0);
    expect(deps.opened).toEqual([`${linkFor(MAIN_ID)}#token=${TOKEN}`]);
    expectNoToken(deps);
  });

  it('opens a linked worktree by its own row, from its root or a subdirectory', async () => {
    const { deps } = setup({ projects: () => [registeredProject()] });
    expect(await run(['open', 'feature/lib'], deps)).toBe(0);
    expect(await run(['open', linked], deps)).toBe(0);
    expect(deps.opened).toEqual([
      `${linkFor(LINKED_ID)}#token=${TOKEN}`,
      `${linkFor(LINKED_ID)}#token=${TOKEN}`,
    ]);
    expect(deps.out.text).toContain(`opening repo · feature/x (${linked})`);
    expectNoToken(deps);
  });

  it('shows a detached worktree as detached', async () => {
    const project = projectWith(repo, [worktreeItem(repo, { id: MAIN_ID, branch: null })]);
    const { deps } = setup({ projects: () => [project] });
    expect(await run(['open', repo], deps)).toBe(0);
    expect(deps.out.text).toContain('opening repo · detached');
  });

  it('registers an unknown repository with its real root before opening it', async () => {
    const { api, deps, calls } = setup({
      projects: () => [],
      onAdd: () => ({ body: { project: registeredProject(), created: true } }),
    });
    expect(await run(['open', 'feature/lib'], deps)).toBe(0);
    expect(calls('POST')).toEqual([
      expect.objectContaining({ body: { path: linked }, authorization: `Bearer ${TOKEN}` }),
    ]);
    expect(api.requests.map((r) => r.method)).toEqual(['GET', 'GET', 'POST']);
    expect(deps.err.text).toBe(`registered: repo ${linked}\n`);
    expect(deps.opened).toEqual([`${linkFor(LINKED_ID)}#token=${TOKEN}`]);
    expectNoToken(deps);
  });

  it('says nothing on stderr when the POST finds the project already registered', async () => {
    const { deps, calls } = setup({
      projects: () => [],
      onAdd: () => ({ body: { project: registeredProject(), created: false } }),
    });
    expect(await run(['open', linked], deps)).toBe(0);
    expect(calls('POST')).toHaveLength(1);
    expect(deps.err.text).toBe('');
    expect(deps.opened).toEqual([`${linkFor(LINKED_ID)}#token=${TOKEN}`]);
    expectNoToken(deps);
  });

  it('names an already registered project when its new worktree never shows up', async () => {
    const { deps } = setup({
      projects: () => [],
      onAdd: () => ({ body: { project: projectWith(repo, []), created: false } }),
    });
    expect(await run(['open', linked], deps)).toBe(1);
    expect(deps.err.text).toContain(
      `repo is already registered but the daemon does not list ${linked}`,
    );
    expect(deps.err.text).not.toContain('registered repo but');
    expectNoToken(deps);
  });

  it('registers when the only row for the path is a missing one', async () => {
    const stale = projectWith(
      path.join(dirs.root, 'old'),
      [worktreeItem(repo, { id: MAIN_ID, missing: true })],
      'old',
    );
    const { deps, calls } = setup({
      projects: () => [stale],
      onAdd: () => ({ body: { project: registeredProject(), created: true } }),
    });
    expect(await run(['open', repo], deps)).toBe(0);
    expect(calls('POST')).toHaveLength(1);
    expect(deps.opened).toEqual([`${linkFor(MAIN_ID)}#token=${TOKEN}`]);
    expectNoToken(deps);
  });

  it('does not register a new worktree of a scanned project, and says why', async () => {
    const scanned = projectWith(repo, [worktreeItem(repo, { id: MAIN_ID, isMain: true })]);
    const project = { ...scanned, project: { ...scanned.project, scanRootId: 'dddddddddddddddd' } };
    const { deps, calls } = setup({ projects: () => [project] });
    expect(await run(['open', linked], deps)).toBe(1);
    expect(calls('POST')).toHaveLength(0);
    expect(calls('GET')).toHaveLength(1 + OPEN_DISCOVERY_MAX_POLLS);
    expect(deps.err.text).toContain('came from a folder scan, so open does not register it');
    expect(deps.opened).toEqual([]);
    expectNoToken(deps);
  });

  it('polls GET /api/projects when the POST response does not list the worktree yet', async () => {
    let gets = 0;
    const { deps, calls } = setup({
      projects: () => {
        gets++;
        return gets >= 4 ? [registeredProject()] : [];
      },
      onAdd: () => ({ body: { project: projectWith(repo, []), created: true } }),
    });
    expect(await run(['open', linked], deps)).toBe(0);
    expect(calls('POST')).toHaveLength(1);
    expect(calls('GET')).toHaveLength(4);
    expect(deps.opened).toEqual([`${linkFor(LINKED_ID)}#token=${TOKEN}`]);
  });

  it('fails with exit 1 when the worktree never shows up after registration', async () => {
    const { deps, calls } = setup({
      projects: () => [],
      onAdd: () => ({ body: { project: projectWith(repo, []), created: true } }),
    });
    expect(await run(['open', linked], deps)).toBe(1);
    expect(calls('GET')).toHaveLength(1 + OPEN_DISCOVERY_MAX_POLLS);
    expect(deps.err.text).toContain(`registered repo but the daemon does not list ${linked}`);
    expect(deps.opened).toEqual([]);
    expectNoToken(deps);
  });

  it('reports a registration failure like add does, with exit 1', async () => {
    const { deps } = setup({
      projects: () => [],
      onAdd: (p) => ({
        status: 400,
        body: { error: { code: 'not_a_repository', message: `${p} is not a git repository` } },
      }),
    });
    expect(await run(['open', repo], deps)).toBe(1);
    expect(deps.err.text).toBe('octopus-diff: not a git repository\n');
    expect(deps.opened).toEqual([]);
    expectNoToken(deps);
  });

  it('--print writes only the token-free link and opens nothing', async () => {
    const { deps } = setup({ projects: () => [registeredProject()] });
    expect(await run(['open', '--print', repo], deps)).toBe(0);
    expect(deps.out.text).toBe(`${linkFor(MAIN_ID)}\n`);
    expect(deps.err.text).toBe('');
    expect(deps.opened).toEqual([]);
    expectNoToken(deps);
  });

  it('--print still registers an unknown repository, and says so on stderr only', async () => {
    const { deps, calls } = setup({
      projects: () => [],
      onAdd: () => ({ body: { project: registeredProject(), created: true } }),
    });
    expect(await run(['open', '--print', repo], deps)).toBe(0);
    expect(calls('POST')).toHaveLength(1);
    expect(deps.out.text).toBe(`${linkFor(MAIN_ID)}\n`);
    expect(deps.err.text).toBe(`registered: repo ${repo}\n`);
    expectNoToken(deps);
  });

  it.each([
    ['review', 'scope=review'],
    ['working', 'scope=working'],
    ['staged', 'scope=staged'],
    ['unstaged', 'scope=unstaged'],
    ['branch', 'scope=branch&working=1'],
  ])('--scope %s builds the matching link', async (scope, query) => {
    const { deps } = setup({ projects: () => [registeredProject()] });
    expect(await run(['open', repo, '--print', '--scope', scope], deps)).toBe(0);
    expect(deps.out.text).toBe(`${linkFor(MAIN_ID, query)}\n`);
  });

  it.each([
    [['open', '--scope', 'commit'], 'commit needs a commit'],
    [['open', '--scope', 'bogus'], '--scope must be one of'],
    [['open', 'a', 'b'], 'expected at most one path'],
  ])('%j is a usage error (exit 2) that contacts no daemon', async (argv, message) => {
    const { api, deps } = setup({ projects: () => [registeredProject()] });
    expect(await run(argv, deps)).toBe(2);
    expect(deps.err.text).toContain(message);
    expect(deps.err.text).toContain('Run `octopus-diff --help` for usage.');
    expect(api.requests).toEqual([]);
  });

  it('shows its help even with an invalid --scope', async () => {
    const { api, deps } = setup();
    expect(await run(['open', '--scope', 'commit', '--help'], deps)).toBe(0);
    expect(deps.out.text).toContain('Usage: octopus-diff open [path]');
    expect(deps.out.text).toContain('--scope <kind>');
    expect(deps.out.text).toContain('--print');
    expect(api.requests).toEqual([]);
  });

  it('fails with exit 1 outside a git worktree, before contacting the daemon', async () => {
    const outside = path.join(dirs.root, 'plain');
    await mkdir(outside);
    const { api, deps } = setup({ projects: () => [registeredProject()] });
    expect(await run(['open', outside], deps)).toBe(1);
    expect(deps.err.text).toContain('is not inside a git worktree');
    expect(api.requests).toEqual([]);
  });

  it('fails with exit 1 on an invalid .git file instead of opening the enclosing repository', async () => {
    const broken = path.join(repo, 'broken');
    await mkdir(broken);
    await writeFile(path.join(broken, '.git'), 'not a gitfile\n');
    const { api, deps } = setup({ projects: () => [registeredProject()] });
    expect(await run(['open', broken], deps)).toBe(1);
    expect(deps.err.text).toContain(`${path.join(broken, '.git')} is not a valid gitfile`);
    expect(api.requests).toEqual([]);
    expect(deps.opened).toEqual([]);
  });

  it('walks past a .git directory that is not a git dir without registering it', async () => {
    const vendor = path.join(repo, 'vendor');
    await mkdir(path.join(vendor, '.git'), { recursive: true });
    const { deps, calls } = setup({ projects: () => [registeredProject()] });
    expect(await run(['open', vendor], deps)).toBe(0);
    expect(calls('POST')).toEqual([]);
    expect(deps.opened).toEqual([`${linkFor(MAIN_ID)}#token=${TOKEN}`]);
    expectNoToken(deps);
  });

  it('fails with exit 1 for a path that does not exist', async () => {
    const { api, deps } = setup({ projects: () => [registeredProject()] });
    expect(await run(['open', 'nope'], deps)).toBe(1);
    expect(deps.err.text).toContain('nope: no such file or directory');
    expect(api.requests).toEqual([]);
  });

  it('says clearly when no daemon is running, like add', async () => {
    const api = clientFactory(null);
    const deps = makeDeps(dirs, { createApiClient: api.createApiClient });
    expect(await run(['open', repo], deps)).toBe(1);
    expect(deps.err.text).toContain('no octopus-diff daemon is running at http://127.0.0.1:7428');
    expect(deps.err.text).toContain('octopus-diff serve');
    expect(deps.opened).toEqual([]);
    expectNoToken(deps);
  });

  it('refuses a daemon that cannot prove it holds the token', async () => {
    const { api, deps } = setup({ holds: 'other-token', projects: () => [registeredProject()] });
    expect(await run(['open', repo], deps)).toBe(1);
    expect(deps.err.text).toContain('could not prove that it holds the token');
    expect(api.requests.some((r) => r.authorization !== null)).toBe(false);
    expectNoToken(deps);
  });

  it('warns without the token when the opener fails with the tokenized URL', async () => {
    const { deps } = setup(
      { projects: () => [registeredProject()] },
      {
        openUrl: async (url) => {
          throw new Error(
            `refusing to open a non-http(s) URL: ${url} (${encodeURIComponent(url)})`,
          );
        },
      },
    );
    expect(await run(['open', repo], deps)).toBe(0);
    expect(deps.err.text).toContain(`warning: could not open a browser; open ${linkFor(MAIN_ID)}`);
    expect(deps.err.text).toContain('octopus-diff status --open');
    expectNoToken(deps);
  });
});
