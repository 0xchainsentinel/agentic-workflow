import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createGitHub, FakeGitHub, LocalGitHub, RoutingGitHub } from '../src/github';
import { MockProvider } from '../src/providers';
import { createEngine } from '../src/engine';
import { answerDecision } from '../src/services/decisions';
import { ensureTeam } from '../src/services/team';
import { git } from '../src/lib/git';
import { testContext } from './helpers';

const dirs: string[] = [];
const tmp = (prefix = 'cr-local-') => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

/** A user's repository: README.md committed on main, main checked out. */
async function userRepo() {
  const dir = tmp('cr-user-repo-');
  await git(['init', '--quiet', '--initial-branch=main', dir]);
  fs.writeFileSync(path.join(dir, 'README.md'), '# My app\n');
  await git(['add', '-A'], dir);
  await git(['commit', '--quiet', '-m', 'Initial commit'], dir);
  return dir;
}

async function setup(repo: string, brief: string) {
  const dataDir = tmp('cr-local-data-');
  const ctx = testContext({ DATA_DIR: dataDir });
  const github = createGitHub(ctx.config);
  const engine = createEngine(ctx.config, ctx.store, { github, providers: () => new MockProvider() });
  const project = ctx.store.createProject({ name: 'Local', brief, repo });
  ensureTeam(ctx.store, project);
  await engine.planner.generate(project.id);
  await engine.planner.approve(project.id);
  const tick = async () => {
    await engine.dispatcher.tick();
    await engine.dispatcher.idle();
  };
  const runUntil = async (done: () => boolean, max = 60) => {
    for (let i = 0; i < max && !done(); i++) await tick();
  };
  const projectDone = () => ctx.store.getProject(project.id)!.status === 'done';
  return { ...ctx, engine, project, tick, runUntil, projectDone };
}

const log = async (dir: string, ref: string) => (await git(['log', '--format=%s', ref], dir)).split('\n');

describe('Local folder projects', () => {
  it('routes absolute paths to the local client and owner/name to GitHub', () => {
    const { config } = testContext({ DATA_DIR: tmp() });
    const gh = createGitHub(config) as RoutingGitHub;
    expect(gh).toBeInstanceOf(RoutingGitHub);
    expect(gh.remote).toBeInstanceOf(FakeGitHub);
    expect(gh.local).toBeInstanceOf(LocalGitHub);
    expect(gh.mode).toBe('fake');
  });

  it('runs a plan to done and fast-forwards the checked-out, clean base branch', async () => {
    const repo = await userRepo();
    const s = await setup(repo, 'Show a list of todos. Let users add todos. Let users complete todos.');
    await s.runUntil(s.projectDone);
    expect(s.store.listTasks(s.project.id).every((t) => t.status === 'done')).toBe(true);
    expect(s.projectDone()).toBe(true);

    const subjects = await log(repo, 'main');
    expect(subjects).toHaveLength(4); // initial + 3 squash merges
    expect(subjects.at(-1)).toBe('Initial commit');
    // The working tree followed the branch: the agents' files are in the user's folder.
    expect(fs.readdirSync(path.join(repo, 'notes')).sort()).toEqual(['task-1.md', 'task-2.md', 'task-3.md']);
    expect(await git(['status', '--porcelain'], repo)).toBe('');
    expect(await git(['symbolic-ref', '--short', 'HEAD'], repo)).toBe('main');
    // Merged task branches are cleaned up; no private refs are left behind.
    expect(await git(['branch', '--list', 'task/*'], repo)).toBe('');
    expect(await git(['for-each-ref', 'refs/control-room'], repo)).toBe('');
  });

  it('never touches uncommitted changes: the merge waits for you to commit them', async () => {
    const repo = await userRepo();
    fs.writeFileSync(path.join(repo, 'README.md'), '# My app\n\nWork in progress\n');
    const s = await setup(repo, 'Let users add todos to the list.');
    const open = () => s.store.listDecisions({ projectId: s.project.id, status: 'open' });
    await s.runUntil(() => open().length > 0);

    const [task] = s.store.listTasks(s.project.id);
    expect(task!.status).toBe('waiting'); // not sent back to the developer: only you can fix it
    const [decision] = open();
    expect(decision).toMatchObject({ kind: 'merge', from: 'Merge gate', recommended: 0 });
    expect(decision!.context).toContain(`${repo} has uncommitted changes on main; commit or stash them`);
    expect(s.store.listEvents(s.project.id).filter((e) => e.type === 'merge.failed')).toHaveLength(1);
    expect(fs.readFileSync(path.join(repo, 'README.md'), 'utf8')).toBe('# My app\n\nWork in progress\n');
    expect(await log(repo, 'main')).toEqual(['Initial commit']);
    expect(fs.existsSync(path.join(repo, 'notes'))).toBe(false);

    // "Merge now" while still dirty: asked again, still nothing touched.
    await answerDecision(s.store, s.engine.hooks, decision!.id, 0, '');
    expect(open()).toHaveLength(1);
    expect(await log(repo, 'main')).toEqual(['Initial commit']);

    // You commit your work, then merge: it lands on top of yours.
    await git(['commit', '--quiet', '-am', 'My work'], repo);
    await answerDecision(s.store, s.engine.hooks, open()[0]!.id, 0, '');
    await s.runUntil(s.projectDone);
    expect(s.projectDone()).toBe(true);
    expect(await log(repo, 'main')).toEqual([
      `${task!.title} (#${task!.prNumber})`,
      'My work',
      'Initial commit',
    ]);
    expect(fs.readFileSync(path.join(repo, 'README.md'), 'utf8')).toContain('Work in progress');
    expect(await git(['status', '--porcelain'], repo)).toBe('');
  });

  it('updates the base branch by push when it is not checked out', async () => {
    const repo = await userRepo();
    await git(['checkout', '--quiet', '-b', 'experiment'], repo);
    fs.writeFileSync(path.join(repo, 'scratch.txt'), 'mine, uncommitted\n');
    const s = await setup(repo, 'Show a list of todos. Let users add todos.');
    await s.runUntil(s.projectDone);
    expect(s.projectDone()).toBe(true);
    expect(await log(repo, 'main')).toHaveLength(3);
    // Your checkout is untouched.
    expect(await git(['symbolic-ref', '--short', 'HEAD'], repo)).toBe('experiment');
    expect(await log(repo, 'experiment')).toEqual(['Initial commit']);
    expect(fs.readFileSync(path.join(repo, 'scratch.txt'), 'utf8')).toBe('mine, uncommitted\n');
    expect(fs.existsSync(path.join(repo, 'notes'))).toBe(false);
  });

  it('fast-forwards a linked worktree that has the base checked out', async () => {
    const repo = await userRepo();
    await git(['checkout', '--quiet', '-b', 'other'], repo);
    const wt = path.join(tmp('cr-user-wt-'), 'main-wt');
    await git(['worktree', 'add', '--quiet', wt, 'main'], repo);
    const s = await setup(repo, 'Let users add todos to the list.');
    await s.runUntil(s.projectDone);
    expect(s.projectDone()).toBe(true);
    expect(await log(repo, 'main')).toHaveLength(2);
    expect(fs.existsSync(path.join(wt, 'notes', 'task-1.md'))).toBe(true);
    expect(await git(['status', '--porcelain'], wt)).toBe('');
  });

  it('keeps issues and PRs in JSON under the data folder, not in your repository', async () => {
    const repo = await userRepo();
    const dataDir = tmp();
    const gh = new LocalGitHub(dataDir);
    const issue = await gh.createIssue(repo, { title: 'Do it', body: 'x', labels: ['ready'] });
    await gh.setStatusLabel(repo, issue.number, 'in-progress');
    expect(gh.snapshot(repo).issues[0]!.labels).toEqual(['in-progress']);
    expect(fs.readdirSync(path.join(dataDir, 'local-repos'))).toHaveLength(1);
    expect(await gh.cloneUrl(repo)).toBe(repo);
    expect(await gh.getRepo(repo)).toMatchObject({ defaultBranch: 'main' });
    expect(await gh.getChecks()).toMatchObject({ state: 'none' });
    expect(await git(['status', '--porcelain'], repo)).toBe('');
  });
});
