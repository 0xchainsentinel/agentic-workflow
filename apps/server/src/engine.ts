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
import { RelayService, type RelayDeps } from './relay/service';

/** Wires the workflow together. Tests pass their own GitHub client and providers. */
export function createEngine(
  config: Config,
  store: Store,
  deps: { github?: GitHubClient; providers?: ProviderRegistry; relay?: RelayDeps } = {},
) {
  const github = deps.github ?? createGitHub(config);
  const relay = new RelayService(config, store, deps.relay); // Claude relay (docs/claude-relay.md)
  const providers = relay.wrap(deps.providers ?? createProviders());
  const tracker = new Tracker(store, github);
  const workspace = new Workspace(config.dataDir, github);
  const runner = new AgentRunner(store, providers, config);
  const planner = new Planner(store, runner, workspace, tracker);
  const pipeline = new Pipeline(store, runner, workspace, tracker, github);
  const gate = new MergeGate(store, github, tracker);
  pipeline.onApproved = (task, review) => gate.handle(task, review);
  relay.bind({ planner, workspace });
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
    cancelTask: async (taskId) => {
      const task = store.getTask(taskId)!;
      const project = store.getProject(task.projectId)!;
      for (const d of store.listDecisions({ projectId: project.id, status: 'open' })) {
        if (d.taskId === task.id) store.cancelDecision(d.id);
      }
      for (const a of store.listAgents(project.id)) {
        if (a.currentTaskId === task.id && a.status === 'waiting') {
          store.updateAgent(a.id, { status: 'idle', currentTaskId: null, activity: '' });
        }
      }
      if (task.prNumber) await github.closePullRequest(project.repo, task.prNumber).catch(() => undefined);
      await tracker.setStatus(task.id, 'cancelled', { resumeStatus: null });
      store.addEvent({
        projectId: project.id,
        taskId: task.id,
        type: 'task.cancelled',
        message: `You cancelled ${task.title}`,
      });
      dispatcher.kick();
    },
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
    relay,
    start() {
      relay.start();
      dispatcher.start();
    },
    async stop() {
      await dispatcher.stop();
      await relay.stop();
    },
  };
}

export type Engine = ReturnType<typeof createEngine>;
