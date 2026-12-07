import type { Config } from './config';
import type { EngineHooks } from './context';
import type { Store } from './db/store';
import { createGitHub, Tracker, type GitHubClient } from './github';
import { createProviders, type ProviderRegistry } from './providers';
import { AgentRunner } from './agents/runner';
import { Planner } from './agents/planner';
import { Workspace } from './agents/workspace';
import { Pipeline } from './agents/pipeline';

/** Wires the workflow together. Tests pass their own GitHub client and providers. */
export function createEngine(
  config: Config,
  store: Store,
  deps: { github?: GitHubClient; providers?: ProviderRegistry } = {},
) {
  const github = deps.github ?? createGitHub(config);
  const providers = deps.providers ?? createProviders();
  const tracker = new Tracker(store, github);
  const workspace = new Workspace(config.dataDir, github);
  const runner = new AgentRunner(store, providers, config);
  const planner = new Planner(store, runner, workspace, tracker);
  const pipeline = new Pipeline(store, runner, workspace, tracker, github);

  const hooks: EngineHooks = {
    generatePlan: (projectId) => planner.generate(projectId),
    approvePlan: (projectId) => planner.approve(projectId),
    createIssueForTask: (taskId) => tracker.publishTask(taskId),
  };

  return {
    hooks,
    github,
    tracker,
    workspace,
    runner,
    planner,
    pipeline,
    start() {},
    async stop() {
      runner.cancelAll();
    },
  };
}

export type Engine = ReturnType<typeof createEngine>;
