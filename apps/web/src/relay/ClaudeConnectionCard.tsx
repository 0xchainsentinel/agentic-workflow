import { useId, useState, type FormEvent } from 'react';
import type { ClaudeConnection, RelaySettings, RelaySettingsResponse } from '@control-room/shared';
import { api } from '../lib/api';
import { RELAY_SETTINGS_URL, useRelaySettings } from './api';
import './relay.css';

/** "a, b\n@c" → ["a", "b", "c"], without duplicates. */
export function parseLogins(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    const login = raw.trim().replace(/^@/, '');
    if (login && !out.some((l) => l.toLowerCase() === login.toLowerCase())) out.push(login);
  }
  return out;
}

const OPTIONS: { value: ClaudeConnection; label: string; detail: string }[] = [
  {
    value: 'direct',
    label: 'Direct login (Claude Code on this machine)',
    detail: 'Agents run Claude Code here, with the login from running `claude` once on this machine.',
  },
  {
    value: 'relay',
    label: 'Relay: Claude on the web via GitHub',
    detail:
      'Agents post requests on a draft PR in each project’s repository, and a Claude Code on the web session you open answers them there.',
  },
];

/** Settings → Agents: how the `claude` provider reaches Claude. */
export function ClaudeConnectionCard() {
  const { data, error: loadError, reload } = useRelaySettings();
  // Unsaved edits; null = show what the server has.
  const [editConnection, setConnection] = useState<ClaudeConnection | null>(null);
  const [editAuthors, setAuthors] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string }>();
  const ids = useId();

  if (!data) {
    return loadError ? (
      <section className="card stack" aria-label="Claude connection">
        <h2 className="card-title">Claude connection</h2>
        <div className="error-banner">Couldn’t load the Claude connection: {loadError.message}</div>
      </section>
    ) : null;
  }

  const connection = editConnection ?? data.connection;
  const authors = editAuthors ?? data.replyAuthors.join(', ');
  const owner = data.githubLogin;
  const extra = parseLogins(authors).filter((l) => l.toLowerCase() !== owner?.toLowerCase());
  const dirty = connection !== data.connection || extra.join(',') !== data.replyAuthors.join(',');
  const relay = connection === 'relay';
  const blocked = relay && !data.githubLive;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatus(undefined);
    try {
      const body: Partial<RelaySettings> = { connection, replyAuthors: extra };
      await api.put<RelaySettingsResponse>(RELAY_SETTINGS_URL, body);
      await reload();
      setConnection(null);
      setAuthors(null);
      setStatus({ ok: true, text: 'Saved' });
    } catch (err) {
      setStatus({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card stack relay-card" aria-labelledby={`${ids}-title`} onSubmit={save}>
      <div className="card-head">
        <h2 id={`${ids}-title`} className="card-title">
          Claude connection
          <span
            className={`pill tone-${data.connection === 'direct' ? 'idle' : data.githubLive ? 'working' : 'attention'}`}
          >
            {data.connection === 'direct' ? 'Direct' : data.githubLive ? 'Relay' : 'Relay · needs GitHub'}
          </span>
        </h2>
        <p className="muted">How agents whose provider is Claude reach it, in every project.</p>
      </div>

      <fieldset className="options" aria-label="Claude connection" disabled={busy}>
        {OPTIONS.map((o) => (
          <label key={o.value} className={`option${connection === o.value ? ' chosen' : ''}`}>
            <input
              type="radio"
              name={`${ids}-connection`}
              value={o.value}
              checked={connection === o.value}
              onChange={() => setConnection(o.value)}
            />
            <span className="option-body">
              <span className="option-label">{o.label}</span>
              <span className="muted">{renderTicks(o.detail)}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {blocked && (
        <div className="callout attention relay-callout" role="alert">
          <b>The relay can’t work yet.</b>
          <span>
            It needs <code>GITHUB_MODE=live</code> and a <code>GITHUB_TOKEN</code> in <code>.env</code>, then
            a restart. Until then, agents on Claude can’t run.
          </span>
        </div>
      )}

      {relay && (
        <>
          <div className="field">
            <label htmlFor={`${ids}-authors`}>Accept replies from</label>
            <span className="hint" id={`${ids}-authors-hint`}>
              GitHub logins whose reply comments count. Comma or line separated. Anyone else’s comments on the
              mailbox PR are ignored.
            </span>
            <div className="relay-owner">
              {owner ? (
                <>
                  <span className="relay-login">@{owner}</span>
                  <span className="faint small">token owner · always accepted</span>
                </>
              ) : (
                <span className="faint small">
                  {data.githubLive
                    ? 'Couldn’t read the token owner’s login. Check the token.'
                    : 'The token owner is always accepted once GitHub is connected.'}
                </span>
              )}
            </div>
            <textarea
              id={`${ids}-authors`}
              className="textarea relay-authors"
              rows={2}
              value={authors}
              onChange={(e) => setAuthors(e.target.value)}
              placeholder="e.g. my-other-login, a-teammate"
              spellCheck={false}
              aria-describedby={`${ids}-authors-hint`}
            />
          </div>
          <ol className="relay-howto small muted">
            <li>Save, then open a project’s new Claude tab and start the relay.</li>
            <li>Paste the setup prompt it shows into Claude Code on the web, on that repository.</li>
            <li>Keep that session open while agents work. It answers their requests on the PR.</li>
          </ol>
        </>
      )}

      {status && (
        <div className={status.ok ? 'ok-banner' : 'error-banner'} role="status">
          {status.text}
        </div>
      )}
      <div className="actions">
        <button type="submit" className="btn primary" disabled={busy || !dirty}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  );
}

/** `code` spans in the option descriptions. */
function renderTicks(text: string) {
  return text
    .split(/(`[^`]+`)/)
    .map((part, i) => (part.startsWith('`') ? <code key={i}>{part.slice(1, -1)}</code> : part));
}
