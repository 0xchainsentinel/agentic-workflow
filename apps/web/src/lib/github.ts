import { isLocalRepo } from '@control-room/shared';
import { useResource } from './live';

export interface SettingsResponse {
  telegramBotToken: string;
  telegramChatId: string;
  appUrl: string;
  github: { mode: 'live' | 'fake'; tokenConfigured: boolean };
  providerOverride: string;
  telegram: { enabled: boolean };
}

/**
 * Links to GitHub, only in live mode (the offline fake has no web pages) and never for
 * local-folder projects (their issues and PRs exist only in Control Room).
 */
export function useGitHubLinks(repo: string) {
  const { data } = useResource<SettingsResponse>('/api/settings');
  const live = data?.github.mode === 'live' && !isLocalRepo(repo);
  return {
    live,
    issue: (n: number) => (live ? `https://github.com/${repo}/issues/${n}` : null),
    pr: (n: number, url: string | null) => (live ? (url ?? `https://github.com/${repo}/pull/${n}`) : null),
    repo: () => (live ? `https://github.com/${repo}` : null),
  };
}
