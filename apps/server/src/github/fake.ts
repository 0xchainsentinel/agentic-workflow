import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { git } from '../lib/git';
import { JsonTrackedGitHub } from './tracked';
import { parseRepo } from './types';

/**
 * Offline stand-in for GitHub. Issues, labels and PRs live in a JSON file; the repository
 * itself is a real bare git repo under DATA_DIR/fake-github, so agents clone, push and
 * merge with real git. Used by GITHUB_MODE=fake (demo/dev) and the tests.
 */
export class FakeGitHub extends JsonTrackedGitHub {
  readonly mode = 'fake' as const;
  private root: string;

  constructor(dataDir: string) {
    super();
    this.root = path.join(dataDir, 'fake-github');
    fs.mkdirSync(this.root, { recursive: true });
  }

  private bare(repo: string) {
    const { owner, repo: name } = parseRepo(repo);
    return path.join(this.root, owner, `${name}.git`);
  }

  protected gitDir(repo: string) {
    return this.bare(repo);
  }

  protected stateFile(repo: string) {
    return this.bare(repo).replace(/\.git$/, '.json');
  }

  protected link(repo: string, kind: 'issues' | 'pull', n: number) {
    return `fake://${repo}/${kind}/${n}`;
  }

  protected async publishMerge(_repo: string, clone: string, base: string) {
    await git(['push', '--quiet', 'origin', base], clone);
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

  async getChecks() {
    return { state: 'none' as const, summary: 'No CI checks (fake GitHub)' };
  }
}
