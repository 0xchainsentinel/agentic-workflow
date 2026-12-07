import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RELAY_REQUEST_MARK } from '@control-room/shared';
import type { RelayComment, RelayGitHub } from '../src/relay/github';
import { git } from '../src/lib/git';

export interface PostedRequest {
  id: string;
  kind: string;
  meta: Record<string, unknown>;
  body: string;
  commentId: number;
}

/**
 * In-memory GitHub for the relay (branches, files, one PR per head, comments), plus a stand-in
 * for the Claude Code on the web session: `claude` is called for each request comment and its
 * return value (if any) is posted as the reply.
 */
export class FakeRelayGitHub implements RelayGitHub {
  owner = 'me';
  branches = new Map<string, string>([['main', 'sha-main']]);
  files = new Map<string, string>();
  prs: { number: number; head: string; base: string; title: string; open: boolean }[] = [];
  comments: (RelayComment & { pr: number })[] = [];
  requests: PostedRequest[] = [];
  /** The session: returns a reply body (including the marker) or null to stay silent. */
  claude: ((req: PostedRequest) => Promise<string | null> | string | null) | null = null;
  /** Author of the session's replies. */
  claudeLogin = 'me';
  calls = 0;
  private nextId = 1000;

  async login() {
    this.calls++;
    return this.owner;
  }
  async branchSha(_repo: string, branch: string) {
    this.calls++;
    return this.branches.get(branch) ?? null;
  }
  async createBranch(_repo: string, branch: string, sha: string) {
    this.calls++;
    this.branches.set(branch, sha);
  }
  async readFile(_repo: string, branch: string, file: string) {
    this.calls++;
    return this.files.get(`${branch}:${file}`) ?? null;
  }
  async writeFile(_repo: string, branch: string, file: string, content: string) {
    this.calls++;
    this.files.set(`${branch}:${file}`, content);
  }
  async findPullRequest(_repo: string, head: string) {
    this.calls++;
    const pr = this.prs.find((p) => p.head === head && p.open);
    return pr ? { number: pr.number, url: `https://github.test/pull/${pr.number}` } : null;
  }
  async createDraftPullRequest(_repo: string, input: { head: string; base: string; title: string }) {
    this.calls++;
    const number = 100 + this.prs.length;
    this.prs.push({ number, head: input.head, base: input.base, title: input.title, open: true });
    return { number, url: `https://github.test/pull/${number}` };
  }
  async listComments(_repo: string, pr: number, since?: string) {
    this.calls++;
    return this.comments
      .filter((c) => c.pr === pr && (!since || c.createdAt >= since))
      .map(({ pr: _pr, ...c }) => c);
  }
  async createComment(_repo: string, pr: number, body: string) {
    return this.addComment(pr, this.owner, body);
  }

  /** Adds a comment as anyone (tests post replies from other logins with this). */
  addComment(pr: number, author: string, body: string) {
    this.calls++;
    const id = this.nextId++;
    this.comments.push({ id, pr, author, body, createdAt: new Date().toISOString() });
    const m = new RegExp(`^<!-- ${RELAY_REQUEST_MARK} (\\{.*?\\}) -->`).exec(body);
    if (m) {
      const meta = JSON.parse(m[1]!) as { id: string; kind: string };
      const req: PostedRequest = { id: meta.id, kind: meta.kind, meta, body, commentId: id };
      this.requests.push(req);
      if (this.claude) {
        const handler = this.claude;
        setTimeout(() => {
          void (async () => {
            const reply = await handler(req);
            if (reply !== null) this.addComment(pr, this.claudeLogin, reply);
          })();
        }, 5);
      }
    }
    return { id };
  }
}

export const reply = (id: string, text: string) => `<!-- control-room:reply {"id":"${id}"} -->\n${text}`;

/** Plays Claude in a develop request: commits `files` on the request's branch and pushes it. */
export async function pushAsClaude(bare: string, branch: string, files: Record<string, string>) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-claude-'));
  try {
    await git(['clone', '--quiet', bare, tmp]);
    await git(['checkout', '--quiet', branch], tmp);
    for (const [name, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(tmp, name)), { recursive: true });
      fs.writeFileSync(path.join(tmp, name), content);
    }
    await git(['add', '-A'], tmp);
    await git(['commit', '--quiet', '-m', 'Work by Claude'], tmp);
    await git(['push', '--quiet', 'origin', branch], tmp);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
