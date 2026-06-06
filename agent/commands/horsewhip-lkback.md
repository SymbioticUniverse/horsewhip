# `/horsewhip-lkback`

**Active.** Read `.cursor/skills/horsewhip-lkback/SKILL.md` and follow the MCP order strictly.

## Hard rule

**Reverse lock** — paths in `denied` are **read-only**; **all other files** may be edited.

## Order

1. `horsewhip_lock_lkback({ paths, task, userText })`
2. `horsewhip_whip_ceremony` lock
3. Edit files **outside** denied + `record_write`
4. `task_complete`

Task = text after `/horsewhip-lkback`.
