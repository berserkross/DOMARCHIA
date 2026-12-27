# DOMARCHIA 维护交接 · 授权边界与工作流

2026-12-05 · 自 v0.1.0 封版起生效。适用于 DOMARCHIA 的后续开发。

## 0. 当前写入者与换手

**当前写入者：Codex（自 2026-12-28，维护者从 DSH 正式移交，同时授权 Codex 负责真机验收、打标签和发布）。**

同一时刻只允许一个宿主写这个仓库。换手时改上面一行，单独提交一次并说明原因。其他宿主在换手前只读不写。出发方对第 1、6 节的原有权限保留。

凭据不做隔离：`gh` 的 token 在系统 keyring，权限含 `repo` 与 `workflow`，本机任何宿主都能推 `main`、改 CI、调 Release API。**这条边界完全靠纪律执行**，所以下面每一条都不是建议。

## 1. 边界

| 事项 | 归属 | 说明 |
|---|---|---|
| 代码、文档、构建脚本 | **Codex** | 可直接提交并推送到 `main` |
| 构建与 Node 测试 | **Codex** | `pnpm build`、`pnpm check:dist`、`pnpm check:docs`、`node --test` |
| 真机验收 | **Codex** | 维护者已明确委托，按本机 `scripts/qa-step4.py` 的实测结果判定 |
| 打标签、建 Release | **Codex** | 维护者已明确委托，核对验收产物和 CI 后执行 |
| 修改本机系统设置 | 禁止 | 含关闭 ToDesk、改防火墙、改全局环境变量 |
| 修改 `.github/workflows/` | 单独提交 + 说明 | 不得为了让红变绿而放宽检查；CI 是闸门，不是障碍 |
| 本文档的边界条款 | **出发方** | 当前出发方是 CC。写入者可更新事实性描述，调整边界与升降级条款需出发方批准 |

2026-12-28 的交接由维护者直接指定，取代 DSH 原有分工。第 6 节保留作为今后评估授权的条件。换手不会自动转移验收和发布权。

GitHub Actions 检查构建、产物一致性、文档一致性与 Node 测试。真机行为由 `qa-step4.py` 单独判定。

## 2. 工作流

1. 改行为前先改文档：在 `ADR/` 新增或修订一份决策记录，说明取舍与被否方案。
2. 改 `src/`，跑 `pnpm build` 生成 `dist/domarchia.user.js` 与 `dist/domarchia-noagent.user.js`。
3. 依次跑四项，全绿才提交：`pnpm build` → `pnpm check:dist` → `pnpm check:docs` → `node --test`。
4. 提交信息沿用现有风格：`type(scope): 中文主题`，正文写根因与影响。
5. 推送到 `main`。CI 失败就修到绿，不要在红的状态上叠加提交。
6. 按第 0 节的授权运行验收，向维护者交付结论、影响范围及证据。

**验收节奏**。凡是影响行为的改动（`src/` 或产物变了）都要在交付前跑一次真机验收。纯文档、构建配置、注释这类不影响行为的改动不需要。

**版本号只由获授权的发布者在发版时改**。`scripts/header.txt` 的 `@version`、`package.json` 的 `version`、README 标题里的版本号由 `check:docs` 强制一致。

## 3. 不可推导的结论（读文档才知道，读代码看不出来）

这些是历次失败换来的，不要重新试错：

1. **ScriptCat 的可选权限**：`userScripts` 与 `<all_urls>` 是 `optional_permissions`，`permissions.request` 受用户手势门控，自动化下必然失败；有效路径是 `about:addons` → ScriptCat →「权限与数据」页签里的 `moz-toggle`。权限真身落在 profile 的 `extension-store-permissions/data.safe.bin`，改 `extensions.json` 无效。
2. **`webRequestBlocking` 在 Firefox 只对特权扩展开放**，永远不可能授权。任何判据都不要包含它；当前判据是 `permissions.contains({permissions: ["userScripts"], origins: ["<all_urls>"]})`。
3. **`moz-extension://` 页面是特权浏览上下文**：不加 `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1`，Marionette 对扩展页的每条命令都会报 `does not support browsing contexts in privileged scope`。同时给 geckodriver 传 `--allow-system-access`。
4. **扩展 origin 每 profile 随机**：不能用 manifest id 拼 URL，必须从已打开的扩展标签页取 `moz-extension://<uuid>`（见 `extension_origin()`）。
5. **Tampermonkey 把脚本存 IndexedDB**，不在 `storage.local`；安装成功的判据是"脚本能在测试页挂载"，不是"存储里有标记"。
6. **权限集变化会重启扩展并销毁其页面**（`NoSuchWindowException`），授权后要重新打开扩展页再回读。
7. **全屏时面板重挂到 `#player` 下**，宿主选择器必须同时覆盖 `body > div` 与 `#player > div`。

## 4. 本机环境

- 仓库：`E:\Users\Ibash\Documents\ChatGPT\DOMARCHIA`，默认分支 `main`。
- 验收资产在 `tmp/20261203-step4/`（已被 git 忽略，不入库）：Firefox 163.0a1 Nightly（build 20261202095609）、geckodriver 0.36.0、Tampermonkey 5.5.0、Violentmonkey 2.50.0、ScriptCat 1.5.2 的 XPI。
- 在已安装 Selenium 的 Python 环境运行 `python -B scripts/qa-step4.py`，依次验证三款 Firefox 管理器，也可单独指定其一。`DOMARCHIA_HEADFUL=1` 对全部管理器显示浏览器窗口，`DOMARCHIA_SC_HEADFUL=1` 只对 Firefox ScriptCat 显示。三源测试使用本机 18764、18765、18766 三个端口，同一时刻只跑一套。运行前确认这些端口空闲。
- 用 `python -B scripts/qa-step4.py --chrome` 运行系统 Chrome 和锁定的 Violentmonkey、ScriptCat MV3 包。ChromeDriver 需匹配本机 Chrome，可用 `DOMARCHIA_CHROMEDRIVER` 指定路径。脚本从官方 GitHub Release 下载并核对 ZIP，使用全新配置，在扩展管理页启用开发者模式和「允许运行用户脚本」并回读 API。不会启动日常配置。无网时把同一份 ZIP 放在验收输出的 `chrome/` 下，分别命名为 `violentmonkey-chrome.zip` 和 `scriptcat-chrome.zip`。
- 资产与运行结果分离。四次验收共用一个 `DOMARCHIA_QA_OUTPUT`，指向本轮专用草稿目录。默认目录为 `tmp/qa-step4/`。标准版使用该目录及其 `chrome/` 子目录，无代理版使用其 `noagent/` 和 `noagent/chrome/` 子目录。离线运行 Chrome 时，两处 `chrome/` 都要准备固定版本的 ZIP。启用 `DOMARCHIA_QA_SCREENSHOT=1` 可保存本地测试页截图。不要提交原始目录、日志、浏览器配置或扩展程序包。
- 迁移验收会在全新浏览器配置中安装两个脚本、覆盖测试配置并读写 JSON 文件。忽略旧的 `DOMARCHIA_PROFILE_DIR`。复制命令会把夹具的文字和 HTML 写入系统剪贴板。Firefox 的 ScriptCat 安装确认页可能立即关闭。必要时根据本次确认页的来源重新打开管理页核对存储，再查权限和实际行为。只按完整的安装或更新动作文字点击，避免把关闭按钮的提示当成更新。
- 先执行上述两条命令，再分别加 `--no-agent` 运行无代理版。四条命令分别追加 `--summary` 可检查对应的完整性。验收脚本的离线回归用 `python -B tests/qa_tools_test.py`。源码、两份产物和验收脚本都提交后，执行以下两条命令导出脱敏记录。

```powershell
python -B scripts/qa-step4.py --evidence
python -B scripts/qa-step4.py --no-agent --evidence
```

每条命令核对五组管理器的版本和新配置、两份产物与验收套件的 SHA-256、用例、迁移方向及双装提示。标准版核对执行环境探针，无代理版核对发包计数、网页消息送达与零响应。复核 `results.json`、`noagent/results.json` 和截图后再归档。

[桌面界面检查](../scripts/qa_console.py)在测试窗口内切换宽度，结束后恢复原尺寸。每组核对 10 项操作和宽窄两个实测视口。另在媒体测试页记录播放器区和诊断区的内层溢出量与可用空间。截图仅可取自回环测试页。更新前后保留同一管理器和同一脚本安装入口，用新页面上的标记识别版本，另查旧页是否仍显示原界面。

- 资产版本冻结在 `scripts/qa-assets.lock.json`（Firefox 163.0a1 build 20261202095609、geckodriver 0.36.0、Tampermonkey 5.5.0、Violentmonkey 2.50.0、ScriptCat 1.5.2），每项带 sha256。重建：`python scripts/fetch-qa-assets.py`；只校验：`python scripts/fetch-qa-assets.py --verify`。不要用 latest，浏览器升级会让 `about:addons` 的 DOM 变。
- Node 基线 22（见 `.nvmrc`），与 CI 一致；本机 24 也能跑，但以 22 为准。

## 5. 已知缺口（下一阶段候选）

1. **媒体范围已在 v0.3.0 实现**。见 [ADR 0007](../ADR/0007-iframe-media-control.md) 与 [ADR 0008](../ADR/0008-media-scope.md)。过滤限制控制台投递，子页不读取 GM。五组实测里，顶层测试页直接询问时连禁脚本沙箱里的代理也会回应。三源夹具同时证实顶层可以直接联系更深的子窗口，但读不到嵌入元素，不能沿用现有来源与沙箱判定。
2. 系统 Chrome 159 的 Violentmonkey 2.50.0、ScriptCat 1.5.2 已用官方 MV3 解压包验证。Chrome 的 Tampermonkey、商店安装流程、其他 Chromium 浏览器和 Safari 未实测。
3. **`qa-step4.py` 未接入 CI**：它需要真实浏览器与扩展，跑在维护者本机。
4. 黑名单命中后页面内没有临时放行入口。手工保存和整份恢复都要单独确认全站屏蔽。v0.6.0 保持现有脚本权限与这项选择，不新增管理器菜单。误设后用仍有面板的页面移除全站规则并保存，再刷新。关闭全部面板后，仍可能无法从网页撤销。见 [ADR 0010](../ADR/0010-restore-preview.md)。
5. **无代理版**。见 [ADR 0009](../ADR/0009-no-agent-edition.md)。[子页执行对照实验](../artifacts/20261228-noframes/README.md)在 60 个子页样本中观察到对照脚本全部执行，带 `@noframes` 的脚本均未执行。正式无代理版另设运行时顶层保护，并从构建中排除代理与跨源投递模块。标准版保留原安装地址、权限和跨源媒体能力。
6. [跨页编辑与执行前复核](../ADR/0011-edit-conflicts.md)只保护当时能从管理器读到的更改。核对和实际写入或执行之间仍可能有另一次更新。升级后应刷新旧页面。后续修改注册表或确认交互时，两版都要复测两页编辑、删除和确认期间的改动。

## 6. 边界升降级条件

边界可以调整，但要有触发条件，不靠感觉：

- **可下放验收**的条件：`qa-step4.py` 在无人工介入下连续三个版本全绿，且失败案例都能被它自己复现。
- **可下放发版**的条件：验收下放之后，再连续两个版本没有出现"CI 绿但真机失败"的情况。
- **必须收回 coding 权**的条件：出现绕过 `check:docs`、私自改版本号、或把未验收产物描述为"已通过"。

## 7. 提交、依赖与回滚

- **每笔提交末尾加一行** `Host: <宿主名>`，当前为 `Host: Codex`。没有尾注的提交，视为维护者本人所为。
- **禁止 force push**，不得改写已推送的历史。
- **出错自己回滚**：用 `git revert` 生成一笔新提交，正文写清"回滚哪一笔、为什么、影响什么"；不要用 `reset` 抹掉痕迹。
- **新增依赖必须先问**。`package.json` 与 `pnpm-lock.yaml` 的变更单独成提交，正文写明理由与被否的替代方案。
- **提交信息**沿用 `type(scope): 中文主题`，正文写根因与影响。

## 8. 验收请求模板

需要真机验收时，交给维护者这四行，不要让他去读 diff：

```
改了什么：<一句话>
影响行为：<行为名，如 picker / fullscreen>
建议重点看：<最可能出问题的一项，以及为什么>
本地已通过：pnpm build / check:dist / check:docs / node --test
```

由第 0 节明确授权的验收者按第 4 节运行脚本。交接时注明实测脚本的 SHA-256、三款管理器的结果和未测范围。

## 9. 接手第一步

读这三份，再动手：

1. `README.md`（用户视角：安装、排障、限制）
2. `ADR/`（为什么这样设计，被否的方案是什么）
3. [v0.7.0 验收记录](../artifacts/20261228-v07/验收记录.md)（桌面界面与宽窄窗口、两版回归、原地更新、撤销与复现）
