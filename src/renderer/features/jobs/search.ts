import type { ExecutionJob } from '../../../shared/jobs';

export function matchingJobs(jobs: ExecutionJob[], term: string) {
  return jobs.filter(
    (job) =>
      !term ||
      [
        job.title,
        job.courseName,
        job.stage,
        ...job.files.map((file) => file.path.split(/[\\/]/).at(-1)),
        ...(job.resultRefs?.map((result) => result.title) ?? []),
      ].some((value) => value?.toLocaleLowerCase().includes(term)),
  );
}
