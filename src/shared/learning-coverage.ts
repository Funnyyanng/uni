import { learningScopeSchema, type LearningScope } from './learning-scope';

export function learningScopesCover(coverage: LearningScope[], selected: LearningScope): boolean {
  return selected.items.every((item) => {
    const matches = coverage
      .filter((scope) => scope.courseId === selected.courseId)
      .flatMap((scope) => scope.items)
      .filter(
        (candidate) =>
          candidate.kind === item.kind &&
          candidate.id === item.id &&
          candidate.version === item.version,
      );
    if (matches.some((candidate) => candidate.selection.kind === 'all')) return true;
    if (item.selection.kind === 'all') return false;
    if (item.selection.kind === 'sections') {
      const sections = new Set(
        matches.flatMap((candidate) =>
          candidate.selection.kind === 'sections' ? candidate.selection.sectionIds : [],
        ),
      );
      return item.selection.sectionIds.every((id) => sections.has(id));
    }
    const ranges = matches.flatMap((candidate) =>
      candidate.selection.kind === 'pages' ? candidate.selection.ranges : [],
    );
    if (!ranges.length) return false;
    const merged = learningScopeSchema.parse({
      courseId: selected.courseId,
      items: [{ ...item, selection: { kind: 'pages', ranges } }],
    }).items[0]!.selection;
    return (
      merged.kind === 'pages' &&
      item.selection.ranges.every((range) =>
        merged.ranges.some((covered) => covered.start <= range.start && covered.end >= range.end),
      )
    );
  });
}
