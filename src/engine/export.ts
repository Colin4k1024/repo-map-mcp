/**
 * Serializers for a modeled ontology: canonical JSON, a human-readable
 * Markdown overview, and a Mermaid graph. Shares no imports with the DSH
 * plugin so the demo and tools use the same output.
 * @module @semantica/dsh-ontology-modeler/engine/export
 */

import type { Concept, OntologyModel, RelationPredicate } from './model.js'

const KIND_ICON: Record<Concept['kind'], string> = {
  module: '📦',
  class: 'C',
  interface: 'I',
  function: 'ƒ',
  service: '⚙',
  component: '◈',
  datatype: 'T',
  enum: 'E',
  'domain-entity': 'E',
  'value-object': 'V',
  aggregate: 'A',
  event: '→',
  command: '⇒',
  port: 'P',
  adapter: 'A',
  other: '•',
}

/** Predicates labelled for human reading. */
const PREDICATE_LABEL: Record<RelationPredicate, string> = {
  depends_on: 'depends on',
  extends: 'extends',
  implements: 'implements',
  contains: 'contains',
  uses: 'uses',
  references: 'references',
  associates_with: 'associates with',
  part_of: 'part of',
  instance_of: 'instance of',
  maps_to: 'maps to',
}

/** Canonical pretty JSON. */
export function exportJson(model: OntologyModel): string {
  return JSON.stringify(model, null, 2)
}

/** A self-contained Markdown report of the ontology. */
export function exportMarkdown(model: OntologyModel): string {
  const m = model.meta
  const lines: string[] = []
  lines.push(`# ${m.project} — Ontology`)
  lines.push('')
  lines.push(`> Generated ${m.generatedAt} by ${m.generator} (${m.source}).`)
  lines.push(`> ${m.stats.modules} modules · ${m.stats.concepts} concepts · ${m.stats.relations} relations.`)
  lines.push('')
  lines.push('## Modules')
  lines.push('')
  for (const mod of model.modules) {
    const label = mod.path === '' ? '<root>' : mod.path
    const lang = mod.language ? ` (${mod.language})` : ''
    lines.push(`- \`${label}\` — ${mod.concepts.length} concepts${lang}`)
  }
  lines.push('')
  lines.push('## Concepts')
  lines.push('')
  const byModule = groupByModule(model)
  for (const [modPath, concepts] of byModule) {
    lines.push(`### ${modPath === '' ? '<root>' : modPath}`)
    lines.push('')
    for (const c of concepts) {
      const icon = KIND_ICON[c.kind] ?? '•'
      const parent = c.parent ? ` extends \`${shortName(model, c.parent)}\`` : ''
      lines.push(`- \`${c.name}\` (${c.kind})${parent} — ${c.description}`)
    }
    lines.push('')
  }
  lines.push('## Relationships')
  lines.push('')
  for (const r of model.relations) {
    lines.push(`- \`${shortName(model, r.source)}\` ${PREDICATE_LABEL[r.predicate]} \`${shortName(model, r.target)}\``)
  }
  return lines.join('\n')
}

/** A Mermaid `flowchart` of concept nodes and relationship edges. */
export function exportMermaid(model: OntologyModel): string {
  const nodes = new Map<string, string>()
  const lines: string[] = ['flowchart TD']
  const idFor = (id: string) => `n${[...nodes.keys()].length}`
  const label = (id: string) => {
    const c = model.concepts.find(x => x.id === id)
    return c ? c.name : id
  }
  for (const c of model.concepts) {
    if (nodes.has(c.id)) continue
    const nid = idFor(c.id)
    nodes.set(c.id, nid)
    const shape = c.kind === 'module' ? `[${label(c.id)}]` : `(["${label(c.id)}"])`
    lines.push(`  ${nid}${shape}`)
  }
  for (const r of model.relations) {
    const from = nodes.get(r.source)
    const to = nodes.get(r.target)
    if (!from || !to) continue
    lines.push(`  ${from} -->|${PREDICATE_LABEL[r.predicate]}| ${to}`)
  }
  return lines.join('\n')
}

/** Group concepts by their owning module path. */
export function groupByModule(model: OntologyModel): Map<string, Concept[]> {
  const map = new Map<string, Concept[]>()
  const pathOf = new Map(model.modules.map(m => [m.id, m.path]))
  for (const c of model.concepts) {
    if (c.kind === 'module') continue
    const path = pathOf.get(c.module) ?? ''
    const list = map.get(path) ?? []
    list.push(c)
    map.set(path, list)
  }
  return map
}

/** Resolve a concept id to its short symbol name for display. */
export function shortName(model: OntologyModel, id: string): string {
  const c = model.concepts.find(x => x.id === id)
  return c ? c.name : id
}