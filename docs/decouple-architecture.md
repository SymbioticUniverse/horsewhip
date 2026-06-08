# 解耦架构 · 两相位工作法

> **口号：全锁生长，挥鞭整理。**  
> Horsewhip 不是两种互不相干的功能，而是 AI 改码的 **两种物理相位**——先在新层 **只加不减**，再在圈定范围内 **可增可减可 refactor**。

---

## 1. 问题从哪来

| 传统（软约束） | 解耦架构（硬约束） |
|----------------|-------------------|
| 人画边界 → AI 在圈内施工 | **锁出边界** → 施工痕迹形成结构 |
| 靠 review / prompt | 靠 **文件系统只读 + git 守门** |
| 解耦是前置设计 | 解耦是 **约束下的输出** |

全锁（`/horsewhip-lock`）解决 **Agent 乱改 legacy**。  
但它天然 **不好做减法**——删冗余、合并模块、收束新层，需要第二种相位补位。

---

## 2. 两相位

```mermaid
flowchart LR
  subgraph grow [生长相 · /horsewhip-lock]
    L[lock_decouple]
    N[仅新建文件 + import]
    D[维护接口文档主干]
  end
  subgraph trim [整理相 · /horsewhip]
    I[lock_intent 圈定范围]
    R[圈内可删可并 refactor]
    C[commit 收束]
  end
  grow -->|新层稳定 / 需减熵| trim
  trim -->|下一功能| grow
```

### 生长相 — `/horsewhip-lock`

| 项 | 说明 |
|----|------|
| MCP | `horsewhip_lock_decouple` · `lockMode: full` |
| 老代码 | git 已跟踪 → **默认只读** |
| 新代码 | **未跟踪文件可自由创建** |
| 改老文件 | 须用户同意 → `expand_boundary` 解锁 |
| 设计纪律 | 通用框架 + **接口文档当树的主干** + 非最小 MVP |
| 收工 | `task_complete` → 建议进入整理相 |

**隐喻：** 冻住的 **根**（legacy）+ 长出来的 **枝**（新文件）+ 文档 **主干**（契约）。

### 整理相 — `/horsewhip`

| 项 | 说明 |
|----|------|
| MCP | `horsewhip_lock_intent` / `lock_paths` · `lockMode: pasture` |
| 范围 | **挥鞭圈定** allowlist（目录/文件） |
| 圈内 | **可增、可删、可合并、可 refactor** |
| 圈外 | 写盘还原 + commit 拦截 |
| 典型任务 | 合并重复 adapter、删试验代码、收束新层目录、更新文档与实现一致 |
| 收工 | `task_complete` · 可选 `unlock` |

**隐喻：** 在选定的枝丫上 **修剪**，不是全林乱砍。

> **注意：** 「未圈定、非锁」不是整理相——没有 allowlist 时守门较弱。整理必须 **`/horsewhip` + 明确圈定**。

---

## 3. 命令怎么选

| 你的目标 | 用 |
|----------|-----|
| 在 brownfield 上 **加一块新能力**，尽量不动老代码 | `/horsewhip-lock` 或 **`/horsewhip-lock-auto`**（全自动 commit） |
| 同上且希望 **收工自动 git commit**（显式 opt-in） | **`/horsewhip-lock-auto`** → `horsewhip_finish_auto` |
| 新层已长出，要 **删冗余 / 合并 / 重构** | `/horsewhip`（圈 **新层目录 + 接口文档**） |
| 小范围改几个明确文件 | `/horsewhip` + `lock_paths` 或 `lock_intent` |
| 日常修 bug、改配置、动 `package.json` | `/horsewhip` 圈相关路径（全锁摩擦太大） |
| **只保护少数核心文件**，其余随意改 | **`/horsewhip-lkback`**（反向锁 / denylist） |
| 清除所有边界，恢复全库可改 | **`/horsewhip-unlock`**（`horsewhip_unlock`）或 VS Code **全局解锁** |

---

## 4. 推荐生命周期（一次功能）

1. **`/horsewhip-lock <功能>`** — 设计框架与文档主干 → 全锁 → 只新建 + import → commit  
2. **（可选）`/horsewhip 整理：<新层路径>`** — preview 圈定 → 在圈内删/并/ refactor → 同步更新接口文档 → commit  
3. 下一功能回到步骤 1，或在新层上继续叠（仍可用全锁）

---

## 5. 树的结构

```
        [ 新功能枝 ]  [ 新功能枝 ]   ← 生长相：只加
              \         /
         [ 接口文档 · 主干 ]          ← 必须维护，与实现同步
              |
         [ 新层代码目录 ]
              |
    ========== 全锁冻结线 ==========
              |
         [ legacy 根 · 只读 ]         ← import 调用，不复制粘贴
```

整理相：在 **新层 + 文档** 圈内动剪刀，不越界改 legacy（除非 expand）。

---

## 5. 设计哲学（给人读，不写入 Skill）

Skill 只写 **硬约束**（只能加、不能改 tracked）；框架、文档主干、是否最优 — **交给约束下的涌现**，或在 [decouple-architecture.md](./decouple-architecture.md) 里作参考，不强制 Agent。

| 传统 Skill | 本项目的取向 |
|------------|--------------|
| 教 AI 怎么设计 | 只声明 **物理规则**，结构从施工痕迹长出来 |
| 长文档纪律 | MCP 守门 + 最短 Skill |

整理相仍用 `/horsewhip` 圈定后 **可删可并** — 见上文 §2。

## 6. 实战预期（诚实）

| 预期 | 说明 |
|------|------|
| ✅ 适合 | 老系统上加 adapter / middleware / 独立 feature 目录 |
| ✅ 适合 | 逼 Agent 走 import，少改 legacy |
| ✅ 适合 | 全锁后专门开一轮 pasture **收束新层** |
| ⚠️ 有限 | 不能替代架构师——框架质量仍靠设计与 review |
| ⚠️ 有限 | 不是安全沙箱（`--no-verify`、改 allowlist 仍可绕过） |
| ❌ 不适合 | 当唯一日常模式（修 bug、小改 friction 高） |
| ❌ 不适合 | 指望「非锁」自动清屎山——必须 **圈定后的整理相** |

---

## 7. 反向锁（lkback）

与整理相 **白名单** 互补，语义相反：

| 模式 | 能改 | 不能改 |
|------|------|--------|
| `/horsewhip` | allowlist 内 | 圈外 |
| **`/horsewhip-lkback`** | **除 denied 外全部** | **denied 列表内** |

| MCP | 说明 |
|-----|------|
| `horsewhip_lock_lkback` | 写入 denied 列表 |
| `horsewhip_add_denied` | 追加禁止文件 |
| `horsewhip_remove_denied` | 用户同意后允许改某个已禁文件 |

**不要**在 lkback 模式用 `expand_boundary`（那是白名单专用）。

---

## 8. 相关文档

| 文档 | 内容 |
|------|------|
| [SymbioticUniverse/chitu](https://github.com/SymbioticUniverse/chitu) | **赤兔** — 基于 Horsewhip 的终端 Agent |
| [agent-setup.md](./agent-setup.md) | MCP + Skill 配置 |
| [boundary-guard.md](./boundary-guard.md) | 写盘 / commit 守门 |
| [trust-model.md](./trust-model.md) | 信任边界与已知限制 |
| [ai-test-checklist.md](./ai-test-checklist.md) | Agent 自测 |
| `.cursor/skills/horsewhip-lock/SKILL.md` | 生长相 Skill |
| `.cursor/skills/horsewhip/SKILL.md` | 整理相 / pasture Skill |

---

*Lock-first emergent architecture · 生长相 + 整理相 · horsewhip*
