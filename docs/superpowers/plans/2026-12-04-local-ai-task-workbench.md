# 通用本地 AI 多 Agent 工作台实施计划

> 执行时使用 superpowers:executing-plans，按任务核对复选框与验证证据。写入归属与提交节奏见[仓库协作规范](../../协作规范.md)。

**目标**　将已确认的设计落地为从自然语言目标、Agent 协作、方案批准到可追溯交付的本地工作台。

**架构**　保留单一 npm 包和 `web / server / shared` 边界。通用任务沿用项目、轮次和事件流，以追加的 SQLite 记录关联结构化方案、子任务、输入快照和证据。应用层负责调度与授权，沿用现有模型与 Agent 接入。

**技术栈**　Node 24、TypeScript、Fastify、React/Vite、SQLite、LangGraph、Deep Agents、Vitest 和 Playwright。

**设计基线**　`469cadd`，[本地 AI 任务工作台设计](../specs/2026-12-03-local-ai-task-workbench-design.md)。

## 全局约束

- 主 Agent 可直接答复，或按目标委派一个或多个专业 Agent。两个专业 Agent 只用于验证交接的用例。资料整理、已有项目改造和新建 Web 应用是验收样例。
- 批准绑定当前方案版本。工具权限取已批准方案、Agent 能力和子任务需求的交集。服务端执行权限检查。
- 首期提供可扩展的内置 Agent 注册接口。在线检索、OCR、Office 文件处理、无范围限制的命令、外部发布、用户自定义 Agent 和可视化流程编辑留待后续。
- SQLite 只追加迁移。保留 V1 入口、旧数据、固定模板、预览和下一轮。测试使用临时目录和合成材料。模型凭据由服务端持有，不进入 Agent 上下文、日志或项目进程。
- 每项代码任务先运行验证用例，再实现并复跑。验证通过后运行 `git diff --check`，审阅仅包含本任务文件的暂存差异，在[实施状态](../../实施状态.md)记录命令、结果、剩余项和写入者，再完成单次任务提交。
- `npm test -- <路径>` 可等价用 `node node_modules/vitest/vitest.mjs run <路径>`。全量验证顺序为 `npm test`、`npm run typecheck`、`npm run build`、`npm run test:e2e`。NVM 拒绝 npm 时使用仓库已记录的 Node 直调命令。

## 阶段与产物

| 阶段 | 产物 | 验收入口 |
| --- | --- | --- |
| 任务 1–2 | 任务存储、方案审批、内置能力目录、按需调度 | 使用确定性 Agent 跑通 API，从目标到交付 |
| 任务 3–4 | 本地工具、恢复、成果与验证证据 | 验证文件边界、批准失效与中断续行 |
| 任务 5 | 新首页、协作工作区、独立交付页和模型诊断 | 用 Edge 操作完整流程 |
| 任务 6 | 发布验证记录和 V1 回归 | 真实模型样例、旧数据库和浏览器验收 |

## 任务 1　通用任务与方案审批

**文件**　新增 `src/shared/task.ts`、`src/server/projects/task-store.ts`、`src/server/projects/task-store.test.ts`、`src/server/workflow/task-plan.ts`、`src/server/routes/tasks.ts`、`src/server/routes/tasks.test.ts`。修改数据库迁移、API 与服务启动、项目和事件存储、V1 轮次路由与验收恢复查询。V1 项目路由通过现有存储与验收服务使用隔离后的查询。

**接口**　`POST /api/tasks` 接收 `{ goal: string; workspace?: string }`，返回 `201 { projectId, roundId }`。`GET /api/tasks` 返回历史摘要，`GET /api/tasks/:roundId` 返回轮次详情。`POST /api/tasks/:roundId/messages` 接收 `{ text: string }`，触发主 Agent 规划，首条消息可以使用建档时的目标。首页先建档，再添加用户确认的输入，最后触发规划。`POST /api/tasks/:roundId/proposals/:version/approve` 批准当前版本。复用现有按 roundId 读取的事件和 SSE。

```ts
type TaskGrant = {
  inputIds: string[]
  readPaths: string[]
  writePaths: string[]
  operations: Operation[]
}
type TaskStep = {
  id: string
  agentId: string
  objective: string
  dependsOn: string[]
  expectedOutputs: string[]
  grant: TaskGrant
}
type TaskPlan = {
  markdown: string
  steps: TaskStep[]
  checks: { id: string; label: string; stepId?: string }[]
}
type PlanningResult =
  | { kind: 'reply' | 'clarify'; text: string }
  | { kind: 'plan'; text: string; plan: TaskPlan }
```

- [x] 编写 API 和存储测试。无目录的目标创建成功，两次创建生成独立轮次。关联非空工作区时文件内容字节不变。替身规划器修订 v1 为 v2 后，批准 v1 返回 409；重复批准 v2 复用同一执行身份。无令牌的写请求返回 403。通用入口与 V1 专用执行入口互相拒绝对方轮次。
- [x] 运行 `npm test -- src/server/routes/tasks.test.ts src/server/projects/task-store.test.ts`，确认缺少接口或行为时的预期失败。
- [x] 追加通用轮次记录，事务内创建现有 project/round 与扩展记录。无目录时使用工作台管理的独立存储。有目录时沿用目录解析和唯一绑定规则，允许非空目录，已绑定的目录复用项目。按轮次区分两套流程，V1 列表与下一轮入口只处理 V1 轮次，通用历史只显示通用轮次，事件接口供两者读取。结构化方案以 `(roundId, version)` 绑定同版 Markdown。在同一事务校验当前版本并写入批准和可调度记录。校验步骤 ID 唯一、依赖存在且无环、预计成果可识别、验收项关联合法。
- [x] 复跑任务测试、`src/server/projects/store.test.ts`、`src/server/workflow/approval.test.ts` 和 `npm run typecheck`。预期批准前没有可执行记录。
- [x] 用户确认后提交 `feat: 持久化通用任务与方案版本`。

## 任务 2　按需委派与最小交付

**文件**　新增 `src/server/ai/task-agents.ts`、`src/server/workflow/task-orchestrator.ts`、`src/server/workflow/task-orchestrator.test.ts`。修改任务 1 的计划、存储、数据库和路由文件及 `src/server/main.ts`。

**接口**　`createTaskOrchestrator(db, { agents, summarize })` 提供 `runApproved(roundId: string, version: number): Promise<void>`。规划器仍由任务路由调用并返回任务 1 的 `PlanningResult`。`agents` 按 ID 查找内置 Agent，运行接口使用以下契约。`handoff` 由服务端从已落库的依赖成果构造。任务详情新增 `steps` 和 `delivery`。本阶段同一轮次逐步执行，文本成果和未完成事项先落库，主 Agent 摘要生成后补入交付记录。

```ts
type StepResult = { summary: string; outputs: { title: string; text: string }[] }
type AgentRunInput = {
  roundId: string
  version: number
  step: TaskStep
  handoff: readonly StepResult[]
  signal: AbortSignal
}
type BuiltinAgent = {
  id: string
  label: string
  tools: readonly string[]
  run(input: AgentRunInput): Promise<StepResult>
}
```

- [x] 编写确定性用例。主 Agent 直接回答时无委派。单子任务只调用指定 Agent。交接用例将分析 Agent 的持久化输出交给核对 Agent。另测未知 Agent、未批准调用、重复并发调度和单个失败后的依赖阻塞。
- [x] 运行 `npm test -- src/server/workflow/task-orchestrator.test.ts src/server/routes/tasks.test.ts` 的等价 Vitest 直调命令，确认预期失败。
- [x] 登记分析、归纳、编辑与验证职责，输入输出使用统一契约，工具列表为空。复用已有模型工厂，后端校验结构化结果。以 `(roundId, version, stepId)` 持久化并原子领取子任务，由批准接口在事务提交后启动调度。依赖完成后逐步领取，记录委派、交接、完成、失败和阻塞。主 Agent 汇总成果和未完成事项，通过任务详情返回。
- [x] 复跑任务测试和 `npm run typecheck`。第二个 Agent 读取第一个 Agent 的已保存结果，重复调度只领取一次。
- [x] 用户授权自审后提交 `feat: 跑通按需委派与成果交接`。

## 任务 3　输入快照、工作区与受控工具

**文件**　新增 `src/server/runtime/task-context.ts`、`src/server/runtime/task-tools.ts`、`src/server/runtime/task-tools.test.ts`。修改 `src/server/runtime/workspace.ts`、`src/server/runtime/runner.ts`、`src/server/ai/task-agents.ts`、`src/server/workflow/task-orchestrator.ts`、`src/server/routes/tasks.ts` 和 `src/server/db/schema.ts`。

**接口**　`POST /api/tasks/:roundId/inputs` 接收用户选定的 UTF-8 Markdown 或纯文本字节 `{ name, contentBase64, relativePath? }`，返回 `{ id, name, snapshotHash }`。服务端校验大小、编码与类型，`relativePath` 只作为来源标识。文件夹选择支持先列出可纳入的材料，再按用户确认的文件清单导入。`DELETE /api/tasks/:roundId/inputs/:inputId` 移除当前上下文，历史版本仍可引用原快照。服务端为每次 Agent 运行绑定 `(roundId, version, stepId, attemptId)`，从已批准方案取对应 `TaskGrant`。

- [ ] 编写失败测试。修改输入原件后旧版来源片段仍可按行追溯。其他轮次的输入、工作区外路径和经符号链接或联接点解析到范围外的路径被拒。同一目录树的重叠写入串行，路径大小写别名算同一资源。验证同一子任务能连续两次依授权写入同一文件，随后注入外部改动，下一次写入报告冲突且保留该改动。验证输入替换与排队中的写入交错时旧授权失效。未批准或脚本缺失时不启动命令。
- [ ] 运行 `npm test -- src/server/runtime/task-tools.test.ts src/server/routes/tasks.test.ts`，确认预期失败。
- [ ] 保存不可变的文件字节、哈希、显示名与来源位置。用户选择文件夹时可授权读取其中的受支持文本，先展示选定范围，再保存被纳入任务的文件快照。模型读取材料前由用户确认用途、可用范围和模型服务。规划阶段仅可使用这次确认的主 Agent 输入，执行阶段再按方案批准向各专业 Agent 提供所需快照。用户更改输入时，在更新输入的同一事务撤销当前执行授权，保留原快照与历史版本。
- [ ] 记录绑定目录及包含用户已有改动的原始文件基线，保留每个版本的批准快照和执行中的预期文件状态。同一工作区的读写冲突按规范化路径管理。写入或启动受控命令前，在资源锁内核对最新批准、运行身份、子任务权限、解析路径和预期文件状态。已确认的授权写入只推进受影响路径的预期哈希，交付差异仍与原始基线对照。中断后先核对落盘结果再恢复，发现不一致则暂停并定位冲突。命令可能涉及整个工作区时按工作区写入资源串行，界面说明操作脚本及影响范围。沿用 runner 的受控 npm 操作，检查锁文件与所需脚本，记录实际命令结果。读取工具独立检查范围与运行身份。
- [ ] 复跑任务测试、`src/server/runtime/runner.test.ts` 和 `npm run typecheck`。在一次性项目核对批准前后差异、失败退出码和输入哈希。提交 `feat: 管理任务输入与受控本地工具`。

## 任务 4　暂停、恢复与证据交付

**文件**　新增 `src/server/workflow/task-control.ts`、`src/server/workflow/task-control.test.ts`、`src/server/workflow/task-delivery.ts`、`src/server/workflow/task-delivery.test.ts`。修改 `src/server/db/schema.ts`、`src/server/projects/task-store.ts`、`src/server/workflow/task-orchestrator.ts`、`src/server/routes/tasks.ts` 和 `src/server/api.ts`。

**接口**　`POST /api/tasks/:roundId/{pause,resume,corrections,accept,next}` 处理暂停、继续、修正、验收和后续轮次。修正输入 `{ text: string }`，下一轮输入 `{ goal: string }`。`GET /api/tasks/:roundId/delivery` 返回成果与证据，`GET /api/tasks/:roundId/artifacts/:artifactId` 提供该轮成果预览或下载。

- [ ] 编写失败测试。交接后暂停并重开数据库，完成步骤的调用数仍为 1，后续 Agent 接到原成果。命令结果不明时显示待核查。扩权修订后旧版本工具请求失败，迟到结果不能解锁依赖或进入新版本交付。仅构建通过时，未运行的测试项显示「未验证」。其他轮次不能读取该轮成果。
- [ ] 运行 `npm test -- src/server/workflow/task-control.test.ts src/server/workflow/task-delivery.test.ts`，确认预期失败。
- [ ] 暂停时停止领取新工作，在安全边界落盘检查点后显示「已暂停」。用户改变目标、输入、授权或验收范围时，在创建新方案前撤销当前执行授权，停止旧版本领取和工具操作。用现有执行控制能力排空在途操作，记录已产生的副作用，身份或结果不明的命令进入待核查。按运行身份和版本校验结果提交，旧运行的迟到结果只进入历史记录。启动先核对任务、文件和命令状态，再按保存的依赖继续。重试前核对上次的文件和命令状态，完成的工作不重复执行。引用旧成果前校验原输入、授权与依赖仍可复用。
- [ ] 交付保存成果类型、标题、轮次、生成时间、产出 Agent、子任务、来源、文件差异、验收项、验证记录和已知问题。将可下载文件写入工作台管理的成果目录，浏览器按成果 ID 下载并使用用户所选位置。由证据服务计算「有证据」「待人工确认」「验证失败」「未验证」。向历史和下一轮提供已有成果引用，新轮次独立规划与批准。
- [ ] 复跑任务测试、`src/server/workflow/control.test.ts`、`src/server/workflow/acceptance.test.ts` 和 `npm run typecheck`。提交 `feat: 恢复多 Agent 任务并交付证据`。

## 任务 5　新版工作台与诊断

**文件**　新增 `src/web/tasks/TaskHome.tsx`、`src/web/tasks/TaskWorkspace.tsx`、`src/web/tasks/TaskDelivery.tsx` 与首页、工作区同目录测试。修改 `src/web/api.ts`、`src/web/main.tsx`、`src/web/styles.css`、`src/server/routes/system.ts`、`src/server/api.ts`、`src/server/api.test.ts` 和 `src/server/main.ts`。

**接口**　浏览器客户端调用任务 1、3、4 的接口并复用轮次 SSE 游标。`GET /api/model/status` 返回公开配置状态。`POST /api/model/check` 执行限时连通性测试，返回状态、公开模型名和处理提示。

- [ ] 编写 `TaskHome.test.tsx`、`TaskWorkspace.test.tsx` 和诊断测试。验证纯文字开工、可移除来源、旧版批准后刷新方案、错误提示、窄屏保持草稿与焦点、成果深链。诊断分别验证配置、实际连接、超时和服务拒绝。
- [ ] 运行 `npm test -- src/web/tasks/TaskHome.test.tsx src/web/tasks/TaskWorkspace.test.tsx src/server/api.test.ts`，确认预期失败。
- [ ] 实现通用任务入口和历史，选择文件、文件夹或项目后先显示素材范围与模型服务，再提交给规划器。搭建左侧导航、中央对话与右侧工作画布。方案展示版本、角色、依赖、工具范围与验收项。执行阶段用有序任务轨迹显示委派、交接、阻塞、暂停及恢复。交付展开来源、文件和证据，并提供可单独打开的地址。保留 V1 入口与地址。
- [ ] 使用 `#F3F6F7`、`#FFFFFF`、`#172A32`、`#4E626A`、`#00665F`、`#8A4B00`。界面用 Geist，路径和日志用 IBM Plex Mono，配本机字体回退。正文 16px、行高 1.5。1024px 左右收起导航，768px 以下切换「对话」「进度」「成果」。触控至少 44×44px，状态有文字，图标按钮有名称，可见焦点避开固定栏，实时区域播报关键变化，尊重减少动态效果设置。
- [ ] 复跑任务测试、`src/web/workbench/Workbench.test.tsx`、`npm run typecheck` 和 `npm run build`。用 Windows Edge 核对 375、768、1024、1440px 的主要操作。提交 `feat: 接入新版多 Agent 工作台界面`。

## 任务 6　发布验收与 V1 回归

**文件**　新增 `tests/e2e/task-flow.spec.ts` 和 `tests/fixtures/tasks/` 下的合成纪要、一次性 npm 示例和旧库夹具生成输入。运行现有 `tests/e2e/project-flow.spec.ts`，更新 `docs/实施状态.md`。

- [ ] 用确定性 Agent 完成从目标、方案批准、交接到交付的 Edge 流程。覆盖暂停、修正授权、重新批准、重启继续和下一轮。增加依赖失败、工作区冲突、模型诊断错误及键盘切换断言。
- [ ] 用设计基线代码在临时目录生成有历史对话、方案、批准和交付的 V1 数据库。关闭旧进程并复制数据库，核对新版可以读取旧数据、打开预览和启动 V1 下一轮。回归从空目录创建应用的批准、暂停恢复、构建、测试和验收。
- [ ] 用真实模型整理三份合成纪要，逐项核对行动项、来源、缺失字段、导出文件和重启后的引用，确认输入哈希相同。用有锁文件和构建、测试脚本的一次性 npm 项目验证一项可观察改动，预置一处用户改动。确认批准前零改动和零命令，批准后保留用户改动并展示真实验证结果。故意失败的测试必须保留失败证据。核对参与 Agent 和交接记录。
- [ ] 顺序运行全量测试、类型检查、构建和 Playwright。用 Windows Edge 在四个设计视口验证深链、无页面级横向溢出、键盘、屏幕阅读器及触控目标，保存首页、批准、进度、阻塞和交付截图。仅记录实际运行结果。
- [ ] 按设计第 6 节登记证据及待人工确认项，提交 `test: 验收通用多 Agent 工作台`。
