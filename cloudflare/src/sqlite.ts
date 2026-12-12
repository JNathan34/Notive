import { createHash } from 'node:crypto'
import type { SQLInputValue } from 'node:sqlite'
import type { Pending, SignIns } from '../../apps/server/device.ts'
import { Registry, type SQL } from '../../packages/storage/registry.ts'

function bind(value: SQLInputValue): SqlStorageValue {
  if (typeof value === 'string' || typeof value === 'number' || value === null) return value
  if (typeof value === 'bigint') {
    const numeric = Number(value)
    if (!Number.isSafeInteger(numeric)) throw Error('Invalid integer binding')
    return numeric
  }
  return new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice().buffer
}

// SQLite Durable Objects enforce foreign keys and own transaction/PRAGMA handling.
// Each schema change and its version advance commit together.
export function registry(storage: DurableObjectStorage) {
  const sql = storage.sql
  sql.exec('CREATE TABLE IF NOT EXISTS notive_schema (version INTEGER PRIMARY KEY)')
  const adapter: SQL = {
    managed: {
      transaction: (fn) => storage.transactionSync(fn),
      version: () =>
        sql
          .exec<{ version: number }>('SELECT coalesce(max(version),0) AS version FROM notive_schema')
          .one().version,
      advance: (version) => {
        sql.exec('INSERT INTO notive_schema VALUES (?)', version)
      },
    },
    exec(query) {
      sql.exec(query)
    },
    prepare(query) {
      const execute = (...args: SQLInputValue[]) => sql.exec(query, ...args.map(bind))
      return {
        run: execute,
        get: (...args) => execute(...args).toArray()[0],
        all: (...args) => execute(...args).toArray(),
      }
    },
    close() {},
  }
  return new Registry(adapter)
}

const hash = (key: string) => createHash('sha256').update(key).digest('hex')
export class DeviceSignIns implements SignIns {
  private sql: SqlStorage
  constructor(sql: SqlStorage) {
    this.sql = sql
    sql.exec(
      'CREATE TABLE IF NOT EXISTS device_auth (ticket TEXT PRIMARY KEY, flow TEXT NOT NULL, expires INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS device_expiry ON device_auth(expires)',
    )
  }
  get size() {
    return this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM device_auth').one().n
  }
  get(ticket: string): Pending | undefined {
    const row = this.sql
      .exec<{ flow: string }>('SELECT flow FROM device_auth WHERE ticket=?', hash(ticket))
      .toArray()[0]
    return row ? JSON.parse(row.flow) : undefined
  }
  set(ticket: string, row: Pending) {
    this.sql.exec(
      'INSERT OR REPLACE INTO device_auth VALUES (?,?,?)',
      hash(ticket),
      JSON.stringify(row),
      row.expires,
    )
  }
  delete(ticket: string) {
    this.sql.exec('DELETE FROM device_auth WHERE ticket=?', hash(ticket))
  }
  sweep() {
    this.sql.exec('DELETE FROM device_auth WHERE expires<=?', Date.now())
  }
}

// A single earliest-deadline alarm per object. Issuing another request cannot
// extend the lifetime of records already awaiting cleanup.
export async function schedule(storage: DurableObjectStorage, deadline: number | null) {
  const current = await storage.getAlarm()
  if (deadline === null) return
  if (current === null || current > deadline)
    await storage.setAlarm(Math.max(Date.now() + 1000, deadline))
}
