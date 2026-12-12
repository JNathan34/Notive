import { Projector, type Request } from '../../packages/search/project.ts'
const projector = new Projector()
self.onmessage = ({ data }: { data: Request }) => {
  try {
    self.postMessage({ version: data.version, value: projector.run(data) })
  } catch (e) {
    self.postMessage({ version: data.version, error: String(e) })
  }
}
