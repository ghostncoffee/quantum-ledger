export interface RefineryJob {
  id: number;
  station: string | null;
  status: string;
  started_at: string | null;
  duration_minutes: number | null;
  lines?: { output_material: string }[];
}

/** When a job's timer ends, in ms. Null when it has no timer or is already completed. */
export function readyAt(job: RefineryJob): number | null {
  if (!job.duration_minutes || !job.started_at || job.status === 'done') return null;
  return new Date(job.started_at).getTime() + job.duration_minutes * 60_000;
}

export function isReady(job: RefineryJob, now: number): boolean {
  const at = readyAt(job);
  return at !== null && at <= now;
}

/** Names one alert. Changing a job's timer gives it a new one, so the job can alert again. */
export const alertKey = (job: RefineryJob) => `${job.id}:${readyAt(job)}`;

/** "Gold, Quantanium at ARC-L1" */
export function describeJob(job: RefineryJob): string {
  const materials = [...new Set((job.lines ?? []).map(l => l.output_material))].join(', ') || 'Refinery job';
  return job.station ? `${materials} at ${job.station}` : materials;
}
