import { planSync, type Plan } from '../../packages/sync/plan.ts'

// The synchroniser only sends file identities and revisions to this worker.
// Blob and Markdown contents stay with their original records.
export const planOffThread: typeof planSync = async (files, bases, dirty, listing, folders) => {
  if (files.length + listing.files.length < 1200) return planSync(files, bases, dirty, listing, folders)
  const worker = new Worker(new URL('./sync.worker.ts', import.meta.url), { type: 'module' })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const plan = await new Promise<Plan>((resolve, reject) => {
      timer = setTimeout(
        () => reject(Error('Sync planning timed out. The local queue is intact.')),
        90000,
      )
      worker.onmessage = ({ data }) => (data.error ? reject(Error(data.error)) : resolve(data.plan))
      worker.onerror = () => reject(Error('Sync planner unavailable. Reopen the app to retry.'))
      worker.postMessage([
        files.map(({ id, path, rev, kind, deleted }) => ({ id, path, rev, kind, deleted })),
        bases.map(({ id, remote }) => ({ id, remote })),
        dirty,
        listing,
        folders,
      ])
    })
    const local = new Map(files.map((f) => [f.id, f])),
      ancestors = new Map(bases.map((b) => [b.id, b]))
    for (const job of plan.jobs) {
      if (job.file) job.file = local.get(job.file.id)
      if (job.base) job.base = ancestors.get(job.base.id)
    }
    return plan
  } finally {
    clearTimeout(timer)
    worker.terminate()
  }
}
