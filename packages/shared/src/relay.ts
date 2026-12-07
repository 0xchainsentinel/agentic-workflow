/**
 * Claude relay: use Claude Code on the web (cloud sessions on your claude.ai account) as the
 * "claude" provider, with GitHub as the transport. Personal feature on feat/claude-relay —
 * see docs/claude-relay.md. Keep everything relay-specific in relay files so the branch merges
 * cleanly into future work.
 */

/** How the `claude` provider reaches Claude. `direct`: Claude Agent SDK login on this machine. */
export type ClaudeConnection = 'direct' | 'relay';

/** What a request posted to the mailbox PR asks Claude to do. */
export type RelayRequestKind = 'chat' | 'plan' | 'develop' | 'qa' | 'review';

export interface RelayRequest {
  /** Random, unguessable id shared by the request comment and its reply. */
  id: string;
  kind: RelayRequestKind;
  /** Short label, e.g. "Develop #19 Save slots" or "Planning message". */
  title: string;
  createdAt: string;
  /** GitHub comment id of the request. */
  commentId: number | null;
  answeredAt: string | null;
  /** Set when the run that waited for it was cancelled. */
  cancelled: boolean;
}

/** One line of the planning conversation (chat + plan requests and their replies). */
export interface RelayMessage {
  id: string;
  from: 'you' | 'claude';
  body: string;
  at: string;
  requestId: string | null;
}

/** GET/PUT /api/relay/settings */
export interface RelaySettings {
  connection: ClaudeConnection;
  /** GitHub logins whose reply comments are accepted (besides the token owner). */
  replyAuthors: string[];
}

/** GET /api/relay/settings also returns this read-only context. */
export interface RelaySettingsResponse extends RelaySettings {
  githubLive: boolean;
  /** Login of the GITHUB_TOKEN owner, when it can be read. */
  githubLogin: string | null;
}

/** GET /api/projects/:id/relay */
export interface ProjectRelay {
  /** False for local-folder projects, fake GitHub, or no token; `reason` says why. */
  available: boolean;
  reason: string | null;
  connection: ClaudeConnection;
  /** True once the relay branch and draft PR exist. */
  started: boolean;
  branch: string;
  prNumber: number | null;
  prUrl: string | null;
  lastReplyAt: string | null;
  /** Requests still waiting for Claude, oldest first. */
  pending: RelayRequest[];
  /** Planning conversation, oldest first. */
  messages: RelayMessage[];
  /** docs/architecture.md on the relay branch, if Claude has written it. */
  architecture: string | null;
  /** Prompt to paste into a new Claude Code on the web session (on this repo). */
  setupPrompt: string;
  /** A plan request is out; its reply becomes the plan for review. */
  finalising: boolean;
  /** Last relay error (GitHub call failed, bad reply), if any. */
  error: string | null;
}

export const RELAY_BRANCH = 'control-room/relay';
export const RELAY_REQUEST_MARK = 'control-room:request';
export const RELAY_REPLY_MARK = 'control-room:reply';
