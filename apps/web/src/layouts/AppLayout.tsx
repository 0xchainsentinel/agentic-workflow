import { Outlet } from 'react-router';
import type { Overview } from '@control-room/shared';
import { Rail } from '../components/Rail';
import { useResource } from '../lib/live';

export function AppLayout() {
  const { data } = useResource<Overview>('/api/overview');
  return (
    <div className="app">
      <Rail decisionsWaiting={data?.decisionsOpen ?? 0} />
      <div className="main">
        <Outlet />
      </div>
    </div>
  );
}
