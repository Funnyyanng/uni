import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';

const api = 'https://mineru.net/api/v4';
const envelope = z.object({
  code: z.union([z.string(), z.number()]),
  data: z.unknown().optional(),
});
const ticket = z.object({ batch_id: z.string().min(1), file_urls: z.array(z.string()).length(1) });
const progress = z.object({
  extract_result: z
    .array(z.object({ state: z.string(), full_zip_url: z.string().optional() }))
    .length(1),
});
const tokenError = 'MinerU Token 无效或已过期，请在设置中重新配置。';

async function request(token: string, path: string, signal: AbortSignal, body?: unknown) {
  const response = await fetch(api + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    redirect: 'error',
    signal,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 401 || response.status === 403) throw new Error(tokenError);
  if (!response.ok) throw new Error('MinerU 请求失败（HTTP ' + response.status + '）');
  const result = envelope.safeParse(await response.json());
  if (!result.success) throw new Error('MinerU 接口返回了无法识别的数据。');
  const code = String(result.data.code);
  if (code === 'A0202' || code === 'A0211') throw new Error(tokenError);
  if (code === '-60006') throw new Error('MinerU 每份文档最多 200 页，请拆分文件后重试。');
  if (code === '-60018') throw new Error('MinerU 今日解析额度已用完，请明天再试。');
  if (code !== '0' && !(code === '-60012' && path.startsWith('/extract/task/')))
    throw new Error('MinerU 请求未成功（' + code + '），请检查文件或稍后重试。');
  return result.data.data;
}

export async function verifyToken(token: string) {
  await request(
    token,
    '/extract/task/00000000-0000-0000-0000-000000000000',
    AbortSignal.timeout(20000),
  );
}

function signedURL(value: string) {
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    !['.mineru.net', '.openxlab.org.cn', '.aliyuncs.com', '.shlab.tech'].some((domain) =>
      url.hostname.endsWith(domain),
    )
  )
    throw new Error('MinerU 返回了无法核实的文件地址，已取消传输。');
  return url;
}

export async function extractDocument(
  token: string,
  document: Blob,
  ext: string,
  ocr: boolean,
  signal: AbortSignal,
) {
  const data = await request(token, '/file-urls/batch', signal, {
    files: [{ name: 'document.' + ext, is_ocr: ocr }],
    model_version: 'vlm',
    language: 'ch',
    enable_formula: true,
    enable_table: true,
  });
  const { batch_id, file_urls } = ticket.parse(data);
  const uploaded = await fetch(signedURL(file_urls[0]!), {
    method: 'PUT',
    body: document,
    signal,
    redirect: 'error',
  });
  if (!uploaded.ok) throw new Error('文档上传失败（HTTP ' + uploaded.status + '）');
  for (;;) {
    const result = progress.parse(
      await request(token, '/extract-results/batch/' + encodeURIComponent(batch_id), signal),
    ).extract_result[0]!;
    if (result.state === 'failed')
      throw new Error('MinerU 未能解析文档，请检查文件是否加密、损坏或超过 200 页。');
    if (result.state === 'done') {
      if (!result.full_zip_url) throw new Error('MinerU 未返回解析文件，请重试。');
      const response = await fetch(signedURL(result.full_zip_url), { signal, redirect: 'error' });
      if (!response.ok || !response.body)
        throw new Error('MinerU 结果下载失败（HTTP ' + response.status + '）');
      const chunks: Buffer[] = [];
      let length = 0;
      for await (const chunk of response.body) {
        length += chunk.byteLength;
        if (length > 256 * 1024 * 1024) throw new Error('MinerU 解析结果超过 256 MB，请分拆文档。');
        chunks.push(Buffer.from(chunk));
      }
      return Buffer.concat(chunks, length);
    }
    await delay(3000, undefined, { signal });
  }
}

const liteApi = 'https://mineru.net/api/v1/agent/parse/';
const liteTicket = z.object({ task_id: z.string().min(1), file_url: z.string() });
const liteProgress = z.object({ state: z.string(), markdown_url: z.string().optional() });

function liteError(status: number) {
  return new Error(
    status === 429
      ? 'MinerU 轻量解析请求过于频繁，请稍后重试。'
      : 'MinerU 轻量解析请求失败（HTTP ' + status + '）。',
  );
}

async function liteRequest(path: string, signal: AbortSignal, body?: object) {
  const result = await fetch(liteApi + path, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal,
    redirect: 'error',
  });
  if (!result.ok) throw liteError(result.status);
  const value = envelope.safeParse(await result.json());
  if (!value.success) throw new Error('MinerU 轻量接口响应异常。');
  if (String(value.data.code) !== '0')
    throw new Error(
      'MinerU 轻量解析失败（' + String(value.data.code).slice(0, 30) + '），请检查文件或稍后重试。',
    );
  return value.data.data;
}
export async function extractLite(document: Blob, ext: string, signal: AbortSignal) {
  if (document.size > 10 * 1024 * 1024)
    throw new Error('MinerU 轻量版每份文档最多 10 MB，请改用精准版。');
  const ticket = liteTicket.parse(
    await liteRequest('file', signal, {
      file_name: 'document.' + ext,
      language: 'ch',
      enable_formula: true,
      enable_table: true,
    }),
  );
  const sent = await fetch(signedURL(ticket.file_url), {
    method: 'PUT',
    body: document,
    redirect: 'error',
    signal,
  });
  if (!sent.ok) throw liteError(sent.status);
  for (;;) {
    const status = liteProgress.parse(
      await liteRequest(encodeURIComponent(ticket.task_id), signal),
    );
    if (status.state === 'failed')
      throw new Error('MinerU 轻量解析未成功，请检查格式或切换到精准版。');
    if (status.state === 'done') {
      if (!status.markdown_url) throw new Error('MinerU 未返回 Markdown。');
      const response = await fetch(signedURL(status.markdown_url), { redirect: 'error', signal });
      if (!response.ok) throw liteError(response.status);
      if (!response.body) throw new Error('MinerU 未返回解析内容。');
      const chunks: Buffer[] = [];
      let length = 0;
      for await (const chunk of response.body) {
        length += chunk.byteLength;
        if (length > 16 * 1024 * 1024) throw new Error('MinerU 轻量版返回的正文超过 16 MB。');
        chunks.push(Buffer.from(chunk));
      }
      return Buffer.concat(chunks, length).toString('utf8').trim();
    }
    await delay(2500, undefined, { signal });
  }
}
