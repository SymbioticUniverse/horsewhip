---
name: horsewhip-lkback
description: >-
  MANDATORY when user types /horsewhip-lkback. Reverse lock (locked backward):
  specified paths are read-only; all other files may be edited freely.
  Triggers: /horsewhip-lkback, lkback, reverse lock, denylist, lock backward.
---

# `/horsewhip-lkback` — 反向锁（locked backward）

与 `/horsewhip` **白名单**相反：**指定文件禁止修改**，其余全库可改。

## 语义

| 模式 | 能改 | 不能改 |
|------|------|--------|
| `/horsewhip` | allowlist 内 | 圈外 |
| **`/horsewhip-lkback`** | **除 denied 外全部** | **denied 列表内** |

例：全仓 10 个文件，只禁 A → `paths: ["A.ts"]`，B–J 自由可改。

## Required MCP order

1. **`horsewhip_lock_lkback({ paths, task, userText })`** — `paths` 为禁止修改的文件（具体路径，非宽目录）
2. **`horsewhip_whip_ceremony({ phase: "lock" })`**
3. 编辑 **denied 以外** 的文件 → 每次写入后 `horsewhip_record_write({ path })`
4. **`horsewhip_task_complete`** — 提醒用户本人 `git commit`

## 扩 / 解禁

| 需求 | 工具 |
|------|------|
| 追加禁止文件 | `horsewhip_add_denied({ paths, grantedBy: "user" })` |
| 允许改某个已禁文件 | 问用户 → `horsewhip_remove_denied({ path, grantedBy: "user" })` → 重写 |

## 写盘被拦

读 `.git/horsewhip/edit-blocked.json`。路径在 denied 内 → 问用户是否 `remove_denied`，**不要**用 `expand_boundary`（那是白名单模式）。

## Forbidden

- 用 `lock_paths` / `lock_intent` 代替 lkback（语义相反）
- 未经用户同意修改 denied 内文件
- `git commit --no-verify` / 非 auto 模式代用户 commit

## Related

- 只允许改少数文件 → **`/horsewhip`**
- 全锁只新建 → **`/horsewhip-lock`**
- 清除全部边界 → 用户 **`/horsewhip-unlock`** + VS Code **全局解锁**
