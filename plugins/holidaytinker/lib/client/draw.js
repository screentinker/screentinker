/*
 * HolidayTinker screen engine, part 2 of 3: everything drawn on the canvas. Original procedural art:
 * no image files, fonts or video. Each background is { init(w,h), resize(w,h), still(ctx,w,h),
 * draw(ctx,w,h,t,dt), stop() }.
 *
 * TWO LAYERS. still() paints what does not move (gradients, hills, stones, the tree itself) onto a
 * canvas that is painted once per scene, resize or change; draw() paints only what moves (snow,
 * flames, lights) onto a transparent canvas above it, cleared each frame. Measured: repainting
 * full-screen gradients every frame was most of the cost, not the script. The vignette is CSS. Particle counts scale with Q.k (quality) and the screen's area, so a 4K panel is not
 * asked for four times the work of a 1080p one. Glows are pre-rendered sprites (drawImage is far
 * cheaper than a gradient per particle on a set-top box).
 */

function pal() {
  var p = (FEED && FEED.exp && FEED.exp.palette) || CFG.palette || {};
  return {
    bg: p.bg || '#0b2418', bg2: p.bg2 || '#14402b', accent: p.accent || '#e8c46a', accent2: p.accent2 || '#8c1c2b',
    text: p.text || '#fbf4e4', muted: p.muted || '#cdbf9c', light: p.light || '#fff6d8'
  };
}
function hexRgb(h) {
  var n = parseInt(String(h || '#ffffff').slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgba(h, a) { var c = hexRgb(h); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }
function area() { return Math.max(0.3, Math.min(2.2, (VW * VH) / (1920 * 1080))); }
function count(base) { return Math.max(1, Math.round(base * Q.k * Math.sqrt(area()))); }

var SPRITES = {};
function glowSprite(color, size) {
  var key = color + '|' + size;
  if (SPRITES[key]) return SPRITES[key];
  var c = D.createElement('canvas');
  c.width = c.height = size;
  var g = c.getContext('2d');
  var r = size / 2;
  var gr = g.createRadialGradient(r, r, 0, r, r, r);
  gr.addColorStop(0, rgba(color, 1)); gr.addColorStop(0.25, rgba(color, 0.55)); gr.addColorStop(1, rgba(color, 0));
  g.fillStyle = gr; g.fillRect(0, 0, size, size);
  SPRITES[key] = c;
  return c;
}

/* ---------------------------------------------------------------- shared particles */

function Snow(n, opts) {
  var o = opts || {};
  this.base = n; this.flakes = []; this.wind = o.wind || 0.2; this.layers = o.layers || 3; this.color = o.color || '#ffffff';
}
Snow.prototype.init = function (w, h) {
  var r = rng(7), n = count(this.base);
  this.flakes = [];
  for (var i = 0; i < n; i++) {
    var layer = i % this.layers, depth = (layer + 1) / this.layers;
    this.flakes.push({ x: r() * w, y: r() * h, r: (0.8 + r() * 2.2) * depth * Math.max(1, w / 1600), vy: (18 + r() * 26) * depth, ph: r() * 6.28, a: 0.35 + 0.55 * depth });
  }
};
Snow.prototype.draw = function (ctx, w, h, t, dt) {
  ctx.fillStyle = this.color;
  for (var i = 0; i < this.flakes.length; i++) {
    var f = this.flakes[i];
    if (Q.fps) {
      f.y += f.vy * dt * Math.max(1, h / 1080);
      f.x += (Math.sin(t * 0.7 + f.ph) * 12 + this.wind * 20) * dt;
      if (f.y > h + 4) { f.y = -4; f.x = (f.x * 7.31 + 97) % w; }
      if (f.x > w + 4) f.x = -4; else if (f.x < -4) f.x = w + 4;
    }
    ctx.globalAlpha = f.a;
    ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.2832); ctx.fill();
  }
  ctx.globalAlpha = 1;
};

function Bokeh(n, colors) { this.base = n; this.colors = colors; this.dots = []; }
Bokeh.prototype.init = function (w, h) {
  var r = rng(11), n = count(this.base);
  this.dots = [];
  for (var i = 0; i < n; i++) {
    this.dots.push({ x: r() * w, y: r() * h, s: (40 + r() * 140) * Math.max(0.6, w / 1920), vy: 4 + r() * 10, ph: r() * 6.28, c: this.colors[i % this.colors.length] });
  }
};
Bokeh.prototype.draw = function (ctx, w, h, t, dt) {
  for (var i = 0; i < this.dots.length; i++) {
    var d = this.dots[i];
    if (Q.fps) { d.y -= d.vy * dt; if (d.y < -d.s) { d.y = h + d.s; } }
    ctx.globalAlpha = 0.10 + 0.10 * (0.5 + 0.5 * Math.sin(t * 0.8 + d.ph));
    ctx.drawImage(glowSprite(d.c, 128), d.x - d.s / 2, d.y - d.s / 2, d.s, d.s);
  }
  ctx.globalAlpha = 1;
};

function Stars(n, maxY) { this.base = n; this.stars = []; this.maxY = maxY; }
Stars.prototype.init = function (w, h) {
  var r = rng(23), n = count(this.base);
  this.stars = [];
  for (var i = 0; i < n; i++) this.stars.push({ x: r() * w, y: r() * h * (this.maxY || 0.7), r: 0.5 + r() * 1.4, ph: r() * 6.28, sp: 0.5 + r() * 2 });
};
Stars.prototype.draw = function (ctx, w, h, t) {
  ctx.fillStyle = '#ffffff';
  for (var i = 0; i < this.stars.length; i++) {
    var s = this.stars[i];
    ctx.globalAlpha = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * s.sp + s.ph));
    ctx.fillRect(s.x, s.y, s.r, s.r);
  }
  ctx.globalAlpha = 1;
};

function Embers(n, color, box) { this.base = n; this.color = color; this.box = box; this.p = []; }
Embers.prototype.init = function (w, h) { this.p = []; var n = count(this.base); for (var i = 0; i < n; i++) this.p.push(this.spawn(w, h, true)); };
Embers.prototype.spawn = function (w, h, any) {
  var b = this.box ? this.box(w, h) : { x: 0, y: h * 0.7, w: w, h: h * 0.3 };
  return { x: b.x + Math.random() * b.w, y: any ? b.y + Math.random() * b.h - Math.random() * h * 0.5 : b.y + b.h * (0.6 + Math.random() * 0.4), vx: (Math.random() - 0.5) * 18, vy: -(20 + Math.random() * 50), life: 0, max: 2 + Math.random() * 4, r: 1 + Math.random() * 2.2 };
};
Embers.prototype.draw = function (ctx, w, h, t, dt) {
  var spr = glowSprite(this.color, 32);
  ctx.globalCompositeOperation = 'lighter';
  for (var i = 0; i < this.p.length; i++) {
    var e = this.p[i];
    if (Q.fps) { e.life += dt; e.x += (e.vx + Math.sin(t * 2 + i) * 8) * dt; e.y += e.vy * dt; if (e.life > e.max) this.p[i] = e = this.spawn(w, h, false); }
    var a = clamp(1 - e.life / e.max, 0, 1);
    ctx.globalAlpha = a;
    var s = e.r * 6;
    ctx.drawImage(spr, e.x - s / 2, e.y - s / 2, s, s);
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
};

/* ---------------------------------------------------------------- shapes */

function star5(ctx, x, y, r, inner) {
  ctx.beginPath();
  for (var i = 0; i < 10; i++) {
    var a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * (inner || 0.45) : r;
    if (i) ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); else ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
}
function bauble(ctx, x, y, r, color, shine) {
  var g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r);
  g.addColorStop(0, rgba('#ffffff', 0.9)); g.addColorStop(0.25, color); g.addColorStop(1, rgba('#000000', 0.55));
  ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.fill();
  ctx.fillStyle = g; ctx.globalAlpha = 0.85; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.fill(); ctx.globalAlpha = 1;
  ctx.fillStyle = '#c9a54a'; ctx.fillRect(x - r * 0.28, y - r * 1.12, r * 0.56, r * 0.3);
  if (shine) { ctx.globalAlpha = shine; ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(x - r * 0.4, y - r * 0.4, r * 0.18, 0, 6.2832); ctx.fill(); ctx.globalAlpha = 1; }
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h); ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
}
function present(ctx, x, y, w, h, color, ribbon) {
  ctx.fillStyle = color; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = rgba('#000000', 0.18); ctx.fillRect(x + w * 0.62, y, w * 0.38, h);
  ctx.fillStyle = ribbon; ctx.fillRect(x + w * 0.44, y, w * 0.12, h); ctx.fillRect(x, y + h * 0.35, w, h * 0.12);
  ctx.beginPath(); ctx.ellipse ? ctx.ellipse(x + w * 0.4, y - h * 0.08, w * 0.12, h * 0.09, -0.5, 0, 6.2832) : ctx.arc(x + w * 0.4, y - h * 0.08, w * 0.1, 0, 6.2832); ctx.fill();
  ctx.beginPath(); ctx.ellipse ? ctx.ellipse(x + w * 0.6, y - h * 0.08, w * 0.12, h * 0.09, 0.5, 0, 6.2832) : ctx.arc(x + w * 0.6, y - h * 0.08, w * 0.1, 0, 6.2832); ctx.fill();
}

/* ---------------------------------------------------------------- the four theme backgrounds */

function ClassicBg() { var p = pal(); this.snow = new Snow(160, { wind: 0.1 }); this.bokeh = new Bokeh(26, [p.light, p.accent, '#ffd9a0']); this.p = p; }
ClassicBg.prototype.init = function (w, h) { this.p = pal(); this.snow.init(w, h); this.bokeh.init(w, h); };
ClassicBg.prototype.resize = ClassicBg.prototype.init;
ClassicBg.prototype.still = function (ctx, w, h) {
  var p = this.p;
  var g = ctx.createRadialGradient(w * 0.5, h * 0.25, 0, w * 0.5, h * 0.5, Math.max(w, h) * 0.8);
  g.addColorStop(0, p.bg2); g.addColorStop(1, p.bg);
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
};
ClassicBg.prototype.draw = function (ctx, w, h, t, dt) {
  var p = this.p;
  this.bokeh.draw(ctx, w, h, t, dt);
  // Hanging ornaments along the top edge, swinging gently, kept to the right of the page title
  // (measured, at most once a second: in portrait a title can span most of the width). Fewer
  // ornaments when there is little room, none when there is none.
  var tnow = new Date().getTime();
  if (!this.tAt || tnow - this.tAt > 1000) {
    this.tAt = tnow; this.titleRight = 0;
    var hds = D.querySelectorAll ? D.querySelectorAll('.hd') : [];
    var hd = hds.length ? hds[hds.length - 1] : null;
    if (hd) for (var k = 0; k < hd.children.length; k++) { var rr = hd.children[k].getBoundingClientRect(); if (rr.width && rr.right > this.titleRight) this.titleRight = rr.right; }
  }
  var x0 = Math.max(w * 0.46, (this.titleRight || 0) + w * 0.04), room = w - x0;
  var n = Math.min(Math.max(4, Math.round(w / 330)), Math.floor(room / Math.max(70, w * 0.08))), colors = [p.accent2, p.accent, '#2f6b4f', p.accent2, '#c0c7d0'];
  for (var i = 0; i < n; i++) {
    var x = x0 + (i + 0.5) * room / n, len = h * (0.06 + 0.07 * ((i * 37) % 5) / 4), sw = Q.fps ? Math.sin(t * 0.6 + i * 1.7) * 0.05 : 0;
    var bx = x + Math.sin(sw) * len, by = Math.cos(sw) * len, r = Math.min(w, h) * (0.022 + 0.008 * (i % 3));
    ctx.strokeStyle = rgba(p.accent, 0.6); ctx.lineWidth = Math.max(1, w / 1600);
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(bx, by); ctx.stroke();
    bauble(ctx, bx, by + r, r, colors[i % colors.length], 0.5 + 0.5 * Math.sin(t * 1.5 + i));
  }
  this.snow.draw(ctx, w, h, t, dt);
};

function WinterBg() { this.stars = new Stars(140, 0.45); this.snowFar = new Snow(110, { wind: 0.35, layers: 2 }); this.snowNear = new Snow(60, { wind: 0.5, layers: 1 }); }
WinterBg.prototype.init = function (w, h) {
  this.p = pal(); this.stars.init(w, h); this.snowFar.init(w, h); this.snowNear.init(w, h);
  var r = rng(5), i;
  this.hills = [];
  for (var l = 0; l < 3; l++) {
    var pts = [], base = h * (0.62 + l * 0.11), amp = h * (0.08 - l * 0.018);
    for (i = 0; i <= 12; i++) pts.push([i * w / 12, base - Math.sin(i * 0.9 + l * 2) * amp - r() * amp * 0.5]);
    var pines = [];
    if (l > 0) for (i = 0; i < 10 + l * 6; i++) pines.push({ x: r() * w, s: (0.035 + r() * 0.04) * h * (l === 2 ? 1.4 : 0.9) });
    this.hills.push({ pts: pts, pines: pines });
  }
};
WinterBg.prototype.resize = WinterBg.prototype.init;
function ridgeY(pts, x) {
  for (var i = 1; i < pts.length; i++) if (x <= pts[i][0]) { var a = pts[i - 1], b = pts[i], k = (x - a[0]) / (b[0] - a[0] || 1); return a[1] + (b[1] - a[1]) * k; }
  return pts[pts.length - 1][1];
}
function pine(ctx, x, y, s, c) {
  ctx.fillStyle = c; ctx.beginPath();
  ctx.moveTo(x, y - s); ctx.lineTo(x + s * 0.32, y - s * 0.45); ctx.lineTo(x + s * 0.18, y - s * 0.45);
  ctx.lineTo(x + s * 0.42, y); ctx.lineTo(x - s * 0.42, y); ctx.lineTo(x - s * 0.18, y - s * 0.45); ctx.lineTo(x - s * 0.32, y - s * 0.45);
  ctx.closePath(); ctx.fill();
}
WinterBg.prototype.still = function (ctx, w, h) {
  var p = this.p;
  var g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, p.bg); g.addColorStop(0.7, p.bg2); g.addColorStop(1, '#3b5f93');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  // Moon and its halo.
  var mx = w * 0.8, my = h * 0.2, mr = Math.min(w, h) * 0.06;
  ctx.globalAlpha = 0.55; ctx.drawImage(glowSprite('#dfe9ff', 256), mx - mr * 5, my - mr * 5, mr * 10, mr * 10); ctx.globalAlpha = 1;
  ctx.fillStyle = '#f4f7ff'; ctx.beginPath(); ctx.arc(mx, my, mr, 0, 6.2832); ctx.fill();
  ctx.fillStyle = 'rgba(180,195,225,0.35)';
  ctx.beginPath(); ctx.arc(mx - mr * 0.3, my - mr * 0.2, mr * 0.2, 0, 6.2832); ctx.arc(mx + mr * 0.35, my + mr * 0.3, mr * 0.14, 0, 6.2832); ctx.fill();
  var shades = ['#9db4d6', '#c9d8ee', '#eef4fc'];
  var pineShades = ['#3a5578', '#27405f', '#1b2f48'];
  for (var l = 0; l < this.hills.length; l++) {
    var hl = this.hills[l], pts = hl.pts, i;
    for (i = 0; i < hl.pines.length; i++) pine(ctx, hl.pines[i].x, ridgeY(pts, hl.pines[i].x) + hl.pines[i].s * 0.15, hl.pines[i].s, pineShades[l]);
    ctx.fillStyle = shades[l];
    ctx.beginPath(); ctx.moveTo(0, h); ctx.lineTo(pts[0][0], pts[0][1]);
    for (i = 1; i < pts.length; i++) { var a = pts[i - 1], b = pts[i]; ctx.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); }
    ctx.lineTo(w, pts[pts.length - 1][1]); ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
  }
  // Mist over the valley.
  var m = ctx.createLinearGradient(0, h * 0.6, 0, h);
  m.addColorStop(0, 'rgba(255,255,255,0)'); m.addColorStop(1, 'rgba(255,255,255,0.18)');
  ctx.fillStyle = m; ctx.fillRect(0, h * 0.6, w, h * 0.4);
};
WinterBg.prototype.draw = function (ctx, w, h, t, dt) {
  this.stars.draw(ctx, w, h, t);
  this.snowFar.draw(ctx, w, h, t, dt);
  this.snowNear.draw(ctx, w, h, t, dt);
};

function NorthPoleBg() {}
NorthPoleBg.prototype.init = function () { this.p = pal(); };
NorthPoleBg.prototype.resize = NorthPoleBg.prototype.init;
NorthPoleBg.prototype.still = function (ctx, w, h) {
  var p = this.p;
  var g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.7);
  g.addColorStop(0, p.bg2); g.addColorStop(1, p.bg);
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  var step = Math.max(24, Math.round(Math.min(w, h) / 18));
  ctx.strokeStyle = rgba(p.accent, 0.07); ctx.lineWidth = 1; ctx.beginPath();
  for (var x = 0; x < w; x += step) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, h); }
  for (var y = 0; y < h; y += step) { ctx.moveTo(0, y + 0.5); ctx.lineTo(w, y + 0.5); }
  ctx.stroke();
};
NorthPoleBg.prototype.draw = function (ctx, w, h, t) {
  var p = this.p;
  // A slow scan line, like an old monitor.
  if (Q.fps) { var sy = (t * 60) % (h + 200) - 100; var sg = ctx.createLinearGradient(0, sy - 80, 0, sy + 80); sg.addColorStop(0, rgba(p.accent, 0)); sg.addColorStop(0.5, rgba(p.accent, 0.05)); sg.addColorStop(1, rgba(p.accent, 0)); ctx.fillStyle = sg; ctx.fillRect(0, sy - 80, w, 160); }
};

function CozyBg() { this.embers = new Embers(40, '#ffb35c'); }
CozyBg.prototype.init = function (w, h) { this.p = pal(); this.embers.init(w, h); };
CozyBg.prototype.resize = CozyBg.prototype.init;
CozyBg.prototype.still = function (ctx, w, h) {
  var p = this.p;
  ctx.fillStyle = p.bg; ctx.fillRect(0, 0, w, h);
  var g = ctx.createRadialGradient(w * 0.5, h * 1.05, 0, w * 0.5, h * 1.05, Math.max(w, h) * 0.95);
  g.addColorStop(0, rgba(p.accent, 0.5)); g.addColorStop(0.35, rgba(p.accent2, 0.22)); g.addColorStop(1, rgba(p.bg, 0));
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  // A string of warm bulbs across the top.
  var n = Math.max(8, Math.round(w / 120)), sag = h * 0.05;
  ctx.strokeStyle = 'rgba(30,18,10,0.9)'; ctx.lineWidth = Math.max(1.5, w / 1200); ctx.beginPath();
  for (var i = 0; i <= n; i++) { var x = i * w / n, y = h * 0.04 + Math.sin(i / n * Math.PI * 3) * sag * 0.3 + sag * Math.sin((i % 4) / 4 * Math.PI); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
  ctx.stroke();
};
CozyBg.prototype.draw = function (ctx, w, h, t, dt) {
  var n = Math.max(8, Math.round(w / 120)), sag = h * 0.05, i, flick = Q.fps ? 0.85 + 0.15 * Math.sin(t * 7.1) * Math.sin(t * 3.3) : 1;
  // The room's glow breathes with a cheap sprite instead of repainting the gradient.
  ctx.globalAlpha = 0.18 * flick; ctx.drawImage(glowSprite(this.p.accent, 256), w * 0.1, h * 0.55, w * 0.8, h * 0.9); ctx.globalAlpha = 1;
  var colors = ['#ffcf7a', '#ff9d5c', '#ffe6a8', '#ffb46b'];
  for (i = 0; i <= n; i++) {
    var bx = i * w / n, by = h * 0.04 + Math.sin(i / n * Math.PI * 3) * sag * 0.3 + sag * Math.sin((i % 4) / 4 * Math.PI) + h * 0.018;
    var on = Q.fps ? 0.6 + 0.4 * Math.sin(t * 1.3 + i * 2.1) : 1, s = Math.min(w, h) * 0.07;
    ctx.globalAlpha = 0.45 * on; ctx.drawImage(glowSprite(colors[i % 4], 64), bx - s / 2, by - s / 2, s, s); ctx.globalAlpha = 1;
    ctx.fillStyle = colors[i % 4]; ctx.beginPath(); ctx.arc(bx, by, Math.max(3, w / 380), 0, 6.2832); ctx.fill();
  }
  this.embers.draw(ctx, w, h, t, dt);
};

/* ---------------------------------------------------------------- the fireplace */

/*
 * Flames are short-lived glow particles rising from the logs: born white-yellow, cooling to
 * orange and red as they rise, shrinking, drawn additively. Intensity 1 to 3 scales how many and
 * how tall. Low power keeps a third of them; static draws one settled frame.
 */
function Fireplace(opts) {
  var o = opts || {};
  this.intensity = clamp(Number(o.intensity) || 2, 1, 3);
  this.stockings = o.stockings !== false;
  this.names = o.names || [];
  this.flames = []; this.sparks = null;
}
Fireplace.prototype.layout = function (w, h) {
  var fw = Math.min(w * 0.58, h * 0.9), fh = fw * 0.64;
  var x = (w - fw) / 2, y = Math.max(h * 0.16, (h - fh) * 0.42);
  return { x: x, y: y, w: fw, h: fh, ox: x + fw * 0.14, oy: y + fh * 0.22, ow: fw * 0.72, oh: fh * 0.78 };
};
Fireplace.prototype.init = function (w, h) {
  this.p = pal(); this.L = this.layout(w, h);
  var L = this.L;
  this.flames = [];
  var n = count(45 * this.intensity);
  for (var i = 0; i < n; i++) this.flames.push(this.spawn(true));
  // Flame tongues: each a teardrop whose height and sway follow a few sine waves.
  var rt = rng(17), nt = 5 + this.intensity * 2;
  this.tongues = [];
  for (i = 0; i < nt; i++) {
    var u = nt === 1 ? 0.5 : i / (nt - 1);
    this.tongues.push({ u: 0.2 + u * 0.6, h: (0.45 + rt() * 0.35) * (1 - Math.abs(u - 0.5) * 0.9), wd: (0.07 + rt() * 0.05) * (1 - Math.abs(u - 0.5) * 0.8), f1: 1.7 + rt() * 2.2, f2: 3.1 + rt() * 3, ph: rt() * 6.28 });
  }
  this.sparks = new Embers(Math.round(18 * this.intensity), '#ffcc66', function () { return { x: L.ox + L.ow * 0.2, y: L.oy + L.oh * 0.55, w: L.ow * 0.6, h: L.oh * 0.3 }; });
  this.sparks.init(w, h);
  var r = rng(3);
  this.stones = [];
  for (var row = 0; row < 9; row++) for (var c = 0; c < 8; c++) this.stones.push({ row: row, c: c, j: r() });
};
Fireplace.prototype.resize = Fireplace.prototype.init;
Fireplace.prototype.spawn = function (any) {
  var L = this.L, cx = L.ox + L.ow / 2, spread = L.ow * 0.32;
  var x = cx + (Math.random() + Math.random() + Math.random() - 1.5) * spread * 0.9;
  var max = (0.6 + Math.random() * 0.9) * (0.7 + 0.15 * this.intensity);
  return { x: x, y: L.oy + L.oh * 0.8, vx: (cx - x) * 0.35, vy: -(L.oh * (0.35 + Math.random() * 0.35)) * (0.8 + 0.1 * this.intensity), life: any ? Math.random() * max : 0, max: max, s: L.ow * (0.05 + Math.random() * 0.05) };
};
Fireplace.prototype.openingPath = function (ctx) {
  var L = this.L;
  ctx.beginPath(); ctx.moveTo(L.ox, L.oy + L.oh); ctx.lineTo(L.ox, L.oy + L.oh * 0.25);
  ctx.quadraticCurveTo(L.ox + L.ow / 2, L.oy - L.oh * 0.12, L.ox + L.ow, L.oy + L.oh * 0.25); ctx.lineTo(L.ox + L.ow, L.oy + L.oh); ctx.closePath();
};
Fireplace.prototype.still = function (ctx, w, h) {
  var p = this.p, L = this.L, i;
  // The room, lit by the fire.
  ctx.fillStyle = '#140904'; ctx.fillRect(0, 0, w, h);
  var room = ctx.createRadialGradient(L.ox + L.ow / 2, L.oy + L.oh * 0.7, 0, L.ox + L.ow / 2, L.oy + L.oh * 0.7, Math.max(w, h) * 0.85);
  room.addColorStop(0, rgba('#ff9a3c', 0.5)); room.addColorStop(0.4, rgba('#7a2f12', 0.32)); room.addColorStop(1, 'rgba(10,4,2,0)');
  ctx.fillStyle = room; ctx.fillRect(0, 0, w, h);
  // Stone surround.
  var sw = L.w / 8, sh = L.h / 9;
  for (i = 0; i < this.stones.length; i++) {
    var st = this.stones[i], off = st.row % 2 ? sw / 2 : 0, sx = L.x + st.c * sw - off, sy = L.y + st.row * sh;
    if (sx < L.x - sw / 2 || sx > L.x + L.w) continue;
    var shade = 70 + Math.round(st.j * 40);
    ctx.fillStyle = 'rgb(' + shade + ',' + Math.round(shade * 0.78) + ',' + Math.round(shade * 0.66) + ')';
    roundRect(ctx, Math.max(L.x, sx) + 2, sy + 2, Math.min(sw - 4, L.x + L.w - Math.max(L.x, sx) - 2), sh - 4, 4); ctx.fill();
  }
  // Mantel.
  ctx.fillStyle = '#4a2714'; ctx.fillRect(L.x - L.w * 0.06, L.y - L.h * 0.07, L.w * 1.12, L.h * 0.08);
  ctx.fillStyle = '#6b3a1d'; ctx.fillRect(L.x - L.w * 0.06, L.y - L.h * 0.07, L.w * 1.12, L.h * 0.025);
  // The opening.
  var og = ctx.createLinearGradient(0, L.oy, 0, L.oy + L.oh);
  og.addColorStop(0, '#050201'); og.addColorStop(1, '#2a0f05');
  ctx.fillStyle = og;
  this.openingPath(ctx); ctx.fill();
  // Stockings on the mantel.
  if (this.stockings) {
    var colorsS = [p.accent2 || '#9b1c2b', '#2f6b4f', '#b8862f', '#3a4f8f'];
    var ns = Math.max(3, Math.min(6, this.names.length || 4));
    for (i = 0; i < ns; i++) {
      var cx = L.x + L.w * ((i + 0.5) / ns), cy = L.y - L.h * 0.03, s2 = L.w * 0.055;
      ctx.fillStyle = colorsS[i % 4];
      ctx.beginPath(); ctx.moveTo(cx - s2 * 0.5, cy); ctx.lineTo(cx + s2 * 0.5, cy); ctx.lineTo(cx + s2 * 0.5, cy + s2 * 1.6);
      ctx.quadraticCurveTo(cx + s2 * 0.5, cy + s2 * 2.3, cx - s2 * 0.2, cy + s2 * 2.25); ctx.quadraticCurveTo(cx - s2 * 1.2, cy + s2 * 2.2, cx - s2 * 1.1, cy + s2 * 1.75);
      ctx.quadraticCurveTo(cx - s2 * 0.9, cy + s2 * 1.4, cx - s2 * 0.5, cy + s2 * 1.4); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#f5efe6'; ctx.fillRect(cx - s2 * 0.6, cy, s2 * 1.2, s2 * 0.42);
    }
  }
};
Fireplace.prototype.draw = function (ctx, w, h, t, dt) {
  var L = this.L, i, flick = Q.fps ? 0.82 + 0.18 * Math.sin(t * 9.3) * Math.sin(t * 4.7 + 1) : 1;
  // The firelight on the room flickers as a sprite, not a repainted gradient.
  ctx.globalAlpha = 0.22 * flick; ctx.drawImage(glowSprite('#ff9a3c', 256), L.ox - L.ow * 0.6, L.oy - L.oh * 0.6, L.ow * 2.2, L.oh * 2.2); ctx.globalAlpha = 1;
  ctx.save(); this.openingPath(ctx); ctx.clip();
  // Flames: hot tongues first, then a few bright licks of glow rising off them.
  ctx.globalCompositeOperation = 'lighter';
  var baseY = L.oy + L.oh * 0.84, hmax = L.oh * (0.55 + 0.1 * this.intensity);
  for (i = 0; i < this.tongues.length; i++) {
    var tg = this.tongues[i], tx = L.ox + L.ow * tg.u;
    var wob = Q.fps ? Math.sin(t * tg.f1 + tg.ph) * 0.18 + Math.sin(t * tg.f2 + tg.ph * 2) * 0.12 : 0;
    var th = hmax * tg.h * (0.85 + wob), tw = L.ow * tg.wd, sway = (Q.fps ? Math.sin(t * tg.f1 * 0.7 + tg.ph) : 0) * tw * 0.6;
    var gr = ctx.createLinearGradient(0, baseY, 0, baseY - th);
    gr.addColorStop(0, 'rgba(255,248,215,0.95)'); gr.addColorStop(0.25, 'rgba(255,196,90,0.85)'); gr.addColorStop(0.6, 'rgba(255,110,30,0.55)'); gr.addColorStop(1, 'rgba(200,40,10,0)');
    ctx.fillStyle = gr;
    ctx.beginPath(); ctx.moveTo(tx - tw, baseY);
    ctx.bezierCurveTo(tx - tw * 1.1, baseY - th * 0.45, tx + sway - tw * 0.35, baseY - th * 0.7, tx + sway, baseY - th);
    ctx.bezierCurveTo(tx + sway + tw * 0.35, baseY - th * 0.7, tx + tw * 1.1, baseY - th * 0.45, tx + tw, baseY);
    ctx.closePath(); ctx.fill();
  }
  for (i = 0; i < this.flames.length; i++) {
    var f = this.flames[i];
    if (Q.fps) { f.life += dt; f.x += (f.vx + Math.sin(t * 6 + i) * L.ow * 0.04) * dt; f.y += f.vy * dt; if (f.life > f.max) this.flames[i] = f = this.spawn(false); }
    var k = clamp(f.life / f.max, 0, 1), col = k < 0.3 ? '#fff1b0' : (k < 0.65 ? '#ffb347' : '#ff7a2a');
    var sz = f.s * (1 - k * 0.5);
    ctx.globalAlpha = (1 - k) * 0.6;
    ctx.drawImage(glowSprite(col, 64), f.x - sz / 2, f.y - sz / 2, sz, sz);
  }
  ctx.globalAlpha = 0.55 * flick;
  ctx.drawImage(glowSprite('#ffcf7a', 128), L.ox + L.ow * 0.2, baseY - L.oh * 0.35, L.ow * 0.6, L.oh * 0.5);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  // Sparks too stay inside the opening (the clip above): never over the stonework or the mantel.
  this.sparks.draw(ctx, w, h, t, dt);
  ctx.restore();
  // Logs and the glowing bed beneath them.
  var lx = L.ox + L.ow * 0.18, ly = L.oy + L.oh * 0.80, lw = L.ow * 0.64, lh = L.oh * 0.09;
  var bed = ctx.createRadialGradient(L.ox + L.ow / 2, ly + lh, 0, L.ox + L.ow / 2, ly + lh, lw * 0.6);
  bed.addColorStop(0, rgba('#ff8a2a', 0.9 * flick)); bed.addColorStop(1, 'rgba(120,30,5,0)');
  ctx.fillStyle = bed; ctx.fillRect(L.ox, ly - lh, L.ow, lh * 3);
  for (i = 0; i < 3; i++) {
    var yy = ly + (i === 2 ? -lh * 0.75 : lh * 0.2), xx = lx + (i === 1 ? lw * 0.08 : 0) + (i === 2 ? lw * 0.18 : 0), ww = i === 2 ? lw * 0.62 : lw * 0.92;
    ctx.save(); ctx.translate(xx + ww / 2, yy + lh / 2); ctx.rotate(i === 0 ? 0.05 : (i === 1 ? -0.07 : 0.02));
    ctx.fillStyle = '#3d2212'; roundRect(ctx, -ww / 2, -lh / 2, ww, lh, lh / 2); ctx.fill();
    ctx.fillStyle = rgba('#ff7a2a', 0.35 * flick); ctx.fillRect(-ww / 2 + lh, -lh / 2, ww - lh * 2, lh * 0.22);
    ctx.fillStyle = '#c99a6a'; ctx.beginPath(); ctx.arc(ww / 2 - lh * 0.5, 0, lh * 0.42, 0, 6.2832); ctx.fill();
    ctx.strokeStyle = '#8a5a34'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(ww / 2 - lh * 0.5, 0, lh * 0.22, 0, 6.2832); ctx.stroke();
    ctx.restore();
  }
};

/* ---------------------------------------------------------------- the tree */

/*
 * Light patterns: twinkle (each bulb on its own), chase (a wave running round the tree), steady,
 * rainbow (cycling colors). Extra ornaments: one per guest and one per approved message, when the
 * widget asks for them (capped).
 */
function Tree(opts) {
  var o = opts || {};
  this.pattern = o.pattern || 'twinkle';
  this.scale = o.scale || 1;
  this.extra = 0;
  this.snow = new Snow(90, { wind: 0.1 });
}
Tree.prototype.init = function (w, h) {
  this.p = pal();
  var r = rng(42), th = h * 0.72 * this.scale, tw = th * 0.72, cx = w / 2, top = h * (this.scale < 1 ? 0.06 : 0.13);
  this.L = { cx: cx, top: top, th: th, tw: tw };
  this.lights = []; this.orns = [];
  var tiers = 5, i;
  for (i = 0; i < 70; i++) {
    var ty = r(), y = top + th * (0.12 + 0.82 * ty), half = tw * 0.5 * (0.15 + 0.85 * ty) * 0.92;
    this.lights.push({ x: cx + (r() * 2 - 1) * half, y: y, ph: r() * 6.28, c: i % 5, k: i });
  }
  var base = 18;
  for (i = 0; i < base + 60; i++) {
    var oy = r(), half2 = tw * 0.5 * (0.15 + 0.85 * oy) * 0.85;
    this.orns.push({ x: cx + (r() * 2 - 1) * half2, y: top + th * (0.16 + 0.78 * oy), r: Math.min(w, h) * (0.012 + r() * 0.012), c: i % 4, ph: r() * 6 });
  }
  this.tiers = tiers;
  this.snow.init(w, h);
};
Tree.prototype.resize = Tree.prototype.init;
Tree.prototype.still = function (ctx, w, h) {
  var p = this.p, L = this.L, i;
  var g = ctx.createRadialGradient(L.cx, h * 0.45, 0, L.cx, h * 0.5, Math.max(w, h) * 0.75);
  g.addColorStop(0, p.bg2); g.addColorStop(1, p.bg);
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  ctx.globalAlpha = 0.5; ctx.drawImage(glowSprite(p.light, 256), L.cx - L.tw, L.top - L.th * 0.1, L.tw * 2, L.th * 1.2); ctx.globalAlpha = 1;
  // Trunk and tiers.
  ctx.fillStyle = '#4a2a14'; ctx.fillRect(L.cx - L.tw * 0.05, L.top + L.th * 0.93, L.tw * 0.1, L.th * 0.08);
  for (i = 0; i < this.tiers; i++) {
    var k0 = i / this.tiers, k1 = (i + 1.25) / this.tiers;
    var y0 = L.top + L.th * (0.05 + k0 * 0.9), y1 = L.top + L.th * Math.min(0.96, 0.05 + k1 * 0.9);
    var half = L.tw * 0.5 * (0.25 + 0.75 * Math.min(1, k1));
    var tg = ctx.createLinearGradient(L.cx - half, 0, L.cx + half, 0);
    tg.addColorStop(0, '#0d3b22'); tg.addColorStop(0.45, '#1f6b3d'); tg.addColorStop(1, '#0b3320');
    ctx.fillStyle = tg; ctx.beginPath(); ctx.moveTo(L.cx, y0);
    ctx.quadraticCurveTo(L.cx + half * 0.4, y0 + (y1 - y0) * 0.5, L.cx + half, y1);
    ctx.quadraticCurveTo(L.cx, y1 + (y1 - y0) * 0.12, L.cx - half, y1);
    ctx.quadraticCurveTo(L.cx - half * 0.4, y0 + (y1 - y0) * 0.5, L.cx, y0); ctx.fill();
    // Garland.
    ctx.strokeStyle = rgba(p.accent, 0.8); ctx.lineWidth = Math.max(1.5, w / 900);
    ctx.beginPath(); ctx.moveTo(L.cx - half * 0.8, y1 - (y1 - y0) * 0.35); ctx.quadraticCurveTo(L.cx, y1 - (y1 - y0) * 0.05, L.cx + half * 0.8, y1 - (y1 - y0) * 0.45); ctx.stroke();
  }
  // Ornaments: the base set plus extras for guests and messages.
  var colors = [p.accent2, p.accent, '#c0c7d0', '#3a6fb5'];
  var n = Math.min(this.orns.length, 18 + this.extra);
  for (i = 0; i < n; i++) { var o = this.orns[i]; bauble(ctx, o.x, o.y, o.r, colors[o.c], 0.55); }
  // The star.
  var sr = Math.min(w, h) * 0.045, sx = L.cx, sy = L.top + L.th * 0.03;
  ctx.fillStyle = '#ffd75e'; star5(ctx, sx, sy, sr, 0.45); ctx.fill();
  ctx.fillStyle = '#fff6cf'; star5(ctx, sx, sy, sr * 0.5, 0.45); ctx.fill();
  // Presents.
  var py = L.top + L.th * 0.97, pw = L.tw * 0.16;
  present(ctx, L.cx - L.tw * 0.42, py - pw * 0.8, pw, pw * 0.8, p.accent2, p.accent);
  present(ctx, L.cx - L.tw * 0.24, py - pw * 0.6, pw * 0.8, pw * 0.6, '#2b5f9e', '#e9edf5');
  present(ctx, L.cx + L.tw * 0.18, py - pw * 0.9, pw * 1.1, pw * 0.9, '#c9a24a', p.accent2);
  present(ctx, L.cx + L.tw * 0.04, py - pw * 0.5, pw * 0.7, pw * 0.5, '#2f6b4f', '#f1e6c8');
};
Tree.prototype.draw = function (ctx, w, h, t, dt) {
  var L = this.L, i;
  // Lights.
  var lc = ['#fff3c4', '#ffd36b', '#ff7b7b', '#8fd3ff', '#b6ff9e'];
  for (i = 0; i < this.lights.length; i++) {
    var lt = this.lights[i], a;
    if (!Q.fps || this.pattern === 'steady') a = 1;
    else if (this.pattern === 'chase') a = 0.25 + 0.75 * Math.max(0, Math.sin(t * 3 - lt.k * 0.35));
    else a = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * (1.5 + (lt.k % 5) * 0.4) + lt.ph));
    var col = this.pattern === 'rainbow' ? lc[(lt.c + Math.floor(t * 1.5)) % 5] : (this.pattern === 'warm' ? '#ffd9a0' : lc[lt.c]);
    var s = Math.min(w, h) * 0.035;
    ctx.globalAlpha = a * 0.7; ctx.drawImage(glowSprite(col, 64), lt.x - s / 2, lt.y - s / 2, s, s);
    ctx.globalAlpha = a; ctx.fillStyle = col; ctx.beginPath(); ctx.arc(lt.x, lt.y, Math.max(1.8, s * 0.09), 0, 6.2832); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // The star's glow pulses above the star painted on the still layer.
  var sr = Math.min(w, h) * 0.045, pulse = Q.fps ? 0.85 + 0.15 * Math.sin(t * 2) : 1, sx = L.cx, sy = L.top + L.th * 0.03;
  ctx.globalAlpha = 0.55 * pulse; ctx.drawImage(glowSprite('#ffe9a3', 128), sx - sr * 3, sy - sr * 3, sr * 6, sr * 6); ctx.globalAlpha = 1;
  this.snow.draw(ctx, w, h, t, dt);
};

/* ---------------------------------------------------------------- Christmas Eve night (morning intro) */

function NightBg() { this.stars = new Stars(160, 0.6); this.snow = new Snow(80, { wind: 0.2 }); }
NightBg.prototype.init = function (w, h) {
  this.stars.init(w, h); this.snow.init(w, h);
  var r = rng(9), x = 0;
  this.roofs = [];
  while (x < w) { var rw = w * (0.08 + r() * 0.1), rh = h * (0.12 + r() * 0.12); this.roofs.push({ x: x, w: rw, h: rh, ch: r() > 0.4, win: r() > 0.3 }); x += rw * 0.92; }
};
NightBg.prototype.resize = NightBg.prototype.init;
NightBg.prototype.still = function (ctx, w, h) {
  var g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#040a1c'); g.addColorStop(1, '#16284d');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  var mx = w * 0.18, my = h * 0.18, mr = Math.min(w, h) * 0.05;
  ctx.globalAlpha = 0.5; ctx.drawImage(glowSprite('#e8eeff', 256), mx - mr * 5, my - mr * 5, mr * 10, mr * 10); ctx.globalAlpha = 1;
  ctx.fillStyle = '#f2f5ff'; ctx.beginPath(); ctx.arc(mx, my, mr, 0, 6.2832); ctx.fill();
  ctx.fillStyle = '#16284d'; ctx.beginPath(); ctx.arc(mx + mr * 0.45, my - mr * 0.2, mr * 0.9, 0, 6.2832); ctx.fill();
  for (var i = 0; i < this.roofs.length; i++) {
    var rf = this.roofs[i], by = h - rf.h;
    ctx.fillStyle = '#0a1226';
    ctx.beginPath(); ctx.moveTo(rf.x, h); ctx.lineTo(rf.x, by + rf.h * 0.35); ctx.lineTo(rf.x + rf.w / 2, by); ctx.lineTo(rf.x + rf.w, by + rf.h * 0.35); ctx.lineTo(rf.x + rf.w, h); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#e8eef8';
    ctx.beginPath(); ctx.moveTo(rf.x, by + rf.h * 0.35); ctx.lineTo(rf.x + rf.w / 2, by); ctx.lineTo(rf.x + rf.w, by + rf.h * 0.35); ctx.lineTo(rf.x + rf.w, by + rf.h * 0.4); ctx.lineTo(rf.x + rf.w / 2, by + rf.h * 0.07); ctx.lineTo(rf.x, by + rf.h * 0.4); ctx.closePath(); ctx.fill();
    if (rf.ch) { ctx.fillStyle = '#0a1226'; ctx.fillRect(rf.x + rf.w * 0.68, by + rf.h * 0.02, rf.w * 0.1, rf.h * 0.25); }
    if (rf.win) { ctx.fillStyle = 'rgba(255,205,120,0.6)'; ctx.fillRect(rf.x + rf.w * 0.4, by + rf.h * 0.55, rf.w * 0.2, rf.h * 0.18); }
  }
};
NightBg.prototype.draw = function (ctx, w, h, t, dt) {
  this.stars.draw(ctx, w, h, t);
  this.snow.draw(ctx, w, h, t, dt);
};

/* ---------------------------------------------------------------- confetti and sparkles */

function Celebrate(under) { this.under = under; this.bits = []; this.started = 0; }
Celebrate.prototype.init = function (w, h) { if (this.under && this.under.init) this.under.init(w, h); this.burst(w, h); };
Celebrate.prototype.resize = function (w, h) { if (this.under && this.under.resize) this.under.resize(w, h); };
Celebrate.prototype.still = function (ctx, w, h) { if (this.under && this.under.still) this.under.still(ctx, w, h); };
Celebrate.prototype.burst = function (w, h) {
  var p = pal(), colors = [p.accent, p.accent2, '#ffffff', '#7fd1ff', '#9bf08f'], n = count(220);
  this.bits = [];
  for (var i = 0; i < n; i++) {
    var a = Math.random() * 6.28, v = (200 + Math.random() * 500) * Math.max(0.6, h / 1080);
    this.bits.push({ x: w / 2, y: h * 0.45, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 250, r: (3 + Math.random() * 6) * Math.max(0.7, w / 1920), c: colors[i % 5], rot: Math.random() * 6, life: 0 });
  }
};
Celebrate.prototype.draw = function (ctx, w, h, t, dt) {
  if (this.under) this.under.draw(ctx, w, h, t, dt);
  if (!Q.fps) return;
  for (var i = 0; i < this.bits.length; i++) {
    var b = this.bits[i];
    b.life += dt; b.vy += 420 * dt; b.vx *= 0.99; b.x += b.vx * dt; b.y += b.vy * dt; b.rot += dt * 6;
    if (b.y > h + 20) continue;
    ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.rot); ctx.fillStyle = b.c; ctx.globalAlpha = clamp(2.5 - b.life * 0.4, 0, 1);
    ctx.fillRect(-b.r, -b.r * 0.5, b.r * 2, b.r); ctx.restore();
  }
  ctx.globalAlpha = 1;
};

/* ---------------------------------------------------------------- demo "photos" */

/* Original illustrations for the demo photo wall: no photographs of anyone. */
function drawArt(c, kind) {
  var ctx = c.getContext('2d'), w = c.width, h = c.height, p = pal();
  var sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, kind === 'cocoa' || kind === 'cookies' ? '#4a2a18' : '#1d3b6b'); sky.addColorStop(1, kind === 'cocoa' || kind === 'cookies' ? '#8a5230' : '#9cc0e8');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);
  var i, r = rng(kind.length * 13);
  if (kind !== 'cocoa' && kind !== 'cookies') {
    ctx.fillStyle = '#ffffff'; for (i = 0; i < 60; i++) { ctx.globalAlpha = 0.5 + r() * 0.5; ctx.beginPath(); ctx.arc(r() * w, r() * h, 1 + r() * 2.5, 0, 6.2832); ctx.fill(); }
    ctx.globalAlpha = 1; ctx.fillStyle = '#eef4fb'; ctx.beginPath(); ctx.ellipse ? ctx.ellipse(w / 2, h * 1.05, w * 0.9, h * 0.35, 0, 0, 6.2832) : ctx.arc(w / 2, h * 1.2, w * 0.7, 0, 6.2832); ctx.fill();
  }
  if (kind === 'snowman') {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(w * 0.5, h * 0.72, h * 0.18, 0, 6.2832); ctx.fill();
    ctx.beginPath(); ctx.arc(w * 0.5, h * 0.47, h * 0.13, 0, 6.2832); ctx.fill();
    ctx.beginPath(); ctx.arc(w * 0.5, h * 0.29, h * 0.09, 0, 6.2832); ctx.fill();
    ctx.fillStyle = '#222'; ctx.fillRect(w * 0.43, h * 0.13, w * 0.14, h * 0.09); ctx.fillRect(w * 0.4, h * 0.21, w * 0.2, h * 0.02);
    ctx.fillStyle = '#ff8a2a'; ctx.beginPath(); ctx.moveTo(w * 0.5, h * 0.29); ctx.lineTo(w * 0.6, h * 0.3); ctx.lineTo(w * 0.5, h * 0.31); ctx.fill();
    ctx.fillStyle = p.accent2; ctx.fillRect(w * 0.42, h * 0.36, w * 0.16, h * 0.035);
  } else if (kind === 'tree') {
    pine(ctx, w * 0.5, h * 0.88, h * 0.75, '#1f6b3d');
    for (i = 0; i < 14; i++) { ctx.fillStyle = ['#ffd36b', '#ff7b7b', '#8fd3ff'][i % 3]; ctx.beginPath(); ctx.arc(w * (0.38 + r() * 0.24), h * (0.35 + r() * 0.45), 3 + r() * 2, 0, 6.2832); ctx.fill(); }
    ctx.fillStyle = '#ffd75e'; star5(ctx, w * 0.5, h * 0.14, h * 0.06); ctx.fill();
  } else if (kind === 'cocoa') {
    ctx.fillStyle = '#f2e6d8'; roundRect(ctx, w * 0.3, h * 0.38, w * 0.36, h * 0.42, 12); ctx.fill();
    ctx.strokeStyle = '#f2e6d8'; ctx.lineWidth = h * 0.05; ctx.beginPath(); ctx.arc(w * 0.68, h * 0.58, h * 0.09, -1.2, 1.2); ctx.stroke();
    ctx.fillStyle = '#5a321b'; ctx.beginPath(); ctx.ellipse ? ctx.ellipse(w * 0.48, h * 0.4, w * 0.17, h * 0.04, 0, 0, 6.2832) : ctx.arc(w * 0.48, h * 0.4, w * 0.15, 0, 6.2832); ctx.fill();
    ctx.fillStyle = '#ffffff'; for (i = 0; i < 4; i++) { roundRect(ctx, w * (0.38 + i * 0.05), h * (0.36 - (i % 2) * 0.03), w * 0.05, w * 0.05, 4); ctx.fill(); }
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 3; for (i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(w * (0.42 + i * 0.06), h * 0.3); ctx.quadraticCurveTo(w * (0.46 + i * 0.06), h * 0.22, w * (0.42 + i * 0.06), h * 0.14); ctx.stroke(); }
  } else if (kind === 'gifts') {
    present(ctx, w * 0.16, h * 0.5, w * 0.3, h * 0.32, p.accent2, p.accent);
    present(ctx, w * 0.5, h * 0.4, w * 0.34, h * 0.42, '#2b5f9e', '#e9edf5');
    present(ctx, w * 0.32, h * 0.66, w * 0.24, h * 0.18, '#c9a24a', '#8c1c2b');
  } else if (kind === 'sled') {
    ctx.save(); ctx.translate(w * 0.5, h * 0.72); ctx.rotate(-0.18);
    ctx.fillStyle = p.accent2; roundRect(ctx, -w * 0.28, -h * 0.07, w * 0.56, h * 0.08, 6); ctx.fill();
    ctx.strokeStyle = '#c9a24a'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(-w * 0.3, h * 0.04); ctx.lineTo(w * 0.26, h * 0.04); ctx.quadraticCurveTo(w * 0.36, h * 0.04, w * 0.34, -h * 0.06); ctx.stroke();
    ctx.restore();
  } else {
    ctx.fillStyle = '#e9e2d6'; ctx.beginPath(); ctx.arc(w * 0.5, h * 0.58, h * 0.3, 0, 6.2832); ctx.fill();
    for (i = 0; i < 6; i++) {
      var a = i / 6 * 6.28, cx = w * 0.5 + Math.cos(a) * h * 0.17, cy = h * 0.58 + Math.sin(a) * h * 0.17;
      ctx.fillStyle = i % 2 ? '#c98a4a' : '#e0b070'; ctx.beginPath(); ctx.arc(cx, cy, h * 0.07, 0, 6.2832); ctx.fill();
      ctx.fillStyle = i % 3 ? p.accent2 : '#ffffff'; star5(ctx, cx, cy, h * 0.03); ctx.fill();
    }
  }
}

function backgroundFor(renderer) {
  if (renderer === 'winter') return new WinterBg();
  if (renderer === 'northpole') return new NorthPoleBg();
  if (renderer === 'cozy') return new CozyBg();
  return new ClassicBg();
}
