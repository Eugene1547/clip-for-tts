---
target: 走查任务台 static/index.html
total_score: 23
p0_count: 2
p1_count: 2
timestamp: 2026-07-15T03-37-53Z
slug: static-index-html
---
Method: dual-agent (A: design-review agent · B: detector agent)

# 走查任务台 设计评审（static/index.html @ http://127.0.0.1:8000/）

## Design Health Score

| # | Heuristic | Score | Key Issue |
|---|-----------|-------|-----------|
| 1 | 系统状态可见 | 3 | 拆解进度好；上传阶段无进度、服务不可达时静默停更 |
| 2 | 贴近真实世界 | 3 | 领域词准确；失败卡直接倾倒 ffmpeg 英文 stderr |
| 3 | 用户控制与自由 | 2 | 任务不能删除、拆解中不能取消 |
| 4 | 一致性与标准 | 2 | a.btn 带下划线；必填标记只有市场有红星 |
| 5 | 错误预防 | 2 | 拖放脱靶浏览器直接导航离开；坏文件只给必败的重试 |
| 6 | 识别而非回忆 | 3 | 元数据/步骤/状态全部可见 |
| 7 | 灵活与效率 | 1 | 无批量上传（多文件静默丢弃）、零快捷键 |
| 8 | 美学与极简 | 3 | 干净退后；原始报错文本和未上线步骤常驻 |
| 9 | 错误识别与恢复 | 2 | 错误全文只在 title 悬浮；重试对坏文件无效 |
| 10 | 帮助与文档 | 2 | 空态引导好；无大小上限/阶段释义 |
| **Total** | | **23/40** | **Acceptable** |

## Anti-Patterns Verdict

- LLM 评审：不像 AI 产物——无 eyebrow/渐变文字/侧彩条/hero-metric；单色克制、执行一致。
- 确定性扫描：CLI 静态扫描干净（exit 0）。运行时 overlay 抓到 2 条：`single-font`（系统字体栈在中文 macOS 的正常行为，判豁免）；`skipped-heading`（真实问题：动态渲染任务卡用 h3，实际 DOM 顺序 h1→h3 跳级，CLI 静态扫不出）。

## Priority Issues

1. **[P0] 轮询重绘吞掉键盘焦点**：render() 用 innerHTML 整体重建，refresh 后 activeElement 落回 BODY；有任务拆解中时键盘用户无法在列表停留。违反 PRODUCT.md"纯键盘可完成"。改法：按 data-id diff 更新或重绘后恢复焦点。
2. **[P0] 批量上传缺失且静默丢文件**：drop 只取 files[0]，其余静默丢弃；违反"批量是常态"与"宁可多留不静默丢"。改法：multiple + 遍历 files + 队列式弹层。
3. **[P1] 拖放脱靶=页面丢失**：无 document 级 dragover/drop preventDefault，文件落在虚线框外浏览器直接打开视频离开页面。
4. **[P1] 上传无进度**：fetch 上传只有"上传中…"，大视频盯着不动的按钮几十秒。改法：XHR upload.onprogress。
5. **[P2] 失败态错误呈现**：原始 stderr 截断、全文只在 title（键盘/SR/触屏拿不到）、恢复动作只有必败的重试。改法：后端归类 + 中文摘要 + details 展开 + 坏文件改"重新上传"。
6. **[P2] "开始走查"假 CTA**：未建成功能做成最醒目主按钮，新手必踩；toast 2.4s 即逝。
7. **[P3] 标题跳级**：任务卡 h3 直接跟在 h1 后（检测器发现）。

## Persona Red Flags

- Alex：多文件静默丢 3/4；零快捷键；失败任务删不掉，列表积尸体。
- Jordan：主按钮"开始走查"是墙；ffmpeg 英文报错是乱码会反复重试；常驻"走查/报告"步骤误导心智模型。
- Sam：重绘失焦基本不可用；步骤流 ✓/✕ 全 aria-hidden 听不出进度；错误全文拿不到；dropzone 边界对比度 1.33:1（<3:1）。

## Minor Observations

- 375px 下"重试"竖排折行（btn 无 nowrap）；错误文案右对齐移动端观感差
- 未选市场时默认名字面是"市场-文件名-日期"
- fMarket 原生 required 气泡与自定义 modalError 打架
- 无排序/计数概览；搜索无防抖全量重绘
- 移动端步骤流折行"4 报告"孤行

## Questions

1. "走查/报告"步骤与"开始走查"主按钮：传达路线图还是消耗信任？
2. 任务台上一张截图都看不到——复核完成卡直接露缩略图？
3. 一天 20 段录屏时，"单文件→单弹层→单卡片"模型还成立吗？

## 情绪旅程

峰：拖入→自动命名→进度爬升。谷全在"终"：开始走查是墙；失败终点是英文堆栈+必败重试。
