import { isLocalRepo } from '@control-room/shared';
import type { Store } from '../db/store';
import type { Tracker } from '../github';
import { parseOutput, planSchema, type PlanOutput } from './output';
import { PLANNER_SYSTEM, plannerPrompt } from './prompts';
import type { AgentRunner } from './runner';
import type { Workspace } from './workspace';

/** Brief → draft plan (milestones + tasks) → your approval → GitHub issues. */
export class Planner {
  private inFlight = new Set<string>();

  constructor(
    private store: Store,
    private runner: AgentRunner,
    private workspace: Workspace,
    private tracker: Tracker,
  ) {}

  async generate(projectId: string): Promise<void> {
    if (this.inFlight.has(projectId)) return;
    this.inFlight.add(projectId);
    const project = this.store.getProject(projectId);
    const planner = project && this.store.listAgents(projectId).find((a) => a.role === 'planner');
    if (!project || !planner) {
      this.inFlight.delete(projectId);
      return;
    }
    this.store.updateProject(projectId, { status: 'planning' });
    this.store.addEvent({
      projectId,
      agentId: planner.id,
      type: 'plan.started',
      message: `${planner.name} is writing the plan`,
    });

    try {
      const cwd = await this.workspace.sync(project);
      const result = await this.runner.run(planner, {
        taskId: null,
        systemPrompt: PLANNER_SYSTEM,
        prompt: plannerPrompt(project, this.store.listTasks(projectId)),
        cwd,
        access: 'read-only',
        activity: 'Writing the plan',
      });
      const plan = parseOutput(planSchema, result.text);
      const { milestones, tasks } = this.savePlan(projectId, plan);
      this.store.updateProject(projectId, { status: 'plan_review' });
      this.store.updateAgent(planner.id, {
        status: 'idle',
        activity: 'Plan ready for your approval',
        currentTaskId: null,
      });
      this.store.addEvent({
        projectId,
        agentId: planner.id,
        type: 'plan.ready',
        message: `${planner.name} planned ${milestones} milestones and ${tasks} tasks`,
      });
    } catch (e) {
      const msg = (e as Error).message;
      this.store.updateProject(projectId, { status: 'draft' });
      this.store.updateAgent(planner.id, { status: 'idle', activity: '', currentTaskId: null });
      this.store.addEvent({ projectId, agentId: planner.id, type: 'plan.failed', message: msg });
    } finally {
      this.inFlight.delete(projectId);
    }
  }

  /** Replaces any draft plan with this one. Returns counts. */
  savePlan(projectId: string, plan: PlanOutput): { milestones: number; tasks: number } {
    return this.store.tx(() => {
      this.store.clearDraftPlan(projectId);
      const offset = this.store.listMilestones(projectId).length;
      const idByKey = new Map<string, string>();
      const created: { id: string; deps: string[] }[] = [];
      plan.milestones.forEach((m, mi) => {
        const ms = this.store.createMilestone(projectId, m.title, offset + mi);
        for (const t of m.tasks) {
          const task = this.store.createTask({
            projectId,
            milestoneId: ms.id,
            title: t.title,
            body: t.body,
            acceptanceCriteria: t.acceptanceCriteria,
            status: 'draft',
          });
          idByKey.set(t.key, task.id);
          created.push({ id: task.id, deps: t.dependsOn });
        }
      });
      for (const c of created) {
        const deps = c.deps
          .map((k) => idByKey.get(k))
          .filter((id): id is string => Boolean(id) && id !== c.id);
        if (deps.length) this.store.updateTask(c.id, { dependsOn: deps });
      }
      return { milestones: plan.milestones.length, tasks: created.length };
    });
  }

  /** Publishes draft tasks as GitHub issues and starts the project. */
  async approve(projectId: string): Promise<void> {
    const planner = this.store.listAgents(projectId).find((a) => a.role === 'planner');
    const count = await this.tracker.publishPlan(projectId);
    this.store.updateProject(projectId, { status: 'active', running: true });
    if (planner) this.store.updateAgent(planner.id, { activity: 'Plan approved; watching progress' });
    this.store.addEvent({
      projectId,
      agentId: planner?.id ?? null,
      type: 'plan.approved',
      message: `You approved the plan; ${count} ${
        isLocalRepo(this.store.getProject(projectId)!.repo) ? 'tasks queued' : 'issues created on GitHub'
      }`,
    });
  }
}
