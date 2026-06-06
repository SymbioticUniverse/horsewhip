<div align="center">

# Horsewhip

**For that horse that keeps trampling your codebase**

### AI 动手前的边界尺 · 文件泳道 + 两重鞭守门

**泳道**看清动哪、哪一版。**挥鞭**圈定跑马范围。**写盘 / commit** 圈外即拦、可自动还原。  
**插件**仅上架 [VS Code 扩展市场](#安装完整版)。完整版 = **VS Code 插件 + Vibecode（MCP + Skill）**。

<br>

[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-3.0.0-orange.svg)](https://github.com/waitamomentC/horsewhip/releases)
[![Install](https://img.shields.io/badge/VS%20Code-Marketplace-007ACC?style=flat&logo=visualstudiocode&logoColor=white)](#安装完整版)
[![Demo](https://img.shields.io/badge/Demo-Video%20Soon-9ca3af?style=flat)](#demo)

<br>

| 痛点 | Horsewhip |
|:---:|:---:|
| AI 改飞 B、C | 圈外写盘还原，commit 兜底 |
| 不知道动了哪一版 | 泳道 **Cn** + 文件 **Vn** |
| 贴长文约束 AI | **挥鞭圈定** → 仅圈内可改 |

</div>

---

也可**只装插件**（泳道手动挥鞭），或**只配 Vibecode 的 MCP + Skill**；

均在**你的业务 Git 项目**里使用，不要在本 horsewhip 源码仓里试 Agent。

---

## 安装（完整版）

**前提：** 业务项目是 Git 仓库；本机 **Node 18+**。

| # | 操作 |
|:-:|------|
| 1 | **VS Code** → 扩展市场搜 **Horsewhip** → 安装 → 重载 |
| 2 | 打开业务 Git 项目 → **配置 Agent**（插件写 `.git/horsewhip/` + 赤兔 `.mcp.json`）→ 重载 |
| 3 | 若用 Cursor 斜杠命令，可选 `npm run setup:agent` 写入 `.cursor` Skill |

插件 VSIX **内嵌 MCP + Skill**。插件写入 **赤兔 `.mcp.json`（alwaysLoad）**；**不**写入 `.cursor` / `.claude` Skill。Cursor 侧可选 `npm run setup:agent`。

**备选（开发者 / CI）：** 在本仓库执行 `npm run setup:agent -- --project /path/to/your-app`，或指定扩展目录：

```bash
git clone https://github.com/waitamomentC/horsewhip.git
cd horsewhip && npm run build:extension
npm run setup:agent -- --project /path/to/your-app --from-extension ./extension
```

脚本会写入 **`.cursor/mcp.json`（Cursor）**、Skill、斜杠命令；也会合并 **`.mcp.json`**（与插件一致）。赤兔用户通常只需插件「配置 Agent」。Claude 排错见 [docs/claude-code.md](./docs/claude-code.md)。

`.git/horsewhip/` 为本地守门数据，**勿提交**到业务仓库。

---

## 完整版怎么用（Vibecode）

### 架构

Agent 不画 UI。MCP 写 `.git/horsewhip/`；**VS Code 插件**监听 → 守门 + 边界栏 + 鞭声。

```mermaid
flowchart TB
  subgraph you [你]
    VC[Vibecode 对话]
    Panel[Horsewhip 面板]
    Git[本人 git commit]
  end
  subgraph agent [Agent]
    Skill[horsewhip SKILL]
    Tools[MCP 工具]
  end
  subgraph disk [.git/horsewhip/]
    AL[allowlist.json]
    SIG[mcp-signal.json]
  end
  subgraph ext [VS Code 插件]
    Mem[守门]
    WV[边界栏 + 鞭声]
  end

  VC --> Skill --> Tools --> AL
  Tools --> SIG
  AL --> Mem
  SIG --> WV
  WV --> Panel
  Mem --> Git
```

### 一次任务

```mermaid
sequenceDiagram
  participant U as 你
  participant V as Vibecode
  participant A as Agent
  participant M as MCP
  participant E as 插件

  U->>V: 描述需求
  A->>M: lock_paths
  M->>E: allowlist
  A->>M: whip_ceremony lock
  M->>E: 鞭1 + 边界栏
  A->>A: 只改圈内文件
  alt 改圈外
    E-->>A: 还原
    A->>U: 是否扩圈?
  end
  A->>M: task_complete
  M->>E: 鞭2
  U->>U: 本人 git commit
  U->>E: 刷新泳道
```

| 阶段 | Agent | 你 |
|------|-------|-----|
| 开任务 | 输入 **`/horsewhip <任务>`** 强制走 Skill（普通对话不会自动圈地） | Vibecode 描述需求；可开 Horsewhip 面板 |
| 圈地 | `lock_paths` | 边界栏显示路径 |
| 开工 | `whip_ceremony` lock | **第一声鞭** |
| 改码 | 只动 allowlist 内 | 圈外保存被还原 |
| 越界 | 须问你 | 同意 → `expand_boundary` |
| 收工 | `task_complete` | **第二声鞭**；**你本人 commit** |
| 换任务 | 可选 `unlock` | 泳道空白 / 解锁 |

### 两相位：生长 + 整理

| 命令 | 相位 | 一句话 |
|------|------|--------|
| **`/horsewhip-lock`** | **生长** | 全锁，只新建；**用户 commit** |
| **`/horsewhip-lock-auto`** | **生长 · 全自动** | 全锁 + **`finish_auto` 代 commit**（显式 opt-in）；**push 仍本人** |
| **`/horsewhip`** | **整理 / 圈定** | 圈内可删可并 refactor |
| **`/horsewhip-auto`** | **整理 · 全自动** | 圈定整理 + **`finish_auto` 代 commit**（显式 opt-in）；**push 仍本人** |

**全锁生长，挥鞭整理。** 详见 [docs/decouple-architecture.md](./docs/decouple-architecture.md)。

MCP 工具：`lock_intent` · `lock_decouple` · `lock_paths` · `unlock` · `get_boundary` · `expand_boundary` · `record_write` · `whip_ceremony` · `task_complete` · `auto_commit` · `finish_auto`。  
Skill：`horsewhip` · `horsewhip-lock` · `horsewhip-lock-auto` · `horsewhip-auto`

---

## 两重鞭子（核心）

**未圈定 → 全库不可改；已圈定 → 仅 allowlist 内可改。**

| 鞭 | 含义 | 拦在哪 |
|----|------|--------|
| **挥鞭圈定** | 瞄准环锁定 **commit + 分支 + 路径**（或 MCP 写 allowlist） | 未圈定只读；圈外不可改 |
| **写盘守门** | 圈外或未圈定 → **`git` 还原**（含 Vibecode Agent 直写） | 可写 `edit-blocked.json` |
| **commit 兜底** | `pre-commit` + 面板提交 | 防绕过 IDE 提交 |

设置：[docs/boundary-guard.md](./docs/boundary-guard.md) · 操作细节：[docs/user-guide.md](./docs/user-guide.md)

---

## 能做什么

| 时机 | 能力 |
|------|------|
| 圈地 | 挥鞭或 MCP lock |
| 事中 | 两重鞭；越界还原 |
| 事后 | 刷新泳道，看 **Cn / Vn** |
| 预览 | 检出并运行 → 恢复工作区 |

---

## Not GitGraph

| | GitGraph | Horsewhip |
|---|----------|-----------|
| 问题 | 分支 merge | **AI 会不会改飞** |
| 横轴 | commit 时间 | **上传序 Cn** |
| 纵轴 | 分支 | **文件泳道** |

---

## Demo

> 视频即将发布。

---

## Documentation

| 文档 | 内容 |
|------|------|
| [docs/agent-setup.md](./docs/agent-setup.md) | **Agent 配置** — 一键 MCP + Skill、升级、诊断 |
| [docs/claude-code.md](./docs/claude-code.md) | Claude Code MCP / Skill 配置与排错 |
| [docs/ai-test-checklist.md](./docs/ai-test-checklist.md) | **AI 先跑**的自测清单（MCP + Skill） |
| [docs/acceptance-checklist.md](./docs/acceptance-checklist.md) | **人工**验收清单（插件 UI/协议） |
| [docs/guard-record.md](./docs/guard-record.md) | **守护记录** — 越界统计（Phase 1）+ Phase 2 计划 |
| [docs/user-guide.md](./docs/user-guide.md) | 泳道与挥鞭 |
| [docs/trust-model.md](./docs/trust-model.md) | **信任模型** — MCP 非沙箱、分发弱点、加固与 roadmap |
| [docs/boundary-guard.md](./docs/boundary-guard.md) | 守门 |
| [agent/README.md](./agent/README.md) | MCP / 脚本 |
| [extension/README.md](./extension/README.md) | 插件 |

---

## For Developers

泳道 UI 仅随 **VS Code 扩展** 分发（`src/app` → `script.js` → `extension/media/`），无独立浏览器站点。

```bash
npm run build:extension
npm run build:mcp
npm run setup:agent -- --project /path/to/your-app
```

`extension/` 目录 **F5** 调试。

---

## 软著与国内 Git 登记（简要）

Horsewhip 默认要求 **Agent 不代你提交 Git 历史**；`/horsewhip-lock-auto` 虽可在收工时自动 `git commit`，**`git push` 仍请本人完成**。

| 操作 | 谁来做 | 说明 |
|------|--------|------|
| **`git commit`** | **默认：本人** | `/horsewhip`、`/horsewhip-lock` 收工后自行 commit |
| **`git commit`** | **可选：Agent** | 仅当用户显式使用 **`/horsewhip-lock-auto`**（`horsewhip_finish_auto`）；仍走 pre-commit 守门，禁止 `--no-verify` |
| **`git push`** | **始终：本人** | 勿让 Agent 代 push；与国内软著登记、公开仓库作者归属一致 |

**为何 push 必须本人：** 软著与常见登记材料需要可核验的 **提交者 / 推送者** 与开发过程记录；Agent 代 push 会模糊「谁在何时以何种身份发布代码」，也不利于你本人核对 diff 后再对外发布。

**建议流程：** Agent 收工（或 `-auto` commit）→ **你在本地看 diff / 泳道** → **本人 `git push`**（有 `origin` 时）。

登记材料可参考：挥鞭圈定记录、越界拦截、泳道 **Cn / Vn** 截图、`.git/horsewhip/session-audit.json` 因果链（本地，勿提交业务仓）。

---

## License

[GNU AGPL-3.0](./LICENSE)

---

<div align="center">

**[github.com/waitamomentC/horsewhip](https://github.com/waitamomentC/horsewhip)**

*两重鞭 · VS Code 插件 + Vibecode 完整版*

</div>
