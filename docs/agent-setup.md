# Horsewhip Agent 配置指南

完整版 = **VS Code 插件** + **MCP Server** + **Skill**。3.0.0 起 MCP 与 Skill **内嵌在插件 VSIX**（当前扩展 **3.2.3**，MCP **18 工具**）。

**3.2.x 分工（当前扩展 3.2.3）：**

- **插件** → `.git/horsewhip/` + **赤兔 `.mcp.json`**（`alwaysLoad`）
- **CLI（可选）** → `.cursor/mcp.json`、Skill、斜杠命令

**赤兔**：[github.com/SymbioticUniverse/chitu](https://github.com/SymbioticUniverse/chitu)

**Node.js（3.2.3+）：** 打开 Git 工作区后插件**自动检测** Node 并安装 pre-commit 守门钩子（PATH → 常见路径 → Cursor/VS Code 内置 Node）。状态栏显示 **Node 就绪** / **缺少 Node.js**；命令 **Horsewhip: 检查 Node.js 环境**。可选设置 `horsewhip.node.path` 指定可执行文件路径。官方仓库：[SymbioticUniverse/horsewhip](https://github.com/SymbioticUniverse/horsewhip)。

---

## 一句话入门

| 你要做的 | 操作 |
|----------|------|
| 赤兔 / Claude Code | 命令面板 → **Horsewhip: 配置 Agent** → 重载 → 会话内 `/mcp` 批准 |
| Cursor 斜杠命令 | 上一步 + `npm run setup:agent -- --from-extension "<扩展目录>" --project .` |
| 让 AI 配 | **复制 Agent 一句话配置指令** → 粘贴给 Agent |

推荐句式（见 `bundled-agent.json` 的 `userPrompt`）：

```text
我已在 VS Code/Cursor 安装 Horsewhip 插件。请执行 VS Code 命令「Horsewhip: 配置 Agent」（horsewhip.setupAgent），插件会写入 .git/horsewhip/ 与赤兔 .mcp.json。若用 Cursor 还需 Skill，在 horsewhip 源码仓运行 setup:agent。完成后重载窗口。
```

---

## 推荐流程

| 步骤 | 操作 |
|:----:|------|
| 1 | Marketplace 安装 **Horsewhip** 并重载 |
| 2 | 打开 **Git 业务项目** |
| 3 | 命令面板 → **Horsewhip: 配置 Agent** |
| 4 | 重载窗口 |
| 5 | **赤兔 / Claude Code**：`/mcp` 批准 `horsewhip` |
| 6 | **（可选）Cursor**：`npm run setup:agent` 写入 Skill 与 `.cursor/mcp.json` |

---

## 插件写入

| 路径 | 用途 |
|------|------|
| `.git/horsewhip/agent-setup.json` | 配置审计戳（勿提交） |
| `.git/horsewhip/bundled-agent.json` | 内嵌路径 + 一句话指令（勿提交） |
| **`.mcp.json`** | **赤兔 / Claude Code MCP**（`${CHITU_PROJECT_DIR}`，`alwaysLoad: true`） |

**插件不写入**：`.cursor/mcp.json`、`.cursor/skills/`、`.claude/skills/`、斜杠命令。

### 赤兔 `.mcp.json` 示例

```json
{
  "mcpServers": {
    "horsewhip": {
      "command": "node",
      "args": ["/path/to/extension/media/mcp/dist/index.js"],
      "env": {
        "HORSEWHIP_WORKSPACE": "${CHITU_PROJECT_DIR}",
        "HORSEWHIP_MCP_VERSION": "3.2.3",
        "HORSEWHIP_MCP_HASH": "…"
      },
      "alwaysLoad": true
    }
  }
}
```

---

## CLI 写入（Cursor，可选）

```bash
npm run setup:agent -- --project /path/to/app --from-extension ./extension
```

| 路径 | 用途 |
|------|------|
| `.cursor/mcp.json` | Cursor / Vibecode（`${workspaceFolder}`） |
| `.cursor/skills/horsewhip*`、`.claude/skills/horsewhip*` | Skill |
| `.cursor/commands/horsewhip*.md` | 斜杠命令 |

CLI **也会**合并 `.mcp.json`（与插件一致）；赤兔用户通常只需插件。

---

## 插件设置

| 设置 | 默认 | 说明 |
|------|------|------|
| `horsewhip.agent.validateOnOpen` | `true` | 校验 stamp + `.mcp.json` |
| `horsewhip.agent.autoFixOnUpgrade` | `true` | 升级后自动重写 stamp 与 `.mcp.json` |

---

## 故障排查

| 现象 | 处理 |
|------|------|
| 状态栏「未配置 Agent」 | **配置 Agent** |
| 赤兔无 horsewhip 工具 | 确认 `.mcp.json` 含 `alwaysLoad: true`；重跑 **配置 Agent** |
| 状态栏「MCP 已阻断」 | `stale_hash`；**配置 Agent** 并重载 |
| Cursor 无 `/horsewhip` | 运行 `setup:agent` 复制 Skill/命令 |

---

## 架构

```mermaid
flowchart LR
  VSIX[Horsewhip VSIX]
  VSIX --> Ext[扩展宿主]
  VSIX --> MCPb[media/mcp]
  Ext -->|setupAgent| Meta[.git/horsewhip + .mcp.json]
  CLI[setup:agent 可选]
  MCPb --> Meta
  CLI --> Cursor[.cursor + skills]
  Meta --> Chitu[赤兔 / Claude Code]
  Cursor --> Agent[Cursor Agent]
  Ext -->|校验/状态栏| Meta
```

---

*horsewhip · Agent 分发 · 3.2.3*
