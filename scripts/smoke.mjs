/**
 * Smoke check for the BUILT plugin (`lib/index.js`): feeds it a DSH-shaped
 * `ctx` (node-fs-backed) and drives the full tool pipeline against a small
 * project. Run: node scripts/smoke.mjs [projectDir]
 */
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const projectDir = process.argv[2] || '/tmp/onto-smoke'

const fsService = {
  async resolve(absPath) { return path.resolve(absPath) },
  processPath(target) { return String(target) },
  async listDir(target) {
    const entries = await fsp.readdir(target, { withFileTypes: true })
    return entries.map((e) => ({
      name: e.name,
      type: e.isDirectory() ? 'directory' : e.isFile() ? 'file' : 'other',
    }))
  },
  async readText(target) { return fsp.readFile(target, 'utf8') },
  async stat(target) {
    try {
      const s = await fsp.stat(target)
      return { type: s.isDirectory() ? 'directory' : s.isFile() ? 'file' : 'other', size: s.size }
    } catch { return undefined }
  },
  async writeText(target, content) {
    await fsp.mkdir(path.dirname(target), { recursive: true })
    await fsp.writeFile(target, content, 'utf8')
  },
}

const registered = []
const ctx = {
  fs: fsService,
  tools: {
    register(def) { registered.push(def); return () => {} },
  },
  get() { return undefined },
}

const mod = await import(path.join(here, '..', 'lib', 'index.js'))
console.log('module:', { name: mod.name, inject: mod.inject })
mod.apply(ctx, {})
console.log('registered tools:', registered.map((t) => t.name))

const find = (n) => registered.find((t) => t.name === n)

console.log('\n=== ontology_model ===')
const summary = await find('ontology_model').execute({ rootPath: projectDir }, {})
console.log(summary)

console.log('\n=== ontology_query (summary) ===')
console.log(await find('ontology_query').execute({ rootPath: projectDir, kind: 'summary' }, {}))

console.log('\n=== ontology_query (modules) ===')
console.log(await find('ontology_query').execute({ rootPath: projectDir, kind: 'modules' }, {}))

console.log('\n=== ontology_validate ===')
console.log(await find('ontology_validate').execute({ rootPath: projectDir }, {}))

console.log('\n=== ontology_generate_agentsmd ===')
console.log(await find('ontology_generate_agentsmd').execute({ rootPath: projectDir }, {}))

console.log('\n--- generated AGENTS.md (first 15 lines) ---')
const agentsmd = await fsp.readFile(path.join(projectDir, 'AGENTS.md'), 'utf8')
console.log(agentsmd.split('\n').slice(0, 15).join('\n'))
console.log('\n--- ontology.json exists ---', (await fsp.stat(path.join(projectDir, '.ontology', 'ontology.json'))).size, 'bytes')