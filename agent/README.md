# Horsewhip Agent 层

**Skills + MCP**，配合 [Horsewhip 扩展](../extension/README.md)（泳道 + 两重鞭守门 + 守护记录）。

| 目录 | 内容 |
|------|------|
| [`skills/horsewhip/`](./skills/horsewhip/) | 整理相 / 意图锁 Skill |
| [`skills/horsewhip-lock/`](./skills/horsewhip-lock/) | 生长相全锁 Skill |
| [`skills/horsewhip-lock-auto/`](./skills/horsewhip-lock-auto/) | 生长相全自动 commit |
| [`skills/horsewhip-auto/`](./skills/horsewhip-auto/) | 整理相全自动 commit |
| [`skills/horsewhip-lkback/`](./skills/horsewhip-lkback/) | 反向锁 Skill |
| [`skills/horsewhip-unlock/`](./skills/horsewhip-unlock/) | 全局解锁 Skill |
| [`mcp/`](./mcp/) | MCP Server（**18 个工具**） |

## 快速安装（推荐）

1. 安装 **Horsewhip** VS Code 扩展（Marketplace 或 [Releases](https://github.com/SymbioticUniverse/horsewhip/releases)，当前 **3.2.3**；官方仓库 [SymbioticUniverse/horsewhip](https://github.com/SymbioticUniverse/horsewhip)）
2. 打开 Git 项目 → 命令面板 → **Horsewhip: 配置 Agent**
3. 重载窗口；赤兔 / Claude Code 见 [docs/claude-code.md](../docs/claude-code.md)；Cursor 斜杠命令见下方 CLI

> **legacy CLI**：在本仓库 `npm run build:extension` 后 `npm run setup:agent -- --project . --from-extension ./extension`（见 [docs/trust-model.md §8](../docs/trust-model.md#8-mcp-分发已知弱点与目标形态)）。

在 horsewhip 仓库根目录：

```bash
npm run setup:agent -- --project /path/to/your-git-app
```

或在业务项目里：

```bash
node /path/to/horsewhip/scripts/setup-cursor-agent.mjs --project .
```

然后：

- **Cursor / Vibecode**：装 Horsewhip 插件 → 重载 → MCP 里启用 `horsewhip` → 使用 `/horsewhip` 等斜杠命令
- **Claude Code / 赤兔**：见 [docs/claude-code.md](../docs/claude-code.md)（用项目根 **`.mcp.json`**，不是 `.claude/mcp.json`）

选项：`--copy-skill` · `--rebuild` · `--use-npx` · `--global-mcp` · `--global-claude`

详见 [docs/agent-setup.md](../docs/agent-setup.md)。赤兔：[SymbioticUniverse/chitu](https://github.com/SymbioticUniverse/chitu)

## 斜杠命令

| 命令 | 相位 |
|------|------|
| `/horsewhip` | 整理 / 白名单圈定 |
| `/horsewhip-lock` | 生长 / 全锁只新建 |
| `/horsewhip-lock-auto` | 生长 + 自动 commit |
| `/horsewhip-auto` | 整理 + 自动 commit |
| `/horsewhip-lkback` | 反向锁（denylist） |
| `/horsewhip-unlock` | 全局解锁（`horsewhip_unlock`） |

## 与插件

| 组合 | 面板 / 鞭声 / 守护记录 | 守门 |
|------|------------------------|------|
| 仅 MCP + Skill | 无 | allowlist + hook |
| 完整版 + 插件 | 有 | 同上 + 写盘还原 |

allowlist 格式：[docs/boundary-guard.md](../docs/boundary-guard.md)  
信任模型（MCP 非沙箱）：[docs/trust-model.md](../docs/trust-model.md)
