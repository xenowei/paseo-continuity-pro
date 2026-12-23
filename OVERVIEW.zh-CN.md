# Continuity Pro

Continuity Pro 持续监测 Paseo 会话的上下文体量与闲置时长，在提示词缓存即将过期或上下文膨胀前发出提醒，提供自动与一键原地 `/compact` 压缩上下文、同模型零冷读开新窗继续、零 Token 自动进度快照，并在触发额度耗尽或限流时（支持 Antigravity 与 OpenCode Go 配额识别及多模型链路）在当前标签页内自动切换与恢复通道。

## 工作原理

Continuity Pro 由 Paseo 客户端界面扩展与守护进程（daemon）后台处理器两部分组成，插件内所有介绍与交互文本均根据 Paseo 应用语言（或用户设置）以中文或英文展示。

- **会话健康度与输入框控件**：输入框胶囊条实时显示当前通道对应模型家族的最紧额度窗口、宿主上报的上下文窗口占用量（宿主未上报时自动回退为对话字符估算）、对话轮次与自上轮结束后的闲置时长。当闲置时间、轮次、对话体量或高水位 Token 阈值被触发时，胶囊条会高亮提醒；输入框工具栏同时提供一键压缩按钮，在会话空闲时向当前对话发送 `/compact`。后台工作区中的会话（包括 Paseo Bots 对话）同样会被纳入，因此其胶囊条与链路成员面板也能正常显示。每个挂载的胶囊条独立持有弹层开关与触发锚点，同一会话在多个分栏中同时打开时，只会弹出被点击胶囊的弹层，不会重复显示或漂移到左上角。
- **自动与手动原地压缩上下文及压缩状态卡片**：开启 **自动原地压缩上下文（`/compact`）** 后，每当非失败回合正常结束、会话空闲且无排队消息时，后台会核对最新 `contextTokens`（缺失时按字符数估算）是否达到 `autoCompactTokens`（默认 `250,000`）并自动原地发送 `/compact`。内置防碰撞与 10 分钟 + 至少 2 轮新对话的退避护栏，会自动跳过 `/compact` 自身、压缩回合与错误回合。每次自动或手动压缩都会在时间线追加 `continuity-pro-compaction` 状态卡片，实时展示压缩中、已完成、被打断或失败状态（失败或被打断时提供重试按钮），并在压缩完成后抑制滞后的高水位红灯预警，直至下一回合宿主刷新 `lastUsage`。
- **Antigravity、OpenCode Go 配额支持与多模型备用链路**：支持识别 Antigravity 返回的 `Individual quota reached` 配额提示（包括报错、通知及简短助手状态行），精确解析完整重置倒计时（如 `Resets in 7h59m37s`）作为冷却时长，并将 **Antigravity · Gemini** 与 **Antigravity · Claude / GPT** 作为两个独立配额组分别计费冷却；同时支持将 OpenCode 下 `opencode-go/*` 前缀模型精准关联到 Paseo 的 `opencode-go` 额度源，用于胶囊条、弹窗展示与 0% 自动跳过，并隔离非 Go 模型（如 `opencode/*`、`magpie/*`）避免误配。备用链路支持为任意 Provider 添加多个模型并独立排序；自动切换会直接跳过已知额度为零或冷却中的候选模型，跳过的候选不计入切换上限。
- **同标签原地切换与高优先级自动恢复**：触发自动切换或手动切换模型/Provider 时，插件通过 Paseo 原生接口直接在当前会话与同一标签页内完成切换。后台每 60 秒轮询一次仅由插件自动切走的会话，当链路中更高优先级的模型冷却到期且额度可用、同时当前会话空闲时，自动原地切回该优先级最高项。默认情况下自动切回会计入防死循环保护（`recoveryCountsAsSwitch: true`），也可通过设置关闭计数；手动切换会清除自动恢复跟踪，确保尊重你的手动选择；直接在 Paseo 原生界面修改模型/Provider 会重置防死循环计数与已耗尽的熔断标记。
- **同模型开新窗继续**：在胶囊条弹层中点击 **同模型开新窗继续** 后，插件会从当前时间线提取结构化、已脱敏的交接文稿，写入 `<workspace>/.paseo/continuity-pro/`（目录内置 `*` 的 `.gitignore`），并在同一工作区使用相同 Provider、模型、模式与思考级别开启全新会话零冷读续跑。
- **结构化低噪提取与可选长总结**：交接提取器优先保留原始与最新用户需求、修改过的文件、最新任务列表、去重后的失败/拦截操作、子代理结论及等待用户选择的编号菜单，同时剥离中间工具噪声。在自动模式下通过 10 级降级控制在单次可读上限内（30,000 字符、44,000 UTF-8 字节、600 行）。若开启独立模型长总结，则先用指定的轻量模型摘要最多 120,000 字符，再附带最多 28,000 字符原文尾部；超时或失败自动回退纯结构化转录。
- **每轮零 Token 自动进度快照**：每当实质性回合结束，后台在不消耗 LLM Token 的情况下自动写入 `.paseo/continuity-pro/checkpoints/*.md`，并维护近 7 天最多 15 条会话的 `.paseo/continuity-pro/LATEST.md` 索引。

## 配置与环境要求

- **Paseo 版本**：需要 Paseo `>=0.21.0`。通道目录读取同时兼容完整 `entries` 与 Paseo 0.22.3 线缆模式插件运行时返回的紧凑 `compactSnapshot.entries` 结构。
- **支持系统**：支持 macOS、Linux 与 Windows。
- **账号与通道**：直接复用你已在 Paseo 中配置登录的 Provider。自动切换需要备用链路至少配置 2 个就绪条目（例如 Antigravity Gemini 与 Claude/GPT 模型、Codex、Claude 或 OpenCode）；同模型开新窗继续、自动与手动原地 `/compact`、会话健康预警与自动快照仅需 1 个 Provider 即可使用。
- **设置入口**：打开 **Settings → Plugins → Continuity Pro**（设置页面顶部提供跟随当前语言的插件功能简介），可设置界面语言（`auto` 自动跟随 Paseo、`en` 英文、`zh-CN` 简体中文）、自动原地压缩开关与阈值、多模型备用链路、预警阈值与可选摘要模型。
- **手动触发入口**：可使用输入框胶囊条、输入框一键压缩按钮、`/continuity-pro` 斜杠命令或命令面板快捷项（命令面板与斜杠命令描述均随 Paseo 语言自动中英文显示）。

## 能力、设置、数据访问、权限与限制

### 核心能力

- 输入框胶囊条：按模型家族分桶展示剩余额度、会话健康度、原地压缩与切换/继续操作（包含 Paseo Bots 等后台工作区会话；每个挂载实例独立持有弹层状态，同一会话多分栏打开时只打开被点击的弹层）；原生界面手动改模型会重置防死循环保护计数，自动切回是否计入次数可配置。
- 输入框工具栏按钮：安全触发一键原地 `/compact`（运行中、初始化中或已关闭时自动禁用）。
- 可选自动原地 `/compact`：到达上下文 Token 阈值且回合完成空闲时自动压缩，带排队检查与退避保护。
- Antigravity `Individual quota reached` 倒计时识别与 `Gemini` / `Claude / GPT` 双配额组隔离冷却，以及 OpenCode `opencode-go/*` 模型与 `opencode-go` 额度源的精准关联。
- 支持任意 Provider 添加多模型的备用链路，同标签原地切换、跳过耗尽候选，以及仅针对自动切换会话的高优先级恢复。
- 工作区面板（**Continuity Pro 链路** / **Continuity Pro chain**）：集中查看与跳转同一任务链路中的关联会话。
- 时间线交接卡片（`continuity-pro-transition`）与压缩状态卡片（`continuity-pro-compaction`，支持压缩中/已完成/被打断/失败展示与一键重试、压缩后滞后高水位预警抑制）、双语本地化的斜杠命令（`/continuity-pro`）、命令面板快捷项与设置页功能简介。
- 守护进程 `agent.turn.after` 钩子：负责健康度记录、零 Token 快照、配额/限流同标签切换与自动 `/compact`。

### 主要设置项

- `language`（`auto`、`en` 或 `zh-CN`，默认 `auto`）：界面语言。`auto` 模式下自动跟随 Paseo 宿主语言，也可手动锁定英文或简体中文。
- `enabled`（默认 `true`）：自动切换、高优先级自动恢复与输入框胶囊条总开关。
- `triggers`（`quota: true`、`rateLimit: true`、`overloaded: false`）：触发自动切换的失败类型。
- `chain`：按优先级排列的备用条目列表（`provider`、可选 `model`、`modeId`、`thinkingOptionId`），同一 Provider 可添加多个模型。
- `contextMode`（`automatic` 或 `full`，默认 `automatic`）与 `budgets`（`automaticChars: 30000`、`fullChars: 200000`）。
- `summary`（`enabled: false`、`provider: null`、`model: null`、`inputChars: 120000`、`timeoutSeconds: 180`）：可选独立摘要模型配置。
- `autoCheckpoint`（默认 `true`）：每轮结束后向 `.paseo/continuity-pro/` 自动落盘快照与 `LATEST.md`。
- `warnAtRemainingPct`（默认 `15`）、`warnIdleMinutes`（默认 `20`）、`warnIdleMinTurns`（默认 `4`）、`warnTurnCount`（默认 `30`）、`warnTimelineChars`（默认 `120000`）、`warnCriticalTokens`（默认 `250000`）。
- `autoCompact`（默认 `false`）、`autoCompactTokens`（默认 `250000`，范围 `30000`–`1000000`）：可选开关与 Token 阈值，开启后在上下文达到阈值且回合结束空闲时自动原地发送 `/compact`。
- `maxSwitchesPerChain`（默认 `3`）、`maxConsecutiveFailovers`（默认 `2`）、`recoveryCountsAsSwitch`（默认 `true`，是否将高优先级自动切回计入自动切换次数与防死循环保护）、`cooldownMinutes`（`quota: 60`、`rateLimit: 5`）、`includeSubagents`（默认 `false`）、`titleBadges`（默认 `true`）、`showComposerPill`（默认 `true`）。

### 数据访问与外发去向

- **本地读取**：从本地 Paseo 守护进程读取会话元数据、宿主上报的 `lastUsage`、Provider 列表与额度快照、以及规范化会话时间线；为实现同标签原地切换，还会读取 `PASEO_HOME` / `~/.paseo` 下的 `paseo.pid`（若监听 `0.0.0.0` 或 `[::]` 则规范化为回环地址）与 `local-credential`，并通过 `@getpaseo/client/node/lean` 调用本地守护进程原生接口（`switchAgentProvider`、`setAgentModel`、`setAgentMode`、`setAgentThinkingOption`、`sendAgentMessage`）。
- **本地写入**：在当前工作区 `<workspace>/.paseo/continuity-pro/` 目录写入已脱敏的交接文件、进度快照、`LATEST.md` 以及内容为 `*` 的 `.gitignore`。调试日志 `shadow-health.jsonl` 默认关闭，仅在守护进程环境变量设置 `PASEO_CONTINUITY_DEBUG_SHADOW=1` 时写入。
- **数据外发**：本插件不连接任何自有第三方服务器。脱敏后的对话摘录仅会发往你在 Paseo 中主动配置的模型通道：（1）开启独立模型长总结时发往摘要模型；（2）手动触发 **同模型开新窗继续** 时发往新会话。同标签自动切换直接在 Paseo 本地会话内更换通道继续执行。
- **密钥脱敏**：写入快照、交接文件或提交摘要前，会自动将常见 API Key、Token 及 `Bearer` 凭证替换为 `[REDACTED]`。

### 权限与限制

- Paseo 插件属于非沙箱受信任代码，可访问守护进程所在机器的文件系统、`~/.paseo` 本地连接凭证与 Paseo API。
- 自动切换及手动切换模型/Provider 均在原会话与原标签内完成；仅 **同模型开新窗继续** 会在同一工作区创建全新会话以清空历史上下文。
- 自动与手动原地 `/compact` 依赖当前底层 Provider 本身支持 `/compact` 指令。
- 上下文窗口占用量优先使用宿主上报的精确 `lastUsage`，未上报时回退为字符数估算。
- 内存中的冷却计时器、自动恢复跟踪、健康度缓存与自动压缩退避记录会在守护进程重启或插件重载后清空；跨新窗链路关系持久化保存在会话标签（`continuity-pro.*`）中。
- 从 Git 仓库安装时，Paseo 会依据已提交的 `package-lock.json` 执行声明的构建命令（`npm ci --omit=dev --ignore-scripts`），仅用于安装实现同标签原生切换所需的 `@getpaseo/client` 依赖。
