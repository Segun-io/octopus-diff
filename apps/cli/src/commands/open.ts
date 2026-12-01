import { APP_NAME } from '@octopus-diff/contracts';
import type { OpenFlags } from '../args.js';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT_OK } from '../errors.js';
import { tildify } from '../paths.js';
import { detectWsl } from '../platform.js';
import { loadContext } from '../settings.js';
import { oneLine } from '../terminal.js';
import { withAuthFragment, worktreeUrlFor } from '../urls.js';
import { locateWorktree, resolveWorktreeRoot, worktreeCommonDir } from '../worktree-lookup.js';
import { connectToDaemon } from './daemon-client.js';

export async function runOpen(flags: OpenFlags, deps: CliDeps): Promise<number> {
  const { paths, loaded } = await loadContext(flags, { env: deps.env, cwd: deps.cwd });
  const out = (line: string) => deps.stdout.write(`${line}\n`);
  const err = (line: string) => deps.stderr.write(`${line}\n`);
  const show = (p: string) => oneLine(tildify(p, paths.home));

  const resolved = await resolveWorktreeRoot(flags.path ?? '.', deps.cwd, paths.home);
  if ('error' in resolved) throw new CliError(resolved.error);
  const { root } = resolved;

  const commonDir = await worktreeCommonDir(root);

  const conn = await connectToDaemon(flags, loaded.config, paths.stateDir, deps);
  const { project, item, registered } = await locateWorktree(conn.client, root, deps, commonDir);
  if (registered) err(`registered: ${oneLine(project.name)} ${show(root)}`);

  const url = worktreeUrlFor(conn.baseUrl, item.worktree.id, flags.scope);
  if (flags.print) {
    out(url);
    return EXIT_OK;
  }

  const branch = oneLine(item.worktree.branch ?? 'detached');
  out(`opening ${oneLine(project.name)} · ${branch} (${show(root)}) at ${url}`);
  const wsl = detectWsl(deps.platform, deps.env, deps.readText);
  try {
    await deps.openUrl(withAuthFragment(url, conn.token), wsl.wsl, paths.stateDir);
  } catch {
    err(
      `warning: could not open a browser; open ${url} in a browser signed in to this daemon ` +
        `(\`${APP_NAME} status --open\` signs one in)`,
    );
  }
  return EXIT_OK;
}
