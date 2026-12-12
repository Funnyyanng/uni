import { createHash, randomUUID } from 'node:crypto';
import { openAsBlob } from 'node:fs';
import { mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { app, dialog } from 'electron';
import { fileTypeFromBlob } from 'file-type';
import { fromBufferPromise } from 'yauzl';
import { z } from 'zod';
import { mineruSettings, parseLite } from './lite';
import { extractDocument } from './client';

const lifetime = 7 * 24 * 60 * 60 * 1000;
const extensions = new Set(['pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx']);
const documentSchema = z.object({
  markdown: z.string(),
  pages: z.array(z.object({ page: z.number().int().positive(), text: z.string() })),
  images: z.number().int().nonnegative(),
});
type ParsedDocument = z.infer<typeof documentSchema>;
const parsing = new Map<string, Promise<ParsedDocument>>();
const cacheRoot = () => join(app.getPath('userData'), 'Cache', 'mineru');

export async function clearMineruCache() {
  if (parsing.size) throw new Error('文档仍在解析中，请结束后再清理缓存。');
  await rm(cacheRoot(), { recursive: true, force: true });
}

function extractPages(list: unknown) {
  const pages = new Map<number, string[]>();
  if (Array.isArray(list))
    for (const item of list) {
      if (!item || !Number.isSafeInteger(item.page_idx) || item.page_idx < 0) continue;
      const page = item.page_idx + 1;
      const parts = pages.get(page) ?? [];
      for (const value of [
        item.text,
        item.list_items,
        item.image_caption,
        item.image_footnote,
        item.table_caption,
        item.table_body,
        item.table_footnote,
        item.code_caption,
        item.code_body,
      ].flat()) {
        if (typeof value === 'string' && value.trim()) parts.push(value.trim());
      }
      if (parts.length) pages.set(page, parts);
    }
  return [...pages]
    .sort(([a], [b]) => a - b)
    .map(([page, parts]) => ({ page, text: parts.join('\n\n') }));
}

async function unpack(
  archive: Buffer,
  staging: string,
  target: string,
  signal: AbortSignal,
): Promise<ParsedDocument> {
  await mkdir(join(staging, 'images'), { recursive: true, mode: 0o700 });
  const zip = await fromBufferPromise(archive, { lazyEntries: true });
  let markdown = '';
  let pages: ParsedDocument['pages'] = [];
  const images = new Set<string>();
  let bytes = 0;
  for await (const entry of zip.eachEntry()) {
    signal.throwIfAborted();
    const image = /^images\/([\w.-]+\.(?:png|jpe?g|webp|gif|bmp|jp2))$/i.exec(entry.fileName)?.[1];
    const structured = /^(?:[^/]+_)?content_list\.json$/i.test(entry.fileName);
    if (!image && !structured && entry.fileName !== 'full.md') continue;
    bytes += entry.uncompressedSize;
    if (bytes > 512 * 1024 * 1024 || entry.uncompressedSize > 64 * 1024 * 1024)
      throw new Error('MinerU 结果解压后过大，请分拆文档。');
    const data = await buffer(await zip.openReadStreamPromise(entry));
    if (image) {
      await writeFile(join(staging, 'images', image), data);
      images.add(image);
    } else if (structured) pages = extractPages(JSON.parse(data.toString('utf8')));
    else markdown = data.toString('utf8');
  }
  if (!markdown.trim()) markdown = pages.map((page) => page.text).join('\n\n');
  markdown = markdown.replace(/\]\((?:\.\/)?images\/([\w.-]+)\)/g, (match, image: string) =>
    images.has(image) ? '](<' + join(target, 'images', image).split(sep).join('/') + '>)' : match,
  );
  return { markdown, pages, images: images.size };
}

async function parseFile(
  path: string,
  hashDir: string,
  blob: Blob,
  signal: AbortSignal,
  confirm: boolean,
  mode: 'pro' | 'lite',
) {
  const ext = extname(path).slice(1).toLowerCase();
  const detected = (await fileTypeFromBlob(blob))?.ext;
  if (detected !== ext && !(detected === 'cfb' && ['doc', 'xls', 'ppt'].includes(ext)))
    throw new Error('文件内容与扩展名不匹配，请检查文件格式。');
  signal.throwIfAborted();
  if (confirm) {
    const { response } = await dialog.showMessageBox({
      type: 'question',
      title: 'MinerU 文档解析',
      message: '将这份文件上传到 MinerU 解析？',
      detail:
        path +
        (mode === 'lite'
          ? '\n\n轻量模式会将文档全部内容发送至 MinerU，PDF 逐页上传。公式与表格需核对。'
          : '\n\n将发送整份文件。若正文为空，会自动重试 OCR。') +
        '结果在本机缓存 7 天，解析内容可供当前对话使用。',
      buttons: ['取消', '上传并解析'],
      defaultId: 0,
      cancelId: 0,
      signal,
    });
    if (response !== 1) throw new Error('已取消 MinerU 上传，请改用本地文档读取。');
  }
  signal.throwIfAborted();
  const settings = mineruSettings();
  if (settings?.mode !== mode) throw new Error('MinerU 模式已变化，请重试。');
  if (!settings?.enabled) throw new Error('请先在设置中启用 MinerU。');
  const staging = hashDir + '.' + randomUUID();
  try {
    if (settings.mode === 'lite') {
      const result = await parseLite(blob, ext, signal);
      signal.throwIfAborted();
      await mkdir(staging, { mode: 0o700 });
      await writeFile(join(staging, 'result.json'), JSON.stringify(result));
      await rename(staging, hashDir);
      return result;
    }
    for (const ocr of [false, true]) {
      const archive = await extractDocument(settings.token, blob, ext, ocr, signal);
      const result = await unpack(archive, staging, hashDir, signal);
      const text = result.markdown.replace(/!\[[^\]\n]*\]\(<[^>\n]+>\)/g, '').trim();
      if (!result.markdown.trim() || (!ocr && !result.pages.length && !text)) {
        await rm(staging, { recursive: true, force: true });
        continue;
      }
      signal.throwIfAborted();
      await writeFile(join(staging, 'result.json'), JSON.stringify(result));
      await rename(staging, hashDir);
      return result;
    }
    throw new Error('MinerU 未能提取正文，已尝试 OCR。');
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function readCache(directory: string) {
  try {
    const data = await readFile(join(directory, 'result.json'), 'utf8');
    return documentSchema.parse(JSON.parse(data));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    if (!(error instanceof SyntaxError || error instanceof z.ZodError)) throw error;
    await rm(directory, { recursive: true, force: true });
  }
}

export async function parseMineruDocument(
  path: string,
  root: string,
  signal?: AbortSignal,
  confirm = false,
  expectedRevision?: string,
) {
  signal?.throwIfAborted();
  const absolute = await realpath(resolve(root, path));
  const local = relative(await realpath(root), absolute);
  if (!local || isAbsolute(local) || local.split(sep).some((part) => part.startsWith('.')))
    throw new Error('只能解析当前本地项目目录内的可见文档。');
  if (!extensions.has(extname(absolute).slice(1).toLowerCase()))
    throw new Error('请选择 PDF、Word、PowerPoint 或 Excel 文档。');
  const file = await stat(absolute);
  if (!file.isFile() || !file.size) throw new Error('请选择非空文件。');
  if (file.size > 200 * 1024 * 1024) throw new Error('MinerU 每份文档不能超过 200 MB。');
  const settings = mineruSettings();
  if (!settings?.enabled) throw new Error('请先在设置中配置并启用 MinerU。');
  if (settings.mode === 'lite' && file.size > 10 * 1024 * 1024)
    throw new Error('MinerU 轻量版每份文档最多 10 MB，请改用精准版。');
  const blob = await openAsBlob(absolute);
  const hash = createHash('sha256');
  for await (const chunk of blob.stream()) {
    signal?.throwIfAborted();
    hash.update(chunk);
  }
  const revision = hash.digest('hex');
  if (expectedRevision !== undefined && revision !== expectedRevision)
    throw new Error('来源版本已变化，请重新选择资料。');
  const cache = cacheRoot();
  const directory = join(cache, settings.mode === 'lite' ? 'lite-' + revision : revision);
  await mkdir(cache, { recursive: true, mode: 0o700 });
  for (const name of await readdir(cache)) {
    const path = join(cache, name);
    const info = await stat(path).catch(() => null);
    if (info && Date.now() - info.mtimeMs > lifetime)
      await rm(path, { recursive: true, force: true });
  }
  const cached = await readCache(directory);
  signal?.throwIfAborted();
  if (cached) return { ...cached, cached: true };
  let work = parsing.get(directory);
  if (!work) {
    const timeout = AbortSignal.timeout(15 * 60 * 1000);
    work = parseFile(
      absolute,
      directory,
      blob,
      signal ? AbortSignal.any([signal, timeout]) : timeout,
      confirm,
      settings.mode,
    ).finally(() => parsing.delete(directory));
    parsing.set(directory, work);
  }
  const parsed = await work;
  signal?.throwIfAborted();
  return { ...parsed, cached: false };
}
