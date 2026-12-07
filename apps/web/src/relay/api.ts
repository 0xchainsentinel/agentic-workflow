import { useEffect, useState } from 'react';
import type { RelayRequestKind, RelaySettingsResponse } from '@control-room/shared';
import { useResource } from '../lib/live';
import type { Tab } from '../components/TopBar';

export const RELAY_SETTINGS_URL = '/api/relay/settings';
export const projectRelayUrl = (projectId: string) => `/api/projects/${projectId}/relay`;

export const useRelaySettings = () => useResource<RelaySettingsResponse>(RELAY_SETTINGS_URL);

/** True when the `claude` provider goes through the relay (Settings → Agents → Claude connection). */
export function useRelayConnection(): boolean {
  return useRelaySettings().data?.connection === 'relay';
}

/** The project's "Claude" tab, only in relay mode. Spread into ProjectLayout's tabs. */
export function useClaudeTab(base: string): Tab[] {
  return useRelayConnection() ? [{ label: 'Claude', to: `${base}/claude` }] : [];
}

/** After this long without a reply, suggest that the Claude session may be gone. */
export const NO_REPLY_HINT_MS = 2 * 60_000;

export const KIND_LABEL: Record<RelayRequestKind, string> = {
  chat: 'Chat',
  plan: 'Plan',
  develop: 'Develop',
  qa: 'QA',
  review: 'Review',
};

/** The current time, refreshed every `ms` (for "3 min ago" labels and the no-reply hint). */
export function useNow(ms = 15_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}
