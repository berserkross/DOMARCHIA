# AGENTS.md

本仓库的维护规则以 [docs/handoff-dsh.md](docs/handoff-dsh.md) 为准。**动手前先读它。**

三条不可协商：

1. **同一时刻只有一个写入者**；当前写入者写在该文档第 0 节。换手要改那一行并单独提交。
2. **每笔提交末尾一行 `Host: <宿主名>`**（例如 `Host: DSH`）。没有尾注的按维护者本人处理。
3. **真机验收、打标签、建 Release 由维护者明确授权**。当前授权见交接文档第 0 节。未获授权的宿主不得判定通过或发版。

改代码前先 `pnpm install --frozen-lockfile`；改完依次跑 `pnpm build`、`pnpm check:dist`、`pnpm check:docs`、`node --test`，全绿才提交。
