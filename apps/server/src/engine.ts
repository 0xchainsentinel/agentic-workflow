import type { Config } from './config';
import type { EngineHooks } from './context';
import type { Store } from './db/store';
import { createGitHub, Tracker, type GitHubClient } from './github';
import { createProviders, type ProviderRegistry } from './providers';
import { AgentRunner } from './agents/runner';
import { Planner } from './agents/planner';
import { Workspace } from './agents/workspace';
import { Pipeline } from './agents/pipeline';
import { MergeGate } from './workflow/merge-gate';
import { Dispatcher } from './workflow/dispatcher';
import { DecisionHandler } from './workflow/decision-handler';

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
  const gate = new MergeGate(store, github, tracker);
  pipeline.onApproved = (task, review) => gate.handle(task, review);
  const decisions = new DecisionHandler(store, tracker, github, gate);
  const dispatcher = new Dispatcher(store, runner, pipeline, gate, config.DISPATCH_INTERVAL_MS);

  const hooks: EngineHooks = {
    generatePlan: (projectId) => planner.generate(projectId),
    approvePlan: async (projectId) => {
      await planner.approve(projectId);
      dispatcher.kick();
    },
    onDecisionAnswered: async (decisionId) => {
      await decisions.apply(decisionId);
      dispatcher.kick();
    },
    onProjectResumed: () => dispatcher.kick(),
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
    gate,
    decisions,
    dispatcher,
    start() {
      dispatcher.start();
    },
    async stop() {
      await dispatcher.stop();
    },
  };
}

export type Engine = ReturnType<typeof createEngine>;
