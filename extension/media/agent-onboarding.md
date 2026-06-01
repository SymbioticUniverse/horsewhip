# Horsewhip Agent — 从插件一键加载（MCP + Skill）

> MCP、Skill、斜杠命令 **均已内嵌在 Horsewhip VSIX**（`extension/media/`）。  
> 无需 clone horsewhip 产品仓库。

## 给用户：复制下面任一句给 AI

### 方式 A — 推荐（VS Code 命令，零路径）

```text
我已在 VS Code/Cursor 安装 Horsewhip 插件。请在本项目执行 VS Code 命令「Horsewhip: 配置 Agent（MCP + Skill）」（命令 ID: horsewhip.setupAgent），完成后提醒我重载窗口并在 MCP 设置里启用 horsewhip。改代码前请用 /horsewhip、/horsewhip-lock、/horsewhip-lock-auto 或 /horsewhip-auto。
```

### 方式 B — AI 可跑终端时

先读 `.git/horsewhip/bundled-agent.json`（扩展打开 Git 项目后自动写入），再执行其中的 `setupScript`：

```text
请从 Horsewhip 插件内嵌包配置 Agent：读取 .git/horsewhip/bundled-agent.json，对当前 Git 项目运行 setupScript（node …/setup-agent-from-bundle.mjs --project .），然后提醒我重载窗口。
```

## 插件内嵌路径（供诊断）

| 资源 | 相对扩展根目录 |
|------|----------------|
| MCP | `media/mcp/dist/index.js` |
| Skill | `media/skills/horsewhip/SKILL.md` |
| 斜杠命令 | `media/commands/horsewhip.md` |
| CLI 配置脚本 | `media/setup-agent-from-bundle.mjs` |

## 配置完成后项目内会有

- `.cursor/mcp.json`、`.mcp.json`
- `.cursor/skills/horsewhip/`、`.claude/skills/horsewhip/`
- `.cursor/commands/horsewhip*.md`、`.claude/commands/horsewhip*.md`
