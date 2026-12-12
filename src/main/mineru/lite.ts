import { randomInt } from 'node:crypto';
import { loadMineruToken } from '../credentials';
import { readSetting, writeSetting } from '../settings/prefs';
import { extractLite } from './client';

const key = 'mineru-lite';

export function mineruSettings() {
  const pro = loadMineruToken();
  if (pro) return { ...pro, mode: 'pro' as const };
  const lite = readSetting(key);
  return lite === '1' || lite === '0' ? { enabled: lite === '1', mode: 'lite' as const } : null;
}
export function setLite(enabled: boolean | null) {
  writeSetting(key, enabled === null ? '' : enabled ? '1' : '0');
}

function assertLite(signal: AbortSignal) {
  signal.throwIfAborted();
  const current = mineruSettings();
  if (!current?.enabled || current.mode !== 'lite')
    throw new Error('MinerU 模式已变化，解析已停止。');
}

export async function parseLite(blob: Blob, ext: string, signal: AbortSignal) {
  const pages: { page: number; text: string }[] = [];
  if (ext !== 'pdf') {
    if (!['docx', 'pptx', 'xlsx'].includes(ext))
      throw new Error('轻量解析支持 PDF、DOCX、PPTX 和 XLSX，旧版 Office 格式请使用精准版。');
    assertLite(signal);
    const markdown = await extractLite(blob, ext, signal);
    if (!markdown) throw new Error('MinerU 轻量版未返回正文。');
    return { markdown, pages, images: 0 };
  }
  const { PDFDocument } = await import('pdf-lib');
  const pdf = await PDFDocument.load(await blob.arrayBuffer(), { updateMetadata: false }).catch(
    () => {
      throw new Error('无法读取 PDF，请确认文件未加密且完整。');
    },
  );
  const count = pdf.getPageCount();
  if (!count || count > 20) throw new Error('MinerU 轻量版每份 PDF 限 1 至 20 页，请改用精准版。');
  // 轻量接口只返回 Markdown。逐页复制再提交，用原文件页序保留可追溯的引用。
  for (let i = 0; i < count; i++) {
    assertLite(signal);
    const part = await PDFDocument.create({ updateMetadata: false });
    const [page] = await part.copyPages(pdf, [i]);
    part.addPage(page!);
    const single = new Blob([Uint8Array.from(await part.save())]);
    assertLite(signal);
    const text = await extractLite(single, 'pdf', signal);
    if (text) pages.push({ page: i + 1, text });
  }
  if (!pages.length) throw new Error('MinerU 轻量版未识别出正文。');
  return {
    pages,
    images: 0,
    markdown: pages.map((p) => '## 第 ' + p.page + ' 页\n\n' + p.text).join('\n\n'),
  };
}

export async function sampleDocument() {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const sample = String(randomInt(100000, 1000000));
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([612, 792]);
  for (const [i, line] of [
    'Uni Document Test',
    'Reference number ' + sample,
    'Cost 35 + 7 = 42',
  ].entries()) {
    page.drawText(line, { x: 60, y: 710 - i * 48, size: 19, font });
  }
  return { sample, bytes: await pdf.save() };
}
