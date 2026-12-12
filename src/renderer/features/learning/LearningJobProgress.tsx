import { useState } from 'react';
import type { ExecutionJob } from '../../../shared/jobs';
import { useJobs, useInitializeJobs } from '../jobs/store';
import { JobCard, jobLabels } from '../jobs/JobCard';
export function LearningJobProgress({
  projectId,
  actions,
  courseId,
  compact = false,
  collapseDetails = false,
  domain = 'learning',
}: {
  projectId?: string;
  actions?: string[];
  courseId?: number;
  compact?: boolean;
  collapseDetails?: boolean;
  domain?: 'learning' | 'project';
}) {
  useInitializeJobs();
  const jobs = useJobs((state) => state.jobs);
  const matching = jobs.filter(
    (job) =>
      job.domain === domain &&
      (!actions || actions.includes(job.action)) &&
      (!projectId || job.projectId === projectId) &&
      (courseId === undefined || job.courseId === courseId),
  );
  if (!matching.length) return null;
  const active = matching.filter((job) =>
    ['running', 'queued', 'needs_input', 'interrupted'].includes(job.status),
  );
  const ended = matching
    .filter((job) => !active.includes(job))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, compact ? 1 : 3);
  return (
    <section
      aria-label={domain === 'learning' ? '学习任务进度' : '项目任务进度'}
      className="mt-3 space-y-2"
    >
      <p className="text-xs text-ink-3">处理进度 · 全部记录可在任务中心查看</p>
      {[...active, ...ended].map((job) =>
        collapseDetails ? (
          <CompactLearningJob key={job.id} job={job} />
        ) : (
          <JobCard key={job.id} job={job} compact={compact} />
        ),
      )}
    </section>
  );
}

function CompactLearningJob({ job }: { job: ExecutionJob }) {
  const [hasExpanded, setHasExpanded] = useState(false);
  const groups = job.resultRefs?.length ?? 0;
  const outputs =
    job.domain === 'learning' &&
    job.action === 'practice' &&
    job.resultRefs?.some((result) => result.kind === 'practice-group')
      ? groups
      : job.files.length + groups;
  return (
    <details
      className="rounded-control border border-line bg-inset"
      onToggle={(event) => {
        if (event.currentTarget.open) setHasExpanded(true);
      }}
    >
      <summary className="cursor-pointer px-3 py-2 text-13 focus-visible:outline-2 focus-visible:outline-bui-accent">
        <span className="ml-1 inline-flex max-w-[calc(100%-1.5rem)] items-center gap-3 align-middle">
          <span className="truncate font-medium">{job.title}</span>
          <span className="shrink-0 text-xs text-ink-3" role="status">
            {jobLabels[job.status]}
            {job.awaitingResume ? ' · 等待恢复' : ''}
            {outputs ? ` · ${outputs} 项成果` : ''}
          </span>
        </span>
      </summary>
      {hasExpanded && (
        <div className="px-2 pb-2">
          <JobCard job={job} compact />
        </div>
      )}
    </details>
  );
}
