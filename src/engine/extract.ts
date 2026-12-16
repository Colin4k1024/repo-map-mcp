/**
 * Deterministic, language-aware structural extractor. It walks a project tree,
 * groups files into modules, recognizes first-class symbols per language, and
 * derives `contains` / `depends_on` / `extends` / `implements` relationships.
 * No model or network is required, so it runs over any checkout.
 * @module @semantica/dsh-ontology-modeler/engine/extract
 */

import type { FsAdapter } from './fsext.js'
import { matchesPattern } from './fsext.js'
import {
  type ConceptKind,
  type OntologyModel,
  type RelationPredicate,
  type SourceRef,
  canonicalize,
  emptyModel,
  invariantId,
  moduleId,
  recount,
  relationId,
  slugify,
} from './model.js'

export type Language =
  | 'python'
  | 'typescript'
  | 'javascript'
  | 'go'
  | 'java'
  | 'rust'
  | 'ruby'
  | 'php'
  | 'csharp'
  | 'markdown'
  | 'unknown'

export interface ExtractOptions {
  namespace: string
  maxFiles: number
  maxFileBytes: number
  ignorePatterns: string[]
}

/** One symbol recognized in a source file, with its assigned concept id. */
interface RawConcept {
  name: string
  id: string
  kind: ConceptKind
  line: number
  base?: string
  interfaces: string[]
}

/** One import statement recognized in a source file. */
interface RawImport {
  specifier: string
  line: number
  names: string[]
}

/** One processed source file. */
interface FileRecord {
  rel: string
  language: Language
  modId: string
  concepts: RawConcept[]
  imports: RawImport[]
}

const EXT_LANGUAGE: Record<string, Language> = {
  py: 'python',
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  go: 'go',
  java: 'java',
  rs: 'rust',
  rb: 'ruby',
  php: 'php',
  cs: 'csharp',
  md: 'markdown',
  markdown: 'markdown',
}

const KIND_LABEL: Record<ConceptKind, string> = {
  module: 'Module',
  class: 'Class',
  interface: 'Interface',
  function: 'Function',
  service: 'Service',
  component: 'Component',
  datatype: 'Type',
  enum: 'Enum',
  'domain-entity': 'Domain entity',
  'value-object': 'Value object',
  aggregate: 'Aggregate',
  event: 'Event',
  command: 'Command',
  port: 'Port',
  adapter: 'Adapter',
  other: 'Symbol',
}

export function detectLanguage(rel: string): Language {
  const dot = rel.lastIndexOf('.')
  if (dot < 0 || dot === rel.length - 1) return 'unknown'
  return EXT_LANGUAGE[rel.slice(dot + 1).toLowerCase()] ?? 'unknown'
}

function splitBases(base: string): { base?: string; interfaces: string[] } {
  const parts = base.split(',').map(s => s.trim()).filter(Boolean)
  if (parts.length === 0) return { interfaces: [] }
  return { base: parts[0], interfaces: parts.slice(1) }
}

function extractSymbols(language: Language, content: string): Array<Omit<RawConcept, 'id'>> {
  const out: Array<Omit<RawConcept, 'id'>> = []
  const lines = content.split('\n')
  const push = (name: string, kind: ConceptKind, i: number, base?: string, interfaces: string[] = []) => {
    if (!name) return
    out.push({ name, kind, line: i + 1, base, interfaces })
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (language === 'python') {
      let m = line.match(/^\s*class\s+(\w+)(?:\((.*)\))?\s*:/)
      if (m) {
        const bases = m[2] ? splitBases(m[2]) : { interfaces: [] }
        push(m[1], 'class', i, bases.base, bases.interfaces.filter(x => x !== 'object'))
        continue
      }
      m = line.match(/^\s*(?:async\s+)?def\s+(\w+)\s*\(/)
      if (m) push(m[1], 'function', i)
      continue
    }
    if (language === 'typescript' || language === 'javascript') {
      let m = line.match(/^\s*(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+(\w+)(?:\s+extends\s+([\w.<>]+))?(?:\s+implements\s+([\w, <>]+))?/)
      if (m) {
        push(m[1], 'class', i, m[2], m[3] ? m[3].split(',').map(s => s.trim().split('<')[0]).filter(Boolean) : [])
        continue
      }
      m = line.match(/^\s*(?:export\s+(?:declare\s+)?)?(interface|type|enum)\s+(\w+)/)
      if (m) {
        const kind: ConceptKind = m[1] === 'interface' ? 'interface' : m[1] === 'enum' ? 'enum' : 'datatype'
        push(m[2], kind, i)
        continue
      }
      m = line.match(/^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+(\w+)/)
      if (m) push(m[1], 'function', i)
      else {
        m = line.match(/^\s*(?:export\s+(?:default\s+)?)?(const|let|var)\s+(\w+)\s*=/)
        if (m) push(m[2], 'component', i)
      }
      continue
    }
    if (language === 'go') {
      let m = line.match(/^type\s+(\w+)\s+(struct|interface)\b/)
      if (m) push(m[1], m[2] === 'interface' ? 'interface' : 'class', i)
      m = line.match(/^type\s+(\w+)\s+[\w[\]{}]+/)
      if (m) push(m[1], 'datatype', i)
      m = line.match(/^func\s+(?:\([^)]*\)\s+)?(\w+)\s*\(/)
      if (m) push(m[1], 'function', i)
      continue
    }
    if (language === 'java') {
      const m = line.match(/^\s*(?:(?:public|protected|private|abstract|static|final|sealed|non-sealed)\s+)*(class|interface|enum)\s+(\w+)(?:\s+extends\s+([\w<>.]+))?(?:\s+implements\s+([\w, <>.]+))?/)
      if (m) {
        const kind: ConceptKind = m[1] === 'class' ? 'class' : m[1] === 'interface' ? 'interface' : 'enum'
        push(m[2], kind, i, m[3], m[4] ? m[4].split(',').map(s => s.trim()).filter(Boolean) : [])
        continue
      }
      const fm = line.match(/^\s*(?:(?:public|protected|private|abstract|static|final)\s+)*[\w<>, \[\]]+\s+(\w+)\s*\(/)
      if (fm) push(fm[1], 'function', i)
      continue
    }
    if (language === 'rust') {
      let m = line.match(/^(?:pub\s+)?(struct|enum|trait)\s+(\w+)/)
      if (m) {
        const kind: ConceptKind = m[1] === 'struct' ? 'class' : m[1] === 'enum' ? 'enum' : 'interface'
        push(m[2], kind, i)
        continue
      }
      m = line.match(/^(?:pub\s+)?fn\s+(\w+)/)
      if (m) push(m[1], 'function', i)
      continue
    }
    if (language === 'ruby') {
      let m = line.match(/^\s*class\s+(\w+)(?:\s*<\s*(\w+))?/)
      if (m) push(m[1], 'class', i, m[2])
      m = line.match(/^\s*module\s+(\w+)/)
      if (m) push(m[1], 'component', i)
      m = line.match(/^\s*def\s+(?:self\.)?(\w+)/)
      if (m) push(m[1], 'function', i)
      continue
    }
    if (language === 'php') {
      const m = line.match(/^\s*(?:(?:abstract|final)\s+)?(class|interface|trait|enum)\s+(\w+)(?:\s+extends\s+([\w\\]+))?(?:\s+implements\s+([\w\\, ]+))?/)
      if (m) {
        const kind: ConceptKind = m[1] === 'class' ? 'class' : m[1] === 'interface' ? 'interface' : m[1] === 'enum' ? 'enum' : 'other'
        push(m[2], kind, i, m[3], m[4] ? m[4].split(',').map(s => s.trim()).filter(Boolean) : [])
        continue
      }
      const fm = line.match(/^\s*(?:(?:public|protected|private|static)\s+)*function\s+(\w+)\s*\(/)
      if (fm) push(fm[1], 'function', i)
      continue
    }
    if (language === 'csharp') {
      const m = line.match(/^\s*(?:(?:public|private|protected|internal|abstract|sealed|static|partial)\s+)*(class|interface|enum|struct|record)\s+(\w+)(?:\s*:\s*([\w<>, ]+))?/)
      if (m) {
        const kind: ConceptKind = m[1] === 'class' ? 'class' : m[1] === 'interface' ? 'interface' : m[1] === 'enum' ? 'enum' : m[1] === 'record' ? 'datatype' : 'class'
        const bases = m[3] ? splitBases(m[3]) : { interfaces: [] }
        push(m[2], kind, i, bases.base, bases.interfaces)
        continue
      }
      const fm = line.match(/^\s*(?:(?:public|private|protected|internal|static|async|virtual|override)\s+)*[\w<>, \[\]]+\s+(\w+)\s*\(/)
      if (fm) push(fm[1], 'function', i)
      continue
    }
  }
  return out
}

function extractImports(language: Language, content: string): RawImport[] {
  const out: RawImport[] = []
  const lines = content.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (language === 'python') {
      let m = line.match(/^\s*from\s+([.\w]+)\s+import\s+([\w*, ()]+)/)
      if (m) out.push({ specifier: m[1], line: i + 1, names: m[2].split(',').map(s => s.trim()).filter(s => s && s !== '*' && s !== '(' && s !== ')') })
      else {
        m = line.match(/^\s*import\s+([\w.]+)(?:\s+as\s+\w+)?/)
        if (m) out.push({ specifier: m[1], line: i + 1, names: [] })
      }
      continue
    }
    if (language === 'typescript' || language === 'javascript') {
      const m = line.match(/(?:import[\s\S]*?from\s*['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\))/)
      const spec = m?.[1] ?? m?.[2]
      if (spec) {
        const namesClause = line.match(/^\s*import\s+(?:([\w*]+)\s*,\s*)?\{?\s*([\w, ]*?)\s*\}?\s*from/)
        const first = namesClause?.[1] && namesClause[1] !== '*' ? [namesClause[1]] : []
        const named = (namesClause?.[2] ?? '').split(',').map(s => s.replace(/^.*\s+as\s+/, '').trim()).filter(Boolean)
        out.push({ specifier: spec, line: i + 1, names: [...new Set([...first, ...named])] })
      }
      continue
    }
    if (language === 'go') {
      const m = line.match(/^\s*}?\s*"([^"]+)"\s*$/)
      if (m && line.trim().startsWith('"')) out.push({ specifier: m[1], line: i + 1, names: [] })
      continue
    }
    if (language === 'java') {
      const m = line.match(/^import\s+(?:static\s+)?([\w.]+)\.?(\*)?\s*;/)
      if (m) out.push({ specifier: m[1], line: i + 1, names: [m[1].split('.').slice(-1)[0]] })
      continue
    }
    if (language === 'rust') {
      const m = line.match(/^use\s+([\w]{2,})::(.+?)\s*;/)
      if (m) out.push({ specifier: `${m[1]}::${m[2]}`, line: i + 1, names: [] })
      continue
    }
    if (language === 'php') {
      const m = line.match(/^\s*use\s+([\w\\]+)(?:\s+as\s+\w+)?\s*;/)
      if (m) out.push({ specifier: m[1], line: i + 1, names: [m[1].split('\\').slice(-1)[0]] })
      continue
    }
    if (language === 'csharp') {
      const m = line.match(/^using\s+([\w.]+)\s*;/)
      if (m) out.push({ specifier: m[1], line: i + 1, names: [] })
      continue
    }
  }
  return out
}

function matchesIgnored(rel: string, patterns: string[]): boolean {
  return patterns.some(p => matchesPattern(rel, p))
}

/** Walk the tree once and parse every recognized source file. */
async function collectFiles(fs: FsAdapter, opts: ExtractOptions, onFile: (rel: string) => Promise<void>): Promise<void> {
  let seenFiles = 0
  const queue: string[] = ['']
  while (queue.length > 0) {
    const dir = queue.shift()!
    let entries
    try {
      entries = await fs.listDir(dir)
    } catch {
      continue
    }
    for (const entry of entries) {
      if (seenFiles >= opts.maxFiles) return
      const rel = fs.join(dir, entry.name)
      if (entry.type === 'directory') {
        if (matchesIgnored(rel, opts.ignorePatterns)) continue
        queue.push(rel)
        continue
      }
      if (entry.type !== 'file') continue
      if (matchesIgnored(rel, opts.ignorePatterns)) continue
      const st = await fs.stat(rel)
      if (st && st.size !== undefined && st.size > opts.maxFileBytes) continue
      seenFiles++
      await onFile(rel)
    }
  }
}

/** Extract a complete ontology model from a project root. */
export async function extractOntology(fs: FsAdapter, opts: ExtractOptions): Promise<OntologyModel> {
  const model = emptyModel(fs.root, opts.namespace, 'deterministic')
  const moduleByPath = new Map<string, string>()
  const conceptByName = new Map<string, string>()
  const usedConceptIds = new Set<string>()
  const edges = new Set<string>()
  const records: FileRecord[] = []
  let relSeq = 0

  const addRelation = (source: string, predicate: RelationPredicate, target: string, description?: string, evidence: SourceRef[] = []): void => {
    if (!source || !target || source === target) return
    const key = `${source}::${predicate}::${target}`
    if (edges.has(key)) return
    edges.add(key)
    model.relations.push({ id: relationId(relSeq++, source, predicate, target), source, target, predicate, description, evidence })
  }

  const ensureModule = (dir: string): string => {
    const existing = moduleByPath.get(dir)
    if (existing) return existing
    const id = moduleId(model.meta.project, dir)
    const name = dir === '' ? model.meta.project : dir.split('/').pop() ?? dir
    moduleByPath.set(dir, id)
    model.modules.push({ id, path: dir, name, concepts: [] })
    model.concepts.push({ id, name, kind: 'module', description: `Module at ${dir || '<root>'}`, module: id, sourcePaths: [], attributes: [], tags: [] })
    usedConceptIds.add(id)
    const parentDir = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : ''
    const parentId = ensureModule(parentDir)
    if (parentId !== id) addRelation(parentId, 'contains', id, 'directory nesting')
    return id
  }

  const allocateConceptId = (modId: string, rel: string, name: string): string => {
    const stem = rel.replace(/\.[^.]+$/, '').split(/[\\/]/).pop() ?? '_'
    const base = `${modId}:${slugify(stem)}/${slugify(name)}`
    if (!usedConceptIds.has(base)) {
      usedConceptIds.add(base)
      return base
    }
    let i = 2
    while (usedConceptIds.has(`${base}_${i}`)) i++
    const id = `${base}_${i}`
    usedConceptIds.add(id)
    return id
  }

  await collectFiles(fs, opts, async (rel) => {
    const language = detectLanguage(rel)
    if (language === 'unknown' || language === 'markdown') {
      model.meta.stats.files++
      return
    }
    model.meta.stats.files++
    let content: string
    try {
      content = await fs.readText(rel)
    } catch {
      return
    }
    const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : ''
    const modId = ensureModule(dir)
    const mod = model.modules.find(m => m.id === modId)
    if (mod && mod.language === undefined) mod.language = language

    const concepts: RawConcept[] = extractSymbols(language, content).map(sym => ({
      ...sym,
      id: allocateConceptId(modId, rel, sym.name),
    }))
    for (const c of concepts) {
      model.concepts.push({
        id: c.id,
        name: c.name,
        kind: c.kind,
        description: `${KIND_LABEL[c.kind]} ${c.name} (${rel})`,
        module: modId,
        sourcePaths: [{ path: rel, line: c.line, kind: 'declaration' }],
        attributes: [],
        parent: undefined,
        tags: [language],
      })
      if (mod) mod.concepts.push(c.id)
      conceptByName.set(c.name, c.id)
    }
    records.push({ rel, language, modId, concepts, imports: extractImports(language, content) })
  })

  // Inheritance and import-derived edges, over the already-parsed records.
  for (const rec of records) {
    for (const c of rec.concepts) {
      if (c.base) {
        const target = conceptByName.get(c.base)
        if (target) {
          const concept = model.concepts.find(x => x.id === c.id)
          if (concept) concept.parent = target
          addRelation(c.id, 'extends', target, `${c.name} extends ${c.base}`, [{ path: rec.rel, line: c.line, kind: 'extends' }])
        }
      }
      for (const iface of c.interfaces) {
        const target = conceptByName.get(iface)
        if (target) addRelation(c.id, 'implements', target, `${c.name} implements ${iface}`, [{ path: rec.rel, line: c.line, kind: 'implements' }])
      }
    }
    for (const imp of rec.imports) {
      const targetModule = resolveImportModule(imp.specifier, moduleByPath)
      if (targetModule && targetModule !== rec.modId) {
        addRelation(rec.modId, 'depends_on', targetModule, `imports ${imp.specifier}`, [{ path: rec.rel, line: imp.line, kind: 'import' }])
      }
    }
  }

  deriveInvariants(model)
  canonicalize(model)
  recount(model)
  return model
}

function resolveImportModule(specifier: string, moduleByPath: Map<string, string>): string | undefined {
  const keys = [...moduleByPath.keys()].filter(k => k !== '')
  if (keys.length === 0) return undefined
  if (specifier.startsWith('.')) {
    const candidate = specifier.replace(/\\/g, '/').replace(/^\.+/, '').replace(/\./g, '/').replace(/\/+$/, '')
    if (candidate === '') return undefined
    let match = keys.find(k => k === candidate)
    if (match !== undefined) return moduleByPath.get(match)
    match = keys.find(k => k.endsWith('/' + candidate))
    return match !== undefined ? moduleByPath.get(match) : undefined
  }
  const norm = specifier.replace(/\\/g, '/')
  let match = keys.find(k => k === norm)
  if (match !== undefined) return moduleByPath.get(match)
  const tail = norm.split('/').filter(Boolean).pop()
  if (!tail) return undefined
  match = keys.find(k => k.split('/').pop() === tail)
  return match !== undefined ? moduleByPath.get(match) : undefined
}

function deriveInvariants(model: OntologyModel): void {
  let seq = 0
  const push = (statement: string, scope: string[], severity: 'must' | 'should' | 'may') => {
    model.invariants.push({ id: invariantId(seq++), statement, scope, severity })
  }
  const roots = model.modules.filter(m => m.path === '')
  const rootIds = roots.map(m => m.id)
  const domainModules = model.modules.filter(m => m.path !== '' && !m.path.includes('/'))
  push('Every concept is owned by exactly one module (concept.module is non-empty and resolves).', rootIds, 'must')
  push('Module dependencies form the import graph; a new edge that would reverse an existing direction is a layering change and must be deliberate.', rootIds, 'should')
  const languages = [...new Set(model.modules.map(m => m.language).filter(Boolean))]
  if (languages.length > 1) {
    push(`The project spans multiple languages (${languages.join(', ')}); align module boundaries with language boundaries.`, domainModules.map(m => m.id), 'should')
  } else if (languages.length === 1) {
    push(`The project is implemented in ${languages[0]}; follow ${languages[0]} naming and packaging conventions consistently.`, rootIds, 'should')
  }
}