import { BrowserWindow, ipcMain } from 'electron';
import { z } from 'zod';
import { checkWorkspaceSender } from '../ipc';
import {
  getLearningState,
  refreshLearningSources,
  submitLearningPracticeAttempt,
  queryLearningNotes,
  queryLearningPractice,
  getLearningPractice,
  saveLearningSelfReview,
  setLearningPracticeFlags,
} from './index';
import { onLearningUpdate } from './events';
import { isWorkspaceWindow } from '../notifications/system';
import { inspectLearningScopeItem } from './scope';
import {
  inspectLearningNote,
  readLearningNoteVersion,
  restoreLearningNote,
} from './note-revisions';

import {
  askCourse,
  resolveCourseCitation,
  listCourseConcepts,
  compileCourseKnowledge,
} from './knowledge';
import { openCloudDrive } from '../cloud-drive';

export function registerLearningIpc() {
  onLearningUpdate((event) => {
    for (const window of BrowserWindow.getAllWindows())
      if (!window.isDestroyed() && isWorkspaceWindow(window.webContents.getURL()))
        window.webContents.send('learning:update', event);
  });
  const handle = (name: string, fn: (input: unknown) => unknown) =>
    ipcMain.handle(`learning:${name}`, (event, input: unknown) => {
      checkWorkspaceSender(event);
      return fn(input);
    });
  handle('ask-course', askCourse);
  handle('resolve-citation', resolveCourseCitation);
  handle('list-concepts', listCourseConcepts);
  handle('compile-knowledge', compileCourseKnowledge);
  handle('open-cloud-drive', openCloudDrive);
  handle('query-notes', queryLearningNotes);
  handle('query-practice', queryLearningPractice);
  handle('get-practice', getLearningPractice);
  handle('save-self-review', saveLearningSelfReview);
  handle('set-practice-flags', setLearningPracticeFlags);
  handle('inspect-scope-item', inspectLearningScopeItem);
  handle('inspect-note', inspectLearningNote);
  handle('read-note-version', readLearningNoteVersion);
  handle('restore-note', restoreLearningNote);
  ipcMain.handle('learning:get-state', async (event, input: unknown) => {
    checkWorkspaceSender(event);
    await refreshLearningSources();
    return getLearningState(
      z.object({ includePractice: z.boolean().optional() }).strict().optional().parse(input),
    );
  });
  ipcMain.handle('learning:submit-practice-attempt', (event, input: unknown) => {
    checkWorkspaceSender(event);
    submitLearningPracticeAttempt(input);
    return getLearningState();
  });
}
