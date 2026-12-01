import type { CliDeps } from '../deps.js';
import { errorMessage } from '../errors.js';

export async function openOrWarn(
  url: string,
  isWsl: boolean,
  deps: CliDeps,
  err: (line: string) => void,
  stateDir: string,
): Promise<void> {
  try {
    await deps.openUrl(url, isWsl, stateDir);
  } catch (error) {
    err(`warning: ${errorMessage(error)}`);
  }
}
