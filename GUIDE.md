# 使用与维护指南

## 委派与续聊

安装并信任四个钩子后，在目标项目开启 Codex 会话。用自然语言交代任务、结果和范围。请求可以出现在问题里，也可以沿用上文，例如“能让 Gemini 顺便复核这个修复吗？”和“请它用空输入再检查一次”。引用、讨论用法、撤回或禁止委派由主控 Codex 按上下文理解。桥接插件接收结构化工具参数。安装步骤见 [README](README.md)。

默认只在用户要求时委派。你可以在会话中设置偏好，或把长期项目偏好写入信任的 `AGENTS.md`。

- 主动只读协助可写“遇到需要独立意见的设计或测试问题时，可以请 Gemini 做只读复核，只发所需材料。”
- 每次先询问可写“考虑委派给 Gemini 时，先告诉我目标、型号和要发送的材料，等我同意。”

Codex 保存返回的任务编号。用户可以说“列一下 Gemini 的任务”“继续第一个评审”或“取消正在查解析器的那个”。有歧义时 Codex 应先确认指代。已成功或部分完成且留有 Antigravity 会话的任务，可以在同一 Codex 会话和同一项目内跨轮继续。续问会返回新任务编号，并沿用原来的型号、目录、权限和 Antigravity 会话。需要写入时应另起经授权的开发任务。

## 权限与宿主确认

`PreToolUse` 为实际 MCP 调用附上有效期最多 5 分钟的一次性票据，绑定 Codex 会话、轮次、真实工作目录及工具参数。`Stop`、`Interrupt` 和 `SessionEnd` 撤销相应轮次或会话的票据及进行中的工作。完成的任务记录仍可在原会话内查询。钩子信任、Codex 的工具确认和本机开发开关各自生效。用户无需输入票据。

- **只读 `review`** 是默认执行模式。Antigravity CLI 在空目录接受所选文本，命令和文件工具受限。`files` 是相对于委派目录的文本路径，最多 20 个，每个最多 100 KB，合计最多 160,000 个字符。链接、明显的凭据文件和部分敏感内容会被拒绝。请人工移除其余敏感信息。
- **开发 `develop`** 需要用户明确委派，并使用以下命令在本机启用。它在项目真实目录中执行，可以运行命令和写到项目之外。Windows 10 上的 Antigravity CLI 没有终端沙箱。命令可能访问网络并继承当前用户的提权。请使用普通用户，在可信项目中启用。

  ```powershell
  pwsh -NoProfile -File scripts/local.ps1 EnableDevelopment
  ```

  关闭前先停止在途开发任务，再运行 `pwsh -NoProfile -File scripts/local.ps1 DisableDevelopment`。这两个操作直接更新本机开关，适用于 Codex 正使用插件缓存时。开关存于 `%USERPROFILE%\AppData\Local\AgySubagentBridge\development.enabled`，与个人套餐确认标记 `personal-plan.confirmed` 同目录。首次安装及从 v0.1.0 升级默认关闭。安装时也可显式传入 `-EnableDevelopment` 或 `-DisableDevelopment`，普通重装保留已经选择的设置。
- **Codex 的工具确认** 由宿主设置决定。通常保留现有设置。用户若希望为本插件九个工具预先授权，可显式传入 `-ApproveBridgeTools`。该选项为缺少审批设置的工具配置预先授权，保留已有的逐工具设置。旧版留下的逐工具预授权也会保留。希望恢复逐次确认时，在 Codex 工具设置或 `config.toml` 中检查这些条目。

同一项目可委派给真实子目录。重叠目录的开发任务不能并行。如果需要隔离写入，Codex 可先准备并关联 Git worktree，位于 `.codex/worktrees/<name>/<repo>`，再核对基线及需要随任务带上的未提交修改。取消任务后，已写入的文件需要单独检查。

任务内容和选定文件会发送给 Google。`%LOCALAPPDATA%\AgySubagentBridge` 的本地任务记录含会话标识、路径、报告和用量，记录到期后在下次启动或钩子运行时清理。官方 CLI 会话和服务端历史受 Google 设置约束，MCP 结果进入 Codex 上下文。钩子与执行器共享当前本地账户的信任边界。

## 工具参考

| 工具 | 用途 |
| --- | --- |
| `agy_check` | 在排错或用户要求诊断时检查官方 CLI、登录、模型数量、运行限制和本机开发开关。 |
| `agy_list_models` | 每轮首次新建任务前必调。复制列表中的完整 ID。指定型号不可用时，向用户报告并请其选择。 |
| `agy_spawn` | 传入 `task`、精确 `model` 和 `client_key`。可附 `scope`、`deliverables`、`files`、`timeout_ms`。`cwd` 默认当前项目，`mode` 默认 `review`。 |
| `agy_resume` | 传入上一任务的 `id`、新 `task` 和新 `client_key`。可附额外的范围、交付物、文件和运行时限选项。 |
| `agy_wait` / `agy_status` | 按 `id` 等待或查看状态。一次等待默认 20 秒，最长 45 秒。短等待结束时，运行中的任务会继续。 |
| `agy_result` | 按 `id` 获取报告、用量、错误和可用的 Git 状态摘要。 |
| `agy_cancel` / `agy_list` | 按 `id` 请求取消，再查状态确认已停止，或列出当前 Codex 会话和项目的任务。 |

每轮新建任务前，先调用 `agy_list_models`。例如，列表中的 Helium Low 为 `gemini-helium-low`，不要自行插入版本号。同轮多个任务可共用有效列表。未查询、已过期或型号不在列表中时，插件在创建任务前拒绝请求，不占用派发名额。续问沿用原型号，无需重新选型。诊断工具 `agy_check` 不代替查表。

查表优先返回实时结果（`source: live`）。插件在本地任务库中按 Codex 会话和项目保存最近一次成功查表的型号 ID 和有效期。临时网络错误时，10 分钟内的列表可作为提示（`source: cache`、`age_ms`、`error: NETWORK_ERROR`），读取不会延长有效期。其他查表错误会清除该列表。新任务和续问启动前均实时检查 CLI、登录、精确型号、个人套餐确认、Credits 设置和剩余额度。实时检查失败则停止。

只有登录状态、型号和用量这三种只读查询在识别到临时网络错误时会等待 0.5 秒，最多重试一次，两次共用每条命令的 30 秒预算。登录失效、额度不足或未知错误不会触发重试。模型任务永不自动重发。

`agy_spawn` 与 `agy_resume` 默认异步，可设 `wait: true` 和 `wait_timeout_ms` 短暂等待。后续工具把返回的 `task_id` 作为 `id`。同一轮次内重复提交相同 `client_key` 和工作参数会返回原任务。每轮最多派发 8 次，其中续问最多 4 次，最多 3 个任务同时运行。单次执行默认 45 分钟，轮次最长 4 小时，任务历史保留 24 小时。Codex 应核对原始证据、实际差异和相关测试，再汇报结果。

## 排错、升级和卸载

只读查询出错时，查看 `CLI stage` 或任务的 `error_stage`。其中 `login`、`models`、`usage` 分别对应登录状态、型号列表和额度查询。`worker` 表示已经启动执行进程，不能据此推断模型已收到任务。

| 现象 | 检查方法 |
| --- | --- |
| `NO_TRUSTED_HOOK` / `REVOKED` | 用 `Inspect` 检查四个钩子。升级后钩子路径会随版本改变。如果显示 `modified`，在 Codex 的 Hooks 中逐项审阅后信任。旧会话可能仍使用旧的钩子状态，请开启新会话。若宿主确认期间票据已过期，重新发起所需调用。已结束的轮次需要在新轮次操作。 |
| `DEVELOP_NOT_ENABLED` | 运行 `Inspect` 检查本机开关，按需运行 `EnableDevelopment`。 |
| `NETWORK_ERROR` | 到 Google 的连接中断或暂时不可用。检查网络，使用 `agy models` 核对恢复情况。无需据此重装或重新登录。 |
| `CLI_UNAVAILABLE` | 检查官方 CLI 的安装位置及可执行文件。 |
| `AUTH_REQUIRED` | 用 `agy login --status` 检查登录，必要时在官方 CLI 中重新登录。 |
| `CLI_TIMEOUT` / `CLI_FAILED` | 本地命令超时或返回其他错误。检查 `agy login --status`、`agy models` 和 `agy usage --json`，请勿公开原始输出。 |
| `UNTRUSTED_CLI` / `UNVERIFIED_CLI_VERSION` / `CLI_CHANGED` | 检查安装路径、Google 签名、`agy --version` 和 `agy --help`。从 1.6.1 起的稳定版 1.x 可直接接受接口检查。缺少所需选项、预发布版或跨主版本升级时，需要重新验证兼容性。 |
| `PATH_CHANGED` | v0.2.3 会解析 Windows 重定向后的评审目录。若仍报错，请检查工作区和插件的 `reviews` 目录是否被替换或改成目录联接。 |
| `BILLING_UNVERIFIED` / `QUOTA_EXHAUSTED` | 确认当前为个人登录，在官方 `/config` 检查 **Use AI Credits** 已关闭。用 `agy usage --json` 查看额度和重置时间。切换账号前应卸载并重新确认套餐。 |
| `GUARD_FAILED` / `REVIEW_HOOKS_UNVERIFIED` | 核对 PowerShell 7、Windows Job Object 和 Antigravity CLI 的全局钩子配置。 |
| `MODEL_LIST_REQUIRED` / `MODEL_UNAVAILABLE` | 本轮缺少有效列表或请求的型号不可用。用 `agy_list_models` 重新核对精确型号和档位。 |
| `MODEL_CATALOG_EMPTY` | 用 `agy models` 核对当前账户是否有插件支持的 Gemini 型号。 |
| `BAD_RESUME` / `WRONG_SESSION` | 核对当前项目、任务编号和原 Antigravity 会话。续问应指向原任务链中尚未继续的最后一个可恢复任务。 |
| 宿主提示 `approval unavailable` | 使用支持交互确认的 Codex，或按用户意愿检查本插件的逐工具预授权。 |
| 安装时提示 `failed to back up plugin cache entry` | 先关闭仍在使用该版本插件的 Codex 会话或进程，再重试安装。若只需要修改开发开关，直接运行 `EnableDevelopment` 或 `DisableDevelopment`。 |

升级前结束在途任务，在已注册的本地 marketplace 仓库中切换到目标版本，再运行 README 的安装命令。在 Codex 里重新审阅已变更的钩子，运行 `Inspect` 核对版本和加载结果，再开启新会话。回退时可以在同一目录切换到已验证的旧版后重新安装，或先移除 marketplace 再从旧版目录安装。回退到 v0.1.0 时，开发权限按该版原有流程授权。

卸载前先结束或取消任务，并确认已保留需要的修改。运行 `Remove` 会撤销本机的开发与个人套餐标记，并移除插件及其专用 marketplace，任务历史会保留。卸载后可检查 `config.toml` 是否还有本插件的逐工具审批设置。官方登录和反向桥接插件由各自的工具管理。
