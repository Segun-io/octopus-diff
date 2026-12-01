import { chmod, mkdir, realpath, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  type AddProjectResponse,
  ApiClientError,
  type ProjectListItem,
  type ProjectsResponse,
} from '@octopus-diff/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CliError } from '../src/errors.js';
import {
  findWorktree,
  GITFILE_MAX_BYTES,
  gitEntryKind,
  type LookupClient,
  type LookupDeps,
  locateWorktree,
  OPEN_DISCOVERY_MAX_POLLS,
  OPEN_DISCOVERY_POLL_MS,
  OPEN_DISCOVERY_TIMEOUT_MS,
  resolveWorktreeRoot,
  samePath,
  worktreeCommonDir,
} from '../src/worktree-lookup.js';
import { makeTempDirs, projectItem, type TempDirs } from './helpers.js';

let dirs: TempDirs;
let base: string;

beforeEach(async () => {
  dirs = await makeTempDirs();
  base = await realpath(dirs.root);
});
afterEach(async () => {
  await dirs.cleanup();
});

async function makeGitDir(gitDir: string): Promise<void> {
  await mkdir(path.join(gitDir, 'objects'), { recursive: true });
  await mkdir(path.join(gitDir, 'refs'), { recursive: true });
  await writeFile(path.join(gitDir, 'HEAD'), 'ref: refs/heads/main\n');
}

async function makeRepo(...segments: string[]): Promise<string> {
  const dir = path.join(base, ...segments);
  await makeGitDir(path.join(dir, '.git'));
  return dir;
}

async function makeLinked(gitfile: string, ...segments: string[]): Promise<string> {
  const dir = path.join(base, ...segments);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, '.git'), gitfile);
  return dir;
}

async function rootOf(input: string, cwd = dirs.cwd) {
  return resolveWorktreeRoot(input, cwd, dirs.home);
}

describe('resolveWorktreeRoot', () => {
  it('finds a main worktree from its root', async () => {
    const repo = await makeRepo('repo');
    expect(await rootOf(repo)).toEqual({ root: repo });
  });

  it('walks up from a subdirectory and from a relative path', async () => {
    const repo = await makeRepo('repo');
    const sub = path.join(repo, 'src', 'deep');
    await mkdir(sub, { recursive: true });
    expect(await rootOf(sub)).toEqual({ root: repo });
    expect(await rootOf('deep', path.join(repo, 'src'))).toEqual({ root: repo });
    expect(await rootOf('.', sub)).toEqual({ root: repo });
  });

  it('starts from the directory of a file path', async () => {
    const repo = await makeRepo('repo');
    await writeFile(path.join(repo, 'README.md'), 'hi\n');
    expect(await rootOf(path.join(repo, 'README.md'))).toEqual({ root: repo });
  });

  it('finds a linked worktree through its .git file', async () => {
    await makeRepo('repo');
    const linked = await makeLinked(
      `gitdir: ${path.join(base, 'repo', '.git', 'worktrees', 'feature')}\n`,
      'feature',
    );
    await mkdir(path.join(linked, 'lib'), { recursive: true });
    expect(await rootOf(linked)).toEqual({ root: linked });
    expect(await rootOf(path.join(linked, 'lib'))).toEqual({ root: linked });
  });

  it('accepts a relative gitdir and a CRLF line ending', async () => {
    const linked = await makeLinked('gitdir: ../repo/.git/worktrees/x\r\n', 'x');
    expect(await rootOf(linked)).toEqual({ root: linked });
  });

  it('resolves a path inside .git to the worktree that holds it', async () => {
    const repo = await makeRepo('repo');
    expect(await rootOf(path.join(repo, '.git', 'objects'))).toEqual({ root: repo });
    expect(await rootOf(path.join(repo, '.git'))).toEqual({ root: repo });
  });

  it('prefers the nearest .git of nested repositories', async () => {
    const outer = await makeRepo('outer');
    const inner = await makeRepo('outer', 'vendor', 'inner');
    expect(await rootOf(path.join(inner))).toEqual({ root: inner });
    expect(await rootOf(path.join(outer, 'vendor'))).toEqual({ root: outer });
  });

  it('follows a symlinked .git directory', async () => {
    const store = path.join(base, 'store', 'repo.git');
    await makeGitDir(store);
    const work = path.join(base, 'work');
    await mkdir(path.join(work, 'sub'), { recursive: true });
    await makeRepo('outer');
    await symlink(store, path.join(work, '.git'));
    expect(await rootOf(path.join(work, 'sub'))).toEqual({ root: work });
  });

  it('follows a symlinked .git file and stops at a dangling .git symlink', async () => {
    const outer = await makeRepo('outer');
    const gitfile = path.join(base, 'gitfile');
    await writeFile(gitfile, 'gitdir: /somewhere/.git/worktrees/a\n');
    const viaLink = path.join(outer, 'linked');
    await mkdir(viaLink);
    await symlink(gitfile, path.join(viaLink, '.git'));
    expect(await rootOf(viaLink)).toEqual({ root: viaLink });

    const dangling = path.join(outer, 'dangling');
    await mkdir(dangling);
    await symlink(path.join(base, 'nowhere'), path.join(dangling, '.git'));
    expect(await gitEntryKind(dangling)).toBe('unreadable');
    expect(await rootOf(dangling)).toEqual({
      error: `${path.join(dangling, '.git')} exists but cannot be read`,
    });
  });

  it('stops at a .git it is not allowed to read instead of climbing to a parent repository', async () => {
    await makeRepo('outer');
    const locked = path.join(base, 'outer', 'locked');
    await makeGitDir(path.join(locked, 'inner', '.git'));
    await chmod(locked, 0o000);
    try {
      const kind = await gitEntryKind(path.join(locked, 'inner'));
      if (process.getuid?.() === 0) return;
      expect(kind).toBe('unreadable');
    } finally {
      await chmod(locked, 0o755);
    }
  });

  it('rejects a .git file without a usable gitdir line, as git does', async () => {
    await makeRepo('outer');
    for (const [name, content] of [
      ['garbage', 'not a gitfile\n'],
      ['empty', ''],
      ['blank-target', 'gitdir: \n'],
      ['two-lines', 'gitdir: a\nb\n'],
      ['nul', 'gitdir: a\u0000b\n'],
      ['no-space', 'gitdir:/a/b\n'],
    ] as const) {
      const dir = await makeLinked(content, 'outer', name);
      expect(await gitEntryKind(dir)).toBe('invalid-gitfile');
      expect(await rootOf(path.join(dir))).toEqual({
        error: `${path.join(dir, '.git')} is not a valid gitfile`,
      });
    }
  });

  it('rejects a .git file larger than the bounded head', async () => {
    await makeRepo('outer');
    const long = await makeLinked(`gitdir: ${'a'.repeat(100_000)}`, 'outer', 'long');
    expect(await gitEntryKind(long)).toBe('invalid-gitfile');
    const junk = await makeLinked(`gitdir: a\n${'x'.repeat(100_000)}`, 'outer', 'junk');
    expect(await gitEntryKind(junk)).toBe('invalid-gitfile');
    const fits = await makeLinked(
      `gitdir: ${'a'.repeat(GITFILE_MAX_BYTES - 9)}\n`,
      'outer',
      'fits',
    );
    expect(await gitEntryKind(fits)).toBe('worktree');
  });

  it('skips a .git directory that is not a git dir, as git does', async () => {
    const outer = await makeRepo('outer');
    const empty = path.join(outer, 'empty');
    await mkdir(path.join(empty, '.git'), { recursive: true });
    expect(await gitEntryKind(empty)).toBe('none');
    expect(await rootOf(empty)).toEqual({ root: outer });

    const headOnly = path.join(outer, 'head-only');
    await mkdir(path.join(headOnly, '.git', 'objects'), { recursive: true });
    await writeFile(path.join(headOnly, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    expect(await rootOf(headOnly)).toEqual({ root: outer });

    const noHead = path.join(outer, 'no-head');
    await mkdir(path.join(noHead, '.git', 'objects'), { recursive: true });
    await mkdir(path.join(noHead, '.git', 'refs'), { recursive: true });
    expect(await rootOf(noHead)).toEqual({ root: outer });

    const common = path.join(outer, 'common');
    await mkdir(path.join(common, '.git'), { recursive: true });
    await writeFile(path.join(common, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    await writeFile(path.join(common, '.git', 'commondir'), '../../.git\n');
    expect(await rootOf(common)).toEqual({ root: common });

    const staleCommon = path.join(outer, 'stale-common');
    await mkdir(path.join(staleCommon, '.git'), { recursive: true });
    await writeFile(path.join(staleCommon, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    await writeFile(path.join(staleCommon, '.git', 'commondir'), '../../gone/.git\n');
    expect(await gitEntryKind(staleCommon)).toBe('none');
    expect(await rootOf(staleCommon)).toEqual({ root: outer });
  });

  it('expands ~ against the given home', async () => {
    const repo = path.join(await realpath(dirs.home), 'code', 'repo');
    await makeGitDir(path.join(repo, '.git'));
    expect(await rootOf('~/code/repo')).toEqual({ root: repo });
  });

  it('resolves a symlinked directory to its target', async () => {
    const repo = await makeRepo('repo');
    const link = path.join(base, 'link');
    await symlink(repo, link);
    expect(await rootOf(link)).toEqual({ root: repo });
    expect(await rootOf(path.join(dirs.root, 'link'))).toEqual({ root: repo });
  });

  it('reports a path outside any repository', async () => {
    const plain = path.join(base, 'plain', 'dir');
    await mkdir(plain, { recursive: true });
    const result = await rootOf(plain);
    expect(result).toHaveProperty('error');
    expect((result as { error: string }).error).toContain('is not inside a git worktree');
    expect((result as { error: string }).error).toContain(plain);
  });

  it('reports a missing path, shown with ~', async () => {
    expect(await rootOf('~/nope')).toEqual({ error: '~/nope: no such file or directory' });
    const missing = path.join(base, 'missing');
    expect(await rootOf(missing)).toEqual({ error: `${missing}: no such file or directory` });
  });
});

describe('worktreeCommonDir', () => {
  it('is the .git directory of a main worktree', async () => {
    const repo = await makeRepo('repo');
    expect(await worktreeCommonDir(repo)).toBe(path.join(repo, '.git'));
  });

  it('follows a linked worktree to the common dir through commondir', async () => {
    const repo = await makeRepo('repo');
    const admin = path.join(repo, '.git', 'worktrees', 'feature');
    await mkdir(admin, { recursive: true });
    await writeFile(path.join(admin, 'commondir'), '../..\n');
    const linked = await makeLinked('gitdir: ../repo/.git/worktrees/feature\n', 'feature');
    expect(await worktreeCommonDir(linked)).toBe(path.join(repo, '.git'));
  });

  it('is unknown when the gitdir cannot be followed', async () => {
    const broken = await makeLinked('gitdir: ../nowhere\n', 'broken');
    expect(await worktreeCommonDir(broken)).toBeNull();
    expect(await worktreeCommonDir(path.join(base, 'absent'))).toBeNull();
  });
});

describe('samePath', () => {
  it('is exact except on Windows', () => {
    expect(samePath('/a/B', '/a/B', 'linux')).toBe(true);
    expect(samePath('/a/B', '/a/b', 'linux')).toBe(false);
    expect(samePath('/a/B', '/a/b', 'darwin')).toBe(false);
    expect(samePath('C:\\Code\\Repo', 'c:\\code\\repo', 'win32')).toBe(true);
    expect(samePath('C:\\Code\\Repo', 'C:\\Code\\Other', 'win32')).toBe(false);
  });
});

const PROJECT_ID = '0123456789abcdef';

function withWorktrees(
  mainPath: string,
  rows: Array<{ id: string; path: string; missing?: boolean; isMain?: boolean }>,
  projectId = PROJECT_ID,
): ProjectListItem {
  const template = projectItem(mainPath);
  const first = template.worktrees[0];
  if (!first) throw new Error('projectItem has no worktree');
  return {
    project: { ...template.project, id: projectId },
    worktrees: rows.map((row) => ({
      ...first,
      worktree: {
        ...first.worktree,
        id: row.id,
        projectId,
        path: row.path,
        isMain: row.isMain ?? false,
        missing: row.missing ?? false,
        prunable: row.missing ?? false,
      },
    })),
  };
}

describe('findWorktree', () => {
  it('matches by path across projects and skips missing rows', () => {
    const a = withWorktrees('/r/a', [
      { id: '1111111111111111', path: '/r/a', isMain: true },
      { id: '2222222222222222', path: '/r/a-feature' },
    ]);
    const b = withWorktrees('/r/b', [{ id: '3333333333333333', path: '/r/b' }], 'aaaaaaaaaaaaaaaa');
    expect(findWorktree([a, b], '/r/a-feature', 'linux')?.item.worktree.id).toBe(
      '2222222222222222',
    );
    expect(findWorktree([a, b], '/r/b', 'linux')?.project.id).toBe('aaaaaaaaaaaaaaaa');
    expect(findWorktree([a, b], '/r/c', 'linux')).toBeNull();
    expect(findWorktree([a, b], '/R/B', 'linux')).toBeNull();
    expect(findWorktree([a, b], '/R/B', 'win32')?.item.worktree.id).toBe('3333333333333333');
  });

  it('prefers a present row over a missing one with the same path', () => {
    const stale = withWorktrees('/r/old', [
      { id: '4444444444444444', path: '/r/x', missing: true },
    ]);
    const live = withWorktrees(
      '/r/x',
      [{ id: '4444444444444444', path: '/r/x' }],
      'bbbbbbbbbbbbbbbb',
    );
    expect(findWorktree([stale, live], '/r/x', 'linux')?.project.id).toBe('bbbbbbbbbbbbbbbb');
    expect(findWorktree([stale], '/r/x', 'linux')).toBeNull();
  });
});

interface FakeDaemon {
  client: LookupClient;
  gets: number;
  posts: string[];
}

function fakeDaemon(options: {
  lists: (call: number) => ProjectListItem[];
  onAdd?: (path: string) => AddProjectResponse;
}): FakeDaemon {
  const fake: FakeDaemon = {
    gets: 0,
    posts: [],
    client: {
      listProjects: async (): Promise<ProjectsResponse> => {
        fake.gets++;
        return { projects: options.lists(fake.gets) };
      },
      addProject: async ({ path: p }): Promise<AddProjectResponse> => {
        fake.posts.push(p);
        if (!options.onAdd) throw new Error('unexpected POST');
        return options.onAdd(p);
      },
    },
  };
  return fake;
}

function clock(stepMs = 0): LookupDeps & { slept: number[] } {
  let now = Date.parse('2026-11-30T00:00:00.000Z');
  const slept: number[] = [];
  return {
    platform: 'linux',
    now: () => new Date(now),
    sleep: async (ms) => {
      slept.push(ms);
      now += stepMs;
    },
    slept,
  };
}

describe('locateWorktree', () => {
  const root = '/r/repo';
  const row = withWorktrees(root, [{ id: 'fedcba9876543210', path: root, isMain: true }]);

  it('returns a listed worktree without registering it', async () => {
    const fake = fakeDaemon({ lists: () => [row] });
    const found = await locateWorktree(fake.client, root, clock());
    expect(found.registered).toBe(false);
    expect(found.item.worktree.id).toBe('fedcba9876543210');
    expect(found.project.id).toBe(PROJECT_ID);
    expect(fake.posts).toEqual([]);
    expect(fake.gets).toBe(1);
  });

  it('registers an unknown repository and matches the POST response', async () => {
    const fake = fakeDaemon({ lists: () => [], onAdd: () => ({ project: row, created: true }) });
    const deps = clock();
    const found = await locateWorktree(fake.client, root, deps);
    expect(found.registered).toBe(true);
    expect(found.item.worktree.id).toBe('fedcba9876543210');
    expect(fake.posts).toEqual([root]);
    expect(fake.gets).toBe(1);
    expect(deps.slept).toEqual([]);
  });

  it('reports registered only when the POST created the project', async () => {
    const fake = fakeDaemon({ lists: () => [], onAdd: () => ({ project: row, created: false }) });
    const found = await locateWorktree(fake.client, root, clock());
    expect(found.registered).toBe(false);
    expect(found.item.worktree.id).toBe('fedcba9876543210');
    expect(fake.posts).toEqual([root]);

    const fresh = fakeDaemon({
      lists: (call) => (call >= 2 ? [row] : []),
      onAdd: () => ({ project: withWorktrees(root, []), created: true }),
    });
    const polled = await locateWorktree(fresh.client, root, clock());
    expect(polled.registered).toBe(true);
  });

  it('registers when the only listed match is a missing row', async () => {
    const stale = withWorktrees('/r/old', [{ id: 'fedcba9876543210', path: root, missing: true }]);
    const live = withWorktrees(
      root,
      [{ id: 'fedcba9876543210', path: root, isMain: true }],
      'cccccccccccccccc',
    );
    const fake = fakeDaemon({
      lists: () => [stale],
      onAdd: () => ({ project: live, created: true }),
    });
    const found = await locateWorktree(fake.client, root, clock());
    expect(found.registered).toBe(true);
    expect(found.project.id).toBe('cccccccccccccccc');
    expect(found.item.worktree.missing).toBe(false);
    expect(fake.posts).toEqual([root]);
  });

  it('polls the list until the worktree appears', async () => {
    const other = withWorktrees('/r/elsewhere', [{ id: '5555555555555555', path: '/r/elsewhere' }]);
    const fake = fakeDaemon({
      lists: (call) => (call >= 3 ? [row] : []),
      onAdd: () => ({ project: other, created: false }),
    });
    const deps = clock(OPEN_DISCOVERY_POLL_MS);
    const found = await locateWorktree(fake.client, root, deps);
    expect(found.registered).toBe(false);
    expect(fake.gets).toBe(3);
    expect(deps.slept).toEqual([OPEN_DISCOVERY_POLL_MS, OPEN_DISCOVERY_POLL_MS]);
  });

  it('gives up at the time limit', async () => {
    const other = withWorktrees('/r/elsewhere', [{ id: '5555555555555555', path: '/r/elsewhere' }]);
    const fake = fakeDaemon({
      lists: () => [],
      onAdd: () => ({ project: other, created: true }),
    });
    const deps = clock(2_000);
    await expect(locateWorktree(fake.client, root, deps)).rejects.toThrow(
      `registered elsewhere but the daemon does not list ${root} as a worktree`,
    );
    expect(deps.slept.length).toBe(Math.ceil(OPEN_DISCOVERY_TIMEOUT_MS / 2_000));
    expect(fake.gets).toBe(1 + deps.slept.length);
  });

  it('gives up after a bounded number of polls when the clock does not move', async () => {
    const fake = fakeDaemon({
      lists: () => [],
      onAdd: () => ({ project: withWorktrees(root, []), created: true }),
    });
    const deps = clock(0);
    await expect(locateWorktree(fake.client, root, deps)).rejects.toThrow(CliError);
    expect(deps.slept.length).toBe(OPEN_DISCOVERY_MAX_POLLS);
    expect(fake.gets).toBe(1 + OPEN_DISCOVERY_MAX_POLLS);
  });

  it('waits for a new worktree of a scanned project instead of registering it', async () => {
    const commonDir = path.join(root, '.git');
    const linkedRoot = '/r/repo-feature';
    const scanned = (rows: Array<{ id: string; path: string; isMain?: boolean }>) => {
      const item = withWorktrees(root, rows);
      return { ...item, project: { ...item.project, scanRootId: 'dddddddddddddddd' } };
    };
    const before = scanned([{ id: 'fedcba9876543210', path: root, isMain: true }]);
    const after = scanned([
      { id: 'fedcba9876543210', path: root, isMain: true },
      { id: '6666666666666666', path: linkedRoot },
    ]);
    const fake = fakeDaemon({ lists: (call) => (call >= 3 ? [after] : [before]) });
    const deps = clock(OPEN_DISCOVERY_POLL_MS);
    const found = await locateWorktree(fake.client, linkedRoot, deps, commonDir);
    expect(found.item.worktree.id).toBe('6666666666666666');
    expect(found.registered).toBe(false);
    expect(fake.posts).toEqual([]);

    const never = fakeDaemon({ lists: () => [before] });
    await expect(locateWorktree(never.client, linkedRoot, clock(2_000), commonDir)).rejects.toThrow(
      /came from a folder scan, so open does not register it on its own/,
    );
    expect(never.posts).toEqual([]);
  });

  it('registers a new worktree of an explicitly added project at once', async () => {
    const linkedRoot = '/r/repo-feature';
    const listed = withWorktrees(root, [
      { id: 'fedcba9876543210', path: root, isMain: true },
      { id: '6666666666666666', path: linkedRoot },
    ]);
    const fake = fakeDaemon({
      lists: () => [row],
      onAdd: () => ({ project: listed, created: false }),
    });
    const deps = clock();
    const found = await locateWorktree(fake.client, linkedRoot, deps, path.join(root, '.git'));
    expect(found.item.worktree.id).toBe('6666666666666666');
    expect(fake.posts).toEqual([linkedRoot]);
    expect(deps.slept).toEqual([]);
  });

  it('turns API errors into one-line CLI errors', async () => {
    const fake = fakeDaemon({
      lists: () => [],
      onAdd: () => {
        throw new ApiClientError('not_a_repository', 'no repo\nhere', 400);
      },
    });
    const error = await locateWorktree(fake.client, root, clock()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CliError);
    expect((error as CliError).message).toBe('not a git repository');

    const failing = fakeDaemon({
      lists: () => {
        throw new ApiClientError('internal', 'boom\nsecond line', 500);
      },
    });
    const second = await locateWorktree(failing.client, root, clock()).catch((e: unknown) => e);
    expect(second).toBeInstanceOf(CliError);
    expect((second as CliError).message).toBe('boom\\u000asecond line');
  });
});
