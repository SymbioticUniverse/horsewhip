# Horsewhip Agent 配置

> **VS Code 插件**写入 `.git/horsewhip/` 与 **赤兔 `.mcp.json`**（`alwaysLoad`）。  
> **不**写入 `.cursor` / `.claude`（Skill、斜杠命令）；Cursor 侧可选 CLI。

## 步骤 1 — 插件（VS Code 命令）

```text
Horsewhip: 配置 Agent
```

命令 ID：`horsewhip.setupAgent`

写入：

- `.git/horsewhip/agent-setup.json`、`bundled-agent.json`
- `.mcp.json`（`HORSEWHIP_WORKSPACE=${CHITU_PROJECT_DIR}`，`alwaysLoad: true`）

## 步骤 2 — Cursor Skill（可选，终端）

仅在使用 **Cursor / Vibecode** 且需要 `/horsewhip` 斜杠命令时：

```bash
npm run setup:agent -- --project /path/to/your-git-app --from-extension "/path/to/horsewhip/extension"
```

写入：

- `.cursor/mcp.json`
- `.cursor/skills/horsewhip*`、`.claude/skills/horsewhip*`
- `.cursor/commands/horsewhip*.md`、`.claude/commands/horsewhip*.md`

**赤兔用户可跳过步骤 2** — MCP 已由插件写入 `.mcp.json`。

## 复制给 AI 的一句话

见 `.git/horsewhip/bundled-agent.json` 中的 `userPrompt` / `externalSetupCommand`。
