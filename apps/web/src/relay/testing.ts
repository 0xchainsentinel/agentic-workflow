/** Test helpers for the relay UI: fixtures and a routed fetch mock. Not imported by the app. */
import { vi } from 'vitest';
import {
  DEFAULT_MERGE_RULES,
  type ProjectDetail,
  type ProjectRelay,
  type ProjectStatus,
  type RelaySettingsResponse,
} from '@control-room/shared';

export const settings = (over: Partial<RelaySettingsResponse> = {}): RelaySettingsResponse => ({
  connection: 'relay',
  replyAuthors: [],
  githubLive: true,
  githubLogin: 'octo',
  ...over,
});

export const relay = (over: Partial<ProjectRelay> = {}): ProjectRelay => ({
  available: true,
  reason: null,
  connection: 'relay',
  started: false,
  branch: 'control-room/relay',
  prNumber: null,
  prUrl: null,
  lastReplyAt: null,
  pending: [],
  messages: [],
  architecture: null,
  setupPrompt: 'Subscribe to PR #7 and answer every Control Room request.',
  finalising: false,
  error: null,
  ...over,
});

export const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

export function project(status: ProjectStatus = 'draft'): ProjectDetail {
  const now = new Date().toISOString();
  return {
    project: {
      id: 'p1',
      name: 'Skyrunner',
      brief: 'A platformer',
      repo: 'octo/skyrunner',
      baseBranch: 'main',
      status,
      running: false,
      settings: {
        maxConcurrency: 2,
        developerCount: 2,
        weeklyBudgetUsd: 50,
        mergeRules: DEFAULT_MERGE_RULES,
      } as ProjectDetail['project']['settings'],
      briefUpdatedAt: now,
      createdAt: now,
      updatedAt: now,
    },
    stats: {
      agentsWorking: 0,
      decisionsOpen: 0,
      tasksTotal: 0,
      tasksDone: 0,
      shippedThisWeek: 0,
      spendThisWeekUsd: 0,
      currentMilestone: null,
    },
    agents: [],
    milestones: [],
    tasks: [],
    decisions: [],
    events: [],
  };
}

export interface Call {
  method: string;
  url: string;
  body: unknown;
}

type Handler = (call: Call) => unknown;

/** Stub fetch: `routes` maps "METHOD /url" to a JSON value or a handler; anything else gets `{}`. */
export function mockFetch(routes: Record<string, Handler | object>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const call = { method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined };
      calls.push(call);
      const route = routes[`${method} ${url}`];
      if (route === undefined) return new Response('{}');
      const value = typeof route === 'function' ? (route as Handler)(call) : route;
      if (value instanceof Response) return value;
      return new Response(JSON.stringify(value));
    }),
  );
  return calls;
}
