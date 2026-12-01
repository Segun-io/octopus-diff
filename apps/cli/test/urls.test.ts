import {
  AUTH_FRAGMENT_PARAM,
  SCOPE_KINDS,
  type ScopeQueryFields,
  scopeFromQueryFields,
} from '@octopus-diff/contracts';
import { describe, expect, it } from 'vitest';
import { browserOpenCommands } from '../src/open-browser.js';
import {
  isOpenScope,
  OPEN_SCOPES,
  type OpenScope,
  withAuthFragment,
  worktreeUrlFor,
} from '../src/urls.js';

const BASE = 'http://127.0.0.1:7428';
const ID = 'fedcba9876543210';

function queryOf(url: string): Record<string, string> {
  return Object.fromEntries(new URL(url).searchParams);
}

function scopeOf(url: string) {
  return scopeFromQueryFields(queryOf(url) as unknown as ScopeQueryFields);
}

describe('open scopes', () => {
  it('are the scope kinds the web can open without a commit', () => {
    expect([...OPEN_SCOPES].sort()).toEqual(SCOPE_KINDS.filter((k) => k !== 'commit').sort());
    expect(OPEN_SCOPES[0]).toBe('review');
  });

  it('recognises only those kinds', () => {
    for (const scope of OPEN_SCOPES) expect(isOpenScope(scope)).toBe(true);
    for (const value of ['commit', 'Review', '', 'all', ' working']) {
      expect(isOpenScope(value)).toBe(false);
    }
  });
});

describe('worktreeUrlFor', () => {
  it('builds a token-free deep link for every scope', () => {
    const expected: Record<OpenScope, string> = {
      review: `${BASE}/?worktree=${ID}&scope=review`,
      working: `${BASE}/?worktree=${ID}&scope=working`,
      staged: `${BASE}/?worktree=${ID}&scope=staged`,
      unstaged: `${BASE}/?worktree=${ID}&scope=unstaged`,
      branch: `${BASE}/?worktree=${ID}&scope=branch&working=1`,
    };
    for (const scope of OPEN_SCOPES) {
      const url = worktreeUrlFor(BASE, ID, scope);
      expect(url).toBe(expected[scope]);
      expect(url).not.toContain('#');
      expect(url).not.toContain(AUTH_FRAGMENT_PARAM);
    }
  });

  it('parses back to the scope the web would show', () => {
    expect(scopeOf(worktreeUrlFor(BASE, ID, 'review'))).toEqual({ kind: 'review' });
    expect(scopeOf(worktreeUrlFor(BASE, ID, 'branch'))).toEqual({
      kind: 'branch',
      includeWorking: true,
    });
    expect(scopeOf(worktreeUrlFor(BASE, ID, 'unstaged'))).toEqual({ kind: 'unstaged' });
    expect(queryOf(worktreeUrlFor(BASE, ID, 'staged'))).toEqual({ worktree: ID, scope: 'staged' });
  });

  it('drops trailing slashes from the base', () => {
    expect(worktreeUrlFor(`${BASE}/`, ID, 'review')).toBe(`${BASE}/?worktree=${ID}&scope=review`);
    expect(worktreeUrlFor(`${BASE}///`, ID, 'working')).toBe(
      `${BASE}/?worktree=${ID}&scope=working`,
    );
  });

  it('keeps an IPv6 host and encodes the id', () => {
    expect(worktreeUrlFor('http://[::1]:7428', ID, 'review')).toBe(
      `http://[::1]:7428/?worktree=${ID}&scope=review`,
    );
    const odd = 'a b&c=d#e/f?g';
    const url = worktreeUrlFor(BASE, odd, 'review');
    expect(url).not.toContain('#');
    expect(queryOf(url)).toEqual({ worktree: odd, scope: 'review' });
  });
});

describe('withAuthFragment', () => {
  it('appends the token as a fragment after the query', () => {
    const url = withAuthFragment(worktreeUrlFor(BASE, ID, 'review'), 'secret-token');
    expect(url).toBe(`${BASE}/?worktree=${ID}&scope=review#${AUTH_FRAGMENT_PARAM}=secret-token`);
    const parsed = new URL(url);
    expect(parsed.search).toBe(`?worktree=${ID}&scope=review`);
    expect(parsed.searchParams.has(AUTH_FRAGMENT_PARAM)).toBe(false);
  });

  it('encodes the token', () => {
    const url = withAuthFragment(`${BASE}/?worktree=${ID}`, 'a/b+c d#e&f');
    expect(url).toBe(`${BASE}/?worktree=${ID}#${AUTH_FRAGMENT_PARAM}=a%2Fb%2Bc%20d%23e%26f`);
    const hash = new URLSearchParams(new URL(url).hash.slice(1));
    expect(hash.get(AUTH_FRAGMENT_PARAM)).toBe('a/b+c d#e&f');
  });

  it('gives a URL the browser opener accepts', () => {
    for (const scope of OPEN_SCOPES) {
      const url = withAuthFragment(worktreeUrlFor(BASE, ID, scope), 'Zm9v-YmFy_0123456789abcdef');
      expect(() => browserOpenCommands(url, '/state/launcher.html', 'linux', false)).not.toThrow();
    }
  });
});
