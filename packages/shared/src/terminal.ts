/**
 * Web terminal protocol (`/api/terminal`, WebSocket). Every frame is a JSON text message.
 *
 * Client → server: `input` (keystrokes or a paste) and `resize` (terminal size in cells).
 * Server → client: `ready` once the shell runs, `output` for PTY data, `exit` when the shell
 * ends (the server then closes the socket), `error` right before the server closes the socket
 * because of a failure such as the session cap.
 */
export type TerminalClientMessage =
  { type: 'input'; data: string } | { type: 'resize'; cols: number; rows: number };

export type TerminalServerMessage =
  | { type: 'ready'; shell: string; cwd: string }
  | { type: 'output'; data: string }
  | { type: 'exit'; code: number }
  | { type: 'error'; message: string };

/** `GET /api/terminal/status`. */
export interface TerminalStatus {
  enabled: boolean;
  /** Why the terminal is off, for the UI. */
  reason?: string;
}

/** Most shells the server runs at once. */
export const MAX_TERMINAL_SESSIONS = 5;
