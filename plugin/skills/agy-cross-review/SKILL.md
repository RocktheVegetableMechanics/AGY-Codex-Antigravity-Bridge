---
name: agy-cross-review
description: >-
  Get an independent read-only Gemini review of selected files, a diff, or a
  design when the user requests it or has opted in to proactive cross-review.
---

沿用 `delegate-to-agy` 的委派偏好、型号选择和任务管理。默认按用户请求启动。用户允许主动只读协助时，可用于需要独立判断的范围。尊重用户对逐次确认、材料和型号的要求。每轮新评审前先用 `agy_list_models` 查表，从列表逐字复制 ID。缓存仅供选型，派发仍实时核验。

用 `agy_spawn` 的 `review` 模式请求独立判断。用少量授权文本或已脱敏 diff 说明评审范围，请评审者引用具体位置和证据，解释失败条件并给出可验证的建议。对多个指定型号，分别提交准确选择的评审。需要交叉复核时，仅补充相关结论和必要上下文。

在等待期间检查同一范围。用 `agy_result` 获取报告，核验每个影响判断的说法。用户追问前次评审时，用 `agy_resume` 继续同一只读会话。按证据汇报确认的问题、优先级和待验证项。
