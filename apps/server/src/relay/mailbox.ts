import { randomBytes } from 'node:crypto';
import {
  isLocalRepo,
  RELAY_BRANCH,
  RELAY_REPLY_MARK,
  RELAY_REQUEST_MARK,
  type Project,
  type RelayMessage,
  type RelayRequest,
  type RelayRequestKind,
} from '@control-room/shared';
import type { Config } from '../config';
import type { Store } from '../db/store';
import { newId, nowIso } from '../lib/ids';
import { OctokitRelayGitHub, type RelayComment, type RelayGitHub } from './github';
import { ARCHITECTURE_PATH, kindRules, RELAY_CANCEL_MARK, replyMarker } from './prompt';
import { getRelaySettings, projectKey, readKey, writeKey } from './settings';

/** Who is waiting for a request: a provider run, the planning chat, or "Finalise plan". */
export type RequestOrigin = 'run' | 'chat' | 'finalise';

export interface StoredRequest extends RelayRequest {
  origin: RequestOrigin;
  taskId: string | null;
  reply: string | null;
  replyCommentId: number | null;
}

/** Per-project relay state, JSON in settings under `relay.project.<projectId>`. */
export interface MailboxState {
  prNumber: number | null;
  prUrl: string | null;
  requests: StoredRequest[];
  messages: RelayMessage[];
  lastReplyAt: string | null;
  error: string | null;
}

/** Request metadata in the marker line. */
export interface RequestMeta {
  kind: RelayRequestKind;
  branch?: string;
  base?: string;
  issue?: number | null;
  pr?: number | null;
}

export interface NewRequest {
  meta: RequestMeta;
  title: string;
  /** Visible text under the heading (the chat message, a task summary). */
  summary: string;
  systemPrompt: string;
  prompt: string;
  origin: RequestOrigin;
  taskId?: string | null;
}

/** GitHub refuses comments over 65536 characters. */
const MAX_COMMENT = 60_000;
const MAX_REQUESTS = 300;
const MAX_MESSAGES = 500;
/** Comments are listed from a bit before the oldest open request (clock skew). */
const SINCE_SLACK_MS = 5 * 60_000;
const ARCHITECTURE_TTL_MS = 60_000;

export class RelayHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const newRequestId = () => `rq_${randomBytes(16).toString('hex')}`;

const emptyState = (): MailboxState => ({
  prNumber: null,
  prUrl: null,
  requests: [],
  messages: [],
  lastReplyAt: null,
  error: null,
});

/** JSON that can't end an HTML comment early. */
const safeJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');

export function formatRequest(id: string, req: NewRequest): string {
  const meta = Object.fromEntries(Object.entries({ id, ...req.meta }).filter(([, v]) => v !== undefined));
  const head = [
    `<!-- ${RELAY_REQUEST_MARK} ${safeJson(meta)} -->`,
    `### Control Room → Claude · ${req.title}`,
    '',
    req.summary.trim(),
    '',
    kindRules(req.meta.kind, req.meta),
    '',
    '<details><summary>Instructions</summary>',
    '',
    '',
  ].join('\n');
  const tail = ['', '</details>', '', `Reply with one comment that starts with \`${replyMarker(id)}\`.`].join(
    '\n',
  );
  let instructions = `${req.systemPrompt.trim()}\n\n---\n\n${req.prompt.trim()}`;
  const room = MAX_COMMENT - head.length - tail.length - 200;
  if (instructions.length > room) {
    instructions =
      instructions.slice(0, Math.max(0, room)) +
      '\n\n[truncated to fit a GitHub comment; read the branch / PR diff for the rest]';
  }
  // Keep code fences inside the details block balanced so the reply hint renders.
  if ((instructions.match(/```/g)?.length ?? 0) % 2 === 1) instructions += '\n```';
  return `${head}${instructions}${tail}`;
}

/** `{ id, text }` when the comment is a relay reply (marker on its first line). */
export function parseReply(body: string): { id: string; text: string } | null {
  const m = new RegExp(`^\\s*<!--\\s*${RELAY_REPLY_MARK}\\s+(\\{[^\\n]*?\\})\\s*-->`).exec(body);
  if (!m) return null;
  try {
    const meta = JSON.parse(m[1]!) as { id?: unknown };
    if (typeof meta.id !== 'string') return null;
    return { id: meta.id, text: body.slice(m.index + m[0].length).trim() };
  } catch {
    return null;
  }
}

export const toRelayRequest = (r: StoredRequest): RelayRequest => ({
  id: r.id,
  kind: r.kind,
  title: r.title,
  createdAt: r.createdAt,
  commentId: r.commentId,
  answeredAt: r.answeredAt,
  cancelled: r.cancelled,
});

export const isOpen = (r: StoredRequest) => !r.answeredAt && !r.cancelled;

/**
 * One project's mailbox: the relay branch + draft PR on GitHub, the requests posted there and the
 * replies collected from it. All state is in the settings table; every change re-reads it first
 * (synchronously), so concurrent runs can't overwrite each other.
 */
export class Mailbox {
  private gh: RelayGitHub | null;
  private injected: boolean;
  private architecture = new Map<string, { text: string | null; at: number }>();

  constructor(
    private config: Config,
    private store: Store,
    github?: RelayGitHub,
  ) {
    this.injected = Boolean(github);
    this.gh = github ?? (config.GITHUB_TOKEN ? new OctokitRelayGitHub(config.GITHUB_TOKEN) : null);
  }

  /** Live GitHub with a token, or a test double. */
  githubLive(): boolean {
    return this.injected || (this.config.GITHUB_MODE === 'live' && Boolean(this.config.GITHUB_TOKEN));
  }

  get github(): RelayGitHub {
    if (!this.gh) throw new RelayHttpError(400, 'GITHUB_TOKEN is not set');
    return this.gh;
  }

  availability(project: Project): { available: boolean; reason: string | null } {
    const no = (reason: string) => ({ available: false, reason });
    if (isLocalRepo(project.repo))
      return no('This project is a local folder; the relay needs a GitHub repository (owner/name).');
    if (!this.injected) {
      if (this.config.GITHUB_MODE !== 'live')
        return no('GitHub is in fake mode (GITHUB_MODE=fake); the relay needs GITHUB_MODE=live.');
      if (!this.config.GITHUB_TOKEN) return no('GITHUB_TOKEN is not set; the relay posts to GitHub with it.');
    }
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(project.repo))
      return no(`"${project.repo}" is not a GitHub owner/name repository.`);
    return { available: true, reason: null };
  }

  assertAvailable(project: Project) {
    const a = this.availability(project);
    if (!a.available) throw new RelayHttpError(400, `Claude relay is not available: ${a.reason}`);
  }

  /* ------------------------------ state ------------------------------ */

  state(projectId: string): MailboxState {
    const raw = readKey(this.store, projectKey(projectId));
    if (!raw) return emptyState();
    try {
      return { ...emptyState(), ...(JSON.parse(raw) as Partial<MailboxState>) };
    } catch {
      return emptyState();
    }
  }

  update(projectId: string, fn: (s: MailboxState) => void): MailboxState {
    return this.store.tx(() => {
      const s = this.state(projectId);
      fn(s);
      s.requests = s.requests.slice(-MAX_REQUESTS);
      s.messages = s.messages.slice(-MAX_MESSAGES);
      writeKey(this.store, projectKey(projectId), JSON.stringify(s));
      return s;
    });
  }

  request(projectId: string, id: string): StoredRequest | null {
    return this.state(projectId).requests.find((r) => r.id === id) ?? null;
  }

  addMessage(projectId: string, from: RelayMessage['from'], body: string, requestId: string | null) {
    this.update(projectId, (s) => {
      s.messages.push({ id: newId('rm'), from, body, at: nowIso(), requestId });
    });
  }

  setError(projectId: string, error: string | null) {
    return this.update(projectId, (s) => {
      s.error = error;
    });
  }

  /* ------------------------------ GitHub ------------------------------ */

  /** Creates the relay branch (with a small README) and the draft mailbox PR if needed. */
  async ensure(project: Project): Promise<MailboxState> {
    this.assertAvailable(project);
    const gh = this.github;
    const repo = project.repo;
    if (!(await gh.branchSha(repo, RELAY_BRANCH))) {
      const base = await gh.branchSha(repo, project.baseBranch);
      if (!base) throw new Error(`Base branch ${project.baseBranch} not found on ${repo}`);
      await gh.createBranch(repo, RELAY_BRANCH, base);
    }
    if ((await gh.readFile(repo, RELAY_BRANCH, '.control-room/README.md')) === null) {
      await gh.writeFile(
        repo,
        RELAY_BRANCH,
        '.control-room/README.md',
        [
          '# Control Room relay',
          '',
          `This branch and its draft pull request are the mailbox between Control Room and a Claude Code`,
          `on the web session. Requests and replies are PR comments. Planning notes go to \`${ARCHITECTURE_PATH}\``,
          'on this branch. Do not merge this PR.',
          '',
        ].join('\n'),
        'Control Room relay mailbox',
      );
    }
    let pr = await gh.findPullRequest(repo, RELAY_BRANCH);
    if (!pr) {
      pr = await gh.createDraftPullRequest(repo, {
        head: RELAY_BRANCH,
        base: project.baseBranch,
        title: 'Control Room ↔ Claude',
        body: [
          'Mailbox between Control Room and a Claude Code on the web session (see `.control-room/README.md`).',
          '',
          'Control Room posts requests as comments here and reads the replies. **Do not merge.**',
        ].join('\n'),
      });
    }
    const { number, url } = pr;
    return this.update(project.id, (s) => {
      s.prNumber = number;
      s.prUrl = url;
    });
  }

  /** Posts a request comment (ensuring the mailbox first) and records it as pending. */
  async post(project: Project, req: NewRequest): Promise<StoredRequest> {
    let s = this.state(project.id);
    if (!s.prNumber) s = await this.ensure(project);
    const id = newRequestId();
    const { id: commentId } = await this.github.createComment(
      project.repo,
      s.prNumber!,
      formatRequest(id, req),
    );
    const stored: StoredRequest = {
      id,
      kind: req.meta.kind,
      title: req.title,
      createdAt: nowIso(),
      commentId,
      answeredAt: null,
      cancelled: false,
      origin: req.origin,
      taskId: req.taskId ?? null,
      reply: null,
      replyCommentId: null,
    };
    this.update(project.id, (st) => {
      st.requests.push(stored);
      st.error = null;
    });
    return stored;
  }

  /** Marks a request cancelled and tells the session to skip it (best effort). */
  async cancel(project: Project, id: string): Promise<void> {
    let found = false;
    const s = this.update(project.id, (st) => {
      const r = st.requests.find((x) => x.id === id);
      if (r && isOpen(r)) {
        r.cancelled = true;
        found = true;
      }
    });
    if (!found || !s.prNumber) return;
    await this.github
      .createComment(
        project.repo,
        s.prNumber,
        `<!-- ${RELAY_CANCEL_MARK} ${safeJson({ id })} -->\nControl Room stopped waiting for this request (cancelled); skip it.`,
      )
      .catch(() => undefined);
  }

  /** Accepted reply authors: the token owner and `replyAuthors` (case-insensitive). */
  async allowedAuthors(): Promise<Set<string>> {
    const allowed = new Set(getRelaySettings(this.store).replyAuthors.map((a) => a.toLowerCase()));
    allowed.add((await this.github.login()).toLowerCase());
    return allowed;
  }

  /**
   * Reads new PR comments and records replies to open requests. Replies from authors not allowed,
   * with an unknown id, or to requests already answered/cancelled are ignored.
   * Returns the requests answered by this call.
   */
  async collect(project: Project): Promise<StoredRequest[]> {
    const s = this.state(project.id);
    const open = s.requests.filter(isOpen);
    if (!s.prNumber || open.length === 0) return [];
    const oldest = Math.min(...open.map((r) => Date.parse(r.createdAt)));
    const since = new Date(oldest - SINCE_SLACK_MS).toISOString();
    const comments = await this.github.listComments(project.repo, s.prNumber, since);
    const allowed = await this.allowedAuthors();
    const replies = new Map<string, { text: string; comment: RelayComment }>();
    for (const c of comments) {
      if (!allowed.has(c.author.toLowerCase())) continue;
      const r = parseReply(c.body);
      if (r && !replies.has(r.id)) replies.set(r.id, { text: r.text, comment: c });
    }
    if (replies.size === 0) return [];
    const answered: StoredRequest[] = [];
    this.update(project.id, (st) => {
      for (const r of st.requests) {
        const reply = isOpen(r) ? replies.get(r.id) : undefined;
        if (!reply) continue;
        r.answeredAt = nowIso();
        r.reply = reply.text;
        r.replyCommentId = reply.comment.id;
        st.lastReplyAt = r.answeredAt;
        answered.push({ ...r });
      }
    });
    if (answered.length) this.architecture.delete(project.id);
    return answered;
  }

  /** docs/architecture.md on the relay branch (cached for a minute, refreshed after replies). */
  async readArchitecture(project: Project): Promise<string | null> {
    const cached = this.architecture.get(project.id);
    if (cached && Date.now() - cached.at < ARCHITECTURE_TTL_MS) return cached.text;
    const text = await this.github.readFile(project.repo, RELAY_BRANCH, ARCHITECTURE_PATH).catch(() => null);
    this.architecture.set(project.id, { text, at: Date.now() });
    return text;
  }
}
