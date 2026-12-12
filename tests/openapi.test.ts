import { it, expect } from 'vitest'
import { openApi, operationKeys } from '../apps/server/openapi.ts'
import * as input from '../apps/server/inputs.ts'
import { api } from '../apps/server/protocol.ts'

it('exposes each method once with exact path parameters and a security boundary', () => {
  const doc = openApi()
  const ids = new Set<string>(),
    keys: string[] = []
  for (const [path, item] of Object.entries(doc.paths))
    for (const [method, op] of Object.entries(item)) {
      expect(ids.has(op.operationId)).toBe(false)
      ids.add(op.operationId)
      keys.push(method.toUpperCase() + ' ' + api + path.replace(/\{(\w+)\}/g, ':$1'))
      const params = op.parameters.filter((p) => p.in === 'path' && p.required).map((p) => p.name)
      expect(params).toEqual(Array.from(path.matchAll(/\{(\w+)\}/g), (m) => m[1]))
      const marker = op.parameters.some((p) => p.$ref === '#/components/parameters/AppClient')
      expect(marker).toBe(!path.endsWith('/callback'))
      if (path.includes('/vaults') || path === '/auth/account' || path === '/auth/delete')
        expect(op.security).toBeUndefined()
      expect(op.responses.default.$ref).toBe('#/components/responses/Failure')
    }
  expect(keys.sort()).toEqual(operationKeys())
  expect(doc.servers[0].url).toBe(api)
})
it('documents binary checksums, revision gates and current validator limits', () => {
  const doc = openApi()
  const read = doc.paths['/vaults/{key}/sync/read'].post
  const write = doc.paths['/cloud/{kind}/vaults/{key}/sync/write'].put
  expect(JSON.stringify(read.responses)).toContain('X-Content-SHA256')
  expect(write.parameters.some((p) => p.name === 'X-Content-SHA256' && p.required)).toBe(true)
  expect(JSON.stringify(write.requestBody)).toContain('application/octet-stream')
  expect(JSON.stringify(doc.paths['/vaults/{key}/notes/{target}'].put.requestBody)).toContain(
    'expectedRevision',
  )
  expect(input.createNote.parse({ path: 'A', text: 'body' }).path).toBe('A.md')
  expect(() => input.createNote.parse({ path: '../outside.md', text: 'unsafe' })).toThrow()
  expect(() => input.replaceNote.parse({ text: 'new' })).toThrow()
  expect(() => input.move.parse({ file: {}, operation: '', path: 'A' })).toThrow()
  expect(() => input.search.parse({ q: 'public', limit: 101 })).toThrow()
  expect(input.page.parse({ offset: '3' })).toEqual({ offset: 3, limit: 50 })
  expect(() => input.first.parse({ key: 'test', username: 'name', password: 'weak' })).toThrow()
  expect(() => input.confirmation.parse({ confirm: false })).toThrow()
})
