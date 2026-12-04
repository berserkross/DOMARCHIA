# ADR 0005 · esbuild 单文件构建与发布门槛

2026-12-03 · 已采纳。适用于正式构建。

**选择与理由**　使用 esbuild 将一个入口及其本地模块打成单个浏览器 IIFE。用户脚本元数据位于文件开头，仓库同时提供模块化源码与可直接安装的产物。当前的单入口无需 Vite 开发服务器。

| 路径或命令 | 职责 |
|---|---|
| `src/main.js` | 入口；核心、UI 和内置命令分别位于 `src/core/`、`src/ui/`、`src/commands/`。 |
| `scripts/build.mjs` | 驱动 esbuild，输出 `dist/domarchia.user.js`。 |
| `pnpm build` | 生成单个发布文件，并执行产物检查。 |
| `pnpm check:dist` | 独立检查已有产物。校验失败返回非零退出码。 |

**发布条件**

- 构建目标为 ES2020，设置 `minify: false`，关闭标识符压缩，保持 `mangleProps` 未启用。
- 用户脚本头位于文件开头，严格模式指令为带分号的 `"use strict";`。
- 以最终 UTF-8 文件的字节数计量。达到 1,800,000 字节即失败。
- 如保留第三方 `@require`，逐条按 Greasy Fork 外部脚本政策核对实际 URL。Step 0 使用候选库的实测结果决定正式 UI 路线。
