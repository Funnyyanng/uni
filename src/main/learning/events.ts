import { EventEmitter } from 'node:events';
import type { LearningUpdate } from '../../shared/learning';

const updates = new EventEmitter();

export function emitLearningUpdate(event: LearningUpdate) {
  updates.emit('update', event);
}

export function onLearningUpdate(listener: (event: LearningUpdate) => void) {
  updates.on('update', listener);
  return () => {
    updates.off('update', listener);
  };
}
