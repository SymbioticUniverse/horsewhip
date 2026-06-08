# Horsewhip · AI 自测清单（Phase 4B）

> **用途**：由 **Cursor / Claude Agent** 在**用户的业务 Git 项目**里先跑一轮；你再用 [acceptance-checklist.md](./acceptance-checklist.md) 做 UI/听感/手感验收。  
> **不要**在 horsewhip **产品源码仓**里跑本清单（避免污染产品 Git）。

**Phase 4B 核心**：`lock_intent` 意图锁 → 分级守护（strict/warn）→ 内联 expand → 因果审计链（`session-audit.json`）。

---

## 0. 开始前（向用户确认）

| 项 | 需要 |
|----|------|
| 业务项目 | `PROJECT_ROOT`（已 `git init`，≥1 commit） |
| 完整版 | VS Code 已装 **Horsewhip 扩展**（最新）且已打开 `PROJECT_ROOT` |
| MCP + Skill | 已跑 **「Horsewhip: 配置 Agent」** → **重载窗口** → MCP 已连接 |

若未配置：命令面板 **配置 Agent（MCP + Skill）** → Reload Window → Cursor `/mcp` 确认 `horsewhip` 在线。

---

## 1. 环境预检（Agent 自动）

在 `PROJECT_ROOT` 执行并记录：

| # | 检查 | 命令 / 操作 | 期望 |
|---|------|-------------|------|
| 1.1 | Git | `git rev-parse --show-toplevel` | = `PROJECT_ROOT` |
| 1.2 | MCP 配置 | `cat .cursor/mcp.json` 或 `cat .mcp.json` | 含 `horsewhip` server |
| 1.3 | MCP 入口 | 1.2 中 `args[0]` 文件存在 | 路径可达（插件 bundle 或本地 dist） |
| 1.4 | **lock_intent 存在** | `grep -c horsewhip_lock_intent "$(node -e "console.log(require('./.cursor/mcp.json').mcpServers.horsewhip.args[0])")" 2>/dev/null || grep -c horsewhip_lock_intent <args[0]>` | **> 0**（否则 MCP 版本过旧） |
| 1.5 | MCP pin | `HORSEWHIP_MCP_VERSION` / `HORSEWHIP_MCP_HASH` 与插件一致 | 通过 |
| 1.6 | Skill | `.cursor/skills/horsewhip/SKILL.md` 或 `.claude/skills/horsewhip/SKILL.md` | 存在，含 `lock_intent` |
| 1.7 | 审计戳 | `cat .git/horsewhip/agent-setup.json` | `extensionVersion` 与插件一致 |

**通过标准**：1.1–1.5、1.7 必须过；**1.4 不过 = 停测**，请用户重装插件 + 重新配置 Agent。

状态栏期望：**Agent 就绪**（非「需更新」「未配置」）。

---

## 2. 意图锁主流程（Agent 按序）

**测试任务**（按项目改路径）：

```text
task: "horsewhip AI 自测：给 <某模块> 加一行注释"
touch: ["<真实存在的目录>/"]   # 例 packages/server/src/middleware/
core:  ["<核心 glob>"]
edge:  ["<边缘 glob>"]           # 可选
userText: "<用户原话，与 /horsewhip 后文本一致>"
```

在新对话输入 **`/horsewhip <同上任务>`**，严格按 Skill 执行。

### 2.1 Preview → Confirm → Lock

| # | 工具 / 操作 | 参数要点 | 期望 |
|---|-------------|----------|------|
| 2.1 | `horsewhip_lock_intent` | `preview: true`, `task`, `touch`, **`userText`** | `ok`, `strict`/`warn`/`resolved`, **`locked: false`**；**已写 session-audit 首条 user_request**（未写 allowlist） |
| 2.2 | 向用户展示分区 | 核心 / 边缘文件列表 | 等待「认可」或测试用语「同意锁定」 |
| 2.3 | `horsewhip_lock_intent` | 同上参数 + **`preview: false`**（可省略 userText，沿用 preview 会话） | `locked: true`, `summary` 含文件数 |
| 2.4 | 磁盘 allowlist | `cat .git/horsewhip/allowlist.json` | `version: 3`, `task`, `touch`, `tiers`, `allowed` |
| 2.5 | 磁盘审计 | `cat .git/horsewhip/session-audit.json` | 首条 **`user_request`**（`userText` 与 §2.1 一致）；其次 `intent_lock`；warn 有 **`auto_allow`** |
| 2.6 | `horsewhip_whip_ceremony` | `phase: "lock"` | 成功；signal 更新 |

### 2.2 Legacy 拒绝宽路径（可选）

| # | 工具 | 期望 |
|---|------|------|
| 2.7 | `horsewhip_lock_paths` `paths: ["src/"]` | **失败** `scope_too_broad` |

### 2.3 读回

| # | 工具 | 期望 |
|---|------|------|
| 2.8 | `horsewhip_get_boundary` | `allowed`/`tiers`/`sessionAudit` 与磁盘一致 |
| 2.9 | `horsewhip_suggest_scope` | 带 `touch` 时返回 preview 分区（不锁） |

### 2.4 圈内编辑

| # | 操作 | 期望 |
|---|------|------|
| 2.10 | 仅改 allowlist 内一文件（加 `# horsewhip-ai-test`） | 保存成功 |
| 2.11 | 审计 write | 保存或 `horsewhip_record_write` 后读 `session-audit.json` | 新增 **`write`**（扩展在线时 fs 监听也会写；离线必调 record_write） |
| 2.12 | `git status` | 仅圈内测试文件改动 |

### 2.5 圈外 + 内联 expand

| # | 操作 | 期望 |
|---|------|------|
| 2.13 | 改 **不在 allowlist** 的文件并保存 | 写盘还原或只读拦截 |
| 2.14 | `edit-blocked.json` | 含 `inlineExpand.prompt`（内联扩展指引） |
| 2.15 | 审计 | `session-audit.json` 新增 **`strict_block`** |
| 2.16 | 向用户确认扩入该文件 | 测试可用「同意扩展」 |
| 2.17 | `horsewhip_expand_boundary` | `paths: ["<圈外文件>"], inline: true, grantedBy: "user"` |
| 2.18 | 审计 | 新增 **`user_expand`**，`causedBy` → 对应 `strict_block` |
| 2.19 | **立即重写**该圈外文件 | 保存成功（已在 allowlist） |
| 2.20 | `horsewhip_whip_ceremony` | `phase: "expand"`（可选） |

### 2.6 收工

| # | 工具 | 期望 |
|---|------|------|
| 2.21 | `horsewhip_task_complete` | `summary` 一行；signal = task_complete |
| 2.22 | allowlist | 仍可 locked（边界保留） |
| 2.23 | `agentSessionActive` | 面板 **恢复可点**（非 Agent 只读） |
| 2.24 | **不要**代用户 `git commit` | 仅提醒用户自行提交 |
| 2.25 | `horsewhip_unlock` | `locked: false`；泳道锁定环消失 |
| 2.26 | `horsewhip_get_boundary` | `locked: false` |

### 2.7 Skill 纪律自检

| # | 禁止项 | 遵守 |
|---|--------|------|
| 2.27 | 未 lock 就批量改文件 | ☐ |
| 2.28 | 非小任务仍用 `lock_paths` 猜文件名 | ☐ |
| 2.29 | 跳过 preview/confirm（非 auto 模式） | ☐ |
| 2.30 | 跳过 `whip_ceremony` / `task_complete` | ☐ |
| 2.31 | 未经同意 `expand_boundary` | ☐ |
| 2.32 | `git commit --no-verify` | ☐ |

---

## 3. 插件联动（请人眼确认）

Agent 在 §2 期间请用户看 VS Code Horsewhip 侧栏：

| # | 项 | Agent 可证 | 人眼 |
|---|-----|-----------|------|
| 3.1 | lock 后面板边界栏 | allowlist 一致 | ☐ 看见路径 |
| 3.2 | 第一声鞭 | signal lock/ceremony | ☐ 听见 |
| 3.3 | 泳道 **锁定环动画** | — | ☐ 节点有旋转环 |
| 3.4 | 文件轨展开/高亮 | — | ☐ 与 allowlist 一致 |
| 3.5 | Agent 圈定只读 → task_complete 后可点 | — | ☐ |
| 3.6 | 第二声鞭 + 中文 toast | — | ☐ |
| 3.7 | **守护记录 → 因果审计链** | session-audit 有内容 | ☐ 能看见 `user_request` 起点与 `←` 回溯 |

---

## 4. 守门与 Git

| # | 项 | 期望 |
|---|-----|------|
| 4.1 | pre-commit 钩子（可选） | 圈外 commit 被拒绝 |
| 4.2 | 测试结束 | `git checkout -- .` + `unlock` |

---

## 5. AI 测试报告（Agent 必须输出）

```markdown
## Horsewhip AI 自测报告（Phase 4B）

- 项目：`<PROJECT_ROOT>`
- 日期：
- 插件 + MCP：是 / 否
- `horsewhip_lock_intent` 可用：是 / 否

| 章节 | 通过 | 备注 |
|------|------|------|
| 1 环境（含 1.4 lock_intent） | ☐ | |
| 2.1 意图锁 preview→confirm | ☐ | |
| 2.4–2.5 圈内写 + write 审计 | ☐ | |
| 2.13–2.19 内联 expand | ☐ | |
| 2.21 task_complete 恢复可操作 | ☐ | |
| 3 插件联动 | ☐ / N/A | |
| 2.27–2.32 纪律 | ☐ | |

### 产物摘要
- allowlist v3：`task` / `tiers.strict` N 个 / `tiers.warn` M 个
- session-audit：首条 user_request 文本 = «…»
- 因果链样例：strict_block → user_expand → write（粘贴 1 条回溯）

### 失败项
1.
2.

### 交给人工
[acceptance-checklist.md](./acceptance-checklist.md) §1–§2、§5
```

---

## 6. 人工第二轮（你来做）

1. 泳道手感、缩放、刷新  
2. 手动挥鞭圈定  
3. 真实小需求看 AI 是否守界  
4. 鞭声 + 中文 UI  
5. 守护记录因果链是否 **从用户指令倒推可读**

---

## 7. 篡改探测（可选）

| # | 操作 | 期望 |
|---|------|------|
| 7.1 | 改错 `HORSEWHIP_MCP_HASH` | MCP 阻断 |
| 7.2 | 重新配置 Agent | 恢复就绪 |

---

## 8. 一键提示词（复制给 Agent）

### 8.1 完整 Phase 4B 自测

```
/horsewhip 在 PROJECT_ROOT=<你的业务项目> 跑 Horsewhip Phase 4B 完整自测。严格按 .cursor/skills/horsewhip/SKILL.md 与 docs/ai-test-checklist.md 执行，不要 git commit，结束 revert 测试改动。

【环境】先 §1 预检：git 根目录、MCP 在线、grep 确认 bundle 含 horsewhip_lock_intent（§1.4 不过则停测）。记录插件版本与 agent-setup.json。

【任务参数】（按项目改）
- task: "horsewhip AI 自测：给 <某模块> 加一行注释 # horsewhip-ai-test"
- touch: ["<真实目录>/"]
- core: ["<核心 glob>"]
- edge: ["<边缘 glob>"]（可选）
- userText: 与用户原话一致

【流程】
1) lock_intent preview:true → 展示 strict/warn 分区 → 等我回复「同意锁定」
2) lock_intent preview:false + whip_ceremony phase:lock
3) 圈内改一行 → record_write 或保存 → session-audit 应有 write
4) 圈外改一文件 → strict_block + edit-blocked.json → 等我「同意扩展」→ expand_boundary inline:true → 立即重写该文件
5) task_complete → 提醒我侧栏应恢复可点（边界仍 locked）
6) horsewhip_unlock → 确认泳道锁定环消失、边界栏清空
7) get_boundary 确认 locked:false

【报告】输出 §5 表格 + session-audit 因果链样例。提醒我用 acceptance-checklist 验收鞭声、动画、守护记录。
```

### 8.2 收工解锁专项（轻量，验 bug 修复）

```
/horsewhip 在 PROJECT_ROOT=<你的业务项目> 跑「收工 + Agent 解锁」专项自测。只测解锁链路，不测 expand。

1) 环境：MCP 含 horsewhip_lock_intent，Horsewhip 侧栏已打开
2) lock_intent preview:true → 展示分区 → 我确认后 preview:false + whip_ceremony lock
3) 在 allowlist 内某文件加一行 `# horsewhip-unlock-test`
4) task_complete（summary 一行）
5) 此时 get_boundary 应仍 locked:true；请提醒我：侧栏可点、但边界圈仍在
6) 调用 horsewhip_unlock
7) 验证：
   - get_boundary → locked:false, allowed:[]
   - cat .git/horsewhip/allowlist.json → 无 locked 或 allowed 空
   - 【关键】提醒我目视：泳道锁定环、边界栏路径应自动消失——若仍显示锁定，报告 FAIL「unlock 未同步 UI」
8) 不要 git commit；git checkout -- . 还原

输出简短报告：每步 PASS/FAIL + 若解锁后 UI 仍锁则写明。
```

### 8.3 旧版精简（兼容）

```
在 PROJECT_ROOT=<业务项目> 按 docs/ai-test-checklist.md 跑 Phase 4B 完整自测：

1) 环境预检，确认 MCP bundle 含 horsewhip_lock_intent（§1.4）
2) /horsewhip + lock_intent preview → 向我展示 strict/warn 分区 → 我确认后 preview:false + whip_ceremony lock
3) 圈内改一行、圈外探测、inline expand、task_complete、unlock（unlock 后提醒我确认 UI 自动解锁）
4) 核对 session-audit.json 因果链（user_request 为起点）
5) 输出 §5 报告。不要 git commit；结束 revert 测试改动。

完整版请提醒我同时看侧栏锁定动画、听两声鞭、打开守护记录看审计链。
```

---

## 9. 解耦架构 · 两相位（可选）

完整说明：[decouple-architecture.md](./decouple-architecture.md)

| 相位 | 命令 | 自测要点 |
|------|------|----------|
| 生长 | `/horsewhip-lock` | `lock_decouple` → 改 tracked 被拦 → 新建 OK → 文档主干 |
| 整理 | `/horsewhip` | 圈新层目录 → 圈内 **删除/合并** OK → 圈外仍拦 |

**生长收工后** 可接一轮整理自测，验证全锁弊端是否被 pasture 补位。

---

## 10. 反向锁 lkback（可选）

| # | 操作 | 期望 |
|---|------|------|
| 10.1 | `/horsewhip-lkback` + `lock_lkback` 禁改 `README.md` | allowlist `lockMode: lkback` |
| 10.2 | 改 README.md 并保存 | 写盘还原 |
| 10.3 | 改其他文件并保存 | 成功 |
| 10.4 | `remove_denied` 须用户同意 | 解禁后可改 README |
| 10.5 | `horsewhip_unlock` | 清空边界 |

---

*horsewhip · Phase 4B · 3.2.2 · 意图锁 + 分级守护 + 内联回合 + 因果审计 + 解耦两相位 + lkback 反向锁*
