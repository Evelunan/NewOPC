# Local AI Workbench V1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Windows local workbench that turns a user's idea and an empty folder into a tested, previewable, persistent small Web app, with explicit design approval and observable Agent work.

**Architecture:** One TypeScript local service owns the HTTP API, SQLite database, LangGraph workflow, Deep Agents integration and controlled child processes. A React browser client displays projects, conversation, proposal versions, tasks, tests and preview. Each development round has its own Graph thread; project artifacts live in the user-selected directory.

**Tech Stack:** Node.js 24 LTS, TypeScript, npm, Fastify 5, React, Vite, SQLite (`better-sqlite3` for workbench records; `@langchain/langgraph-checkpoint-sqlite` for Graph checkpoints), LangGraph.js, Deep Agents JS, LangChain `ChatOpenAI`, Vitest, Playwright. The generated app is one project with a React/Vite frontend, Fastify backend, SQLite business data and fixed npm scripts.

**Spec:** [Technical design](../specs/2026-12-02-local-ai-workbench-design.md); [product requirements](../../产品需求文档.md).

## Global Constraints

- Windows local service and browser UI; no Docker Desktop requirement or cloud deployment.
- User chooses an empty directory for each new project. The directory is displayed throughout the workbench.
- No project code generation or project command before approval of the current proposal version.
- Model calls occur only in the local backend using `BASE_URL`, `API_KEY` and a required `MODEL_NAME` from `.env`. Never send the key to browser, child process, project files, checkpoints or ordinary logs.
- Show actual task states, command exit codes, test results and known issues. No invented percentage or success state.
- Generated code and dependency scripts run with the workbench user's Windows permissions. Show that fact before the first run.
- Bind the workbench API to `127.0.0.1`. Reject browser requests from foreign origins and require a per-start session token for mutating requests; a local address alone is insufficient protection from a malicious webpage.
- Use fixed main, design, development and test Agent roles. Route project files under `/workspace/`; do not expose an unrestricted local shell tool to an Agent.
- Keep `.env` untracked. Add `.env.example` and `.gitignore` in Task 1.
- Implement a task fully, run its named tests and commit only its named files before proceeding. Do not copy secrets into test fixtures.

## File Map and Contracts

The paths below are planned paths; Task 1 creates the repository structure. Keep modules small and place tests next to the behavior they cover.

| Path | Responsibility |
| --- | --- |
| `src/server/config.ts` | Load and validate server-only configuration. |
| `src/server/db/schema.ts`, `src/server/db/index.ts` | Workbench SQLite schema and connection. |
| `src/server/projects.ts`, `src/server/folder-picker.ts` | Native folder selection, empty-directory validation, project/round creation and listing. |
| `src/server/events.ts` | Persist activities, tasks, test results and stream events. |
| `src/server/proposals.ts` | Proposal versioning and approval checks. |
| `src/server/model.ts` | `ChatOpenAI` with the configured relay. |
| `src/server/agents.ts` | Fixed Deep Agents roles, backend routing and tools. |
| `src/server/workflow.ts` | LangGraph stage graph and thread/checkpoint lifecycle. |
| `src/server/runner.ts` | Controlled install/build/test/preview operations. |
| `src/server/preview.ts` | Preview process ownership and localhost URL. |
| `src/server/api.ts`, `src/server/main.ts` | Fastify routes, SSE stream and startup. |
| `src/web/` | Project list and workbench React UI. |
| `templates/fullstack/` | One known generated-app stack, lockfile and scripts. |
| `tests/e2e/` | Browser flows against a temporary workbench database and project folder. |

Common domain types in `src/shared/types.ts`:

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

All mutating API requests include a project or round ID. API errors use `{ code: string, message: string }`, where `message` is readable by a nonprogrammer. Events use monotonically increasing integer IDs so the browser can reconnect to SSE with `Last-Event-ID`.

## Milestone 1: Running Workbench and Project Records

### Task 1: Runtime, SDK Contract and Server Skeleton

**Files:** Create `.gitignore`, `.env.example`, `package.json`, `package-lock.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `src/server/config.ts`, `src/server/main.ts`, `src/server/api.ts`, `src/server/config.test.ts`, `src/web/index.html`, `src/web/main.tsx`, `scripts/sdk-probe.ts`.

**Interfaces:** `loadConfig(env: NodeJS.ProcessEnv): ServerConfig`; `buildApi(deps: ApiDependencies): FastifyInstance`. `ServerConfig` contains `baseUrl`, `apiKey`, `modelName`, `dataDir` and `port`.

```ts
expect(loadConfig({ BASE_URL: "https://relay.example/v1", API_KEY: "secret", MODEL_NAME: "model", PORT: "0" }).modelName).toBe("model");
expect(() => loadConfig({ BASE_URL: "https://relay.example/v1", API_KEY: "secret" })).toThrow("MODEL_NAME");
```

- [ ] **Step 1: Repair package-manager preflight.** Run `node --version` and `npm --version`. This machine currently reports Node `v24.22.3` but NVM blocks `npm` with `NVM4306`; repair the trusted NVM/npm installation using its supported command or reinstall Node 24 before package installation. Do not bypass its trust check by invoking an untrusted delegated script directly. Verify `npm --version` returns a version.
- [ ] **Step 2: Write a failing config test.** Assert `loadConfig({ BASE_URL: "https://relay.example/v1", API_KEY: "secret", MODEL_NAME: "model", PORT: "0" })` parses, and omitting any required model setting throws an error that names only the missing variable. Assert serialized public config omits `apiKey`.
- [ ] **Step 3: Run `npm test -- src/server/config.test.ts`; expect failure.** Add the package scripts (`dev`, `build`, `test`, `test:e2e`, `typecheck`, `sdk:probe`) and dependencies in the same task. Add `.env` and data directories to `.gitignore` before any commit.
- [ ] **Step 4: Implement `loadConfig` and the smallest Fastify health route and React shell.** Bind to `127.0.0.1`; `GET /api/health` returns `{ ok: true }`; foreign-origin and unauthenticated mutation requests fail. Configuration errors stop startup with a user-readable local console message. `scripts/sdk-probe.ts` instantiates `ChatOpenAI` using `baseURL`, `apiKey`, `model` and proves: plain response, streamed response, one tool call; a local Graph interrupt/resume with SQLite checkpoint; Deep Agents fixed subagent, `CompositeBackend` + `FilesystemBackend({ virtualMode: true })`, and custom tool registration. Print only pass/fail and error class, never response bodies or secrets.
- [ ] **Step 5: Run `npm test`, `npm run typecheck`, `npm run build`, then `npm run sdk:probe` with an explicitly set `MODEL_NAME`.** If a proposed SDK constructor or option is unsupported, update the integration contract and this plan before Task 4; do not replace it silently with custom Agent infrastructure. Record package versions in lockfile and probe result in `docs/integration-notes.md`.
- [ ] **Step 6: Commit the skeleton, lockfile, probe and notes.** Expected independent result: local health endpoint and empty browser shell start, and the SDK integration boundaries are proven.

### Task 2: Durable Project and Round Creation

**Files:** Create `src/shared/types.ts`, `src/server/db/schema.ts`, `src/server/db/index.ts`, `src/server/projects.ts`, `src/server/folder-picker.ts`, `src/server/projects.test.ts`; modify `src/server/api.ts`.

**Interfaces:** `createProject(input: { name: string; root: string; idea: string }): Promise<{ project: Project; round: Round }>`; `listProjects(): Project[]`; `getProject(id: string): Project | null`. SQLite stores a canonical absolute root, never an API Key.

```ts
await expect(createProject({ name: "Notes", root: nonemptyDir, idea: "A notes app" }))
  .rejects.toMatchObject({ code: "DIRECTORY_NOT_EMPTY" });
expect(await readdir(nonemptyDir)).toEqual(["existing.txt"]);
```

- [ ] **Step 1: Write tests using temporary directories.** Empty directory succeeds; a directory containing one file fails with `DIRECTORY_NOT_EMPTY` and leaves it untouched; missing directory, file path and duplicate bound directory fail; reopening the database preserves project and round records. Stub the folder picker and assert cancellation creates no project.
- [ ] **Step 2: Run `npm test -- src/server/projects.test.ts`; expect failures.** Define the initial schema with `projects`, `rounds` and a migration version table.
- [ ] **Step 3: Implement path validation and one transaction for project plus first round.** Recheck emptiness immediately before inserting; do not create application files in the chosen folder. Add `POST /api/projects`, `GET /api/projects`, `GET /api/projects/:id` and `GET /api/projects/:id/rounds`. Add `POST /api/folders/select` backed by Windows PowerShell `FolderBrowserDialog` in STA mode, initiated only by an authenticated local UI request; return the selected absolute path or a cancellation result. Validate the returned path again on project creation.
- [ ] **Step 4: Run the focused tests, typecheck and build.** Manually exercise nonempty-folder rejection through the API. Commit the files in this task.

### Task 3: Real Activity Log and Browser Project Shell

**Files:** Create `src/server/events.ts`, `src/server/events.test.ts`, `src/web/api.ts`, `src/web/ProjectList.tsx`, `src/web/Workbench.tsx`; modify `src/server/api.ts`, `src/web/main.tsx`.

**Interfaces:** `appendEvent(roundId: string, kind: string, payload: unknown): ActivityEvent`; `listEvents(roundId: string, afterId?: number): ActivityEvent[]`. `GET /api/rounds/:id/events` returns stored events; `GET /api/rounds/:id/stream` sends SSE IDs from the same log.

```ts
const first = appendEvent(roundId, "task_started", { role: "development" });
const second = appendEvent(roundId, "task_finished", { role: "development" });
expect(listEvents(roundId, first.id).map(event => event.id)).toEqual([second.id]);
```

- [ ] **Step 1: Test append order, restart persistence and SSE replay after `Last-Event-ID`.** An event is saved before broadcast, and reconnecting returns every later event exactly once.
- [ ] **Step 2: Run focused tests to see failure.** Add the event table with ID, round ID, kind, JSON payload and time; implement append, list and SSE.
- [ ] **Step 3: Add the project list, empty-folder form and workbench shell.** Show directory, stage and last activity; display config errors without rendering the key. Provide a “Choose folder” button wired to `POST /api/folders/select`, show the selected path, and retain a path field for users who prefer typing it. Show clear empty-folder validation.
- [ ] **Step 4: Run `npm test`, typecheck and build; verify an SSE reconnect in the browser.** Commit the task.

## Milestone 2: Approved Design and Agent Execution

### Task 4: Proposal Versioning and Hard Approval Gate

**Files:** Create `src/server/proposals.ts`, `src/server/proposals.test.ts`, `src/server/workflow.ts`, `src/server/workflow.test.ts`; modify database schema and `src/server/api.ts`.

**Interfaces:** `saveProposal(roundId: string, markdown: string): Proposal`; `approveProposal(roundId: string, version: number): Round`; `assertApproved(roundId: string, version: number): void`; `resumeRound(roundId: string, decision: Decision): Promise<void>`.

```ts
const first = saveProposal(roundId, "Version one");
approveProposal(roundId, first.version);
const second = saveProposal(roundId, "Version two");
expect(() => assertApproved(roundId, second.version)).toThrow("APPROVAL_REQUIRED");
```

- [ ] **Step 1: Test version 1 approval, a stale version rejection, invalidation after revision, and denial of development/tool access before approval.** Test a checkpointed `interrupt()` returns to the same round after restart.
- [ ] **Step 2: Run the focused tests to see failure.** Add `proposals` and `approvals` tables; give each round a stable Graph `thread_id` and persist the selected proposal version.
- [ ] **Step 3: Implement the Graph stages `clarifying → awaiting_approval → planning`.** The approval node performs no file write before its interrupt. `POST /api/rounds/:id/proposals/:version/approve` compares version in a transaction; a revision generates a new version and clears approval. `assertApproved` is called at development entry and every project-writing tool boundary.
- [ ] **Step 4: Run focused tests, typecheck and build.** Inspect the selected project folder and assert it remains empty through clarification and approval. Commit the task.

### Task 5: Model, Design Agent and Fixed Roles

**Files:** Create `src/server/model.ts`, `src/server/agents.ts`, `src/server/agents.test.ts`, `src/server/chat.ts`, `src/server/chat.test.ts`; modify workflow and API.

**Interfaces:** `createModel(config: ServerConfig): ChatOpenAI`; `createAgents(context: AgentContext): AgentSet`; `sendUserMessage(roundId: string, text: string): Promise<void>`. `AgentSet` exposes exactly `main`, `design`, `development`, `test` role labels to the UI.

```ts
await sendUserMessage(roundId, "I want a notes app");
expect(listEvents(roundId).some(event => event.kind === "assistant_message")).toBe(true);
expect(listEvents(roundId).filter(event => event.kind === "agent_status")
  .every(event => ["main", "design", "development", "test"].includes(String(event.payload.role)))).toBe(true);
```

- [ ] **Step 1: Test with a fake model.** A one-sentence idea produces a clarifying reply; after sufficient answers it produces a versioned proposal. Agent status events include role, task, state and outcome. A model error yields `needs_user` and an actionable message, never a fabricated proposal.
- [ ] **Step 2: Run focused tests to see failure.** Integrate `ChatOpenAI` with the relay and create fixed Deep Agents roles. Use only the SDK features proven in Task 1; if Deep Agents creates a default general subagent, disable or map it explicitly so it is not an unexplained fifth UI role.
- [ ] **Step 3: Add `POST /api/rounds/:id/messages`, conversation persistence and `GET /api/rounds/:id/messages`.** The backend sends project context required for the task to the configured relay; show this fact in the UI before first submission. Keep credentials in the backend only.
- [ ] **Step 4: Run tests and an opt-in real-relay smoke test using a temporary project.** Check no API Key appears in HTTP responses, events, database dumps or the project directory. Commit the task.

### Task 6: Fixed Generated-App Template and Controlled Runner

**Files:** Create `templates/fullstack/` (React/Vite frontend, Fastify API, SQLite data, sample CRUD, Vitest tests, lockfile), `src/server/runner.ts`, `src/server/runner.test.ts`; modify `src/server/agents.ts`.

**Interfaces:** `runOperation(roundId: string, operation: Operation): Promise<CommandResult>`; `stopOperation(runId: string): Promise<void>`. `CommandResult` includes `runId`, operation, started/ended times, exit code, outcome and bounded output reference. No method accepts a free-form command string from an Agent.

```ts
await expect(runOperation(roundId, "powershell -Command Remove-Item" as Operation))
  .rejects.toMatchObject({ code: "OPERATION_NOT_ALLOWED" });
await expect(runOperation(unapprovedRoundId, "test"))
  .rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
```

- [ ] **Step 1: Test rejection of an unknown operation, a wrong project root and a missing approval.** Test a timed-out process is stopped with descendants, `unknown` outcome for interrupted work, output truncation for display, and absence of `API_KEY` in the child environment.
- [ ] **Step 2: Run focused tests to see failure.** Create one template: Vite builds React assets, Fastify serves those assets and a JSON CRUD API from one localhost process, and SQLite stores sample records. Provide scripts `npm run build`, `npm test`, `npm run preview` and a committed lockfile; installation is `npm ci`. Copy this template into the approved empty project before Agent edits. Runner maps each operation to a fixed argv vector, uses the bound project as `cwd`, passes an explicit minimal environment, records run IDs, and writes command status to SQLite.
- [ ] **Step 3: Expose only the controlled operation tool to development and test Agents.** Verify Deep Agents' built-in unrestricted shell is absent. Project file access is routed via `CompositeBackend` to `/workspace/` using `FilesystemBackend` in virtual mode; internal scratch stays in `StateBackend`. Validate symlink/junction behavior on Windows and reject unsafe paths at the workbench boundary.
- [ ] **Step 4: Run runner tests and install/build/test the template in a disposable directory.** Confirm data persists after restarting its API. Commit the task.

### Task 7: Development, Test, Repair and Honest Results

**Files:** Create `src/server/tasks.ts`, `src/server/tasks.test.ts`, `src/server/delivery.ts`, `src/server/delivery.test.ts`; modify workflow, agents, events and API.

**Interfaces:** `startDevelopment(roundId: string): Promise<void>`; `recordTest(roundId: string, result: TestResult): void`; `getDelivery(roundId: string): DeliverySummary`. `DeliverySummary` includes changed files, executed commands, tests by status, unresolved issues and preview readiness.

```ts
recordTest(roundId, { name: "unit suite", status: "not_run", reason: "install failed" });
expect(getDelivery(roundId).tests).toContainEqual(expect.objectContaining({ status: "not_run" }));
expect(getDelivery(roundId).tests).not.toContainEqual(expect.objectContaining({ status: "passed" }));
```

- [ ] **Step 1: Test a mocked success and failure path.** Approval starts planning and development; every command outcome is recorded; a failed test creates a bounded repair task; an unresolved failure reaches `needs_user` or `awaiting_acceptance` with an explicit known issue, never `passed`. A test never run has `not_run`.
- [ ] **Step 2: Run focused tests to see failure.** Connect the development and test Agents, task records and runner to `planning → developing → testing ↔ repair → awaiting_acceptance`. Limit repair attempts to two per failed test signature; make the limit visible in the result.
- [ ] **Step 3: Record file changes from actual project-directory snapshots before and after a task.** Display changed paths and summaries; keep raw command output available by run ID without flooding Graph state or SSE. Only a verified successful preview command marks preview ready.
- [ ] **Step 4: Run tests, typecheck and one real-relay end-to-end generation of a tiny notes app in a disposable directory.** Inspect generated CRUD persistence and test output. Commit the task.

## Milestone 3: Control, Preview and Delivery

### Task 8: Pause, Resume, Corrections and Restart Recovery

**Files:** Create `src/server/control.ts`, `src/server/control.test.ts`; modify workflow, runner, events and API.

**Interfaces:** `requestPause(roundId: string): Promise<void>`; `resumePaused(roundId: string): Promise<void>`; `submitCorrection(roundId: string, text: string): Promise<void>`; `reconcileAtStartup(): Promise<void>`.

```ts
const pauseFinished = requestPause(roundId);
expect(getRound(roundId).runState).toBe("pausing");
await pauseFinished;
expect(getRound(roundId).runState).toBe("paused");
```

- [ ] **Step 1: Test pause during Agent work and during a child command.** State moves `active → pausing → paused` only after a safe boundary. A cancelled command becomes `unknown` until checked; restart finds unfinished runs and reports them without claiming success. A scope-changing correction invalidates approval and returns to `awaiting_approval`.
- [ ] **Step 2: Run focused tests to see failure.** Use the verified LangGraph drain/cancel interface from Task 1. Persist correction events immediately, stop owned process trees when required, reconcile command/preview records on startup, and resume the same thread after checking unknown outcomes.
- [ ] **Step 3: Add API routes for pause, resume and correction, with idempotent repeated requests.** Return clear status if a command is still stopping. Run focused tests and a restart integration test, then commit.

### Task 9: Browser Workbench, Approval and Preview

**Files:** Expand `src/web/Workbench.tsx`; create `src/web/Chat.tsx`, `src/web/Proposal.tsx`, `src/web/TaskBoard.tsx`, `src/web/Results.tsx`, `src/web/Preview.tsx`, `src/web/Workbench.test.tsx`; create `src/server/preview.ts` and test.

**Interfaces:** UI consumes project/round/messages/events/proposal/delivery APIs. `startPreview(roundId: string): Promise<{ url: string }>` starts or returns a single owned process bound to `127.0.0.1`. `Preview` receives `{ ready: boolean; url: string | null }`.

```ts
const { rerender } = render(<Preview ready={false} url={null} />);
expect(screen.queryByRole("link", { name: "Open preview" })).toBeNull();
rerender(<Preview ready={true} url="http://127.0.0.1:4317" />);
expect(screen.getByRole("link", { name: "Open preview" })).toHaveAttribute("href", "http://127.0.0.1:4317");
```

- [ ] **Step 1: Write UI tests.** A proposal shows its version and requires explicit approval; a revision removes the old approval action; Agent cards show role, current task, status and blocker; failed/not-run tests remain distinct; pause shows `pausing` before `paused`; preview link appears only after the preview health check succeeds.
- [ ] **Step 2: Run UI tests to see failure.** Implement the conversation, proposal, task, results and preview panels. Use event IDs for reconnection, preserving visible history after page reload. Make first-run disclosure of model-context transfer and local code execution readable.
- [ ] **Step 3: Implement preview manager.** Reserve a local port, start the generated app with the fixed preview operation, verify health, expose a localhost URL and stop the owned process when requested. Persist ownership metadata and reconcile stale preview state on restart.
- [ ] **Step 4: Run UI, API and preview tests; verify keyboard navigation and a full browser flow manually.** Commit the task.

### Task 10: Acceptance, Iteration and Windows Startup

**Files:** Create `src/server/acceptance.ts`, `src/server/acceptance.test.ts`, `tests/e2e/project-flow.spec.ts`, `scripts/start-windows.ps1`, `README.md`; modify API and project list.

**Interfaces:** `acceptRound(roundId: string): Round`; `startNextRound(projectId: string, idea: string): Round`. A new round has a new `thread_id`, references prior approved documents and existing project files, and requires fresh proposal approval before any new write.

```ts
const firstThreadId = getRound(firstRoundId).threadId;
acceptRound(firstRoundId);
const next = startNextRound(projectId, "Add tags to notes");
expect(next.threadId).not.toBe(firstThreadId);
expect(next.approvedVersion).toBeNull();
```

- [ ] **Step 1: Test acceptance only from `awaiting_acceptance` and creation of a new round in the same project.** A new round cannot inherit the previous round's approval. Previous outputs and test results remain viewable.
- [ ] **Step 2: Run focused tests to see failure.** Add acceptance and iteration routes and UI actions; write a Windows startup script that checks Node 24, installed dependencies and `.env` variables, starts the local service and opens the browser. Keep the script within the repository; do not make a system-wide installer in V1.
- [ ] **Step 3: Run a Playwright acceptance flow in a temporary directory:** create project; reject nonempty directory; chat and revise proposal; verify no project files before approval; approve; generate; see task, tests and preview; pause/resume; accept; begin another round. Use a deterministic fake model for CI and run one opt-in real-relay smoke test separately.
- [ ] **Step 4: Run `npm test`, `npm run typecheck`, `npm run build`, `npm run test:e2e`.** Inspect logs, HTTP responses, checkpoints and generated files for the configured key. Update README with exact Windows startup and recovery steps. Commit the task.

## Coverage and Release Gate

| Product requirement | Implemented by |
| --- | --- |
| FR-01–04 project and directory | Tasks 2–3 |
| FR-05–08 model configuration and disclosure | Tasks 1, 5, 9–10 |
| FR-09–12 clarification and approval | Tasks 4–5, 9 |
| FR-13–16 roles and visible tasks | Tasks 3, 5, 7, 9 |
| FR-17–21 development, testing and preview | Tasks 6–7, 9 |
| FR-22–26 corrections, pause, acceptance and iteration | Tasks 8–10 |

Release only after the full browser flow passes on Windows with a disposable project and the actual relay, with evidence for persistence across restarts, no project write before approval, honest failure reporting and no key leakage. If the SDK probe disproves the assumed Deep Agents/LangGraph composition, revise the design and this plan before development.
