import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { STATUS_LABELS } from '@control-room/shared';
import { git } from '../lib/git';
import { parseRepo, type GitHubClient, type IssueRef, type PrFile } from './types';

interface FakeIssue {
  number: number;
  title: string;
  body: string;
  labels: string[];
  state: 'open' | 'closed';
  comments: string[];
  pr?: { head: string; base: string; merged: boolean };
}

interface FakeRepoState {
  next: number;
  issues: FakeIssue[];
}

/**
 * Offline stand-in for GitHub. Issues, labels and PRs live in a JSON file; the repository
 * itself is a real bare git repo under DATA_DIR/fake-github, so agents clone, push and
 * merge with real git. Used by GITHUB_MODE=fake (demo/dev) and the tests.
 */
export class FakeGitHub implements GitHubClient {
  readonly mode = 'fake' as const;
  private root: string;

  constructor(dataDir: string) {
    this.root = path.join(dataDir, 'fake-github');
    fs.mkdirSync(this.root, { recursive: true });
  }

  private bare(repo: string) {
    const { owner, repo: name } = parseRepo(repo);
    return path.join(this.root, owner, `${name}.git`);
  }

  private stateFile(repo: string) {
    return this.bare(repo).replace(/\.git$/, '.json');
  }

  private cache = new Map<string, FakeRepoState>();

  /** One shared state object per repo, so concurrent agents never save stale copies. */
  private load(repo: string): FakeRepoState {
    let state = this.cache.get(repo);
    if (!state) {
      const f = this.stateFile(repo);
      state = fs.existsSync(f)
        ? (JSON.parse(fs.readFileSync(f, 'utf8')) as FakeRepoState)
        : { next: 1, issues: [] };
      this.cache.set(repo, state);
    }
    return state;
  }

  private save(repo: string, s: FakeRepoState) {
    fs.mkdirSync(path.dirname(this.stateFile(repo)), { recursive: true });
    fs.writeFileSync(this.stateFile(repo), JSON.stringify(s, null, 2));
  }

  private issue(repo: string, n: number, s = this.load(repo)) {
    const i = s.issues.find((x) => x.number === n);
    if (!i) throw new Error(`Fake GitHub: #${n} not found in ${repo}`);
    return { s, i };
  }

  /** Creates the bare repo with an initial commit on `main` if it doesn't exist yet. */
  async ensureRepo(repo: string, files: Record<string, string> = { 'README.md': `# ${repo}\n` }) {
    const bare = this.bare(repo);
    if (fs.existsSync(bare)) return;
    fs.mkdirSync(bare, { recursive: true });
    await git(['init', '--bare', '--initial-branch=main', bare]);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-fake-'));
    try {
      await git(['init', '--initial-branch=main', tmp]);
      for (const [name, content] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(tmp, name)), { recursive: true });
        fs.writeFileSync(path.join(tmp, name), content);
      }
      await git(['add', '-A'], tmp);
      await git(['commit', '-m', 'Initial commit'], tmp);
      await git(['push', bare, 'main'], tmp);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  async cloneUrl(repo: string) {
    await this.ensureRepo(repo);
    return this.bare(repo);
  }

  async getRepo(repo: string) {
    await this.ensureRepo(repo);
    return { defaultBranch: 'main', url: `fake://${repo}` };
  }

  async ensureLabels(_repo: string) {}

  async createIssue(
    repo: string,
    input: { title: string; body: string; labels: string[] },
  ): Promise<IssueRef> {
    const s = this.load(repo);
    const number = s.next++;
    s.issues.push({ number, ...input, state: 'open', comments: [] });
    this.save(repo, s);
    return { number, url: `fake://${repo}/issues/${number}` };
  }

  async setStatusLabel(repo: string, n: number, label: string | null) {
    const { s, i } = this.issue(repo, n);
    i.labels = i.labels.filter((l) => !(STATUS_LABELS as readonly string[]).includes(l));
    if (label) i.labels.push(label);
    this.save(repo, s);
  }

  async comment(repo: string, n: number, body: string) {
    const { s, i } = this.issue(repo, n);
    i.comments.push(body);
    this.save(repo, s);
  }

  async closeIssue(repo: string, n: number) {
    const { s, i } = this.issue(repo, n);
    i.state = 'closed';
    this.save(repo, s);
  }

  async createPullRequest(repo: string, input: { head: string; base: string; title: string; body: string }) {
    const s = this.load(repo);
    const number = s.next++;
    s.issues.push({
      number,
      title: input.title,
      body: input.body,
      labels: [],
      state: 'open',
      comments: [],
      pr: { head: input.head, base: input.base, merged: false },
    });
    this.save(repo, s);
    return { number, url: `fake://${repo}/pull/${number}` };
  }

  async findPullRequest(repo: string, head: string) {
    const pr = this.load(repo).issues.find((i) => i.pr?.head === head && i.state === 'open');
    return pr ? { number: pr.number, url: `fake://${repo}/pull/${pr.number}` } : null;
  }

  async getPullRequestFiles(repo: string, n: number): Promise<PrFile[]> {
    const { i } = this.issue(repo, n);
    if (!i.pr) throw new Error(`#${n} is not a PR`);
    const bare = this.bare(repo);
    const range = `${i.pr.base}...${i.pr.head}`;
    const numstat = await git(['diff', '--numstat', range], bare);
    const names = await git(['diff', '--name-status', range], bare);
    const statusOf = new Map(
      names
        .split('\n')
        .filter(Boolean)
        .map((l) => {
          const [st, ...rest] = l.split('\t');
          return [rest.at(-1)!, st!];
        }),
    );
    const files: PrFile[] = [];
    for (const line of numstat.split('\n').filter(Boolean)) {
      const [add, del, filename] = line.split('\t') as [string, string, string];
      const st = statusOf.get(filename) ?? 'M';
      files.push({
        filename,
        status: st.startsWith('A')
          ? 'added'
          : st.startsWith('D')
            ? 'removed'
            : st.startsWith('R')
              ? 'renamed'
              : 'modified',
        additions: Number(add) || 0,
        deletions: Number(del) || 0,
        patch: await git(['diff', range, '--', filename], bare),
      });
    }
    return files;
  }

  async getChecks() {
    return { state: 'none' as const, summary: 'No CI checks (fake GitHub)' };
  }

  async mergePullRequest(repo: string, n: number, title: string) {
    const { s, i } = this.issue(repo, n);
    if (!i.pr || i.state !== 'open') return { merged: false, message: 'Not an open PR' };
    const bare = this.bare(repo);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-merge-'));
    try {
      await git(['clone', '--quiet', '--branch', i.pr.base, bare, tmp]);
      await git(['fetch', '--quiet', 'origin', i.pr.head], tmp);
      await git(['merge', '--squash', 'FETCH_HEAD'], tmp);
      await git(['commit', '--quiet', '-m', `${title} (#${n})`], tmp);
      await git(['push', '--quiet', 'origin', i.pr.base], tmp);
    } catch (e) {
      return { merged: false, message: (e as Error).message };
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
    i.pr.merged = true;
    i.state = 'closed';
    this.save(repo, s);
    return { merged: true, message: 'Merged' };
  }

  async closePullRequest(repo: string, n: number) {
    await this.closeIssue(repo, n);
  }

  /** Test helper. */
  snapshot(repo: string) {
    return this.load(repo);
  }
}
