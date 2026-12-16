/**
 * Ostia background worker.
 *
 * Collection, reconciliation and retry/revoke/cleanup jobs land here from
 * Wave 2 onward. The workspace exists from Wave 1.1 so the monorepo graph is
 * complete; this entry point only names the shape.
 */
export type WorkerJob = { kind: string; workspaceId: string };

export async function run(job: WorkerJob): Promise<void> {
  throw new Error(`No worker job is implemented yet: ${job.kind}`);
}
