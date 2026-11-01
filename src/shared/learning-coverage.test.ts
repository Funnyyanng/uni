import { expect, it } from 'vitest';
import type { LearningScope } from './learning-scope';
import { learningScopesCover } from './learning-coverage';

const scope: LearningScope = {
  courseId: 7,
  items: [
    {
      kind: 'source',
      id: 'file:1',
      title: '课件',
      path: '/课件.pdf',
      version: 'one',
      selection: {
        kind: 'pages',
        ranges: [
          { start: 2, end: 3 },
          { start: 4, end: 5 },
        ],
      },
    },
  ],
};
const selection = (start: number, end: number): LearningScope => ({
  ...scope,
  items: [{ ...scope.items[0]!, selection: { kind: 'pages', ranges: [{ start, end }] } }],
});
it('requires exact course/source versions and contiguous selected coverage', () => {
  expect(learningScopesCover([scope], selection(2, 5))).toBe(true);
  expect(learningScopesCover([scope], selection(1, 5))).toBe(false);
  expect(learningScopesCover([scope], { ...selection(2, 5), courseId: 8 })).toBe(false);
  expect(
    learningScopesCover([scope], { ...scope, items: [{ ...scope.items[0]!, version: 'two' }] }),
  ).toBe(false);
  expect(learningScopesCover([selection(2, 3), selection(5, 6)], selection(2, 6))).toBe(false);
  expect(
    learningScopesCover([scope], {
      ...scope,
      items: [{ ...scope.items[0]!, selection: { kind: 'all' } }],
    }),
  ).toBe(false);
});
