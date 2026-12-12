import type { Capabilities } from '../../packages/providers/index.ts'
import type { Primary, Connection } from '../../packages/types/index.ts'
import { NativeProvider, isNativeRoot } from '../../packages/providers/native.ts'
import { db } from '../../packages/storage/db.ts'
import { directoryCapabilities, DirectoryProvider } from '../../packages/providers/directory.ts'
import { HttpProvider, serverCapabilities, cloudCapabilities } from '../../packages/providers/index.ts'
export const caps: Record<Primary, Capabilities> = {
  directory: directoryCapabilities,
  server: serverCapabilities,
  ...cloudCapabilities,
}

export function provider(c: Connection) {
  if (c.provider === 'directory')
    return isNativeRoot(c.root)
      ? new NativeProvider(db, c.root, c.account)
      : new DirectoryProvider(db, c.root)
  return new HttpProvider(c, caps[c.provider])
}
