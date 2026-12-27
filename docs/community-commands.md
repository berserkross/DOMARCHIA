# 社区命令 JSON 草案 v1

社区分享的最小单位是一个命令记录。接收者应先导出自己的完整备份，保留原件，把所需记录加入副本的 `commands` 数组。打开「配置」读取副本，点「预览恢复」，核对[备份变更](../README.md#核对备份变更)，确认只出现预期的按钮变动后再替换。导入器接受完整备份，成功后会同时替换命令配置、启动黑名单和媒体范围。不要直接用他人的整份备份覆盖自己的配置。

例如，以下记录可添加一个 1.5 倍速按钮。

```json
{
  "id": "community:rate-150",
  "kind": "action",
  "name": "1.5 倍速",
  "actionId": "media:rate",
  "args": { "rate": 1.5 }
}
```

完整备份的根对象包含三个必填字段。`schemaVersion` 取数字 `1`，`commands` 是命令记录数组，`blacklist` 是由非空字符串组成的数组。空黑名单会清除原有屏蔽规则。默认黑名单随首次启动提供。

自 v0.3 起，可选的 `mediaScope` 包含 `mode` 和 `exclude`。前者可为 `all`、`top` 或 `filter`，后者为域名或完整来源组成的数组。只有 `filter` 使用排除项。恢复缺少 `mediaScope` 的备份会回到该版本的默认媒体范围。自 v0.4 起，标准版和无代理版的备份通用，无代理版不会因导入备份而获得跨源控制能力。详见[切换版本](../README.md#切换版本)。

## 命令记录

每条记录必须有唯一的 `id` 和 `kind`。`id` 形如 `community:rate-150`，冒号两侧各至少一个字符，允许 ASCII 字母、数字、下划线和连字符。可选展示字段为字符串 `name`、`group`、`icon`，布尔值 `enabled` 控制启用状态，默认开启。

| kind | 专有字段 | 行为 |
|---|---|---|
| `builtin` | 无 | 用内置 ID 保存展示和启用配置。恢复后仍由本地注册表提供实现和权限。 |
| `action` | 必填字符串 `actionId`，可选对象 `args` | 用自定义 ID 引用允许分享的内置动作，继承其执行域和风险。省略的参数采用注册表默认值。 |
| `script` | 必填非空源码字符串 `source`，可选枚举 `world` | `world` 取 `sandbox`（默认）或 `page`。源码是异步函数体，可以使用 `await` 和 `return`。运行前逐次展示源码、执行域与危险确认。 |

| 可引用的动作 ID | 参数与默认值 |
|---|---|
| `media:rate` | 数值 `rate`，0.25 至 4，默认 2。 |
| `media:list` | 无参数，列出当前版本和媒体范围可达的音视频。 |
| `dom:outline` | `color` 为六位十六进制 CSS 颜色（含井号），默认 `#008577`。`width` 为 1 至 12 的数值，默认 1。 |
| `dom:revealPassword` | 无参数，每次运行都需确认。 |
| `clipboard:copySelection`、`clipboard:copyHTML` | 无参数，复制 Picker 选中元素的文本或 HTML。 |

以下脚本记录只在用户确认后读取当前页面标题。

```json
{
  "id": "community:title",
  "kind": "script",
  "name": "查看标题",
  "world": "sandbox",
  "source": "return document.title"
}
```

导入器先校验整份备份。未知字段或版本、重复 ID、自定义 ID 与内置 ID 冲突、未知动作、非法参数或执行域都会使整次导入失败，原配置保留。`handler`、`danger`、`builtIn` 和 `removable` 由本地实现控制。导入高级脚本时源码只作为文本保存。字段校验与引用规则以 [注册表](../src/core/registry.js) 为准。
