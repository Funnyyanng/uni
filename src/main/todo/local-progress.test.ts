import { it, expect, vi } from 'vitest';
import { describeLocal } from './local-progress';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TodoItem } from '../../shared/todo';
vi.mock('../learning', () => ({}));
vi.mock('../database', () => ({}));
it('separates a local final file from source material and missing files', () => {
  const root = mkdtempSync(join(tmpdir(), 'uni-test-'));
  try {
    const folder = join(root, '作业', '作业一');
    mkdirSync(folder, { recursive: true });
    const item = { title: '作业一' } as TodoItem;
    writeFileSync(join(folder, '题卷.pdf'), 'source');
    expect(describeLocal(item, root, [])).toContain('未找到');
    writeFileSync(join(folder, '提交版.zip'), 'output');
    expect(describeLocal(item, root, [])).toContain('已有提交版');
    expect(describeLocal(item, root, [], 'missing.zip')).toContain('不可用');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
