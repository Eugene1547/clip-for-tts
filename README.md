# 录屏拆解工具

把 App 操作录屏（mp4/mov）自动拆解成一组**去重后的页面截图** + 一份 **manifest.json** 元数据文件，
再通过**网页复核界面**人工确认（保留/剔除）并给每个页面打类型标签，结果写回 manifest。

三种用法：

1. **走查任务台（推荐）**：`python3 app.py` → 打开 http://127.0.0.1:8000/ ，网页里拖拽上传录屏、看任务进度、点"进入复核"
2. 命令行管线：`extract.py`（抽帧 + 去重 + manifest）
3. 单目录复核：`review.py`（不走任务台，直接复核某个输出目录）

## 走查任务台

```bash
python3 app.py        # http://127.0.0.1:8000/
```

- **上传**：拖拽或点选 mp4/mov（**支持多文件批量**，逐文件生成项目名，市场等公共信息填一次）→ 弹层填项目名（默认"市场-文件名-日期"）、目标市场（默认 global，可选 us/uk/eu/jp/de）、所属路径、版本环境、Figma 链接（本期只存储）
- **任务列表**：阶段流（拆解 → 复核 → 走查 → 报告）、状态胶囊（拆解中/待复核/复核完成/失败）、"抽帧 N → 保留 M"统计，每 3 秒自动刷新；支持按市场/阶段/项目名筛选
- **复核联动**：点"进入复核"打开该任务的复核打标界面（复用 review-ui），顶栏"← 任务台"随时可返回（自动保存，不丢数据）；全部截图处理完后任务自动流转为"复核完成"，并出现"完成复核"按钮一键回任务台。`review.py` 单目录模式下这些导航自动隐藏
- **失败重试**：拆解失败显示错误原因，一键重试
- "开始走查"为下期能力，本期点击仅提示
- 数据：任务元信息存本地存储区的 `tasks.db`（SQLite），每个任务的视频/截图/manifest 在 `{task_id}/`；默认存储区在项目目录外，避免运行数据误提交到 GitHub
- 任务台的拆解参数在 `app.py` 顶部 `EXTRACT_PARAMS` 里（默认 `stable_distance=28`，适配有轮播 banner 的真实 App 录屏；见下方「调参提示」）

## 走查工作台（本期：交互框架 + mock 对比引擎）

任务复核完成后，点任务卡上的"开始走查"进入 `/inspect/{task_id}`：

1. **配对设置**：左列为复核保留的截图（带页面标签），右列上传设计稿（PNG/JPG 批量）并打标签；同标签自动建议配对，可手动用下拉更改；未配对截图标灰"仅支持人工查看"。Figma 链接本期仅保存。
2. **对比走查**：并排（滚轮缩放 + 拖拽平移，两侧联动）/ 叠加（透明度滑杆）/ 差异标注（机器标记点，本期为 mock 数据）三种视图。点标记点 → 详情卡（类型/设计值/实测值）→ 确认为问题（P1/P2 + 备注，标记变红）或忽略（选原因，变灰）。右侧问题清单抽屉支持手动添加问题、删除、P1/P2 统计，底部"生成走查报告"把任务状态置为"报告已生成"（报告页下期做）。
3. 长页面截图（高宽比 > 2.5）在差异标注模式下提示"仅支持人工对比"，并排/叠加不受限。

**对比引擎**（`diff_engine/`，纯 CV + OCR，无 LLM）：`GET /api/pairs/{pair_id}/diffs` 返回 `engine_version`（当前 `cv-2a.0`）和 `diffs[]`（type/bbox 归一化坐标/expected/measured/confidence/low_confidence/status），确认/忽略走 `PATCH /api/diffs/{id}`。管线：预处理（375pt 基准坐标系）→ 元素检测（OpenCV 容器框 + PaddleOCR 文本框，骨架 JSON 落盘）→ 元素配对（加权匹配）→ 三类几何测量（边距/间距/对齐，容差见 `diff_engine/config.yaml`）。保存配对时后台预计算，首次请求若没算完则同步兜底。调试：`config.yaml` 里 `engine.debug: true` 时每个配对输出三张可视化图到任务目录 `debug/`；批量评测 `python -m diff_engine.evaluate --task <task_id>` 出全部测量记录 CSV。

**OCR 与离线模型**：默认后端 RapidOCR（`rapidocr-onnxruntime`），中英模型打包在依赖里，**离线零下载**，内网环境开箱即用；局限是阿语文本会漏检（阿语元素只能靠容器框检测参与比较）。需要阿语 OCR 时切 PaddleOCR：`diff_engine/config.yaml` 里 `ocr.backend: paddle`、`langs: [ch, arabic]`，并 `pip install paddlepaddle paddleocr`（注意 paddlepaddle 最高支持 Python 3.13）。PaddleOCR 首次运行自动下载模型到 `~/.paddlex/official_models/`，内网机器从有网机器拷贝该目录，或把模型放到 `{model_dir}/{lang}/det`、`{model_dir}/{lang}/rec` 并在 `ocr.model_dir` 指定。

**数据表迁移**：新增 `designs`（设计稿标签）、`pairs`（配对）、`diffs`（机器差异及处理状态）、`issues`（问题清单）四张表，均为 `CREATE TABLE IF NOT EXISTS`，**重启 `python3 app.py` 自动建表**，无需手动迁移。任务状态枚举新增 `report_generated`。设计稿文件存 `{task_id}/designs/`。

## 本地存储

走查任务台会把上传视频、抽帧图片、manifest 和任务数据库放在项目目录外，代码仓库只保留源码。

默认按以下优先级选第一个**可写**的目录（部分 IDE 的沙箱会拒绝写系统目录，所以首选项目旁边的同级目录）：

1. 项目同级目录：`<项目所在目录>/TTS New Market Tool Data/`（通常命中这个）
2. 系统数据目录：
   - macOS：`~/Library/Application Support/TTS New Market Tool/`
   - Windows：`%LOCALAPPDATA%/TTS New Market Tool/`
   - Linux：`~/.local/share/TTS New Market Tool/`
3. 兜底：项目内 `data/`（已 gitignore）

启动时终端会打印当前存储区：

```bash
python3 app.py
# 走查任务台：http://127.0.0.1:8000/
# 本地存储区：/Users/you/Library/Application Support/TTS New Market Tool
```

如需指定其他位置，可以用环境变量：

```bash
TTS_TOOL_DATA_DIR=/path/to/tts-tool-data python3 app.py
```

复核完成的任务可在任务卡右上角"⋯"里导出保留图片。默认导出到 `~/Downloads/TTS New Market Exports/`，也可以用环境变量指定：

```bash
TTS_TOOL_EXPORT_DIR=/path/to/exports python3 app.py
```

如果你之前已经在项目内生成过 `data/`，可以先复制到新的本地存储区：

```bash
python3 migrate_storage.py
```

脚本只复制缺失文件，不会删除旧 `data/`。确认任务台数据正常后，再删除项目内旧 `data/`，并确保 `.gitignore` 已生效。

## 安装

需要 Python 3.10–3.13 和 ffmpeg（对比引擎的 onnxruntime、可选的 paddlepaddle 对 Python 3.14 支持滞后，建议 3.13）。

```bash
pip install -r requirements.txt
```

ffmpeg 三选一：

1. 系统已装（`brew install ffmpeg` 或其他方式），在 PATH 里即可；
2. 不装系统 ffmpeg：`requirements.txt` 里的 `imageio-ffmpeg` 自带一个静态 ffmpeg 二进制，工具会自动回退使用；
3. 用环境变量 `FFMPEG_BIN=/path/to/ffmpeg` 指定。

查找优先级：`FFMPEG_BIN` > PATH > imageio-ffmpeg。

## 使用

```bash
python extract.py input.mp4 --scene-threshold 0.3 --interval 2 --hash-distance 8
```

| 参数 | 默认 | 说明 |
|---|---|---|
| `--scene-threshold` | 0.3 | ffmpeg 场景检测阈值，越小越敏感（页面跳转漏检就调小） |
| `--interval` | 2 | 固定间隔抽帧的间隔秒数（兜底，防止渐变跳转漏检） |
| `--hash-distance` | 8 | 相邻帧去重的 pHash 距离阈值，≤ 该值视为同一页面 |
| `--stable-distance` | 10 | 稳定帧判断阈值，与前后帧距离都超过该值的帧视为转场/加载中，丢弃 |
| `--output-dir` | `.` | 输出根目录 |

## 复核 + 打标界面

```bash
python review.py                # 在当前目录找 manifest.json / keyframes/，自动打开浏览器
python review.py --dir out/     # 指定 extract.py 的输出目录
python review.py --port 8765 --no-browser
```

零新依赖（Python 标准库起服务，前端是已构建好的静态文件）。界面能力：

- **键盘优先**：`Enter` 保留并下一张，`X` 剔除并下一张，`←/→` 切换，`1–9` 打/取消标签，`U` 重置，`N` 新建标签，`?` 快捷键面板；
- **打标**：预置常见页面类型（首页/商品详情/购物车…），可随时新建，新标签存进 manifest 供下次复用；
- **自动保存**：每次决策 0.6s 后写回 manifest.json（原子写入），顶栏有保存状态指示，失败可重试；
- 底部缩略图时间轴显示每张的状态（✓ 保留 / ✕ 剔除 / 未处理），全部处理完出统计横幅。

改前端代码才需要 Node：`cd review-ui && npm install && npm run build`（日常使用不需要）。

## 输出

```
frames/          合并后的全部抽帧（文件名带视频时间戳和来源，如 frame_00012.340s_scene.jpg）
keyframes/       去重清洗后保留的页面截图（复核界面读这个目录）
manifest.json    元数据（复核与打标结果也写在这里，是唯一事实源）
```

manifest.json 结构：

```json
{
  "manifest_version": "1.0",
  "source_video": "input.mp4",
  "generated_at": "2026-07-14T08:00:00+00:00",
  "params": { "scene_threshold": 0.3, "interval": 2, "hash_distance": 8, "stable_distance": 10 },
  "stats": { "total_extracted": 18, "scene_frames": 5, "interval_frames": 13, "unstable_dropped": 3, "probe_rescued": 1, "duplicate_dropped": 9, "kept": 6 },
  "label_set": ["首页", "搜索", "商品列表", "…", "自定义标签"],
  "keyframes": [
    {
      "filename": "frame_00000.000s_interval.jpg",
      "timestamp": 0.0,
      "phash": "d5a95a2ad2b52ad4",
      "review": { "status": "kept", "labels": ["首页"] }
    }
  ]
}
```

`label_set` 和 `review` 由复核界面写入（`status`: `"kept"` / `"rejected"` / `null` 未处理）。
字段只增不改，`manifest_version` 保持 "1.0" 向后兼容。

## 管线说明

1. **关键帧提取**（`frame_extract.py`）
   - ffmpeg 场景检测（`select='gt(scene,阈值)'`）抓页面跳转帧；
   - 同时按固定间隔抽帧兜底；
   - 两路按时间戳合并，间隔 < 0.15s 的只留一帧（scene 帧优先）。
2. **去重清洗**（`dedup.py`）
   - 稳定帧过滤：与前一帧或后一帧 pHash 几乎无变化的才保留，过滤转场动画和半加载页面（首帧/尾帧倾向保留）；
   - 探针验证：与前后采样帧都差异大的"嫌疑帧"，可能是转场，也可能是只被采到一次的短停留页面。用 ffmpeg 精确抽取 t+0.5s 的探针帧比对——画面短时间内没变就是真实页面（救回），还在变就丢弃；
   - 相邻帧去重：与上一张保留帧 pHash 距离 ≤ 阈值则丢弃。
3. **manifest 生成**（`manifest.py`）
4. **复核 + 打标**（`review.py` + `review-ui/`）：本地小服务提供 `GET/PUT /api/manifest` 和截图静态服务，前端为 Vite + React 单页应用（构建产物已随仓库提供，相对路径构建，可挂在任意子路径下）。
5. **走查任务台**（`app.py` + `static/`）：FastAPI + 原生 HTML/JS。以模块方式调用 `extract.run_pipeline()`（BackgroundTasks 后台执行，进度回调写 SQLite），并把 review-ui 挂载到 `/review/{task_id}/` 实现按任务复核。接口：`POST /tasks`（上传建任务）、`GET /tasks`、`GET /tasks/{id}`、`POST /tasks/{id}/retry`。

各模块相互独立，后续可单独替换（例如换 PySceneDetect 抽帧、换 CLIP embedding 去重）。

> `extract.py` 接口说明：管线主体已封装为 `run_pipeline(video_path, output_dir, ..., progress=None, log=print)`，
> 命令行行为不变；`progress` 是 0-100 的粗粒度进度回调，供任务台显示进度用。

## 调参提示

- **录屏习惯**：走查时在每个页面停留 1–2 秒再滑动，自动去重效果最好；一刷到底的录屏会产出大量"滑动中"帧。
- **App 首页有自动轮播 banner / 动图**：同一页面的采样帧整图 pHash 会差异很大，默认的稳定帧过滤会误杀。把 `--stable-distance` 放宽到 20–28，多留候选交给人工复核剔除（实测亚马逊首页轮播场景用 28 合适）。
- 页面跳转漏检 → 调小 `--scene-threshold`；同一页面留了多张 → 调大 `--hash-distance`。

## 已知边界（MVP 取舍）

- 只做**时序相邻**去重：A→B→A 的回访页面会保留两次，交给人工复核处理；
- 缓慢渐变转场（时长明显超过 0.5s）的中间帧有小概率通过探针验证被保留，多留的帧交给人工复核剔除；
- 重复运行会清空 `frames/`、`keyframes/` 里上次产出的 `frame_*.jpg` 再写入。
# TTS-new-market-tool
