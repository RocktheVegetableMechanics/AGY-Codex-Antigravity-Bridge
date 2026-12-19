# AGY-Codex-Antigravity-Bridge

A local Windows Codex plugin. Ask GPT to delegate a bounded engineering task to a Gemini agent running in the official Antigravity CLI. GPT keeps the main thread and verifies the result.

这是 [AGY-Antigravity-Codex-Bridge](https://github.com/RocktheVegetableMechanics/AGY-Antigravity-Codex-Bridge) 的反向工作流。两个插件可独立安装。Gemini 在 agy 中运行，Codex 通过 MCP 展示任务，不会新增原生模型选项。

**开发委派具有当前用户的完整本地权限。** 可以执行命令、修改工作区外的文件，启动 Codex 的账户若已提权，子进程也可能继承。建议使用普通用户，只在可信项目里启用。评审使用空目录、筛选后的文本和 CLI 权限限制。Windows 10 不具备 agy 终端沙箱。请勿提交机密。任务内容会由 Google 处理，结果会回到 Codex。

## 安装

需要 Windows x64、Node.js 24、PowerShell 7、Git for Windows、支持插件和钩子的 Codex，以及官方签名的 agy 1.6.1。仅适用于已确认的个人套餐。先在官方 agy 中登录并关闭 Use AI Credits。切换账号前卸载并重新确认套餐。项目不接收 API key。

在仓库根目录运行以下命令。最后一个选项仅为本插件的九个工具免去 Codex 重复确认，省略时保留宿主审批。保留本地仓库作为 marketplace 来源。

```powershell
pwsh -NoProfile -File scripts/local.ps1 Install -PersonalPlan -ApproveBridgeTools
pwsh -NoProfile -File scripts/local.ps1 Inspect
```

在 Codex 的设置 → Hooks 或 CLI 的 `/hooks` 审阅本插件的 UserPromptSubmit、PreToolUse、Stop、Interrupt 和 SessionEnd。更新后需重新审阅变更。确认显示五个 trusted、两个技能和九个工具后，开启新会话。安装、诊断和普通测试不运行 Gemini 推理。

## 使用

直接在新会话开头明确指派，例如

- 让 Gemini 只读评审 src/parser.js，给出一个失败用例和修复建议。
- 让 agy 的 Gemini 修复解析器并跑测试，由你复查差异。
- 用 Gemini Neon High 和 Carbon High 分别排查解析错误，让前者复核另一份结论。

也可选用 `delegate-to-agy`、`agy-cross-review`。模型由 GPT 从实时可用的 Gemini 列表选择，可指定完整 slug。一次明确委派可包含多个子任务及续问。结束或中断即撤销。完整用法见[操作与安全说明](GUIDE.md)。

## 仓库与验证

- [plugin](plugin/) 包含兼容清单、技能、授权钩子、SQLite 任务登记、无第三方运行时依赖的 stdio 服务及 Windows 进程守护。
- [scripts](scripts/) 提供安装、检查和手动实测脚本。[tests](tests/) 提供离线夹具。
- [验证记录](VALIDATION_REPORT.md) 列出已测环境、边界和已知限制。

```powershell
node --test tests/*.test.js
# Stop active tasks before uninstalling
pwsh -NoProfile -File scripts/local.ps1 Remove
```

独立项目，与 Google 或 OpenAI 无官方隶属关系。适用的服务条款和个人授权不会随本仓库转让。见 [许可声明](NOTICE.md)。
