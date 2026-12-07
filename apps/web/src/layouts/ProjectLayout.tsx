import { Link, Outlet, useOutletContext, useParams } from 'react-router';
import type { ProjectDetail, ProjectSummary } from '@control-room/shared';
import { GearIcon } from '../components/icons';
import { Switch } from '../components/Switch';
import { TopBar } from '../components/TopBar';
import { api } from '../lib/api';
import { useResource } from '../lib/live';
import { useClaudeTab } from '../relay/api';

export interface ProjectOutlet {
  detail: ProjectDetail;
  reload: () => Promise<void>;
  base: string;
}

export function useProject(): ProjectOutlet {
  return useOutletContext<ProjectOutlet>();
}

export function ProjectLayout() {
  const { projectId = '' } = useParams();
  const base = `/projects/${projectId}`;
  const { data, error, reload } = useResource<ProjectDetail>(`/api/projects/${projectId}`);
  const claudeTab = useClaudeTab(base);

  const tabs = [
    { label: 'Canvas', to: `${base}/canvas` },
    { label: 'Tasks', to: `${base}/tasks` },
    { label: 'Decisions', to: `${base}/decisions`, count: data?.stats.decisionsOpen },
    ...claudeTab,
  ];

  const setRunning = async (running: boolean) => {
    await api.patch<ProjectSummary>(`/api/projects/${projectId}`, { running });
    await reload();
  };

  return (
    <>
      <TopBar
        crumbs={[{ label: 'Projects', to: '/projects' }, { label: data?.project.name ?? '…' }]}
        tabs={tabs}
        actions={
          data && (
            <>
              <Switch
                checked={data.project.running}
                onChange={setRunning}
                label="Agents running"
                disabled={data.project.status !== 'active'}
              />
              <Link to={`${base}/settings`} className="icon-btn" aria-label="Project settings">
                <GearIcon size={18} />
              </Link>
            </>
          )
        }
      />
      {error && !data ? (
        <div className="empty">
          <p>{error.message}</p>
          <Link className="btn" to="/projects">
            Back to projects
          </Link>
        </div>
      ) : data ? (
        <Outlet context={{ detail: data, reload, base } satisfies ProjectOutlet} />
      ) : (
        <div className="empty">Loading…</div>
      )}
    </>
  );
}
