import { contextBridge } from 'electron';
import { version } from '../../package.json';
import type { DelaApi } from '../shared/api';
import { canvas } from './canvas';
import { cache } from './cache';
import { chat } from './chat';
import { consent } from './consent';
import { context } from './context';
import { backup } from './backup';
import { llm } from './llm';
import { capabilityApi as capability } from './capabilities';
import { layout } from './layout';
import { learning } from './learning';
import { pan } from './pan';
import { mineru } from './mineru';
import { delegations } from './delegations';
import { jobs } from './jobs';
import { life } from './life';
import { projects } from './projects';
import { mail } from './mail';
import { notifications } from './notifications';
import { packages } from './packages';
import { remotes } from './remotes';
import { search } from './search';
import { session } from './session';
import { settings } from './settings';
import { shuiyuan } from './shuiyuan';
import { timetable } from './timetable';
import { todo } from './todo';
import { terminal } from './terminal';
import { update } from './update';
import { windowApi } from './window';
import { workspace } from './workspace';
import { vsjtu } from './vsjtu';

contextBridge.exposeInMainWorld('dela', {
  platform: process.platform,
  vsjtu,
  version,
  updatedOnLaunch: process.argv.includes('--dela-updated'),
  todo,
  terminal,
  remotes,
  search,
  notifications,
  window: windowApi,
  settings,
  consent,
  context,
  backup,
  cache,
  llm,
  chat,
  mail,
  timetable,
  shuiyuan,
  canvas,
  workspace,
  session,
  layout,
  learning,
  pan,
  mineru,
  delegations,
  jobs,
  life,
  projects,
  capability,
  packages,
  update,
} satisfies DelaApi);
