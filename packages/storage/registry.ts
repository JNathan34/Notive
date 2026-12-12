import type { SQLInputValue } from 'node:sqlite'

export interface SQL {
  // Embedded runtimes can own the transaction boundary and schema counter.
  managed?: {
    transaction<T>(fn: () => T): T
    version(): number
    advance(version: number): void
  }
  exec(sql: string): void
  prepare(sql: string): {
    run(...args: SQLInputValue[]): unknown
    get(...args: SQLInputValue[]): unknown
    all(...args: SQLInputValue[]): unknown[]
  }
  close(): void
}
const migrations = [
  `CREATE TABLE users(id TEXT PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE NOT NULL, password TEXT, created INTEGER NOT NULL);
CREATE TABLE sessions(digest TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE vaults(id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL COLLATE NOCASE, created INTEGER NOT NULL, UNIQUE(owner,name));
CREATE TABLE files(vault TEXT NOT NULL, id TEXT NOT NULL, path TEXT NOT NULL, key TEXT, hash TEXT NOT NULL, rev TEXT NOT NULL, size INTEGER NOT NULL, modified INTEGER NOT NULL, stamp TEXT, inode TEXT, deleted INTEGER, PRIMARY KEY(vault,id), UNIQUE(vault,key));
CREATE TABLE versions(token TEXT PRIMARY KEY, vault TEXT NOT NULL, file TEXT NOT NULL, path TEXT NOT NULL, hash TEXT NOT NULL, rev TEXT NOT NULL, time INTEGER NOT NULL, reason TEXT NOT NULL, data BLOB NOT NULL);
CREATE INDEX history ON versions(vault,file,time);
CREATE TABLE intents(vault TEXT PRIMARY KEY, op TEXT NOT NULL, payload TEXT NOT NULL, time INTEGER NOT NULL);
CREATE TABLE receipts(vault TEXT NOT NULL, op TEXT NOT NULL, signature TEXT NOT NULL, result TEXT NOT NULL, time INTEGER NOT NULL, PRIMARY KEY(vault,op));
CREATE TABLE audits(id TEXT PRIMARY KEY,vault TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, path TEXT NOT NULL, file TEXT, prior TEXT, rev TEXT, time INTEGER NOT NULL);
CREATE INDEX audit_time ON audits(vault,time);
CREATE TABLE grants(id TEXT PRIMARY KEY, owner TEXT NOT NULL,vault TEXT NOT NULL, issuer TEXT NOT NULL,subject TEXT NOT NULL,client TEXT NOT NULL,name TEXT NOT NULL,folders TEXT NOT NULL,permissions TEXT NOT NULL,paused INTEGER NOT NULL DEFAULT 0,expires INTEGER NOT NULL,activity INTEGER, UNIQUE(issuer,subject,client,vault));
CREATE TABLE approvals(id TEXT PRIMARY KEY,vault TEXT NOT NULL,grant_id TEXT NOT NULL,tool TEXT NOT NULL,payload TEXT NOT NULL,time INTEGER NOT NULL,status TEXT NOT NULL);
CREATE TABLE cloud(user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, provider TEXT NOT NULL, account TEXT NOT NULL, encrypted TEXT NOT NULL, PRIMARY KEY(user,provider), UNIQUE(provider,account));
CREATE TABLE auth_states(digest TEXT PRIMARY KEY, binding TEXT NOT NULL, user TEXT, provider TEXT NOT NULL, verifier TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE backups(id TEXT PRIMARY KEY,vault TEXT NOT NULL,hash TEXT NOT NULL,size INTEGER NOT NULL, created INTEGER NOT NULL);`,
  `CREATE INDEX active_paths ON files(vault,deleted);
CREATE INDEX expiring_sessions ON sessions(expires);
CREATE INDEX pending_approvals ON approvals(vault,status,time);
CREATE TABLE IF NOT EXISTS backup_status (vault TEXT PRIMARY KEY, time INTEGER NOT NULL, ok INTEGER NOT NULL);`,
  `ALTER TABLE auth_states ADD COLUMN purpose TEXT NOT NULL DEFAULT 'vault';
ALTER TABLE sessions ADD COLUMN authenticated INTEGER NOT NULL DEFAULT 0;
CREATE TABLE backup_targets (
 vault TEXT NOT NULL REFERENCES vaults(id), provider TEXT NOT NULL, account TEXT NOT NULL,
 root TEXT NOT NULL, folder TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0,
 status TEXT, changed INTEGER, last_copy TEXT,
 PRIMARY KEY(vault,provider), UNIQUE(provider,account,root)
);
CREATE TABLE backup_copies (
 vault TEXT NOT NULL, provider TEXT NOT NULL, account TEXT NOT NULL, root TEXT NOT NULL,
 source TEXT NOT NULL, path TEXT NOT NULL, hash TEXT NOT NULL, time INTEGER NOT NULL,
 PRIMARY KEY(vault,provider,account,source)
);`,
  `CREATE TABLE oidc_identities(user TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 issuer TEXT NOT NULL, subject TEXT NOT NULL, linked INTEGER NOT NULL, UNIQUE(issuer,subject));`,
  `CREATE TABLE uploads (
 token TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, provider TEXT NOT NULL,
 binding TEXT NOT NULL, signature TEXT NOT NULL UNIQUE, size INTEGER NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX upload_expiry ON uploads(expires);
CREATE TABLE upload_parts (
 token TEXT NOT NULL REFERENCES uploads(token) ON DELETE CASCADE, part INTEGER NOT NULL,
 iv BLOB NOT NULL, encrypted BLOB NOT NULL, PRIMARY KEY(token,part)
);`,
  `CREATE TABLE login_recovery (
 fingerprint TEXT PRIMARY KEY, user TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE
);`,
]
export class Registry {
  sql: SQL
  constructor(sql: SQL) {
    this.sql = sql
    if (!sql.managed)
      sql.exec(
        'PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=4000; PRAGMA trusted_schema=OFF;',
      )
    const version = sql.managed
      ? sql.managed.version()
      : this.one<{ user_version: number }>('PRAGMA user_version')!.user_version
    if (version > migrations.length) throw Error('Server state is newer than this application.')
    for (let i = version; i < migrations.length; i++) {
      this.tx(() => {
        sql.exec(migrations[i])
        if (sql.managed) sql.managed.advance(i + 1)
        else sql.exec('PRAGMA user_version=' + (i + 1))
      })
    }
  }
  one<T>(query: string, ...values: SQLInputValue[]): T | undefined {
    return this.sql.prepare(query).get(...values) as T | undefined
  }
  all<T>(query: string, ...values: SQLInputValue[]): T[] {
    return this.sql.prepare(query).all(...values) as T[]
  }
  run(query: string, ...values: SQLInputValue[]) {
    this.sql.prepare(query).run(...values)
  }
  tx<T>(fn: () => T): T {
    if (this.sql.managed) return this.sql.managed.transaction(fn)
    this.sql.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.sql.exec('COMMIT')
      return result
    } catch (e) {
      this.sql.exec('ROLLBACK')
      throw e
    }
  }
  close() {
    this.sql.close()
  }
}
