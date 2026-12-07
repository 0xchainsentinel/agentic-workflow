import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { git } from '../lib/git';
import { JsonTrackedGitHub } from './tracked';
import { MergeBlockedError } from './types';

/** Worktree (main or linked) of `dir` that has `branch` checked out, if any. */
export async function checkedOutAt(dir: string, branch: string): Promise<string | null> {
  const out = await git(['worktree', 'list', '--porcelain'], dir);
  for (const block of out.split('\n\n')) {
    const lines = block.split('\n');
    const wt = lines.find((l) => l.startsWith('worktree '))?.slice('worktree '.length);
    if (wt && lines.includes(`branch refs/heads/${branch}`)) return wt;
  }
  return null;
}

/**
 * "Local folder" projects: the user's own git repository on this machine plays the part of
 * GitHub. Issues and PRs are tracked in JSON under DATA_DIR/local-repos (keyed by a hash of
 * the path); task branches are pushed into the user's repository and merges squash into its
 * base branch.
 *
 * git refuses to push to the branch a non-bare repository has checked out, and we must never
 * touch the user's uncommitted work, so a merge publishes like this:
 * - base not checked out anywhere: a normal (fast-forward only) push updates it;
 * - base checked out and the working tree has no tracked changes: `git merge --ff-only` there;
 * - base checked out with uncommitted changes: the merge fails with a clear message (the merge
 *   gate asks the user to commit or stash and then merge), and nothing in the user's
 *   repository changes.
 */
export class LocalGitHub extends JsonTrackedGitHub {
  readonly mode = 'local' as const;
  private root: string;
  private mergeLocks = new Map<string, Promise<unknown>>();

  constructor(dataDir: string) {
    super();
    this.root = path.join(dataDir, 'local-repos');
  }

  protected gitDir(repo: string) {
    return repo;
  }

  protected stateFile(repo: string) {
    const key = crypto.createHash('sha256').update(path.resolve(repo)).digest('hex').slice(0, 16);
    return path.join(this.root, `${key}.json`);
  }

  protected link(repo: string, kind: 'issues' | 'pull', n: number) {
    return `${pathToFileURL(repo).href}#${kind}/${n}`;
  }

  async cloneUrl(repo: string) {
    return repo;
  }

  async getRepo(repo: string) {
    const head = await git(['symbolic-ref', '--quiet', '--short', 'HEAD'], repo).catch(() => '');
    return { defaultBranch: head || 'main', url: pathToFileURL(repo).href };
  }

  async getChecks() {
    return { state: 'none' as const, summary: 'No CI checks (local folder)' };
  }

  /** One merge at a time per repository. */
  override async mergePullRequest(repo: string, n: number, title: string) {
    const prev = this.mergeLocks.get(repo) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(() => super.mergePullRequest(repo, n, title));
    this.mergeLocks.set(
      repo,
      run.catch(() => undefined),
    );
    const result = await run;
    if (result.merged) {
      // The work is on the base branch now; drop the task branch unless someone has it checked out.
      const head = this.issue(repo, n).i.pr!.head;
      if (!(await checkedOutAt(repo, head).catch(() => 'unknown')))
        await git(['branch', '--quiet', '-D', head], repo).catch(() => undefined);
    }
    return result;
  }

  protected async publishMerge(repo: string, clone: string, base: string, pr: number) {
    const worktree = await checkedOutAt(repo, base);
    if (!worktree) {
      // Not checked out: a plain push. Without --force it is refused unless it fast-forwards.
      await git(['push', '--quiet', 'origin', `HEAD:refs/heads/${base}`], clone);
      return;
    }
    const dirty = await git(['status', '--porcelain', '--untracked-files=no'], worktree);
    if (dirty)
      throw new MergeBlockedError(`${worktree} has uncommitted changes on ${base}; commit or stash them`);
    // Bring the commit into the user's repository under a private ref, then fast-forward.
    // `merge --ff-only` never overwrites local changes or untracked files: it refuses instead.
    const sha = await git(['rev-parse', 'HEAD'], clone);
    const ref = `refs/control-room/merge-${pr}`;
    await git(['push', '--quiet', '--force', 'origin', `HEAD:${ref}`], clone);
    try {
      await git(['merge', '--ff-only', '--quiet', sha], worktree);
    } catch (e) {
      throw new MergeBlockedError(
        `Could not fast-forward ${base} in ${worktree}: ${(e as Error).message.split('\n').slice(-3).join(' ')}`,
        { cause: e },
      );
    } finally {
      await git(['update-ref', '-d', ref], repo).catch(() => undefined);
    }
  }
}
