/**
 * The canonical ontology data model, its identity helpers, and a schema /
 * referential-integrity validator. This module has zero external dependencies
 * so it runs identically inside DeepSeek Harness and from a plain Node process.
 * @module @semantica/dsh-ontology-modeler/engine/model
 */

export const ONTOLOGY_SCHEMA_VERSION = 1 as const
export const GENERATOR_ID = 'dsh-ontology-modeler' as const

/** The kind of engineering artifact a concept represents in the codebase. */
export type ConceptKind =
  | 'module'
  | 'class'
  | 'interface'
  | 'function'
  | 'service'
  | 'component'
  | 'datatype'
  | 'enum'
  | 'domain-entity'
  | 'value-object'
  | 'aggregate'
  | 'event'
  | 'command'
  | 'port'
  | 'adapter'
  | 'other'

/** The directed relationship one concept holds to another. */
export type RelationPredicate =
  | 'depends_on'
  | 'extends'
  | 'implements'
  | 'contains'
  | 'uses'
  | 'references'
  | 'associates_with'
  | 'part_of'
  | 'instance_of'
  | 'maps_to'

/** A pointer into the source tree that evidences a fact in the model. */
export interface SourceRef {
  path: string
  line?: number
  kind: string
}

/** One field / attribute of a concept, with a best-effort declared type. */
export interface Attribute {
  name: string
  type?: string
}

/** A typed, named concept discovered in the project. */
export interface Concept {
  id: string
  name: string
  kind: ConceptKind
  description: string
  /** Owning module id. */
  module: string
  sourcePaths: SourceRef[]
  attributes: Attribute[]
  /** Direct supertype / parent concept id when the syntax names one. */
  parent?: string
  tags: string[]
}

/** A directed, typed relationship between two concept ids. */
export interface Relation {
  id: string
  source: string
  target: string
  predicate: RelationPredicate
  description?: string
  evidence: SourceRef[]
}

/** A source-tree module (a directory or an individually meaningful file). */
export interface Module {
  id: string
  /** Project-root-relative path, `/` separators; '' is the root module. */
  path: string
  name: string
  language?: string
  concepts: string[]
  description?: string
}

/** A constraint that holds across part or all of the modeled system. */
export interface Invariant {
  id: string
  statement: string
  scope: string[]
  severity: 'must' | 'should' | 'may'
}

/** Generation provenance and aggregate counts. */
export interface OntologyMeta {
  project: string
  generatedAt: string
  generator: string
  source: 'deterministic' | 'semantica' | 'merged'
  projectRoot: string
  stats: {
    files: number
    modules: number
    concepts: number
    relations: number
  }
}

/** The complete serialized ontology. This is what persists in `ontology.json`. */
export interface OntologyModel {
  schemaVersion: typeof ONTOLOGY_SCHEMA_VERSION
  meta: OntologyMeta
  modules: Module[]
  concepts: Concept[]
  relations: Relation[]
  invariants: Invariant[]
}

/** A single structural or semantic problem found while validating a model. */
export interface ValidationIssue {
  severity: 'error' | 'warning'
  code: string
  message: string
}

/** Normalize a name into a slug safe for use inside an ontology id. */
export function slugify(name: string): string {
  const s = name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2') // camelCase -> snake_case
    .replace(/[^A-Za-z0-9_.-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase()
  return s.length === 0 ? '_' : s
}

/** Stable module id from a project-root-relative path. */
export function moduleId(namespace: string, path: string): string {
  const norm = path.split(/[\\/]+/).filter(Boolean).join('/')
  return `${slugify(namespace)}/module:${norm === '' ? '__root__' : slugify(norm)}`
}

/** Stable concept id from its owning module id and symbol name. */
export function conceptId(module: string, name: string): string {
  return `${module}:${slugify(name)}`
}

/** Stable relation id; `seq` disambiguates repeated edges. */
export function relationId(seq: number, source: string, predicate: RelationPredicate, target: string): string {
  return `rel_${seq}_${slugify(source)}_${predicate}_${slugify(target)}`
}

/** Stable invariant id. */
export function invariantId(seq: number): string {
  return `invariant_${seq}`
}

/** Build an empty model scaffold for a project root. */
export function emptyModel(projectRoot: string, namespace: string, source: OntologyMeta['source']): OntologyModel {
  const project = namespace.trim() !== '' ? namespace.trim() : basenameOf(projectRoot)
  return {
    schemaVersion: ONTOLOGY_SCHEMA_VERSION,
    meta: {
      project,
      generatedAt: new Date().toISOString(),
      generator: GENERATOR_ID,
      source,
      projectRoot,
      stats: { files: 0, modules: 0, concepts: 0, relations: 0 },
    },
    modules: [],
    concepts: [],
    relations: [],
    invariants: [],
  }
}

/** Refresh aggregate counters from the current collections. */
export function recount(model: OntologyModel): void {
  model.meta.stats.modules = model.modules.length
  model.meta.stats.concepts = model.concepts.length
  model.meta.stats.relations = model.relations.length
}

/** Last path segment, or the whole path when there is no separator. */
export function basenameOf(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '')
  const idx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed
}

/**
 * Validate schema shape and referential integrity of a model.
 * @param model - the model to check.
 * @returns every problem found; an empty array means the model is valid.
 */
export function validateModel(model: OntologyModel): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  if (!model || typeof model !== 'object') {
    return [{ severity: 'error', code: 'not_object', message: 'model is not an object' }]
  }
  if (model.schemaVersion !== ONTOLOGY_SCHEMA_VERSION) {
    issues.push({ severity: 'error', code: 'bad_schema_version', message: `schemaVersion must be ${ONTOLOGY_SCHEMA_VERSION}` })
  }
  if (!Array.isArray(model.modules)) issues.push({ severity: 'error', code: 'bad_modules', message: 'modules must be an array' })
  if (!Array.isArray(model.concepts)) issues.push({ severity: 'error', code: 'bad_concepts', message: 'concepts must be an array' })
  if (!Array.isArray(model.relations)) issues.push({ severity: 'error', code: 'bad_relations', message: 'relations must be an array' })
  if (!Array.isArray(model.invariants)) issues.push({ severity: 'error', code: 'bad_invariants', message: 'invariants must be an array' })
  if (issues.some(i => i.code === 'bad_modules' || i.code === 'bad_concepts' || i.code === 'bad_relations')) {
    return issues
  }

  const modules = new Set(model.modules.map(m => m.id))
  const concepts = new Set(model.concepts.map(c => c.id))
  const seenConcept = new Set<string>()
  for (const c of model.concepts) {
    if (seenConcept.has(c.id)) {
      issues.push({ severity: 'error', code: 'duplicate_concept', message: `duplicate concept id ${c.id}` })
    }
    seenConcept.add(c.id)
    if (!modules.has(c.module)) {
      issues.push({ severity: 'error', code: 'orphan_concept', message: `concept ${c.id} references missing module ${c.module}` })
    }
    if (c.parent !== undefined && c.parent !== '' && !concepts.has(c.parent)) {
      issues.push({ severity: 'error', code: 'orphan_parent', message: `concept ${c.id} references missing parent ${c.parent}` })
    }
  }
  const seenRelation = new Set<string>()
  for (const r of model.relations) {
    if (seenRelation.has(r.id)) {
      issues.push({ severity: 'error', code: 'duplicate_relation', message: `duplicate relation id ${r.id}` })
    }
    seenRelation.add(r.id)
    if (!concepts.has(r.source)) {
      issues.push({ severity: 'error', code: 'bad_relation_source', message: `relation ${r.id} references missing source ${r.source}` })
    }
    if (!concepts.has(r.target)) {
      issues.push({ severity: 'error', code: 'bad_relation_target', message: `relation ${r.id} references missing target ${r.target}` })
    }
    if (r.source === r.target) {
      issues.push({ severity: 'warning', code: 'self_relation', message: `relation ${r.id} is self-referential` })
    }
  }
  for (const m of model.modules) {
    for (const cid of m.concepts) {
      if (!concepts.has(cid)) {
        issues.push({ severity: 'error', code: 'bad_module_concept', message: `module ${m.id} references missing concept ${cid}` })
      }
    }
  }
  return issues
}

/** Sort collections deterministically so serialized output is stable. */
export function canonicalize(model: OntologyModel): OntologyModel {
  model.modules.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  model.concepts.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  model.relations.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  model.invariants.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return model
}