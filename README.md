# Repo Map MCP

Project-level MCP configuration for Semantica's existing `dsh-ontology-modeler` command. This repository does not include or build the server; install the command separately through your authorized distribution channel.

## Connect

1. Check that the installed command is on the MCP client's `PATH`: `command -v dsh-ontology-modeler`.
2. In Claude Code, open this repository and approve its project MCP server when prompted. For another repository, merge the `ontology-modeler` entry in [`.mcp.json`](.mcp.json) into its existing configuration. Other MCP clients can use the same stdio command in their own configuration format.

## Generate project guidance

Use `rootPath` to select the project you intend to model. Create the snapshot once with `ontology_model` if it doesn't exist, then call either or both profiles from that snapshot:

```js
ontology_generate_agentsmd({ rootPath: "/path/to/project", profile: "compact" })
ontology_generate_agentsmd({ rootPath: "/path/to/project", profile: "full" })
```

- `compact` writes project guidance to `AGENTS.md`, without the module and symbol inventories. It refuses to overwrite an independently authored root file.
- `full` writes the architecture report to `.ontology/AGENTS.md` by default and does not overwrite the root file.

Generated models and reports can contain project paths, symbols, and dependency relationships; review them before sharing.
