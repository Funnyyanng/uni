import { expect, it } from 'vitest';
import type { LearningCourse } from '../../../shared/learning';
import type { TodoItem } from '../../../shared/todo';
import { learningPrompt } from './learning-prompt';

const course: LearningCourse = {
  id: 23,
  name: '课程甲',
  projectId: 'semester',
  directory: '/semester/课程甲',
  workingDirectory: '/work/23',
  sources: [],
};
const assignment: TodoItem = {
  id: 'canvas:23:42',
  source: 'canvas',
  courseId: 23,
  assignmentId: 42,
  title: '第一次作业',
  notes: '',
  status: 'pending',
  dueAt: null,
  createdAt: '2026-10-29T00:00:00Z',
  readAt: null,
  syncedAt: '2026-10-29T01:00:00Z',
};

it('keeps a Canvas assignment concrete even when its files are not locally registered', () => {
  const prompt = learningPrompt(course, 'assignment', undefined, { assignment });
  expect(prompt).toContain('完成所选作业');
  expect(prompt).toContain('"courseId":23,"assignmentId":42');
  expect(prompt).toContain('"dueAt":null');
  expect(prompt).toContain('query_assignments');
  expect(prompt).toContain('assignmentIds: [assignmentId]');
  expect(prompt).toContain('sync_local_canvas');
  expect(prompt).toContain('已经提交、已批改或豁免时跳过');
  expect(prompt).toContain('不要提交到 Canvas');
  expect(prompt).toContain('不开始、继续或提交测验');
});

it('keeps selected notes independent of the Canvas pending assignment gate', () => {
  const prompt = learningPrompt(course, 'notes', undefined, {
    paths: ['/semester/课程甲/课件.pdf'],
  });
  expect(prompt).toContain('所选材料的学习笔记');
  expect(prompt).not.toContain('本次作业来自 Canvas 未提交清单');
});

it('keeps exact page ranges and chapter boundaries in selected notes', () => {
  const scope = {
    courseId: 23,
    items: [
      {
        kind: 'source' as const,
        id: 'file:1',
        title: '密码学',
        path: '/semester/课程甲/密码学.pdf',
        version: 'sha-a',
        selection: {
          kind: 'pages' as const,
          ranges: [
            { start: 3, end: 5 },
            { start: 9, end: 9 },
          ],
        },
      },
      {
        kind: 'note' as const,
        id: 'note:1',
        title: '金融笔记',
        path: '/semester/课程甲/学习笔记/金融.md',
        version: 'sha-b',
        selection: { kind: 'sections' as const, sectionIds: ['section:12'] },
      },
    ],
  };
  const prompt = learningPrompt(course, 'notes', undefined, { scope });
  expect(prompt).toContain(JSON.stringify(scope));
  expect(prompt).toContain('不得静默扩展到未选页段');
  expect(prompt).toContain('保留未选章节和用户批注');
  expect(prompt).toContain('发生冲突保留原文');
  expect(prompt).toContain('coveredScopes');
});

it('generates a bounded practice group with four explanation parts without fabricating user activity', () => {
  const prompt = learningPrompt(course, 'practice', undefined, {
    practiceCount: 7,
    groupId: 'job-seven',
  });
  expect(prompt).toContain('7 道自学练习');
  expect(prompt).toContain('groupId=job-seven');
  expect(prompt).toContain('knowledge（知识点讲解）');
  expect(prompt).toContain('strategy（解题思路）');
  expect(prompt).toContain('answer（完整答案与步骤）');
  expect(prompt).toContain('pitfalls（易错点）');
  expect(prompt).toContain('不要求先填答案、不自动评分、不安排复习日期');
  expect(prompt).toContain('不创建虚构的作答或自评记录');
});
