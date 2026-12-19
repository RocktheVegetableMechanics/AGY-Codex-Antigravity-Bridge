# 本地使用和维护

## 从一次明确委派开始

先在目标项目里开启新的本地 Codex 会话。使用“让 Gemini 只读评审……”或“让 Gemini 修复……”这样的直接请求。委派技能和交叉评审技能关闭了隐式调用。对模棱两可的文字、问题、转述和否定句，可能需要换成直接指令。只读与开发不能在同一份授权中由只读升级。普通问答不会启动推理。

Codex 的 UserPromptSubmit 在本地检查输入，只登记会话、当前轮次、目录、权限和限额。PreToolUse 核验工具参数并补入短时一次性票据。请勿手填票据。Stop、Interrupt 和 SessionEnd 撤销授权。一个根任务对应一次正在进行的 Codex 轮次，可以并行、续问或在这一轮中复核。交付后另起任务须重新明确委派。钩子与执行器共享本机当前用户的信任边界。能够直接控制此账户的本机程序也能篡改插件，不能将这里的授权机制用作防御恶意宿主的安全沙箱。

## 九个工具

| 工具 | 用途 |
| --- | --- |
| agy_check | 检查签名、版本、登录、模型数量和容量。实际计费资格在每次执行前另行核对。 |
| agy_list_models | 查询可识别的直连 Gemini 型号，保留精确档位。 |
| agy_spawn | 提交 task、scope、deliverables、client_key、绝对 cwd、mode 和 model。可附相对路径 files 及 timeout_ms。 |
| agy_wait / agy_status | 用 id 等待或查看状态。一次等待默认 20 秒，最多 45 秒。 |
| agy_result | 用 id 获取报告、用量、错误和可用的 Git 状态摘要。 |
| agy_resume | 传入上一轮 id、新目标、范围、交付物和新 client_key。沿用原会话、目录、模型和权限，返回新的 task_id。 |
| agy_cancel / agy_list | 按 id 取消，或列出当前会话及项目的本桥任务。 |

模型给出任务编号后，后续工具的 id 使用这个 task_id。相同 client_key 和同一份输入只运行一次。并发上限 3，每个根任务最多派发 8 次，其中续问最多 4 次。每次执行默认 45 分钟，根任务总时长最多 4 小时。无自动重试。状态为 partial 时必须确认缺失项，succeeded 也需要 GPT 独立验收。

## 权限与数据

- 评审始终以空目录启动，所选文件作为文本通过 stdin 传入。单次最多 20 个文件，每个不超过 100 KB，合计最多 160000 个字符。文件链接、明显的凭据文件和敏感标记会被拒绝。自动过滤无法识别所有机密。
- 开发默认在真实工作目录中操作。Windows 10 上没有 agy 终端沙箱。开发允许当前用户的任意命令，拒绝 MCP 和网页工具无法阻止命令访问网络。先确认项目及其脚本、全局插件、钩子可信。不要从管理员会话打开不可信项目。
- 同一真实路径及重叠路径不能并行写。并行开发由主控事先准备并关联 Git worktree，位于用户目录的 `.codex/worktrees/<name>/<repo>`，服务会核对 Git 登记。主控负责检查 HEAD 和未提交差异、按范围同步必要材料和处理冲突。复制不可靠时串行。取消不还原已写文件。
- 进程守护使用 Windows Job Object，子进程检查是抽样的，短命进程或主动绕过限制的程序仍可能逃过检测。原桥与本桥均使用委派来源标记。不得把任一桥串联成递归服务。
- 本地状态位于 `%LOCALAPPDATA%\AgySubagentBridge`。任务含会话标识、路径、报告和使用量，保留 24 小时后在下次启动或钩子运行时清理。保留当前用户目录的访问限制。官方 CLI 历史和服务端交互各自受 Google 设置约束，MCP 结果也会进入 Codex 上下文。
- 只允许本机个人订阅；安装的确认标记表示用户已确认该条件。禁止共享账号。切换登录身份、套餐或组织策略时请先停止任务并移除确认标记，再核实新条件。不要把这个标记复制到另一台机器。

## 排错、升级和卸载

| 现象 | 检查方法 |
| --- | --- |
| NO_TRUSTED_HOOK / REVOKED | 在 Codex 里检查五个钩子。重新开启会话并直接委派，不用旧任务票据。 |
| CLI_UNAVAILABLE / AUTH_REQUIRED | 检查官方程序和网络，手动运行 agy login --status。网络异常也可能导致登录检查失败。 |
| UNVERIFIED_CLI_VERSION / CLI_CHANGED | 新版本先重新核对签名、参数、权限、额度和协议。不要简单删掉版本检查。 |
| BILLING_UNVERIFIED / QUOTA_EXHAUSTED | 用官方 /config 核查 Use AI Credits 已关闭、当前使用个人登录。用 agy usage --json 查看重置时间。等待额度恢复。 |
| GUARD_FAILED / REVIEW_HOOKS_UNVERIFIED | 核对 PowerShell 7、Windows 作业对象及全局自定义项。不能确认时不派发。 |
| MODEL_UNAVAILABLE / WRONG_SESSION | 刷新型号或核查会话。不得自动换模型或恢复最近会话。 |
| 非交互模式提示 approval unavailable | 宿主审批独立于插件授权。可使用交互式 Codex。在用户接受后仅对本插件九项应用 -ApproveBridgeTools。 |

更新时先等任务结束，核对本地代码后重新执行安装命令。回退可从验证过的 Git 提交在独立目录重新安装。卸载前取消所有任务，确认已保留修改，再运行 README 的 Remove 命令。它移除本地确认标记、插件和专属 marketplace。保留任务历史，必要时由用户决定如何处理。检查 config.toml 中是否还留有本插件的工具授权，避免保留孤立配置。无需改原桥或退出 Google 登录。
