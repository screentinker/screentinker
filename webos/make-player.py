#!/usr/bin/env python3
"""Put the built-in player into an LG app folder: make-player.py <tizen folder> <app folder> <version>.
player.html is tizen/index.html with its scripts taken out: js/lg-platform.js starts them once storage is open."""
import json, os, re, shutil, sys
tz, app, ver, ipk = sys.argv[1:5]
src = open(os.path.join(tz, 'index.html'), encoding='utf-8').read()
# A Samsung decoder cannot open a tall video and needs the server's copy of it. An LG one can: without this file the player plays the original.
SAMSUNG_ONLY = {'js/video-plan.js'}
names = [n for n in re.findall(r'<script src="([^"]+)"></script>', src) if n.startswith('js/') and n not in SAMSUNG_ONLY]
first, rest = names[0], names[1:]
assert first == 'js/debug-log.js' and rest[-1] == 'js/app.js', names
out = os.path.join(app, 'player', 'js'); os.makedirs(out, exist_ok=True)
share = os.path.join(tz, '..', 'server', 'player')
for n in names:
    base = os.path.basename(n); p = os.path.join(tz, n)
    if not os.path.isfile(p): sys.exit('make-player: %s is not there (run tizen/build-wgt.sh once, it copies shared files)' % p)
    if base == 'trust.js': continue                       # the app has the same file already
    shutil.copy(p, out)
# The app's own self-update (js/app.js), the same code for the built-in player: it is not running in player.html.
own = open(os.path.join(app, 'js', 'app.js'), encoding='utf-8').read()
part = re.search(r"  // -+ self-update\n(.*?)(?=\n  // -{20,})", own, re.S).group(1)
assert 'function checkUpdate()' in part and 'function updateAttempt(' in part
pick = lambda n: re.search(r'  var %s = [^\n]+' % n, own).group(0)
open(os.path.join(out, 'lg-update.js'), 'w', encoding='utf-8').write('''/* Written by make-player.py from js/app.js. */
(function () {
  'use strict';
  var serverUrl = '', trust = {
    locked: function () { return !window.StLg || StLg.refusesUpdates(); },
    updateProblem: function () { var t = window.__stTrust; return t ? t.updateProblem.apply(t, arguments) : 'the checker is not running'; },
    mustSign: function (kind) { var t = window.__stTrust; return !!(t && t.mustSign(kind)); }
  };
  var APP_VERSION_FALLBACK = %s, IPK_FILE = %s;
%s
%s
  function log(m) { try { console.log('[lg-update] ' + m); } catch (e) { /* */ } }
%s
  function server() { try { serverUrl = (localStorage.getItem('st_server_url') || '').replace(/\\/+$/, ''); } catch (e) { serverUrl = ''; } return serverUrl; }
  function check() { if (server()) checkUpdate(); }
  window.StLgUpdate = { check: check, now: function () { server(); return updateNow(); } };
  setTimeout(check, 15000); setInterval(check, UPDATE_CHECK_MS);
})();
''' % (json.dumps(ver), json.dumps(ipk), pick('KEY_UPDATE_TRIED'), pick('UPDATE_CHECK_MS'), part))
os.makedirs(os.path.join(app, 'player', 'css'), exist_ok=True)
for f in os.listdir(os.path.join(tz, 'css')): shutil.copy(os.path.join(tz, 'css', f), os.path.join(app, 'player', 'css'))
where = lambda n: 'js/trust.js' if n == 'js/trust.js' else 'player/' + n
body = re.sub(r'\s*<!-- #125: Samsung device-API bridges\..*?-->', '', src, flags=re.S)
body = re.sub(r'\s*<script src="[^"]*"></script>', '', body)
body = re.sub(r'\s*<object id="avPlayer"[^>]*></object>', '\n    <div id="avPlayer"></div>', body)
body = body.replace('href="css/style.css"', 'href="player/css/style.css"')
vendor = ''.join('    <script src="vendor/%s.js"></script>\n' % v for v in ('cordova.webos', 'storage', 'configuration', 'deviceInfo', 'power'))
conf = '    <script>window.__stLg = %s;</script>\n' % json.dumps({'version': ver, 'scripts': [where(n) for n in rest] + ['player/js/lg-update.js']})
body = body.replace('<link rel="stylesheet"', '<script src="player/%s"></script>\n    <link rel="stylesheet"' % first, 1)
body = body.replace('</body>', vendor + conf + ''.join('    <script src="js/%s.js"></script>\n' % j for j in ('device-control', 'lg-store', 'lg-video', 'lg-platform')) + '</body>')
open(os.path.join(app, 'player.html'), 'w', encoding='utf-8').write(body)
shutil.copy(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'probe.mp4'), app)
i = os.path.join(app, 'index.html'); h = open(i, encoding='utf-8').read()
open(i, 'w', encoding='utf-8').write(h.replace('<script src="js/app.js">', '<script>window.__stBuiltin = 1;</script>\n  <script src="js/app.js">', 1))
print('built-in player: %d files from %s' % (len(names), tz))
