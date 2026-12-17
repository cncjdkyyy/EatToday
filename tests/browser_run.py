import subprocess, sys, time, urllib.request, os
from pathlib import Path

Path("docs").mkdir(exist_ok=True)
proc = subprocess.Popen(
    [
        sys.executable,
        "-m",
        "uvicorn",
        "backend.main:app",
        "--port",
        "18765",
        "--log-level",
        "warning",
    ]
)
try:
    for _ in range(20):
        if proc.poll() != None:
            raise RuntimeError("测试服务启动失败")
        try:
            urllib.request.build_opener(urllib.request.ProxyHandler({})).open(
                "http://127.0.0.1:18765/", timeout=1
            )
            break
        except OSError:
            time.sleep(0.25)
    subprocess.run(["node", "tests/browser.cjs"], check=True, timeout=80)
finally:
    proc.terminate()
    proc.wait()
