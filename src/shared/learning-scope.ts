import { z } from 'zod';

const rangeSchema = z
  .object({ start: z.number().int().positive(), end: z.number().int().positive() })
  .refine((range) => range.start <= range.end, '结束页码不能小于开始页码');

export const learningScopeSelectionSchema = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('all') }),
    z.object({ kind: z.literal('pages'), ranges: z.array(rangeSchema).min(1).max(500) }),
    z.object({
      kind: z.literal('sections'),
      sectionIds: z.array(z.string().min(1).max(200)).min(1).max(1000),
    }),
  ])
  .transform((selection) => {
    if (selection.kind === 'sections')
      return { ...selection, sectionIds: [...new Set(selection.sectionIds)].sort() };
    if (selection.kind !== 'pages') return selection;
    const ranges: { start: number; end: number }[] = [];
    for (const range of [...selection.ranges].sort((a, b) => a.start - b.start || a.end - b.end)) {
      const last = ranges.at(-1);
      if (last && range.start <= last.end + 1) last.end = Math.max(last.end, range.end);
      else ranges.push({ ...range });
    }
    return { ...selection, ranges };
  });

const itemSchema = z.object({
  kind: z.enum(['source', 'note']),
  id: z.string().min(1).max(512),
  title: z.string().min(1).max(2000),
  path: z.string().min(1).max(4000),
  version: z.string().min(1).max(1000),
  selection: learningScopeSelectionSchema,
});

export const learningScopeSchema = z
  .object({ courseId: z.number().int().positive(), items: z.array(itemSchema).min(1).max(100) })
  .superRefine((scope, context) => {
    const items = new Map<string, z.infer<typeof itemSchema>>();
    for (const item of scope.items) {
      const key = `${item.kind}:${item.id}`;
      const previous = items.get(key);
      if (
        previous &&
        (previous.path !== item.path ||
          previous.version !== item.version ||
          (previous.selection.kind !== item.selection.kind &&
            previous.selection.kind !== 'all' &&
            item.selection.kind !== 'all'))
      )
        context.addIssue({ code: 'custom', message: '同一资料的版本或范围类型不一致，请重新选择' });
      items.set(key, item);
    }
  })
  .transform((scope) => {
    const items = new Map<string, z.infer<typeof itemSchema>>();
    for (const item of scope.items) {
      const key = `${item.kind}:${item.id}`;
      const previous = items.get(key);
      if (!previous) items.set(key, item);
      else if (previous.selection.kind === 'all' || item.selection.kind === 'all')
        previous.selection = { kind: 'all' };
      else if (previous.selection.kind === 'pages' && item.selection.kind === 'pages')
        previous.selection = learningScopeSelectionSchema.parse({
          kind: 'pages',
          ranges: [...previous.selection.ranges, ...item.selection.ranges],
        });
      else if (previous.selection.kind === 'sections' && item.selection.kind === 'sections')
        previous.selection = learningScopeSelectionSchema.parse({
          kind: 'sections',
          sectionIds: [...previous.selection.sectionIds, ...item.selection.sectionIds],
        });
    }
    return {
      courseId: scope.courseId,
      items: [...items.values()].sort((a, b) =>
        `${a.kind}:${a.id}`.localeCompare(`${b.kind}:${b.id}`),
      ),
    };
  });

export type LearningScope = z.infer<typeof learningScopeSchema>;
export type LearningScopeItem = LearningScope['items'][number];
export type LearningScopeSelection = LearningScopeItem['selection'];

export interface LearningScopeSection {
  id: string;
  title: string;
  unitNumbers: number[];
  startLine?: number;
  endLine?: number;
  blockStart?: number;
  blockEnd?: number;
}

export interface LearningScopeOutline extends Omit<LearningScopeItem, 'selection'> {
  unitKind: 'pages' | 'slides' | 'sections' | 'file';
  unitCount: number;
  sections: LearningScopeSection[];
  warning?: string;
}

export interface ResolvedLearningScopeItem extends LearningScopeItem {
  unitKind: LearningScopeOutline['unitKind'];
  unitCount: number;
  selectedSections: LearningScopeSection[];
  selectionLabel: string;
  readerSelection: { option: '--text-pages' | '--sections'; value: string } | null;
  warning?: string;
}
