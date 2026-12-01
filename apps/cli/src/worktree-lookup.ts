import { constants } from 'node:fs';
import { lstat, open, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  type ApiClient,
  ApiClientError,
  type Project,
  type ProjectListItem,
  type WorktreeListItem,
} from '@octopus-diff/contracts';
import { describeApiError } from './commands/daemon-client.js';
import type { CliDeps } from './deps.js';
import { CliError } from './errors.js';
import { resolveUserPath, tildify } from './paths.js';
import { oneLine } from './terminal.js';

export const GITFILE_MAX_BYTES = 4096;
export const OPEN_DISCOVERY_POLL_MS = 250;
export const OPEN_DISCOVERY_TIMEOUT_MS = 5_000;
export const OPEN_DISCOVERY_MAX_POLLS = 20;

const GITDIR_PREFIX = 'gitdir: ';

export type WorktreeRootResult = { root: string } | { error: string };
export type GitEntryKind = 'worktree' | 'none' | 'invalid-gitfile' | 'unreadable';

export interface WorktreeMatch {
  project: Project;
  item: WorktreeListItem;
}

export interface LocatedWorktree extends WorktreeMatch {
  registered: boolean;
}

export type LookupClient = Pick<ApiClient, 'listProjects' | 'addProject'>;
export type LookupDeps = Pick<CliDeps, 'platform' | 'now' | 'sleep'>;

function errnoCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

function isAbsent(error: unknown): boolean {
  const code = errnoCode(error);
  return code === 'ENOENT' || code === 'ENOTDIR';
}

async function readBoundedHead(file: string): Promise<string | null> {
  let handle: Awaited<ReturnType<typeof open>>;
  try {
    handle = await open(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  } catch {
    return null;
  }
  try {
    if (!(await handle.stat()).isFile()) return null;
    const buffer = Buffer.alloc(GITFILE_MAX_BYTES + 1);
    const { bytesRead } = await handle.read(buffer, 0, GITFILE_MAX_BYTES + 1, 0);
    if (bytesRead > GITFILE_MAX_BYTES) return null;
    return buffer.subarray(0, bytesRead).toString('utf8');
  } catch {
    return null;
  } finally {
    await handle.close().catch(() => {});
  }
}

function singleLine(text: string): string | null {
  const line = text.replace(/[\r\n]+$/, '');
  return line.length > 0 && !line.includes('\n') && !line.includes('\u0000') ? line : null;
}

function gitdirTarget(text: string): string | null {
  return text.startsWith(GITDIR_PREFIX) ? singleLine(text.slice(GITDIR_PREFIX.length)) : null;
}

async function hasEntry(file: string, kind: 'file' | 'directory'): Promise<boolean> {
  try {
    const info = await stat(file);
    return kind === 'file' ? info.isFile() : info.isDirectory();
  } catch {
    return false;
  }
}

async function commonDirOf(gitDir: string): Promise<string | null> {
  const file = path.join(gitDir, 'commondir');
  if (!(await hasEntry(file, 'file'))) return gitDir;
  const text = await readBoundedHead(file);
  const target = text === null ? null : singleLine(text);
  return target === null ? null : path.resolve(gitDir, target);
}

async function looksLikeGitDir(gitDir: string): Promise<boolean> {
  if (!(await hasEntry(path.join(gitDir, 'HEAD'), 'file'))) return false;
  const common = await commonDirOf(gitDir);
  return (
    common !== null &&
    (await hasEntry(path.join(common, 'objects'), 'directory')) &&
    (await hasEntry(path.join(common, 'refs'), 'directory'))
  );
}

export async function gitEntryKind(dir: string): Promise<GitEntryKind> {
  const entry = path.join(dir, '.git');
  let info: Awaited<ReturnType<typeof lstat>>;
  try {
    info = await lstat(entry);
  } catch (error) {
    return isAbsent(error) ? 'none' : 'unreadable';
  }
  if (info.isSymbolicLink()) {
    try {
      info = await stat(entry);
    } catch {
      return 'unreadable';
    }
  }
  if (info.isDirectory()) return (await looksLikeGitDir(entry)) ? 'worktree' : 'none';
  if (!info.isFile()) return 'none';
  const text = await readBoundedHead(entry);
  return text !== null && gitdirTarget(text) !== null ? 'worktree' : 'invalid-gitfile';
}

export async function worktreeCommonDir(root: string): Promise<string | null> {
  const entry = path.join(root, '.git');
  try {
    let gitDir = entry;
    if ((await stat(entry)).isFile()) {
      const text = await readBoundedHead(entry);
      const target = text === null ? null : gitdirTarget(text);
      if (target === null) return null;
      gitDir = path.resolve(root, target);
    }
    const common = await commonDirOf(gitDir);
    return common === null ? null : await realpath(common);
  } catch {
    return null;
  }
}

export async function resolveWorktreeRoot(
  input: string,
  cwd: string,
  home: string,
): Promise<WorktreeRootResult> {
  const absolute = resolveUserPath(input, cwd, home);
  const show = oneLine(tildify(absolute, home));
  let start: string;
  try {
    start = await realpath(absolute);
  } catch (error) {
    const code = errnoCode(error);
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return { error: `${show}: no such file or directory` };
    }
    return { error: `${show}: cannot be read (${code ?? 'unknown error'})` };
  }
  let dir = start;
  try {
    if (!(await stat(start)).isDirectory()) dir = path.dirname(start);
  } catch (error) {
    return { error: `${show}: cannot be read (${errnoCode(error) ?? 'unknown error'})` };
  }
  for (;;) {
    const kind = await gitEntryKind(dir);
    if (kind === 'invalid-gitfile') {
      return { error: `${oneLine(tildify(path.join(dir, '.git'), home))} is not a valid gitfile` };
    }
    if (kind === 'unreadable') {
      return {
        error: `${oneLine(tildify(path.join(dir, '.git'), home))} exists but cannot be read`,
      };
    }
    if (kind === 'worktree') {
      try {
        return { root: await realpath(dir) };
      } catch {
        return { root: dir };
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return { error: `${show} is not inside a git worktree (no .git in it or any parent)` };
    }
    dir = parent;
  }
}

export function samePath(a: string, b: string, platform: NodeJS.Platform): boolean {
  return platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

export function findWorktree(
  projects: readonly ProjectListItem[],
  root: string,
  platform: NodeJS.Platform,
): WorktreeMatch | null {
  for (const entry of projects) {
    for (const item of entry.worktrees) {
      if (!item.worktree.missing && samePath(item.worktree.path, root, platform)) {
        return { project: entry.project, item };
      }
    }
  }
  return null;
}

function apiFailure(error: unknown): unknown {
  return error instanceof ApiClientError ? new CliError(oneLine(describeApiError(error))) : error;
}

async function listMatch(
  client: LookupClient,
  root: string,
  platform: NodeJS.Platform,
): Promise<WorktreeMatch | null> {
  const { projects } = await client.listProjects();
  return findWorktree(projects, root, platform);
}

async function pollForWorktree(
  client: LookupClient,
  root: string,
  deps: LookupDeps,
): Promise<WorktreeMatch | null> {
  const deadline = deps.now().getTime() + OPEN_DISCOVERY_TIMEOUT_MS;
  for (let poll = 0; poll < OPEN_DISCOVERY_MAX_POLLS; poll++) {
    await deps.sleep(OPEN_DISCOVERY_POLL_MS);
    const listed = await listMatch(client, root, deps.platform);
    if (listed) return listed;
    if (deps.now().getTime() >= deadline) break;
  }
  return null;
}

export async function locateWorktree(
  client: LookupClient,
  root: string,
  deps: LookupDeps,
  commonDir: string | null = null,
): Promise<LocatedWorktree> {
  try {
    const { projects } = await client.listProjects();
    const known = findWorktree(projects, root, deps.platform);
    if (known) return { ...known, registered: false };
    const owner =
      commonDir === null
        ? undefined
        : projects.find((entry) => samePath(entry.project.commonDir, commonDir, deps.platform));
    if (owner && owner.project.scanRootId !== null) {
      const listed = await pollForWorktree(client, root, deps);
      if (listed) return { ...listed, registered: false };
      throw new CliError(
        `the daemon does not list ${oneLine(root)} yet; ${oneLine(owner.project.name)} came from ` +
          'a folder scan, so open does not register it on its own. Try again in a moment, or run ' +
          '`octopus-diff add <path>` to register it',
      );
    }
    const added = await client.addProject({ path: root });
    const registered = added.created;
    const direct = findWorktree([added.project], root, deps.platform);
    if (direct) return { ...direct, registered };
    const listed = await pollForWorktree(client, root, deps);
    if (listed) return { ...listed, registered };
    const name = oneLine(added.project.project.name);
    throw new CliError(
      `${registered ? `registered ${name}` : `${name} is already registered`} but the daemon ` +
        `does not list ${oneLine(root)} as a worktree`,
    );
  } catch (error) {
    throw apiFailure(error);
  }
}
