import path from 'node:path';
import type { AgentRole, Project, RelayRequestKind, Task } from '@control-room/shared';
import { git } from '../lib/git';
import type { AgentProvider, AgentRunRequest, AgentRunResult } from '../providers/types';
import type { RelayService } from './service';

const KIND: Record<AgentRole, RelayRequestKind> = {
  planner: 'plan',
  developer: 'develop',
  qa: 'qa',
  reviewer: 'review',
};

/**
 * The `claude` provider over the relay: posts the run as a request on the mailbox PR and waits
 * for the Claude Code on the web session to reply. For `develop` it pushes the worktree's branch
 * first and fetches Claude's commits after, so the pipeline continues as if a local agent had
 * edited the worktree.
 */
export class RelayProvider implements AgentProvider {
  readonly id = 'claude' as const;

  constructor(private relay: RelayService) {}

  /** Runs only get a cwd; it is always DATA_DIR/repos/<projectId>/(main|wt/<branch>). */
  projectFor(cwd: string): Project | null {
    const rel = path.relative(path.join(this.relay.config.dataDir, 'repos'), cwd);
    const id = rel.split(path.sep)[0];
    if (!id || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    return this.relay.store.getProject(id);
  }

  async run(req: AgentRunRequest): Promise<AgentRunResult> {
    const project = this.projectFor(req.cwd);
    if (!project) throw new Error('Claude relay: could not tell which project this run belongs to');
    const { available, reason } = this.relay.mailbox.availability(project);
    if (!available) throw new Error(`Claude relay is not available for ${project.name}: ${reason}`);
    if (req.signal?.aborted) throw new Error('Relay run aborted before it started');

    const kind = KIND[req.role];
    const code = kind !== 'plan';
    const branch = code ? await git(['rev-parse', '--abbrev-ref', 'HEAD'], req.cwd) : undefined;
    const task = branch ? this.relay.store.listTasks(project.id).find((t) => t.branch === branch) : undefined;

    if (kind === 'develop') {
      req.onProgress?.(`Pushing ${branch} for Claude`);
      await this.withLock(project, async () => {
        // A conflicted merge of the base (fix rounds) is left for Claude to redo on its side.
        const merging = await git(['rev-parse', '-q', '--verify', 'MERGE_HEAD'], req.cwd).then(
          () => true,
          () => false,
        );
        if (merging) await git(['merge', '--abort'], req.cwd).catch(() => undefined);
        await git(['push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`], req.cwd);
      });
    }

    const request = await this.relay.request(project, {
      meta: code
        ? {
            kind,
            branch,
            base: project.baseBranch,
            issue: task?.issueNumber ?? null,
            pr: task?.prNumber ?? null,
          }
        : { kind },
      title: title(kind, project, task),
      summary: summary(kind, project, task, branch),
      systemPrompt: req.systemPrompt,
      prompt: req.prompt,
      origin: 'run',
      taskId: task?.id ?? null,
    });
    const pr = this.relay.mailbox.state(project.id).prNumber;
    req.onProgress?.(`Waiting for Claude on PR #${pr}`);

    const answered = await this.relay.waitForReply(project, request.id, req.signal);
    req.onProgress?.('Claude replied');

    if (kind === 'develop') {
      await this.withLock(project, async () => {
        // The worktree is Control Room's scratch clone (DATA_DIR/repos/<project>/wt/<branch>), never
        // your files. It becomes exactly what Claude pushed; ignored files (node_modules) stay.
        // --refmap= keeps origin/<branch> where it was, so the pipeline still sees Claude's commits
        // as new work (commit-and-push pushes nothing, then opens/updates the PR).
        await git(['fetch', '--quiet', '--refmap=', 'origin', `refs/heads/${branch}`], req.cwd);
        await git(['reset', '--quiet', '--hard', 'FETCH_HEAD'], req.cwd);
        await git(['clean', '-fdq'], req.cwd);
      });
    }

    return { text: answered.reply ?? '', costUsd: 0, inputTokens: 0, outputTokens: 0, costEstimated: true };
  }

  /** The workspace's per-project git lock (push/fetch touch the shared clone's refs). */
  private withLock<T>(project: Project, fn: () => Promise<T>): Promise<T> {
    const ws = this.relay.workspace;
    if (!ws) return fn();
    // Private on Workspace; borrowed so relay git work queues with the pipeline's.
    return ws['withLock'](project.id, fn) as Promise<T>;
  }
}

const ref = (task: Task | undefined) =>
  task ? `#${task.issueNumber ?? '?'} ${task.title}` : '(unknown task)';

function title(kind: RelayRequestKind, project: Project, task: Task | undefined): string {
  switch (kind) {
    case 'plan':
      return `Plan · ${project.name}`;
    case 'develop':
      return `Develop ${ref(task)}`;
    case 'qa':
      return `QA ${ref(task)}`;
    case 'review':
      return `Review ${ref(task)}`;
    case 'chat':
      return 'Planning message';
  }
}

function summary(kind: RelayRequestKind, project: Project, task: Task | undefined, branch?: string): string {
  const pr = task?.prNumber ? ` (PR #${task.prNumber})` : '';
  switch (kind) {
    case 'plan':
      return `Write the plan for **${project.name}** from its brief.`;
    case 'develop':
      return `Build task ${ref(task)} on \`${branch}\`.`;
    case 'qa':
      return `Test task ${ref(task)}${pr} on \`${branch}\`.`;
    case 'review':
      return `Review task ${ref(task)}${pr} on \`${branch}\`.`;
    case 'chat':
      return '';
  }
}
