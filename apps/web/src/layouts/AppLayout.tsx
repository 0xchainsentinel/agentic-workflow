import { useEffect, useRef, useState } from 'react';
import { Link, Outlet } from 'react-router';
import type { Overview } from '@control-room/shared';
import { Rail } from '../components/Rail';
import { CloseIcon } from '../components/icons';
import { useResource } from '../lib/live';

export function AppLayout() {
  const { data } = useResource<Overview>('/api/overview');
  const waiting = data?.decisionsOpen ?? 0;
  const seen = useRef<number | null>(null);
  const [toast, setToast] = useState(false);

  // Tell you when a new decision arrives, wherever you are in the app.
  useEffect(() => {
    if (!data) return;
    if (seen.current !== null && waiting > seen.current) setToast(true);
    if (waiting === 0) setToast(false);
    seen.current = waiting;
  }, [data, waiting]);

  return (
    <div className="app">
      <Rail decisionsWaiting={waiting} />
      <div className="main">
        <Outlet />
      </div>
      {toast && (
        <div className="toast" role="status">
          <span className="status-dot" style={{ background: 'var(--attention)' }} />
          <span>A new decision is waiting on you{waiting > 1 ? ` (${waiting} open)` : ''}.</span>
          <Link className="btn primary sm" to="/decisions" onClick={() => setToast(false)}>
            Open
          </Link>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setToast(false)}>
            <CloseIcon size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
