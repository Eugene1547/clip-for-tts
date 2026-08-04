# CLIP FOR TTS

把 App 操作录屏（**mp4 / mov / gif**）自动拆解成一组**去重后的页面截图** + 一份 **manifest.json** 元数据，再通过复核界面人工确认（保留 / 剔除）并给每个页面打类型标签，结果写回 manifest，可一键导出保留的截图。

桌面端 Electron 应用，界面来自 Astryx 组件与品牌主题。当前版本 **v0.2.0**。

## 结构

| 目录 | 说明 |
|---|---|
| `clip-extractor/` | Electron 主进程：任务服务、`app://` 协议路由、ffmpeg 拆解管线（`src/main/`） |
| `review-ui/` | 前端（React 19 + Astryx + Vite），双入口：`board.html` 任务台首页 + `index.html` 复核页；构建产物 `dist/` 被 Electron 以 `extraResources` 打包为 `ui/` |

Electron 自包含：拆解、去重、manifest、复核、导出全部在 `clip-extractor` 内用 TypeScript 实现，前端经 `app://ui` 同源加载。

## 开发 / 构建

前端依赖 `@astryxdesign/*`（内部包，需内网 registry；`review-ui/.npmrc` 已指向）。Electron 的构建和打包脚本会自动先构建 `review-ui`：

```bash
cd review-ui && npm install
```
```bash
cd clip-extractor && npm install
npm run build        # 前端 + Electron 主进程生产构建
npm run dev          # 开发模式，弹出 Electron 窗口（读取 ../review-ui/dist）
```

打包分发：

```bash
cd clip-extractor
npm run dist:local   # 无签名本机测试 ZIP（内含 .app），输出到 release/
npm run dist:dir     # 无签名 .app 目录，便于快速本地验证
npm run dist         # 正式签名 + 公证 DMG，需 Developer ID 和 Apple 公证凭据
```

ffmpeg 由 `ffmpeg-static` 随包提供，无需系统安装。

## 使用

1. 任务台首页拖拽或点选录屏（**mp4 / mov / gif，支持多文件批量**）→ 弹层填项目名（默认「市场-文件名-日期」）、目标市场等 → 开始拆解。
2. 任务列表显示状态（拆解中 / 待复核 / 复核完成 / 失败）与「抽帧 N → 保留 M」统计，每 3 秒刷新，可按阶段 / 项目名筛选；失败可重试，任务卡「更多」里可删除。
3. 点「进入复核」逐张确认，键盘优先：`Enter` 保留并下一张、`X`/`⌫` 剔除、`←/→`(或 `K/J`) 切换、`1–9` 打 / 取消标签、`U` 重置、`N` 新建标签、`?` 快捷键面板。改动 0.6s 后自动写回 manifest。
4. 复核完成后在任务卡或复核页导出保留截图，弹层可勾选、按顺序命名，导出后可「在 Finder 中打开」。

首页右下角显示版本号。语言（中 / EN）与深浅色主题可在首页右上角切换，与复核页同源共享。

## v0.2.0 变化

- **支持 GIF**：GIF 走与视频相同的 ffmpeg 管线，并使用更激进的短片默认参数（`interval=0.5`、`scene_threshold=0.25`），避免几秒的 GIF 被间隔兜底漏采。
- **更多候选帧（展开 + 一键救回）**：复核页当前截图下方可展开「更多候选帧」，显示拆解时被自动丢弃的帧（介于当前与下一张之间），按原因分组标注（疑似快速动画 / 转场、近似重复）。快速动画的关键帧容易被「稳定帧过滤」误删，在这里点「保留」即可救回成正式关键帧（复制进 `keyframes/`、写入 manifest，可复核可导出）。被丢弃的帧图片一直保留在任务的 `frames/` 目录，此功能不需重跑拆解。

## 本地存储

运行数据放在项目目录外，仓库只留源码。数据目录按优先级选第一个可写的：

- macOS：`~/Library/Application Support/TTS New Market Tool/`
- Windows：`%LOCALAPPDATA%/TTS New Market Tool/`
- Linux：`~/.local/share/TTS New Market Tool/`
- 兜底：`~/TTS New Market Tool Data/`

每个任务的视频 / 截图 / manifest 在 `{task_id}/` 下，任务元信息存 `tasks.json`。导出默认到 `~/Downloads/TTS New Market Exports/`。二者可用环境变量覆盖：`TTS_TOOL_DATA_DIR`、`TTS_TOOL_EXPORT_DIR`。

## 拆解管线

1. **关键帧提取**（`pipeline/ffmpeg.ts`）：ffmpeg 场景检测（`select='gt(scene,阈值)'`）抓页面跳转帧 + 固定间隔抽帧兜底，两路按时间戳合并（间隔 < 0.15s 只留一帧，scene 帧优先）。
2. **去重清洗**（`pipeline/dedup.ts`）：
   - **稳定帧过滤**：与前一帧或后一帧 pHash 几乎无变化的才保留，过滤转场动画和半加载页面（首 / 尾帧倾向保留）；
   - **探针验证**：与前后帧都差异大的嫌疑帧，抽 t±0.5s 探针帧比对——短时间没变是真实页面（救回），还在变则丢弃；
   - **相邻帧去重**：与上一张保留帧 pHash 距离 ≤ 阈值则丢弃。
   - 被前两步丢弃的帧记入 manifest `dropped_frames`，供复核页展开 / 救回。
3. **manifest 生成**（`pipeline/manifest.ts`）。

拆解参数在 `src/main/tasks.ts`：视频用 `EXTRACT_PARAMS`（`stable_distance=28`，适配有轮播 banner 的真实 App 录屏），GIF 用 `GIF_EXTRACT_PARAMS`。

## manifest.json 结构

```json
{
  "manifest_version": "1.0",
  "source_video": "input.mp4",
  "generated_at": "2026-08-03T08:00:00+00:00",
  "params": { "scene_threshold": 0.3, "interval": 2, "hash_distance": 8, "stable_distance": 28 },
  "stats": { "total_extracted": 18, "unstable_dropped": 3, "probe_rescued": 1, "duplicate_dropped": 9, "kept": 6 },
  "label_set": ["首页", "搜索", "商品列表", "…"],
  "keyframes": [
    { "filename": "frame_00000.000s_interval.jpg", "timestamp": 0.0, "phash": "d5a95a2ad2b52ad4",
      "review": { "status": "kept", "labels": ["首页"] } }
  ],
  "dropped_frames": [
    { "filename": "frame_00001.500s_scene.jpg", "timestamp": 1.5, "phash": "…", "reason": "unstable" }
  ]
}
```

`label_set` 和 `review` 由复核界面写入（`status`: `"kept"` / `"rejected"` / `null`）。字段只增不改，`manifest_version` 保持 "1.0" 向后兼容——旧任务无 `dropped_frames`，复核页的「更多候选帧」自动隐藏。

## 调参提示

- **录屏习惯**：每个页面停留 1–2 秒再滑动，自动去重效果最好；一刷到底会产出大量「滑动中」帧。
- **首页轮播 banner / 动图**：同页采样帧整图 pHash 差异大，稳定帧过滤易误杀，默认 `stable_distance=28` 多留候选交人工。
- 快速动画帧被误删 → 复核页「更多候选帧」里救回；页面跳转漏检 → 调小 `scene_threshold`；同页留多张 → 调大 `hash_distance`。

## 已知边界

- 只做**时序相邻**去重：A→B→A 的回访页面会保留两次，交人工处理；
- 缓慢渐变转场（明显超过 0.5s）的中间帧有小概率通过探针验证被保留；
- 重复运行会清空任务目录 `frames/`、`keyframes/` 里上次产出的 `frame_*.jpg` 再写入。
