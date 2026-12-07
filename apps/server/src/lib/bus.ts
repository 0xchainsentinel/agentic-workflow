import { EventEmitter } from 'node:events';
import type { AppEvent } from '@control-room/shared';

/** In-process pub/sub for live updates (SSE) and notifications. */
export class Bus {
  private emitter = new EventEmitter();
  constructor() {
    this.emitter.setMaxListeners(0);
  }
  publish(event: AppEvent) {
    this.emitter.emit('event', event);
  }
  subscribe(fn: (event: AppEvent) => void): () => void {
    this.emitter.on('event', fn);
    return () => this.emitter.off('event', fn);
  }
}
