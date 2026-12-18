import { readdirSync, statSync, realpathSync } from 'node:fs';
import { join, basename, sep } from 'node:path';
import type { TodoItem } from '../../shared/todo';
import type { LearningTask } from '../../shared/learning';
import { getLearningCourses, queryLearningRecords } from '../learning';
import { getDatabase } from '../database';

function present(path: string) {
  try {
    const stat = statSync(path);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

export function describeLocal(
  item: TodoItem,
  directory: string,
  tasks: LearningTask[],
  link?: string,
) {
  const task = tasks
    .filter(
      (t) =>
        t.courseId === item.courseId && t.assignmentSourceId === 'assignment:' + item.assignmentId,
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const files = task?.deliverables.filter((d) => present(d.path)) ?? [];
  if (
    task?.status === 'checked' &&
    !task.warnings.length &&
    files.length &&
    files.length === task.deliverables.length
  )
    return '已完成并复核，待提交（' + basename(files[0]!.path) + '）';
  const root = realpathSync(directory);
  if (link) {
    const path = join(root, link);
    if (!present(path) || !realpathSync(path).startsWith(root + sep))
      return '关联提交包不可用，请核对';
    return '已有提交版，核对版本后上传（' + basename(path) + '）';
  }
  if (files.length) return '已有成果，尚未通过复核（' + basename(files[0]!.path) + '）';
  if (task) return '有任务记录，未找到可用成果';
  const norm = (s: string) => s.normalize('NFKC').replace(/[\s:：_-]/gu, '');
  for (const area of ['作业', '大作业']) {
    const base = join(root, area);
    if (!statDirectory(base) || !realpathSync(base).startsWith(root + sep)) continue;
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      if (
        !entry.isDirectory() ||
        ![item.title, basename(root) + '-' + item.title, item.courseName + '-' + item.title].some(
          (t) => norm(t) === norm(entry.name),
        )
      )
        continue;
      const folder = join(base, entry.name);
      const result = readdirSync(folder, { withFileTypes: true }).find(
        (f) =>
          f.isFile() &&
          /(提交包|提交版|定稿|答题纸|个人答案|草稿)/u.test(f.name) &&
          !f.name.startsWith('.') &&
          present(join(folder, f.name)),
      );
      if (result && /提交版|定稿|提交包/u.test(result.name))
        return '已有提交版，核对版本后上传（' + result.name + '）';
      if (result) return '找到候选文件，完成情况待确认（' + result.name + '）';
    }
  }
  return '未找到对应成果，无法确认是否完成';
}
function statDirectory(path: string) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
export function localProgress(items: TodoItem[]) {
  const result = new Map<string, string>();
  try {
    const courses = getLearningCourses().filter((c) => items.some((i) => i.courseId === c.id));
    const tasks = queryLearningRecords('tasks', undefined, courses) as LearningTask[];
    for (const item of items) {
      try {
        const course = courses.find((c) => c.id === item.courseId);
        if (!course) continue;
        const row = getDatabase()
          .prepare('SELECT value FROM workspace_settings WHERE key=?')
          .get('digest-file:' + course.directory + ':' + item.assignmentId) as
          { value: string } | undefined;
        result.set(
          item.id,
          describeLocal(item, course.directory, tasks, row ? JSON.parse(row.value) : undefined),
        );
      } catch {
        continue;
      }
    }
  } catch {
    return result;
  }
  return result;
}
