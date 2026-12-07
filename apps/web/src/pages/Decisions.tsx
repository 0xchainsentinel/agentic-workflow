import { useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { ago, type Decision, type ProjectSummary } from '@control-room/shared';
import { TopBar } from '../components/TopBar';
import { revealDetail } from '../components/split';
import { api } from '../lib/api';
import { useResource } from '../lib/live';

/**
 * Decisions waiting on you. Used both app-wide (/decisions) and inside a project
 * (/projects/:id/decisions). Each decision keeps its own draft note.
 */
export function DecisionsPage() {
  const { projectId } = useParams();
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'answered' ? 'answered' : 'open';
  const { data: all = [], reload } = useResource<Decision[]>(
    `/api/decisions${projectId ? `?projectId=${projectId}` : ''}`,
  );
  const { data: projects = [] } = useResource<ProjectSummary[]>(projectId ? null : '/api/projects');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const detailRef = useRef<HTMLElement>(null);

  const open = all.filter((d) => d.status === 'open');
  const answered = all.filter((d) => d.status !== 'open');
  const list = view === 'open' ? open : answered;
  const selected = all.find((d) => d.id === params.get('d')) ?? list[0];
  const projectName = (id: string) => projects.find((p) => p.id === id)?.name ?? '';

  const set = (patch: Record<string, string | null>) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        for (const [k, v] of Object.entries(patch)) {
          if (v === null) next.delete(k);
          else next.set(k, v);
        }
        return next;
      },
      { replace: true },
    );

  return (
    <>
      {!projectId && <TopBar crumbs={[{ label: 'Decisions' }]} />}
      <div className="split">
        <section className="list" aria-label="Decisions">
          {!projectId && <h1 className="list-heading">Decisions</h1>}
          <div className="list-head">
            <div className="chips" role="group" aria-label="Show">
              <button
                type="button"
                className="chip"
                aria-pressed={view === 'open'}
                onClick={() => set({ view: null, d: null })}
              >
                Waiting on you <span className="faint">{open.length}</span>
              </button>
              <button
                type="button"
                className="chip"
                aria-pressed={view === 'answered'}
                onClick={() => set({ view: 'answered', d: null })}
              >
                Answered <span className="faint">{answered.length}</span>
              </button>
            </div>
          </div>
          {list.length === 0 ? (
            <div className="empty">
              {view === 'open' ? 'Nothing needs you right now.' : 'No answered decisions yet.'}
            </div>
          ) : (
            <ul className="plain">
              {list.map((d) => (
                <li key={d.id}>
                  <button
                    type="button"
                    className="row"
                    aria-current={d.id === selected?.id}
                    onClick={() => {
                      set({ d: d.id });
                      revealDetail(detailRef.current);
                    }}
                  >
                    <span
                      className="status-dot"
                      style={{ background: d.status === 'open' ? 'var(--attention)' : 'var(--idle)' }}
                    />
                    <span className="row-main">
                      <span className="row-title">{d.title}</span>
                      <span className="row-sub">
                        {d.from} · {d.ref}
                        {!projectId && projectName(d.projectId) ? ` · ${projectName(d.projectId)}` : ''}
                      </span>
                    </span>
                    <span className="faint row-age">{ago(d.createdAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="detail" aria-label="Decision" ref={detailRef}>
          {selected ? (
            <div className="detail-inner">
              <DecisionDetail
                key={selected.id}
                decision={selected}
                projectName={projectId ? '' : projectName(selected.projectId)}
                note={notes[selected.id] ?? ''}
                setNote={(v) => setNotes((n) => ({ ...n, [selected.id]: v }))}
                onAnswered={async () => {
                  await reload();
                  const next = open.find((d) => d.id !== selected.id);
                  set({ d: next ? next.id : selected.id });
                }}
              />
            </div>
          ) : (
            <div className="empty">{view === 'open' ? 'You’re all caught up.' : 'Select a decision.'}</div>
          )}
        </section>
      </div>
    </>
  );
}

function DecisionDetail({
  decision: d,
  projectName,
  note,
  setNote,
  onAnswered,
}: {
  decision: Decision;
  projectName: string;
  note: string;
  setNote: (v: string) => void;
  onAnswered: () => Promise<void>;
}) {
  const [choice, setChoice] = useState<number | null>(d.recommended);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const isOpen = d.status === 'open';
  const base = `/projects/${d.projectId}`;

  const send = async () => {
    if (choice === null) return;
    setBusy(true);
    setError(undefined);
    try {
      await api.post(`/api/decisions/${d.id}/answer`, { optionIndex: choice, note });
      setNote('');
      await onAnswered();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="detail-head">
        <span className={`pill ${isOpen ? 'tone-attention' : 'tone-idle'}`}>
          {isOpen ? 'Waiting on you' : d.status === 'answered' ? 'Answered' : 'Cancelled'}
        </span>
        <span className="muted">
          {d.from} asks · {d.ref}
          {projectName && (
            <>
              {' · '}
              <Link className="link" to={`${base}/canvas`}>
                {projectName}
              </Link>
            </>
          )}
        </span>
        <span className="faint">{ago(d.createdAt)}</span>
      </div>
      <h1>{d.title}</h1>
      {d.context && <p className="prose">{d.context}</p>}
      {d.taskId && (
        <Link className="link link-sm" to={`${base}/tasks?task=${d.taskId}`}>
          Open the task <span aria-hidden="true">→</span>
        </Link>
      )}

      <fieldset className="options" disabled={!isOpen || busy}>
        <legend className="section-title">Options</legend>
        {d.options.map((o, i) => {
          const chosen = isOpen ? choice === i : d.answer?.optionIndex === i;
          return (
            <label key={i} className={`option${chosen ? ' chosen' : ''}`}>
              <input type="radio" name={`opt-${d.id}`} checked={chosen} onChange={() => setChoice(i)} />
              <span className="option-body">
                <span className="option-label">
                  {o.label}
                  {d.recommended === i && <span className="tag">Recommended</span>}
                </span>
                {o.detail && <span className="muted">{o.detail}</span>}
              </span>
            </label>
          );
        })}
      </fieldset>

      {isOpen ? (
        <>
          <label className="field">
            Note for the agent <span className="hint">Optional. Sent along with your choice.</span>
            <textarea
              className="textarea"
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Anything they should know…"
            />
          </label>
          {error && (
            <div className="error-banner" role="alert">
              {error}
            </div>
          )}
          <div className="actions">
            <button type="button" className="btn primary" disabled={choice === null || busy} onClick={send}>
              {busy ? 'Sending…' : 'Send decision'}
            </button>
          </div>
        </>
      ) : (
        d.answer && (
          <p className="muted">
            You chose <b>{d.options[d.answer.optionIndex]?.label}</b>
            {d.answeredAt ? ` ${ago(d.answeredAt)}` : ''}
            {d.answer.note ? ` · “${d.answer.note}”` : ''}
          </p>
        )
      )}
    </>
  );
}
