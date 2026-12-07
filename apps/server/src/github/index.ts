import type { Config } from '../config';
import { FakeGitHub } from './fake';
import { OctokitGitHub } from './octokit';
import type { GitHubClient } from './types';

export function createGitHub(config: Config): GitHubClient {
  if (config.GITHUB_MODE === 'fake') return new FakeGitHub(config.dataDir);
  if (config.GITHUB_TOKEN) return new OctokitGitHub(config.GITHUB_TOKEN);
  // Let the app start without a token; every GitHub call explains what's missing.
  return new Proxy({ mode: 'live' } as GitHubClient, {
    get(target, prop) {
      if (prop === 'mode') return target.mode;
      if (prop === 'then') return undefined;
      return async () => {
        throw new Error(
          'GITHUB_TOKEN is not set. Add it to .env (or use GITHUB_MODE=fake for a local demo).',
        );
      };
    },
  });
}

export { FakeGitHub } from './fake';
export { Tracker, issueBody } from './tracker';
export type { GitHubClient, PrFile, IssueRef } from './types';
