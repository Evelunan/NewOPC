# 本地 AI 软件开发工作台：V1 技术设计

- 日期：2026-12-02
- 更新：2026-12-03
- 状态：V1 技术选型与实现边界已确定；SDK 接口和运行结果待实施验证
- 产品需求：[产品需求文档](../../产品需求文档.md)
- 实施步骤：[V1 实施计划](../plans/2026-12-02-local-ai-workbench-v1.md)

## 1. 目标与运行边界

工作台以本地服务和浏览器界面运行在最终用户的 Windows 电脑上。用户选择空文件夹、描述想法、确认方案后，Agent 在该目录生成小型全栈 Web 应用，并在同一电脑上构建、测试和启动本地预览。第一版不要求 Docker Desktop，不提供生产托管。

工作台自己的源代码与开发环境是实现该产品时使用的环境；生成应用的命令最终运行在产品用户的电脑上。项目工作目录和文件工具的根目录约束不等于 Windows 进程隔离。生成代码、依赖安装脚本和测试进程仍拥有启动工作台的 Windows 用户权限，界面应在首次执行前说明这一点。

## 2. 分层与职责

| 层 | 职责 | 基线 |
| --- | --- | --- |
| 浏览器工作台 | 聊天、方案确认、任务状态、测试结果、预览入口 | React + Vite |
| 本地服务 | 项目管理、API、事件记录、模型配置、命令生命周期 | Node.js 24 LTS + TypeScript + Fastify 5 |
| 流程编排 | 阶段切换、确认门槛、检查点、恢复 | LangGraph.js |
| Agent 能力 | 文件工具、任务拆解、专业 Agent 调用 | 优先复用 Deep Agents JS；实际 SDK 接口在实施计划任务 1 验证 |
| 模型接入 | 向 `.env` 指定的 OpenAI 兼容中转站发起请求 | 本地后端使用 `ChatOpenAI`；读取 `BASE_URL`、`API_KEY`、必填 `MODEL_NAME` |
| 持久化 | 项目/轮次/任务/事件记录与流程检查点 | 本地 SQLite：`better-sqlite3` 保存工作台记录，计划用 `@langchain/langgraph-checkpoint-sqlite` 保存 Graph 检查点 |

### Agent 职责

- 主 Agent：与用户交流、维护任务计划、调度专业 Agent、汇总结果和阻塞。
- 设计 Agent：澄清需求，整理产品、功能和技术方案。
- 开发 Agent：在已批准范围内实现项目及必要的测试代码。
- 测试 Agent：运行验证，记录通过、失败、跳过或未执行，并把修复任务交回开发 Agent。

第一版只向用户展示这四类固定职责。集成 Deep Agents 时需确认默认子 Agent 是否可禁用或明确映射，以免出现没有产品定义的角色。

任务 1 接口核对（2026-12-03）：Deep Agents 1.17.1 的 `createDeepAgent` 没有禁用通用子 Agent 的顶层参数。传入当前 `ChatOpenAI` 实例时，按具体模型名注册的 profile 在本机探测中未生效，实际发给模型的 `task` 工具仍列出 `general-purpose`。工作台进程只使用配置的一个 OpenAI 兼容服务，因此在构建 Agent 前按 provider 注册 `registerHarnessProfile('openai', { generalPurposeSubagent: { enabled: false }, excludedTools: ['execute'] })`。用本地合成模型检查实际工具声明、固定子 Agent 调度、自定义工具回执和项目目录文件；另行记录真实服务探测。

## 3. 项目与轮次状态

一个项目可包含多轮开发。每轮绑定独立的 LangGraph `thread_id`；新一轮读取上一轮已批准文档和现有项目文件，但不继续上一轮的执行状态，也不继承上一轮的批准。V1 不另设跨轮次记忆服务。工作台数据库保存项目、轮次、目录、方案版本、任务、活动事件、命令运行和测试结果；Graph 检查点保存继续执行所需的流程状态。大段命令输出不放入 Graph 状态，API Key 不进入检查点、项目文件或普通日志。

V1 轮次流程：

```text
需求澄清 → 方案待确认 → 开发计划 → 开发 → 测试 ↔ 修复 → 待验收 → 已完成
                  ↑                                     │
                  └───────── 范围变更后重新确认 ──────────┘
```

`已暂停` 与 `需要用户处理` 是运行控制状态，需与业务阶段及各 Agent 的任务状态分别展示。每次状态变化应带简短原因、时间和关联任务，不能用虚构百分比表示进度。

### 确认门槛

方案每次修改都生成新版本。用户确认的版本必须与当前展示的版本一致；版本变更使旧确认失效。开发入口和可写项目的工具均检查批准版本，不能仅靠提示词限制。确认等待点使用 LangGraph 中断与检查点；中断前不执行文件写入等不可安全重放的副作用。

### 暂停、恢复与纠正

暂停请求先显示“正在暂停”，在安全边界完成并保存检查点后才显示“已暂停”。正在运行的安装、构建或测试命令由执行控制层处理超时、停止和进程清理；若命令被中断且结果不明，标为“待核查”，恢复时先核查文件和运行记录，不盲目重试。重启工作台后也先核对检查点、命令记录与残留进程。

开发中的用户纠正先写入事件记录，在下一个安全边界由主 Agent 处理。若改变已确认范围，暂停受影响任务、更新方案版本并重新取得确认。LangGraph.js 的具体排空/暂停 API 和中断恢复时的重放行为，需在集成验证中确认。

任务 8 验证了当前 SDK 的排空接口。`ReactAgent.invoke` 的公开参数类型不含 `control`，工作台通过 `agent.graph.invoke` 传入 `RunControl`，并等待编译图在安全边界返回。重启采用同一轮次和检查点线程，通过已落盘的阶段、命令与文件状态决定后续步骤。无法验证归属的存活 PID 保留为待核查。

## 4. 文件与执行

文件后端计划使用 Deep Agents 的 `CompositeBackend`：默认路由采用 `StateBackend` 保存内部草稿，`/workspace/` 路由采用 `FilesystemBackend`，并以 `virtualMode` 映射到用户选择的本地项目目录。这是已选定、但尚待 SDK 探测验证的组合；若接口不支持，须先修订设计和实施计划。Windows 路径、符号链接及目录联接点行为也须验证。工作台在创建项目时验证目标目录为空；方案确认前不授予开发 Agent 写入该目录的权限。

本机命令采用“项目文件后端 + 工作台受控执行工具”，不直接把不受限的本地 Shell 暴露给 Agent。第一版生成应用使用单一模板：React/Vite 前端、Fastify 后端、SQLite 业务数据、Vitest 测试、锁文件，以及固定的安装、构建、测试、预览脚本；通过 `npm ci` 安装依赖。执行工具只接受 `install`、`build`、`test`、`preview` 操作，不接收 Agent 拼接的任意 Shell 命令；启动子进程时固定工作目录，仅传递运行所需的环境变量，不传递模型 API Key。工具设置超时，记录命令、退出码、输出摘要和可按运行 ID 查询的结果，并支持停止进程树。预览服务仅绑定本机地址。

这层工具减少 Agent 可直接发起的命令种类，但不会隔离被执行的应用代码或依赖脚本。实际实现需验证 Deep Agents 能否在所选后端组合中使用自定义受控工具，并确保内置工具不会绕开控制层。工作台 API 绑定 `127.0.0.1`，拒绝其他来源的浏览器请求，并要求变更类请求携带每次启动生成的会话令牌。

## 5. 中转站验证结果

2026-12-02 使用当前 `.env` 中的 `BASE_URL` 和 `API_KEY` 对中转站进行最小探测，未记录密钥或完整地址。`/models` 返回可用模型列表；使用列表中的 `gpt-6-luna` 测得：

- 普通聊天返回 HTTP 200 和预期内容；
- SSE 流式聊天包含完成标记；
- 强制工具调用返回有效工具名、调用 ID 和 JSON 参数；
- 流式工具调用的参数分片可重组为有效 JSON；
- 提交工具结果后模型可正常续答。

2026-12-03，`gpt-6-luna` 的五项最小探测曾复测通过。随后任务 1 发现该模型的最小聊天请求与 SDK 请求均返回 HTTP 404，当次成功获取的模型列表中未列出该模型。用户改用 `gpt-6.2-sol` 后，真实中转站的普通回复、流式回复、强制工具调用及 Deep Agents 子 Agent 调度探测均通过。V1 要求在 `.env` 中显式配置 `MODEL_NAME`。长任务稳定性待后续验收验证。[任务 1 SDK 验证记录](../../integration-notes.md)

## 6. 实施验证与交付边界

1. 实施计划任务 1 验证 `ChatOpenAI`、LangGraph SQLite 检查点，以及 Deep Agents 固定子 Agent、组合文件后端和自定义工具的实际 SDK 接口；不通过时先修订方案，再继续相关开发。
2. 实施阶段验证暂停、恢复、命令中止、重启核对和 Windows 文件路径边界；运行结果必须如实记录。
3. 使用真实中转服务和一次性项目，在 Windows 上验收完整浏览器流程、生成应用的数据持久性、批准前零项目写入及密钥不泄露。
4. V1 通过仓库内的 Windows 启动脚本运行；系统级安装程序、自动升级及生产托管不属于本版交付。

已确定的技术选型不是已通过测试的声明；具体实现步骤和发布门槛以 [V1 实施计划](../plans/2026-12-02-local-ai-workbench-v1.md) 为准。

## 参考资料

- [Deep Agents：后端、组合路由与本地 Shell](https://docs.langchain.com/oss/javascript/deepagents/backends)
- [Deep Agents：子 Agent](https://docs.langchain.com/oss/javascript/deepagents/subagents)
- [LangGraph.js：持久化与检查点](https://docs.langchain.com/oss/javascript/langgraph/persistence)
- [LangGraph.js：中断与恢复](https://docs.langchain.com/oss/javascript/langgraph/interrupts)
- [LangGraph.js：故障处理与排空运行](https://docs.langchain.com/oss/javascript/langgraph/fault-tolerance)
