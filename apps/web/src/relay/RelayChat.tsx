import { useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link } from 'react-router';
import { ago, shortAge, type ProjectRelay, type RelayMessage, type RelayRequest } from '@control-room/shared';
import { useProject } from '../layouts/ProjectLayout';
import { CloseIcon, Spinner } from '../components/icons';
import { api } from '../lib/api';
import { NO_REPLY_HINT_MS, projectRelayUrl } from './api';
import { CopyButton } from './CopyButton';
import { Markdown } from './markdown';

interface Props {
  relay: ProjectRelay;
  pending: RelayRequest[];
  now: Date;
  onChange: () => Promise<void>;
  base: string;
}

/** Planning chat (left) and docs/architecture.md (right); stacked behind a toggle on phones. */
export function RelayChat({ relay, pending, now, onChange, base }: Props) {
  const [view, setView] = useState<'chat' | 'architecture'>('chat');
  return (
    <div className="relay-main" data-view={view}>
      <div className="relay-views" role="tablist" aria-label="Claude views">
        <button
          type="button"
          role="tab"
          aria-selected={view === 'chat'}
          className="relay-view"
          onClick={() => setView('chat')}
        >
          Chat
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === 'architecture'}
          className="relay-view"
          onClick={() => setView('architecture')}
        >
          Architecture
          {relay.architecture && <span className="relay-dot" aria-label="(written)" />}
        </button>
      </div>
      <ChatPane relay={relay} pending={pending} now={now} onChange={onChange} base={base} />
      <section className="relay-arch" aria-labelledby="relay-arch-title">
        <div className="relay-pane-head">
          <h2 id="relay-arch-title" className="relay-pane-title">
            Architecture
          </h2>
          <span className="mono faint small">docs/architecture.md</span>
        </div>
        {relay.architecture ? (
          <Markdown source={relay.architecture} className="relay-doc" />
        ) : (
          <div className="relay-empty">
            <b>No architecture doc yet</b>
            <span className="muted">
              As you plan, Claude writes <code>docs/architecture.md</code> on the{' '}
              <span className="mono">{relay.branch}</span> branch. It shows up here.
            </span>
          </div>
        )}
      </section>
    </div>
  );
}

function ChatPane({ relay, pending, now, onChange, base }: Props) {
  const { detail } = useProject();
  const projectId = detail.project.id;
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [starting, setStarting] = useState(false);
  const threadRef = useRef<HTMLDivElement>(null);

  const chatPending = pending.find((r) => r.kind === 'chat');
  const messages = relay.messages;
  const count = messages.length + (sending ? 1 : 0) + (chatPending ? 1 : 0);

  // Keep the newest message in view. On phones the whole page scrolls instead of the thread; there
  // it only follows new messages, so opening the tab still shows the status and any error first.
  const seen = useRef(false);
  useLayoutEffect(() => {
    const thread = threadRef.current;
    if (!thread) return;
    if (thread.scrollHeight > thread.clientHeight) thread.scrollTop = thread.scrollHeight;
    else if (seen.current) {
      const page = thread.closest('.relay-page');
      if (page && page.scrollHeight > page.clientHeight) page.scrollTop = page.scrollHeight;
    }
    seen.current = true;
  }, [count]);

  const start = async () => {
    setStarting(true);
    setError(undefined);
    try {
      await api.post<ProjectRelay>(`${projectRelayUrl(projectId)}/start`);
      await onChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStarting(false);
    }
  };

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    const body = draft.trim();
    if (!body || sending || !relay.started) return;
    setSending(body);
    setDraft('');
    setError(undefined);
    try {
      await api.post<ProjectRelay>(`${projectRelayUrl(projectId)}/messages`, { body });
      await onChange();
    } catch (err) {
      setError((err as Error).message);
      setDraft(body);
    } finally {
      setSending(null);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  return (
    <section className="relay-chat" aria-labelledby="relay-chat-title">
      <div className="relay-pane-head">
        <h2 id="relay-chat-title" className="relay-pane-title">
          Planning chat
        </h2>
        {relay.started && <Finalise relay={relay} onChange={onChange} />}
      </div>
      <PlanState relay={relay} pending={pending} now={now} base={base} />

      <div className="relay-thread" ref={threadRef} aria-live="polite">
        {!relay.started ? (
          <div className="relay-start">
            <b>Start the relay</b>
            <p className="muted">
              Control Room creates the branch <span className="mono">{relay.branch}</span> and a draft pull
              request, “Control Room ↔ Claude”, on this repository. That PR is the mailbox: requests go out as
              comments and Claude replies there. It is never merged.
            </p>
            <button type="button" className="btn primary" onClick={start} disabled={starting}>
              {starting ? (
                <>
                  <Spinner size={14} color="currentColor" /> Starting…
                </>
              ) : (
                'Start relay'
              )}
            </button>
          </div>
        ) : messages.length === 0 && !sending ? (
          <div className="relay-empty">
            <b>Plan the project with Claude</b>
            <span className="muted">
              Talk through the brief, the stack and the architecture. When it feels right, finalise: Claude
              turns the conversation into milestones and tasks for you to review.
            </span>
          </div>
        ) : (
          <ol className="relay-messages plain">
            {messages.map((m) => (
              <Message key={m.id} m={m} now={now} />
            ))}
            {sending && (
              <li className="relay-msg from-you is-sending">
                <div className="relay-msg-meta">
                  <span>You</span>
                  <span className="faint">sending…</span>
                </div>
                <div className="relay-bubble">
                  <p className="relay-plain">{sending}</p>
                </div>
              </li>
            )}
          </ol>
        )}
        {chatPending && <Replying request={chatPending} now={now} setupPrompt={relay.setupPrompt} />}
      </div>

      <form className="relay-composer" onSubmit={send}>
        {error && (
          <div className="error-banner relay-composer-error" role="alert">
            {error}
            <button
              type="button"
              className="icon-btn"
              aria-label="Dismiss"
              onClick={() => setError(undefined)}
            >
              <CloseIcon size={14} />
            </button>
          </div>
        )}
        <div className="relay-composer-box">
          <textarea
            className="relay-input"
            aria-label="Message to Claude"
            placeholder={relay.started ? 'Message Claude…' : 'Start the relay to chat with Claude'}
            rows={2}
            value={draft}
            disabled={!relay.started}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <button
            type="submit"
            className="btn primary sm"
            disabled={!relay.started || !draft.trim() || sending !== null}
          >
            Send
          </button>
        </div>
        <span className="relay-composer-hint faint">Enter to send · Shift+Enter for a new line</span>
      </form>
    </section>
  );
}

function Message({ m, now }: { m: RelayMessage; now: Date }) {
  const mine = m.from === 'you';
  return (
    <li className={`relay-msg ${mine ? 'from-you' : 'from-claude'}`}>
      <div className="relay-msg-meta">
        <span>{mine ? 'You' : 'Claude'}</span>
        <time className="faint" dateTime={m.at} title={new Date(m.at).toLocaleString()}>
          {ago(m.at, now)}
        </time>
      </div>
      <div className="relay-bubble">
        {mine ? <p className="relay-plain">{m.body}</p> : <Markdown source={m.body} />}
      </div>
    </li>
  );
}

function Replying({ request, now, setupPrompt }: { request: RelayRequest; now: Date; setupPrompt: string }) {
  const late = now.getTime() - new Date(request.createdAt).getTime() > NO_REPLY_HINT_MS;
  return (
    <div className={`relay-replying${late ? ' late' : ''}`} role="status">
      <div className="relay-replying-line">
        <span className="relay-typing" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span>
          Claude is replying… <span className="faint">{shortAge(request.createdAt, now)}</span>
        </span>
      </div>
      {late && (
        <div className="relay-hint">
          <p>
            <b>No reply yet. Is the Claude session open?</b> Copy the setup prompt to start a new one in
            Claude Code on the web. It picks up every unanswered request.
          </p>
          <CopyButton text={setupPrompt} label="Copy setup prompt" />
        </div>
      )}
    </div>
  );
}

/** Finalising / plan ready / plan approved notices above the thread. */
function PlanState({ relay, pending, now, base }: Omit<Props, 'onChange'>) {
  const { detail } = useProject();
  const status = detail.project.status;
  const planRequest = pending.find((r) => r.kind === 'plan');

  if (status === 'plan_review') {
    return (
      <div className="relay-banner tone-ready" role="status">
        <span className="status-dot" style={{ background: 'var(--attention)' }} />
        <div className="grow">
          <b>Plan ready for your review</b>
          <span className="muted">No agent starts until you approve it.</span>
        </div>
        <Link className="btn ghost sm" to={`${base}/canvas`}>
          Canvas
        </Link>
        <Link className="btn primary sm" to={`${base}/tasks`}>
          Review plan
        </Link>
      </div>
    );
  }
  if (status === 'active' || status === 'done') {
    return (
      <div className="relay-banner" role="status">
        <span className="status-dot" style={{ background: 'var(--done)' }} />
        <div className="grow">
          <b>The plan is approved</b>
          <span className="muted">
            Finalising is off now. Keep chatting with Claude about design, and add new work with{' '}
            <Link className="link" to={`${base}/tasks`}>
              Add task
            </Link>{' '}
            on the Tasks tab.
          </span>
        </div>
      </div>
    );
  }
  if (relay.finalising || status === 'planning') {
    return (
      <div className="relay-banner" role="status">
        <Spinner size={16} />
        <div className="grow">
          <b>Claude is writing the plan</b>
          <span className="muted">
            Milestones and tasks from this conversation
            {planRequest ? ` · asked ${ago(planRequest.createdAt, now)}` : ''}. You review them before
            anything starts.
          </span>
        </div>
      </div>
    );
  }
  return null;
}

function Finalise({ relay, onChange }: Pick<Props, 'relay' | 'onChange'>) {
  const { detail } = useProject();
  const status = detail.project.status;
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const approved = status === 'active' || status === 'done';
  const working = relay.finalising || status === 'planning';
  const disabled = !relay.started || approved || working || relay.messages.length === 0;
  const why = !relay.started
    ? 'Start the relay first.'
    : approved
      ? 'The plan is already approved. Use Add task on the Tasks tab for new work.'
      : working
        ? 'Claude is writing the plan.'
        : relay.messages.length === 0
          ? 'Chat with Claude first.'
          : undefined;

  const finalise = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await api.post<ProjectRelay>(`${projectRelayUrl(detail.project.id)}/finalise`);
      setConfirming(false);
      await onChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="relay-finalise">
        <button
          type="button"
          className={`btn sm ${status === 'plan_review' || approved ? 'ghost' : 'primary'}`}
          disabled={disabled}
          title={why}
          onClick={() => setConfirming(true)}
        >
          {status === 'plan_review' ? 'Finalise again' : 'Finalise plan'}
        </button>
      </div>
      {confirming && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => e.target === e.currentTarget && !busy && setConfirming(false)}
        >
          <div className="modal stack" role="dialog" aria-modal="true" aria-labelledby="relay-finalise-title">
            <div className="modal-head">
              <h2 id="relay-finalise-title">Finalise the plan?</h2>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close"
                onClick={() => setConfirming(false)}
                disabled={busy}
              >
                <CloseIcon size={18} />
              </button>
            </div>
            <p className="muted">
              Claude turns this conversation into milestones and tasks. You review them before anything
              starts.
              {status === 'plan_review' && ' This replaces the plan waiting for review.'}
            </p>
            {error && <div className="error-banner">{error}</div>}
            <div className="actions end">
              <button
                type="button"
                className="btn ghost"
                onClick={() => setConfirming(false)}
                disabled={busy}
              >
                Cancel
              </button>
              <button type="button" className="btn primary" onClick={finalise} disabled={busy}>
                {busy ? 'Sending…' : 'Finalise plan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
