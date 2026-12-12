import type { Network, Vertex } from './index.ts'

export function neighboursByDirection(graph: Network, selected?: Vertex) {
  const itself = selected ? graph.nodes.indexOf(selected) : -1
  const incoming = new Set<Vertex>(),
    outgoing = new Set<Vertex>()
  if (itself >= 0) {
    for (const [a, b] of graph.edges) {
      if (a === itself) outgoing.add(graph.nodes[b])
      if (b === itself) incoming.add(graph.nodes[a])
    }
  }
  return { incoming: [...incoming], outgoing: [...outgoing] }
}

export function countLabel(n: number, noun: string) {
  return n + ' ' + noun + (n === 1 ? '' : 's')
}
