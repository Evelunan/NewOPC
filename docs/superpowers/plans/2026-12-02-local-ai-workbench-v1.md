# Local AI Workbench V1 实施计划

> **供执行本计划的 Agent 使用：**按任务实施时，须使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans。各步骤使用复选框（`- [ ]`）跟踪。

**目标：**构建 Windows 本地工作台，把用户的想法和空文件夹转化为经过测试、可预览、可持久化的小型 Web 应用；设计方案须经用户明确批准，Agent 工作过程须可观察。

**架构：**由一个 TypeScript 本地服务负责 HTTP API、SQLite 数据库、LangGraph 工作流、Deep Agents 集成及受控子进程。React 浏览器客户端展示项目、对话、方案版本、任务、测试和预览。每轮开发使用独立的 Graph 线程；项目产物保存在用户选定的目录中。

**技术栈：**Node.js 24 LTS、TypeScript、npm、Fastify 5、React、Vite、SQLite（`better-sqlite3` 保存工作台记录，`@langchain/langgraph-checkpoint-sqlite` 保存 Graph 检查点）、LangGraph.js、Deep Agents JS、LangChain `ChatOpenAI`、Vitest、Playwright。生成的应用是单个项目，包含 React/Vite 前端、Fastify 后端、SQLite 业务数据及固定 npm 脚本。

**依据文档：**[技术设计](../specs/2026-12-02-local-ai-workbench-design.md)；[产品需求](../../产品需求文档.md)。

## 全局约束

- 使用 Windows 本地服务和浏览器界面；不要求 Docker Desktop，也不进行云端部署。
- 每个新项目由用户选择空目录，工作台全程显示该目录。
- 当前方案版本获批前，不生成项目代码，也不执行项目命令。
- 模型调用只在本地后端进行，使用 `.env` 中的 `BASE_URL`、`API_KEY` 和必填的 `MODEL_NAME`。密钥不得进入浏览器、子进程、项目文件、检查点或普通日志。
- 展示真实的任务状态、命令退出码、测试结果和已知问题；不得编造进度百分比或成功状态。
- 生成的代码和依赖脚本以工作台用户的 Windows 权限运行；首次运行前向用户说明。
- 工作台 API 绑定 `127.0.0.1`。拒绝来自其他来源的浏览器请求，变更类请求须携带每次启动生成的会话令牌；仅使用本地地址不足以防范恶意网页。
- 固定主、设计、开发、测试四种 Agent 角色。项目文件映射到 `/workspace/`；不得向 Agent 暴露不受限制的本地 Shell 工具。
- `.env` 保持未跟踪；任务 1 添加 `.env.example` 和 `.gitignore`。
- 每项任务须完整实现、运行指定测试，并且只提交该任务列出的文件，然后再继续。不得将密钥复制进测试夹具。

## 文件布局与接口约定

下列路径是规划路径；任务 1 将创建仓库结构。模块保持精简，测试紧邻其覆盖的行为。

| 路径 | 职责 |
| --- | --- |
| `src/server/config.ts` | 加载并校验仅供服务端使用的配置。 |
| `src/server/db/schema.ts`, `src/server/db/index.ts` | 工作台 SQLite 表结构与连接。 |
| `src/server/projects.ts`, `src/server/folder-picker.ts` | 原生文件夹选择、空目录校验，以及项目和轮次的创建与查询。 |
| `src/server/events.ts` | 持久化活动、任务、测试结果并推送事件。 |
| `src/server/proposals.ts` | 方案版本管理与批准校验。 |
| `src/server/model.ts` | 通过已配置的中转服务创建 `ChatOpenAI`。 |
| `src/server/agents.ts` | 固定的 Deep Agents 角色、后端路由和工具。 |
| `src/server/workflow.ts` | LangGraph 阶段图及线程、检查点生命周期。 |
| `src/server/runner.ts` | 受控的安装、构建、测试与预览操作。 |
| `src/server/preview.ts` | 预览进程归属和本机 URL。 |
| `src/server/api.ts`, `src/server/main.ts` | Fastify 路由、SSE 事件流与启动入口。 |
| `src/web/` | 项目列表和工作台 React 界面。 |
| `templates/fullstack/` | 唯一的预置应用技术栈、锁文件和脚本。 |
| `tests/e2e/` | 使用临时工作台数据库及项目目录的浏览器流程测试。 |

`src/shared/types.ts` 中的通用领域类型：

```ts
type Stage = "clarifying" | "awaiting_approval" | "planning" | "developing" |
  "testing" | "awaiting_acceptance" | "complete";
type RunState = "active" | "pausing" | "paused" | "needs_user";
type TestStatus = "passed" | "failed" | "skipped" | "not_run" | "unknown";
type CommandStatus = "succeeded" | "failed" | "timed_out" | "cancelled" | "unknown";
type Operation = "install" | "build" | "test" | "preview";
type Project = { id: string; name: string; root: string; createdAt: string };
type Round = { id: string; projectId: string; threadId: string; stage: Stage;
  runState: RunState; proposalVersion: number; approvedVersion: number | null };
type Proposal = { roundId: string; version: number; markdown: string; createdAt: string };
type Decision = { kind: "approve"; version: number } | { kind: "revise"; feedback: string };
type ActivityEvent = { id: number; roundId: string; kind: string;
  payload: Record<string, unknown>; createdAt: string };
type TestResult = { name: string; status: TestStatus; reason?: string; runId?: string };
type CommandResult = { runId: string; operation: Operation; startedAt: string;
  endedAt: string | null; exitCode: number | null; outcome: CommandStatus;
  outputRef: string };
type DeliverySummary = { changedFiles: string[]; commands: CommandResult[];
  tests: TestResult[]; knownIssues: string[]; previewReady: boolean };
type AgentContext = { roundId: string; projectRoot: string; approvedVersion: number | null };
type AgentHandle = { invoke(input: { taskId: string; instruction: string }):
  Promise<{ summary: string; artifactPaths: string[] }> };
type AgentSet = { main: AgentHandle; design: AgentHandle;
  development: AgentHandle; test: AgentHandle };
```

所有变更类 API 请求均须包含项目 ID 或轮次 ID。API 错误采用 `{ code: string, message: string }`，其中 `message` 应让非程序员也能理解。事件 ID 是单调递增的整数，浏览器可通过 `Last-Event-ID` 重新连接 SSE。

## 里程碑 1：可运行的工作台与项目记录

### 任务 1：运行环境、SDK 接口验证与服务端骨架

**文件：**新建 `.gitignore`、`.env.example`、`package.json`、`package-lock.json`、`tsconfig.json`、`vite.config.ts`、`vitest.config.ts`、`src/server/config.ts`、`src/server/main.ts`、`src/server/api.ts`、`src/server/config.test.ts`、`src/web/index.html`、`src/web/main.tsx`、`scripts/sdk-probe.ts`。

**接口：**`loadConfig(env: NodeJS.ProcessEnv): ServerConfig`；`buildApi(deps: ApiDependencies): FastifyInstance`。`ServerConfig` 包含 `baseUrl`、`apiKey`、`modelName`、`dataDir` 和 `port`。

```ts
expect(loadConfig({ BASE_URL: "https://relay.example/v1", API_KEY: "secret", MODEL_NAME: "model", PORT: "0" }).modelName).toBe("model");
expect(() => loadConfig({ BASE_URL: "https://relay.example/v1", API_KEY: "secret" })).toThrow("MODEL_NAME");
```

- [x] **步骤 1：修复包管理器的前置环境。**运行 `node --version` 和 `npm --version`。目前这台电脑报告 Node `v24.22.3`，但 NVM 以 `NVM4306` 阻止 `npm`；安装依赖前，使用其支持的命令修复受信任的 NVM/npm 安装，或重新安装 Node 24。不得直接调用未经信任的委托脚本来绕过信任检查。确认 `npm --version` 返回版本号。
- [x] **步骤 2：先编写失败的配置测试。**断言 `loadConfig({ BASE_URL: "https://relay.example/v1", API_KEY: "secret", MODEL_NAME: "model", PORT: "0" })` 能正确解析；缺少任何必需的模型配置时，错误只指出缺失的变量。断言序列化后的公开配置不包含 `apiKey`。
- [x] **步骤 3：运行 `npm test -- src/server/config.test.ts`，预期测试失败。**在本任务中加入脚本（`dev`、`build`、`test`、`test:e2e`、`typecheck`、`sdk:probe`）和依赖。任何提交前，先将 `.env` 和数据目录加入 `.gitignore`。
- [x] **步骤 4：实现 `loadConfig`、最小 Fastify 健康检查路由和 React 空壳界面。**绑定 `127.0.0.1`；`GET /api/health` 返回 `{ ok: true }`；拒绝其他来源及未认证的变更类请求。配置出错时停止启动，并在本地控制台显示用户可理解的信息。`scripts/sdk-probe.ts` 使用 `baseURL`、`apiKey`、`model` 实例化 `ChatOpenAI`，验证普通响应、流式响应、一次工具调用；验证 SQLite 检查点支持本地 Graph 中断与恢复；验证 Deep Agents 固定子 Agent、`CompositeBackend` + `FilesystemBackend({ virtualMode: true })` 以及自定义工具注册。只输出通过/失败及错误类别，不输出响应正文或密钥。
- [x] **步骤 5：依次运行 `npm test`、`npm run typecheck`、`npm run build`，再显式设置 `MODEL_NAME` 运行 `npm run sdk:probe`。**如果计划采用的 SDK 构造函数或选项不受支持，须在任务 4 前更新集成接口约定和本计划；不得悄悄改用自建 Agent 基础设施。将依赖版本记录在锁文件中，并把探测结果写入 `docs/integration-notes.md`。
- [x] **步骤 6：提交骨架、锁文件、探测脚本和记录。**本任务应独立交付：本地健康检查端点和浏览器空壳可以启动，SDK 集成边界已经验证。

### 任务 2：持久化创建项目与轮次

**文件：**新建 `src/shared/types.ts`、`src/server/db/schema.ts`、`src/server/db/index.ts`、`src/server/projects.ts`、`src/server/folder-picker.ts`、`src/server/projects.test.ts`；修改 `src/server/api.ts`。

**接口：**`createProject(input: { name: string; root: string; idea: string }): Promise<{ project: Project; round: Round }>`；`listProjects(): Project[]`；`getProject(id: string): Project | null`。SQLite 保存规范化的绝对根目录路径，不保存 API Key。

```ts
await expect(createProject({ name: "Notes", root: nonemptyDir, idea: "A notes app" }))
  .rejects.toMatchObject({ code: "DIRECTORY_NOT_EMPTY" });
expect(await readdir(nonemptyDir)).toEqual(["existing.txt"]);
```

- [x] **步骤 1：使用临时目录编写测试。**空目录成功；含一个文件的目录以 `DIRECTORY_NOT_EMPTY` 失败且内容保持不变；目录不存在、路径指向文件或目录已绑定其他项目时失败；重新打开数据库后，项目和轮次记录仍在。模拟文件夹选择器，断言取消选择不会创建项目。
- [x] **步骤 2：运行 `npm test -- src/server/projects.test.ts`，预期测试失败。**定义初始表结构，包含 `projects`、`rounds` 和迁移版本表。
- [x] **步骤 3：实现路径校验，并以单个事务创建项目和首轮。**插入前再次检查目录为空；不在所选目录中创建应用文件。添加 `POST /api/projects`、`GET /api/projects`、`GET /api/projects/:id` 和 `GET /api/projects/:id/rounds`。添加 `POST /api/folders/select`：仅由已认证的本地 UI 请求触发，通过 STA 模式下的 Windows PowerShell `FolderBrowserDialog` 选择文件夹；返回所选绝对路径或取消结果。创建项目时再次校验该路径。
- [x] **步骤 4：运行本任务测试、类型检查和构建。**通过 API 手动验证非空目录被拒绝。提交本任务文件。

### 任务 3：真实活动日志与浏览器项目界面骨架

**文件：**新建 `src/server/events.ts`、`src/server/events.test.ts`、`src/web/api.ts`、`src/web/ProjectList.tsx`、`src/web/Workbench.tsx`；修改 `src/server/api.ts`、`src/web/main.tsx`。

**接口：**`appendEvent(roundId: string, kind: string, payload: unknown): ActivityEvent`；`listEvents(roundId: string, afterId?: number): ActivityEvent[]`。`GET /api/rounds/:id/events` 返回已保存事件；`GET /api/rounds/:id/stream` 使用同一日志发送带 ID 的 SSE 事件。

```ts
const first = appendEvent(roundId, "task_started", { role: "development" });
const second = appendEvent(roundId, "task_finished", { role: "development" });
expect(listEvents(roundId, first.id).map(event => event.id)).toEqual([second.id]);
```

- [x] **步骤 1：测试事件追加顺序、重启后的持久性，以及 `Last-Event-ID` 之后的 SSE 重放。**事件先保存再广播；重新连接时，每条后续事件恰好返回一次。
- [x] **步骤 2：运行本任务测试，确认尚未实现时会失败。**添加事件表，字段包括 ID、轮次 ID、类型、JSON 载荷和时间；实现追加、查询和 SSE。
- [x] **步骤 3：加入项目列表、空目录表单和工作台界面骨架。**显示目录、阶段和最近活动；显示配置错误时不得呈现密钥。提供连接 `POST /api/folders/select` 的“选择文件夹”按钮，显示选中路径，同时保留供用户手动输入的路径字段。清楚展示空目录校验结果。
- [x] **步骤 4：运行 `npm test`、类型检查和构建；在浏览器中验证 SSE 重连。**提交本任务。

## 里程碑 2：方案批准与 Agent 执行

### 任务 4：方案版本管理与强制批准关卡

**文件：**新建 `src/server/proposals.ts`、`src/server/proposals.test.ts`、`src/server/workflow.ts`、`src/server/workflow.test.ts`；修改数据库表结构和 `src/server/api.ts`。

**接口：**`saveProposal(roundId: string, markdown: string): Proposal`；`approveProposal(roundId: string, version: number): Round`；`assertApproved(roundId: string, version: number): void`；`resumeRound(roundId: string, decision: Decision): Promise<void>`。

```ts
const first = saveProposal(roundId, "Version one");
approveProposal(roundId, first.version);
const second = saveProposal(roundId, "Version two");
expect(() => assertApproved(roundId, second.version)).toThrow("APPROVAL_REQUIRED");
```

- [x] **步骤 1：测试版本 1 的批准、拒绝过期版本、修改后批准失效，以及批准前禁止开发和调用相关工具。**测试带检查点的 `interrupt()` 在重启后仍返回同一轮次。
- [x] **步骤 2：运行本任务测试，确认尚未实现时会失败。**添加 `proposals` 和 `approvals` 表；为每轮设置稳定的 Graph `thread_id`，并持久化所选方案版本。
- [x] **步骤 3：实现 Graph 阶段 `clarifying → awaiting_approval → planning`。**批准节点在中断前不写入项目文件。`POST /api/rounds/:id/proposals/:version/approve` 在事务中比较版本；修改方案会生成新版本并清除已有批准。进入开发阶段及每个可写入项目的工具边界都调用 `assertApproved`。
- [x] **步骤 4：运行本任务测试、类型检查和构建。**检查所选项目目录，确认澄清与批准期间一直为空。提交本任务。

### 任务 5：模型、设计 Agent 与固定角色

任务 1 接口修订：Deep Agents 1.17.1 使用 provider 级 harness profile 禁用默认子 Agent 及 `execute`；单模型 profile 在本机 `ChatOpenAI` 实例上未生效。任务 1 提供 `sdk:probe -- --local-only` 检查本地 SDK 行为，完整 `sdk:probe` 还须使用当前中转站验证。后者受阻时保留发布门槛。

**文件：**新建 `src/server/model.ts`、`src/server/agents.ts`、`src/server/agents.test.ts`、`src/server/chat.ts`、`src/server/chat.test.ts`；修改工作流和 API。

**接口：**`createModel(config: ServerConfig): ChatOpenAI`；`createAgents(context: AgentContext): AgentSet`；`sendUserMessage(roundId: string, text: string): Promise<void>`。`AgentSet` 只向 UI 暴露 `main`、`design`、`development`、`test` 四个角色标签。

```ts
await sendUserMessage(roundId, "I want a notes app");
expect(listEvents(roundId).some(event => event.kind === "assistant_message")).toBe(true);
expect(listEvents(roundId).filter(event => event.kind === "agent_status")
  .every(event => ["main", "design", "development", "test"].includes(String(event.payload.role)))).toBe(true);
```

- [x] **步骤 1：使用假模型编写测试。**一句话想法应引出澄清回复；获取足够回答后生成带版本号的方案。Agent 状态事件包含角色、任务、状态和结果。模型出错时进入 `needs_user` 并给出可操作的信息，不得虚构方案。
- [x] **步骤 2：运行本任务测试，确认尚未实现时会失败。**通过中转服务集成 `ChatOpenAI`，创建固定的 Deep Agents 角色。仅使用任务 1 已验证的 SDK 能力；若 Deep Agents 默认创建通用子 Agent，应明确禁用或映射它，避免 UI 中出现原因不明的第五个角色。
- [x] **步骤 3：添加 `POST /api/rounds/:id/messages`、对话持久化和 `GET /api/rounds/:id/messages`。**后端会向配置的中转服务发送任务所需的项目上下文；首次提交前在 UI 中说明这一点。凭据仅保留在后端。
- [x] **步骤 4：运行测试，并使用临时项目按需执行真实中转服务冒烟测试。**检查 HTTP 响应、事件、数据库导出和项目目录中均无 API Key。提交本任务。

### 任务 6：固定的生成应用模板与受控命令执行器

**文件：**新建 `templates/fullstack/`（React/Vite 前端、Fastify API、SQLite 数据、示例 CRUD、Vitest 测试、锁文件）、`src/server/runner.ts`、`src/server/runner.test.ts`；修改 `src/server/agents.ts`。

**接口：**`runOperation(roundId: string, operation: Operation): Promise<CommandResult>`；`stopOperation(runId: string): Promise<void>`。`CommandResult` 包含 `runId`、操作、起止时间、退出码、结果和有长度限制的输出引用。所有方法均不得接收 Agent 传入的任意命令字符串。

```ts
await expect(runOperation(roundId, "powershell -Command Remove-Item" as Operation))
  .rejects.toMatchObject({ code: "OPERATION_NOT_ALLOWED" });
await expect(runOperation(unapprovedRoundId, "test"))
  .rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
```

- [x] **步骤 1：测试拒绝未知操作、错误的项目根目录和缺少批准的请求。**测试超时进程及其子进程会停止，中断的工作记为 `unknown`，显示用输出会截断，子进程环境中没有 `API_KEY`。
- [x] **步骤 2：运行本任务测试，确认尚未实现时会失败。**创建唯一模板：Vite 构建 React 静态资源；单个本机 Fastify 进程提供这些资源和 JSON CRUD API；SQLite 保存示例记录。提供 `npm run build`、`npm test`、`npm run preview` 脚本及已提交的锁文件；使用 `npm ci` 安装。Agent 编辑前，先将模板复制进已获批的空项目。执行器将各操作映射到固定 argv 参数数组，以绑定的项目为 `cwd`，传入明确的最小环境变量集合，记录运行 ID，并将命令状态写入 SQLite。
- [x] **步骤 3：只向开发和测试 Agent 提供受控操作工具。**验证 Deep Agents 内置的不受限 Shell 不存在。项目文件访问经 `CompositeBackend` 路由到 `/workspace/`，其中 `FilesystemBackend` 使用虚拟模式；内部临时文件留在 `StateBackend`。验证 Windows 符号链接和目录联接点行为，并在工作台边界拒绝不安全路径。
- [x] **步骤 4：运行执行器测试，并在一次性目录中安装、构建、测试模板。**确认重启其 API 后数据仍在。提交本任务。

### 任务 7：开发、测试、修复与如实报告结果

**文件：**新建 `src/server/tasks.ts`、`src/server/tasks.test.ts`、`src/server/delivery.ts`、`src/server/delivery.test.ts`；修改工作流、Agent、事件和 API。

**接口：**`startDevelopment(roundId: string): Promise<void>`；`recordTest(roundId: string, result: TestResult): void`；`getDelivery(roundId: string): DeliverySummary`。`DeliverySummary` 包含变更文件、已执行命令、按状态列出的测试、未解决问题和预览就绪状态。

```ts
recordTest(roundId, { name: "unit suite", status: "not_run", reason: "install failed" });
expect(getDelivery(roundId).tests).toContainEqual(expect.objectContaining({ status: "not_run" }));
expect(getDelivery(roundId).tests).not.toContainEqual(expect.objectContaining({ status: "passed" }));
```

- [x] **步骤 1：模拟成功与失败路径并编写测试。**批准后进入规划和开发；记录每个命令的结果；测试失败时创建次数受限的修复任务；未解决的失败进入 `needs_user`，或带明确已知问题进入 `awaiting_acceptance`，绝不标为 `passed`。未运行的测试标为 `not_run`。
- [x] **步骤 2：运行本任务测试，确认尚未实现时会失败。**将开发 Agent、测试 Agent、任务记录和执行器接入 `planning → developing → testing ↔ repair → awaiting_acceptance`。同一失败测试特征最多修复两次，并在结果中显示上限。
- [x] **步骤 3：通过任务前后的真实项目目录快照记录文件变化。**展示变更路径与摘要；原始命令输出可按运行 ID 查询，避免塞满 Graph 状态或 SSE。只有预览命令成功且经过验证，才标记预览就绪。
- [x] **步骤 4：运行测试、类型检查，并在一次性目录中通过真实中转服务端到端生成一个简单笔记应用。**检查生成应用的 CRUD 持久化和测试输出。提交本任务。

## 里程碑 3：过程控制、预览与交付

### 任务 8：暂停、继续、修正与重启恢复

实测接口为 `agent.graph.invoke(state, { control })`。编译图接收 `RunControl`，在当前图边界排空。审批线程与工作台轮次保持一致，恢复时先核查命令和文件状态。

**文件：**新建 `src/server/control.ts`、`src/server/control.test.ts`；修改工作流、执行器、事件和 API。

**接口：**`requestPause(roundId: string): Promise<void>`；`resumePaused(roundId: string): Promise<void>`；`submitCorrection(roundId: string, text: string): Promise<void>`；`reconcileAtStartup(): Promise<void>`。

```ts
const pauseFinished = requestPause(roundId);
expect(getRound(roundId).runState).toBe("pausing");
await pauseFinished;
expect(getRound(roundId).runState).toBe("paused");
```

- [x] **步骤 1：测试 Agent 工作期间和子进程命令运行期间的暂停。**只有到达安全边界后，状态才从 `active → pausing → paused`。取消的命令在核查前记为 `unknown`；重启时发现未结束的运行并如实报告，不宣称成功。改变范围的修正使批准失效，并返回 `awaiting_approval`。
- [x] **步骤 2：运行本任务测试，确认尚未实现时会失败。**使用任务 1 已验证的 LangGraph 排空/取消接口。立即持久化修正事件；必要时停止归工作台管理的进程树；启动时核对命令和预览记录；检查未知结果后恢复同一线程。
- [x] **步骤 3：添加暂停、继续和修正的 API 路由，重复请求须幂等。**若命令仍在停止，返回明确状态。运行本任务测试及重启集成测试，然后提交。

### 任务 9：浏览器工作台、批准与预览

**文件：**扩展 `src/web/Workbench.tsx`；新建 `src/web/Chat.tsx`、`src/web/Proposal.tsx`、`src/web/TaskBoard.tsx`、`src/web/Results.tsx`、`src/web/Preview.tsx`、`src/web/Workbench.test.tsx`；新建 `src/server/preview.ts` 及其测试。

**接口：**UI 使用项目、轮次、消息、事件、方案和交付结果 API。`startPreview(roundId: string): Promise<{ url: string }>` 启动或复用一个由工作台管理、绑定 `127.0.0.1` 的进程。`Preview` 接收 `{ ready: boolean; url: string | null }`。

```ts
const { rerender } = render(<Preview ready={false} url={null} />);
expect(screen.queryByRole("link", { name: "Open preview" })).toBeNull();
rerender(<Preview ready={true} url="http://127.0.0.1:4317" />);
expect(screen.getByRole("link", { name: "Open preview" })).toHaveAttribute("href", "http://127.0.0.1:4317");
```

- [x] **步骤 1：编写 UI 测试。**方案显示版本并要求明确批准；修改后旧版批准操作消失；Agent 卡片显示角色、当前任务、状态和阻塞原因；失败与未运行的测试分别显示；暂停时先显示 `pausing` 再显示 `paused`；只有预览健康检查成功后才显示预览链接。
- [x] **步骤 2：运行 UI 测试，确认尚未实现时会失败。**实现对话、方案、任务、结果和预览面板。通过事件 ID 重连，页面刷新后仍能看到历史记录。首次运行前清楚说明模型上下文会传送至中转服务，以及代码会在本机执行。
- [x] **步骤 3：实现预览管理器。**分配本地端口，使用固定预览操作启动生成的应用，验证健康状态，提供本机 URL，并按请求停止归工作台管理的进程。持久化进程归属元数据，重启时核对过期的预览状态。
- [x] **步骤 4：运行 UI、API 和预览测试；手动验证键盘导航及完整浏览器流程。**提交本任务。

### 任务 10：验收、迭代与 Windows 启动

**文件：**新建 `src/server/acceptance.ts`、`src/server/acceptance.test.ts`、`tests/e2e/project-flow.spec.ts`、`scripts/start-windows.ps1`、`README.md`；修改 API 和项目列表。

**接口：**`acceptRound(roundId: string): Round`；`startNextRound(projectId: string, idea: string): Round`。新轮次使用新的 `thread_id`，引用此前获批的文档及现有项目文件；再次写入前必须重新批准新方案。

```ts
const firstThreadId = getRound(firstRoundId).threadId;
acceptRound(firstRoundId);
const next = startNextRound(projectId, "Add tags to notes");
expect(next.threadId).not.toBe(firstThreadId);
expect(next.approvedVersion).toBeNull();
```

- [x] **步骤 1：测试只有处于 `awaiting_acceptance` 才能验收，以及在同一项目中创建新轮次。**新轮次不得继承上一轮的批准；此前的产物和测试结果仍可查看。
- [x] **步骤 2：运行本任务测试，确认尚未实现时会失败。**添加验收与迭代的路由和 UI 操作；编写 Windows 启动脚本，检查 Node 24、已安装依赖和 `.env` 变量，启动本地服务并打开浏览器。脚本保留在仓库内；V1 不制作系统级安装程序。
- [x] **步骤 3：在临时目录中运行 Playwright 验收流程：**创建项目；拒绝非空目录；对话并修改方案；确认批准前没有项目文件；批准并生成；查看任务、测试和预览；暂停并继续；验收；开始新一轮。CI 使用结果确定的假模型，另行按需执行一次真实中转服务冒烟测试。
- [x] **步骤 4：运行 `npm test`、`npm run typecheck`、`npm run build`、`npm run test:e2e`。**检查日志、HTTP 响应、检查点和生成文件中是否出现配置的密钥。在 README 中写明准确的 Windows 启动与恢复步骤。提交本任务。

## 需求覆盖与发布门槛

| 产品需求 | 实现任务 |
| --- | --- |
| FR-01–04：项目与目录 | 任务 2–3 |
| FR-05–08：模型配置与告知 | 任务 1、5、9–10 |
| FR-09–12：需求澄清与批准 | 任务 4–5、9 |
| FR-13–16：角色与可见任务 | 任务 3、5、7、9 |
| FR-17–21：开发、测试与预览 | 任务 6–7、9 |
| FR-22–26：修正、暂停、验收与迭代 | 任务 8–10 |

只有使用一次性项目和真实中转服务在 Windows 上跑通完整浏览器流程，并证明重启后数据持久、批准前未写入项目、失败如实报告且密钥没有泄露，才能发布。如果 SDK 探测否定了预设的 Deep Agents/LangGraph 组合方式，须在开发前修订设计与本计划。
