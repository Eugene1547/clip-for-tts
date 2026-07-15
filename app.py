#!/usr/bin/env python3
"""走查任务台：上传录屏 -> 后台拆解 -> 复核打标 -> （走查/报告，建设中）

启动：python3 app.py    （或 python3 -m uvicorn app:app --port 8000）
"""

import json
import os
import shutil
import sqlite3
import threading
import uuid
from datetime import datetime

import uvicorn
from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from config import DATA_DIR, DB_PATH
from extract import run_pipeline

BASE = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE, "static")
REVIEW_DIST = os.path.join(BASE, "review-ui", "dist")

MARKETS = {"SA", "AE", "EG", "BR"}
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


# ---------- 后台拆解 ----------

def find_video(task_dir):
    for f in os.listdir(task_dir):
        if os.path.splitext(f)[1].lower() in ALLOWED_EXT:
            return os.path.join(task_dir, f)
    return None


def process_task(task_id):
    task_dir = os.path.join(DATA_DIR, task_id)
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
    market: str = Form(...),
    flow: str = Form(""),
    version: str = Form(""),
    figma_url: str = Form(""),
):
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in ALLOWED_EXT:
        raise HTTPException(400, "只支持 mp4 / mov 文件")
    if market not in MARKETS:
        raise HTTPException(400, f"目标市场必须是 {'/'.join(sorted(MARKETS))} 之一")
    if flow and flow not in FLOWS:
        raise HTTPException(400, "所属路径不合法")

    task_id = uuid.uuid4().hex[:12]
    task_dir = os.path.join(DATA_DIR, task_id)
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


# ---------- 复核界面（复用 review-ui 构建产物，按任务隔离数据） ----------

def manifest_path_of(task_id):
    task_row(task_id)  # 不存在则 404
    return os.path.join(DATA_DIR, task_id, "manifest.json")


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
    path = os.path.join(DATA_DIR, task_id, "keyframes", filename)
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
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
app.mount("/data", StaticFiles(directory=DATA_DIR), name="data")

if __name__ == "__main__":
    print("走查任务台：http://127.0.0.1:8000/")
    print(f"本地存储区：{DATA_DIR}")
    uvicorn.run(app, host="127.0.0.1", port=8000, log_level="warning")
