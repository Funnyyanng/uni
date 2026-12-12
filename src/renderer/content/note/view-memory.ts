import type { EditorState } from '@codemirror/state';
import type { NoteMode } from './document-toolbar';

type NoteView = {
  mode?: NoteMode;
  previewScroll?: number;
  editor?: { state: EditorState; scrollTop: number };
};

export const noteViewKey = (tabId: string, groupId: string) =>
  `${tabId}:${encodeURIComponent(groupId)}`;

export const noteViews = new Map<string, NoteView>();

export function rememberNoteView(key: string, changes: NoteView) {
  noteViews.set(key, { ...noteViews.get(key), ...changes });
}

export function moveNoteView(from: string, to: string) {
  if (from === to) return;
  const view = noteViews.get(from);
  if (view) {
    noteViews.set(to, view);
    noteViews.delete(from);
  }
}
