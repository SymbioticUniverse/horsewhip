# Horsewhip MCP Server

Agent 程序化圈地；与插件共用 `.git/horsewhip/allowlist.json`。

## 快速安装

**不要手抄 JSON** — 推荐 VS Code 命令 **Horsewhip: 配置 Agent**；或在本仓库：

```bash
npm run setup:agent -- --project /path/to/your-app
```

会 build 本包、写入 `.cursor/mcp.json`（Cursor）与 **`.mcp.json`**（Claude Code / 赤兔）、链接 Skill。Claude 排错：[docs/claude-code.md](../../docs/claude-code.md)。

## 工具（18 个）

| 工具 | 说明 |
|------|------|
| `horsewhip_lock_intent` | 意图锁：preview → confirm → allowlist（核心/边缘分级） |
| `horsewhip_lock_decouple` | 解耦全锁：已跟踪只读，仅新建未跟踪文件 |
| `horsewhip_lock_append_only` | 追加模式全锁（Chitu grow 相） |
| `horsewhip_unlock_file` | 全锁模式下解锁单个已跟踪文件 |
| `horsewhip_lock_file` | 锁定单个文件到 allowlist |
| `horsewhip_lock_lkback` | **反向锁**：denylist，列表内只读 |
| `horsewhip_add_denied` | lkback：追加禁止文件 |
| `horsewhip_remove_denied` | lkback：用户同意后解禁单文件 |
| `horsewhip_unlock` | 全局解锁，清空 allowlist |
| `horsewhip_lock_paths` | 路径白名单（**最小范围**：具体文件或 ≥2 层子目录） |
| `horsewhip_get_boundary` | 读 allowlist + edit-blocked + session-audit |
| `horsewhip_expand_boundary` | 白名单模式合并路径（须已 locked） |
| `horsewhip_suggest_scope` | 按 touch glob 预览分区（不锁） |
| `horsewhip_record_write` | 记录圈内写入（审计链） |
| `horsewhip_whip_ceremony` | 鞭声 + UI（lock / expand） |
| `horsewhip_auto_commit` | 仅 `-auto` 命令：预检后暂存 |
| `horsewhip_finish_auto` | 仅 `-auto` 命令：守门通过后 commit |
| `horsewhip_task_complete` | 收工鞭声 |

## 本地开发

```bash
npm install
npm run build
npm test    # scopePolicy 单元测试
npm start   # stdio MCP
```

## Cursor / Vibecode（手动时）

```json
{
  "mcpServers": {
    "horsewhip": {
      "command": "node",
      "args": ["/ABS/PATH/horsewhip/agent/mcp/dist/index.js"],
      "env": { "HORSEWHIP_WORKSPACE": "${workspaceFolder}" }
    }
  }
}
```

## Claude Code / 赤兔（手动时）

项目根 **`.mcp.json`**（推荐 `alwaysLoad: true`）：

```json
{
  "mcpServers": {
    "horsewhip": {
      "command": "node",
      "args": ["/ABS/PATH/horsewhip/agent/mcp/dist/index.js"],
      "env": {
        "HORSEWHIP_WORKSPACE": "${CHITU_PROJECT_DIR}",
        "HORSEWHIP_MCP_VERSION": "3.2.2",
        "HORSEWHIP_MCP_HASH": "…"
      },
      "alwaysLoad": true
    }
  }
}
```

## npx（npm 发布后）

```json
{
  "mcpServers": {
    "horsewhip": {
      "command": "npx",
      "args": ["-y", "@horsewhip/mcp-server"],
      "env": { "HORSEWHIP_WORKSPACE": "${workspaceFolder}" }
    }
  }
}
```

或：`npm run setup:agent -- --project . --use-npx`

## 发布到 npm（维护者）

```bash
cd agent/mcp
npm run build
npm publish --access public
```

包名：`@horsewhip/mcp-server`

## 与插件

MCP 写 `allowlist.json` / `mcp-signal.json` / `session-audit.json` → 扩展 `boundaryMcpBridge` 监听 → 边界栏 + 鞭声 + 守门 + 守护记录。
