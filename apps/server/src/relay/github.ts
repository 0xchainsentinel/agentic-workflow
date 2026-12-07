import { Octokit } from '@octokit/rest';
import { parseRepo } from '../github/types';

/** A PR issue comment, reduced to what the relay reads. */
export interface RelayComment {
  id: number;
  author: string;
  body: string;
  createdAt: string;
}

/**
 * The GitHub calls the relay needs. Separate from `GitHubClient` on purpose (that one is shared
 * with fake/local modes); tests pass their own implementation.
 */
export interface RelayGitHub {
  /** Login of the token owner. */
  login(): Promise<string>;
  /** Head commit of a branch, or null when it doesn't exist. */
  branchSha(repo: string, branch: string): Promise<string | null>;
  createBranch(repo: string, branch: string, sha: string): Promise<void>;
  /** File contents on a branch, or null when the file (or branch) doesn't exist. */
  readFile(repo: string, branch: string, path: string): Promise<string | null>;
  writeFile(repo: string, branch: string, path: string, content: string, message: string): Promise<void>;
  /** Open PR from `head` (a branch of the same repo), if any. */
  findPullRequest(repo: string, head: string): Promise<{ number: number; url: string } | null>;
  /** Creates a draft PR (a plain PR where the repo doesn't allow drafts). */
  createDraftPullRequest(
    repo: string,
    input: { head: string; base: string; title: string; body: string },
  ): Promise<{ number: number; url: string }>;
  /** PR issue comments created or updated at/after `since` (ISO), oldest first. */
  listComments(repo: string, pr: number, since?: string): Promise<RelayComment[]>;
  createComment(repo: string, pr: number, body: string): Promise<{ id: number }>;
}

const MAX_PAGES = 50;

/** RelayGitHub over the configured personal access token. Errors never contain the token. */
export class OctokitRelayGitHub implements RelayGitHub {
  private octokit: Octokit;
  private cachedLogin: string | null = null;

  constructor(private token: string) {
    this.octokit = new Octokit({ auth: token, userAgent: 'control-room-relay' });
  }

  private async call<T>(what: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      const masked = this.token ? raw.split(this.token).join('***') : raw;
      const err = new Error(`GitHub (${what}): ${masked}`);
      Object.assign(err, { status: (e as { status?: number }).status });
      throw err;
    }
  }

  private async orNull<T>(what: string, fn: () => Promise<T>): Promise<T | null> {
    try {
      return await this.call(what, fn);
    } catch (e) {
      if ((e as { status?: number }).status === 404) return null;
      throw e;
    }
  }

  async login() {
    if (this.cachedLogin) return this.cachedLogin;
    const { data } = await this.call('token owner', () => this.octokit.users.getAuthenticated());
    this.cachedLogin = data.login;
    return data.login;
  }

  async branchSha(repo: string, branch: string) {
    const res = await this.orNull(`branch ${branch}`, () =>
      this.octokit.repos.getBranch({ ...parseRepo(repo), branch }),
    );
    return res ? res.data.commit.sha : null;
  }

  async createBranch(repo: string, branch: string, sha: string) {
    await this.call(`create branch ${branch}`, () =>
      this.octokit.git.createRef({ ...parseRepo(repo), ref: `refs/heads/${branch}`, sha }),
    );
  }

  async readFile(repo: string, branch: string, path: string) {
    const res = await this.orNull(`read ${path}`, () =>
      this.octokit.repos.getContent({ ...parseRepo(repo), path, ref: branch }),
    );
    if (!res || Array.isArray(res.data) || res.data.type !== 'file') return null;
    const content = (res.data as { content?: string }).content ?? '';
    return Buffer.from(content, 'base64').toString('utf8');
  }

  async writeFile(repo: string, branch: string, path: string, content: string, message: string) {
    const r = parseRepo(repo);
    const existing = await this.orNull(`read ${path}`, () =>
      this.octokit.repos.getContent({ ...r, path, ref: branch }),
    );
    const sha =
      existing && !Array.isArray(existing.data) ? (existing.data as { sha?: string }).sha : undefined;
    await this.call(`write ${path}`, () =>
      this.octokit.repos.createOrUpdateFileContents({
        ...r,
        path,
        branch,
        message,
        content: Buffer.from(content).toString('base64'),
        ...(sha ? { sha } : {}),
      }),
    );
  }

  async findPullRequest(repo: string, head: string) {
    const r = parseRepo(repo);
    const { data } = await this.call('find mailbox PR', () =>
      this.octokit.pulls.list({ ...r, head: `${r.owner}:${head}`, state: 'open' }),
    );
    const pr = data[0];
    return pr ? { number: pr.number, url: pr.html_url } : null;
  }

  async createDraftPullRequest(
    repo: string,
    input: { head: string; base: string; title: string; body: string },
  ) {
    const r = parseRepo(repo);
    try {
      const { data } = await this.call('create mailbox PR', () =>
        this.octokit.pulls.create({ ...r, ...input, draft: true }),
      );
      return { number: data.number, url: data.html_url };
    } catch (e) {
      // Some plans/repos don't support draft PRs; a normal PR works the same as a mailbox.
      if (!/draft/i.test((e as Error).message)) throw e;
      const { data } = await this.call('create mailbox PR', () =>
        this.octokit.pulls.create({ ...r, ...input }),
      );
      return { number: data.number, url: data.html_url };
    }
  }

  async listComments(repo: string, pr: number, since?: string) {
    const out: RelayComment[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const { data } = await this.call('list PR comments', () =>
        this.octokit.issues.listComments({
          ...parseRepo(repo),
          issue_number: pr,
          per_page: 100,
          page,
          ...(since ? { since } : {}),
        }),
      );
      for (const c of data) {
        out.push({ id: c.id, author: c.user?.login ?? '', body: c.body ?? '', createdAt: c.created_at });
      }
      if (data.length < 100) break;
    }
    return out;
  }

  async createComment(repo: string, pr: number, body: string) {
    const { data } = await this.call('post PR comment', () =>
      this.octokit.issues.createComment({ ...parseRepo(repo), issue_number: pr, body }),
    );
    return { id: data.id };
  }
}
