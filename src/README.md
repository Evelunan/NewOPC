# 源码结构

工作台的浏览器界面在 `web/`，本机服务在 `server/`，两端共用的接口数据类型在 `shared/`。

## 浏览器界面

| 位置 | 职责 |
| --- | --- |
| [web/main.tsx](web/main.tsx) | 挂载 React，根据地址打开项目列表或工作台。 |
| [web/projects/](web/projects/) | 项目列表、项目创建和文件夹选择入口。 |
| [web/workbench/](web/workbench/) | `Workbench.tsx` 组织轮次、布局和实时活动订阅。对话、方案、任务进度、预览和交付结果各有自己的组件。 |
| [web/api.ts](web/api.ts) | 封装浏览器发出的 HTTP 请求。 |
| [web/styles.css](web/styles.css) | 两个页面共用的样式与响应式布局。 |

## 本机服务

| 位置 | 职责 |
| --- | --- |
| [server/main.ts](server/main.ts)、[server/config.ts](server/config.ts) | 加载配置，创建数据库、模型和执行器并启动服务。 |
| [server/api.ts](server/api.ts) | 装配 Fastify 应用、通用安全钩子、错误处理和服务依赖，并挂载路由模块及前端静态文件。 |
| [server/routes/](server/routes/) | 按资源注册 system、projects、rounds、events 路由；`validation.ts` 提供活动游标解析。 |
| [server/projects/](server/projects/) | `store.ts` 保存项目和轮次，`proposals.ts` 管理方案版本与批准记录，`events.ts` 保存和发布活动。 |
| [server/workflow/](server/workflow/) | `chat.ts` 处理对话与方案生成，`approval.ts` 管理批准流程和检查点，`tasks.ts` 编排开发和测试。`control.ts` 负责暂停、恢复和修正，`delivery.ts` 汇总交付记录，`acceptance.ts` 负责验收与下一轮。 |
| [server/ai/](server/ai/) | `model.ts` 创建模型客户端，`agents.ts` 定义 Agent 角色及可用工具。 |
| [server/runtime/](server/runtime/) | `workspace.ts` 校验项目路径并复制模板，`runner.ts` 管理受控命令和子进程，`preview.ts` 管理本机预览，`folder-picker.ts` 调用 Windows 文件夹选择器。 |
| [server/db/](server/db/) | 打开 SQLite 数据库并应用迁移。 |
| [shared/types.ts](shared/types.ts) | 定义前后端共用的项目、轮次、方案、事件和交付类型。 |

## 开发入口

- 新增界面时，把页面专用组件放进对应页面目录。涉及接口时，从 `web/api.ts` 查找浏览器请求，在 `server/routes/` 对应资源模块注册服务端路由，并在 `shared/types.ts` 维护共用数据类型。
- 改动执行流程时，在 `server/workflow/` 找到对应步骤。涉及模型调用、文件、命令或预览时，进入 `server/ai/` 或 `server/runtime/`。修改存储结构时，从 `server/db/schema.ts` 入手。
- Vitest 测试与被测模块放在同一目录。Windows Edge 全流程在 [tests/e2e/](../tests/e2e/)，生成项目的固定模板在 [templates/fullstack/](../templates/fullstack/)。[仓库说明](../README.md)列出了启动和验证命令。
