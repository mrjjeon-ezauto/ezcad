import subprocess, time, re, os, sys
import xml.etree.ElementTree as ET
os.makedirs('shots', exist_ok=True)
def run(c): r = subprocess.run(c, shell=True, capture_output=True, text=True); return r.stdout + r.stderr
def sh(c): return subprocess.run('adb shell ' + c, shell=True, capture_output=True, text=True).stdout
def shot(name):
    with open(f'shots/{name}.png', 'wb') as f: f.write(subprocess.run('adb exec-out screencap -p', shell=True, capture_output=True).stdout)
def nodes():
    sh('uiautomator dump /sdcard/u.xml'); x = sh('cat /sdcard/u.xml')
    try: return list(ET.fromstring(x[x.index('<?xml'):]).iter('node'))
    except Exception: return []
box = lambda e: list(map(int, re.findall(r'-?\d+', e.get('bounds'))))
def webview():
    for _ in range(40):
        for e in nodes():
            if e.get('class') == 'android.webkit.WebView': return box(e)
        time.sleep(1)
def frames():
    d = sh('dumpsys window displays')
    r = {}
    for t in ('statusBars', 'navigationBars', 'ime'):
        for m in re.finditer(r'type=%s\b[^\n]*?frame=\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\][^\n]*?visible=(\w+)' % t, d):
            r[t] = ([int(x) for x in m.groups()[:4]], m.group(5))
    return r
bad = []
def check(name):
    time.sleep(3); shot(name); w, f = webview(), frames()
    ok = bool(w) and 'statusBars' in f and 'navigationBars' in f
    if ok:
        for t, (b, vis) in f.items():
            if vis == 'true' and min(w[2], b[2]) > max(w[0], b[0]) and min(w[3], b[3]) > max(w[1], b[1]): ok = False
    print(name, 'webview', w, f, 'OK' if ok else 'OVERLAP', flush=True)
    if not ok: bad.append(name)
def start(): sh('monkey -p com.ezauto.ezcad -c android.intent.category.LAUNCHER 1'); time.sleep(15)
sh('settings put secure show_ime_with_hard_keyboard 1')
print(run('adb install -r prev/old.apk')); start(); check('old-161'); assert bad == ['old-161'], 'overlap not reproduced on 1.6.1'
bad.clear()
print(run('adb uninstall com.ezauto.ezcad'), run('adb install -r new.apk')); start(); check('new-landscape')
for mode in ('threebutton', 'gestural'):
    sh('cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.' + mode); time.sleep(5); check('new-' + mode)
ed = [e for e in nodes() if e.get('class') == 'android.widget.EditText']
print('edit', [box(e) for e in ed])
b = max((box(e) for e in ed), key=lambda b: b[1])
sh(f'input tap {(b[0]+b[2])//2} {(b[1]+b[3])//2}'); time.sleep(3); check('new-keyboard')
if frames().get('ime', (0, ''))[1] != 'true': bad.append('keyboard not shown')
sh('input text LINE'); time.sleep(1); shot('new-keyboard-typed')
sh('input keyevent BACK'); check('new-keyboard-closed')
sh('settings put system accelerometer_rotation 0'); sh('settings put system user_rotation 1'); time.sleep(4); check('new-rotated')
print('running:', sh('pidof com.ezauto.ezcad')); print('BAD', bad)
import base64, io
from PIL import Image
for n in ('old-161', 'new-landscape', 'new-threebutton', 'new-keyboard-typed', 'new-rotated'):
    im = Image.open(f'shots/{n}.png').convert('RGB'); im.thumbnail((1280, 1280)); o = io.BytesIO(); im.save(o, 'JPEG', quality=70)
    b = base64.b64encode(o.getvalue()).decode()
    for i in range(0, len(b), 4000): print('IMG', n, b[i:i+4000])
sys.exit(1 if bad else 0)
