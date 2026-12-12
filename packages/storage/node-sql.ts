import * as sqlite from 'node:sqlite'
import { Registry } from './registry.ts'
export function openRegistry(path: string) {
  // Node 26 renamed DatabaseSync to Database before @types/node reflected it.
  const Database =
    (sqlite as typeof sqlite & { Database?: typeof sqlite.DatabaseSync }).Database ??
    sqlite.DatabaseSync
  return new Registry(new Database(path, { timeout: 4000, allowExtension: false }))
}
