import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createEngine } from '../src/engine';
import { FakeGitHub } from '../src/github';
import { git } from '../src/lib/git';
import { MockProvider } from '../src/providers';
import { ensureTeam } from '../src/services/team';
import { testContext } from './helpers';
import { FakeRelayGitHub, pushAsClaude, reply, type PostedRequest } from './relay-fake';

const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-relay-flow-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const json = (v: unknown) => '```json\n' + JSON.stringify(v) + '\n```';

async function setup(session: (req: PostedRequest, bare: string) => Promise<string | null> | string | null) {
  const dataDir = tmp();
  const ctx = testContext({ DATA_DIR: dataDir });
  const github = new FakeGitHub(dataDir);
  const fake = new FakeRelayGitHub();
  const mock = new MockProvider();
  const engine = createEngine(ctx.config, ctx.store, {
    github,
    providers: () => mock,
    relay: { github: fake, pollMs: 10 },
  });
  engine.relay.putSettings({ connection: 'relay' });
  const bare = await github.cloneUrl('me/app');
  fake.claude = (req) => session(req, bare);
  const project = ctx.store.createProject({ name: 'App', brief: 'Add a greeting page.', repo: 'me/app' });
  ensureTeam(ctx.store, project);
  return { ...ctx, engine, github, fake, project, bare };
}

/** A Claude session that does real work on the branch for develop and passes QA/review. */
const goodSession = async (req: PostedRequest, bare: string) => {
  switch (req.kind) {
    case 'plan':
      return reply(
        req.id,
        json({
          milestones: [{ title: 'M1', tasks: [{ key: 't1', title: 'Greeting page', body: 'Say hi' }] }],
        }),
      );
    case 'develop': {
      const branch = req.meta.branch as string;
      await pushAsClaude(bare, branch, {
        'src/greeting.txt': `Hello from Claude (issue ${req.meta.issue})\n`,
      });
      return reply(req.id, `Added the page.\n${json({ status: 'done', summary: 'Added src/greeting.txt' })}`);
    }
    case 'qa':
      return reply(req.id, json({ result: 'pass', report: 'Checked the greeting.' }));
    case 'review':
      return reply(
        req.id,
        json({ verdict: 'approve', summary: 'Fine.', comments: [], interfaceChange: false, risk: 'low' }),
      );
    default:
      return null;
  }
};

describe('Relay full flow', () => {
  it('plans, develops on GitHub through Claude, then QA, review and merge', async () => {
    const s = await setup(goodSession);
    await s.engine.planner.generate(s.project.id);
    expect(s.store.getProject(s.project.id)!.status).toBe('plan_review');
    await s.engine.planner.approve(s.project.id);

    for (let i = 0; i < 30 && s.store.getProject(s.project.id)!.status !== 'done'; i++) {
      await s.engine.dispatcher.tick();
      await s.engine.dispatcher.idle();
    }
    const [task] = s.store.listTasks(s.project.id);
    expect(task).toMatchObject({ status: 'done', title: 'Greeting page', branch: 'task/1-greeting-page' });
    expect(s.store.getProject(s.project.id)!.status).toBe('done');
    expect(await git(['show', 'main:src/greeting.txt'], s.bare)).toBe('Hello from Claude (issue 1)');
    expect(s.fake.requests.map((r) => r.kind)).toEqual(['plan', 'develop', 'qa', 'review']);

    const develop = s.fake.requests[1]!;
    expect(develop.meta).toMatchObject({
      kind: 'develop',
      branch: 'task/1-greeting-page',
      base: 'main',
      issue: 1,
    });
    expect(develop.body).toContain('### Control Room → Claude · Develop #1 Greeting page');
    expect(develop.body).toContain('**to `task/1-greeting-page` only**');
    expect(s.fake.requests[2]!.meta).toMatchObject({ kind: 'qa', pr: task!.prNumber });

    const runs = s.store.listRuns(s.project.id);
    expect(runs.every((r) => r.provider === 'claude' && r.status === 'ok' && r.costUsd === 0)).toBe(true);
    const events = s.store.listEvents(s.project.id).map((e) => e.type);
    expect(events.filter((t) => t === 'relay.request')).toHaveLength(4);
    expect(events.filter((t) => t === 'relay.reply')).toHaveLength(4);
    expect(events).toContain('pr.opened');
  });

  it('handles a fix round: review requests changes, Claude pushes more commits to the same PR', async () => {
    let reviews = 0;
    let develops = 0;
    const s = await setup(async (req, bare) => {
      if (req.kind === 'develop') {
        develops++;
        await pushAsClaude(bare, req.meta.branch as string, {
          [`src/round-${develops}.txt`]: `round ${develops}\n`,
        });
        return reply(req.id, json({ status: 'done', summary: `Round ${develops}` }));
      }
      if (req.kind === 'review' && reviews++ === 0) {
        return reply(
          req.id,
          json({ verdict: 'request_changes', summary: 'Add round 2', comments: ['more'] }),
        );
      }
      return goodSession(req, bare);
    });
    await s.engine.planner.generate(s.project.id);
    await s.engine.planner.approve(s.project.id);
    for (let i = 0; i < 30 && s.store.getProject(s.project.id)!.status !== 'done'; i++) {
      await s.engine.dispatcher.tick();
      await s.engine.dispatcher.idle();
    }
    expect(s.fake.requests.map((r) => r.kind)).toEqual([
      'plan',
      'develop',
      'qa',
      'review',
      'develop',
      'qa',
      'review',
    ]);
    const [task] = s.store.listTasks(s.project.id);
    expect(task!.status).toBe('done');
    expect(s.fake.requests[4]!.meta).toMatchObject({ pr: task!.prNumber });
    expect(s.fake.requests[4]!.body).toContain('Reviewer requested changes: Add round 2');
    expect(await git(['show', 'main:src/round-1.txt'], s.bare)).toBe('round 1');
    expect(await git(['show', 'main:src/round-2.txt'], s.bare)).toBe('round 2');
    expect(s.store.listEvents(s.project.id).some((e) => e.type === 'pr.updated')).toBe(true);
  });

  it('asks you when Claude replies done without pushing anything', async () => {
    const s = await setup(async (req, bare) =>
      req.kind === 'develop'
        ? reply(req.id, json({ status: 'done', summary: 'Nothing to do' }))
        : goodSession(req, bare),
    );
    await s.engine.planner.generate(s.project.id);
    await s.engine.planner.approve(s.project.id);
    await s.engine.dispatcher.tick();
    await s.engine.dispatcher.idle();
    const [task] = s.store.listTasks(s.project.id);
    expect(task!.status).toBe('waiting');
    const [d] = s.store.listDecisions({ projectId: s.project.id, status: 'open' });
    expect(d!.title).toMatch(/without changing any files/);
  });

  it('stops waiting when the run is cancelled and tells the session to skip the request', async () => {
    const s = await setup(() => null); // the session never answers
    const cwd = await s.engine.workspace.sync(s.project);
    const controller = new AbortController();
    const progress: string[] = [];
    const run = s.engine.relay.provider.run({
      role: 'planner',
      systemPrompt: 'SYSTEM',
      prompt: 'PROMPT',
      cwd,
      access: 'read-only',
      signal: controller.signal,
      onProgress: (l) => progress.push(l),
    });
    for (let i = 0; i < 100 && s.fake.requests.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
    const [req] = s.fake.requests;
    expect(req!.kind).toBe('plan');
    controller.abort();
    await expect(run).rejects.toThrow(/aborted/);
    expect(progress).toContain('Waiting for Claude on PR #100');
    expect(s.engine.relay.mailbox.request(s.project.id, req!.id)).toMatchObject({
      cancelled: true,
      answeredAt: null,
    });
    expect(s.fake.comments.at(-1)!.body).toContain(`<!-- control-room:cancel {"id":"${req!.id}"} -->`);
    expect((await s.engine.relay.view(s.project.id)).pending).toEqual([]);

    // A late reply to the cancelled request is ignored.
    s.fake.addComment(100, 'me', reply(req!.id, 'too late'));
    await s.engine.relay.pollProject(s.project.id, true);
    expect(s.engine.relay.mailbox.request(s.project.id, req!.id)!.answeredAt).toBeNull();
  });

  it('cancels run requests left open by a restart, but keeps chat requests', async () => {
    const s = await setup(() => null);
    const run = s.engine.relay.request(s.project, {
      meta: { kind: 'review' },
      title: 'Review',
      summary: '',
      systemPrompt: '',
      prompt: '',
      origin: 'run',
    });
    const chat = await s.engine.relay.sendMessage(s.project.id, 'Hello');
    const r = await run;
    expect(chat.pending).toHaveLength(2);
    s.engine.relay.start();
    await s.engine.relay.stop();
    const view = await s.engine.relay.view(s.project.id);
    expect(view.pending.map((p) => p.kind)).toEqual(['chat']);
    expect(s.engine.relay.mailbox.request(s.project.id, r.id)!.cancelled).toBe(true);
  });
});
