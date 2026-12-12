// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MineruState } from '../../../../shared/mineru';
import { MineruSection } from './MineruSection';
let host: HTMLDivElement;
let root: Root;
const api = {
  getState: vi.fn(async () => ({ configured: false, enabled: false })),
  enableLite: vi.fn(async () => ({ configured: true, enabled: true, mode: 'lite' as const })),
  testConnection: vi.fn(async () => ({
    mode: 'lite' as 'lite' | 'pro',
    text: '本机测试 PDF',
    pages: 1,
    cached: false,
  })),
  saveToken: vi.fn(async () => ({ configured: true, enabled: true })),
  setEnabled: vi.fn(async (enabled: boolean): Promise<MineruState> => ({
    configured: true,
    enabled,
  })),
  removeToken: vi.fn(async () => ({ configured: false, enabled: false })),
  clearCache: vi.fn(async () => {}),
  openTokenPage: vi.fn(async () => {}),
};
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  window.dela = { mineru: api } as unknown as typeof window.dela;
  await act(async () => root.render(<MineruSection />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  delete window.dela;
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
const click = (label: string) =>
  act(async () =>
    [...host.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === label)!
      .click(),
  );
const enterToken = () =>
  act(async () => {
    const input = host.querySelector<HTMLInputElement>('input')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      'fake-token',
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
it('shows the upload notice before opt-in and forgets the token value after saving', async () => {
  expect(host.textContent).toContain('整份文件上传至 MinerU');
  const toggle = host.querySelector<HTMLButtonElement>('[role=switch]')!;
  expect(toggle.disabled).toBe(true);
  expect(host.querySelector('input')?.type).toBe('password');
  await enterToken();
  await click('验证并启用');
  expect(api.saveToken).toHaveBeenCalledWith('fake-token');
  expect(host.querySelector('input')).toBeNull();
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  await act(async () => toggle.click());
  expect(api.setEnabled).toHaveBeenCalledWith(false);
  expect(host.textContent).toContain('已暂停');
  await click('更换 Token');
  expect(host.querySelector('input')?.value).toBe('');
  await click('取消');
  await click('移除 Token');
  expect(api.removeToken).not.toHaveBeenCalled();
  await click('确认移除 Token');
  expect(api.removeToken).toHaveBeenCalledOnce();
  expect(toggle.disabled).toBe(true);
});

it('keeps validation failures visible and lets the user retry or clear the local cache separately', async () => {
  api.saveToken.mockRejectedValueOnce(new Error('Token 无效'));
  await enterToken();
  await click('验证并启用');
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Token 无效');
  expect(host.querySelector('[role=switch]')?.getAttribute('aria-checked')).toBe('false');
  await click('验证并启用');
  expect(host.textContent).toContain('已启用');
  await click('清理解析缓存');
  expect(api.clearCache).toHaveBeenCalledOnce();
  expect(api.removeToken).not.toHaveBeenCalled();
});

it('轻量版无需 Token 且只在点击测试后解析内置 PDF，可暂停并切换到精准版', async () => {
  expect(host.textContent).toContain('10 MB、20 页');
  expect(host.textContent).not.toContain('测试解析');
  await click('启用轻量解析');
  expect(api.enableLite).toHaveBeenCalledOnce();
  expect(api.saveToken).not.toHaveBeenCalled();
  expect(api.testConnection).not.toHaveBeenCalled();
  expect(host.textContent).toContain('测试会向 MinerU 上传一份内置 PDF');
  expect(host.textContent).not.toContain('移除 Token');
  await click('测试解析');
  expect(api.testConnection).toHaveBeenCalledExactlyOnceWith();
  expect(host.textContent).toContain('轻量版 · 在线解析成功 · 1 页');
  expect(host.textContent).toContain('本机测试 PDF');
  const toggle = host.querySelector<HTMLButtonElement>('[role=switch]')!;
  api.setEnabled.mockResolvedValueOnce({ configured: true, enabled: false, mode: 'lite' });
  await act(async () => toggle.click());
  expect(api.setEnabled).toHaveBeenCalledWith(false);
  expect(host.textContent).toContain('已暂停');
  expect(host.textContent).not.toContain('在线解析成功');
  expect(host.textContent).not.toContain('测试解析');
  await click('切换到精准版');
  await enterToken();
  await click('验证并启用');
  expect(host.textContent).toContain('精准版已启用');
  expect(host.textContent).not.toContain('启用轻量解析');
  expect(host.textContent).toContain('移除 Token');
});
it('显示请求失败并允许重试，缓存命中不冒充联机验证', async () => {
  await click('启用轻量解析');
  api.testConnection.mockRejectedValueOnce(new Error('解析超时'));
  await click('测试解析');
  expect(host.querySelector('[role=alert]')?.textContent).toContain('解析超时');
  api.testConnection.mockResolvedValueOnce({
    mode: 'lite',
    pages: 1,
    text: '缓存验证',
    cached: true,
  });
  await click('测试解析');
  expect(host.querySelector('[role=alert]')).toBeNull();
  expect(host.textContent).toContain('读取缓存，未验证当前连接');
  expect(host.textContent).not.toContain('在线解析成功');
});
