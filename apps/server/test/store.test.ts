import { describe, expect, it } from 'vitest';
import { testContext } from './helpers';
import { ensureTeam } from '../src/services/team';

describe('Store', () => {
  it('creates a project with default settings and a team', () => {
    const { store } = testContext();
    const p = store.createProject({ name: 'Game', brief: 'Port it', repo: 'me/game' });
    expect(p.settings.maxConcurrency).toBe(3);
    expect(p.settings.mergeRules.maxReviewRounds).toBe(2);
    ensureTeam(store, p);
    const roles = store.listAgents(p.id).map((a) => `${a.role}:${a.name}`);
    expect(roles).toEqual([
      'planner:Atlas',
      'developer:Nova',
      'developer:Rio',
      'developer:Kai',
      'qa:Vera',
      'reviewer:Sage',
    ]);
  });

  it('merges partial settings updates', () => {
    const { store } = testContext();
    const p = store.createProject({ name: 'X', brief: 'b', repo: 'a/b' });
    const u = store.updateProject(p.id, { settings: { mergeRules: { autoMerge: false } } });
    expect(u.settings.mergeRules.autoMerge).toBe(false);
    expect(u.settings.mergeRules.holdOnBuildConfig).toBe(true);
  });

  it('tracks tasks, timeline and stats', () => {
    const { store } = testContext();
    const p = store.createProject({ name: 'X', brief: 'b', repo: 'a/b' });
    const m = store.createMilestone(p.id, 'M1', 0);
    const t1 = store.createTask({ projectId: p.id, milestoneId: m.id, title: 'A', status: 'ready' });
    store.createTask({ projectId: p.id, milestoneId: m.id, title: 'B', status: 'ready' });
    store.updateTask(t1.id, { status: 'done' });
    store.addTimeline(t1.id, 'Merged', 'Auto-merged');
    const s = store.projectStats(p.id);
    expect(s.tasksTotal).toBe(2);
    expect(s.tasksDone).toBe(1);
    expect(s.shippedThisWeek).toBe(1);
    expect(s.currentMilestone).toEqual({ title: 'M1', position: 1, total: 1, percent: 50 });
    expect(store.getTask(t1.id)!.timeline.map((e) => e.stage)).toEqual(['Planned', 'Merged']);
  });

  it('sums run costs for the week', () => {
    const { store } = testContext();
    const p = store.createProject({ name: 'X', brief: 'b', repo: 'a/b' });
    ensureTeam(store, p);
    const a = store.listAgents(p.id)[0]!;
    const r = store.startRun({
      projectId: p.id,
      agentId: a.id,
      taskId: null,
      role: 'planner',
      provider: 'mock',
      model: '',
    });
    store.finishRun(r.id, { status: 'ok', costUsd: 1.234, inputTokens: 10, outputTokens: 5, summary: 'ok' });
    expect(store.spendSince('2000-01-01', p.id)).toBe(1.23);
  });

  it('publishes events on the bus', () => {
    const ctx = testContext();
    const seen: string[] = [];
    ctx.bus.subscribe((e) => seen.push(e.type));
    ctx.store.createProject({ name: 'X', brief: 'b', repo: 'a/b' });
    expect(seen).toEqual(['project.created']);
  });
});
