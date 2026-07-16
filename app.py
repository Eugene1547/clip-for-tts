#!/usr/bin/env python3
"""走查任务台：上传录屏 -> 后台拆解 -> 复核打标 -> （走查/报告，建设中）

启动：python3 app.py    （或 python3 -m uvicorn app:app --port 8000）
"""

import json
import os
import re
import shutil
import sqlite3
import subprocess
import threading
import traceback
import uuid
from datetime import datetime
from typing import List

import uvicorn
from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from config import DATA_DIR, DB_PATH, EXPORT_DIR
from extract import run_pipeline

BASE = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE, "static")
REVIEW_DIST = os.path.join(BASE, "review-ui", "dist")

MARKETS = {"GLOBAL", "US", "UK", "EU", "JP", "DE"}
FLOWS = {"下单流程", "售后流程", "搜索流程", "直播间流程", "未指定"}
ALLOWED_EXT = {".mp4", ".mov"}

# 拆解参数。真实 App 录屏常有轮播 banner/滑动浏览，稳定帧阈值放宽到 28
# 多留候选给人工复核（见 README「调参提示」）；要恢复 extract.py 默认改回 10。
EXTRACT_PARAMS = {"stable_distance": 28}

manifest_write_lock = threading.Lock()

app = FastAPI(title="走查任务台")


@app.middleware("http")
async def no_cache(request, call_next):
    """本地工具：禁用静态资源缓存，改前端后刷新即生效。"""
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-cache"
    return response


@app.exception_handler(Exception)
async def unhandled_error(request, exc):
    """本地工具：把真实错误透出给前端，避免只看到干巴巴的 HTTP 500。"""
    traceback.print_exc()
    return JSONResponse(status_code=500,
                        content={"detail": f"{type(exc).__name__}: {exc}"})


# ---------- 数据库 ----------

def db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    os.makedirs(DATA_DIR, exist_ok=True)
    with db() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS tasks (
                id          TEXT PRIMARY KEY,
                task_type   TEXT NOT NULL DEFAULT 'inspection',
                name        TEXT NOT NULL,
                market      TEXT NOT NULL,
                flow        TEXT,
                version     TEXT,
                figma_url   TEXT,
                status      TEXT NOT NULL,   -- processing / pending_review / reviewed / failed
                progress    INTEGER NOT NULL DEFAULT 0,
                frame_total INTEGER,
                frame_kept  INTEGER,
                error       TEXT,
                created_at  TEXT NOT NULL,
                result_dir  TEXT NOT NULL
            )
        """)
        # 走查工作台：设计稿 / 配对 / 机器差异 / 问题清单
        conn.execute("""
            CREATE TABLE IF NOT EXISTS designs (
                task_id TEXT NOT NULL, file TEXT NOT NULL, label TEXT DEFAULT '',
                PRIMARY KEY (task_id, file)
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS pairs (
                id TEXT PRIMARY KEY, task_id TEXT NOT NULL,
                screenshot_file TEXT NOT NULL, design_file TEXT,
                page_label TEXT, status TEXT NOT NULL DEFAULT 'paired',
                engine_status TEXT NOT NULL DEFAULT 'pending'
                -- engine_status: pending / done / failed / unsupported
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS diffs (
                id TEXT PRIMARY KEY, pair_id TEXT NOT NULL, task_id TEXT NOT NULL,
                type TEXT, bbox_screenshot TEXT, bbox_design TEXT,
                expected REAL, measured REAL, unit TEXT DEFAULT 'pt', confidence REAL,
                status TEXT NOT NULL DEFAULT 'pending',
                severity TEXT, note TEXT, ignore_reason TEXT,
                low_confidence INTEGER NOT NULL DEFAULT 0
            )
        """)
        # 旧库补列（CREATE TABLE IF NOT EXISTS 不会给已有表加列）
        for table, column, decl in (
            ("pairs", "engine_status", "TEXT NOT NULL DEFAULT 'pending'"),
            ("diffs", "low_confidence", "INTEGER NOT NULL DEFAULT 0"),
        ):
            cols = {r["name"] for r in conn.execute(f"PRAGMA table_info({table})")}
            if column not in cols:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {decl}")
        conn.execute("""
            CREATE TABLE IF NOT EXISTS issues (
                id TEXT PRIMARY KEY, task_id TEXT NOT NULL,
                pair_id TEXT, diff_id TEXT,
                page_label TEXT, description TEXT NOT NULL,
                severity TEXT NOT NULL, note TEXT,
                source TEXT NOT NULL DEFAULT 'machine',
                created_at TEXT NOT NULL
            )
        """)


def recover_orphan_tasks():
    """启动时把上次进程中断遗留的"拆解中"任务标为失败，让前端出现重试按钮。

    后台拆解随进程一起消失（BackgroundTasks 不持久化），此刻数据库里
    任何 processing 行都不可能再有活着的管线。
    """
    with db() as conn:
        conn.execute(
            "UPDATE tasks SET status = 'failed', error = '服务重启导致拆解中断，请点击重试'"
            " WHERE status = 'processing'")


def task_row(task_id):
    with db() as conn:
        row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
    if not row:
        raise HTTPException(404, "任务不存在")
    return dict(row)


def update_task(task_id, **fields):
    cols = ", ".join(f"{k} = ?" for k in fields)
    with db() as conn:
        conn.execute(f"UPDATE tasks SET {cols} WHERE id = ?", (*fields.values(), task_id))


def task_dir_of(task_id):
    return os.path.join(DATA_DIR, task_id)


def safe_export_name(name):
    cleaned = re.sub(r"[^\w\u4e00-\u9fff.-]+", "-", name.strip(), flags=re.UNICODE)
    return cleaned.strip(".-")[:80] or "export"


def unique_dir(parent, name):
    path = os.path.join(parent, name)
    if not os.path.exists(path):
        return path
    for i in range(2, 1000):
        candidate = os.path.join(parent, f"{name}-{i}")
        if not os.path.exists(candidate):
            return candidate
    raise RuntimeError("无法创建唯一导出目录")


def load_task_manifest(task_id):
    path = manifest_path_of(task_id)
    if not os.path.isfile(path):
        raise HTTPException(404, "manifest_not_found")
    with open(path, encoding="utf-8") as f:
        return json.load(f)


# ---------- 后台拆解 ----------

def find_video(task_dir):
    for f in os.listdir(task_dir):
        if os.path.splitext(f)[1].lower() in ALLOWED_EXT:
            return os.path.join(task_dir, f)
    return None


def process_task(task_id):
    task_dir = task_dir_of(task_id)
    try:
        video = find_video(task_dir)
        if not video:
            raise RuntimeError("找不到已上传的视频文件")
        stats = run_pipeline(
            video, task_dir,
            progress=lambda pct: update_task(task_id, progress=pct),
            **EXTRACT_PARAMS,
        )
        update_task(task_id, status="pending_review", progress=100, error=None,
                    frame_total=stats["total_extracted"], frame_kept=stats["kept"])
    except Exception as e:  # 任何一步失败都置 failed，供前端重试
        update_task(task_id, status="failed", error=str(e)[:500])


# ---------- 任务接口 ----------

@app.post("/tasks")
async def create_task(
    background: BackgroundTasks,
    file: UploadFile = File(...),
    name: str = Form(""),
    market: str = Form("GLOBAL"),
    flow: str = Form(""),
    version: str = Form(""),
    figma_url: str = Form(""),
):
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in ALLOWED_EXT:
        raise HTTPException(400, "只支持 mp4 / mov 文件")
    market = (market or "GLOBAL").strip().upper()
    if market not in MARKETS:
        raise HTTPException(400, f"目标市场必须是 {'/'.join(sorted(MARKETS))} 之一")
    if flow and flow not in FLOWS:
        raise HTTPException(400, "所属路径不合法")

    task_id = uuid.uuid4().hex[:12]
    task_dir = task_dir_of(task_id)
    os.makedirs(task_dir, exist_ok=True)
    with open(os.path.join(task_dir, f"source{ext}"), "wb") as out:
        shutil.copyfileobj(file.file, out)

    stem = os.path.splitext(os.path.basename(file.filename or "video"))[0]
    name = name.strip() or f"{market}-{stem}-{datetime.now():%Y%m%d}"
    with db() as conn:
        conn.execute(
            "INSERT INTO tasks (id, name, market, flow, version, figma_url,"
            " status, progress, created_at, result_dir)"
            " VALUES (?, ?, ?, ?, ?, ?, 'processing', 0, ?, ?)",
            (task_id, name, market, flow or "未指定", version.strip(),
             figma_url.strip(), datetime.now().isoformat(timespec="seconds"),
             os.path.relpath(task_dir, BASE)),
        )
    background.add_task(process_task, task_id)
    return task_row(task_id)


@app.get("/tasks")
def list_tasks():
    with db() as conn:
        rows = conn.execute("SELECT * FROM tasks ORDER BY created_at DESC").fetchall()
    return [dict(r) for r in rows]


@app.get("/tasks/{task_id}")
def get_task(task_id: str):
    return task_row(task_id)


@app.post("/tasks/{task_id}/retry")
def retry_task(task_id: str, background: BackgroundTasks):
    task = task_row(task_id)
    if task["status"] != "failed":
        raise HTTPException(400, "只有失败的任务可以重试")
    update_task(task_id, status="processing", progress=0, error=None)
    background.add_task(process_task, task_id)
    return task_row(task_id)


@app.delete("/tasks/{task_id}")
def delete_task(task_id: str):
    with db() as conn:
        deleted = conn.execute("DELETE FROM tasks WHERE id = ?", (task_id,)).rowcount
        for table in ("designs", "pairs", "diffs", "issues"):
            conn.execute(f"DELETE FROM {table} WHERE task_id = ?", (task_id,))
    shutil.rmtree(task_dir_of(task_id), ignore_errors=True)
    return {"ok": True, "deleted": deleted}


@app.post("/tasks/{task_id}/export")
async def export_task_images(task_id: str, request: Request):
    task = task_row(task_id)
    if task["status"] != "reviewed":
        raise HTTPException(400, "只有复核完成的任务可以导出图片")

    try:
        body = json.loads(await request.body() or b"{}")
    except ValueError:
        raise HTTPException(400, "invalid json")
    selected = set(body.get("filenames") or [])

    manifest = load_task_manifest(task_id)
    ordered = [
        k for k in manifest.get("keyframes", [])
        if (k.get("review") or {}).get("status") == "kept"
        and (not selected or k.get("filename") in selected)
    ]
    if not ordered:
        raise HTTPException(400, "没有可导出的图片")

    os.makedirs(EXPORT_DIR, exist_ok=True)
    folder_name = safe_export_name(
        f"{task['name']}-{datetime.now():%Y%m%d-%H%M%S}"
    )
    export_dir = unique_dir(EXPORT_DIR, folder_name)
    os.makedirs(export_dir, exist_ok=False)

    keyframes_dir = os.path.join(task_dir_of(task_id), "keyframes")
    exported = []
    for i, keyframe in enumerate(ordered, start=1):
        filename = keyframe.get("filename", "")
        if "/" in filename or "\\" in filename or ".." in filename:
            continue
        src = os.path.join(keyframes_dir, filename)
        if not os.path.isfile(src):
            continue
        ext = os.path.splitext(filename)[1].lower() or ".jpg"
        dest_name = f"{i:03d}{ext}"
        dest = os.path.join(export_dir, dest_name)
        shutil.copy2(src, dest)
        exported.append(dest_name)

    if not exported:
        shutil.rmtree(export_dir, ignore_errors=True)
        raise HTTPException(400, "选中的图片文件不存在")
    return {"ok": True, "count": len(exported), "export_dir": export_dir, "files": exported}


@app.post("/exports/open")
async def open_export_dir(request: Request):
    try:
        body = json.loads(await request.body() or b"{}")
    except ValueError:
        raise HTTPException(400, "invalid json")
    path = os.path.abspath(os.path.expanduser(body.get("path") or ""))
    export_root = os.path.abspath(EXPORT_DIR)
    if not path.startswith(export_root + os.sep) or not os.path.isdir(path):
        raise HTTPException(400, "导出目录不合法")
    if os.name == "posix":
        opener = "open" if os.uname().sysname == "Darwin" else "xdg-open"
        subprocess.Popen([opener, path], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    elif os.name == "nt":
        os.startfile(path)  # type: ignore[attr-defined]
    return {"ok": True}


# ---------- 走查工作台 ----------

ALLOWED_IMG_EXT = {".png", ".jpg", ".jpeg"}
DIFF_TYPE_CN = {"spacing": "间距", "margin": "边距", "alignment": "对齐"}
DIFF_STATUSES = {"pending", "confirmed", "ignored"}


def pair_row(pair_id):
    with db() as conn:
        row = conn.execute("SELECT * FROM pairs WHERE id = ?", (pair_id,)).fetchone()
    if not row:
        raise HTTPException(404, "配对不存在")
    return dict(row)


ENGINE_VERSION = "cv-2a.0"
# 引擎串行锁：CPU 密集且 OCR 模型全局单例，同时也避免预计算和 GET 兜底重复算同一配对
engine_lock = threading.Lock()


def compute_pair_diffs(pair_id):
    """跑真实对比引擎（diff_engine）并把候选差异落库。

    保存配对时用 BackgroundTasks 预计算，GET /diffs 时同步兜底，共用本函数；
    已算过（done / unsupported）直接返回，重入安全。
    """
    with engine_lock:
        with db() as conn:
            row = conn.execute("SELECT * FROM pairs WHERE id = ?", (pair_id,)).fetchone()
        if not row:
            return  # 等锁期间配对被解除
        pair = dict(row)
        if pair["engine_status"] in ("done", "unsupported"):
            return

        task_dir = task_dir_of(pair["task_id"])
        try:
            from diff_engine import run_pair  # 延迟导入：引擎依赖缺失不影响任务台其他功能
            result = run_pair(
                os.path.join(task_dir, "keyframes", pair["screenshot_file"]),
                os.path.join(task_dir, "designs", pair["design_file"]),
                task_dir,
            )
        except Exception as e:
            traceback.print_exc()
            with db() as conn:
                conn.execute("UPDATE pairs SET engine_status = 'failed' WHERE id = ?",
                             (pair_id,))
            print(f"[engine] 配对 {pair_id} 计算失败：{e}")
            return

        with db() as conn:
            if result["status"] == "unsupported":
                conn.execute("UPDATE pairs SET engine_status = 'unsupported' WHERE id = ?",
                             (pair_id,))
                print(f"[engine] 配对 {pair_id} 不支持：{result['reason']}")
                return
            conn.execute("DELETE FROM diffs WHERE pair_id = ?", (pair_id,))
            conn.executemany(
                "INSERT INTO diffs (id, pair_id, task_id, type, bbox_screenshot,"
                " bbox_design, expected, measured, unit, confidence, status, low_confidence)"
                " VALUES (?,?,?,?,?,?,?,?,?,?,'pending',?)",
                [(f"d_{uuid.uuid4().hex[:8]}", pair_id, pair["task_id"], d["type"],
                  json.dumps(d["bbox_screenshot"]), json.dumps(d["bbox_design"]),
                  d["expected"], d["measured"], d["unit"], d["confidence"],
                  int(d["low_confidence"])) for d in result["diffs"]])
            conn.execute("UPDATE pairs SET engine_status = 'done' WHERE id = ?", (pair_id,))


def diff_as_json(row):
    return {
        "id": row["id"],
        "type": row["type"],
        "bbox_screenshot": json.loads(row["bbox_screenshot"]),
        "bbox_design": json.loads(row["bbox_design"]),
        "expected": row["expected"], "measured": row["measured"], "unit": row["unit"],
        "confidence": row["confidence"],
        "low_confidence": bool(row["low_confidence"]),
        "status": row["status"],
        "severity": row["severity"], "note": row["note"], "ignore_reason": row["ignore_reason"],
    }


@app.get("/inspect/{task_id}")
def inspect_page(task_id: str):
    task_row(task_id)
    return FileResponse(os.path.join(STATIC_DIR, "inspect.html"))


@app.get("/api/tasks/{task_id}/inspect-data")
def inspect_data(task_id: str):
    task = task_row(task_id)
    manifest = load_task_manifest(task_id)
    screenshots, labels = [], []
    for k in manifest.get("keyframes", []):
        review = k.get("review") or {}
        if review.get("status") != "kept":
            continue
        label = (review.get("labels") or [""])[0]
        screenshots.append({"file": k["filename"], "label": label})
        if label and label not in labels:
            labels.append(label)
    with db() as conn:
        designs = [dict(r) for r in conn.execute(
            "SELECT file, label FROM designs WHERE task_id = ? ORDER BY file", (task_id,))]
        pairs = [dict(r) for r in conn.execute(
            "SELECT * FROM pairs WHERE task_id = ?", (task_id,))]
    return {"task": task, "screenshots": screenshots, "designs": designs,
            "pairs": pairs, "label_options": labels}


@app.post("/api/tasks/{task_id}/designs")
async def upload_designs(task_id: str, files: List[UploadFile] = File(...)):
    task_row(task_id)
    designs_dir = os.path.join(task_dir_of(task_id), "designs")
    os.makedirs(designs_dir, exist_ok=True)
    saved = []
    for f in files:
        ext = os.path.splitext(f.filename or "")[1].lower()
        if ext not in ALLOWED_IMG_EXT:
            continue
        stem = safe_export_name(os.path.splitext(os.path.basename(f.filename))[0])
        name = f"{stem}{ext}"
        i = 2
        while os.path.exists(os.path.join(designs_dir, name)):
            name = f"{stem}-{i}{ext}"
            i += 1
        with open(os.path.join(designs_dir, name), "wb") as out:
            shutil.copyfileobj(f.file, out)
        saved.append(name)
    with db() as conn:
        conn.executemany(
            "INSERT OR IGNORE INTO designs (task_id, file, label) VALUES (?, ?, '')",
            [(task_id, n) for n in saved])
        designs = [dict(r) for r in conn.execute(
            "SELECT file, label FROM designs WHERE task_id = ? ORDER BY file", (task_id,))]
    return {"saved": saved, "designs": designs}


@app.put("/api/tasks/{task_id}/pairs")
async def save_pairs(task_id: str, request: Request, background: BackgroundTasks):
    """整体保存配对设置：设计稿标签、figma 链接、配对关系。

    已存在且截图/设计稿都没变的配对保留原 id（其差异记录不丢）；其余重建。
    新建配对立即后台预计算差异，用户切到差异标注视图时大概率已算完。
    """
    task_row(task_id)
    try:
        body = json.loads(await request.body())
    except ValueError:
        raise HTTPException(400, "invalid json")

    with db() as conn:
        if "figma_url" in body:
            conn.execute("UPDATE tasks SET figma_url = ? WHERE id = ?",
                         ((body.get("figma_url") or "").strip(), task_id))
        for d in body.get("designs", []):
            conn.execute("UPDATE designs SET label = ? WHERE task_id = ? AND file = ?",
                         (d.get("label", ""), task_id, d.get("file", "")))

        old = {(r["screenshot_file"], r["design_file"]): dict(r) for r in conn.execute(
            "SELECT * FROM pairs WHERE task_id = ?", (task_id,))}
        new_keys = set()
        result = []
        for p in body.get("pairs", []):
            key = (p.get("screenshot_file"), p.get("design_file"))
            if not key[0] or not key[1]:
                continue
            new_keys.add(key)
            if key in old:
                conn.execute("UPDATE pairs SET page_label = ? WHERE id = ?",
                             (p.get("page_label", ""), old[key]["id"]))
                old[key]["page_label"] = p.get("page_label", "")
                result.append(old[key])
            else:
                pid = f"p_{uuid.uuid4().hex[:8]}"
                conn.execute(
                    "INSERT INTO pairs (id, task_id, screenshot_file, design_file, page_label)"
                    " VALUES (?, ?, ?, ?, ?)",
                    (pid, task_id, key[0], key[1], p.get("page_label", "")))
                result.append({"id": pid, "task_id": task_id, "screenshot_file": key[0],
                               "design_file": key[1], "page_label": p.get("page_label", ""),
                               "status": "paired", "engine_status": "pending"})
                background.add_task(compute_pair_diffs, pid)
        # 被解除的配对连同其机器差异一起删除（已确认的问题保留在 issues 表）
        for key, row in old.items():
            if key not in new_keys:
                conn.execute("DELETE FROM pairs WHERE id = ?", (row["id"],))
                conn.execute("DELETE FROM diffs WHERE pair_id = ?", (row["id"],))
    return {"pairs": result}


@app.get("/api/pairs/{pair_id}/diffs")
def get_pair_diffs(pair_id: str):
    pair = pair_row(pair_id)
    if pair["engine_status"] == "pending":
        compute_pair_diffs(pair_id)  # 预计算没赶上就同步算完再返回，前端无感知
        pair = pair_row(pair_id)
    with db() as conn:
        rows = conn.execute("SELECT * FROM diffs WHERE pair_id = ?", (pair_id,)).fetchall()
    return {"engine_version": ENGINE_VERSION, "engine_status": pair["engine_status"],
            "diffs": [diff_as_json(r) for r in rows]}


@app.patch("/api/diffs/{diff_id}")
async def patch_diff(diff_id: str, request: Request):
    try:
        body = json.loads(await request.body())
    except ValueError:
        raise HTTPException(400, "invalid json")
    status = body.get("status")
    if status not in DIFF_STATUSES:
        raise HTTPException(400, f"status 必须是 {'/'.join(sorted(DIFF_STATUSES))} 之一")
    if status == "confirmed" and body.get("severity") not in ("P1", "P2"):
        raise HTTPException(400, "确认问题必须选择严重等级 P1/P2")

    with db() as conn:
        row = conn.execute("SELECT * FROM diffs WHERE id = ?", (diff_id,)).fetchone()
        if not row:
            raise HTTPException(404, "差异不存在")
        diff = dict(row)
        conn.execute(
            "UPDATE diffs SET status = ?, severity = ?, note = ?, ignore_reason = ? WHERE id = ?",
            (status, body.get("severity"), (body.get("note") or "").strip(),
             body.get("ignore_reason"), diff_id))
        # 同步问题清单：确认 -> 写入 issues；其他状态 -> 移除对应 issue
        conn.execute("DELETE FROM issues WHERE diff_id = ?", (diff_id,))
        if status == "confirmed":
            pair = conn.execute("SELECT * FROM pairs WHERE id = ?", (diff["pair_id"],)).fetchone()
            desc = (f"{DIFF_TYPE_CN.get(diff['type'], diff['type'])}差异："
                    f"设计 {diff['expected']:g}{diff['unit']}，实测 {diff['measured']:g}{diff['unit']}")
            conn.execute(
                "INSERT INTO issues (id, task_id, pair_id, diff_id, page_label, description,"
                " severity, note, source, created_at) VALUES (?,?,?,?,?,?,?,?,'machine',?)",
                (f"i_{uuid.uuid4().hex[:8]}", diff["task_id"], diff["pair_id"], diff_id,
                 pair["page_label"] if pair else "", desc, body["severity"],
                 (body.get("note") or "").strip(), datetime.now().isoformat(timespec="seconds")))
        updated = conn.execute("SELECT * FROM diffs WHERE id = ?", (diff_id,)).fetchone()
    return diff_as_json(updated)


@app.get("/api/tasks/{task_id}/issues")
def list_issues(task_id: str):
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM issues WHERE task_id = ? ORDER BY created_at", (task_id,)).fetchall()
    return [dict(r) for r in rows]


@app.post("/api/tasks/{task_id}/issues")
async def add_manual_issue(task_id: str, request: Request):
    task_row(task_id)
    try:
        body = json.loads(await request.body())
    except ValueError:
        raise HTTPException(400, "invalid json")
    description = (body.get("description") or "").strip()
    if not description:
        raise HTTPException(400, "问题描述不能为空")
    if body.get("severity") not in ("P1", "P2"):
        raise HTTPException(400, "严重等级必须是 P1/P2")
    issue_id = f"i_{uuid.uuid4().hex[:8]}"
    with db() as conn:
        conn.execute(
            "INSERT INTO issues (id, task_id, page_label, description, severity, note,"
            " source, created_at) VALUES (?,?,?,?,?,?,'manual',?)",
            (issue_id, task_id, (body.get("page_label") or "").strip(), description,
             body["severity"], (body.get("note") or "").strip(),
             datetime.now().isoformat(timespec="seconds")))
        row = conn.execute("SELECT * FROM issues WHERE id = ?", (issue_id,)).fetchone()
    return dict(row)


@app.delete("/api/issues/{issue_id}")
def delete_issue(issue_id: str):
    with db() as conn:
        row = conn.execute("SELECT diff_id FROM issues WHERE id = ?", (issue_id,)).fetchone()
        if not row:
            raise HTTPException(404, "问题不存在")
        conn.execute("DELETE FROM issues WHERE id = ?", (issue_id,))
        if row["diff_id"]:  # 机器差异回到待处理，可重新判断
            conn.execute("UPDATE diffs SET status = 'pending', severity = NULL, note = NULL"
                         " WHERE id = ?", (row["diff_id"],))
    return {"ok": True}


@app.post("/api/tasks/{task_id}/report")
def generate_report(task_id: str):
    task = task_row(task_id)
    if task["status"] not in ("reviewed", "report_generated"):
        raise HTTPException(400, "复核完成后才能生成报告")
    update_task(task_id, status="report_generated")
    return task_row(task_id)


# ---------- 复核界面（复用 review-ui 构建产物，按任务隔离数据） ----------

def manifest_path_of(task_id):
    task_row(task_id)  # 不存在则 404
    return os.path.join(task_dir_of(task_id), "manifest.json")


@app.get("/review/{task_id}/api/manifest")
def get_manifest(task_id: str):
    path = manifest_path_of(task_id)
    if not os.path.isfile(path):
        raise HTTPException(404, "manifest_not_found")
    with open(path, encoding="utf-8") as f:
        return JSONResponse(json.load(f))


@app.put("/review/{task_id}/api/manifest")
async def put_manifest(task_id: str, request: Request):
    path = manifest_path_of(task_id)
    try:
        data = json.loads(await request.body())
    except ValueError:
        raise HTTPException(400, "invalid json")
    with manifest_write_lock:  # 原子写入，避免写一半损坏
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        os.replace(tmp, path)

    # 状态流转：全部截图处理完 -> 复核完成；否则回到待复核
    keyframes = data.get("keyframes", [])
    done = keyframes and all(
        (k.get("review") or {}).get("status") is not None for k in keyframes)
    task = task_row(task_id)
    if task["status"] in ("pending_review", "reviewed"):
        update_task(task_id, status="reviewed" if done else "pending_review")
    return {"ok": True}


@app.get("/review/{task_id}/keyframes/{filename}")
def get_keyframe(task_id: str, filename: str):
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(404)
    path = os.path.join(task_dir_of(task_id), "keyframes", filename)
    if not os.path.isfile(path):
        raise HTTPException(404)
    return FileResponse(path)


@app.get("/review/{task_id}")
def review_redirect(task_id: str):
    return RedirectResponse(f"/review/{task_id}/")


@app.get("/review/{task_id}/")
def review_index(task_id: str):
    task_row(task_id)
    return FileResponse(os.path.join(REVIEW_DIST, "index.html"))


@app.get("/review/{task_id}/assets/{filename}")
def review_asset(task_id: str, filename: str):
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(404)
    path = os.path.join(REVIEW_DIST, "assets", filename)
    if not os.path.isfile(path):
        raise HTTPException(404)
    return FileResponse(path)


# ---------- 静态资源 ----------

@app.get("/")
def index():
    return FileResponse(os.path.join(STATIC_DIR, "index.html"))


init_db()
recover_orphan_tasks()
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
app.mount("/data", StaticFiles(directory=DATA_DIR), name="data")

if __name__ == "__main__":
    print("走查任务台：http://127.0.0.1:8000/")
    print(f"本地存储区：{DATA_DIR}")
    print(f"默认导出区：{EXPORT_DIR}")
    # reload=True：改动代码后自动重启，避免"进程还在跑旧代码"导致的诡异 500
    uvicorn.run("app:app", host="127.0.0.1", port=8000, log_level="warning",
                reload=True, reload_dirs=[BASE])
