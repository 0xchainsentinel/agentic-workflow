import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ago, shortAge, type ProjectRelay, type RelayRequest } from '@control-room/shared';
import { useProject } from '../layouts/ProjectLayout';
import { ExternalIcon } from '../components/icons';
import { plural } from '../lib/format';
import { useResource } from '../lib/live';
import { KIND_LABEL, NO_REPLY_HINT_MS, projectRelayUrl, useNow } from './api';
import { CopyButton } from './CopyButton';
import { RelayChat } from './RelayChat';
import './relay.css';

/** The project's Claude tab: the relay's status, the setup prompt, the planning chat and finalise. */
export function ProjectClaudePage() {
  const { detail, base } = useProject();
  const projectId = detail.project.id;
  const { data: relay, error, reload } = useResource<ProjectRelay>(projectRelayUrl(projectId));
  const now = useNow();
  const pending = relay?.pending.filter((r) => !r.cancelled) ?? [];

  // Server events refresh the relay; this is a fallback while Claude owes a reply.
  useEffect(() => {
    if (!pending.length) return;
    const id = setInterval(() => void reload(), 20_000);
    return () => clearInterval(id);
  }, [pending.length, reload]);

  if (!relay) {
    return (
      <div className="relay-page">
        {error ? (
          <div className="empty">
            <p>Couldn’t load the Claude relay: {error.message}</p>
            <button type="button" className="btn" onClick={() => void reload()}>
              Retry
            </button>
          </div>
        ) : (
          <div className="empty">Loading…</div>
        )}
      </div>
    );
  }

  return (
    <div className="relay-page">
      <StatusStrip relay={relay} pending={pending} now={now} />
      {relay.error && (
        <div className="relay-error" role="alert">
          <b>Relay error</b> {relay.error}
        </div>
      )}
      {!relay.available || relay.connection !== 'relay' ? (
        <Unavailable relay={relay} />
      ) : (
        <>
          {relay.started && <ConnectPanel relay={relay} repo={detail.project.repo} />}
          <RelayChat relay={relay} pending={pending} now={now} onChange={reload} base={base} />
        </>
      )}
    </div>
  );
}

function StatusStrip({ relay, pending, now }: { relay: ProjectRelay; pending: RelayRequest[]; now: Date }) {
  const oldest = pending[0];
  const stale = oldest && now.getTime() - new Date(oldest.createdAt).getTime() > NO_REPLY_HINT_MS;
  const [tone, label] = !relay.available
    ? ['attention', 'Unavailable']
    : relay.connection !== 'relay'
      ? ['idle', 'Relay off']
      : !relay.started
        ? ['idle', 'Not started']
        : stale
          ? ['attention', `No reply for ${shortAge(oldest.createdAt, now)}`]
          : pending.length
            ? ['working', 'Waiting on Claude']
            : relay.lastReplyAt
              ? ['done', 'Connected']
              : ['review', 'Waiting for a session'];

  return (
    <div className="relay-strip" role="region" aria-label="Relay status">
      <span className="relay-strip-title">
        <b>Claude relay</b>
        <span className={`pill tone-${tone}`}>{label}</span>
      </span>
      {relay.started && (
        <>
          {relay.prUrl && relay.prNumber !== null ? (
            <a className="relay-strip-item link" href={relay.prUrl} target="_blank" rel="noreferrer">
              PR #{relay.prNumber} <ExternalIcon size={13} />
            </a>
          ) : null}
          <span className="relay-strip-item mono faint" title="Relay branch">
            {relay.branch}
          </span>
          <span className="relay-strip-item muted">
            {relay.lastReplyAt ? `Last reply ${ago(relay.lastReplyAt, now)}` : 'No replies yet'}
          </span>
        </>
      )}
      {pending.length > 0 && <PendingMenu pending={pending} now={now} />}
    </div>
  );
}

/** "3 waiting on Claude" with the list of open requests in a popover. */
function PendingMenu({ pending, now }: { pending: RelayRequest[]; now: Date }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // Requests from agents at work (not the planning conversation).
  const agents = pending.filter((r) => r.kind !== 'chat' && r.kind !== 'plan').length;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="relay-pending" ref={ref}>
      <button
        type="button"
        className={`chip relay-pending-btn${agents ? ' has-agents' : ''}`}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="relay-pulse" aria-hidden="true" />
        {pending.length} waiting on Claude
        {agents > 0 && <span className="faint">· {plural(agents, 'agent')}</span>}
      </button>
      {open && (
        <div className="relay-popover" role="dialog" aria-label="Requests waiting on Claude">
          <p className="section-title">Waiting on Claude, oldest first</p>
          <ul className="plain">
            {pending.map((r) => (
              <li key={r.id} className="relay-request">
                <span className={`relay-kind kind-${r.kind}`}>{KIND_LABEL[r.kind]}</span>
                <span className="relay-request-title">{r.title}</span>
                <span className="faint small">{shortAge(r.createdAt, now)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function Unavailable({ relay }: { relay: ProjectRelay }) {
  const off = relay.connection !== 'relay';
  return (
    <div className="relay-center">
      <div className="card stack relay-explain">
        <h1 className="relay-explain-title">
          {off ? 'The Claude relay is off' : 'The Claude relay isn’t available for this project'}
        </h1>
        {relay.reason && <p className="muted">{relay.reason}</p>}
        {off ? (
          <p>
            Agents reach Claude with the login on this machine. To use Claude Code on the web instead, choose
            <b> Relay</b> under Settings → Agents → Claude connection.
          </p>
        ) : (
          <>
            <p>The relay talks to Claude through a draft pull request, so it needs:</p>
            <ul className="relay-needs">
              <li>a project on a GitHub repository (not a local folder),</li>
              <li>
                <code>GITHUB_MODE=live</code> and a <code>GITHUB_TOKEN</code> with read and write access to
                contents, issues and pull requests in <code>.env</code>, then a restart.
              </li>
            </ul>
            <p className="muted">
              Until then, run this project’s agents on Codex (Project settings) or switch back to Direct
              login.
            </p>
          </>
        )}
        <div className="actions">
          <Link className="btn" to="/settings">
            Open Settings
          </Link>
        </div>
      </div>
    </div>
  );
}

/** How to connect a Claude Code on the web session: the setup prompt and three steps. */
function ConnectPanel({ relay, repo }: { relay: ProjectRelay; repo: string }) {
  const replied = relay.lastReplyAt !== null || relay.messages.some((m) => m.from === 'claude');
  const [open, setOpen] = useState<boolean | null>(null);
  const isOpen = open ?? !replied;

  return (
    <details
      className="relay-connect"
      open={isOpen}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary>
        <span className="relay-connect-title">Connect Claude</span>
        <span className="muted small">
          {replied
            ? 'Setup prompt for a new session'
            : 'Start a Claude Code on the web session for this repo'}
        </span>
      </summary>
      <div className="relay-connect-body">
        <ol className="relay-steps">
          <li>
            <span className="relay-step-n">1</span>
            <span>
              Open <b>Claude Code on the web</b> on <span className="mono">{repo}</span>.
            </span>
          </li>
          <li>
            <span className="relay-step-n">2</span>
            <span>Paste this prompt as the first message.</span>
          </li>
          <li>
            <span className="relay-step-n">3</span>
            <span>Keep that session open. It answers every request on the PR.</span>
          </li>
        </ol>
        <div className="relay-prompt">
          <div className="relay-prompt-head">
            <span className="faint small">Setup prompt</span>
            <CopyButton text={relay.setupPrompt} label="Copy prompt" />
          </div>
          <pre className="relay-prompt-text" tabIndex={0} aria-label="Setup prompt">
            {relay.setupPrompt}
          </pre>
        </div>
      </div>
    </details>
  );
}
