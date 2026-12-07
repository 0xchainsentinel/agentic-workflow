import { Outlet, useParams } from 'react-router';
import { TopBar } from '../components/TopBar';

export function ProjectLayout() {
  const { projectId = '' } = useParams();
  const base = `/projects/${projectId}`;
  return (
    <>
      <TopBar
        crumbs={[{ label: 'Projects', to: '/projects' }, { label: 'Project' }]}
        tabs={[
          { label: 'Canvas', to: `${base}/canvas` },
          { label: 'Tasks', to: `${base}/tasks` },
          { label: 'Decisions', to: `${base}/decisions` },
        ]}
      />
      <Outlet />
    </>
  );
}
