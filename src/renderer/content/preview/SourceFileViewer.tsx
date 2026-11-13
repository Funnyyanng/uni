import { isNotebook } from '../../lib/code-language';
import { CodeViewer } from './CodeViewer';
import NotebookViewer from './NotebookViewer';

export function SourceFileViewer({
  truncated,
  resolveImage,
  ...props
}: {
  filename: string;
  value: string;
  truncated?: boolean;
  resolveImage?: (src: string) => string;
  scroll: number;
  onScroll: (top: number) => void;
}) {
  return isNotebook(props.filename) && !truncated ? (
    <NotebookViewer {...props} resolveImage={resolveImage} />
  ) : (
    <CodeViewer {...props} />
  );
}
