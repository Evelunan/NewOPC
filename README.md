# Local AI Workbench V1

在 Windows 本机创建小型全栈 Web 项目。描述想法、确认工作台给出的方案，再查看开发进度、验证结果和本机预览。

[文档索引](docs/README.md)汇总新版设计、实施状态、协作规范和 V1 归档。

## Windows 启动

1. 安装 Node.js 24 LTS，确认 `node --version` 与 `npm --version` 能正常返回版本号。
2. 在本仓库目录执行 `npm ci`。
3. 首次运行时，从 `.env.example` 新建 `.env`，填写 OpenAI 兼容 API 的 `BASE_URL`、`API_KEY` 与 `MODEL_NAME`。
4. 在 PowerShell 运行 `.\scripts\start-windows.ps1`。脚本在本机启动工作台并打开默认浏览器。使用 `-NoBrowser` 时可复制终端显示的本机地址。使用 `-Check` 可单独验证运行环境和配置。
5. 保持终端打开。按 Ctrl+C 停止工作台。

## 创建项目

选择一个空文件夹并填写项目想法。在项目对话中补充要求，确认显示的方案版本后开始。批准后，工作台在项目目录写入并运行代码。命令和依赖脚本以当前 Windows 用户权限执行。消息及必要的项目上下文会发送到配置的模型服务。

在工作台查看测试、命令和文件改动。测试通过后启动本机预览，试用后确认验收。可从同一项目开启下一轮开发，每轮都有独立的批准和历史。工作台记录默认保存在 `.workbench`，生成的源码和应用数据保存在所选项目目录。

## 暂停和恢复

运行中可按“暂停”，等待界面变为“已暂停”，再按“继续”。如果服务意外退出，重新运行启动脚本，打开对应轮次核查未结束的命令。界面提示旧进程归属未确认时，先在本机核查进程再继续。提交范围修正后，需要批准更新的方案。

## 本机验证

```powershell
npm test
npm run typecheck
npm run build
npm run test:e2e
npm run sdk:probe
```

浏览器测试在 Windows 使用 Microsoft Edge，并用确定性模型覆盖完整交互，使用一次性项目与数据库。`sdk:probe` 使用 `.env` 中的模型进行真实中转站检查。若 NVM 返回 `NVM4306`，使用 NVM 支持的方式修复受信任的 Node.js 24 安装，再确认 `npm --version`。

## 源码目录

| 目录 | 内容 |
| --- | --- |
| [src/web](src/web/) | 工作台浏览器界面 |
| [src/server](src/server/) | 本地 API、SQLite 持久化、Agent 执行和预览管理 |
| [src/shared](src/shared/) | 前后端共享的接口类型 |
| [templates/fullstack](templates/fullstack/) | 生成到用户目录的全栈应用模板 |
| [tests/e2e](tests/e2e/) | 工作台浏览器端到端测试 |
| [scripts](scripts/) | Windows 启动与模型、SDK 检查 |
| [docs](docs/) | 协作规范、设计、实施记录与版本归档 |
