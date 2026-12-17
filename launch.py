"""Local desktop entry point. Keep the server attached to the console."""
import os
import runpy
import socket
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

os.chdir(Path(__file__).resolve().parent)
URL = 'http://127.0.0.1:8000/'
http = urllib.request.build_opener(urllib.request.ProxyHandler({}))

def ready():
    try:
        with http.open(URL, timeout=1) as response:
            return '<title>今天吃啥</title>'.encode() in response.read(2048)
    except OSError:
        return False

def show():
    print('今天吃啥已启动。请在使用期间保留服务窗口。', URL, flush=True)
    if os.getenv('EAT_NO_BROWSER') != '1':
        webbrowser.open(URL)

def wait_for_server():
    for _ in range(120):
        if ready():
            show()
            return
        time.sleep(.5)
    print('尚未启动成功。请查看窗口内的错误信息。', flush=True)

if __name__ == '__main__':
    if ready():
        show()
        sys.exit(0)
    with socket.socket() as s:
        if s.connect_ex(('127.0.0.1', 8000)) == 0:
            sys.exit('端口 8000 已被其他程序占用，未启动。')
    print('正在启动数据库和应用，首次运行请稍候。退出请按 Ctrl+C。', flush=True)
    threading.Thread(target=wait_for_server, daemon=True).start()
    try:
        runpy.run_path('local_mysql.py', run_name='__main__')
    except KeyboardInterrupt:
        print('服务已停止。')
