import { Outlet } from 'react-router';
import { Rail } from '../components/Rail';

export function AppLayout({ decisionsWaiting = 0 }: { decisionsWaiting?: number }) {
  return (
    <div className="app">
      <Rail decisionsWaiting={decisionsWaiting} />
      <div className="main">
        <Outlet />
      </div>
    </div>
  );
}
