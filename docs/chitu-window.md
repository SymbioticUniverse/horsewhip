# Chitu 窗口是什么

## 你看到的

一个终端。一个命令。一个光标。你在光标后面说话。

和今天用 Claude Code 没区别——你敲 `chitu run --task "给 server 加 full-text search"`，回车。

之后发生的所有事，Chitu 自动做。你不需要手动切锁模式、不需要手动解锁文件、不需要记住现在是 grow 还是 trim。

---

## 你在 grow 相时

你写需求、Chitu 调 Claude Code（architect 人设）在 append-only 下写代码。老代码碰不了，只能新文件。你催它、纠正它、让它重来——和今天一样。

区别是：**它改不动老代码**。想改就会被 Horsewhip 拦。它只能老老实实加新文件。

```
你: 加个 full-text search，支持中文分词
Chitu: [grow phase — append-only]
  ├── 新建 search/tokenizer.ts
  ├── 新建 search/index.ts
  ├── 新建 search/query.ts
  ├── 测试失败（差一个注册入口）
  └── 它想改 router.ts → Horsewhip 拦住了
你: 单测过了吗？
Chitu: 没过。进入 trim。
```

---

## 切到 trim 相时

Chitu 自动 kill 掉当前 Claude Code 会话，调 `horsewhip_lock_intent` 圈定刚才新建的 `search/**` 路径，重新 spawn Claude Code（doctor 人设）。

现在它可以改了——但只限圈内的文件。可以修 bug、补测试、删冗余文件。

```
Chitu: [trim phase — lock_intent on search/**]
  ├── 解锁 router.ts → 注册 searchRouter
  ├── 改 tokenizer.ts → 修中文分词的 bug
  ├── 删 query.ts → 发现不需要了
  └── 测试通过
```

---

## 达标后

你一句"好了"或者测试全绿——Chitu 调 `horsewhip_task_complete`，出六维摘要：

```
╔══════════════════════════════════════════════╗
║  Chitu · search-api                         ║
╠══════════════════════════════════════════════╣
║  新增率      ██████░░░░  0.75               ║
║  召回率      ██░░░░░░░░  0.00               ║
║  锁回率      ██████████  1.00               ║
║  回合        grow → trim → done             ║
║  偷懒标记    无                              ║
╚══════════════════════════════════════════════╝
```

---

## 程序员视角一句话

**今天你怎么用 Claude Code，明天你就怎么用 Chitu。** 唯一的区别是，当 AI 想改不该改的代码时，它改不动。当需要整理时，你不用手动解锁——说一句"切 trim"就行了。

终端里看到的始终是同一个 git 仓库、同一个 Claude Code 对话流。锁是自动的。审计是自动的。打分是自动的。
