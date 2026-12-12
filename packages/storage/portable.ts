import { z } from 'zod'
import type { Entry, Vault, GraphOptions } from '../types/index.ts'

const reference = z.string().max(1024)
const graph = z.strictObject({
  mode: z.enum(['all', 'local', 'folder', 'tag', 'orphans', 'missing', 'custom', 'hubs']),
  relation: z.enum(['all', 'mutual', 'embed', 'link']).optional(),
  category: z.enum(['all', 'person', 'project', 'task']).optional(),
  attachments: z.boolean().optional(),
  minimum: z.int().min(0).max(20).optional(),
  value: z.string().max(8192),
  depth: z.int().min(0).max(8),
  radius: z.number().min(0.4).max(2.4),
  weight: z.number().min(0).max(1),
  isolate: z.boolean(),
  colour: z.enum(['folder', 'tag']),
}) satisfies z.ZodType<GraphOptions>
export const settingsSchema = z.strictObject({
  folders: z
    .array(
      z.strictObject({
        path: reference,
        colour: z
          .string()
          .regex(/^#[0-9a-f]{6}$/i)
          .optional(),
        icon: z.string().max(20).optional(),
      }),
    )
    .max(60000),
  dailyTemplate: reference.optional(),
  weeklyTemplate: reference.optional(),
  monthlyTemplate: reference.optional(),
  saved: z.array(z.string().max(8192)).max(4096),
  graph: graph.optional(),
})
export type Portable = z.infer<typeof settingsSchema>

// Explicit allowlist. Local IDs, permissions, device state and cloud connections never travel.
export function portable(v: Vault, entries: Entry[], whole: boolean): Portable {
  const paths = new Map(entries.filter((f) => f.kind === 'note').map((f) => [f.id, f.path]))
  const folders = entries
    .filter((f) => f.kind === 'folder' && (v.icons[f.id] || v.colours[f.id]))
    .map((f) => ({ path: f.path, icon: v.icons[f.id], colour: v.colours[f.id] }))
  return settingsSchema.parse({
    folders,
    saved: whole ? v.saved : [],
    graph: whole ? v.graph : undefined,
    dailyTemplate: paths.get(v.dailyTemplate ?? ''),
    weeklyTemplate: paths.get(v.weeklyTemplate ?? ''),
    monthlyTemplate: paths.get(v.monthlyTemplate ?? ''),
  })
}
export function restorePortable(v: Vault, entries: Entry[], settings?: Portable): Vault {
  if (!settings) return v
  const options = settingsSchema.parse(settings)
  const folders = new Map(entries.filter((f) => f.kind === 'folder').map((f) => [f.path, f.id]))
  const notes = new Map(entries.filter((f) => f.kind === 'note').map((f) => [f.path, f.id]))
  const icons: Record<string, string> = {},
    colours: Record<string, string> = {}
  for (const f of options.folders) {
    const key = folders.get(f.path)
    if (!key) continue
    if (f.icon) icons[key] = f.icon
    if (f.colour) colours[key] = f.colour
  }
  return {
    ...v,
    icons,
    colours,
    graph: options.graph,
    saved: options.saved,
    dailyTemplate: notes.get(options.dailyTemplate ?? ''),
    weeklyTemplate: notes.get(options.weeklyTemplate ?? ''),
    monthlyTemplate: notes.get(options.monthlyTemplate ?? ''),
  }
}
