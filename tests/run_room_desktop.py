"""在独立的 D 盘测试实例上运行桌面端/移动端多人房间流程。"""

from pathlib import Path
import os, sys, subprocess, socket, time, urllib.request, uuid

root = Path(__file__).resolve().parents[1]
out = Path(os.getenv("EATTODAY_TEST_OUTPUT", str(root.parent / "outputs"))).resolve()
if out.drive.upper() != "D:":
    raise SystemExit("Set EATTODAY_TEST_OUTPUT to a D-drive directory")
out.mkdir(parents=True, exist_ok=True)
(out / "temp").mkdir(exist_ok=True)
env = os.environ.copy()
env.update(
    TEMP=str(out / "temp"),
    TMP=str(out / "temp"),
    PYTHONUTF8="1",
    PYTHONDONTWRITEBYTECODE="1",
    PYTHONPYCACHEPREFIX=str(out / "pycache"),
    DATABASE_URL="sqlite:///"
    + (out / ("room-browser-" + uuid.uuid4().hex + ".db")).as_posix(),
    EATTODAY_TEST_OUTPUT=str(out),
)
with socket.socket() as sock:
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
env["EATTODAY_TEST_URL"] = "http://127.0.0.1:" + str(port)
with (out / "desktop-browser-server.log").open("wb") as log:
    proc = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            "backend.main:app",
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
        ],
        cwd=root,
        env=env,
        stdout=log,
        stderr=subprocess.STDOUT,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    try:
        http = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        for _ in range(80):
            if proc.poll() is not None:
                raise RuntimeError(
                    "Review server failed; see desktop-browser-server.log"
                )
            try:
                http.open(env["EATTODAY_TEST_URL"], timeout=1)
                break
            except OSError:
                time.sleep(0.25)
        else:
            raise RuntimeError("Review server not ready")
        with (out / "desktop-browser.log").open("wb") as f:
            r = subprocess.run(
                [
                    "node",
                    str(
                        root
                        / "tests"
                        / os.getenv(
                            "EATTODAY_BROWSER_SCRIPT", "browser_room_desktop.cjs"
                        )
                    ),
                ],
                cwd=root,
                env=env,
                stdout=f,
                stderr=subprocess.STDOUT,
                timeout=240,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        print((out / "desktop-browser.log").read_text("utf8", errors="replace"))
    finally:
        if os.name == "nt":
            subprocess.run(
                ["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True
            )
        else:
            proc.terminate()
        proc.wait(timeout=15)
raise SystemExit(r.returncode)
