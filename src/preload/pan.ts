import type { PanApi, PanState } from '../shared/pan';
import { invoke, on } from './lib';
export const pan = {
  getState: () => invoke('pan:get-state'),
  initializeAutoPull: (id: string) => invoke('pan:initialize-auto-pull', id),
  upload: (id: string) => invoke('pan:upload', id),
  pull: (id?: string) => invoke('pan:pull', id),
  setAutoPull: (id: string, enabled: boolean) => invoke('pan:set-auto-pull', { id, enabled }),
  setPeriodicPull: (enabled: boolean) => invoke('pan:set-periodic-pull', enabled),
  cancel: () => invoke('pan:cancel'),
  onUpdate: (listener: (state: PanState) => void) => on('pan:state', listener),
} satisfies PanApi;
