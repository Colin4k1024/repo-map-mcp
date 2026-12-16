#!/usr/bin/env node
/**
 * CLI that models an arbitrary project with the SAME engine the plugin uses,
 * writing `.ontology/ontology.json` and compact `AGENTS.md` (or a full report).
 *
 * This is a faithful off-harness reproduction of `ontology_model` +
 * `ontology_generate_agentsmd`. It uses `node:fs` directly (full access),
 * unlike the in-plugin tools which honor the harness `ctx.fs` sandbox.
 *
 * Usage:
 *   node scripts/model-project.mjs [projectRoot] [--full] [--no-write]
 */
import path from 'node:path'
import { NodeFsAdapter } from '../lib/engine/fsext.js'
import {
  exportJson,
  exportMarkdown,
  extractOntology,
  renderAgentsMd,
  validateModel,
  writeAgentsMd,
} from '../lib/engine/index.js'

const args = process.argv.slice(2)
const noWrite = args.includes('--no-write')
const profile = args.includes('--full') ? 'full' : 'compact'
const writeArgs = args.filter(a => a !== '--no-write' && a !== '--full')
const root = path.resolve(writeArgs[0] ?? process.cwd())

const IGNORE = [
  'node_modules', '.git', '.svn', '.hg', '__pycache__', '.venv', 'venv',
  'dist', 'build', 'out', 'target', '.next', '.nuxt', 'coverage', '.idea',
  '.vscode', '*.min.js', '*.map', '*.lock', '*.png', '*.jpg', '*.jpeg',
  '*.gif', '*.pdf', '*.zip', '*.ttf', '*.woff', '*.woff2',
]

const adapter = new NodeFsAdapter(root)
const model = await extractOntology(adapter, {
  namespace: path.basename(root),
  maxFiles: 8000,
  maxFileBytes: 262144,
  ignorePatterns: IGNORE,
})

function basenameShort(id) {
  const lastColon = id.lastIndexOf(':')
  const seg = id.slice(lastColon + 1)
  return id.includes('/module:') ? id.split('/module:')[1] : seg
}

const issues = validateModel(model)
const errors = issues.filter((i) => i.severity === 'error')
const warnings = issues.filter((i) => i.severity !== 'error')

const top = model.modules.filter((m) => !m.path.includes('/')).sort((a, b) => b.concepts.length - a.concepts.length)
const languages = [...new Set(model.modules.map((m) => m.language).filter(Boolean))]

console.log('project      :', model.meta.project)
console.log('namespace    :', model.meta.project)
console.log('source       :', model.meta.source)
console.log('stats        :', JSON.stringify(model.meta.stats))
console.log('languages    :', languages.join(', ') || 'n/a')
console.log('validation   :', `${errors.length} errors, ${warnings.length} warnings`)
if (errors.length) console.log('  errors:', errors.slice(0, 10).map((e) => e.message).join(' | '))

console.log('\ntop-level modules (by concept count):')
for (const m of top) {
  console.log(`  ${m.name.padEnd(28)} ${String(m.concepts.length).padStart(5)} concepts ${m.language ? '[' + m.language + ']' : ''}`)
}

// Workspace-crate breakdown: modules exactly one directory under crates/.
const crates = model.modules
  .filter((m) => m.path.startsWith('crates/') && m.path.split('/').length === 2)
  .sort((a, b) => b.concepts.length - a.concepts.length)
if (crates.length) {
  console.log(`\ncrates (` + crates.length + '):')
  for (const m of crates) {
    console.log(`  ${m.name.padEnd(28)} ${String(m.concepts.length).padStart(4)} concepts`)
  }
}

// Relation shape: count by predicate, then a short readable sample.
const byPred = {}
for (const r of model.relations) byPred[r.predicate] = (byPred[r.predicate] ?? 0) + 1
console.log('\nrelations:', Object.entries(byPred).map(([k, v]) => `${k}=${v}`).join(', '))
const sample = model.relations.slice(0, 12).map((r) => `${r.predicate}:${basenameShort(r.source)} -> ${basenameShort(r.target)}`)
console.log('  sample:', sample.join(' | '))

const relJson = '.ontology/ontology.json'
const json = exportJson(model)

if (noWrite) {
  console.log('\n--no-write: nothing persisted.')
  console.log('  exportMarkdown bytes:', Buffer.byteLength(exportMarkdown(model)))
  console.log('  renderAgentsMd bytes:', Buffer.byteLength(renderAgentsMd(model, { profile })))
  process.exit(0)
}

const guide = await writeAgentsMd(adapter, model, { profile, modelPath: relJson })
await adapter.writeText(relJson, json)

console.log('\nwrote:')
console.log(' ', path.join(root, relJson), `(${Buffer.byteLength(json)} bytes)`)
console.log(' ', path.join(root, guide.path), `(${guide.bytes} bytes)`)
