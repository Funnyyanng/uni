import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  directory: '',
  get: vi.fn(),
  changed: undefined as
    ((event: unknown, cookie: unknown, cause: string, removed: boolean) => void) | undefined,
}));
vi.mock('electron', () => ({
  app: { getPath: () => state.directory },
  safeStorage: {
    isEncryptionAvailable: () => true,
    decryptString: () => {
      throw new Error('unavailable old key');
    },
    encryptString: (value: string) => Buffer.from(value),
  },
  session: {
    fromPartition: () => ({
      cookies: {
        get: state.get,
        on: (_event: string, fn: typeof state.changed) => {
          state.changed = fn;
        },
      },
    }),
  },
}));
vi.mock('../ipc', () => ({ attachContextMenu: vi.fn() }));
afterEach(() => {
  if (state.directory) rmSync(state.directory, { recursive: true, force: true });
});

it('retries a failed initialization instead of retaining a rejected promise', async () => {
  vi.resetModules();
  state.directory = mkdtempSync(join(tmpdir(), 'dela-campus-retry-'));
  state.get.mockReset().mockRejectedValueOnce(new Error('temporary failure')).mockResolvedValue([]);
  const { getCampusSession } = await import('../campus');
  await expect(getCampusSession()).rejects.toThrow('temporary failure');
  await expect(getCampusSession()).resolves.toBeDefined();
  expect(state.get).toHaveBeenCalledTimes(2);
});

it('allows a fresh login while preserving an unreadable session before replacement', async () => {
  vi.resetModules();
  state.directory = mkdtempSync(join(tmpdir(), 'dela-campus-recovery-'));
  state.get.mockReset().mockResolvedValue([]);
  const path = join(state.directory, 'campus-session.bin');
  writeFileSync(path, 'old encrypted session');
  const { getCampusSession } = await import('../campus');
  await expect(getCampusSession()).resolves.toBeDefined();
  expect(readFileSync(path, 'utf8')).toBe('old encrypted session');
  state.changed?.(
    {},
    { domain: 'sjtu.edu.cn', name: 'session', value: 'test', session: true },
    'explicit',
    false,
  );
  const backup = readdirSync(state.directory).find((name) => name.endsWith('.bak'));
  expect(backup).toBeDefined();
  expect(readFileSync(join(state.directory, backup!), 'utf8')).toBe('old encrypted session');
  expect(JSON.parse(readFileSync(path, 'utf8'))).toHaveLength(1);
});
