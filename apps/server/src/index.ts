import { loadConfig } from './config';
import { openDatabase } from './db/database';
import { Store } from './db/store';
import { Bus } from './lib/bus';
import { buildApp } from './app';
import type { AppContext } from './context';
import { createEngine } from './engine';
import { seedDemo } from './seed';

const config = loadConfig();
const bus = new Bus();
const store = new Store(openDatabase(config.dbPath), bus);
store.cancelStaleRuns();
if (config.DEMO_SEED === '1' && store.listProjects().length === 0) {
  seedDemo(store);
  console.log('Loaded the sample project (DEMO_SEED=1).');
}

const engine = createEngine(config, store);
const ctx: AppContext = { config, store, bus, hooks: engine.hooks };
const app = await buildApp(ctx, { serveWeb: true });
await app.listen({ port: config.PORT, host: config.HOST });
engine.start();
console.log(`Control Room on http://${config.HOST}:${config.PORT}  (data: ${config.dataDir})`);
console.log(
  `GitHub: ${config.GITHUB_MODE}${config.AGENT_PROVIDER_OVERRIDE ? ` · agents: ${config.AGENT_PROVIDER_OVERRIDE}` : ''}`,
);

const shutdown = async () => {
  await engine.stop();
  await app.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
