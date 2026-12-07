import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ProjectRelay, RelaySettingsResponse } from '@control-room/shared';
import { buildApp } from '../src/app';
import { createEngine } from '../src/engine';
import { FakeGitHub } from '../src/github';
import { MockProvider, type AgentProvider } from '../src/providers';
import { formatRequest, parseReply } from '../src/relay/mailbox';
import { relayRoutes } from '../src/relay/routes';
import { RelayService } from '../src/relay/service';
import { ensureTeam } from '../src/services/team';
import { testContext } from './helpers';
import { FakeRelayGitHub, reply } from './relay-fake';

const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-relay-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const PLAN =
  '```json\n{"milestones":[{"title":"M1","tasks":[{"key":"t1","title":"Greeting page","body":"Say hi","acceptanceCriteria":["Shows hi"]},{"key":"t2","title":"Footer","dependsOn":["t1"]}]}]}\n```';

async function setup(env: Record<string, string> = {}, repo = 'me/app') {
  const dataDir = tmp();
  const ctx = testContext({ DATA_DIR: dataDir, ...env });
  const fake = new FakeRelayGitHub();
  const mock = new MockProvider();
  const engine = createEngine(ctx.config, ctx.store, {
    github: new FakeGitHub(dataDir),
    providers: () => mock,
    relay: { github: fake, pollMs: 10 },
  });
  const app = await buildApp(ctx);
  await app.register(async (api) => relayRoutes(api, engine.relay));
  const project = ctx.store.createProject({ name: 'App', brief: 'Add a greeting page.', repo });
  ensureTeam(ctx.store, project);
  const relayView = async () =>
    (await app.inject({ method: 'GET', url: `/api/projects/${project.id}/relay` })).json() as ProjectRelay;
  /** Polls until `done` (the session answers asynchronously). */
  const until = async (done: () => boolean, max = 200) => {
    for (let i = 0; i < max && !done(); i++) {
      await engine.relay.pollProject(project.id, true);
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(done()).toBe(true);
  };
  return { ...ctx, engine, app, fake, project, relayView, until };
}

describe('Relay protocol', () => {
  it('formats requests with a marker and parses replies', () => {
    const body = formatRequest('rq_abc', {
      meta: { kind: 'develop', branch: 'task/1-x', base: 'main', issue: 1, pr: null },
      title: 'Develop #1 X',
      summary: 'Build it.',
      systemPrompt: 'SYSTEM',
      prompt: 'PROMPT ```',
      origin: 'run',
    });
    expect(body.split('\n')[0]).toBe(
      '<!-- control-room:request {"id":"rq_abc","kind":"develop","branch":"task/1-x","base":"main","issue":1,"pr":null} -->',
    );
    expect(body).toContain('<details><summary>Instructions</summary>');
    expect(body).toContain('SYSTEM\n\n---\n\nPROMPT');
    expect(body).toContain('`<!-- control-room:reply {"id":"rq_abc"} -->`');
    expect(parseReply(body)).toBeNull();
    expect(parseReply('<!-- control-room:reply {"id":"rq_abc"} -->\nDone.\n')).toEqual({
      id: 'rq_abc',
      text: 'Done.',
    });
    expect(parseReply('Hi <!-- control-room:reply {"id":"rq_abc"} -->')).toBeNull();
    expect(parseReply('<!-- control-room:reply {nope} -->')).toBeNull();
  });

  it('truncates instructions that would not fit in a comment', () => {
    const body = formatRequest('rq_big', {
      meta: { kind: 'review' },
      title: 'Review',
      summary: '',
      systemPrompt: 'S',
      prompt: 'x'.repeat(200_000),
      origin: 'run',
    });
    expect(body.length).toBeLessThan(65_536);
    expect(body).toContain('[truncated');
    expect(body.trimEnd().endsWith('-->`.')).toBe(true);
  });
});

describe('Relay settings', () => {
  it('round-trips over the API and switches the claude provider at call time', async () => {
    const s = await setup();
    const get = async () =>
      (await s.app.inject({ method: 'GET', url: '/api/relay/settings' })).json() as RelaySettingsResponse;
    expect(await get()).toEqual({
      connection: 'direct',
      replyAuthors: [],
      githubLive: true,
      githubLogin: 'me',
    });

    const claude: AgentProvider = { id: 'claude', run: async () => ({}) as never };
    const mock = new MockProvider();
    const registry = s.engine.relay.wrap((id) => (id === 'claude' ? claude : mock));
    expect(registry('claude')).toBe(claude);

    const put = await s.app.inject({
      method: 'PUT',
      url: '/api/relay/settings',
      payload: { connection: 'relay', replyAuthors: ['claude-helper', 'my-app[bot]'] },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ connection: 'relay', replyAuthors: ['claude-helper', 'my-app[bot]'] });
    expect(await get()).toMatchObject({
      connection: 'relay',
      replyAuthors: ['claude-helper', 'my-app[bot]'],
    });
    expect(registry('claude')).toBe(s.engine.relay.provider);
    expect(registry('mock')).toBe(mock);

    const bad = await s.app.inject({
      method: 'PUT',
      url: '/api/relay/settings',
      payload: { replyAuthors: ['not a login!'] },
    });
    expect(bad.statusCode).toBe(400);

    await s.app.inject({ method: 'PUT', url: '/api/relay/settings', payload: { connection: 'direct' } });
    expect(registry('claude')).toBe(claude);
    expect((await get()).replyAuthors).toEqual(['claude-helper', 'my-app[bot]']);
  });

  it('runs the planner through the relay when connected, and not with AGENT_PROVIDER_OVERRIDE=mock', async () => {
    const s = await setup();
    s.engine.relay.putSettings({ connection: 'relay' });
    s.fake.claude = (req) => (req.kind === 'plan' ? reply(req.id, `Plan below.\n${PLAN}`) : null);
    await s.engine.planner.generate(s.project.id);
    expect(s.fake.requests.map((r) => r.kind)).toEqual(['plan']);
    expect(s.fake.requests[0]!.body).toContain('Add a greeting page.');
    expect(s.store.getProject(s.project.id)!.status).toBe('plan_review');
    expect(s.store.listTasks(s.project.id).map((t) => t.title)).toEqual(['Greeting page', 'Footer']);
    const runs = s.store.listRuns(s.project.id);
    expect(runs[0]).toMatchObject({ provider: 'claude', status: 'ok', costUsd: 0 });
    const types = s.store.listEvents(s.project.id).map((e) => e.type);
    expect(types).toContain('relay.request');
    expect(types).toContain('relay.reply');

    const o = await setup({ AGENT_PROVIDER_OVERRIDE: 'mock' });
    o.engine.relay.putSettings({ connection: 'relay' });
    await o.engine.planner.generate(o.project.id);
    expect(o.fake.requests).toHaveLength(0);
    expect(o.store.getProject(o.project.id)!.status).toBe('plan_review');
  });
});

describe('Relay availability', () => {
  it('is unavailable for local folders, fake GitHub and a missing token', async () => {
    const local = await setup({}, '/home/me/app');
    const view = await local.relayView();
    expect(view).toMatchObject({ available: false, started: false, branch: 'control-room/relay' });
    expect(view.reason).toMatch(/local folder/);
    const start = await local.app.inject({
      method: 'POST',
      url: `/api/projects/${local.project.id}/relay/start`,
    });
    expect(start.statusCode).toBe(400);
    expect(start.json().error).toMatch(/not available/);

    const fakeCtx = testContext({ DATA_DIR: tmp(), GITHUB_MODE: 'fake' });
    const p1 = fakeCtx.store.createProject({ name: 'A', brief: 'b', repo: 'me/a' });
    const fakeRelay = new RelayService(fakeCtx.config, fakeCtx.store);
    expect(fakeRelay.mailbox.availability(p1).reason).toMatch(/GITHUB_MODE=fake/);
    expect((await fakeRelay.settings()).githubLive).toBe(false);
    await expect(
      fakeRelay.provider.run({
        role: 'planner',
        systemPrompt: '',
        prompt: '',
        access: 'read-only',
        cwd: path.join(fakeCtx.config.dataDir, 'repos', p1.id, 'main'),
      }),
    ).rejects.toThrow(/Claude relay is not available for A: GitHub is in fake mode/);

    const liveCtx = testContext({ DATA_DIR: tmp(), GITHUB_MODE: 'live', GITHUB_TOKEN: '' });
    const p2 = liveCtx.store.createProject({ name: 'B', brief: 'b', repo: 'me/b' });
    const liveRelay = new RelayService(liveCtx.config, liveCtx.store);
    expect(liveRelay.mailbox.availability(p2).reason).toMatch(/GITHUB_TOKEN is not set/);
    expect((await liveRelay.view(p2.id)).available).toBe(false);
  });

  it('returns 404 for unknown projects', async () => {
    const s = await setup();
    expect((await s.app.inject({ method: 'GET', url: '/api/projects/nope/relay' })).statusCode).toBe(404);
    const r = await s.app.inject({
      method: 'POST',
      url: '/api/projects/nope/relay/messages',
      payload: { body: 'x' },
    });
    expect(r.statusCode).toBe(404);
  });
});

describe('Relay mailbox', () => {
  it('creates the branch and draft PR once, and gives a setup prompt for that PR', async () => {
    const s = await setup();
    const res = await s.app.inject({ method: 'POST', url: `/api/projects/${s.project.id}/relay/start` });
    expect(res.statusCode).toBe(200);
    const view = res.json() as ProjectRelay;
    expect(view).toMatchObject({
      available: true,
      started: true,
      prNumber: 100,
      pending: [],
      finalising: false,
    });
    expect(s.fake.branches.has('control-room/relay')).toBe(true);
    expect(s.fake.files.get('control-room/relay:.control-room/README.md')).toContain('mailbox');
    expect(s.fake.prs).toMatchObject([{ head: 'control-room/relay', base: 'main', open: true }]);
    expect(view.setupPrompt).toContain('#100');
    expect(view.setupPrompt).toContain('subscribe_pr_activity');
    expect(view.setupPrompt).toContain(`gh api repos/${s.project.repo}/issues/100 --jq .comments`);
    expect(view.setupPrompt).toContain('`me`');
    expect(view.setupPrompt).toContain('<!-- control-room:reply {"id":"<the request id>"} -->');
    await s.app.inject({ method: 'POST', url: `/api/projects/${s.project.id}/relay/start` });
    expect(s.fake.prs).toHaveLength(1);
  });

  it('accepts replies only from allowed authors and with a matching id', async () => {
    const s = await setup();
    const r = await s.engine.relay.request(s.project, {
      meta: { kind: 'chat' },
      title: 'Planning message',
      summary: 'hi',
      systemPrompt: '',
      prompt: 'hi',
      origin: 'run',
    });
    const pr = s.engine.relay.mailbox.state(s.project.id).prNumber!;
    s.fake.addComment(pr, 'mallory', reply(r.id, 'from someone else'));
    s.fake.addComment(pr, 'me', reply('rq_wrong', 'wrong id'));
    s.fake.addComment(pr, 'me', `quoting: ${reply(r.id, 'not at the start')}`);
    await s.engine.relay.pollProject(s.project.id, true);
    expect(s.engine.relay.mailbox.request(s.project.id, r.id)!.answeredAt).toBeNull();
    expect((await s.relayView()).pending.map((p) => p.id)).toEqual([r.id]);

    s.engine.relay.putSettings({ replyAuthors: ['Claude-Helper'] });
    s.fake.addComment(pr, 'claude-helper', reply(r.id, 'the answer'));
    s.fake.addComment(pr, 'me', reply(r.id, 'a second answer is ignored'));
    await s.engine.relay.pollProject(s.project.id, true);
    expect(s.engine.relay.mailbox.request(s.project.id, r.id)).toMatchObject({ reply: 'the answer' });
    const view = await s.relayView();
    expect(view.pending).toEqual([]);
    expect(view.lastReplyAt).not.toBeNull();
  });

  it('runs the planning chat and keeps architecture.md from the relay branch', async () => {
    const s = await setup();
    s.fake.claude = (req) => {
      if (req.kind !== 'chat') return null;
      s.fake.files.set('control-room/relay:docs/architecture.md', '# Architecture\n\nOne page.\n');
      return reply(req.id, 'Sounds good. One page is enough.');
    };
    const res = await s.app.inject({
      method: 'POST',
      url: `/api/projects/${s.project.id}/relay/messages`,
      payload: { body: 'Let us keep it to one page.' },
    });
    expect(res.statusCode).toBe(201);
    const posted = res.json() as ProjectRelay;
    expect(posted.messages).toMatchObject([{ from: 'you', body: 'Let us keep it to one page.' }]);
    expect(posted.pending).toMatchObject([{ kind: 'chat', title: 'Planning message' }]);
    expect(s.fake.requests[0]!.body).toContain('> Let us keep it to one page.');

    await s.until(() => s.engine.relay.mailbox.state(s.project.id).messages.length === 2);
    const view = await s.relayView();
    expect(view.messages.map((m) => [m.from, m.body])).toEqual([
      ['you', 'Let us keep it to one page.'],
      ['claude', 'Sounds good. One page is enough.'],
    ]);
    expect(view.messages[1]!.requestId).toBe(view.messages[0]!.requestId);
    expect(view.architecture).toContain('One page.');
    expect(view.pending).toEqual([]);

    const empty = await s.app.inject({
      method: 'POST',
      url: `/api/projects/${s.project.id}/relay/messages`,
      payload: { body: '  ' },
    });
    expect(empty.statusCode).toBe(400);
  });

  it('finalises the plan from the conversation into plan review', async () => {
    const s = await setup();
    const url = `/api/projects/${s.project.id}/relay/finalise`;
    const res = await s.app.inject({ method: 'POST', url });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({ finalising: true, pending: [{ kind: 'plan' }] });
    expect(s.fake.requests[0]!.body).toContain('Use the planning conversation on this pull request');
    expect((await s.app.inject({ method: 'POST', url })).statusCode).toBe(409);

    // The session answers the open request (e.g. a new session catching up).
    const req = s.fake.requests[0]!;
    s.fake.addComment(100, 'me', reply(req.id, `Here it is.\n${PLAN}`));
    await s.until(() => s.store.getProject(s.project.id)!.status === 'plan_review');
    expect(s.store.listTasks(s.project.id).map((t) => [t.title, t.status])).toEqual([
      ['Greeting page', 'draft'],
      ['Footer', 'draft'],
    ]);
    const view = await s.relayView();
    expect(view.finalising).toBe(false);
    expect(view.messages.map((m) => m.from)).toEqual(['you', 'claude']);
    expect(s.store.listEvents(s.project.id).some((e) => e.type === 'plan.ready')).toBe(true);

    // Finalising again from plan review replaces the draft plan; once approved it's refused.
    s.store.updateProject(s.project.id, { status: 'active' });
    const late = await s.app.inject({ method: 'POST', url });
    expect(late.statusCode).toBe(409);
  });

  it('reports an unreadable plan as a relay error and keeps the project in draft', async () => {
    const s = await setup();
    s.fake.claude = (req) => reply(req.id, 'I could not do it.');
    await s.engine.relay.finalise(s.project.id);
    await s.until(() => s.engine.relay.mailbox.state(s.project.id).error !== null);
    expect(s.engine.relay.mailbox.state(s.project.id).error).toMatch(
      /^Plan: The agent did not return a JSON/,
    );
    expect(s.store.getProject(s.project.id)!.status).toBe('draft');
    expect(s.store.listEvents(s.project.id).some((e) => e.type === 'relay.error')).toBe(true);
  });
});
