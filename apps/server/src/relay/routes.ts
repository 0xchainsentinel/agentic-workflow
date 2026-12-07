import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { RelayHttpError } from './mailbox';
import type { RelayService } from './service';

const login = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9-]{1,39}(\[bot\])?$/, 'Use GitHub logins (letters, digits, dashes; apps end in [bot])');

const settingsBody = z
  .object({
    connection: z.enum(['direct', 'relay']),
    replyAuthors: z.array(login).max(20),
  })
  .partial();

const messageBody = z.object({ body: z.string().trim().min(1).max(20000) });

type Params = { Params: { id: string } };

/** Relay API (docs/claude-relay.md). Registered next to the core routes by index.ts. */
export async function relayRoutes(app: FastifyInstance, relay: RelayService) {
  const handle = async <T>(reply: FastifyReply, fn: () => Promise<T>, code = 200) => {
    try {
      const out = await fn();
      return reply.code(code).send(out);
    } catch (e) {
      if (e instanceof RelayHttpError) return reply.code(e.status).send({ error: e.message });
      throw e;
    }
  };

  app.get('/api/relay/settings', async () => relay.settings());

  app.put('/api/relay/settings', async (req) => relay.putSettings(settingsBody.parse(req.body ?? {})));

  app.get<Params>('/api/projects/:id/relay', (req, reply) => handle(reply, () => relay.view(req.params.id)));

  app.post<Params>('/api/projects/:id/relay/start', (req, reply) =>
    handle(reply, () => relay.startProject(req.params.id)),
  );

  app.post<Params>('/api/projects/:id/relay/messages', async (req, reply) => {
    const { body } = messageBody.parse(req.body ?? {});
    return handle(reply, () => relay.sendMessage(req.params.id, body), 201);
  });

  app.post<Params>('/api/projects/:id/relay/finalise', (req, reply) =>
    handle(reply, () => relay.finalise(req.params.id), 202),
  );
}
