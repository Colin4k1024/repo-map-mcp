# Repo Map MCP · dsh-ontology-modeler

[English](README.md) · [中文使用指南](docs/USER-GUIDE.zh.md) · [MIT 许可证](LICENSE)

给 Coding Agent 用的本地仓库地图：定位模块和符号、初筛跨模块改动可能影响的直接依赖，并把常驻 `AGENTS.md` 和按需查看的架构报告分开。

仓库包含 `dsh-ontology-modeler` 插件的源码：独立 stdio MCP、DeepSeek Harness（Cordis）入口，以及两者共用的 TypeScript 引擎。**不包含、不依赖 Semantica 主项目**。结构抽取在本地运行，无需 LLM、API Key 或 npm 运行时依赖。

## 从源码运行

需要 Node.js 18+ 和 npm。不依赖公开发布的 npm 插件包：

```sh
git clone https://github.com/Colin4k1024/repo-map-mcp.git
cd repo-map-mcp
npm ci --registry=https://registry.npmjs.org/
npm run build
```

MCP 客户端用 `node` 启动 `mcp/server.mjs` 的绝对路径，详见 [MCP 接入](mcp/README.md)。DeepSeek Harness 则可在构建后本地链接：

```sh
dsh plugin --profile desktop add link:/absolute/path/to/repo-map-mcp
```

## 五个工具

| 工具 | 用途 |
| --- | --- |
| `ontology_model` | 扫描仓库并写入 `.ontology/ontology.json`。 |
| `ontology_query` | 查询摘要、模块、符号、关系、约束、邻居、路径、祖先或后代。 |
| `ontology_validate` | 检查 schema 版本、引用完整性和重复 ID。 |
| `ontology_export` | 导出 JSON、Markdown 或 Mermaid。 |
| `ontology_generate_agentsmd` | 用已有模型生成精简根指引或单独的完整报告。 |

`ontology_generate_agentsmd` 每次调用只生成一个 profile：`compact`（默认）写根 `AGENTS.md`，保留架构与开发规则，省略 Module Map 与 Key Concepts，最终内容上限为 32 KiB（UTF-8，含手工段）；`full` 默认写 `.ontology/AGENTS.md`，也可指定 `.ontology/report.md`。两个都需要就调用两次，不必重建模型。已有自管的根指引不会被覆盖，生成的指引也可保留标记后的手工内容。详见[使用指南](docs/USER-GUIDE.zh.md)。

依赖识别是启发式的：结果有助于缩小排查范围，但并非完整调用图或合规验证。`AGENTS.md` 的加载与上下文预算由客户端决定，不代表已经测得 Agent 提效。
