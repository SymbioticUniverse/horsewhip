# horsewhip 用户操作指南

> 安装与快速上手见根目录 [README.md](../README.md)。

---

## 0. 准备

| 检查项 | 操作 |
|--------|------|
| 项目是 Git 仓库 | 项目根 `git init`（若尚未初始化） |
| 至少有一次 commit | 否则泳道为空 |
| IDE | VS Code 或 **Cursor** + **Horsewhip 插件**（**v3.2.3+**） |
| Node.js | **18+**；3.2.3 起插件自动检测并配置 git 守门钩子（缺 Node 时会弹窗提醒） |

---

## 1. 安装插件

| 方式 | 操作 |
|------|------|
| 市场 | 扩展面板搜索 **Horsewhip** → 安装 → 重载 |
| VSIX | [Releases](https://github.com/SymbioticUniverse/horsewhip/releases) |

打开你的 **Git 项目文件夹** 后，守门自动激活（不必先点侧栏）。

**完整版（Vibecode / Claude Code + Agent）**：安装插件后运行 **配置 Agent**，或 **复制 Agent 一句话配置指令** 粘贴给 AI。改代码前：

| 命令 | 相位 | 用途 |
|------|------|------|
| **`/horsewhip-lock <任务>`** | **生长相** | 解耦全锁；**用户本人 commit** |
| **`/horsewhip-lock-auto <任务>`** | **生长 · 全自动** | 全锁 + MCP `finish_auto` 代 commit |
| **`/horsewhip-auto <任务>`** | **整理 · 全自动** | 圈定整理 + MCP `finish_auto` 代 commit |
| **`/horsewhip <任务>`** | **整理相 / 圈定** | 白名单圈范围，圈内可改可删可 refactor |
| **`/horsewhip-lkback <任务>`** | **反向锁** | 指定文件禁止改，其余全库可改 |
| **`/horsewhip-unlock`** | **全局解锁** | `horsewhip_unlock` 清空边界 |

两相位配合：**全锁生长，挥鞭整理。** 详见 [decouple-architecture.md](./decouple-architecture.md) · [agent-setup.md](./agent-setup.md)。

**守护记录**：泳道顶栏 **「守护记录」** 按钮（有拦截时显示次数）→ 切换到仪表盘；或命令 **Horsewhip: 守护记录**。

---

## 2. 打开泳道

活动栏 **Horsewhip** → 打开时间轴（或命令 `Horsewhip: Open Timeline`）。

---

## 3. 挥鞭圈定（跑马范围）

```
点选节点（预览）→ 挥鞭圈定 → 旋转瞄准环出现
```

| 状态 | 含义 |
|------|------|
| 未圈定 | **全库禁止修改**（写盘即还原） |
| 已圈定 | **仅圈内路径可改** |

插件写入 `.git/horsewhip/allowlist.json`（本地，勿提交）。说明见 `boundary-notes.md`、`edit-blocked.json`。

---

## 4. commit 与 push（请本人操作）

```bash
git add <边界内文件>
git commit -m "feat: 与用户任务一致的一句话"
git push   # 有 origin 时
```

| 建议 | 说明 |
|------|------|
| 实验分支 | `feature/简短描述` |
| 主泳道 | `main` 或 `master` |
| **本人提交** | 软著与公开历史宜**不要**让 Agent 代 commit（见 README 软著说明） |

---

## 5. 两重鞭子守门

| 鞭 | 说明 |
|----|------|
| 挥鞭圈定 | 锁定 commit + 分支 + 路径 |
| 写盘守门 | 圈外或未圈定 → 立即还原 |
| commit | pre-commit + 面板校验 |

详见 [boundary-guard.md](./boundary-guard.md)。

---

## 6. 日常 checklist

- [ ] 已挥鞭圈定
- [ ] 只改圈内文件
- [ ] **本人** commit（有 origin 则 push）
- [ ] 守门通过

---

## 7. 守护记录

| 入口 | 说明 |
|------|------|
| 状态栏 | `· 守护 N`（有拦截时显示次数） |
| 泳道顶栏 | **「守护记录」** 按钮 |
| 命令 | **Horsewhip: 守护记录** |

面板展示：越界尝试 · 成功拦截 · 拦截率 · 近 7 天趋势 · 最近事件列表。  
因果链见 `.git/horsewhip/session-audit.json`（从用户指令倒推 expand / block）。  
详见 [guard-record.md](./guard-record.md)。

---

## 8. 两相位（生长 / 整理）

Horsewhip Agent 有两种 **物理相位**，解决不同问题：

```
/horsewhip-lock  →  生长：全锁，只新建，文档当主干
       ↓
/horsewhip       →  整理：圈定新层，删并 refactor，收束屎山
```

| 相位 | 命令 | 何时用 |
|------|------|--------|
| **生长** | `/horsewhip-lock` | 加新能力、不动 legacy |
| **整理** | `/horsewhip` | 新层稳定后，圈内清理/合并 |

### 反向锁（lkback）

与 `/horsewhip` **白名单**相反：列出 **禁止修改** 的文件，其余路径自由可改。

```
/horsewhip-lkback 保护 core.ts  →  除 core.ts 外全库可改
```

扩禁：`add_denied` · 解禁单文件：`remove_denied`（须用户同意）。**不要**用 `expand_boundary`（那是白名单模式）。

### 全局解锁

清除所有边界（白名单 / 全锁 / lkback）：

- Agent：`/horsewhip-unlock` → `horsewhip_unlock`
- 命令面板 → **Horsewhip: 全局解锁**
- 泳道顶栏 **「解锁」** 按钮

完整说明：[decouple-architecture.md](./decouple-architecture.md)
