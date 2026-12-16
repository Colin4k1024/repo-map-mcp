# 仓库建模与指引使用指南

先按[源码构建](../README.zh.md#从源码运行)安装构建依赖，再按 [MCP 接入](../mcp/README.md)配置客户端，或在 DeepSeek Harness 中安装本地 Cordis bundle。

## 首次建模与影响面初筛

1. 调用 `ontology_model`。如果 MCP 工作目录不明确，传入 `{"rootPath":"/absolute/path/to/project"}`。该操作会写入默认的 `.ontology/ontology.json`；对已有模型，仅在需要刷新时调用。
2. 调用 `ontology_query`，传 `{"kind":"summary"}` 看规模，再用 `modules`、`concepts`、`relations` 或 `neighbors` 缩小排查范围。想看关系路径时用 `kind: "path"`，把起终点写成 `query: "A..B"`。查询结果需要结合源代码和测试确认。
3. 调用 `ontology_validate` 检查模型结构和引用。这不是对架构规则或导入解析准确性的证明。
4. 如需分享结构，可调用 `ontology_export`，指定 `format: "json"`、`"markdown"` 或 `"mermaid"`；不指定 `path` 时会直接返回文本。发布前检查输出是否包含不宜公开的仓库名、目录或符号。

## 从同一份模型生成两种文档

给 `ontology_generate_agentsmd` 传入以下参数之一。若前面显式传了 `rootPath`，这里也传同一个目录。

| 参数 | 产物 |
| --- | --- |
| `{"profile":"compact"}` | 默认根 `AGENTS.md`，保留架构概览、层级规则、开发与架构决策指引，不含 Module Map 和 Key Concepts。 |
| `{"profile":"full"}` | 默认 `.ontology/AGENTS.md`，包含模块树和符号清单，按需查看，禁止写根 `AGENTS.md`。 |
| `{"path":".ontology/report.md"}` | 仅通过标准报告路径推断为 `full`；指定 `.ontology/AGENTS.md` 也可以。 |

- 两种都需要时调用两次；生成均使用现有模型，不改写模型文件。
- `compact` 最终文本上限为 32 KiB（UTF-8，含手工段），超出时不写入，不自动截断。
- `full` 可传 `excludePaths: ["vendor", "tests/fixtures"]`，仅从两段清单按目录边界隐藏子树。依赖、规则、规模统计和模型本身不变。依赖排名按去重的直接模块边入度，排除自边，并展示完整模块路径。
- 在已生成文件的生成段之后，用单独一行 `<!-- MANUALLY MAINTAINED SECTION -->` 引入手工指引。再生成时从标记到文件结尾逐字保留。自管文件或生成段后有未标记的新增内容时拒绝覆盖；已有自管根指引时，建议先只生成完整报告，再按需手工合并。

## 适用边界

默认抽取上限为 4,000 个文件，单文件 256 KiB；导入、符号与继承关系用启发式解析。Cordis 宿主可以配置 `ontologyDir`、`modelFile` 和 `agentsmdPath` 等选项；`semanticaCommand` 是预留字段，当前未调用外部 Semantica 引擎。独立 MCP 按本地进程权限访问文件，不使用 Harness 的文件服务，只应接入信任的本地工作区。客户端是否加载 `AGENTS.md` 及预算大小，由客户端决定。
