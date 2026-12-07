import { loadConfig } from './config';
import { openDatabase } from './db/database';
import { Store } from './db/store';
import { Bus } from './lib/bus';
import { buildApp } from './app';
import type { AppContext } from './context';
import { seedDemo } from './seed';
import { createGitHub, Tracker } from './github';

const config = loadConfig();
const bus = new Bus();
const store = new Store(openDatabase(config.dbPath), bus);
store.cancelStaleRuns();
if (config.DEMO_SEED === '1' && store.listProjects().length === 0) {
  seedDemo(store);
  console.log('Loaded the sample project (DEMO_SEED=1).');
}

const github = createGitHub(config);
const tracker = new Tracker(store, github);

const ctx: AppContext = {
  config,
  store,
  bus,
  hooks: {
    createIssueForTask: (taskId) => tracker.publishTask(taskId),
  },
};
const app = await buildApp(ctx, { serveWeb: true });
await app.listen({ port: config.PORT, host: config.HOST });
console.log(`Control Room on http://${config.HOST}:${config.PORT}  (data: ${config.dataDir})`);
