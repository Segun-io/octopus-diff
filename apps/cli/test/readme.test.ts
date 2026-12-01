import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { helpText } from '../src/cli.js';
import { parseConfig } from '../src/config.js';
import { OPEN_SCOPES } from '../src/urls.js';

const readmePath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../README.md');

describe('README stays accurate', () => {
  it('has a config example that the schema accepts', async () => {
    const readme = await readFile(readmePath, 'utf8');
    const block = /```jsonc\n([\s\S]*?)```/.exec(readme)?.[1];
    expect(block).toBeDefined();
    const json = (block ?? '').replace(/\s+\/\/.*$/gm, '');
    expect(() => parseConfig(JSON.parse(json), '/c/config.json', '/h')).not.toThrow();
  });

  it.each(['serve', 'open'])('documents every %s option that the CLI accepts', async (command) => {
    const readme = await readFile(readmePath, 'utf8');
    const help = helpText(command);
    expect(help).toBeDefined();
    const options = [...(help ?? '').matchAll(/--([a-z-]+)/g)].map((m) => m[1]);
    for (const option of new Set(options)) expect(readme).toContain(`--${option}`);
  });

  it('lists every open scope in the commands table', async () => {
    const readme = await readFile(readmePath, 'utf8');
    const row = readme.split('\n').find((line) => line.startsWith('| `open [path]` |'));
    expect(row).toBeDefined();
    for (const scope of OPEN_SCOPES) expect(row).toContain(scope);
    expect(row).not.toContain('commit');
  });
});
