# 个人学习产品（DeepTutor Fork）进度与零上下文交接文档

> **用途**：供新的 Agent 在 **0 历史上下文** 下快速接手当前进度、理解全部架构与决策、避免重复踩坑，并直接推进下一步工作。  
> **最后更新**：2026-12-11  
> **当前分支**：`feat/sitor-blackboard`（远端 `origin/feat/sitor-blackboard`，`main` 保持为上游镜像不改动）

---

## 1. 产品目标与协作约定（新 Agent 必读）

### 1.1 产品定位
- **使用者**：仅用户本人自用（跳过多用户、计费、存储扩容等商业化复杂度）。
- **核心主干**：所有学习资料最终汇入同一条学习主线——**资料导入 → 精通路径（模块 / 知识点） → 今日任务 → 掌握式教学与间隔复习**。Book Engine 暂不在当前范围。
- **目标支持的 3 类资料**：
  1. 技术书籍（PDF / EPUB / DOCX / MD / TXT）——已支持单文件自动导入。
  2. 本地 Markdown 课程文件夹（含图片与视频）——已支持目录导入与图片嵌入 PDF，但**视觉识别与视频处理存在关键缺口**（见第 4 节）。
  3. 多仓库跨项目代码联读——**尚未开始**。

### 1.2 协作红线（必须严格遵守）
1. **先给方案、等确认再改代码**：凡涉及新功能、架构调整或有产品影响的改动，必须先给出具体方案和待定选项，等用户明确同意后再编辑代码（只读调研、排查、量化评测可直接做）。
2. **慢命令先预告耗时**：任何预计超过 1 分钟的命令（如 `agy` 备课、整课重排、多轮对话测试），运行前必须用一句话说明在做什么和预计等待时间；优先拆成可测量的短步骤。
3. **Fork 更新策略**：本分支永远不向主仓提 PR，但会定期从上游 `main` 合并更新（建议在 release tag 处 merge 而非 rebase）。因此新增能力尽量放在独立文件/插件模块中，**尽量少改上游核心文件**。
4. **磁盘空间紧张**：本地磁盘剩余空间偏紧（D 盘约 19 GB），安装较大依赖、模型或 Playwright 浏览器前先估算体积并征得同意。

---

## 2. 已完成功能与代码地图

### 2.1 早期已提交基础（`03399fc3e..6ab86cf6a`）
- `e671f0a28`：修复 `AntigravityCLIProvider` 对 `agy 1.5` `--input-format stream-json` 需同时发送 `"event"` 字段的问题（`deeptutor/services/llm/provider_core/antigravity_cli_provider.py`）。
- `55f22a2ef`：新增按 PDF 顶级书签切分单章 PDF 的脚本 `scripts/split_pdf_by_bookmarks.py`。
- `f68dee938` & `6ab86cf6a`：新增第三套暖纸书房风格 UI 布局变体 `study`（“书房”），并删除原 `classic` 布局（当前仅保留 `modern | study`，默认仍为 `modern` 以兼容上游测试；在浏览器“设置 → Interface layout”中切换）。

### 2.2 本次同步提交的全部进度

#### A. “书房 (Study)” UI 布局（全部 3 步前端已完成）
- **导航与壳层**：按学习流排序（今日 / 我的课程 / 复习 / 资料库 / 笔记 / 自由问答 / 更多 / 设置），设计参考稿位于本地 `data/design/ui-mockup.html`（gitignored）。
- **学习页 4 个自定义插槽**（通过 `UiLayoutSlots` 挂载到共享 `MasteryStudy.tsx`，不破坏 `modern`）：
  - `web/features/ui-layout/study/StudyCourseOutline.tsx`：课程章节与知识点侧边目录。
  - `web/features/ui-layout/study/StudyLessonHead.tsx`：当前焦点知识点顶栏。
  - `web/features/ui-layout/study/StudyLessonAids.tsx`：课内辅助操作。
  - `web/features/ui-layout/study/StudySourcePanel.tsx` + `web/features/ui-layout/study/lesson.ts`：右侧“原文”面板，解析导师正文中引用的 PDF 文件名和页码，并通过 `/api/knowledge-bases/{kb}/source-page` 渲染原页图像。
- **今日页 & 导入页**：
  - `web/features/ui-layout/study/StudyToday.tsx`（作为 `LearningHome` 插槽）。
  - `web/app/(workspace)/learning/import/page.tsx` + `web/features/ui-layout/study/StudyCourseBuilder.tsx`（上传单文件或课程目录，查看建课进度、暂停/继续）。
- **样式、文案与插槽注册**：`web/features/ui-layout/study/study.css`、`copy.ts`、`index.ts`、`web/features/ui-layout/slots.tsx`、`types.ts`、`modern/index.ts`、`web/components/space/learning/MasteryStudy.tsx`。
- **尚未实现的 UI 项**：多仓库代码导入入口、侧栏“复习”到期数字角标、右侧面板“笔记 / 错题”标签页。

#### B. 通用建课管线 Course Builder（独立插件模块）
- **模块注册与 API**：
  - `deeptutor/modules/manifests/course-builder.json`（文件名必须与 manifest `id` 一致）。
  - `deeptutor/api/routers/course_builder.py`（提供 `/api/course-builder/jobs`、暂停/恢复/重试及 `/api/course-builder/ahead/{path_id}` 提前备课接口）。
- **核心流水线（`deeptutor/coursebuilder/`）**：
  - `normalize.py`：将单文件（PDF/MD/TXT/EPUB/DOCX）或课程文件夹统一转为带目录书签的 PDF（DOCX 走 `python-docx -> HTML -> pymupdf.Story` 以保留图片；视频链接替换为 `（视频未收录）`；扫描件无文本层会直接拒绝并提示）。
  - `chapters.py`：按书签 / 标题正则 / 均分页切分为逐章 PDF，保留原书页码标签，切完关闭句柄（Windows 删除 `book.pdf` 必需）。
  - `outline.py`：逐章生成大纲；长章节分段读取（每段 16k 字符或 10 张图），传入已列出的知识点防重复；**粒度已按用户要求调粗**为“一堂约 10 分钟的课”（`MAX_POINTS_PER_PART = 7`，单个参数/命令/默认值不单独建点）。
  - `job.py`：状态持久化到 `data/user/course_builder/<job_id>/job.json`，通过本机 HTTP API 建知识库与精通课程（注意：服务重启后需调用 `GET /api/course-builder/jobs` 才会恢复未完成任务）。
  - `ahead.py`：后台并发预备接下来的 4 个知识点（`AHEAD = 4`, `CONCURRENCY = 4`），检查暂停标志防取消后继续跑下一个点。
- **最小化上游改动（共 3 行逻辑）**：
  - `deeptutor/learning/topic_generation.py` 新增 `MAX_STORED_MODULES = 400` 并在 `materialize_modules()` 使用；
  - `deeptutor/api/routers/mastery_path.py` 导入 `MAX_STORED_MODULES as MAX_MODULE_LIMIT`。
  - 原生路线地图模式（goal-driven draft）上限仍保持 20 个模块未变。

### 2.3 当前自动化测试状态（2026-12-11 已实跑通过）
- 后端建课测试：`.venv/Scripts/python.exe -X utf8 -m pytest tests/coursebuilder -p no:cacheprovider` → **27 passed**。
- 前端书房与布局测试：`cd web && npx vitest run tests/study-course-builder.spec.tsx tests/study-lesson.spec.tsx tests/study-today.spec.tsx tests/study-layout.spec.tsx tests/ui-layout.spec.tsx` → **26 passed（5 files）**。
- 已知非回归说明：后端服务运行期间，`tests/modules` 中有 11 个生命周期用例会因 `"Environment is in use"` 失败；`web/tests/sidebar-lazy-history.spec.tsx` 在本分支改造前已有 1 个既有用例失败。

---

## 3. 本地运行环境与已知数据状态（`data/` 已 gitignore）

### 3.1 运行环境要点
- **Python**：使用根目录 `.venv`（Python 3.13，`uv` 创建，无内置 `pip`，加包用 `uv pip install --python .venv/Scripts/python.exe ...`）。Windows 终端务必传 `-X utf8` 或设 `PYTHONUTF8=1`。
- **LLM 配置**（`data/user/settings/model_catalog.json`）：
  - 主模型：`antigravity/gemini-4-neon`，`reasoning_effort: medium`（实测 `high` 单轮约 8 分钟过慢；`low` 会跳过判题；`gemini-3.1-pro` / `3-flash` / `2.5-*` 在 `agy` 中已失效）。每次 `agy` 调用含 6–10 秒进程启动开销。
- **Embedding 与本地视觉模型**（Ollama，模型目录 `D:\ollama\models`）：
  - `bge-m3`（1024 维，`http://localhost:11434/api/embed`，已启用）。
  - **`qwen2.5vl:7b`**（6.0 GB，已安装在本机 Ollama，目前尚未接入课程解析流程）。
- **启停命令**：
  - 启动：`.venv/Scripts/deeptutor.exe start --detach --no-browser`（调试前端改动需加 `--dev` 热重载；**后端 Python / manifest 改动必须停服重启才生效**）。
  - 停止：`.venv/Scripts/deeptutor.exe stop --home "D:\SZXS\learn\DeepTutor"`。
  - 地址：后端 `http://127.0.0.1:8001`，前端 `http://localhost:3782`，日志 `data/user/runtime/launcher.log`。
- **程序化测试 `mastery_path` 的注意事项**：
  - `deeptutor run mastery_path` 无法指定 `mastery_path_id`，需使用 `DeepTutorApp().start_turn({...})` 或 WebSocket `/ws`。
  - 新课首轮会触发 `ask_user` 背景调查并等待回复；强杀中断会遗留路径租约，可用 `LearningStore().release_leases_for_turn(...)` 清理。

### 3.2 本地已有测试课程
1. **《设计模式之美（按章）》**：`topic_567b8117da1441a688f48a765da168fc`（13 模块、63 知识点、KB `design-patterns-chapters`）。已有 1 个知识点通过真实 AI 老师讲解与定性评估（`quality=1.0, confidence=0.94`）。已知问题：原书 PDF 约 9% 汉字为康熙部首码位，削弱了关键词检索。
2. **《Agent课程笔记》**：`topic_0fc63e2906bc4c20b5d502983d1cbfe8`（99 模块、503 知识点、KB `Agent课程笔记-6acbb4`，建课任务 `6acbb41e2c1a`）。
   - 源目录：`D:\Agent课程笔记`（71 份文档 + 1,060 张图 + 125 个 `.mp4` 视频，转出 1,326 页 PDF；跳过 README 与第 01 节，保留 69 节；重排耗时 21 分钟，147 次模型调用）。
   - 已预备好前 4 个知识点：`m0_kp0`、`m0_kp1`、`m0_kp2`、`m1_kp0`。
   - 早期的 1,505 知识点细粒度版本已删除。

---

## 4. 最新审计结论：课程准确度与学习效果评估（2026-12-10）

用户要求验证《Agent课程笔记》（503 点）的**准确度与学习效果**。以下是已完成的数据审计、原稿/截图比对与 25 知识点检索基准实测结论：

### 4.1 总体评价
- **正向结论**：PDF 文本转换无乱码（177,473 个汉字中康熙部首为 0）；大纲几乎无幻觉（503 个点仅 8 处英文术语未字面出现在 Markdown 中，且均为合理归纳如 `Supervisor-Worker`/`Elasticsearch`/`RBAC`）；DeepTutor 的掌握门槛与判题引擎在历史对话记录中表现严谨。
- **核心问题**：当前课程 **“前半程纯文本原理课勉强可学，后半程企业级项目实战课严重空心化”**，根因是下面 5 个实锤问题。

### 4.2 五大实锤问题清单

| 优先级 | 问题 | 实测数据 / 证据 | 根因定位 |
|---|---|---|---|
| **P0 致命** | **视觉通道 100% 失明（1,060 张图模型 1 像素未见）** | 1) 已备 4/4 节课的 `model_observations` 均报错“仅看到 `[Attached image]` 占位符，未附带原页图像”，但系统仍标 `coverage.complete=true`；<br>2) 人工核验第 60 节截图 `img_07.webp` / `img_08.png`，核心实现代码（`HybridRetrievalService.retrieve`、`rrfC`、`AiChatService.chat`、引用溯源 Prompt）**100% 在截图里，正文 0 代码块**；<br>3) 503 点可学度分布：文本代码完备仅 **84 点 (16.7%)**、图解密集 **254 点 (50.5%)**、代码全在截图（第 51–70 节实战为主）**107 点 (21.3%)**、噪音/晒单/总结 **58 点 (11.5%)**；<br>4) 125 个 `.mp4` 演示视频全部丢失为 `（视频未收录）`。 | `deeptutor/services/llm/provider_core/antigravity_cli_provider.py:97-98` 将所有 `image_url` 硬替换为 `"[Attached image]"`；且 `data/user/settings/document_parsing.json` 为 `text_only` + `image_caption: false`。`lesson_evidence.py:898` 与 `semantic_assessment.py:118-155` 均受此影响（切大纲、备课、开放题判题全部失明）。 |
| **P1 高** | **未按章绑定来源，跨章检索严重漂移** | 25 个分层抽样知识点混合检索实测（`top_k=8`）：<br>- Top-8 含原章：`25/25 (100%)`<br>- Top-1 精确命中原章：仅 **`18/25 (72.0%)`**<br>- Top-8 原章内容纯度：仅 **`91/200 (45.5%)`**<br>实锤：第 60 节 RAG Top-1 漂到第 47 节面试题（原章仅 1/8）；第 12 节 Milvus Upsert Top-1 漂到 `01-README.pdf`；已备课 `m0_kp1` 有 2/3 来源页捞自第 45/46 节简历库。 | `deeptutor/coursebuilder/job.py:342` 仅挂载整个 71-PDF 知识库作为单一来源，全部 503 个点的 `topic_source_ids` 和 `prerequisite_ids` 均为空。 |
| **P1 高** | **评论区（`💬 精选评论`）严重污染正文、检索与大纲** | 69/70 章含评论区，共 **128,886 字（占全书 15.2%）**、**195/1,326 页 PDF（14.7%）**；第 04/05/06/08/09/53 节评论占比高达 **44%–60%**。<br>实测 Top-8 检索 **16.5%（33/200 条）** 命中评论页（如 `m9_kp0` 一半召回为评论）；第 53 节已渗入大纲生成知识点《同服务内选用RabbitMQ替代EventBus的设计考量》（`EventBus` 仅在评论区出现）。 | `deeptutor/coursebuilder/normalize.py` 转 PDF 前未剥离文末精选评论区块。 |
| **P2 中** | **非教学章节排在开局 + 主题高度重复** | 第 02 节学员 offer 晒单排在全课第 1 个模块（`M00`），前 4 节已备课 3 节是求职晒单并把作者加群引流文案收进课程证据；第 02/20/45/46/48 节共占 58 点（11.5%）；RAG/混合检索相关内容横跨 36 个模块、120 个知识点。 | 导入未做噪音章节过滤，也未拆分“主干学习 vs 面试/简历参考”。 |
| **P2 低** | **右侧“原文”面板引用正则漏掉 `》`** | 历史 `chat_history.db` 显示 AI 老师常输出 `《xxx.pdf》第 14 页`，但现有正则不允许 `.pdf` 后紧跟 `》`，导致自动翻页失效；加上 `06-05-xxx.pdf` 双编号长文件名，失配概率更高。 | `web/features/ui-layout/study/lesson.ts:96` 中 `PAGE_AFTER_NAME` 未包含 `》`。 |

### 4.3 运行时阻塞与连带发现（2026-12-10 实测）
- **实盘 AI 老师备课 & 判题闭环测试未跑完**：尝试通过运行中后端实测第 05 节（文本代码型）与第 60 节（截图代码型）时，发现本机 **`agy` CLI 登录态已过期**（`agy models` 返回 `Please sign in to view available models`；`data/user/usage.sqlite3` 显示 10:44 后所有调用在 0.21s 因未登录中断）。
- **连带 Bug**：当 `agy` 登录失效时，`/api/course-builder/ahead/{path_id}` 后台备课会一直停留在 `preparing: True`（超过 5 分钟）而不快速失败上报；另 `antigravity_cli_provider.py:472` 的 `TemporaryDirectory` 在 Windows 某些子进程场景下可能触发 `WinError 32`（缺少 `ignore_cleanup_errors=True`）。

---

## 5. 待用户决策 & 下一步执行清单（新 Agent 接手起点）

> **提醒**：遵循“先给方案、等确认再改代码”约定。新 Agent 接手后，请先与用户确认优先推进以下哪一项（或按用户当场指定执行）：

1. **【P0 必解】打通 1,060 张截图的视觉理解**
   - 推荐方案 A（离线零额外 API 费）：利用本机 Ollama 已装好的 **`qwen2.5vl:7b`**，在 `coursebuilder` 转 PDF / 建索引前为代码截图、架构图生成结构化文字/代码转写并写入正文或附注层，使切大纲、混合检索、备课与判题都能读到截图内容。
   - 备选方案 B：接入真正支持多模态 `image_url` 的云端 VLM API，或研究 `agy` 在允许只读文件工具模式下能否直接读取临时落盘图片。
2. **【P1 速赢】导入清洗与按章绑定**
   - `normalize.py` 转 PDF 前默认截断 `💬 精选评论` 评论区；
   - 排除/拆分 5 节非教学噪音（第 02 节 offer、第 20 节阶段重复总结、第 45/46/48 节简历库，共 58 点）；
   - `job.py` 建课时为每章 PDF 建立独立文件来源并写入各知识点的 `topic_source_ids`（将原章检索纯度从 45.5% 提升至 100%），并考虑补充章内/跨章 `prerequisite_ids`。
3. **【P2 体验与健壮性修复】**
   - `web/features/ui-layout/study/lesson.ts:96` 在 `PAGE_AFTER_NAME` 字符集中补上 `》`（以及优化双编号文件名）；
   - `deeptutor/coursebuilder/ahead.py` 遇到认证错误时快速失败并显式暴露错误，避免卡死在 `preparing: True`；
   - `antigravity_cli_provider.py:472` 补充 `ignore_cleanup_errors=True`。
4. **【待补验证】端到端教学与对比**
   - 请用户在终端重新登录 `agy` 后，补跑第 05 节（文本代码）与第 60 节（截图代码）的实盘 AI 老师讲解 + “正确 / 混淆 / 敷衍”三类作答判题测试；
   - 在浏览器打开 `http://localhost:3782` 实际验收书房布局下的课程页与原文自动翻页；
   - 按需跑一次 DeepTutor 原生**路线地图模式（≤20 模块）**供用户对比“逐章全覆盖 vs 路线地图”两种学习体验。
