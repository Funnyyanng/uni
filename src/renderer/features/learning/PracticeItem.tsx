import { useEffect, useState } from 'react';
import type {
  LearningCourse,
  LearningPracticeCard,
  LearningPracticeSummary,
} from '../../../shared/learning';
import { Button } from '../../components/ui/button';
import { errorText } from '../../workspace/store';
import { LearningMarkdown } from './LearningMarkdown';
import { PracticeReview } from './PracticeReview';

export function PracticeItem({
  item,
  course,
  onUpdated,
}: {
  item: LearningPracticeSummary;
  course: LearningCourse;
  onUpdated: (card: LearningPracticeCard) => void;
}) {
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<LearningPracticeCard | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    void window
      .dela!.learning.getPractice(item.id)
      .then((card) => {
        if (active) {
          setDetail(card);
          setError('');
        }
      })
      .catch((reason) => {
        if (active) setError(errorText(reason));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, item.id, item.updatedAt, retry]);
  const entryId =
    item.scope?.items[0]?.path ??
    course.sources.find((source) => item.sourceIds.includes(source.sourceId) && source.localPath)
      ?.localPath ??
    undefined;
  return (
    <div className="space-y-2">
      {!open && (
        <article className="space-y-3 rounded-card border border-line p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-3">
            <span>
              {item.origin === 'teacher'
                ? '教师原题'
                : item.origin === 'generated'
                  ? '自拟练习'
                  : '历史练习'}{' '}
              · {item.attemptCount} 次作答 · {item.selfReviewCount} 次自查
            </span>
            <span>
              {item.favorite ? '已收藏 ' : ''}
              {item.difficult ? '疑难题' : ''}
            </span>
          </div>
          <LearningMarkdown entryId={entryId}>{item.prompt}</LearningMarkdown>
          {item.verification !== 'supported' && <p className="text-xs text-orange">解析待核对</p>}
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
            查看解析与自查
          </Button>
        </article>
      )}
      <div hidden={!open}>
        <div className="mb-2 flex items-center justify-between gap-2">
          <button
            type="button"
            className="text-xs text-ink-3 hover:underline"
            onClick={() => setOpen(false)}
          >
            收起此题（保留草稿）
          </button>
          {loading && (
            <span role="status" className="text-xs text-ink-3">
              正在读取题目详情…
            </span>
          )}
        </div>
        {error && (
          <p role="alert" className="mb-2 text-13 text-red">
            {error}
            <button className="ml-2 underline" onClick={() => setRetry((n) => n + 1)}>
              重试
            </button>
          </p>
        )}
        {detail && (
          <PracticeReview
            card={detail}
            course={course}
            onSubmit={async (input) => {
              const card = await window.dela!.learning.saveSelfReview(input);
              setDetail(card);
              onUpdated(card);
            }}
            onFlags={async (input) => {
              const card = await window.dela!.learning.setPracticeFlags(input);
              setDetail(card);
              onUpdated(card);
            }}
          />
        )}
      </div>
    </div>
  );
}
