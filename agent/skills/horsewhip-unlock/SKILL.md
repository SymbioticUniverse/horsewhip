---
name: horsewhip-unlock
description: >-
  When user types /horsewhip-unlock. USER-ONLY global unlock — Agent must NOT
  call MCP to unlock. Direct user to VS Code command horsewhip.globalUnlock.
  Triggers: /horsewhip-unlock, global unlock, 全局解锁.
---

# `/horsewhip-unlock` — 用户全局解锁

## Hard rule

**Agent 无权全局解锁。** 不得调用任何 MCP 工具来清除边界。

## When user sends `/horsewhip-unlock`

1. Reply that unlock is **user-only**
2. Ask them to run VS Code: **`Horsewhip: 全局解锁`** (`horsewhip.globalUnlock`)
3. Or use the **解锁** button on the Horsewhip timeline boundary bar
4. Wait for user confirmation before editing files again

## What global unlock clears

- Pasture allowlist (`/horsewhip`)
- Full lock (`/horsewhip-lock`)
- Lkback denylist (`/horsewhip-lkback`)
- Append-only / decouple modes

After unlock: **all files editable** until the user starts a new boundary workflow.

## Forbidden

- Calling removed MCP `horsewhip_unlock`
- Writing `.git/horsewhip/allowlist.json` yourself to "unlock"
- Assuming unlock happened without user confirmation
