import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { testContext } from './helpers';

async function setup() {
  const ctx = testContext();
  const app = await buildApp(ctx);
  return { ctx, app };
}

describe('API', () => {
  it('health', async () => {
    const { app } = await setup();
    expect((await app.inject('/api/health')).json()).toEqual({ ok: true });
  });

  it('creates, lists, updates and deletes projects', async () => {
    const { app } = await setup();
    const created = await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: { name: 'Skyrunner', brief: 'Port it', repo: 'me/skyrunner', generatePlan: false },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;

    const list = (await app.inject('/api/projects')).json();
    expect(list).toHaveLength(1);
    expect(list[0].stats.decisionsOpen).toBe(0);

    const detail = (await app.inject(`/api/projects/${id}`)).json();
    expect(detail.agents).toHaveLength(6);

    const patched = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${id}`,
      payload: { running: true, settings: { weeklyBudgetUsd: 50 } },
    });
    expect(patched.json().running).toBe(true);
    expect(patched.json().settings.weeklyBudgetUsd).toBe(50);

    expect((await app.inject({ method: 'DELETE', url: `/api/projects/${id}` })).statusCode).toBe(204);
    expect((await app.inject(`/api/projects/${id}`)).statusCode).toBe(404);
  });

  it('validates input', async () => {
    const { app } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: { name: '', repo: 'bad' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/name/);
  });

  it('answers a decision once and calls the engine hook', async () => {
    const { app, ctx } = await setup();
    const p = ctx.store.createProject({ name: 'X', brief: 'b', repo: 'a/b' });
    const d = ctx.store.createDecision({
      projectId: p.id,
      taskId: null,
      agentId: null,
      kind: 'question',
      from: 'Rio',
      ref: 'task #19',
      title: 'MIDI or OGG?',
      context: '',
      options: [
        { label: 'OGG', detail: '', action: 'answer' },
        { label: 'MIDI', detail: '', action: 'answer' },
      ],
      recommended: 0,
    });
    const called: string[] = [];
    ctx.hooks.onDecisionAnswered = async (id) => void called.push(id);
    const res = await app.inject({
      method: 'POST',
      url: `/api/decisions/${d.id}/answer`,
      payload: { optionIndex: 1, note: 'ok' },
    });
    expect(res.json().answer).toEqual({ optionIndex: 1, note: 'ok' });
    expect(called).toEqual([d.id]);
    const again = await app.inject({
      method: 'POST',
      url: `/api/decisions/${d.id}/answer`,
      payload: { optionIndex: 0 },
    });
    expect(again.statusCode).toBe(409);
    expect((await app.inject('/api/overview')).json().decisionsOpen).toBe(0);
  });

  it('masks the telegram token', async () => {
    const { app } = await setup();
    await app.inject({
      method: 'PUT',
      url: '/api/settings',
      payload: { telegramBotToken: '123:secretABCD', telegramChatId: '42' },
    });
    const s = (await app.inject('/api/settings')).json();
    expect(s.telegramBotToken).toBe('••••ABCD');
    await app.inject({ method: 'PUT', url: '/api/settings', payload: { telegramBotToken: '••••ABCD' } });
    expect((await app.inject('/api/settings')).json().telegramBotToken).toBe('••••ABCD');
  });
});
