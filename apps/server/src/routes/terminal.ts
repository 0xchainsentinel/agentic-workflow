import type { FastifyInstance } from 'fastify';
import fastifyWebsocket from '@fastify/websocket';
import type { IPty, spawn as PtySpawn } from 'node-pty';
import { z } from 'zod';
import { MAX_TERMINAL_SESSIONS, type TerminalServerMessage, type TerminalStatus } from '@control-room/shared';
import type { AppContext } from '../context';
import {
  checkTerminalUpgrade,
  terminalCwd,
  terminalEnv,
  terminalShell,
  terminalStatus,
} from '../services/terminal';

const size = {
  cols: z.coerce.number().int().min(2).max(1000),
  rows: z.coerce.number().int().min(1).max(1000),
};

const clientMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('input'), data: z.string().max(1_000_000) }),
  z.object({ type: z.literal('resize'), ...size }),
]);

const openQuery = z.object(size).partial();

export interface TerminalOptions {
  /** Most concurrent shells; defaults to MAX_TERMINAL_SESSIONS. */
  maxSessions?: number;
}

/**
 * `GET /api/terminal/status` and the `/api/terminal` WebSocket: one PTY running the user's login
 * shell per socket. Protocol in packages/shared/src/terminal.ts; security in services/terminal.ts.
 */
export async function terminalRoutes(app: FastifyInstance, ctx: AppContext, opts: TerminalOptions = {}) {
  let status: TerminalStatus = terminalStatus(ctx.config);
  let spawn: typeof PtySpawn | undefined;
  if (status.enabled) {
    try {
      ({ spawn } = await import('node-pty'));
    } catch (e) {
      status = {
        enabled: false,
        reason: `The terminal is unavailable: node-pty failed to load (${String(e)}).`,
      };
    }
  }

  app.get('/api/terminal/status', async () => status);

  if (!status.enabled || !spawn) return;

  const maxSessions = opts.maxSessions ?? MAX_TERMINAL_SESSIONS;
  const sessions = new Set<IPty>();
  app.addHook('onClose', async () => {
    for (const p of sessions) p.kill();
    sessions.clear();
  });

  await app.register(fastifyWebsocket, { options: { maxPayload: 2 * 1024 * 1024 } });

  app.get(
    '/api/terminal',
    {
      websocket: true,
      // Runs before the upgrade: a 403 here means no WebSocket is ever opened.
      preValidation: async (req, reply) => {
        const problem = checkTerminalUpgrade(ctx.config, req.headers);
        if (problem) return reply.code(403).send({ error: problem });
      },
    },
    (socket, req) => {
      const send = (msg: TerminalServerMessage) => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(msg));
      };
      if (sessions.size >= maxSessions) {
        send({
          type: 'error',
          message: `Too many terminals open (at most ${maxSessions}). Close one first.`,
        });
        socket.close(1013, 'Too many terminals');
        return;
      }

      const query = openQuery.safeParse(req.query);
      const { file, args } = terminalShell();
      const cwd = terminalCwd();
      let term: IPty;
      try {
        term = spawn(file, args, {
          name: 'xterm-256color',
          cols: (query.success && query.data.cols) || 80,
          rows: (query.success && query.data.rows) || 24,
          cwd,
          env: terminalEnv(),
        });
      } catch (e) {
        send({ type: 'error', message: `Could not start ${file}: ${String(e)}` });
        socket.close(1011, 'Spawn failed');
        return;
      }
      sessions.add(term);
      send({ type: 'ready', shell: file, cwd });

      let exited = false;
      term.onData((data) => send({ type: 'output', data }));
      term.onExit(({ exitCode }) => {
        exited = true;
        sessions.delete(term);
        send({ type: 'exit', code: exitCode });
        socket.close(1000, 'Shell exited');
      });

      socket.on('message', (raw, isBinary) => {
        if (isBinary) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw.toString());
        } catch {
          return;
        }
        const msg = clientMessage.safeParse(parsed);
        if (!msg.success || exited) return;
        if (msg.data.type === 'input') term.write(msg.data.data);
        else term.resize(msg.data.cols, msg.data.rows);
      });

      socket.on('close', () => {
        sessions.delete(term);
        if (!exited) term.kill();
      });
    },
  );
}
