#!/usr/bin/env python3
"""Local HTTP server for Xyrce Tech (cross-platform Linux/macOS/Windows)."""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
PUBLIC_DIR = (ROOT_DIR / "public").resolve()
PROJECTS_DIR = (ROOT_DIR / "projects").resolve()
CUSTOM_CATALOG_PATH = PROJECTS_DIR / "_custom_catalog.json"
SETTINGS_PATH = PROJECTS_DIR / "_settings.json"

PROJECT_ID_RE = re.compile(r"^[a-zA-Z0-9_-]+$")
PROJECT_ROUTE_RE = re.compile(r"^/api/projects/([a-zA-Z0-9_-]+)$")

MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".ico": "image/x-icon",
    ".txt": "text/plain; charset=utf-8",
    ".csv": "text/csv; charset=utf-8",
    ".xls": "application/vnd.ms-excel; charset=utf-8",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}


def atomic_write_utf8(target: Path, text: str) -> None:
    """Write text as UTF-8 without BOM atomically via a temporary file."""
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{target.name}.",
        suffix=".tmp",
        dir=str(target.parent),
    )
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as handle:
            handle.write(text)
        os.replace(tmp_name, target)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def open_browser(url: str) -> None:
    """Open the target URL in the user's graphical browser when available."""
    if sys.platform.startswith("linux"):
        if not (os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY")):
            print(f"No graphical display detected; open {url} in your browser.")
            return
        for cmd in ("xdg-open", "gio"):
            exe = shutil.which(cmd)
            if not exe:
                continue
            args = [exe, "open", url] if cmd == "gio" else [exe, url]
            try:
                subprocess.Popen(
                    args,
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    start_new_session=True,
                )
                return
            except OSError:
                continue
        webbrowser.open(url)
        return

    if sys.platform == "darwin":
        open_exe = shutil.which("open")
        if open_exe:
            try:
                subprocess.Popen(
                    [open_exe, url],
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    start_new_session=True,
                )
                return
            except OSError:
                pass
    webbrowser.open(url)


def check_already_running(host: str, port: int) -> bool:
    """Return True if an active Xyrce Tech server responds on host:port."""
    check_host = "127.0.0.1" if host in ("0.0.0.0", "::", "") else host
    url = f"http://{check_host}:{port}/api/health"
    try:
        with urllib.request.urlopen(url, timeout=1.0) as resp:
            if resp.status != 200:
                return False
            data = json.loads(resp.read().decode("utf-8"))
            return isinstance(data, dict) and data.get("app") == "xyrce-tech"
    except (OSError, urllib.error.URLError, ValueError):
        return False


def list_projects() -> list[dict]:
    """Scan PROJECTS_DIR for project JSON files and return summary metadata."""
    entries: list[tuple[float, Path]] = []
    for item in PROJECTS_DIR.iterdir():
        if not item.is_file():
            continue
        if item.suffix.lower() != ".json":
            continue
        if item.name.startswith("_"):
            continue
        try:
            mtime = item.stat().st_mtime
        except OSError:
            continue
        entries.append((mtime, item))

    entries.sort(key=lambda pair: pair[0], reverse=True)

    result: list[dict] = []
    for mtime, path in entries:
        try:
            proj = json.loads(path.read_text(encoding="utf-8-sig"))
        except (OSError, ValueError):
            continue
        if not isinstance(proj, dict):
            continue

        enclosure = proj.get("enclosure")
        rows_val = 0
        mpr_val = 0
        if isinstance(enclosure, dict):
            if enclosure.get("rows"):
                try:
                    rows_val = int(enclosure["rows"])
                except (TypeError, ValueError):
                    rows_val = 0
            if enclosure.get("modulesPerRow"):
                try:
                    mpr_val = int(enclosure["modulesPerRow"])
                except (TypeError, ValueError):
                    mpr_val = 0

        devices = proj.get("devices")
        if isinstance(devices, list):
            dev_count = len(devices)
        elif devices:
            dev_count = 1
        else:
            dev_count = 0

        wires = proj.get("wires")
        if isinstance(wires, list):
            wire_count = len(wires)
        elif wires:
            wire_count = 1
        else:
            wire_count = 0

        id_val = str(proj["id"]) if proj.get("id") else path.stem
        name_val = str(proj["name"]) if proj.get("name") else id_val
        if proj.get("updatedAt"):
            upd_val = str(proj["updatedAt"])
        else:
            upd_val = (
                datetime.fromtimestamp(mtime, tz=timezone.utc)
                .isoformat()
                .replace("+00:00", "Z")
            )

        result.append(
            {
                "id": id_val,
                "name": name_val,
                "updatedAt": upd_val,
                "rows": rows_val,
                "modulesPerRow": mpr_val,
                "deviceCount": dev_count,
                "wireCount": wire_count,
            }
        )
    return result


class XyrceHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


class XyrceRequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: object) -> None:
        return

    def _send_bytes(
        self,
        data: bytes,
        status: int = 200,
        content_type: str = "application/octet-stream",
        send_body: bool = True,
    ) -> None:
        try:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            if send_body and data:
                self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _send_text(
        self,
        text: str,
        status: int = 200,
        content_type: str = "application/json; charset=utf-8",
        send_body: bool = True,
    ) -> None:
        self._send_bytes(
            text.encode("utf-8"),
            status=status,
            content_type=content_type,
            send_body=send_body,
        )

    def _send_json_error(self, status: int, message: str) -> None:
        payload = json.dumps(
            {"ok": False, "error": message},
            ensure_ascii=False,
            separators=(",", ":"),
        )
        self._send_text(
            payload,
            status=status,
            content_type="application/json; charset=utf-8",
        )

    def _read_body_text(self) -> str:
        length_header = self.headers.get("Content-Length")
        if not length_header:
            return ""
        try:
            length = int(length_header)
        except ValueError:
            return ""
        if length <= 0:
            return ""
        raw = self.rfile.read(length)
        return raw.decode("utf-8-sig")

    def do_OPTIONS(self) -> None:
        try:
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", "0")
            self.end_headers()
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self) -> None:
        self._dispatch("GET")

    def do_HEAD(self) -> None:
        self._dispatch("HEAD")

    def do_POST(self) -> None:
        self._dispatch("POST")

    def do_DELETE(self) -> None:
        self._dispatch("DELETE")

    def _dispatch(self, method: str) -> None:
        try:
            parsed_url = urllib.parse.urlsplit(self.path)
            raw_path = urllib.parse.unquote(parsed_url.path)

            if raw_path == "/api/health" and method == "GET":
                self._send_text('{"ok":true,"app":"xyrce-tech","version":"1.0.0"}', 200)
                return

            if raw_path == "/api/projects":
                if method == "GET":
                    items = list_projects()
                    out = json.dumps(items, ensure_ascii=False, separators=(",", ":"))
                    self._send_text(out, 200)
                    return

                if method == "POST":
                    body = self._read_body_text()
                    if not body or not body.strip():
                        self._send_json_error(400, "Empty request body")
                        return
                    parsed = json.loads(body)
                    if not isinstance(parsed, dict):
                        self._send_json_error(
                            400,
                            "Invalid project id (allowed: a-z, A-Z, 0-9, _, -)",
                        )
                        return
                    proj_id = str(parsed.get("id") or "")
                    if not PROJECT_ID_RE.match(proj_id):
                        self._send_json_error(
                            400,
                            "Invalid project id (allowed: a-z, A-Z, 0-9, _, -)",
                        )
                        return
                    target_path = PROJECTS_DIR / f"{proj_id}.json"
                    atomic_write_utf8(target_path, body)
                    ok_json = json.dumps(
                        {"ok": True, "id": proj_id},
                        ensure_ascii=False,
                        separators=(",", ":"),
                    )
                    self._send_text(ok_json, 200)
                    return

            match = PROJECT_ROUTE_RE.match(raw_path)
            if match:
                proj_id = match.group(1)
                target_path = PROJECTS_DIR / f"{proj_id}.json"

                if method == "GET":
                    if not target_path.is_file():
                        self._send_json_error(404, "Project not found")
                        return
                    content = target_path.read_text(encoding="utf-8-sig")
                    self._send_text(content, 200)
                    return

                if method == "DELETE":
                    if not target_path.is_file():
                        self._send_json_error(404, "Project not found")
                        return
                    target_path.unlink()
                    del_json = json.dumps(
                        {"ok": True, "id": proj_id},
                        ensure_ascii=False,
                        separators=(",", ":"),
                    )
                    self._send_text(del_json, 200)
                    return

            if raw_path == "/api/catalog":
                if method == "GET":
                    if CUSTOM_CATALOG_PATH.is_file():
                        cat_json = CUSTOM_CATALOG_PATH.read_text(encoding="utf-8-sig")
                        if not cat_json.strip():
                            cat_json = "[]"
                    else:
                        cat_json = "[]"
                    self._send_text(cat_json, 200)
                    return

                if method == "POST":
                    body = self._read_body_text()
                    if not body or not body.strip():
                        body = "[]"
                    json.loads(body)
                    atomic_write_utf8(CUSTOM_CATALOG_PATH, body)
                    self._send_text('{"ok":true}', 200)
                    return

            if raw_path == "/api/settings":
                if method == "GET":
                    if SETTINGS_PATH.is_file():
                        set_json = SETTINGS_PATH.read_text(encoding="utf-8-sig")
                        if not set_json.strip():
                            set_json = "{}"
                    else:
                        set_json = "{}"
                    self._send_text(set_json, 200)
                    return

                if method == "POST":
                    body = self._read_body_text()
                    if not body or not body.strip():
                        body = "{}"
                    json.loads(body)
                    atomic_write_utf8(SETTINGS_PATH, body)
                    self._send_text('{"ok":true}', 200)
                    return

            if raw_path.startswith("/api/"):
                self._send_json_error(404, "API endpoint not found")
                return

            if method not in ("GET", "HEAD"):
                self._send_text(
                    "Method Not Allowed",
                    status=405,
                    content_type="text/plain; charset=utf-8",
                )
                return

            self._serve_static(raw_path, send_body=(method == "GET"))
        except Exception as exc:
            self._send_json_error(500, str(exc))

    def _serve_static(self, raw_path: str, send_body: bool) -> None:
        if ".." in raw_path:
            self._send_text(
                "Forbidden",
                status=403,
                content_type="text/plain; charset=utf-8",
                send_body=send_body,
            )
            return

        rel = "index.html" if raw_path in ("", "/") else raw_path.lstrip("/")
        candidate = (PUBLIC_DIR / rel).resolve()

        if not candidate.is_relative_to(PUBLIC_DIR):
            self._send_text(
                "Forbidden",
                status=403,
                content_type="text/plain; charset=utf-8",
                send_body=send_body,
            )
            return

        if candidate.is_dir():
            candidate = candidate / "index.html"

        if not candidate.is_file():
            self._send_text(
                "Not Found",
                status=404,
                content_type="text/plain; charset=utf-8",
                send_body=send_body,
            )
            return

        ext = candidate.suffix.lower()
        ctype = MIME_TYPES.get(ext, "application/octet-stream")
        file_bytes = candidate.read_bytes()
        self._send_bytes(file_bytes, status=200, content_type=ctype, send_body=send_body)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Xyrce Tech local web CAD HTTP server"
    )
    parser.add_argument(
        "--host",
        default="127.0.0.1",
        help="Host interface to bind (default: 127.0.0.1)",
    )
    parser.add_argument(
        "-p",
        "--port",
        type=int,
        default=8080,
        help="Starting port to bind (default: 8080, falls back up to +10)",
    )
    parser.add_argument(
        "--open-browser",
        action="store_true",
        help="Open the application URL in the default browser",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    PUBLIC_DIR.mkdir(parents=True, exist_ok=True)
    PROJECTS_DIR.mkdir(parents=True, exist_ok=True)

    browser_host = "127.0.0.1" if args.host in ("0.0.0.0", "::", "") else args.host

    if args.open_browser and check_already_running(args.host, args.port):
        existing_url = f"http://{browser_host}:{args.port}/"
        print(f"Xyrce Tech already running at {existing_url} — opening browser...")
        open_browser(existing_url)
        return 0

    server: XyrceHTTPServer | None = None
    bound_port: int | None = None

    for candidate_port in range(args.port, args.port + 11):
        try:
            server = XyrceHTTPServer((args.host, candidate_port), XyrceRequestHandler)
            bound_port = candidate_port
            break
        except OSError:
            print(f"Port {candidate_port} unavailable, trying next...")

    if server is None or bound_port is None:
        print(
            f"Failed to bind HTTP server on ports {args.port}..{args.port + 10}.",
            file=sys.stderr,
        )
        return 1

    bound_url = f"http://{browser_host}:{bound_port}/"
    print("==========================================")
    print("  Xyrce Tech (Slate Tech Local CAD)")
    print(f"  Server running at: {bound_url}")
    print(f"  Projects dir: {PROJECTS_DIR}")
    print("  Press Ctrl+C to stop.")
    print("==========================================")

    def _handle_sigterm(_signum: int, _frame: object) -> None:
        raise SystemExit(0)

    signal.signal(signal.SIGTERM, _handle_sigterm)

    if args.open_browser:
        open_browser(bound_url)

    try:
        server.serve_forever()
    except (KeyboardInterrupt, SystemExit):
        print("\nStopping Xyrce Tech server...")
    finally:
        server.server_close()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
