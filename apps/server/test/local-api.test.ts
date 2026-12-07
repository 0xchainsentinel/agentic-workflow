import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { git } from '../src/lib/git';
import { testContext } from './helpers';

const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-local-api-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

async function repoWithCommit(branch = 'main') {
  const dir = tmp();
  await git(['init', '--quiet', `--initial-branch=${branch}`, dir]);
  fs.writeFileSync(path.join(dir, 'README.md'), '# x\n');
  await git(['add', '-A'], dir);
  await git(['commit', '--quiet', '-m', 'Initial commit'], dir);
  return dir;
}

async function setup() {
  const ctx = testContext();
  const app = await buildApp(ctx);
  const create = (payload: Record<string, unknown>) =>
    app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: { name: 'Local', brief: 'Build it', generatePlan: false, ...payload },
    });
  return { ctx, app, create };
}

describe('API: local folder projects', () => {
  it('creates a project from a local repository; base defaults to main, else the checked-out branch', async () => {
    const { create } = await setup();
    const dir = await repoWithCommit('trunk');
    const res = await create({ repo: dir + '/' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ repo: dir, baseBranch: 'trunk' });

    const withMain = await repoWithCommit('main');
    await git(['checkout', '--quiet', '-b', 'feature'], withMain);
    expect((await create({ repo: withMain })).json()).toMatchObject({ baseBranch: 'main' });
    expect((await create({ repo: withMain, baseBranch: 'feature' })).json()).toMatchObject({
      baseBranch: 'feature',
    });
  });

  it('checks a folder without changing it', async () => {
    const { app } = await setup();
    const check = async (p: string) =>
      (await app.inject(`/api/local/check?path=${encodeURIComponent(p)}`)).json();
    const repo = await repoWithCommit();
    expect(await check(repo)).toEqual({ ok: true, repo, baseBranch: 'main' });
    const plain = tmp();
    expect(await check(plain)).toMatchObject({ ok: false, code: 'not_a_repo' });
    expect(fs.readdirSync(plain)).toEqual([]);
    expect((await app.inject('/api/local/check?path=rel')).statusCode).toBe(400);
  });

  it('still accepts owner/name with main as the default base', async () => {
    const { create } = await setup();
    const res = await create({ repo: 'me/app' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ repo: 'me/app', baseBranch: 'main' });
  });

  it('rejects relative paths, missing folders, files, plain folders and missing branches', async () => {
    const { create } = await setup();
    const bad = await create({ repo: 'some/relative/path' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatch(/owner\/name.*absolute path/);

    const missing = await create({ repo: '/definitely/not/here' });
    expect(missing.statusCode).toBe(400);
    expect(missing.json()).toMatchObject({ code: 'not_found' });

    const file = path.join(tmp(), 'file.txt');
    fs.writeFileSync(file, 'x');
    expect((await create({ repo: file })).json()).toMatchObject({ code: 'not_a_directory' });

    const plain = tmp();
    const res = await create({ repo: plain });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'not_a_repo' });
    expect(res.json().error).toContain('is not a git repository');

    const empty = tmp();
    await git(['init', '--quiet', empty]);
    expect((await create({ repo: empty })).json()).toMatchObject({ code: 'no_commits' });

    const repo = await repoWithCommit();
    const branch = await create({ repo, baseBranch: 'develop' });
    expect(branch.statusCode).toBe(400);
    expect(branch.json().error).toMatch(/Branch "develop" doesn't exist.*Branches: main/);

    const nested = path.join(repo, 'sub');
    fs.mkdirSync(nested);
    expect((await create({ repo: nested })).json()).toMatchObject({ code: 'nested' });
  });

  it('initializes a plain folder with initGit, committing its files', async () => {
    const { create } = await setup();
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'notes.md'), 'hello\n');
    const res = await create({ repo: dir, initGit: true });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ repo: dir, baseBranch: 'main' });
    expect(await git(['log', '--format=%s', 'main'], dir)).toBe('Initial commit');
    expect(await git(['ls-files'], dir)).toBe('notes.md');
  });

  it('validates the repo and base branch when settings change', async () => {
    const { create, app } = await setup();
    const id = (await create({ repo: 'me/app' })).json().id as string;
    const patch = (payload: Record<string, unknown>) =>
      app.inject({ method: 'PATCH', url: `/api/projects/${id}`, payload });
    const dir = await repoWithCommit();
    expect((await patch({ repo: dir })).json()).toMatchObject({ repo: dir, baseBranch: 'main' });
    expect((await patch({ baseBranch: 'nope' })).statusCode).toBe(400);
    expect((await patch({ repo: tmp() })).json()).toMatchObject({ code: 'not_a_repo' });
    expect((await patch({ repo: 'me/other' })).json()).toMatchObject({ repo: 'me/other' });
  });
});

describe('API: folder browser', () => {
  it('lists sub-folders, marks git repositories and hides dotfiles and files', async () => {
    const { app } = await setup();
    const root = tmp();
    fs.mkdirSync(path.join(root, 'beta'));
    fs.mkdirSync(path.join(root, 'Alpha'));
    fs.mkdirSync(path.join(root, '.hidden'));
    fs.writeFileSync(path.join(root, 'file.txt'), 'x');
    await git(['init', '--quiet', path.join(root, 'beta')]);

    const res = await app.inject(`/api/local/dirs?path=${encodeURIComponent(root)}`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      path: root,
      parent: path.dirname(root),
      isGitRepo: false,
      entries: [
        { name: 'Alpha', path: path.join(root, 'Alpha'), isGitRepo: false },
        { name: 'beta', path: path.join(root, 'beta'), isGitRepo: true },
      ],
    });
  });

  it('starts at the home folder and reports bad paths', async () => {
    const { app } = await setup();
    expect((await app.inject('/api/local/dirs')).json().path).toBe(os.homedir());
    expect((await app.inject('/api/local/dirs?path=/')).json().parent).toBeNull();
    expect((await app.inject('/api/local/dirs?path=relative')).statusCode).toBe(400);
    expect((await app.inject('/api/local/dirs?path=/definitely/not/here')).statusCode).toBe(404);
    const file = path.join(tmp(), 'f');
    fs.writeFileSync(file, '');
    expect((await app.inject(`/api/local/dirs?path=${encodeURIComponent(file)}`)).statusCode).toBe(400);
  });
});
