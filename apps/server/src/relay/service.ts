import { setTimeout as sleep } from 'node:timers/promises';
import {
  RELAY_BRANCH,
  type Project,
  type ProjectRelay,
  type RelaySettings,
  type RelaySettingsResponse,
} from '@control-room/shared';
import type { Config } from '../config';
import type { Store } from '../db/store';
import type { Planner } from '../agents/planner';
import type { Workspace } from '../agents/workspace';
import { parseOutput, planSchema } from '../agents/output';
import { PLANNER_SYSTEM, plannerPrompt } from '../agents/prompts';
import type { ProviderRegistry } from '../providers';
import type { RelayGitHub } from './github';
import {
  isOpen,
  Mailbox,
  RelayHttpError,
  toRelayRequest,
  type NewRequest,
  type StoredRequest,
} from './mailbox';
import { chatInstructions, FINALISE_NOTE, setupPrompt } from './prompt';
import { RelayProvider } from './provider';
import { getRelaySettings, putRelaySettings } from './settings';

export interface RelayDeps {
  /** Test double for the relay's GitHub calls (also makes the relay available without a token). */
  github?: RelayGitHub;
  /** How often to poll the mailbox PR for replies. Default RELAY_POLL_MS or 10 s. */
  pollMs?: number;
}

export function abortError(message = 'Relay request aborted') {
  const e = new Error(message);
  e.name = 'AbortError';
  return e;
}

/**
 * The relay's moving parts: the mailbox, a poller shared by everyone waiting for replies, the
 * planning chat and "Finalise plan", and the `claude` provider that goes through the mailbox.
 */
export class RelayService {
  readonly mailbox: Mailbox;
  readonly provider: RelayProvider;
  readonly pollMs: number;
  planner: Planner | null = null;
  workspace: Workspace | null = null;
  private timer: NodeJS.Timeout | null = null;
  private polls = new Map<string, Promise<void>>();
  private lastPoll = new Map<string, number>();

  constructor(
    readonly config: Config,
    readonly store: Store,
    deps: RelayDeps = {},
  ) {
    this.mailbox = new Mailbox(config, store, deps.github);
    this.pollMs = deps.pollMs ?? (Number(process.env.RELAY_POLL_MS) || 10_000);
    this.provider = new RelayProvider(this);
  }

  /** Engine wiring: the planner (for saving finalised plans) and the workspace (git lock). */
  bind(deps: { planner: Planner; workspace: Workspace }) {
    this.planner = deps.planner;
    this.workspace = deps.workspace;
  }

  /**
   * `claude` goes through the relay while the connection setting is `relay`. Checked on every
   * call, so switching in Settings applies to the next run.
   */
  wrap(registry: ProviderRegistry): ProviderRegistry {
    return (id) =>
      id === 'claude' && getRelaySettings(this.store).connection === 'relay' ? this.provider : registry(id);
  }

  start() {
    // Provider runs don't survive a restart; their requests can't be answered into anything.
    for (const p of this.store.listProjects()) {
      const stale = this.mailbox.state(p.id).requests.filter((r) => isOpen(r) && r.origin === 'run');
      for (const r of stale) void this.mailbox.cancel(p, r.id).catch(() => undefined);
    }
    this.timer = setInterval(() => void this.tick(), this.pollMs);
    this.timer.unref?.();
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await Promise.allSettled([...this.polls.values()]);
  }

  /** Polls every project with open requests. */
  async tick() {
    await Promise.allSettled(
      this.store
        .listProjects()
        .filter((p) => this.mailbox.state(p.id).requests.some(isOpen))
        .map((p) => this.pollProject(p.id)),
    );
  }

  /** One poll per project at a time, at most about once per poll interval. Never throws. */
  pollProject(projectId: string, force = false): Promise<void> {
    const inFlight = this.polls.get(projectId);
    if (inFlight) return inFlight;
    if (!force && Date.now() - (this.lastPoll.get(projectId) ?? 0) < this.pollMs / 2)
      return Promise.resolve();
    const run = this.pollOnce(projectId).finally(() => {
      this.lastPoll.set(projectId, Date.now());
      this.polls.delete(projectId);
    });
    this.polls.set(projectId, run);
    return run;
  }

  private async pollOnce(projectId: string) {
    const project = this.store.getProject(projectId);
    if (!project || !this.mailbox.availability(project).available) return;
    let answered: StoredRequest[];
    try {
      answered = await this.mailbox.collect(project);
      if (this.mailbox.state(projectId).error?.startsWith('Polling:')) this.mailbox.setError(projectId, null);
    } catch (e) {
      this.reportError(project, `Polling: ${(e as Error).message}`);
      return;
    }
    for (const r of answered) {
      this.store.addEvent({
        projectId,
        taskId: r.taskId,
        type: 'relay.reply',
        message: `Claude replied: ${r.title}`,
      });
      if (r.origin === 'chat' || r.origin === 'finalise') {
        this.mailbox.addMessage(projectId, 'claude', r.reply ?? '', r.id);
      }
      if (r.origin === 'finalise') this.applyPlan(projectId, r);
    }
  }

  private reportError(project: Project, message: string) {
    const before = this.mailbox.state(project.id).error;
    this.mailbox.setError(project.id, message);
    if (before !== message) {
      this.store.addEvent({
        projectId: project.id,
        type: 'relay.error',
        message: `Claude relay: ${message}`,
      });
    }
  }

  /** Posts a request and publishes `relay.request`. */
  async request(project: Project, req: NewRequest): Promise<StoredRequest> {
    try {
      const r = await this.mailbox.post(project, req);
      this.store.addEvent({
        projectId: project.id,
        taskId: r.taskId,
        type: 'relay.request',
        message: `Asked Claude on the relay PR: ${r.title}`,
      });
      return r;
    } catch (e) {
      if (!(e instanceof RelayHttpError)) this.reportError(project, (e as Error).message);
      throw e;
    }
  }

  /** Resolves with the answered request; rejects with an AbortError when `signal` aborts. */
  async waitForReply(project: Project, id: string, signal?: AbortSignal): Promise<StoredRequest> {
    for (;;) {
      if (signal?.aborted) {
        await this.mailbox.cancel(project, id);
        throw abortError();
      }
      const r = this.mailbox.request(project.id, id);
      if (!r) throw new Error(`Relay request ${id} disappeared`);
      if (r.answeredAt) return r;
      if (r.cancelled) throw abortError('Relay request was cancelled');
      await this.pollProject(project.id);
      const after = this.mailbox.request(project.id, id);
      if (after?.answeredAt) return after;
      await sleep(this.pollMs, undefined, { signal }).catch(() => undefined);
    }
  }

  /* ------------------------------ API ------------------------------ */

  private project(projectId: string): Project {
    const p = this.store.getProject(projectId);
    if (!p) throw new RelayHttpError(404, 'Project not found');
    return p;
  }

  async settings(): Promise<RelaySettingsResponse> {
    const live = this.mailbox.githubLive();
    const githubLogin = live ? await this.mailbox.github.login().catch(() => null) : null;
    return { ...getRelaySettings(this.store), githubLive: live, githubLogin };
  }

  async putSettings(patch: Partial<RelaySettings>): Promise<RelaySettingsResponse> {
    putRelaySettings(this.store, patch);
    return this.settings();
  }

  async view(projectId: string): Promise<ProjectRelay> {
    const project = this.project(projectId);
    const { available, reason } = this.mailbox.availability(project);
    const s = this.mailbox.state(projectId);
    const login = available ? await this.mailbox.github.login().catch(() => null) : null;
    const architecture = available && s.prNumber ? await this.mailbox.readArchitecture(project) : null;
    return {
      available,
      reason,
      connection: getRelaySettings(this.store).connection,
      started: s.prNumber !== null,
      branch: RELAY_BRANCH,
      prNumber: s.prNumber,
      prUrl: s.prUrl,
      lastReplyAt: s.lastReplyAt,
      pending: s.requests.filter(isOpen).map(toRelayRequest),
      messages: s.messages,
      architecture,
      setupPrompt: setupPrompt({ project, login, prNumber: s.prNumber, prUrl: s.prUrl }),
      finalising: s.requests.some((r) => r.origin === 'finalise' && isOpen(r)),
      error: s.error,
    };
  }

  /** Creates the relay branch and draft PR (idempotent). */
  async startProject(projectId: string): Promise<ProjectRelay> {
    const project = this.project(projectId);
    this.mailbox.assertAvailable(project);
    try {
      await this.mailbox.ensure(project);
    } catch (e) {
      if (e instanceof RelayHttpError) throw e;
      this.reportError(project, (e as Error).message);
      throw new RelayHttpError(502, (e as Error).message);
    }
    return this.view(projectId);
  }

  /** A planning chat message: posted as a `chat` request; the reply joins the conversation. */
  async sendMessage(projectId: string, body: string): Promise<ProjectRelay> {
    const project = this.project(projectId);
    this.mailbox.assertAvailable(project);
    const r = await this.request(project, {
      meta: { kind: 'chat' },
      title: 'Planning message',
      summary: body
        .trim()
        .split('\n')
        .map((l) => `> ${l}`)
        .join('\n'),
      systemPrompt: chatInstructions(project),
      prompt: body.trim(),
      origin: 'chat',
    }).catch(this.asHttp);
    this.mailbox.addMessage(projectId, 'you', body.trim(), r.id);
    return this.view(projectId);
  }

  /** "Finalise plan": the planner prompt as a `plan` request; the reply becomes the draft plan. */
  async finalise(projectId: string): Promise<ProjectRelay> {
    const project = this.project(projectId);
    if (project.status !== 'draft' && project.status !== 'plan_review') {
      throw new RelayHttpError(
        409,
        project.status === 'planning' ? 'A plan is already being written' : 'The plan is already approved',
      );
    }
    this.mailbox.assertAvailable(project);
    if (this.mailbox.state(projectId).requests.some((r) => r.origin === 'finalise' && isOpen(r))) {
      throw new RelayHttpError(409, 'Already waiting for Claude to finalise the plan');
    }
    const r = await this.request(project, {
      meta: { kind: 'plan' },
      title: `Plan · ${project.name}`,
      summary: 'Turn our planning conversation into the project plan.',
      systemPrompt: PLANNER_SYSTEM,
      prompt: `${plannerPrompt(project, this.store.listTasks(projectId))}\n\n${FINALISE_NOTE}`,
      origin: 'finalise',
    }).catch(this.asHttp);
    this.mailbox.addMessage(projectId, 'you', 'Finalise the plan.', r.id);
    return this.view(projectId);
  }

  private asHttp = (e: unknown): never => {
    if (e instanceof RelayHttpError) throw e;
    throw new RelayHttpError(502, (e as Error).message);
  };

  /** Saves a finalise reply as the draft plan; the project goes to plan review. */
  private applyPlan(projectId: string, r: StoredRequest) {
    const project = this.store.getProject(projectId);
    if (!project) return;
    try {
      if (!this.planner) throw new Error('The planner is not available');
      if (project.status !== 'draft' && project.status !== 'plan_review') {
        throw new Error(`Ignored Claude's plan: the project is ${project.status.replace('_', ' ')}`);
      }
      const plan = parseOutput(planSchema, r.reply ?? '');
      const { milestones, tasks } = this.planner.savePlan(projectId, plan);
      this.store.updateProject(projectId, { status: 'plan_review' });
      const planner = this.store.listAgents(projectId).find((a) => a.role === 'planner');
      if (planner) {
        this.store.updateAgent(planner.id, {
          status: 'idle',
          activity: 'Plan ready for your approval',
          currentTaskId: null,
        });
      }
      this.store.addEvent({
        projectId,
        agentId: planner?.id ?? null,
        type: 'plan.ready',
        message: `Claude planned ${milestones} milestones and ${tasks} tasks`,
      });
    } catch (e) {
      this.reportError(project, `Plan: ${(e as Error).message}`);
    }
  }
}
