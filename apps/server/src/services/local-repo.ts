import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { git } from '../lib/git';

/** A local-folder problem the user can fix; `code` lets the UI offer a fix (e.g. init). */
export class LocalRepoError extends Error {
  readonly statusCode = 400;
  constructor(
    message: string,
    readonly code: 'not_found' | 'not_a_directory' | 'not_a_repo' | 'no_commits' | 'no_branch' | 'nested',
  ) {
    super(message);
  }
}

/** `~/x` → home; resolves `..` and trailing slashes. Callers check the result is absolute first. */
export function normalizeLocalPath(input: string): string {
  const expanded = input === '~' || input.startsWith('~/') ? path.join(os.homedir(), input.slice(1)) : input;
  return path.resolve(expanded);
}

const realpath = (p: string) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
};

async function branchExists(dir: string, branch: string) {
  return git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`], dir).then(
    () => true,
    () => false,
  );
}

/**
 * Checks that `input` is a git repository on this machine with at least one commit and the
 * base branch, so agents can clone it. With `initGit`, a plain folder (or a repository with no
 * commits yet) gets `git init` and an initial commit of its current files first.
 * Returns the normalized path and the base branch (default: the checked-out branch, else main).
 */
export async function prepareLocalRepo(
  input: string,
  opts: { baseBranch?: string; initGit?: boolean } = {},
): Promise<{ repo: string; baseBranch: string }> {
  const dir = normalizeLocalPath(input);
  if (!fs.existsSync(dir)) throw new LocalRepoError(`${dir} does not exist`, 'not_found');
  if (!fs.statSync(dir).isDirectory()) throw new LocalRepoError(`${dir} is not a folder`, 'not_a_directory');
  if (opts.baseBranch !== undefined) {
    await git(['check-ref-format', '--branch', opts.baseBranch]).catch(() => {
      throw new LocalRepoError(`"${opts.baseBranch}" is not a valid branch name`, 'no_branch');
    });
  }

  const bare = await git(['rev-parse', '--is-bare-repository'], dir).catch(() => null);
  let isRepo = bare !== null;
  if (bare === 'false') {
    const top = await git(['rev-parse', '--show-toplevel'], dir);
    if (realpath(top) !== realpath(dir)) {
      // A plain folder inside another repository: only a repository of its own can be cloned.
      if (!opts.initGit) {
        throw new LocalRepoError(
          `${dir} is inside the git repository ${top}; choose ${top} itself, or let Control Room initialize a repository here`,
          'nested',
        );
      }
      isRepo = false;
    }
  }
  const hasCommits = isRepo && (await git(['for-each-ref', '--count=1', 'refs/heads'], dir)) !== '';

  if (!hasCommits) {
    if (!opts.initGit) {
      throw isRepo
        ? new LocalRepoError(
            `${dir} is a git repository with no commits yet. Commit your files first, or let Control Room make an initial commit.`,
            'no_commits',
          )
        : new LocalRepoError(
            `${dir} is not a git repository. Run "git init" and commit your files, or let Control Room initialize it.`,
            'not_a_repo',
          );
    }
    if (bare === 'true') throw new LocalRepoError(`${dir} is an empty bare repository`, 'no_commits');
    if (!isRepo) await git(['init', '--quiet', `--initial-branch=${opts.baseBranch ?? 'main'}`, dir]);
    await git(['add', '-A'], dir);
    await git(['commit', '--quiet', '--allow-empty', '-m', 'Initial commit'], dir);
  }

  const current = await git(['symbolic-ref', '--quiet', '--short', 'HEAD'], dir).catch(() => '');
  const candidates = opts.baseBranch ? [opts.baseBranch] : [current, 'main', 'master'].filter(Boolean);
  for (const branch of candidates) {
    if (await branchExists(dir, branch)) return { repo: dir, baseBranch: branch };
  }
  const branches = (await git(['for-each-ref', '--format=%(refname:short)', 'refs/heads'], dir))
    .split('\n')
    .filter(Boolean);
  throw new LocalRepoError(
    `Branch "${candidates[0] ?? 'main'}" doesn't exist in ${dir}. Branches: ${branches.slice(0, 10).join(', ')}`,
    'no_branch',
  );
}

export interface DirListing {
  path: string;
  parent: string | null;
  home: string;
  isGitRepo: boolean;
  entries: { name: string; path: string; isGitRepo: boolean }[];
}

const isGitRepo = (dir: string) => fs.existsSync(path.join(dir, '.git'));

/** Folder names in `input` (default: home), for the folder picker. Read-only; skips dotfiles. */
export function listDirs(input?: string, max = 1000): DirListing {
  const home = os.homedir();
  const dir = input ? normalizeLocalPath(input) : home;
  const entries: DirListing['entries'] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    let isDir = e.isDirectory();
    if (e.isSymbolicLink()) {
      try {
        isDir = fs.statSync(full).isDirectory();
      } catch {
        isDir = false;
      }
    }
    if (isDir) entries.push({ name: e.name, path: full, isGitRepo: isGitRepo(full) });
  }
  entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
  const parent = path.dirname(dir);
  return {
    path: dir,
    parent: parent === dir ? null : parent,
    home,
    isGitRepo: isGitRepo(dir),
    entries: entries.slice(0, max),
  };
}
