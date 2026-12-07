import { agentName, type AgentRole, type Project } from '@control-room/shared';
import type { Store } from '../db/store';

/** Makes sure the project has a planner, N developers, a QA agent and a reviewer. */
export function ensureTeam(store: Store, project: Project): void {
  const agents = store.listAgents(project.id);
  const count = (role: AgentRole) => agents.filter((a) => a.role === role).length;
  const add = (role: AgentRole, index: number) =>
    store.createAgent({ projectId: project.id, role, name: agentName(role, index), position: index });

  if (count('planner') === 0) add('planner', 0);
  for (let i = count('developer'); i < project.settings.developerCount; i++) add('developer', i);
  if (count('qa') === 0) add('qa', 0);
  if (count('reviewer') === 0) add('reviewer', 0);

  // Shrink: remove idle developers beyond the configured count.
  const devs = store.listAgents(project.id).filter((a) => a.role === 'developer');
  for (const extra of devs.slice(project.settings.developerCount).reverse()) {
    if (extra.status === 'idle' && !extra.currentTaskId) store.deleteAgent(extra.id);
  }
}
