import { planSync } from '../../packages/sync/plan.ts'
import { errorText } from '../../packages/core/bytes.ts'
self.onmessage = async (e: MessageEvent<Parameters<typeof planSync>>) => {
  try {
    self.postMessage({ plan: await planSync(...e.data) })
  } catch (error) {
    self.postMessage({ error: errorText(error) })
  }
}
