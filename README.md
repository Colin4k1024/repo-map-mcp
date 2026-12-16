# Repo Map MCP · dsh-ontology-modeler

[中文](README.zh.md) · [MCP setup](mcp/README.md) · [MIT license](LICENSE)

A local repository map for coding agents. Use it to find modules and symbols,
identify direct dependencies worth reviewing before a cross-module change, and
keep root `AGENTS.md` guidance separate from a detailed architecture report.

This repository contains the `dsh-ontology-modeler` source: a standalone stdio
MCP server, a DeepSeek Harness (Cordis) plugin, and their shared TypeScript
engine. It does not include or require the Semantica main project. Extraction
runs locally without an LLM, API key, or npm runtime dependencies.

## Build from source

Requires Node.js 18+ and npm. The instructions install build dependencies from
npm; they do not require a publicly published plugin package.

```sh
git clone https://github.com/Colin4k1024/repo-map-mcp.git
cd repo-map-mcp
npm ci --registry=https://registry.npmjs.org/
npm run build
```

For MCP, configure your client to run `node` with the absolute path to
`repo-map-mcp/mcp/server.mjs`. See [MCP setup](mcp/README.md) for Claude Code,
Codex, and other clients. No Harness is needed for MCP. To install into DeepSeek
Harness instead, build first, then use the local bundle:

```sh
dsh plugin --profile desktop add link:/absolute/path/to/repo-map-mcp
```

The bundle's `cordis.patch.yml` configures `ontologyDir`, `modelFile`,
`agentsmdPath`, namespace, and extraction limits. `semanticaCommand` is reserved;
the current extractor does not invoke it.

## Tools

| Tool | Purpose |
| --- | --- |
| `ontology_model` | Scan a repository and write `.ontology/ontology.json`. Run when the structure changes. |
| `ontology_query` | Inspect `summary`, `modules`, `concepts`, `relations`, `invariants`, `neighbors`, `path`, `ancestors`, or `descendants`. |
| `ontology_validate` | Check schema version, references, and duplicate IDs. |
| `ontology_export` | Export JSON, Markdown, or Mermaid. |
| `ontology_generate_agentsmd` | Render compact guidance or a full report from the existing model. |

Set `rootPath` explicitly if the MCP process does not start in the repository
you want to map. A typical first run is `ontology_model`, followed by
`ontology_query` with `kind: "summary"` and `ontology_validate`. For an impact
check, query the relevant modules and relations, then confirm against source
and tests.

### One generation tool, two profiles

| Call arguments for `ontology_generate_agentsmd` | Output |
| --- | --- |
| `{"profile":"compact"}` (default) | Root `AGENTS.md`. Keeps architecture and development rules but omits Module Map and Key Concepts. Refuses to write if the final file, including manual instructions, exceeds 32 KiB (UTF-8). |
| `{"profile":"full"}` | `.ontology/AGENTS.md` on demand. Includes Module Map and Key Concepts and cannot write root `AGENTS.md`. |
| `{"path":".ontology/report.md"}` | Selects the full profile by the standard report path, without naming the profile. `.ontology/AGENTS.md` also selects full. |

Call once per desired profile. Neither call rewrites the model. In full mode,
`excludePaths` (for example, `["vendor", "tests/fixtures"]`) hides only those
module subtrees from the two inventory sections. It does not change the model,
scale statistics, dependencies, or rules. Dependency rankings count unique
incoming direct module edges (excluding self-edges) and show full module paths.

For generated guidance, place `<!-- MANUALLY MAINTAINED SECTION -->` on its
own line before your team instructions, after the generated section.
Regeneration preserves the marker and all following text exactly. The tool
refuses to replace independently authored files or generated files with
unmarked additions after the generated section. If the root guide is already
hand-maintained, generate a separate report and merge selected guidance manually.

## Limits and local verification

The extractor uses heuristics for symbols, imports, and inheritance, and by
default scans up to 4,000 files and 256 KiB per file. It can miss dependencies:
the report is a navigation aid, not a complete call graph, a compliance check,
or evidence that agents work faster. Whether a client loads `AGENTS.md` and
which budget it applies are client-specific. Review generated files before
sharing them; they can contain repository names, paths, and symbols.

The standalone server uses the local process's filesystem permissions, not
the Harness filesystem service. Run it as a trusted local MCP server and only
grant it access to workspaces you intend it to use.

```sh
npm test
node scripts/model-project.mjs /absolute/path/to/project --full --no-write
```

The second command previews sizes without persisting them; to regenerate from
an existing model without scanning, use the MCP generation tool instead.
