import { projectionBenchmark } from '../packages/testing/projection.ts'
import { benchmark } from '../packages/testing/benchmark.ts'
import { arch, platform } from 'node:os'
const targets = process.argv.slice(2).map(Number)
const selected = targets.length ? targets : [1000, 10000, 50000]
if (!selected.every((n) => Number.isSafeInteger(n) && n >= 1000 && n <= 50000))
  throw Error('Choose 1,000 through 50,000 notes.')
console.log(
  JSON.stringify({
    node: process.version,
    platform: platform(),
    arch: arch(),
    timing: 'milliseconds',
    memory: 'heapUsed in bytes',
  }),
)
for (const total of selected) {
  console.log(JSON.stringify(await benchmark(total, false, () => process.memoryUsage().heapUsed)))
  console.log(JSON.stringify({ projection: projectionBenchmark(total) }))
}
