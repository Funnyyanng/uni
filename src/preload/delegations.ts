import type { DelegationApi } from '../shared/delegations';
import { invoke, on } from './lib';
export const delegations = {
  limit: () => invoke('delegations:limit'),
  setLimit: (limit) => invoke('delegations:set-limit', limit),
  list: (parentId) => invoke('delegations:list', parentId),
  stop: (id) => invoke('delegations:stop', id),
  onUpdate: (listener) => on('delegations:update', listener),
} satisfies DelegationApi;
