import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import type { TerminalStatus } from '@control-room/shared';
import { SECRET_ENV_VARS, type Config } from '../config';

/** `localhost`, 127.0.0.0/8 and ::1 (with or without brackets, or IPv4-mapped). */
export function isLoopbackHostname(hostname: string): boolean {
  let h = hostname.trim().toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h.startsWith('::ffff:')) h = h.slice('::ffff:'.length);
  if (net.isIPv4(h)) return h.startsWith('127.');
  if (net.isIPv6(h)) return h === '::1' || h === '0:0:0:0:0:0:0:1';
  return false;
}

/** The hostname part of a Host header (`127.0.0.1:4317`, `[::1]:4317`), or null if malformed. */
function hostHeaderName(host: string | undefined): string | null {
  if (!host) return null;
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return null;
  }
}

function parseOrigin(origin: string | undefined): URL | null {
  if (!origin) return null;
  try {
    const url = new URL(origin);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

/** Whether the server should offer a terminal at all, and why not. */
export function terminalStatus(config: Pick<Config, 'HOST' | 'ENABLE_TERMINAL'>): TerminalStatus {
  if (config.ENABLE_TERMINAL === '0') {
    return { enabled: false, reason: 'The terminal is turned off (ENABLE_TERMINAL=0).' };
  }
  if (config.ENABLE_TERMINAL !== '1' && !isLoopbackHostname(config.HOST)) {
    return {
      enabled: false,
      reason: `The server listens on ${config.HOST}, which is reachable from other machines, and has no login. Set ENABLE_TERMINAL=1 to allow a shell anyway.`,
    };
  }
  return { enabled: true };
}

/**
 * Checks a terminal WebSocket upgrade. Returns an error message, or null when it may proceed.
 *
 * - Loopback server (the default): Origin and Host must both be loopback. A page on another site
 *   can't pass the Origin check (cross-site WebSocket hijacking), and a hostile domain rebound to
 *   127.0.0.1 can't pass the Host check (DNS rebinding).
 * - Non-loopback server with ENABLE_TERMINAL=1: the Origin must be the same origin as the Host
 *   the browser connected to.
 */
export function checkTerminalUpgrade(
  config: Pick<Config, 'HOST'>,
  headers: { origin?: string; host?: string },
): string | null {
  const origin = parseOrigin(headers.origin);
  const host = hostHeaderName(headers.host);
  if (!origin) return 'Missing or invalid Origin';
  if (!host) return 'Missing or invalid Host';
  if (isLoopbackHostname(config.HOST)) {
    if (!isLoopbackHostname(host)) return 'Host is not a loopback address';
    if (!isLoopbackHostname(origin.hostname)) return 'Origin is not a loopback address';
    return null;
  }
  if (origin.host.toLowerCase() !== headers.host!.toLowerCase()) return 'Cross-origin request';
  return null;
}

/** The terminal's environment: the server's, minus secrets, with a colour-capable TERM. */
export function terminalEnv(base: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  const secrets: readonly string[] = SECRET_ENV_VARS;
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined && !secrets.includes(key)) env[key] = value;
  }
  env.TERM = 'xterm-256color';
  env.COLORTERM = 'truecolor';
  return env;
}

/** The user's login shell: $SHELL, else bash, else sh. */
export function terminalShell(env: NodeJS.ProcessEnv = process.env): { file: string; args: string[] } {
  if (process.platform === 'win32') return { file: env.COMSPEC || 'powershell.exe', args: [] };
  const candidates = [env.SHELL, '/bin/bash', '/usr/bin/bash', '/bin/sh'];
  const file = candidates.find((c): c is string => !!c && fs.existsSync(c)) ?? '/bin/sh';
  return { file, args: ['-l'] };
}

export function terminalCwd(): string {
  return os.homedir();
}
