import type { PageViewport } from 'pdfjs-dist';
import type { PDFViewer } from 'pdfjs-dist/web/pdf_viewer.mjs';

export const markColors = {
  yellow: { label: '黄色', color: '#facc15' },
  green: { label: '绿色', color: '#34d399' },
  blue: { label: '蓝色', color: '#60a5fa' },
  pink: { label: '粉色', color: '#f472b6' },
};

type PdfSelectionRect = { page: number; x1: number; y1: number; x2: number; y2: number };
export type PdfSelection = { text: string; rects: PdfSelectionRect[] };
export type PdfMark = PdfSelection & {
  id: string;
  tone: keyof typeof markColors;
  note: string;
};

export function selectedPages(selection: PdfSelection) {
  return [...new Set(selection.rects.map((rect) => rect.page))];
}

export function pageLabel(selection: PdfSelection) {
  return `第 ${selectedPages(selection).join('、')} 页`;
}

export function quoteMarkdown(title: string, selection: PdfSelection, note = '') {
  const plain = (text: string) =>
    text.replace(/[\\`*_[\]<>]/g, '\\$&').replace(/\r\n?|\n/g, '\n> ');
  return (
    `> ${plain(selection.text)}\n>\n> —— ${plain(title)} · ${pageLabel(selection)}` +
    (note.trim() ? '\n\n' + note.trim() : '')
  );
}

export function pdfRectToViewport(rect: PdfSelectionRect, viewport: PageViewport) {
  const [x1, y1] = viewport.convertToViewportPoint(rect.x1, rect.y1);
  const [x2, y2] = viewport.convertToViewportPoint(rect.x2, rect.y2);
  return {
    left: (Math.min(x1, x2) / viewport.width) * 100,
    top: (Math.min(y1, y2) / viewport.height) * 100,
    width: (Math.abs(x2 - x1) / viewport.width) * 100,
    height: (Math.abs(y2 - y1) / viewport.height) * 100,
  };
}

export function readPdfSelection(
  selection: Selection | null,
  viewer: PDFViewer,
): PdfSelection | null {
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const text = selection.toString().trim();
  if (!text) return null;
  const root = viewer.viewer;
  if (!root) return null;
  for (const node of [selection.anchorNode, selection.focusNode]) {
    const element = node?.nodeType === Node.ELEMENT_NODE ? (node as Element) : node?.parentElement;
    if (!node || !root.contains(node) || !element?.closest('.textLayer')) return null;
  }
  const rects: PdfSelectionRect[] = [];
  for (const layer of root.querySelectorAll<HTMLElement>('.textLayer')) {
    const pageNumber = Number(layer.closest<HTMLElement>('[data-page-number]')?.dataset.pageNumber);
    const page = viewer.getPageView(pageNumber - 1);
    if (!page) continue;
    const bounds = page.div.getBoundingClientRect();
    if (!bounds.width || !bounds.height) continue;
    const viewport = page.viewport;
    for (let index = 0; index < selection.rangeCount; index++) {
      const range = selection.getRangeAt(index);
      if (!range.intersectsNode(layer)) continue;
      const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (!range.intersectsNode(node)) continue;
        const part = document.createRange();
        part.selectNodeContents(node);
        if (range.startContainer === node) part.setStart(node, range.startOffset);
        if (range.endContainer === node) part.setEnd(node, range.endOffset);
        if (part.collapsed) continue;
        for (const rect of part.getClientRects()) {
          const left = Math.max(rect.left, bounds.left);
          const top = Math.max(rect.top, bounds.top);
          const right = Math.min(rect.right, bounds.right);
          const bottom = Math.min(rect.bottom, bounds.bottom);
          if (right <= left || bottom <= top) continue;
          const [x1, y1] = viewport.convertToPdfPoint(
            ((left - bounds.left) * viewport.width) / bounds.width,
            ((top - bounds.top) * viewport.height) / bounds.height,
          );
          const [x2, y2] = viewport.convertToPdfPoint(
            ((right - bounds.left) * viewport.width) / bounds.width,
            ((bottom - bounds.top) * viewport.height) / bounds.height,
          );
          rects.push({
            page: pageNumber,
            x1: Math.min(x1, x2),
            y1: Math.min(y1, y2),
            x2: Math.max(x1, x2),
            y2: Math.max(y1, y2),
          });
        }
      }
    }
  }
  return rects.length ? { text, rects } : null;
}

export function renderPdfMarks(viewer: PDFViewer, marks: PdfMark[], pageNumber?: number) {
  const root = viewer.viewer;
  if (!root) return;
  const layers = new Map<number, HTMLDivElement>();
  const scope: HTMLElement | Element | undefined = pageNumber
    ? viewer.getPageView(pageNumber - 1)?.div
    : root;
  if (!scope) return;
  for (const layer of scope.querySelectorAll('[data-pdf-highlights]')) layer.remove();
  for (const mark of marks) {
    for (const rect of mark.rects) {
      if (pageNumber && rect.page !== pageNumber) continue;
      const page = viewer.getPageView(rect.page - 1);
      if (!page?.div.querySelector('canvas')) continue;
      let layer = layers.get(rect.page);
      if (!layer) {
        layer = document.createElement('div');
        layer.dataset.pdfHighlights = '';
        layer.setAttribute('aria-hidden', 'true');
        layer.className = 'pointer-events-none absolute inset-0 z-10 select-none';
        page.div.append(layer);
        layers.set(rect.page, layer);
      }
      const bounds = pdfRectToViewport(rect, page.viewport);
      const block = document.createElement('div');
      block.className = 'absolute rounded-[2px] opacity-35';
      Object.assign(block.style, {
        left: `${bounds.left}%`,
        top: `${bounds.top}%`,
        width: `${bounds.width}%`,
        height: `${bounds.height}%`,
        backgroundColor: markColors[mark.tone].color,
      });
      layer.append(block);
    }
  }
}

export function pdfMarks(documentId: string, change?: PdfMark | string): Promise<PdfMark[]> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('uni-pdf-annotations', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('marks').createIndex('by-document', 'documentId');
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('marks', change ? 'readwrite' : 'readonly');
      const store = transaction.objectStore('marks');
      if (typeof change === 'string') store.delete([documentId, change]);
      else if (change) store.put({ documentId, mark: change }, [documentId, change.id]);
      const result = store.index('by-document').getAll(documentId);
      transaction.onabort = () => reject(transaction.error);
      transaction.oncomplete = () => {
        const marks = result.result.map(({ mark }: { mark: PdfMark }) => mark);
        marks.sort((a, b) => {
          const first = a.rects[0]!;
          const second = b.rects[0]!;
          return first.page - second.page || second.y2 - first.y2 || first.x1 - second.x1;
        });
        resolve(marks);
        if (change)
          window.dispatchEvent(new CustomEvent('pdf-marks:' + documentId, { detail: marks }));
      };
      db.close();
    };
  });
}
