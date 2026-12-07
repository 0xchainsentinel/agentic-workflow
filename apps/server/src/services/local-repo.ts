import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { INIT_FIXES, type LocalDirListing, type LocalRepoProblem } from '@control-room/shared';
import { git } from '../lib/git';

/** A local-folder problem the user can fix; `code` lets the UI offer a fix (e.g. init). */
export class LocalRepoError extends Error {
  readonly statusCode = 400;
  constructor(
    message: string,
    readonly code: LocalRepoProblem,
  ) {
    super(message);
  }
}

/** `~/x` → home; resolves `..` and trailing slashes. Callers check the input is absolute first. */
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

const ok = (p: Promise<unknown>) =>
  p.then(
    () => true,
    () => false,
  );

/**
 * Checks, without changing anything, that `input` is the top of a git repository on this
 * machine with at least one commit and the base branch, so agents can clone it.
 * The base branch defaults to main, then master, then the checked-out branch.
 */
export async function checkLocalRepo(
  input: string,
  baseBranch?: string,
): Promise<{ repo: string; baseBranch: string }> {
  const dir = normalizeLocalPath(input);
  if (!fs.existsSync(dir)) throw new LocalRepoError(`${dir} does not exist`, 'not_found');
  if (!fs.statSync(dir).isDirectory()) throw new LocalRepoError(`${dir} is not a folder`, 'not_a_directory');
  if (baseBranch !== undefined && !(await ok(git(['check-ref-format', '--branch', baseBranch])))) {
    throw new LocalRepoError(`"${baseBranch}" is not a valid branch name`, 'no_branch');
  }

  const bare = await git(['rev-parse', '--is-bare-repository'], dir).catch(() => null);
  if (bare === null) {
    throw new LocalRepoError(
      `${dir} is not a git repository. Run "git init" and commit your files, or let Control Room initialize it.`,
      'not_a_repo',
    );
  }
  if (bare === 'false') {
    const top = await git(['rev-parse', '--show-toplevel'], dir);
    if (realpath(top) !== realpath(dir)) {
      throw new LocalRepoError(
        `${dir} is inside the git repository ${top}; choose ${top} itself, or let Control Room initialize a repository here`,
        'nested',
      );
    }
  }
  if ((await git(['for-each-ref', '--count=1', 'refs/heads'], dir)) === '') {
    throw new LocalRepoError(
      `${dir} is a git repository with no commits yet. Commit your files first, or let Control Room make an initial commit.`,
      'no_commits',
    );
  }

  const current = await git(['symbolic-ref', '--quiet', '--short', 'HEAD'], dir).catch(() => '');
  const candidates = baseBranch ? [baseBranch] : ['main', 'master', current].filter(Boolean);
  for (const branch of candidates) {
    if (await ok(git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`], dir)))
      return { repo: dir, baseBranch: branch };
  }
  const branches = (await git(['for-each-ref', '--format=%(refname:short)', 'refs/heads'], dir))
    .split('\n')
    .filter(Boolean);
  throw new LocalRepoError(
    `Branch "${candidates[0] ?? 'main'}" doesn't exist in ${dir}. Branches: ${branches.slice(0, 10).join(', ')}`,
    'no_branch',
  );
}

/**
 * checkLocalRepo, but with `initGit` a plain folder gets `git init` and a repository with no
 * commits gets an initial commit of the folder's current files (respecting .gitignore).
 */
export async function prepareLocalRepo(
  input: string,
  opts: { baseBranch?: string; initGit?: boolean } = {},
): Promise<{ repo: string; baseBranch: string }> {
  try {
    return await checkLocalRepo(input, opts.baseBranch);
  } catch (e) {
    if (!opts.initGit || !(e instanceof LocalRepoError) || !INIT_FIXES.includes(e.code)) throw e;
    const dir = normalizeLocalPath(input);
    if (e.code !== 'no_commits') {
      await git(['init', '--quiet', `--initial-branch=${opts.baseBranch ?? 'main'}`, dir]);
    } else if ((await git(['rev-parse', '--is-bare-repository'], dir)) === 'true') {
      throw e;
    }
    await git(['add', '-A'], dir);
    await git(['commit', '--quiet', '--allow-empty', '-m', 'Initial commit'], dir);
    return checkLocalRepo(input, opts.baseBranch);
  }
}

const isGitRepo = (dir: string) => fs.existsSync(path.join(dir, '.git'));

/** Folder names in `input` (default: home), for the folder picker. Read-only; skips dotfiles. */
export function listDirs(input?: string, max = 1000): LocalDirListing {
  const home = os.homedir();
  const dir = input ? normalizeLocalPath(input) : home;
  const entries: LocalDirListing['entries'] = [];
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
