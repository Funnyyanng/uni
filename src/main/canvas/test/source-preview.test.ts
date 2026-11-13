import { mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TEXT_EDIT_MAX_BYTES, TEXT_PREVIEW_MAX_BYTES } from '../../../shared/files';
import { getDatabase } from '../../database';
import { boundCanvasFile } from '../local-bindings';
import { readCanvasSource } from '../api';

vi.mock('../../credentials', () => ({}));
vi.mock('../../database', () => ({ getDatabase: vi.fn() }));
vi.mock('../local-bindings', () => ({ boundCanvasFile: vi.fn() }));

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'dela-canvas-preview-'));
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

function cacheFile(title: string, content: string | Buffer) {
  const path = join(directory, title);
  writeFileSync(path, content);
  const source = { kind: 'file', id: 'file:7', title, updatedAt: 'v1' };
  vi.mocked(getDatabase).mockReturnValue({
    prepare: () => ({ get: () => ({ data: JSON.stringify(source) }) }),
  } as unknown as ReturnType<typeof getDatabase>);
  vi.mocked(boundCanvasFile).mockResolvedValue({ path, mime: 'application/octet-stream' });
  return path;
}

it.each([
  ['示例.py', 'print("你好")\n', 'text'],
  ['说明.md', '# 第一节\n', 'markdown'],
])('opens %s as a read-only Canvas source', async (title, content, format) => {
  cacheFile(title, content);
  expect(await readCanvasSource('file:7')).toMatchObject({
    title,
    format,
    text: content,
    readOnly: true,
    updatedAt: 'v1',
  });
});

it.each([
  ['binary.py', Buffer.from([0, 1, 2, 3])],
  ['invalid.pdf', 'This is not a PDF'],
])(
  'keeps non-text and unrecognized specialized documents out of text preview: %s',
  async (title, content) => {
    cacheFile(title, content);
    const preview = await readCanvasSource('file:7');
    expect(preview.format).toBe('binary');
    expect(preview.text).toBeUndefined();
  },
);

it('marks partial source code previews with a bounded UTF-8 head', async () => {
  const prefix = 'x'.repeat(TEXT_EDIT_MAX_BYTES - 1);
  cacheFile('large.js', prefix + '部分数据');
  const preview = await readCanvasSource('file:7');
  expect(preview).toMatchObject({ format: 'text', readOnly: true, truncated: true });
  expect(preview.text).toBe(prefix);
});

it('skips text preview for a file beyond the preview limit', async () => {
  const path = cacheFile('巨大.py', 'x'.repeat(8000));
  truncateSync(path, TEXT_PREVIEW_MAX_BYTES + 1);
  expect((await readCanvasSource('file:7')).format).toBe('binary');
});
