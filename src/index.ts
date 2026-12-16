/**
 * DeepSeek Harness plugin that models an engineering project as an ontology
 * and generates project `AGENTS.md` guidance.
 *
 * This entry is dependency-free on purpose: it never imports DSH internals,
 * registerhing plain `ToolDefinition` objects and expressing `ctx.fs` as a
 * structural type. That keeps the bundle installable with `pnpm`/`dsh plugin`
 * without fetching `@deepseek-ai/*` from a registry; the profile already
 * provides `tools` and `fs`, and the runtime passes `ctx` + raw config in.
 *
 * Registered tools: `ontology_model`, `ontology_query`, `ontology_validate`,
 * `ontology_export`, `ontology_generate_agentsmd`.
 * @module @semantica/dsh-ontology-modeler
 */

import {
  DshFsAdapter,
  type FsAdapter,
  type OntologyModel,
  basenameOf,
  exportJson,
  exportMarkdown,
  exportMermaid,
  extractOntology,
  queryOntology,
  AGENTS_MD_PROFILES,
  writeAgentsMd,
  validateModel,
} from './engine/index.js'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'ontology-modeler'

/** Services the plugin requires (tools + filesystem) before it can activate. */
export const inject = ['tools', 'fs']

/** Plugin configuration; every field is optional and carries a deployment default. */
export interface Config {
  ontologyDir?: string
  modelFile?: string
  agentsmdPath?: string
  namespace?: string
  maxFiles?: number
  maxFileBytes?: number
  ignorePatterns?: string[]
  /** Reserved for a Semantica deep-modeling bridge; deterministic is always on. */
  semanticaCommand?: string
}

type ResolvedConfig = Required<Config>

/** Deployment defaults; the runtime is expected to pass raw config from the patch row. */
const DEFAULT_CONFIG: ResolvedConfig = {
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
  semanticaCommand: '',
}

function resolveConfig(raw: unknown): ResolvedConfig {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<Config>
  const cfg: ResolvedConfig = {
    ...DEFAULT_CONFIG,
    ontologyDir: normalizeNonEmpty(src.ontologyDir, DEFAULT_CONFIG.ontologyDir),
    modelFile: normalizeNonEmpty(src.modelFile, DEFAULT_CONFIG.modelFile),
    agentsmdPath: normalizeNonEmpty(src.agentsmdPath, DEFAULT_CONFIG.agentsmdPath),
    namespace: typeof src.namespace === 'string' ? src.namespace : '',
    maxFiles: positiveInt(src.maxFiles, DEFAULT_CONFIG.maxFiles),
    maxFileBytes: positiveInt(src.maxFileBytes, DEFAULT_CONFIG.maxFileBytes),
    ignorePatterns: Array.isArray(src.ignorePatterns) && src.ignorePatterns.length
      ? src.ignorePatterns.map(String)
      : DEFAULT_CONFIG.ignorePatterns,
    semanticaCommand: typeof src.semanticaCommand === 'string' ? src.semanticaCommand : '',
  }
  return cfg
}

function normalizeNonEmpty(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() !== '' ? value : fallback
}

function positiveInt(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback
}

/** Structural slice of `ctx.fs` the adapter depends on (import-free). */
interface CtxFs {
  resolve(absPath: string): Promise<unknown>
  processPath(target: unknown): string
  listDir(target: unknown): Promise<Array<{ name: string; type: 'file' | 'directory' | 'other'; size?: number }>>
  readText(target: unknown): Promise<string>
  stat(target: unknown): Promise<{ type: 'file' | 'directory' | 'other'; size?: number } | undefined>
  writeText(target: unknown, content: string): Promise<unknown>
}

/** Structural slice of the `tools` registry and optional `systemPrompt` service. */
interface CtxTools {
  register(definition: ToolDefinition): () => void
}

interface PromptContextService {
  context(entry: { name: string; order: number; text: string }): unknown
}

interface Ctx {
  fs: CtxFs
  tools: CtxTools
  get(service: 'systemPrompt'): PromptContextService | undefined
}

/** The exact `ToolDefinition` surface the `tools` registry consumes. */
interface ToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
  output: {
    schema: Record<string, unknown>
    render: (args: unknown, value: unknown) => Array<{ type: 'text'; text: string }>
  }
  execute: (args: Record<string, unknown>) => Promise<string | unknown>
}

const PROMPT_CONTEXT_TEXT =
  'This workspace may carry an ontology model (.ontology/ontology.json) and a ' +
  'generated AGENTS.md. For daily development and architecture decisions, ' +
  'prefer the structure those describe: use ontology_query to inspect concepts/' +
  'relationships, ontology_validate to check integrity, and ontology_model + ' +
  'ontology_generate_agentsmd to refresh them after structural changes.'

const STRING_OUTPUT = {
  schema: { type: 'string' },
  render: (_args: unknown, value: unknown): [{ type: 'text'; text: string }] =>
    [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
} as const

/** JSON Schema object root builder for optional/required string params. */
function objectParams(props: Record<string, Record<string, unknown>>, required: string[] = []): Record<string, unknown> {
  return { type: 'object', properties: props, ...(required.length ? { required } : {}) }
}

function strParam(description: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { type: 'string', description, ...extra }
}

function modelRel(config: ResolvedConfig): string {
  return [config.ontologyDir.replace(/^\/+|\/+$/g, ''), config.modelFile.replace(/^\/+/, '')].join('/')
}

async function resolveRoot(fs: CtxFs, rootPath?: string): Promise<string> {
  const target = await fs.resolve(rootPath && String(rootPath).trim() !== '' ? String(rootPath) : '.')
  return fs.processPath(target)
}

async function loadModel(adapter: FsAdapter, rel: string): Promise<OntologyModel | undefined> {
  try {
    const text = await adapter.readText(rel)
    const parsed = JSON.parse(text) as OntologyModel
    return parsed && typeof parsed === 'object' ? parsed : undefined
  } catch {
    return undefined
  }
}

async function openProject(ctx: Ctx, rootPath?: unknown) {
  const root = await resolveRoot(ctx.fs, typeof rootPath === 'string' ? rootPath : undefined)
  const adapter: FsAdapter = new DshFsAdapter(ctx.fs, root)
  return { root, adapter }
}

/** Register every ontology tool and the prompt-context note. */
export function apply(ctx: Ctx, rawConfig?: Config): void {
  const resolved = resolveConfig(rawConfig)

  // Prompt context is an optional service; register a short, static note that
  // points the agent at the ontology workflow. The concrete guidance lives in
  // the generated AGENTS.md, which the harness loads per-project. Guarded so a
  // name/order conflict can never prevent the tools from registering.
  try {
    const systemPrompt = ctx.get('systemPrompt')
    if (systemPrompt !== undefined) {
      systemPrompt.context({
        name: 'ontology-modeler',
        order: 0,
        text: PROMPT_CONTEXT_TEXT,
      })
    }
  } catch {
    // best-effort; tool registration below is what matters
  }

  ctx.tools.register({
    name: 'ontology_model',
    description:
      'Model a project as an ontology and persist it. Walks the project tree ' +
      '(skipping vendored/build/binary paths), recognizes first-class symbols ' +
      'per language (classes, functions, interfaces, enums, etc.), groups them ' +
      'into modules, and derives part_of / depends_on / extends / implements ' +
      'relations plus invariants. Defaults to the current workspace; pass ' +
      'rootPath to model any other engineering project. Writes ' +
      '.ontology/ontology.json and returns a summary.',
    parameters: objectParams({
      rootPath: strParam('Project root to model; defaults to the current workspace (`.`).'),
      namespace: strParam('Namespace/id prefix embedded in ids; defaults to the project directory name.'),
      overwrite: { type: 'boolean', description: 'Replace any existing model (default true).' },
    }),
    output: { ...STRING_OUTPUT },
    async execute(args) {
      const { root, adapter } = await openProject(ctx, args.rootPath)
      const namespace = (typeof args.namespace === 'string' && args.namespace.trim() !== ''
        ? args.namespace : resolved.namespace).trim() || basenameOf(root)
      const model = await extractOntology(adapter, {
        namespace,
        maxFiles: resolved.maxFiles,
        maxFileBytes: resolved.maxFileBytes,
        ignorePatterns: resolved.ignorePatterns,
      })
      await adapter.writeText(modelRel(resolved), exportJson(model))
      return JSON.stringify({
        root,
        modelPath: modelRel(resolved),
        namespace,
        stats: model.meta.stats,
        next: 'Run ontology_generate_agentsmd for compact guidance, or pass profile: full for a separate report.',
      }, null, 2)
    },
  })

  ctx.tools.register({
    name: 'ontology_query',
    description:
      'Read-only queries over a modeled ontology. Loads .ontology/ontology.json ' +
      'for the project (rootPath or the workspace), then answers by kind: ' +
      'summary, modules, concepts (optionally filtered by query), relations ' +
      '(optionally for one concept), invariants, neighbors, path (`A..B`), ' +
      'ancestors, descendants.',
    parameters: objectParams({
      rootPath: strParam('Project root whose ontology to load.'),
      kind: strParam('Which question to answer.', {
        enum: ['summary', 'modules', 'concepts', 'relations', 'invariants', 'neighbors', 'path', 'ancestors', 'descendants'],
      }),
      query: strParam('Concept name/id (or a filter substring for concepts; `A..B` for path).'),
      limit: { type: 'number', description: 'Maximum items to return (default 100).' },
    }, ['kind']),
    output: { ...STRING_OUTPUT },
    async execute(args) {
      const { adapter } = await openProject(ctx, args.rootPath)
      const model = await loadModel(adapter, modelRel(resolved))
      if (!model) return JSON.stringify({ error: 'no ontology model found; run ontology_model first', modelPath: modelRel(resolved) })
      const kind = typeof args.kind === 'string' ? args.kind : 'summary'
      const query = typeof args.query === 'string' ? args.query : undefined
      const limit = clampLimit(args.limit)
      const result = queryOntology(model, kind as never, query, limit)
      return JSON.stringify(result, null, 2)
    },
  })

  ctx.tools.register({
    name: 'ontology_validate',
    description:
      'Validate the project ontology for schema version, referential integrity ' +
      '(every relation endpoint and concept owner resolves), and duplicate ids. ' +
      'Returns the list of issues with severities.',
    parameters: objectParams({
      rootPath: strParam('Project root whose ontology to validate.'),
    }),
    output: { ...STRING_OUTPUT },
    async execute(args) {
      const { adapter } = await openProject(ctx, args.rootPath)
      const model = await loadModel(adapter, modelRel(resolved))
      if (!model) return JSON.stringify({ error: 'no ontology model found; run ontology_model first' })
      const issues = validateModel(model)
      return JSON.stringify({ valid: issues.every(i => i.severity !== 'error'), issues }, null, 2)
    },
  })

  ctx.tools.register({
    name: 'ontology_export',
    description:
      'Export a modeled ontology in a portable format: json (canonical model), ' +
      'markdown (human report), or mermaid (graph diagram). Optionally write it ' +
      'to a project-relative path; otherwise returns the text.',
    parameters: objectParams({
      rootPath: strParam('Project root whose ontology to export.'),
      format: strParam('Export format.', { enum: ['json', 'markdown', 'mermaid'] }),
      path: strParam('Optional project-relative destination file path.'),
    }, ['format']),
    output: { ...STRING_OUTPUT },
    async execute(args) {
      const { adapter } = await openProject(ctx, args.rootPath)
      const model = await loadModel(adapter, modelRel(resolved))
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
    },
  })

  ctx.tools.register({
    name: 'ontology_generate_agentsmd',
    description:
      'Render the existing ontology as compact root AGENTS.md guidance or a separate full architecture report. ' +
      'Preserves marked manual sections in previously generated files and refuses to replace unrecognized documents.',
    parameters: objectParams({
      rootPath: strParam('Project root whose ontology to render.'),
      path: strParam('Project-relative destination. Defaults to the configured compact path or AGENTS.md next to the model for full.'),
      profile: strParam('compact for always-loaded guidance; full for the architecture report. Defaults to compact unless path is the standard report path.', { enum: [...AGENTS_MD_PROFILES] }),
      excludePaths: { type: 'array', items: { type: 'string' }, description: 'Full report only: omit these project-relative module subtrees from Module Map and Key Concepts.' },
    }),
    output: { ...STRING_OUTPUT },
    async execute(args) {
      const { adapter } = await openProject(ctx, args.rootPath)
      const model = await loadModel(adapter, modelRel(resolved))
      if (!model) return JSON.stringify({ error: 'no ontology model found; run ontology_model first' })
      return JSON.stringify(await writeAgentsMd(adapter, model, {
        profile: args.profile, path: args.path, excludePaths: args.excludePaths,
        modelPath: modelRel(resolved), compactPath: resolved.agentsmdPath,
      }), null, 2)
    },
  })
}

function clampLimit(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return Math.max(1, Math.min(1000, Math.floor(value)))
}