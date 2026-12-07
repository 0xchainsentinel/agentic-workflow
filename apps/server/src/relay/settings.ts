import type { ClaudeConnection, RelaySettings } from '@control-room/shared';
import type { Store } from '../db/store';

/**
 * Relay state lives in the existing `settings` key/value table (no migration):
 *   relay.connection          'direct' | 'relay'
 *   relay.replyAuthors        JSON string[]
 *   relay.project.<projectId> JSON, see mailbox.ts
 */
export const KEY_CONNECTION = 'relay.connection';
export const KEY_REPLY_AUTHORS = 'relay.replyAuthors';
export const projectKey = (projectId: string) => `relay.project.${projectId}`;

export function readKey(store: Store, key: string): string | null {
  const row = store.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    { value: string } | undefined;
  return row?.value ?? null;
}

export function writeKey(store: Store, key: string, value: string): void {
  store.db
    .prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    )
    .run(key, value);
}

export function deleteKey(store: Store, key: string): void {
  store.db.prepare('DELETE FROM settings WHERE key = ?').run(key);
}

export function getRelaySettings(store: Store): RelaySettings {
  const connection: ClaudeConnection = readKey(store, KEY_CONNECTION) === 'relay' ? 'relay' : 'direct';
  let replyAuthors: string[] = [];
  try {
    const parsed: unknown = JSON.parse(readKey(store, KEY_REPLY_AUTHORS) ?? '[]');
    if (Array.isArray(parsed)) replyAuthors = parsed.filter((x): x is string => typeof x === 'string');
  } catch {
    /* corrupt value: treat as empty */
  }
  return { connection, replyAuthors };
}

export function putRelaySettings(store: Store, patch: Partial<RelaySettings>): RelaySettings {
  store.tx(() => {
    if (patch.connection) writeKey(store, KEY_CONNECTION, patch.connection);
    if (patch.replyAuthors) {
      const unique = [...new Set(patch.replyAuthors.map((a) => a.trim()).filter(Boolean))];
      writeKey(store, KEY_REPLY_AUTHORS, JSON.stringify(unique));
    }
  });
  return getRelaySettings(store);
}
