import { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import type { TerminalClientMessage, TerminalServerMessage } from '@control-room/shared';
import { isTerminalShortcut } from './shortcut';
import { observeTheme, readTerminalTheme } from './theme';

/** Loaded lazily by the drawer: this module pulls in xterm.js. */

type Connection =
  | { kind: 'connecting' }
  | { kind: 'open' }
  | { kind: 'exited'; code: number }
  | { kind: 'lost' }
  | { kind: 'error'; message: string };

export interface TerminalViewProps {
  /** Shown and focused (the active tab of an open, expanded drawer). */
  active: boolean;
  /** Typed into the shell once it is ready, e.g. `claude` for the sign-in action. */
  command?: string;
  onClose(): void;
}

function socketUrl(cols: number, rows: number) {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${location.host}/api/terminal?cols=${cols}&rows=${rows}`;
}

export default function TerminalView({ active, command, onClose }: TerminalViewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const fitRef = useRef<(() => void) | null>(null);
  const [connection, setConnection] = useState<Connection>({ kind: 'connecting' });
  const [attempt, setAttempt] = useState(0);
  const commandSent = useRef(false);

  const send = useCallback((msg: TerminalClientMessage) => {
    const ws = socketRef.current;
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }, []);

  // One xterm per tab, for the tab's lifetime.
  useEffect(() => {
    const host = hostRef.current!;
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
      fontSize: 13,
      scrollback: 5000,
      theme: readTerminalTheme(),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon());
    // Let Ctrl+` reach the drawer instead of the shell.
    term.attachCustomKeyEventHandler((e) => !isTerminalShortcut(e));
    term.open(host);
    termRef.current = term;

    // A hidden tab has no size; fitting it then would shrink the shell to 2 columns.
    const safeFit = () => {
      if (host.clientWidth > 0 && host.clientHeight > 0) fit.fit();
    };
    fitRef.current = safeFit;
    safeFit();

    const input = term.onData((data) => send({ type: 'input', data }));
    const resize = term.onResize(({ cols, rows }) => send({ type: 'resize', cols, rows }));
    const sizes = new ResizeObserver(() => safeFit());
    sizes.observe(host);
    const stopTheme = observeTheme(() => {
      term.options.theme = readTerminalTheme();
    });
    return () => {
      stopTheme();
      sizes.disconnect();
      input.dispose();
      resize.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [send]);

  // One shell per connection; Reconnect / Restart start a new one.
  useEffect(() => {
    const term = termRef.current!;
    const ws = new WebSocket(socketUrl(term.cols, term.rows));
    socketRef.current = ws;
    setConnection({ kind: 'connecting' });
    let ended = false;
    ws.onmessage = (event) => {
      let msg: TerminalServerMessage;
      try {
        msg = JSON.parse(String(event.data)) as TerminalServerMessage;
      } catch {
        return;
      }
      if (msg.type === 'output') term.write(msg.data);
      else if (msg.type === 'ready') {
        setConnection({ kind: 'open' });
        send({ type: 'resize', cols: term.cols, rows: term.rows });
        if (command && !commandSent.current) {
          commandSent.current = true;
          send({ type: 'input', data: `${command}\r` });
        }
      } else if (msg.type === 'exit') {
        ended = true;
        setConnection({ kind: 'exited', code: msg.code });
      } else if (msg.type === 'error') {
        ended = true;
        setConnection({ kind: 'error', message: msg.message });
      }
    };
    ws.onclose = () => {
      if (socketRef.current === ws) socketRef.current = null;
      if (!ended) setConnection({ kind: 'lost' });
    };
    return () => {
      ws.onclose = null;
      ws.onmessage = null;
      ws.close();
      if (socketRef.current === ws) socketRef.current = null;
    };
  }, [attempt, command, send]);

  useEffect(() => {
    if (!active) return;
    const frame = requestAnimationFrame(() => {
      fitRef.current?.();
      termRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [active]);

  const restart = () => {
    termRef.current?.write('\r\n\x1b[2m--- new session ---\x1b[0m\r\n');
    setAttempt((a) => a + 1);
  };

  return (
    <div className="term-view">
      <div className="term-screen" ref={hostRef} />
      {connection.kind !== 'open' && connection.kind !== 'connecting' && (
        <div className="term-notice" role="status">
          {connection.kind === 'lost' && (
            <>
              <span>Connection to the server lost. The shell was closed.</span>
              <button type="button" className="term-btn" onClick={restart}>
                Reconnect
              </button>
            </>
          )}
          {connection.kind === 'exited' && (
            <>
              <span>The shell exited (code {connection.code}).</span>
              <button type="button" className="term-btn" onClick={restart}>
                Restart
              </button>
              <button type="button" className="term-btn" onClick={onClose}>
                Close tab
              </button>
            </>
          )}
          {connection.kind === 'error' && (
            <>
              <span>{connection.message}</span>
              <button type="button" className="term-btn" onClick={restart}>
                Try again
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
