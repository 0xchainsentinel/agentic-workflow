import { loadConfig } from '../src/config';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { Bus } from '../src/lib/bus';
import type { AppContext } from '../src/context';

export function testContext(env: Record<string, string> = {}): AppContext {
  const config = loadConfig({ DATA_DIR: '/tmp/control-room-test', GITHUB_MODE: 'fake', ...env });
  const bus = new Bus();
  const store = new Store(openDatabase(':memory:'), bus);
  return { config, store, bus, hooks: {} };
}
