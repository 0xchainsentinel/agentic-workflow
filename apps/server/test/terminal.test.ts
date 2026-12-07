import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { TerminalServerMessage } from '@control-room/shared';
import { buildApp } from '../src/app';
import {
  checkTerminalUpgrade,
  isLoopbackHostname,
  terminalEnv,
  terminalStatus,
} from '../src/services/terminal';
import { testContext } from './helpers';

const apps: { close(): Promise<unknown> }[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

async function start(env: Record<string, string> = {}, maxSessions?: number) {
  const app = await buildApp(testContext(env), { terminal: { maxSessions } });
  apps.push(app);
  await app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = app.server.address() as AddressInfo;
  return { app, port };
}

/** A terminal client that collects server messages. */
function connect(port: number, origin: string | null = `http://127.0.0.1:${port}`, host?: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/terminal?cols=100&rows=30`, {
    origin: origin ?? undefined,
    headers: host ? { host } : undefined,
  });
  const messages: TerminalServerMessage[] = [];
  ws.on('message', (raw) => messages.push(JSON.parse(raw.toString()) as TerminalServerMessage));
  const output = () =>
    messages
      .filter((m) => m.type === 'output')
      .map((m) => (m as { data: string }).data)
      .join('');
  const opened = new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  const closed = new Promise<number>((resolve) => ws.once('close', (code) => resolve(code)));
  const send = (msg: unknown) => ws.send(JSON.stringify(msg));
  return { ws, messages, output, opened, closed, send };
}

async function waitFor(check: () => boolean, ms = 10000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('Timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe('terminal security helpers', () => {
  it('recognises loopback hosts', () => {
    for (const h of ['127.0.0.1', '127.1.2.3', 'localhost', '::1', '[::1]', '::ffff:127.0.0.1']) {
      expect(isLoopbackHostname(h), h).toBe(true);
    }
    for (const h of ['0.0.0.0', '192.168.1.2', 'example.com', '::', 'localhost.evil.com', '']) {
      expect(isLoopbackHostname(h), h).toBe(false);
    }
  });

  it('is on for loopback hosts only, unless ENABLE_TERMINAL says otherwise', () => {
    expect(terminalStatus({ HOST: '127.0.0.1', ENABLE_TERMINAL: '' }).enabled).toBe(true);
    expect(terminalStatus({ HOST: '127.0.0.1', ENABLE_TERMINAL: '0' }).enabled).toBe(false);
    const lan = terminalStatus({ HOST: '0.0.0.0', ENABLE_TERMINAL: '' });
    expect(lan.enabled).toBe(false);
    expect(lan.reason).toMatch(/ENABLE_TERMINAL=1/);
    expect(terminalStatus({ HOST: '0.0.0.0', ENABLE_TERMINAL: '1' }).enabled).toBe(true);
  });

  it('checks Origin and Host on upgrade', () => {
    const local = { HOST: '127.0.0.1' };
    expect(
      checkTerminalUpgrade(local, { origin: 'http://localhost:5173', host: '127.0.0.1:4317' }),
    ).toBeNull();
    expect(checkTerminalUpgrade(local, { origin: 'http://[::1]:4317', host: '[::1]:4317' })).toBeNull();
    expect(checkTerminalUpgrade(local, { host: '127.0.0.1:4317' })).toMatch(/Origin/);
    expect(checkTerminalUpgrade(local, { origin: 'null', host: '127.0.0.1:4317' })).toMatch(/Origin/);
    expect(checkTerminalUpgrade(local, { origin: 'https://evil.com', host: '127.0.0.1:4317' })).toMatch(
      /Origin/,
    );
    // DNS rebinding: evil.com resolved to 127.0.0.1, so Origin and Host both say evil.com.
    expect(checkTerminalUpgrade(local, { origin: 'http://evil.com:4317', host: 'evil.com:4317' })).toMatch(
      /Host/,
    );
    const lan = { HOST: '0.0.0.0' };
    expect(checkTerminalUpgrade(lan, { origin: 'http://box:4317', host: 'box:4317' })).toBeNull();
    expect(checkTerminalUpgrade(lan, { origin: 'http://evil.com', host: 'box:4317' })).toMatch(
      /Cross-origin/,
    );
  });

  it('keeps secrets out of the shell environment', () => {
    const env = terminalEnv({ PATH: '/bin', GITHUB_TOKEN: 'x', TELEGRAM_BOT_TOKEN: 'y' });
    expect(env).toMatchObject({ PATH: '/bin', TERM: 'xterm-256color' });
    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(env.TELEGRAM_BOT_TOKEN).toBeUndefined();
  });
});

describe('terminal WebSocket', () => {
  it('runs a shell: input in, output out, resize, killed on close', async () => {
    const { app, port } = await start();
    expect((await app.inject('/api/terminal/status')).json()).toEqual({ enabled: true });

    const t = connect(port);
    await t.opened;
    await waitFor(() => t.messages.some((m) => m.type === 'ready'));
    t.send({ type: 'resize', cols: 120, rows: 40 });
    // The quotes keep the typed command from matching; only the shell's output does.
    t.send({ type: 'input', data: "echo hel''lo; stty size\r" });
    await waitFor(() => /hello/.test(t.output()) && /40 120/.test(t.output()));
    t.send({ type: 'input', data: 'exit\r' });
    expect(await t.closed).toBe(1000);
    expect(t.messages.at(-1)).toEqual({ type: 'exit', code: 0 });
  });

  it('rejects a foreign Origin, a missing Origin and a non-loopback Host', async () => {
    const { port } = await start();
    await expect(connect(port, 'https://evil.example').opened).rejects.toThrow(/403/);
    await expect(connect(port, null).opened).rejects.toThrow(/403/);
    await expect(connect(port, 'http://evil.example:1', 'evil.example:1').opened).rejects.toThrow(/403/);
  });

  it('is disabled on a non-loopback HOST without ENABLE_TERMINAL=1', async () => {
    const { app, port } = await start({ HOST: '0.0.0.0' });
    const status = (await app.inject('/api/terminal/status')).json();
    expect(status.enabled).toBe(false);
    expect(status.reason).toMatch(/ENABLE_TERMINAL/);
    await expect(connect(port).opened).rejects.toThrow();
  });

  it('caps concurrent sessions', async () => {
    const { port } = await start({}, 2);
    const a = connect(port);
    const b = connect(port);
    await Promise.all([a.opened, b.opened]);
    const c = connect(port);
    expect(await c.closed).toBe(1013);
    expect(c.messages[0]).toMatchObject({ type: 'error', message: expect.stringMatching(/at most 2/) });

    // Closing one frees a slot.
    a.ws.close();
    await a.closed;
    await new Promise((r) => setTimeout(r, 50));
    const d = connect(port);
    await d.opened;
    await waitFor(() => d.messages.some((m) => m.type === 'ready'));
    b.ws.close();
    d.ws.close();
  });
});
