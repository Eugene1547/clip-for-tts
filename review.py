#!/usr/bin/env python3
"""复核界面服务：零依赖（Python 标准库），服务前端页面 + manifest 读写 API。

用法：
    python review.py                  # 在当前目录找 manifest.json / keyframes/
    python review.py --dir out/       # 指定 extract.py 的输出目录
    python review.py --port 8765 --no-browser

API：
    GET  /api/manifest   读取 manifest.json
    PUT  /api/manifest   整体写回 manifest.json（原子写入）
    GET  /keyframes/<f>  截图文件
    GET  /*              前端静态资源（review-ui/dist）
"""

import argparse
import json
import os
import posixpath
import sys
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

BASE = os.path.dirname(os.path.abspath(__file__))
DIST = os.path.join(BASE, "review-ui", "dist")

MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
}


def make_handler(data_dir):
    manifest_path = os.path.join(data_dir, "manifest.json")
    keyframes_dir = os.path.join(data_dir, "keyframes")
    write_lock = threading.Lock()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):  # 安静模式，只打错误
            pass

        def _send(self, code, body, ctype="application/json; charset=utf-8"):
            if isinstance(body, (dict, list)):
                body = json.dumps(body, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _send_file(self, path):
            ext = os.path.splitext(path)[1].lower()
            try:
                with open(path, "rb") as f:
                    body = f.read()
            except OSError:
                self._send(404, {"error": "not found"})
                return
            self._send(200, body, MIME.get(ext, "application/octet-stream"))

        def _safe_join(self, root, rel):
            # 防目录穿越：规范化后必须仍在 root 内
            rel = posixpath.normpath(rel).lstrip("/")
            path = os.path.normpath(os.path.join(root, rel))
            return path if path.startswith(os.path.abspath(root)) else None

        def do_GET(self):
            path = self.path.split("?")[0]
            if path == "/api/manifest":
                if not os.path.isfile(manifest_path):
                    self._send(404, {"error": "manifest_not_found", "dir": data_dir})
                    return
                with open(manifest_path, encoding="utf-8") as f:
                    self._send(200, f.read().encode("utf-8"))
                return
            if path.startswith("/keyframes/"):
                p = self._safe_join(keyframes_dir, path[len("/keyframes/"):])
                if p:
                    self._send_file(p)
                else:
                    self._send(404, {"error": "not found"})
                return
            # 前端静态资源，未命中的路径回退到 index.html
            if not os.path.isdir(DIST):
                self._send(500, "前端未构建：请先在 review-ui/ 目录运行 npm install && npm run build".encode("utf-8"),
                           "text/plain; charset=utf-8")
                return
            rel = "index.html" if path == "/" else path
            p = self._safe_join(DIST, rel)
            if not p or not os.path.isfile(p):
                p = os.path.join(DIST, "index.html")
            self._send_file(p)

        def do_PUT(self):
            if self.path.split("?")[0] != "/api/manifest":
                self._send(404, {"error": "not found"})
                return
            length = int(self.headers.get("Content-Length", 0))
            raw = self.rfile.read(length)
            try:
                data = json.loads(raw)
            except ValueError:
                self._send(400, {"error": "invalid json"})
                return
            # 原子写入：先写临时文件再替换，避免写一半损坏 manifest
            with write_lock:
                tmp = manifest_path + ".tmp"
                with open(tmp, "w", encoding="utf-8") as f:
                    json.dump(data, f, ensure_ascii=False, indent=2)
                os.replace(tmp, manifest_path)
            self._send(200, {"ok": True})

    return Handler


def main():
    p = argparse.ArgumentParser(description="录屏拆解结果的人工复核 + 打标界面")
    p.add_argument("--dir", default=".", help="extract.py 的输出目录（含 manifest.json 和 keyframes/，默认当前目录）")
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--no-browser", action="store_true", help="不自动打开浏览器")
    args = p.parse_args()

    data_dir = os.path.abspath(args.dir)
    if not os.path.isfile(os.path.join(data_dir, "manifest.json")):
        print(f"提示：{data_dir} 下没有 manifest.json，界面会引导你先运行 extract.py")

    server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(data_dir))
    url = f"http://127.0.0.1:{args.port}/"
    print(f"复核界面已启动：{url}（数据目录 {data_dir}，Ctrl+C 退出）")
    if not args.no_browser:
        threading.Timer(0.3, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已退出")
        sys.exit(0)


if __name__ == "__main__":
    main()
