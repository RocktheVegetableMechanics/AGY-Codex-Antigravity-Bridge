# AGY-Codex-Antigravity-Bridge

Delegate engineering tasks from Codex on Windows to Gemini in the official Antigravity CLI, then track and verify the results in Codex.

在 Windows 上的 Codex 会话里，把一项工程任务交给官方 Antigravity CLI 中的 Gemini。Codex 继续负责主任务、跟踪子任务并核验结果。这个插件通过 MCP 提供委派，与 [AGY-Antigravity-Codex-Bridge](https://github.com/RocktheVegetableMechanics/AGY-Antigravity-Codex-Bridge) 可独立安装。

## 安装

已安装过插件？请直接看[从旧版升级](#从旧版升级)。

需要 Windows x64、Node.js 24 或更高版本、PowerShell 7、Git for Windows、支持插件和钩子的 Codex，以及 Google 签名的 Antigravity CLI。先在 Antigravity CLI 登录已确认的个人套餐，在交互界面输入 `/config`，关闭 **Use AI Credits**。保留本地仓库，Codex 将它用作 marketplace 来源。

插件接受从 `1.6.1` 起的稳定版 `1.x`（版本号格式为 `1.次版本.补丁号`）。同一主版本内升级时，插件会检查所需命令行选项，并在派发时核验权限、计费设置和额度。若新版改变了这些接口，仍可能需要更新插件。预发布版和新主版本需另行验证。

### 首次安装

在准备长期保留仓库的目录中运行以下命令。`-PersonalPlan` 表示你已确认使用个人套餐并关闭了 **Use AI Credits**。

使用源码 ZIP 时，先将它解压到长期保留的目录，在包含 `scripts` 和 `plugin` 的目录中只运行下面的安装命令。

```powershell
git clone https://github.com/RocktheVegetableMechanics/AGY-Codex-Antigravity-Bridge.git
cd AGY-Codex-Antigravity-Bridge
pwsh -NoProfile -File scripts/local.ps1 Install -PersonalPlan
```

安装后继续[确认钩子和版本](#确认钩子和版本)。

### 从旧版升级

先结束或取消正在运行的 AGY 任务。在**首次安装时克隆的仓库根目录**打开 PowerShell，确认当前分支为 `main`。拉取更新成功后，再运行安装命令。

```powershell
git pull --ff-only
pwsh -NoProfile -File scripts/local.ps1 Install -PersonalPlan
```

如果安装时提示 `failed to back up plugin cache entry`，请关闭仍在使用该插件的 Codex 会话或进程，再重试安装命令。

### 确认钩子和版本

首次安装和升级后，都请在 Codex 设置 → Hooks 或 CLI 的 `/hooks` 中检查 `PreToolUse`、`Stop`、`Interrupt` 和 `SessionEnd`。升级会改变钩子路径，原先信任的钩子可能显示为 `modified`。逐项审阅并信任新增或变更的钩子，再回到 PowerShell 检查加载情况。

```powershell
pwsh -NoProfile -File scripts/local.ps1 Inspect
```

确认 `Inspect` 列出 v0.2.3、四个已信任钩子、两个技能和九个 MCP 工具，然后在目标项目开启新会话。安装和 `Inspect` 不运行模型推理。

## 使用

用平时的语言提出明确委派。Codex 根据会话上下文识别请求，支持在同一会话里指代前面的任务。

- “可以请 Gemini 看一下 `src/parser.js` 为什么漏掉空输入吗？给我一个失败用例和修复建议。”
- “请用 Helium Low 只读评审这段测试，看看遗漏了哪些边界条件。”
- “Use Gemini Neon High and Carbon High to review this diff independently.”
- “さっきのレビューの続きで、空入力のケースも確認してもらえますか？”
- “刚才的 Gemini 任务怎么样了？”或“取消刚才那个评审。”

默认由用户提出委派，执行模式默认只读。可以在会话指示或项目 `AGENTS.md` 中设定主动只读协助或每次委派前先询问的偏好。也可直接选用 `delegate-to-agy` 和 `agy-cross-review`。模型可以用人能读懂的名称指定，Codex 会从当前可用列表匹配准确型号和档位。

每轮首次新建任务前，Codex 先查询 `agy_list_models`，从返回结果复制准确 ID。例如 Helium Low 对应 `gemini-helium-low`。遇到临时网络故障，近期列表可辅助选择，实际派发仍需通过实时核验。

**开发委派需要明确请求并在本机启用开发。** 已安装时运行 `pwsh -NoProfile -File scripts/local.ps1 EnableDevelopment`，关闭时将命令末尾替换为 `DisableDevelopment`。开发进程可以以当前用户权限执行命令并写入工作区之外的文件。评审只把选定材料作为文本提供给 Gemini。委派内容由 Google 处理，请只发送获准对外传输的材料。宿主确认、开发开关、升级和排错见[使用与维护指南](GUIDE.md)。

## 验证和卸载

```powershell
node --test tests/*.test.js
pwsh -NoProfile -File scripts/local.ps1 Remove
```

卸载前请结束或取消在途任务。参阅[验证记录](VALIDATION_REPORT.md)和[许可声明](NOTICE.md)。本项目独立于 Google 和 OpenAI。
