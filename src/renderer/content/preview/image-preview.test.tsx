// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ImagePreview } from './ImagePreview';

let mount: HTMLDivElement;
let root: Root;
let image: HTMLImageElement;
let frame: HTMLElement;
let measure: () => void;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        measure = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  mount = document.createElement('div');
  document.body.append(mount);
  root = createRoot(mount);
  await act(async () => root.render(<ImagePreview src="blob:lecture" title="课程图解.png" />));
  image = mount.querySelector('img')!;
  frame = image.parentElement!;
  Object.defineProperties(image, { naturalWidth: { value: 1600 }, naturalHeight: { value: 900 } });
  Object.defineProperties(frame, {
    clientWidth: { configurable: true, value: 800 },
    clientHeight: { value: 600 },
  });
  await act(async () => {
    measure();
    image.dispatchEvent(new Event('load'));
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  mount.remove();
  vi.unstubAllGlobals();
});

function click(name: string) {
  return act(async () =>
    mount.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!.click(),
  );
}

it('fits each split pane, keeps original dimensions when requested and preserves ratio on zoom', async () => {
  expect(image.style.width).toBe('800px');
  expect(image.style.height).toBe('450px');
  await click('原始大小');
  expect(image.style.width).toBe('1600px');
  Object.defineProperty(frame, 'clientWidth', { value: 400 });
  await act(async () => measure());
  expect(image.style.width).toBe('1600px');
  await click('放大图片');
  expect(image.style.width).toBe('2000px');
  await click('缩小图片');
  await click('适合窗口');
  expect(image.style.width).toBe('400px');
  expect(image.style.height).toBe('225px');
});

it('pans only a zoomed image and returns to fit on double click', async () => {
  frame.setPointerCapture = vi.fn();
  const pointer = (type: string, x: number, y: number) =>
    frame.dispatchEvent(
      new PointerEvent(type, { bubbles: true, pointerId: 1, clientX: x, clientY: y }),
    );
  pointer('pointerdown', 200, 300);
  expect(frame.setPointerCapture).not.toHaveBeenCalled();
  await click('原始大小');
  pointer('pointerdown', 200, 300);
  pointer('pointermove', 150, 210);
  expect(frame.scrollLeft).toBe(50);
  expect(frame.scrollTop).toBe(90);
  await act(async () => {
    image.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  });
  expect(image.style.width).toBe('800px');
});

it('shows a retry button when the image cannot be decoded', async () => {
  await act(async () => {
    image.dispatchEvent(new Event('error'));
  });
  expect(mount.querySelector('[role="alert"]')?.textContent).toContain('图片加载失败');
  await act(async () => mount.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
  expect(mount.querySelector('img')?.alt).toBe('课程图解.png');
});
