export type FileKind = 'note' | 'folder' | 'asset' | 'canvas'
export type Cloud = 'dropbox' | 'google' | 'onedrive'
export type Remote = Cloud | 'server'
export type Access =
  'search' | 'read' | 'create' | 'append' | 'edit' | 'organise' | 'archive' | 'attachments'
export type Grant = {
  id: string
  vault: string
  name: string
  folders: string[]
  permissions: Access[]
  paused: boolean
  expires: number
}
export interface Preferences {
  theme: 'auto' | 'light' | 'dark'
  accent: string
  font: 'sans' | 'serif' | 'mono' | 'readable'
  size: number
  spacing: number
  contrast: boolean
  reduceMotion: boolean
  simple: boolean
}
export type Primary = Remote | 'directory'
export interface Connection {
  provider: Primary
  account: string
  root: string
  origin: string
  linkId?: string
  nativeParents?: string[]
}
export interface Vault {
  id: string
  name: string
  format: 1
  created: number
  connection?: Connection
  colours: Record<string, string>
  icons: Record<string, string>
  saved: string[]
  recent: string[]
  graph?: GraphOptions
  dailyTemplate?: string
  weeklyTemplate?: string
  monthlyTemplate?: string
  attachmentMode?: 'all' | 'large' | 'manual'
  migration?: {
    source: string
    sourceVersion?: number
    sourceBinding?: string
    name: string
    started: number
    verified?: number
    count: number
  }
}
export interface Entry {
  id: string
  vault: string
  path: string
  kind: FileKind
  key: string
  rev: string
  created: number
  edited: number
  text: string
  blob?: string
  deferred?: boolean
  size?: number
  deleted?: number
  pinned?: boolean
  favourite?: boolean
}
export type Seed = Pick<Entry, 'kind' | 'path'> &
  Partial<
    Pick<
      Entry,
      'text' | 'blob' | 'deferred' | 'size' | 'id' | 'created' | 'edited' | 'pinned' | 'favourite'
    >
  >
export interface Snapshot {
  id: string
  file: string
  vault: string
  time: number
  reason: string
  entry: Entry
}
export interface Dirty {
  id: string
  vault: string
  rev: string
  queued: number
}
export interface RemoteFile {
  id: string
  path: string
  rev: string
  size: number
  hash?: string
  modified: number
}
export interface Ancestor {
  id: string
  vault: string
  remote: RemoteFile
  hash: string
  text?: string
  blob?: string
}
export interface Conflict {
  id: string
  vault: string
  time: number
  local: Entry
  base?: Ancestor
  remote?: RemoteFile
  text?: string
  blob?: string
  message: string
}
export interface SyncStatus {
  vault: string
  attempt?: string
  paused?: boolean
  cursor?: string
  failures?: number
  last?: number
  retry?: number
  problem?: string
  state?: 'offline' | 'paused' | 'auth' | 'full' | 'error' | 'conflict' | 'idle' | 'syncing' | 'retry'
  warning?: string
  proposed?: string[]
  seenFolders?: string[]
}
export interface GraphOptions {
  mode: 'all' | 'local' | 'folder' | 'tag' | 'orphans' | 'missing' | 'custom' | 'hubs'
  relation?: 'all' | 'mutual' | 'embed' | 'link'
  category?: 'all' | 'person' | 'project' | 'task'
  attachments?: boolean
  minimum?: number
  value: string
  depth: number
  radius: number
  weight: number
  isolate: boolean
  colour: 'folder' | 'tag'
}
export interface Reference {
  target: string
  label?: string
  fragment: string
  embed: boolean
  wiki: boolean
  from: number
  to: number
}
export interface Heading {
  level: number
  title: string
  from: number
  to: number
}
export interface Task {
  from: number
  done: boolean
  label: string
  due?: string
  priority?: string
  repeat?: string
}
export interface Analysis {
  links: Reference[]
  headings: Heading[]
  tags: string[]
  aliases: string[]
  tasks: Task[]
  properties: Record<string, unknown>
  warning?: string
}
export interface Hit {
  id: string
  path: string
  snippet: string
  score: number
  terms: string[]
}

/** Owner-only projection of a single proposed file operation. Never returned to MCP clients. */
export type ReviewFile = {
  action: 'replace' | 'restore' | 'recover' | 'move' | 'trash'
  path: string
  destination?: string
  before?: string
  after?: string
}
export type ProposalReview = { changes: ReviewFile[]; digest: string }
