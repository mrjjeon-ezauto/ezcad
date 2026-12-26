import subprocess, time, re, os, sys, threading, functools
import xml.etree.ElementTree as ET
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
os.makedirs('shots', exist_ok=True)
class H(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*'); super().end_headers()
threading.Thread(target=ThreadingHTTPServer(('0.0.0.0', 8000), functools.partial(H, directory='srv')).serve_forever, daemon=True).start()
def sh(c): return subprocess.run('adb shell ' + c, shell=True, capture_output=True, text=True).stdout
n = [0]
def shot(name):
    n[0] += 1
    with open(f'shots/{n[0]:02d}-{name}.png', 'wb') as f: f.write(subprocess.run('adb exec-out screencap -p', shell=True, capture_output=True).stdout)
def nodes():
    sh('uiautomator dump /sdcard/u.xml'); x = sh('cat /sdcard/u.xml')
    try: return list(ET.fromstring(x[x.index('<?xml'):]).iter('node'))
    except Exception: return []
def find(pats, t=60):
    end = time.time() + t
    while time.time() < end:
        ns = nodes()
        for p in pats:
            for e in ns:
                s = e.get('text') or e.get('content-desc') or ''
                if re.fullmatch(p, s, re.I | re.S):
                    a = list(map(int, re.findall(r'\d+', e.get('bounds')))); print('found', repr(s), a, flush=True)
                    return (a[0] + a[2]) // 2, (a[1] + a[3]) // 2
        time.sleep(1)
    shot('missing'); print('MISSING', pats, [(e.get('text'), e.get('class')) for e in ns if e.get('text')][:60]); print(sh('logcat -d -t 400')); sys.exit(1)
def tap(*p, t=60):
    x, y = find(p, t); shot('before-tap'); sh(f'input tap {x} {y}')
ver = lambda: re.search(r'versionName=(\S+)', sh('dumpsys package com.ezauto.ezcad')).group(1)
start = lambda: sh('monkey -p com.ezauto.ezcad -c android.intent.category.LAUNCHER 1')
print(subprocess.run('adb install -r old.apk', shell=True, capture_output=True, text=True).stdout, ver(), flush=True)
start()
tap('지금 업데이트', t=120)
tap('설정 열기')
tap('Allow from this source')
time.sleep(2); shot('allowed'); sh('input keyevent BACK'); time.sleep(4); shot('back')
print('pid after allowing:', sh('pidof com.ezauto.ezcad'), flush=True)
if not sh('pidof com.ezauto.ezcad').strip():
    start(); tap('지금 업데이트')
tap('Update', 'Install', t=90)
end = time.time() + 90
while time.time() < end and ver() != '1.6.9': time.sleep(2)
print('version now', ver(), flush=True)
time.sleep(3); shot('installed')
if ver() != '1.6.9': sys.exit(1)
tap('Open', t=20); time.sleep(12); shot('reopened')
print('running:', sh('pidof com.ezauto.ezcad'))
find([r'.*EZCAD v1\.6\.9.*'], 60)
print('PASS')
