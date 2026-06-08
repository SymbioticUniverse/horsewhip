---
name: horsewhip-unlock
description: >-
  MANDATORY when user types /horsewhip-unlock. Global unlock — clear all boundary
  locks via horsewhip_unlock MCP tool.
  Triggers: /horsewhip-unlock, global unlock, 全局解锁, unlock.
---

# `/horsewhip-unlock` — 全局解锁

## Required MCP order

1. **`horsewhip_unlock()`** — 清空 allowlist，同步插件 UI
2. 提醒用户确认：泳道锁定环消失、边界栏路径清空

## What global unlock clears

- Pasture allowlist (`/horsewhip`)
- Full lock (`/horsewhip-lock`)
- Lkback denylist (`/horsewhip-lkback`)
- Append-only / decouple modes

After unlock: **all files editable** until the user starts a new boundary workflow.

## Alternative (user manual)

用户也可自行执行 VS Code **`Horsewhip: 全局解锁`**（`horsewhip.globalUnlock`）或泳道顶栏 **「解锁」** 按钮。Agent 收到 `/horsewhip-unlock` 时应优先调用 MCP，不必让用户手动点。

## Forbidden

- Writing `.git/horsewhip/allowlist.json` yourself to "unlock"
- Assuming unlock happened without calling `horsewhip_unlock` or user confirmation
