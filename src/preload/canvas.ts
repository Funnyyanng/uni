import type { CanvasApi, CanvasState } from '../shared/api';
import type { CanvasLocalSyncOptions } from '../shared/canvas-local';
import { invoke, on } from './lib';

export const canvas = {
  getState: () => invoke('canvas:get-state'),
  configure: (token: string) => invoke('canvas:configure', token),
  disconnect: () => invoke('canvas:disconnect'),
  syncCourses: () => invoke('canvas:sync-courses'),
  syncCourse: (id: number) => invoke('canvas:sync-course', id),
  archiveCourse: (id: number, archived: boolean) => invoke('canvas:archive-course', id, archived),
  read: (id: string) => invoke('canvas:read', id),
  download: (id: string) => invoke('canvas:download', id),
  reveal: (id: string) => invoke('canvas:reveal', id),
  openLink: (url: string) => invoke('canvas:open-link', url),
  cachedFiles: () => invoke('canvas:cached-files'),
  exportCourseFiles: (courseIds: number[]) => invoke('canvas:export-course-files', courseIds),
  localSyncState: () => invoke('canvas:local-sync-state'),
  configureLocalSync: (courseIds: number[], directory?: string) =>
    invoke('canvas:configure-local-sync', courseIds, directory),
  syncLocal: (options?: CanvasLocalSyncOptions) => invoke('canvas:sync-local', options),
  onState: (listener: (state: CanvasState) => void) => on<CanvasState>('canvas:state', listener),
} satisfies CanvasApi;
