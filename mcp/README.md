# Connect a coding agent over MCP

Build the source first (`npm ci` and `npm run build`; see the [repository README](../README.md)).
Each client launches the same `mcp/server.mjs` over stdio. The entry speaks
newline-delimited JSON-RPC, advertises MCP protocol `2024-11-05`, and reserves
stdout for protocol frames.

## Claude Code

```sh
claude mcp add --transport stdio ontology-modeler -- node /absolute/path/to/repo-map-mcp/mcp/server.mjs
```

Alternatively, copy [`.mcp.json.example`](../.mcp.json.example) to `.mcp.json`
in the target project and substitute the real absolute path. This source repo's
own `.mcp.json` uses a relative path, so it works only when the client starts
the server from this checkout's root.

## OpenAI Codex

```sh
codex mcp add ontology-modeler -- node /absolute/path/to/repo-map-mcp/mcp/server.mjs
```

Or add the entry from [`codex-config.toml.example`](codex-config.toml.example)
to `~/.codex/config.toml` and substitute the real absolute path.

## Other stdio clients

Add a local MCP entry with command `node` and a single argument: the absolute
path to the built checkout's `mcp/server.mjs`. Use your client's own MCP config
format. No DeepSeek Harness or public npm package is required.

Pass `rootPath` to tools if the server's working directory might not match the
workspace. In a repository that already manages its root `AGENTS.md`, prefer
`ontology_generate_agentsmd` with `profile: "full"` for a separate report.
