import { LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { extensionOf } from '../../shared/files';

export const isNotebook = (filename: string) => extensionOf(filename) === '.ipynb';

export function codeLanguageFor(filename: string) {
  return LanguageDescription.matchFilename(
    languages,
    isNotebook(filename) ? 'notebook.json' : filename,
  );
}
