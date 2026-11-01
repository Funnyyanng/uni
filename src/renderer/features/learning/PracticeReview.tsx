import { useState } from 'react';
import { Bookmark, Check, CircleHelp } from 'lucide-react';
import type {
  LearningCourse,
  LearningPracticeCard,
  LearningSelfRating,
  LearningSelfReviewInput,
} from '../../../shared/learning';
import { Button } from '../../components/ui/button';
import { errorText } from '../../workspace/store';
import { LearningMarkdown } from './LearningMarkdown';
import { scopeItemLabel } from './LearningScopePicker';

const fieldClass =
  'w-full rounded-control bg-field px-3 py-2 text-13 text-ink shadow-hairline outline-none focus-visible:outline-2 focus-visible:outline-bui-accent';
const ratings = [
  ['understood', '已理解'],
  ['question', '仍有疑问'],
  ['retry', '需要再练'],
] as const;

export function PracticeReview(props: {
  card: LearningPracticeCard;
  course?: LearningCourse;
  onSubmit: (input: LearningSelfReviewInput) => Promise<unknown>;
  onFlags?: (input: {
    cardId: string;
    favorite?: boolean;
    difficult?: boolean;
  }) => Promise<unknown>;
}) {
  return <PracticeReviewContent key={props.card.id} {...props} />;
}

function PracticeReviewContent({
  card,
  course,
  onSubmit,
  onFlags,
}: Parameters<typeof PracticeReview>[0]) {
  const [content, setContent] = useState(card);
  const [response, setResponse] = useState('');
  const [rating, setRating] = useState<LearningSelfRating>();
  const [errorCause, setErrorCause] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [expanded, setExpanded] = useState<string[]>([]);
  const [history, setHistory] = useState<LearningPracticeCard | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const sourcePath =
    content.scope?.items[0]?.path ??
    course?.sources.find(
      (source) => content.sourceIds.includes(source.sourceId) && source.localPath,
    )?.localPath ??
    undefined;
  const changed =
    content.revision !== card.revision ||
    content.prompt !== card.prompt ||
    content.answer !== card.answer;
  const sections = [
    ['knowledge', '知识点讲解', content.knowledge],
    ['strategy', '解题思路', content.strategy],
    ['answer', '完整答案与步骤', content.answer],
    ['pitfalls', '易错点', content.pitfalls],
  ] as const;
  const detail = history ?? card;
  const records = [
    ...detail.attempts.map((attempt) => ({ ...attempt, kind: 'response' as const })),
    ...(detail.selfReviews ?? []),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const showHistory = async () => {
    setHistoryOpen(!historyOpen);
    if (historyOpen) return;
    setHistoryLoading(true);
    try {
      setHistory(await window.dela!.learning.getPractice(card.id));
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setHistoryLoading(false);
    }
  };
  return (
    <article className="space-y-4 rounded-card border border-line bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-3">
        <span>
          {content.origin === 'teacher'
            ? '教师原题'
            : content.origin === 'generated'
              ? '自拟练习'
              : '历史练习 · 来源类型未记录'}{' '}
          · {card.attempts.length} 次作答 · {card.selfReviews?.length ?? 0} 次自查
        </span>
        {onFlags && (
          <div className="flex gap-1">
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={!!card.favorite}
              onClick={() =>
                void onFlags({ cardId: card.id, favorite: !card.favorite }).catch((reason) =>
                  setError(errorText(reason)),
                )
              }
            >
              <Bookmark className="size-3.5" />
              {card.favorite ? '已收藏' : '收藏'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={!!card.difficult}
              onClick={() =>
                void onFlags({ cardId: card.id, difficult: !card.difficult }).catch((reason) =>
                  setError(errorText(reason)),
                )
              }
            >
              <CircleHelp className="size-3.5" />
              {card.difficult ? '已标疑难' : '标为疑难'}
            </Button>
          </div>
        )}
      </div>
      {changed && (
        <div className="rounded-control bg-orange-tint p-3 text-xs text-orange">
          题目已有新版本，当前保留你开始阅读和作答时的版本。保存后仍会关联此版本。
          <Button
            className="ml-2"
            size="sm"
            variant="outline"
            disabled={!!response.trim() || !!errorCause.trim() || !!rating}
            onClick={() => {
              setContent(card);
              setExpanded([]);
            }}
          >
            阅读最新版本
          </Button>
          {(response.trim() || errorCause.trim() || rating) && (
            <p className="mt-1">先保存当前记录，再切换版本。</p>
          )}
        </div>
      )}
      <LearningMarkdown entryId={sourcePath}>{content.prompt}</LearningMarkdown>
      {content.verification !== 'supported' && (
        <p className="text-xs text-orange">解析待核对：尚未记录充分的来源与验证依据。</p>
      )}
      {(card.warnings ?? [])
        .filter((warning) => warning !== '解析待核对')
        .map((warning) => (
          <p className="text-xs text-orange" key={warning}>
            {warning}
          </p>
        ))}
      <div className="space-y-2">
        {sections.map(([key, label, text]) => (
          <div className="rounded-control border border-line" key={key}>
            <button
              type="button"
              className="flex w-full items-center justify-between px-3 py-2 text-left text-13 font-medium hover:bg-hover"
              aria-expanded={expanded.includes(key)}
              onClick={() =>
                setExpanded((previous) =>
                  previous.includes(key)
                    ? previous.filter((item) => item !== key)
                    : [...previous, key],
                )
              }
            >
              {label}
              <span className="text-xs text-ink-3">{expanded.includes(key) ? '收起' : '展开'}</span>
            </button>
            {expanded.includes(key) && (
              <div className="border-t border-line bg-inset p-4">
                {text ? (
                  <LearningMarkdown entryId={sourcePath}>{text}</LearningMarkdown>
                ) : (
                  <p className="text-xs text-ink-3">
                    这份历史练习未单独记录{label}，可查看已有答案，或选择来源后主动生成新练习。
                  </p>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      <details className="text-xs text-ink-3">
        <summary className="cursor-pointer">来源与内容版本</summary>
        <div className="mt-2 space-y-2">
          {content.scope?.items.map((item) => (
            <p key={`${item.kind}:${item.id}`}>
              {item.title}：{scopeItemLabel(item)}
            </p>
          ))}
          {!content.scope && (
            <p>
              未记录具体页段。参考资料：
              {content.sourceIds
                .map((id) => course?.sources.find((source) => source.sourceId === id)?.title ?? id)
                .join('、') || '未记录'}
            </p>
          )}
          {content.verificationEvidence && (
            <LearningMarkdown entryId={sourcePath}>{content.verificationEvidence}</LearningMarkdown>
          )}
          <p>内容版本：{content.revision?.slice(0, 12) ?? '历史记录未提供'}</p>
        </div>
      </details>
      <label className="block text-xs font-medium text-ink-2" htmlFor={`response-${card.id}`}>
        你的作答或思路（选填，可在纸上作答）
        <textarea
          className={`${fieldClass} mt-2 min-h-24 resize-y font-normal`}
          id={`response-${card.id}`}
          disabled={saving}
          maxLength={10000}
          placeholder="可以留空，直接阅读解析或记录自己的理解情况。"
          value={response}
          onChange={(event) => {
            setResponse(event.target.value);
            setSaved('');
          }}
        />
      </label>
      <fieldset disabled={saving}>
        <legend className="mb-2 text-xs font-medium text-ink-2">这次理解情况（选填）</legend>
        <div className="flex flex-wrap gap-2">
          {ratings.map(([value, label]) => (
            <Button
              key={value}
              size="sm"
              variant={rating === value ? 'secondary' : 'outline'}
              aria-pressed={rating === value}
              onClick={() => {
                setRating(rating === value ? undefined : value);
                setSaved('');
              }}
            >
              {rating === value && <Check className="size-3.5" />}
              {label}
            </Button>
          ))}
        </div>
      </fieldset>
      <label className="block text-xs font-medium text-ink-2" htmlFor={`cause-${card.id}`}>
        疑问、错因或收获（选填）
        <textarea
          className={`${fieldClass} mt-2 min-h-16 resize-y font-normal`}
          id={`cause-${card.id}`}
          disabled={saving}
          maxLength={2000}
          value={errorCause}
          onChange={(event) => {
            setErrorCause(event.target.value);
            setSaved('');
          }}
        />
      </label>
      {error && (
        <p className="text-13 text-red" role="alert">
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="text-xs text-green">
          {saved}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-ink-3">查看解析不记为答对；自查不改变复习日期。</p>
        <Button
          disabled={saving || (!response.trim() && !rating && !errorCause.trim())}
          onClick={() => {
            setSaving(true);
            setError('');
            setSaved('');
            const written = !!response.trim();
            void onSubmit({
              cardId: card.id,
              expectedRevision: content.revision,
              ...(rating ? { rating } : {}),
              ...(written ? { response: response.trim() } : {}),
              ...(errorCause.trim() ? { errorCause: errorCause.trim() } : {}),
            })
              .then(() => {
                setResponse('');
                setRating(undefined);
                setErrorCause('');
                setHistory(null);
                setHistoryOpen(false);
                setSaved(written ? '已保存真实作答' : '已保存自查记录，未记录作答');
              })
              .catch((reason) => setError(errorText(reason)))
              .finally(() => setSaving(false));
          }}
        >
          {saving ? '正在保存…' : response.trim() ? '保存作答与自查' : '保存自查'}
        </Button>
      </div>
      <div className="border-t border-line pt-3">
        <button
          type="button"
          className="text-xs text-ink-3 hover:underline"
          aria-expanded={historyOpen}
          onClick={() => void showHistory()}
        >
          {historyOpen ? '收起历史记录' : '查看历史记录'}
        </button>
        {historyOpen && (
          <div className="mt-3 space-y-3">
            {historyLoading ? (
              <p className="text-xs text-ink-3">正在读取历史…</p>
            ) : !records.length ? (
              <p className="text-xs text-ink-3">还没有自查或作答记录。</p>
            ) : (
              records.map((record) => {
                const version = record.revision
                  ? detail.versions?.find((item) => item.revision === record.revision)
                  : undefined;
                const historicalPath = version?.scope?.items[0]?.path ?? sourcePath;
                return (
                  <div key={record.id} className="space-y-2 rounded-control bg-inset p-3 text-xs">
                    <p className="text-ink-3">
                      {record.kind === 'response' ? '真实作答' : '自查记录'} ·{' '}
                      {new Date(record.createdAt).toLocaleString('zh-CN')}
                      {record.kind === 'self_review' && record.rating
                        ? ` · ${ratings.find(([key]) => key === record.rating)?.[1]}`
                        : ''}
                    </p>
                    {record.kind === 'response' && (
                      <LearningMarkdown entryId={historicalPath}>
                        {record.response}
                      </LearningMarkdown>
                    )}
                    {record.errorCause && (
                      <p className="whitespace-pre-wrap">{record.errorCause}</p>
                    )}
                    {version ? (
                      <details>
                        <summary className="cursor-pointer text-ink-3">
                          查看当时的题目与答案
                        </summary>
                        <div className="mt-2 space-y-3">
                          <LearningMarkdown entryId={historicalPath}>
                            {version.prompt}
                          </LearningMarkdown>
                          <LearningMarkdown entryId={historicalPath}>
                            {version.answer}
                          </LearningMarkdown>
                          {version.knowledge && (
                            <LearningMarkdown entryId={historicalPath}>
                              {version.knowledge}
                            </LearningMarkdown>
                          )}
                          {version.strategy && (
                            <LearningMarkdown entryId={historicalPath}>
                              {version.strategy}
                            </LearningMarkdown>
                          )}
                          {version.pitfalls && (
                            <LearningMarkdown entryId={historicalPath}>
                              {version.pitfalls}
                            </LearningMarkdown>
                          )}
                        </div>
                      </details>
                    ) : (
                      <p className="text-ink-3">此历史记录未保存当时的题目和答案版本。</p>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    </article>
  );
}
