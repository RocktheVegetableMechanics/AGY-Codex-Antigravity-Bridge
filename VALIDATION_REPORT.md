# v0.2.1 验证记录

2026-12-22 · Windows x64 · Node.js 24.24.0

本次补丁解决官方 Antigravity CLI 更新至 1.6.2 后，`agy_check` 返回 `UNVERIFIED_CLI_VERSION` 的问题。只新增 1.6.2 这一项，保留 1.6.1 的支持。

- **离线回归**　新增用例在修复前失败，修复后通过。`node --test tests/*.test.js` 共 43 项通过。两个受支持版本都要通过路径、签名和全部七个命令行选项检查。旧版本、预发布版本和未验证的新版本仍被拒绝。MCP 初始化报告版本为 0.2.1。
- **实际预检**　修复阶段在独立 Node 进程中分别检查源码和已修补的本地模块。使用 Google 签名的 1.6.2 通过登录、模型目录、两个额度窗口和 Neon High 只读预检，权限为 `strict`，`useG1Credits` 为 `false`，无效设置值被拒绝。
- **验证范围**　本次没有发起模型推理，没有重新安装插件或更改钩子信任。预检不验证实际账单或完整的宿主委派流程。已有宿主如仍载入旧代码，更新后请开启新会话。

# v0.2.0 验证记录

2026-12-21 · Windows 11 x64（22631）· Node.js 26.15.0 · PowerShell 7.6.7 · Codex 0.177.4

## 源码与离线 MCP

在 v0.2.0 源码目录运行 `node --test tests/*.test.js`，42 项全部通过。

| 场景 | 验证结果 |
| --- | --- |
| 委派入口 | 插件清单已移除 `UserPromptSubmit`。测试确认插件忽略用户提示事件，结构化请求经 `PreToolUse` 获取绑定会话、轮次、目录与参数的一次性票据。缺失、篡改、重放、过期和撤销的票据均被拒绝。代理和递归短语检查仅作用于结构化的任务、范围和交付物，路径名称经独立校验。 |
| 只读评审与续问 | 从正常 stdio MCP 入口发现 9 个工具，以模拟 CLI 和实际 Windows Job Object 完成子目录 README 评审、等待和取回结果。源文件保持原样。跨轮续问沿用原 Antigravity 会话、精确型号、目录和只读模式。跨项目、跨会话和修改续问权限的请求被拒绝。 |
| 目录和开发许可 | 测试通过真实子目录（含中文及空格）。拒绝越界目录、目录联接、重叠开发和未开启本机开发开关的任务。续问开发任务和进程启动前均复核开关。 |
| 任务管理和预检 | 覆盖去重、并发上限、撤销、取消、超时、无有效终态、递归进程清理和陈旧 PID。精确型号、签名、登录、额度和 Credits 分支用离线输入验证，涉及的失败分支未启动执行进程。 |

## 隔离安装与 Codex 宿主

- 在隔离 Windows 用户目录及独立 `CODEX_HOME` 中，从同一 marketplace 源目录将 v0.1.0 升级到 v0.2.0。旧缓存文件保持打开时，升级仍成功切换至新版本。`Inspect` 从新启动的 app-server 发现 MCP v0.2.0、9 个工具、2 个技能和 4 个钩子。
- 显式运行 `Install -PersonalPlan -ApproveBridgeTools` 时，保留旧的 `agy_spawn` 逐次确认，仅为其余 8 个未设置的工具写入预授权。开发默认关闭，普通重装保留已启用的开发开关。v0.2.0 缓存文件处于打开状态时，独立的 `EnableDevelopment` 和 `DisableDevelopment` 命令均成功，`config.toml` 保持原样。
- `Remove` 后再次检查，插件、技能、钩子和 MCP 工具均已移除，两个本机标记已清除。无关配置及测试任务历史保留。重新安装与再次卸载通过。

新安装的 4 个钩子初始状态为待信任。通过 Codex 原生界面审阅并信任后，新启动的 app-server 报告 `PreToolUse`、`Stop`、`Interrupt` 和 `SessionEnd` 已启用且受信任。

在真实 Codex 中接入本地脚本模型，分别用原始中文 README 请求和普通列任务请求触发预设的 `agy_list`。钩子未受信任时，MCP 返回 `NO_TRUSTED_HOOK`。受信任且工具已预授权时，宿主在实际调用中注入票据，MCP 返回空任务列表。为该工具配置逐次确认后，无交互的 `codex exec` 因无法确认而取消调用，交互式 Codex 则显示审批提示，选择 **Allow** 后返回空任务列表。

## 验证边界

本轮全程未调用官方 Antigravity CLI 或 Gemini，消耗的 Gemini 额度为零。CLI 响应、模型报告与计费条件来自模拟，未复验真实登录、服务端账单或 Gemini 开发执行。中、英、日文的自然表达、引用、否定和任务指代由主控处理，本轮未测真实模型的语义判断。已注册 Git worktree 未在本轮重新实测。

v0.1.0 的真实 CLI、Codex 委派和 Windows 安装证据见当时的记录。 [v0.1.0 验证记录（21dd8e4）](https://github.com/RocktheVegetableMechanics/AGY-Codex-Antigravity-Bridge/blob/21dd8e45198e3179f3a3e9f098c36d9e2bc7395a/VALIDATION_REPORT.md)
