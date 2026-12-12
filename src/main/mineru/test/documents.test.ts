import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CFB } from 'xlsx';

const env = vi.hoisted(() => ({
  root: '',
  confirm: vi.fn(),
  handlers: new Map<string, (event: unknown, input?: unknown) => unknown>(),
  sender: vi.fn(),
  lite: '',
}));
vi.mock('electron', () => ({
  app: { getPath: () => env.root },
  dialog: { showMessageBox: env.confirm },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) => Buffer.from(text.split('').reverse().join('')),
    decryptString: (blob: Buffer) => blob.toString().split('').reverse().join(''),
  },
  ipcMain: {
    handle: (name: string, fn: (event: unknown, input?: unknown) => unknown) =>
      env.handlers.set(name, fn),
  },
}));
vi.mock('../../settings/prefs', () => ({
  readSetting: () => env.lite,
  writeSetting: (_key: string, value: string) => {
    env.lite = value;
  },
}));
vi.mock('../../ipc', () => ({ checkWorkspaceSender: env.sender }));

import { saveMineruToken } from '../../credentials';
import { getMineruState, mineruTools, parseMineruDocument, registerMineruIpc } from '../index';
import { clearMineruCache } from '../documents';

const fetchMock = vi.fn<typeof fetch>();
let course: string;
let file: string;
const upload = 'https://mineru.oss-cn-shanghai.aliyuncs.com/api-upload/test';
const download = 'https://cdn-mineru.openxlab.org.cn/pdf/test.zip';
function archive(markdown: string, pages?: unknown[]) {
  const zip = CFB.utils.cfb_new();
  CFB.utils.cfb_add(zip, 'full.md', Buffer.from(markdown || ' '));
  if (pages)
    CFB.utils.cfb_add(zip, 'document_content_list.json', Buffer.from(JSON.stringify(pages)));
  CFB.utils.cfb_add(zip, 'images/figure.jpg', Buffer.from('image1'));
  CFB.utils.cfb_add(zip, 'other.txt', Buffer.from('not extracted'));
  return CFB.write(zip, { type: 'buffer', fileType: 'zip' }) as Buffer<ArrayBuffer>;
}

function mockRequest(data: Buffer<ArrayBuffer>) {
  fetchMock
    .mockResolvedValueOnce(
      Response.json({ code: 0, data: { batch_id: 'b1', file_urls: [upload] } }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 200 }))
    .mockResolvedValueOnce(
      Response.json({
        code: 0,
        data: { extract_result: [{ state: 'done', full_zip_url: download }] },
      }),
    )
    .mockResolvedValueOnce(new Response(data));
}

beforeEach(async () => {
  env.lite = '';
  env.root = await mkdtemp(join(tmpdir(), 'uni-mineru-'));
  course = join(env.root, 'Course');
  await mkdir(course);
  file = join(course, '第一讲.pdf');
  await writeFile(file, '%PDF-1.4\n% fixture only\n');
  vi.stubGlobal('fetch', fetchMock);
  env.confirm.mockResolvedValue({ response: 1 });
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  env.handlers.clear();
  await rm(env.root, { recursive: true, force: true });
});

it('requires a valid encrypted token and does not expose its value through IPC', async () => {
  const invalidate = vi.fn();
  registerMineruIpc(invalidate);
  const call = (name: string, value?: unknown) => env.handlers.get('mineru:' + name)!({}, value);
  expect(call('get-state')).toEqual({ configured: false, enabled: false });
  expect(mineruTools(course)).toEqual([]);
  await expect(parseMineruDocument(file, course)).rejects.toThrow('请先');
  expect(fetchMock).not.toHaveBeenCalled();
  fetchMock.mockResolvedValueOnce(Response.json({ code: 'A0202' }));
  await expect(call('save-token', 'bad')).rejects.toThrow('无效');
  expect(invalidate).not.toHaveBeenCalled();
  fetchMock.mockResolvedValueOnce(Response.json({ code: -60012 }));
  expect(await call('save-token', 'Bearer valid-credential')).toEqual({
    configured: true,
    enabled: true,
  });
  expect(fetchMock.mock.calls[1]?.[1]?.method).toBe('GET');
  expect(await readFile(join(env.root, 'mineru-token.bin'), 'utf8')).not.toContain(
    'valid-credential',
  );
  expect(mineruTools(course)[0]?.name).toBe('read_document');
  expect(call('set-enabled', false)).toEqual({ configured: true, enabled: false });
  expect(mineruTools(course)).toEqual([]);
  expect(call('remove-token')).toEqual({ configured: false, enabled: false });
  expect(getMineruState().enabled).toBe(false);
  expect(invalidate).toHaveBeenCalledTimes(3);
  expect(env.sender).toHaveBeenCalledTimes(5);
});

it('rejects a path outside the project, links escaping it, hidden records, and mismatched content before upload', async () => {
  saveMineruToken('sample', true);
  await expect(parseMineruDocument(file, course, undefined, false, 'outdated')).rejects.toThrow(
    '版本已变化',
  );
  const other = join(env.root, 'elsewhere.pdf');
  await writeFile(other, '%PDF-1.4');
  await symlink(other, join(course, 'alias.pdf'));
  for (const filename of ['../elsewhere.pdf', 'alias.pdf', '.private.pdf', 'renamed.pdf']) {
    if (filename.startsWith('.private') || filename === 'renamed.pdf')
      await writeFile(join(course, filename), 'a confidential text');
    await expect(parseMineruDocument(filename, course)).rejects.toThrow(/项目|格式/);
  }
  expect(fetchMock).not.toHaveBeenCalled();
});

it('requires user confirmation before Agent uploads and does not transmit when cancelled', async () => {
  saveMineruToken('sample', true);
  env.confirm.mockResolvedValue({ response: 0 });
  const tool = mineruTools(course)[0]!;
  await expect(
    tool.execute('r', { path: file }, undefined, undefined, {} as never),
  ).rejects.toThrow('取消');
  expect(env.confirm.mock.calls[0]?.[0].detail).toContain('第一讲.pdf');
  expect(fetchMock).not.toHaveBeenCalled();
});

it('shares one content-hash cache between course parsing, Agent full text and exact pages, including OCR, formulas and images', async () => {
  saveMineruToken('sample', true);
  mockRequest(archive('![](images/figure.jpg)'));
  const md = '![](images/figure.jpg)\n\n' + '知识点'.repeat(8100);
  const result = archive(md, [
    { page_idx: 0, text: '$x^2$' },
    { page_idx: 2, table_body: '<table>3</table>' },
    { page_idx: 2, image_caption: ['图三'] },
    { text: 'no page' },
  ]);
  mockRequest(result);
  const [parsed, copy] = await Promise.all([
    parseMineruDocument(file, course),
    parseMineruDocument(file, course),
  ]);
  expect(parsed).toEqual(copy);
  expect(parsed.pages).toEqual([
    { page: 1, text: '$x^2$' },
    { page: 3, text: '<table>3</table>\n\n图三' },
  ]);
  expect(env.confirm).not.toHaveBeenCalled();
  expect(parsed.images).toBe(1);
  expect(parsed.markdown).toContain('![](<');
  const path = parsed.markdown.match(/<([^>]+)>/)![1]!;
  expect(await readFile(path, 'utf8')).toBe('image1');
  expect(await readdir(join(path, '../..'))).not.toContain('other.txt');
  const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
  expect(body).toMatchObject({
    enable_formula: true,
    enable_table: true,
    files: [{ name: 'document.pdf', is_ocr: false }],
  });
  expect(JSON.parse(String(fetchMock.mock.calls[4]?.[1]?.body)).files[0].is_ocr).toBe(true);
  expect(fetchMock.mock.calls[1]?.[1]?.headers).toBeUndefined();
  expect(fetchMock.mock.calls[3]?.[1]?.headers).toBeUndefined();
  const tool = mineruTools(course)[0]!;
  const read = async (fields: Record<string, number>) => {
    const result = await tool.execute(
      'r',
      { path: file, ...fields },
      undefined,
      undefined,
      {} as never,
    );
    return JSON.parse((result.content[0] as { text: string }).text);
  };
  const first = await read({});
  expect(first).toMatchObject({ cached: true, nextOffset: 20000 });
  expect(first.text + (await read({ offset: 20000 })).text).toBe(parsed.markdown);
  expect((await read({ page: 3 })).text).toEqual(parsed.pages[1]!.text);
  await expect(read({ page: 2 })).rejects.toThrow('页码');
  expect(fetchMock).toHaveBeenCalledTimes(8);
  expect(env.confirm).not.toHaveBeenCalled();
  await writeFile(file, '%PDF-1.4\n% changed\n');
  mockRequest(result);
  await read({});
  expect(fetchMock).toHaveBeenCalledTimes(12);
  expect(env.confirm).toHaveBeenCalledTimes(1);
  await clearMineruCache();
  await expect(readFile(path)).rejects.toThrow();
});

it('returns service errors, leaves no invalid cache and supports retry', async () => {
  saveMineruToken('sample', true);
  fetchMock.mockResolvedValueOnce(
    Response.json({ code: 0, data: { batch_id: 'i', file_urls: ['https://example.com/file'] } }),
  );
  await expect(parseMineruDocument(file, course)).rejects.toThrow('地址');
  expect(fetchMock).toHaveBeenCalledTimes(1);
  fetchMock.mockResolvedValueOnce(Response.json({ code: -60006 }));
  await expect(parseMineruDocument(file, course)).rejects.toThrow('200 页');
  mockRequest(archive('retry'));
  expect(await parseMineruDocument(file, course)).toMatchObject({
    markdown: 'retry',
    cached: false,
    pages: [],
  });
  await expect(parseMineruDocument(file, course, AbortSignal.abort())).rejects.toThrow();
});

it('expires the local cache after seven days, and aborts polling without caching', async () => {
  saveMineruToken('sample', true);
  const controller = new AbortController();
  fetchMock
    .mockResolvedValueOnce(
      Response.json({ code: 0, data: { batch_id: 'job', file_urls: [upload] } }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 200 }))
    .mockImplementationOnce(async () => {
      controller.abort();
      return Response.json({ code: 0, data: { extract_result: [{ state: 'running' }] } });
    });
  await expect(parseMineruDocument(file, course, controller.signal)).rejects.toThrow();
  const cache = join(env.root, 'Cache', 'mineru');
  expect(await readdir(cache)).toEqual([]);
  mockRequest(archive('first'));
  expect(await parseMineruDocument(file, course)).toMatchObject({
    cached: false,
    markdown: 'first',
  });
  const old = new Date(Date.now() - 8 * 86400000);
  await utimes(join(cache, (await readdir(cache))[0]!), old, old);
  mockRequest(archive('second'));
  expect(await parseMineruDocument(file, course)).toMatchObject({
    cached: false,
    markdown: 'second',
  });
  expect(await parseMineruDocument(file, course)).toMatchObject({
    cached: true,
    markdown: 'second',
  });
});

function mockLite(text: string) {
  fetchMock
    .mockResolvedValueOnce(
      Response.json({ code: 0, data: { task_id: 'public', file_url: upload } }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 200 }))
    .mockResolvedValueOnce(
      Response.json({ code: 0, data: { state: 'done', markdown_url: download } }),
    )
    .mockResolvedValueOnce(new Response(text));
}
async function pdfPages(count: number) {
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  for (let i = 0; i < count; i++) doc.addPage().drawText('Example ' + i);
  await writeFile(file, await doc.save());
}
it('轻量版只提交明确授权的内容，逐页保留准确位置，跨模式不混用缓存', async () => {
  registerMineruIpc(vi.fn());
  const call = (name: string, value?: unknown) => env.handlers.get('mineru:' + name)!({}, value);
  expect(call('enable-lite')).toEqual({ configured: true, enabled: true, mode: 'lite' });
  await pdfPages(2);
  mockLite('first page');
  mockLite('second page');
  const doc = await parseMineruDocument(file, course, undefined, true);
  expect(env.confirm).toHaveBeenCalledOnce();
  expect(doc.pages).toEqual([
    { page: 1, text: 'first page' },
    { page: 2, text: 'second page' },
  ]);
  expect(fetchMock).toHaveBeenCalledTimes(8);
  const { PDFDocument } = await import('pdf-lib');
  for (const n of [1, 5]) {
    const upload = fetchMock.mock.calls[n]![1]!.body as Blob;
    const single = await PDFDocument.load(await upload.arrayBuffer());
    expect(single.getPageCount()).toBe(1);
  }
  expect(
    fetchMock.mock.calls.every((call) => !new Headers(call[1]?.headers).has('Authorization')),
  ).toBe(true);
  expect((await parseMineruDocument(file, course)).cached).toBe(true);
  expect(fetchMock).toHaveBeenCalledTimes(8);
  expect(call('set-enabled', false)).toMatchObject({ enabled: false, mode: 'lite' });
  await expect(parseMineruDocument(file, course)).rejects.toThrow('请先');
  saveMineruToken('sample', true);
  expect(() => call('enable-lite')).toThrow('已配置精准版');
  mockRequest(archive('precision mode'));
  expect(await parseMineruDocument(file, course)).toMatchObject({
    cached: false,
    markdown: 'precision mode',
  });
});
it('超出轻量版限制时不上传，服务端限流时明确说明且不缓存错误', async () => {
  env.lite = '1';
  await pdfPages(21);
  await expect(parseMineruDocument(file, course)).rejects.toThrow('20 页');
  expect(fetchMock).not.toHaveBeenCalled();
  await pdfPages(1);
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 429 }));
  await expect(parseMineruDocument(file, course)).rejects.toThrow('频繁');
  expect(await readdir(join(env.root, 'Cache', 'mineru'))).toEqual([]);
});
