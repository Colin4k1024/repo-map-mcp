/**
 * Read-only queries over a modeled ontology, backing the `ontology_query` tool.
 * @module @semantica/dsh-ontology-modeler/engine/query
 */

import type { OntologyModel } from './model.js'
import { shortName } from './export.js'

export type QueryKind =
  | 'summary'
  | 'modules'
  | 'concepts'
  | 'relations'
  | 'invariants'
  | 'neighbors'
  | 'path'
  | 'ancestors'
  | 'descendants'

/** A JSON-serializable query result. */
export interface QueryResult {
  kind: QueryKind
  count: number
  items: unknown[]
}

/** Resolve an id or a short symbol name to a concept id, when unambiguous. */
function resolveConcept(model: OntologyModel, ref: string): string | undefined {
  if (model.concepts.some(c => c.id === ref)) return ref
  const matches = model.concepts.filter(c => c.name === ref)
  if (matches.length === 1) return matches[0].id
  return undefined
}

/**
 * Answer one read-only question about the model.
 * @param model - the loaded model.
 * @param kind - which question to answer.
 * @param ref - optional concept/module reference for graph queries.
 * @param limit - cap on returned items.
 */
export function queryOntology(model: OntologyModel, kind: QueryKind, ref?: string, limit = 100): QueryResult {
  const cap = Math.max(1, Math.min(1000, Math.floor(limit) || 100))
  const slice = <T>(arr: T[]): T[] => arr.slice(0, cap)

  if (kind === 'summary') {
    const s = model.meta.stats
    return { kind, count: 1, items: [{
      project: model.meta.project,
      generatedAt: model.meta.generatedAt,
      source: model.meta.source,
      stats: s,
    }] }
  }
  if (kind === 'modules') {
    return { kind, count: model.modules.length, items: slice(model.modules) }
  }
  if (kind === 'concepts') {
    const q = (ref ?? '').trim()
    const filtered = model.concepts.filter(c => q === '' || c.name.toLowerCase().includes(q.toLowerCase()) || c.id.includes(q))
    return { kind, count: filtered.length, items: slice(filtered) }
  }
  if (kind === 'relations') {
    const cid = ref ? resolveConcept(model, ref) : undefined
    const filtered = cid ? model.relations.filter(r => r.source === cid || r.target === cid) : model.relations
    return { kind, count: filtered.length, items: slice(filtered.map(r => ({ ...r, sourceName: shortName(model, r.source), targetName: shortName(model, r.target) }))) }
  }
  if (kind === 'invariants') {
    return { kind, count: model.invariants.length, items: slice(model.invariants) }
  }
  if (kind === 'neighbors') {
    const cid = ref ? resolveConcept(model, ref) : undefined
    if (!cid) return { kind, count: 0, items: [], error: `concept not found: ${ref}` } as QueryResult
    const rels = model.relations.filter(r => r.source === cid || r.target === cid)
    const neighbors = new Map<string, string[]>()
    for (const r of rels) {
      const other = r.source === cid ? r.target : r.source
      const preds = neighbors.get(other) ?? []
      preds.push(r.source === cid ? `→ ${r.predicate}` : `${r.predicate} →`)
      neighbors.set(other, preds)
    }
    const items = [...neighbors.entries()].map(([id, preds]) => ({ id, name: shortName(model, id), predicates: preds }))
    return { kind, count: items.length, items: slice(items) }
  }
  if (kind === 'ancestors' || kind === 'descendants') {
    const cid = ref ? resolveConcept(model, ref) : undefined
    if (!cid) return { kind, count: 0, items: [], error: `concept not found: ${ref}` } as QueryResult
    const parentOf = new Map<string, string[]>()
    for (const r of model.relations) {
      if (r.predicate === 'extends' || r.predicate === 'part_of' || r.predicate === 'instance_of') {
        const list = parentOf.get(r.source) ?? []
        list.push(r.target)
        parentOf.set(r.source, list)
      }
    }
    const result: string[] = []
    const visit = (id: string, up: boolean): void => {
      const edges = up ? parentOf.get(id) : [...parentOf.entries()].filter(([, t]) => t.includes(id)).map(([k]) => k)
      for (const next of edges ?? []) {
        if (!result.includes(next)) {
          result.push(next)
          visit(next, up)
        }
      }
    }
    visit(cid, kind === 'ancestors')
    const items = result.map(id => ({ id, name: shortName(model, id) }))
    return { kind, count: items.length, items: slice(items) }
  }
  if (kind === 'path') {
    const parts = (ref ?? '').split(/\s*\.\.\s*|\s*>\s*/)
    if (parts.length !== 2) return { kind, count: 0, items: [], error: 'path needs `A..B`' } as QueryResult
    const from = resolveConcept(model, parts[0])
    const to = resolveConcept(model, parts[1])
    if (!from || !to) return { kind, count: 0, items: [], error: 'path endpoint not found' } as QueryResult
    const adj = new Map<string, string[]>()
    for (const r of model.relations) {
      const list = adj.get(r.source) ?? []
      list.push(r.target)
      adj.set(r.source, list)
    }
    const path = bfs(adj, from, to)
    return { kind, count: path.length, items: slice(path.map(id => ({ id, name: shortName(model, id) }))) }
  }
  return { kind, count: 0, items: [] }
}

function bfs(adj: Map<string, string[]>, from: string, to: string): string[] {
  const queue: string[][] = [[from]]
  const visited = new Set<string>([from])
  while (queue.length > 0) {
    const path = queue.shift()!
    const last = path[path.length - 1]
    if (last === to) return path
    for (const next of adj.get(last) ?? []) {
      if (visited.has(next)) continue
      visited.add(next)
      queue.push([...path, next])
    }
  }
  return []
}