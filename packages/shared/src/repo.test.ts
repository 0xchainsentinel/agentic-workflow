import { describe, expect, it } from 'vitest';
import { isLocalRepo, repoName, repoSource } from './repo';

describe('repo helpers', () => {
  it('tells GitHub repos from local folders', () => {
    expect(repoSource('me/app')).toBe('github');
    expect(repoSource('/home/me/app')).toBe('local');
    expect(isLocalRepo('C:\\code\\app')).toBe(true);
    expect(isLocalRepo('relative/path')).toBe(false);
  });

  it('names repos by their last segment', () => {
    expect(repoName('me/app')).toBe('app');
    expect(repoName('/home/me/my-game/')).toBe('my-game');
    expect(repoName('C:\\code\\tool')).toBe('tool');
  });
});
