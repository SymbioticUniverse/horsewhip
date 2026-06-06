# `/horsewhip-unlock`

**用户专用全局解锁** — Agent **禁止**调用任何 MCP 解锁/圈地工具。

## Agent 必须

1. **不要**调用 `horsewhip_unlock`（已移除）或任何 MCP 来解锁
2. 告知用户在本机执行 VS Code 命令：**`Horsewhip: 全局解锁`**（命令 ID: `horsewhip.globalUnlock`）
   - 或：`Cmd+Shift+P` / `Ctrl+Shift+P` → 输入「全局解锁」
   - 或：Horsewhip 泳道顶栏 **「解锁」** 按钮
3. 等用户确认已解锁后，再继续协助改码（仍须新任务重新圈定）

全局解锁 = 清除所有边界（白名单 / 全锁 / lkback 反向锁），恢复全库可改。
