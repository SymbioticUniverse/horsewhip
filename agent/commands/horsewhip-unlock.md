# `/horsewhip-unlock`

**全局解锁** — 清除所有边界，恢复全库可改。

## Agent 必须

1. **`horsewhip_unlock()`** — 清空 allowlist（白名单 / 全锁 / lkback 反向锁）
2. 提醒用户确认：泳道锁定环消失、边界栏清空
3. 等用户确认后，再继续协助改码（新任务须重新圈定）

用户也可自行执行 VS Code **Horsewhip: 全局解锁**（`horsewhip.globalUnlock`）或泳道顶栏 **「解锁」** 按钮，效果相同。
