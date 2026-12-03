# V1 任务 1 SDK 验证记录

- 验证日期：2026-12-03（Asia/Shanghai）
- Windows 运行环境：Node.js `24.22.3`，npm `11.19.1`
- SDK：`@langchain/openai` 1.8.6、`@langchain/langgraph` 1.7.7、`@langchain/langgraph-checkpoint-sqlite` 1.1.1、`deepagents` 1.17.1。完整依赖版本见仓库锁文件。

| 检查 | 本机结果 |
| --- | --- |
| SQLite 检查点 | 保存中断状态、重新打开数据库并恢复同一线程，通过 |
| ChatOpenAI，`gpt-6.2-sol` | 普通响应、流式响应、强制工具调用，通过 |
| 本地 Deep Agents SDK | 仅暴露固定子 Agent，`execute` 未出现在工具声明中；验证测试子 Agent 调用自定义工具及虚拟文件路由，通过 |
| 真实中转站 Deep Agents，`gpt-6.2-sol` | 测试子 Agent 调用自定义工具，主 Agent 把预期结果写入映射目录，通过 |

使用 `npm run sdk:probe -- --local-only` 运行本地部分，使用 `npm run sdk:probe` 加测当前环境配置的中转站。脚本只记录检查项、通过状态和错误类别，使用临时目录及合成任务。

旧配置 `gpt-6-luna` 的最小聊天请求与 SDK 请求均曾返回 HTTP 404。本次查询 `/models` 首次返回 HTTP 429，按指示等待 60 秒后返回 HTTP 200，列出的 8 个模型包括 `gpt-6.2-sol`。经用户指定，本机已切换到 `gpt-6.2-sol`。

Deep Agents 的工作台配置使用 provider 级 harness profile 关闭默认通用子 Agent，并排除 `execute`。文件工具组合使用 `CompositeBackend(new StateBackend(), routes)`，将 `/workspace/` 路由到启用虚拟模式的 `FilesystemBackend`。Windows 重解析点边界、长任务稳定性和完整浏览器验收由后续任务验证。
