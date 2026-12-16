#!/usr/bin/env node
/**
 * Zero-dependency stdio MCP server for dsh-ontology-modeler.
 *
 * Speaks Model Context Protocol (JSON-RPC 2.0 over newline-delimited stdio),
 * so any MCP-capable coding agent can mount the `ontology_model`,
 * `ontology_query`, `ontology_validate`, `ontology_export`, and
 * `ontology_generate_agentsmd` tools as native tools:
 *
 *   node /abs/path/dsh-ontology-modeler/mcp/server.mjs
 *
 * No external packages are required — Node built-ins only. The engine is the
 * exact same `lib/engine` the DeepSeek Harness plugin uses, so the ontology
 * model format is identical.
 *
 * Protocol bookkeeping: stdout carries ONLY JSON-RPC frames. All human-facing
 * diagnostics go to stderr.
 */
import readline from 'node:readline'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  NodeFsAdapter,
  basenameOf,
  exportJson,
  exportMarkdown,
  exportMermaid,
  extractOntology,
  queryOntology,
  AGENTS_MD_PROFILES,
  writeAgentsMd,
  validateModel,
} from '../lib/engine/index.js'

const SERVER_INFO = { name: 'dsh-ontology-modeler', version: '0.1.1' }
const PROTOCOL_VERSION = '2024-11-05'

// Desktop defaults mirror the DSH plugin config (`cordis.patch.yml`).
const CONFIG = {
  ontologyDir: '.ontology',
  modelFile: 'ontology.json',
  agentsmdPath: 'AGENTS.md',
  namespace: '',
  maxFiles: 4000,
  maxFileBytes: 262144,
  ignorePatterns: [
    'node_modules', '.git', '.svn', '.hg', '__pycache__', '.venv', 'venv',
    'dist', 'build', 'out', 'target', '.next', '.nuxt', 'coverage', '.idea',
    '.vscode', '*.min.js', '*.map', '*.lock', '*.png', '*.jpg', '*.jpeg',
    '*.gif', '*.pdf', '*.zip', '*.ttf', '*.woff', '*.woff2',
  ],
}

const modelRel = () =>
  [CONFIG.ontologyDir.replace(/^\/+|\/+$/g, ''), CONFIG.modelFile.replace(/^\/+/, '')].join('/')

function resolveRoot(rootPath) {
  if (rootPath == null || String(rootPath).trim() === '') return process.cwd()
  const p = String(rootPath)
  return path.isAbsolute(p) ? path.resolve(p) : path.resolve(process.cwd(), p)
}

function openProject(rootPath) {
  const root = resolveRoot(rootPath)
  return { root, adapter: new NodeFsAdapter(root) }
}

async function loadModel(adapter) {
  try {
    const parsed = JSON.parse(await adapter.readText(modelRel()))
    return parsed && typeof parsed === 'object' ? parsed : undefined
  } catch {
    return undefined
  }
}

function clampLimit(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return Math.max(1, Math.min(1000, Math.floor(value)))
}

function str(text) {
  return typeof text === 'string' ? text : JSON.stringify(text, null, 2)
}

// ---------------------------------------------------------------------------
// Tool handlers (same behavior + output shape as the DeepSeek Harness plugin).
// ---------------------------------------------------------------------------

async function handleModel(args = {}) {
  const { root, adapter } = openProject(args.rootPath)
  const namespace =
    (typeof args.namespace === 'string' && args.namespace.trim() !== '' ? args.namespace : CONFIG.namespace)
      .trim() || basenameOf(root)
  const model = await extractOntology(adapter, {
    namespace,
    maxFiles: CONFIG.maxFiles,
    maxFileBytes: CONFIG.maxFileBytes,
    ignorePatterns: CONFIG.ignorePatterns,
  })
  await adapter.writeText(modelRel(), exportJson(model))
  return JSON.stringify({
    root,
    modelPath: modelRel(),
    namespace,
    stats: model.meta.stats,
    next: 'Run ontology_generate_agentsmd for compact guidance, or pass profile: full for a separate report.',
  }, null, 2)
}

async function handleQuery(args = {}) {
  const { adapter } = openProject(args.rootPath)
  const model = await loadModel(adapter)
  if (!model) return JSON.stringify({ error: 'no ontology model found; run ontology_model first', modelPath: modelRel() })
  const kind = typeof args.kind === 'string' ? args.kind : 'summary'
  const ref = typeof args.query === 'string' ? args.query : undefined
  return JSON.stringify(queryOntology(model, kind, ref, clampLimit(args.limit)), null, 2)
}

async function handleValidate(args = {}) {
  const { adapter } = openProject(args.rootPath)
  const model = await loadModel(adapter)
  if (!model) return JSON.stringify({ error: 'no ontology model found; run ontology_model first' })
  const issues = validateModel(model)
  return JSON.stringify({ valid: issues.every((i) => i.severity !== 'error'), issues }, null, 2)
}

async function handleExport(args = {}) {
  const { adapter } = openProject(args.rootPath)
  const model = await loadModel(adapter)
  if (!model) return JSON.stringify({ error: 'no ontology model found; run ontology_model first' })
  const format = typeof args.format === 'string' ? args.format : 'json'
  const text = format === 'json' ? exportJson(model)
    : format === 'mermaid' ? exportMermaid(model)
    : exportMarkdown(model)
  if (typeof args.path === 'string' && args.path.trim() !== '') {
    await adapter.writeText(args.path, text)
    return JSON.stringify({ path: args.path, bytes: text.length })
  }
  return text
}

async function handleGenerateAgentsMd(args = {}) {
  const { adapter } = openProject(args.rootPath)
  const model = await loadModel(adapter)
  if (!model) return JSON.stringify({ error: 'no ontology model found; run ontology_model first' })
  return JSON.stringify(await writeAgentsMd(adapter, model, {
    profile: args.profile, path: args.path, excludePaths: args.excludePaths,
    modelPath: modelRel(), compactPath: CONFIG.agentsmdPath,
  }), null, 2)
}

// ---------------------------------------------------------------------------
// Tool catalog (name / description / inputSchema / handler).
// ---------------------------------------------------------------------------

const ONTOLOGY_QUERY_KINDS = ['summary', 'modules', 'concepts', 'relations', 'invariants', 'neighbors', 'path', 'ancestors', 'descendants']
const EXPORT_FORMATS = ['json', 'markdown', 'mermaid']

const TOOLS = [
  {
    name: 'ontology_model',
    description:
      'Model a project as an ontology and persist it. Walks the project tree ' +
      '(skipping vendored/build/binary paths), recognizes first-class symbols ' +
      'per language (classes, functions, interfaces, enums, etc.), groups them ' +
      'into modules, and derives part_of / depends_on / extends / implements ' +
      'relations plus invariants. Defaults to the current workspace; pass ' +
      'rootPath to model any other engineering project. Writes ' +
      '.ontology/ontology.json and returns a summary.',
    inputSchema: {
      type: 'object',
      properties: {
        rootPath: { type: 'string', description: 'Project root to model; defaults to the current workspace (`.`).' },
        namespace: { type: 'string', description: 'Namespace/id prefix embedded in ids; defaults to the project directory name.' },
        overwrite: { type: 'boolean', description: 'Replace any existing model (default true).' },
      },
    },
    handler: handleModel,
  },
  {
    name: 'ontology_query',
    description:
      'Read-only queries over a modeled ontology. Loads .ontology/ontology.json ' +
      'for the project (rootPath or the workspace), then answers by kind: ' +
      'summary, modules, concepts (optionally filtered by query), relations ' +
      '(optionally for one concept), invariants, neighbors, path (`A..B`), ' +
      'ancestors, descendants.',
    inputSchema: {
      type: 'object',
      properties: {
        rootPath: { type: 'string', description: 'Project root whose ontology to load.' },
        kind: { type: 'string', enum: ONTOLOGY_QUERY_KINDS, description: 'Which question to answer.' },
        query: { type: 'string', description: 'Concept name/id (or a filter substring for concepts; `A..B` for path).' },
        limit: { type: 'number', description: 'Maximum items to return (default 100).' },
      },
      required: ['kind'],
    },
    handler: handleQuery,
  },
  {
    name: 'ontology_validate',
    description:
      'Validate the project ontology for schema version, referential integrity ' +
      '(every relation endpoint and concept owner resolves), and duplicate ids. ' +
      'Returns the list of issues with severities.',
    inputSchema: {
      type: 'object',
      properties: {
        rootPath: { type: 'string', description: 'Project root whose ontology to validate.' },
      },
    },
    handler: handleValidate,
  },
  {
    name: 'ontology_export',
    description:
      'Export a modeled ontology in a portable format: json (canonical model), ' +
      'markdown (human report), or mermaid (graph diagram). Optionally write it ' +
      'to a project-relative path; otherwise returns the text.',
    inputSchema: {
      type: 'object',
      properties: {
        rootPath: { type: 'string', description: 'Project root whose ontology to export.' },
        format: { type: 'string', enum: EXPORT_FORMATS, description: 'Export format.' },
        path: { type: 'string', description: 'Optional project-relative destination file path.' },
      },
      required: ['format'],
    },
    handler: handleExport,
  },
  {
    name: 'ontology_generate_agentsmd',
    description:
      'Render the existing ontology as compact root AGENTS.md guidance or a separate full architecture report. ' +
      'Preserves marked manual sections in previously generated files and refuses to replace unrecognized documents.',
    inputSchema: {
      type: 'object',
      properties: {
        rootPath: { type: 'string', description: 'Project root whose ontology to render.' },
        path: { type: 'string', description: 'Project-relative destination. Defaults to AGENTS.md for compact or .ontology/AGENTS.md for full.' },
        profile: { type: 'string', enum: AGENTS_MD_PROFILES, description: 'compact for always-loaded guidance; full for the architecture report. Defaults to compact unless path is the standard report path.' },
        excludePaths: { type: 'array', items: { type: 'string' }, description: 'Full report only: omit these project-relative module subtrees from Module Map and Key Concepts.' },
      },
    },
    handler: handleGenerateAgentsMd,
  },
]

const TOOL_MAP = new Map(TOOLS.map((t) => [t.name, t]))

// ---------------------------------------------------------------------------
// JSON-RPC transport.
// ---------------------------------------------------------------------------

function write(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n')
}

function reply(id, result) {
  write({ jsonrpc: '2.0', id, result })
}

function replyError(id, code, message) {
  write({ jsonrpc: '2.0', id, error: { code, message } })
}

function logToStderr(...args) {
  process.stderr.write('[ontology-modeler] ' + args.map(String).join(' ') + '\n')
}

async function handle(message) {
  if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') return
  const { id, method, params } = message
  const isRequest = id !== undefined && id !== null

  switch (method) {
    case 'initialize':
      if (!isRequest) return
      return reply(id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      })

    case 'ping':
      if (isRequest) return reply(id, {})
      return

    case 'notifications/initialized':
    case 'notifications/cancelled':
      return // notifications never get a response

    case 'tools/list':
      if (!isRequest) return
      return reply(id, {
        tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
      })

    case 'tools/call': {
      if (!isRequest) return
      try {
        const name = params && typeof params === 'object' ? params.name : undefined
        const args = (params && typeof params.arguments === 'object' && params.arguments !== null)
          ? params.arguments
          : {}
        const tool = TOOL_MAP.get(name)
        if (!tool) {
          return reply(id, {
            content: [{ type: 'text', text: `unknown tool: ${name}` }],
            isError: true,
          })
        }
        const text = await tool.handler(args)
        return reply(id, { content: [{ type: 'text', text: str(text) }] })
      } catch (err) {
        return reply(id, {
          content: [{ type: 'text', text: String((err && err.message) || err) }],
          isError: true,
        })
      }
    }

    default:
      if (isRequest) return replyError(id, -32601, `method not found: ${method}`)
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })

let pending = 0
let stdinClosed = false

function finishWhenIdle() {
  // Exit naturally once stdin is closed AND every in-flight handler has
  // settled. Do NOT process.exit on 'close' alone: that would kill a
  // still-running extractOntology() mid-write.
  if (stdinClosed && pending === 0) process.exit(0)
}

rl.on('line', (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  let msg
  try {
    msg = JSON.parse(trimmed)
  } catch (err) {
    logToStderr('ignoring non-JSON frame:', err.message)
    return
  }
  pending += 1
  handle(msg)
    .catch((err) => logToStderr('handler error:', (err && err.stack) || err))
    .finally(() => {
      pending -= 1
      finishWhenIdle()
    })
})

rl.on('close', () => {
  stdinClosed = true
  finishWhenIdle()
})
process.on('SIGTERM', () => process.exit(0))
process.on('SIGINT', () => process.exit(0))