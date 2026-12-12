// Keep file processing and cancellation independent from React updates.
// Always show the first and last file of each phase.
export function fileProgress(show: (done: number, total: number) => void) {
  let last = -Infinity
  return (done: number, total: number) => {
    const now = performance.now()
    if (done <= 1 || done === total || now - last >= 120) {
      last = now
      show(done, total)
    }
  }
}
