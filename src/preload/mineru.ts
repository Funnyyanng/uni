import type { MineruApi } from '../shared/mineru';
import { invoke } from './lib';

export const mineru = {
  getState: () => invoke('mineru:get-state'),
  enableLite: () => invoke('mineru:enable-lite'),
  testConnection: () => invoke('mineru:test-connection'),
  saveToken: (token: string) => invoke('mineru:save-token', token),
  setEnabled: (enabled: boolean) => invoke('mineru:set-enabled', enabled),
  removeToken: () => invoke('mineru:remove-token'),
  openTokenPage: () => invoke('mineru:open-token-page'),
  clearCache: () => invoke('mineru:clear-cache'),
} satisfies MineruApi;
