# 工作台产品化改造实施计划

> 用户确认先改造工作台界面。生成项目骨架和通用任务能力排在之后。

**目标**是在新版界面中完成项目创建、方案批准、执行控制、预览与验收。

**架构**保留工作台 React/Vite 客户端及现有 Fastify API。使用原有项目、轮次和活动接口驱动项目列表与阶段界面。

**设计**延续 [V1 的行为约束](../../archive/v1/技术设计.md) 和[新版界面方向](../specs/2026-12-03-local-ai-task-workbench-design.md)。

## 工作台界面

- [x] 在 [`Workbench.test.tsx`](../../../src/web/workbench/Workbench.test.tsx) 验证方案标题和列表按 Markdown 渲染，模型返回的 HTML 按文本处理。
- [x] 改造[项目首页](../../../src/web/projects/ProjectList.tsx)、[工作台组件](../../../src/web/workbench/)和[样式](../../../src/web/styles.css)。项目首页保留创建表单和选目录流程。项目页突出当前阶段和操作，对话位置稳定，任务和详细记录随阶段展示。窄屏提供对话、进度与成果切换。
- [x] 跑单元测试、类型检查、构建和 Windows Edge 端到端流程。保存项目列表、方案批准、交付验收和窄屏截图，并核对键盘操作与横向溢出。
