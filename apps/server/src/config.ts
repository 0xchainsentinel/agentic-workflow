import path from 'node:path';
import { z } from 'zod';

const schema = z.object({
  PORT: z.coerce.number().int().positive().default(4317),
  HOST: z.string().default('127.0.0.1'),
  DATA_DIR: z.string().default('./data'),
  /** `live` talks to github.com with GITHUB_TOKEN; `fake` keeps an in-memory GitHub (demo/dev). */
  GITHUB_MODE: z.enum(['live', 'fake']).default('live'),
  GITHUB_TOKEN: z.string().default(''),
  /** Overrides every project's provider choice, e.g. `mock` to run the whole flow without a model. */
  AGENT_PROVIDER_OVERRIDE: z.enum(['', 'claude', 'codex', 'mock']).default(''),
  TELEGRAM_BOT_TOKEN: z.string().default(''),
  TELEGRAM_CHAT_ID: z.string().default(''),
  APP_URL: z.string().default(''),
  DISPATCH_INTERVAL_MS: z.coerce.number().int().positive().default(5000),
  /** `1` seeds a sample project on first start when the database is empty. */
  DEMO_SEED: z.enum(['0', '1']).default('0'),
});

export type Config = z.infer<typeof schema> & { dataDir: string; dbPath: string };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.parse(env);
  const dataDir = path.resolve(parsed.DATA_DIR);
  return { ...parsed, dataDir, dbPath: path.join(dataDir, 'control-room.db') };
}
