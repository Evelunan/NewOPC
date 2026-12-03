# TypeScript 全栈源码结构 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split Fastify routes by resource while keeping the workbench's HTTP behavior and runtime architecture stable.

**Architecture:** Keep the single npm package and `src/web / src/server / src/shared` boundaries. Move route declarations into focused Fastify route registrars under `src/server/routes/`, with `api.ts` composing dependencies, hooks, and error handling.

**Tech Stack:** TypeScript, Fastify 5, Zod, Vitest, Vite, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-04-typescript-fullstack-structure-design.md`

## Global Constraints

- Preserve existing HTTP paths, methods, request and response formats, status codes, and lifecycle semantics.
- Keep the single npm package and `web / server / shared` source boundaries.
- Keep unit tests beside their modules and browser end-to-end tests in `tests/e2e/`.
- Keep route modules dependent on injected stores and services, with database, model, and runner construction in existing composition code.
- Keep generated project files under `templates/fullstack/` outside this migration.
- Use the existing Node 24 runtime and pinned project dependencies.

---

## File map

- `src/server/api.ts` remains the Fastify app composition entry. It builds stores and services, installs the localhost/session hooks and error handler, and calls the resource route registrars.
- `src/server/routes/system.ts` owns health, session, and folder-selection endpoints.
- `src/server/routes/projects.ts` owns project lookup, listing, creation, project round listing, and starting the next round.
- `src/server/routes/rounds.ts` owns proposal, message, approval, pause/resume, correction, delivery, preview, and acceptance endpoints.
- `src/server/routes/events.ts` owns event history and SSE connection lifecycle.
- `src/server/routes/validation.ts` owns the shared numeric event-cursor parser used by approval and event endpoints.
- Existing integration tests under `src/server/` and service tests under their module directories remain the behavior guard. Add assertions only for route behavior that current tests do not exercise.
- `src/README.md` documents the route registrars and the app composition entry.
- `docs/实施状态.md` records actual commands, results, remaining issues, commit status, and the next owner.

## Task 1: Extract system and project routes

**Files:**
- Create `src/server/routes/system.ts`
- Create `src/server/routes/projects.ts`
- Modify `src/server/api.ts`
- Modify `src/server/api.test.ts` only if a characterization assertion is missing

**Interfaces:**
- `registerSystemRoutes(app: FastifyInstance, deps: { token: string; pickFolder: FolderPicker }): void`
- `registerProjectRoutes(app: FastifyInstance, deps: { projects: ReturnType<typeof createProjectStore>; acceptance: ReturnType<typeof createAcceptance> }): void`
- `system.ts` registers `/api/health`, `/api/session`, and `/api/folders/select`.
- `projects.ts` registers `/api/projects`, `/api/projects/:id`, `/api/projects/:id/rounds`, and `POST /api/projects/:id/rounds`.
- Use the actual exported return types of `createProjectStore` and `createAcceptance` in place of the interface aliases above if those factories do not export named service types.

- [x] **Step 1: Run characterization tests before moving route handlers**

Run `node node_modules/vitest/vitest.mjs run src/server/api.test.ts src/server/projects/store.test.ts`.

Expected result is all selected existing tests pass. These tests establish current host checks, session-token behavior, project creation/listing and project round behavior before extraction.

- [x] **Step 2: Move system endpoints into `system.ts`**

Export `registerSystemRoutes` with the signature above. Move the three endpoint handlers without changing paths, methods, response values, cache headers, or folder-picker fallback behavior. Remove their registrations and now-unused imports from `api.ts`, then invoke the registrar from the app composition path.

- [x] **Step 3: Run the system and API characterization tests**

Run `node node_modules/vitest/vitest.mjs run src/server/api.test.ts`.

Expected result is all API security and session tests pass, including local Host and Origin checks and write-token enforcement.

- [x] **Step 4: Move project endpoints into `projects.ts`**

Export `registerProjectRoutes` with injected project and acceptance services. Move project request schemas and project existence checks with the handlers. Preserve `ProjectError` codes, messages, status codes, and the 201 responses for creation operations. Remove duplicated route code from `api.ts` and register the module from the database-backed composition path.

- [x] **Step 5: Run project API integration tests and typecheck**

Run `node node_modules/vitest/vitest.mjs run src/server/projects/store.test.ts src/server/api.test.ts` and `node node_modules/typescript/lib/tsc.js --noEmit`.

Expected result is all selected tests and the typecheck pass.

## Task 2: Extract round and event routes

**Files:**
- Create `src/server/routes/rounds.ts`
- Create `src/server/routes/events.ts`
- Create `src/server/routes/validation.ts`
- Modify `src/server/api.ts`
- Modify existing `src/server/workflow/chat.test.ts`, `src/server/workflow/approval.test.ts`, `src/server/projects/events.test.ts`, or `src/server/projects/store.test.ts` only when a moved route lacks an existing behavior assertion

**Interfaces:**
- `registerRoundRoutes(app: FastifyInstance, deps: { proposals: ReturnType<typeof createProposalStore>; workflow: ReturnType<typeof createWorkflow>; chat: ReturnType<typeof createChat>; acceptance: ReturnType<typeof createAcceptance>; development?: ReturnType<typeof createDevelopment>; control?: ReturnType<typeof createControl>; preview?: ReturnType<typeof createPreview>; runner?: DevelopmentOptions['runner'] }): void`
- `registerEventRoutes(app: FastifyInstance, deps: { events: ReturnType<typeof createEventStore>; requireRound: (id: string) => void }): void`
- `parseEventCursor(value: unknown): number`
- Import the factory declarations with `import type` for `ReturnType` references. Keep optional dependencies optional so route registration conditions match the current app configuration.

- [x] **Step 1: Run existing route-backed workflow tests**

Run `node node_modules/vitest/vitest.mjs run src/server/workflow/chat.test.ts src/server/workflow/approval.test.ts src/server/projects/events.test.ts src/server/projects/store.test.ts`.

Expected result is all selected tests pass before route movement. These tests exercise chat, approvals, event history/SSE, and project-round creation through `buildApi`.

- [x] **Step 2: Extract the event cursor parser**

Move `eventCursor` to `src/server/routes/validation.ts` as `parseEventCursor`. Keep the accepted `undefined` value, decimal-string format, safe-integer check, and `INVALID_CURSOR` error behavior.

- [x] **Step 3: Move round endpoints into `rounds.ts`**

Register proposal and message reads, message creation, approval, round acceptance, delivery, command-output, preview, pause, resume, and correction routes in `registerRoundRoutes`. Preserve optional route registration for development, control, and preview services. Keep startup reconciliation and preview close hooks attached to the app composition lifecycle in `api.ts`.

- [x] **Step 4: Move event history and SSE into `events.ts`**

Register event history and stream endpoints in `registerEventRoutes`. Keep replay cursor selection, initial event replay, event subscription, heartbeat, backpressure handling, response headers, close cleanup, and app shutdown cleanup behavior. The route registrar may install its own `preClose` hook to close active streams.

- [x] **Step 5: Run route-backed workflow tests and typecheck**

Run `node node_modules/vitest/vitest.mjs run src/server/workflow/chat.test.ts src/server/workflow/approval.test.ts src/server/projects/events.test.ts src/server/projects/store.test.ts src/server/api.test.ts` and `node node_modules/typescript/lib/tsc.js --noEmit`.

Expected result is all selected tests and the typecheck pass. Add a focused regression assertion before implementation if a route behavior has no existing coverage.

## Task 3: Verify the full app and update structure documentation

**Files:**
- Modify `src/README.md`
- Modify `docs/实施状态.md`
- Modify `docs/superpowers/plans/2026-12-04-typescript-fullstack-structure.md` to mark only verified steps complete

- [x] **Step 1: Update the source map and route-development guidance**

Document `src/server/api.ts` as the composition entry and list the endpoint responsibility of each `src/server/routes/` module. Preserve current guidance for web, shared types, service modules, tests, e2e tests, and generated templates.

- [x] **Step 2: Run full unit tests, typecheck, build, and Playwright**

Run `node node_modules/vitest/vitest.mjs run`, `node node_modules/typescript/lib/tsc.js --noEmit`, `node node_modules/vite/bin/vite.js build`, and `node node_modules/@playwright/test/cli.js test` sequentially.

Expected result is all unit tests pass, typecheck exits 0, Vite build exits 0, and all Playwright tests pass.

- [x] **Step 3: Run the local startup smoke check**

Use the documented Windows startup smoke procedure with a temporary data directory and synthetic configuration. Confirm the health endpoint, workbench homepage, and built JavaScript asset return success. Keep synthetic values out of repository files and logs.

- [x] **Step 4: Review the final changes and repository state**

Run `git diff --check`, inspect `git status --short`, and review the changed files. Confirm the diff contains only this route migration, focused regression coverage, source documentation, plan, and implementation-status record.

- [x] **Step 5: Stage and commit the verified task**

Stage only the files listed in this plan and review `git diff --cached`. Commit with `refactor: 按资源拆分服务端路由` after all required verification passes. If Git index writes remain unavailable, record the exact command and error in `docs/实施状态.md`, leave the verified worktree intact, and report the pending commit.

Execution status: Staged only the 11 task files, reviewed `git diff --cached`, and confirmed `git diff --cached --check` passed. Commit `33889bb` (`refactor: 按资源拆分服务端路由`).
