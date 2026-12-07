/**
 * A project's `repo` is either a GitHub "owner/name" or an absolute path to a git repository
 * on the server machine ("local folder" mode). The source is derived from the value, so it can
 * never disagree with it.
 */
export type RepoSource = 'github' | 'local';

/** Absolute POSIX path (`/home/me/app`) or Windows drive path (`C:\code\app`). */
export function isLocalRepo(repo: string): boolean {
  return repo.startsWith('/') || /^[A-Za-z]:[\\/]/.test(repo);
}

export function repoSource(repo: string): RepoSource {
  return isLocalRepo(repo) ? 'local' : 'github';
}

/** Short display name: "name" for owner/name, the folder name for a local path. */
export function repoName(repo: string): string {
  const parts = repo.split(/[\\/]+/).filter(Boolean);
  return parts.at(-1) ?? repo;
}

/** Why a folder can't be used as a project repository yet. */
export type LocalRepoProblem =
  'not_found' | 'not_a_directory' | 'not_a_repo' | 'no_commits' | 'nested' | 'no_branch';

/** Problems `initGit: true` fixes (git init and/or an initial commit). */
export const INIT_FIXES: readonly LocalRepoProblem[] = ['not_a_repo', 'no_commits', 'nested'];

/** GET /api/local/check?path= */
export type LocalRepoCheck =
  { ok: true; repo: string; baseBranch: string } | { ok: false; code: LocalRepoProblem; error: string };

/** GET /api/local/dirs?path= — folder names only, for the folder picker. */
export interface LocalDirListing {
  path: string;
  parent: string | null;
  home: string;
  isGitRepo: boolean;
  entries: { name: string; path: string; isGitRepo: boolean }[];
}
