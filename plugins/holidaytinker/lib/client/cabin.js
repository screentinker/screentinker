function cabin(canvas, bg, socks, make) {
  var W = 1672,
    H = 941,
    tau = 2 * Math.PI,
    sin = Math.sin,
    cos = Math.cos,
    floor = Math.floor,
    max = Math.max,
    min = Math.min,
    pow = Math.pow,
    ctx = canvas.getContext('2d'),
    layer = make(W, H),
    l = layer.getContext('2d'),
    fire = make(314, 194),
    f = fire.getContext('2d'),
    buf = f.createImageData(314, 194),
    data = buf.data;
  var seed = 326;
  function r() {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  var table = new Float32Array(4096);
  for (var ti = 0; ti < 4096; ti++) table[ti] = r() * 2 - 1;
  function n(x, y) {
    var i = floor(x),
      j = floor(y),
      a = x - i,
      b = y - j;
    a *= a * (3 - 2 * a);
    b *= b * (3 - 2 * b);
    var o = (i & 255) + ((j & 15) << 8),
      p = (o + 256) & 4095;
    return (
      (1 - b) * (table[o] * (1 - a) + table[(o + 1) & 4095] * a) +
      b * (table[p] * (1 - a) + table[(p + 1) & 4095] * a)
    );
  }
  var clips = [
    [
      132, 9, 139, 16, 134, 43, 152, 56, 170, 66, 172, 73, 163, 92, 158, 90, 141, 128, 139, 144, 145, 173, 141,
      185, 130, 192, 118, 189, 103, 168, 91, 158, 87, 146, 90, 133, 101, 111, 116, 65, 111, 61, 123, 39, 128, 39,
      125, 17
    ],
    [
      222, 8, 229, 15, 224, 37, 265, 56, 267, 61, 260, 82, 255, 81, 243, 126, 243, 139, 249, 166, 245, 180, 233,
      189, 220, 186, 210, 175, 201, 158, 187, 147, 183, 136, 187, 123, 194, 110, 209, 60, 204, 57, 213, 35, 219,
      35, 216, 15
    ],
    [
      325, 3, 332, 10, 327, 34, 371, 55, 374, 60, 364, 82, 360, 81, 345, 134, 345, 145, 354, 172, 352, 187, 344,
      196, 327, 196, 318, 186, 304, 166, 294, 159, 289, 143, 296, 122, 311, 59, 308, 57, 317, 34, 323, 33, 318, 11
    ]
  ];
  function stockings(count, labels, style) {
    l.drawImage(bg, 0, 0);
    var step = 455 / Math.max(3, count),
      s = min(0.96, step / 96);
    for (var a = 0; a < count; a++) {
      var i = a % 3,
        x = 1415 + (a - (count - 1) / 2) * step,
        y = 312 - (x - 1415) * 0.04;
      l.save();
      l.translate(x, y);
      l.scale(s * 0.5, s * 0.5);
      l.translate(-[264, 445, 650][i], -[33, 28, 20][i]);
      l.beginPath();
      var q = clips[i];
      for (var k = 0; k < q.length; k += 2) l.lineTo(2 * q[k], 2 * q[k + 1]);
      l.closePath();
      l.shadowColor = 'rgba(16,6,2,.92)';
      l.shadowBlur = 10 * s;
      l.shadowOffsetY = 7 * s;
      l.shadowOffsetX = 7 * s;
      l.fillStyle = '#5e3015';
      l.fill();
      l.shadowColor = 'transparent';
      l.clip();
      l.drawImage(socks, 0, 0, 800, 400);
      var name = (labels[a] || '').trim() || '';
      if (name && style !== 'blank') {
        var first = name.slice(0, name.charCodeAt(0) >= 55296 && name.charCodeAt(0) < 56320 ? 2 : 1);
        l.save();
        l.translate.apply(
          l,
          [
            [279, 122],
            [465, 119],
            [677, 118]
          ][i]
        );
        l.rotate([0.48, 0.39, 0.4][i]);
        l.font = 'bold italic 36px Georgia,serif';
        if (style === 'initial' || (style === 'auto' && (s < 0.69 || l.measureText(name).width > 127)))
          name = first.toUpperCase();
        var size = min(42, (36 * 102) / max(1, l.measureText(name).width));
        l.font = 'bold italic ' + size + 'px Georgia,serif';
        l.textBaseline = 'middle';
        l.textAlign = 'center';
        l.fillStyle = '#ffdfa4';
        l.fillText(name, 1, 2, 102);
        l.fillStyle = '#760b1c';
        l.fillText(name, 0, 0, 102);
        l.restore();
      }
      l.restore();
    }
  }
  stockings(0, [], 'blank');
  var src = l.getImageData(0, 0, W, H).data,
    lights = [];
  for (var y = 110; y < 715; y++)
    for (var x = 80; x < 540; x++) {
      if (Math.abs(x - 290) > (y - 110) * 0.35 + 46) continue;
      var j = (W * y + x) * 4;
      if (
        src[j] > 251 &&
        src[j + 1] > 213 &&
        src[j + 2] > 105 &&
        lights.every(function (b) {
          return pow(x - b[0], 2) + pow(y - b[1], 2) > 180;
        })
      )
        lights.push([x, y, r() * tau, 3 + floor(r() * 7), 7 + 12 * r()]);
    }
  var snow = [];
  for (var si = 0; si < 530; si++) snow.push([r() * 720, r() * 610, r() * tau, 1 + floor(pow(r(), 2) * 3), r()]);
  var gl = make(128, 128),
    g = gl.getContext('2d'),
    gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  ['#ffedba', 'rgba(255,192,79,.75)', 'rgba(255,133,39,.3)', 'rgba(255,116,0,0)'].forEach(function (a, i) {
    gr.addColorStop([0, 0.12, 0.38, 1][i], a);
  });
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  function glow(x, y, w, h, a) {
    ctx.globalAlpha = min(1, max(0, a));
    ctx.drawImage(gl, x - w, y - h, w * 2, h * 2);
  }
  var heat = new Float32Array(314 * 194),
    fade = new Float32Array(314 * 194);
  for (var j = 0; j < 194; j++)
    for (var i = 0; i < 314; i++) {
      var x = i - 157,
        u = (194 - j) / 194;
      var ix = j * 314 + i;
      heat[ix] = 1.14 - u * 1.03 - pow(x / (118 - 40 * u), 2) * 0.82;
      fade[ix] = min(1, (194 - j) / 9, j / 17);
    }
  function flames(t) {
    var aa = (t * 64) / tau;
    for (var j = 0; j < 194; j++) {
      var h = 194 - j,
        v = j * 0.024,
        ry = aa + v,
        drift = sin(h * 0.03 + t * 12) * h * 0.029 + sin(t * 7 - h * 0.046) * h * 0.027;
      for (var i = 0; i < 314; i++) {
        var k = j * 314 + i,
          ix = k * 4;
        if (heat[k] < -0.72) {
          data[ix + 3] = 0;
          continue;
        }
        var x = i + drift + h * 0.14 * n(i * 0.019 + 16, ry * 0.5),
          a = n(x * 0.038, ry),
          b = n(x * 0.077 + 53, ry * 2),
          d = n(x * 0.145, ry * 4),
          u = heat[k] + a * 0.46 + b * 0.215 + d * 0.105 + n(x * 0.013, ry * 0.25) * 0.46 - 0.32;
        var y = max(0, u) * fade[k],
          q = max(0, u + 0.25) * fade[k];
        data[ix] = q * 510;
        data[ix + 1] = y * 560;
        data[ix + 2] = max(0, y - 0.29) * 515;
        data[ix + 3] = min(255, q * 565);
      }
    }
    f.putImageData(buf, 0, 0);
  }
  function render(t) {
    var c = ctx;
    c.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    c.drawImage(layer, 0, 0);
    c.save();
    c.beginPath();
    var xs = [
        [500, 600],
        [608, 706],
        [739, 839],
        [848, 940],
        [972, 1060],
        [1069, 1160]
      ],
      ys = [
        [17, 105],
        [113, 210],
        [218, 318],
        [327, 430],
        [439, 548]
      ];
    for (var xi = 0; xi < xs.length; xi++)
      for (var yi = 0; yi < ys.length; yi++)
        c.rect(xs[xi][0], ys[yi][0], xs[xi][1] - xs[xi][0], ys[yi][1] - ys[yi][0]);
    c.clip();
    c.beginPath();
    c.moveTo(500, 102);
    c.lineTo(580, 17);
    c.lineTo(1070, 17);
    c.lineTo(1160, 94);
    c.lineTo(1160, 270);
    c.lineTo(1106, 503);
    c.lineTo(985, 514);
    c.lineTo(680, 548);
    c.lineTo(640, 505);
    c.lineTo(500, 502);
    c.closePath();
    c.clip();
    c.fillStyle = '#ecf8ff';
    for (var zc = 0; zc < snow.length; zc++) {
      var x = snow[zc][0],
        y = snow[zc][1],
        p = snow[zc][2],
        z = snow[zc][3],
        a = snow[zc][4];
      var u = 480 + ((x + 50 * sin(t + p) + 23 * sin(t * 2 + p) * z + 720) % 720),
        v = ((y + (610 * z * t) / tau) % 610) - 30;
      c.globalAlpha = (0.22 + a * 0.42) * (0.85 + 0.15 * sin(t * 4 + p));
      c.beginPath();
      c.arc(u, v, 0.25 + z * 0.42 + a * 0.55, 0, tau);
      c.fill();
    }
    c.restore();
    c.globalCompositeOperation = 'screen';
    for (var zc = 0; zc < lights.length; zc++) {
      var x = lights[zc][0],
        y = lights[zc][1],
        p = lights[zc][2],
        v = lights[zc][3],
        s = lights[zc][4];
      var a = pow((1 + sin(t * v + p)) * 0.5, 4);
      glow(x, y, s, s, 0.07 + a * 0.88);
      if (a > 0.8) {
        glow(x, y, s * 1.4, 1.5, (a - 0.8) * 2);
        glow(x, y, 1.2, s * 1.4, (a - 0.8) * 2);
      }
    }
    glow(288, 60, 91, 91, 0.16 + 0.12 * sin(3 * t));
    var candles = [
      [1222, 222],
      [1257, 181],
      [1297, 207],
      [1586, 198],
      [1639, 169]
    ];
    for (var zc = 0; zc < candles.length; zc++) {
      var x = candles[zc][0],
        y = candles[zc][1];
      var a = sin(t * 28 + x) + 0.6 * sin(49 * t + y);
      glow(x + a * 0.7, y, 36, 49, 0.39 + 0.13 * a);
      glow(x + a * 0.9, y, 5, 14 + a * 2, 0.9);
    }
    var a = 0.56 + 0.15 * sin(11 * t) + 0.13 * sin(19 * t) + 0.09 * sin(t * 43) + 0.06 * sin(67 * t);
    glow(1410, 594, 365, 278, 0.19 * a);
    glow(1358, 749, 327, 59, 0.25 * a);
    glow(1005, 774, 282, 46, 0.18 * a);
    c.save();
    c.beginPath();
    c.moveTo(1257, 633);
    c.lineTo(1263, 504);
    c.quadraticCurveTo(1400, 410, 1567, 508);
    c.lineTo(1572, 665);
    c.lineTo(1517, 655);
    c.lineTo(1508, 627);
    c.lineTo(1508, 600);
    c.lineTo(1470, 601);
    c.lineTo(1458, 578);
    c.lineTo(1324, 627);
    c.lineTo(1319, 638);
    c.closePath();
    c.clip();
    flames(t * (0.5 + CFG.opts.intensity * 0.25));
    c.globalCompositeOperation = 'lighter';
    var fh = 136 + CFG.opts.intensity * 29;
    c.globalAlpha = 0.98;
    c.drawImage(fire, 1254, 645 - fh, 314, fh);
    c.globalCompositeOperation = 'screen';
    glow(1412, 577, 170, 130, 0.31 + 0.27 * a);
    for (var i = 0; i < 22; i++) {
      var v = (i * 0.618 + (t * (2 + (i % 5))) / tau) % 1;
      glow(1340 + 144 * ((i * 0.435) % 1) + sin(i + v * 5) * 10, 641 - v * 177, 1.8, 4, (1 - v) * 0.95);
    }
    c.restore();
    glow(1400, 653, 134, 35, 0.25 * a);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
  }
  return { render: render, stockings: stockings };
}
// Share the scene clock and lifecycle. The fallback runs while local plates decode.
function cabinScene(clock, fallback) {
  var opts = CFG.opts;
  if (!opts.room || !W.Image || !CX) return fallback();
  var original = fallback(),
    loaded = 0,
    engine,
    surface,
    dead = false,
    last = '',
    active = false,
    stamp = -1;
  function make(w, h) {
    var x = D.createElement('canvas');
    x.width = w;
    x.height = h;
    return x;
  }
  var room = new W.Image(),
    wool = new W.Image();
  function refresh() {
    if (!engine) return;
    var names = exp().names || [],
      key = JSON.stringify(names);
    if (last === key) return;
    engine.stockings(!opts.stockings ? 0 : opts.count < 0 ? names.length || 3 : opts.count, names, opts.stitch);
    last = key;
    stamp = -1;
    requestFrame();
  }
  function ready() {
    if (dead || ++loaded !== 2) return;
    try {
      surface = make(1672, 941);
      engine = cabin(surface, room, wool, make);
      refresh();
      paintStill();
      requestFrame();
    } catch (err) {
      engine = null;
      surface = null;
    }
  }
  function mode(next) {
    if (next === active) return;
    active = next;
    D.body.className = D.body.className.replace(/\bhearth\b/g, '') + (next ? ' hearth' : '');
  }
  return {
    init: function (w, h) {
      if (original.init) original.init(w, h);
      room.onload = wool.onload = ready;
      room.src = opts.room[0];
      wool.src = opts.room[1];
    },
    refreshNames: refresh,
    still: function (c, w, h) {
      mode(!!engine);
      if (!engine && original.still) original.still(c, w, h);
    },
    draw: function (c, w, h, t, dt) {
      if (!engine) {
        original.draw(c, w, h, t, dt);
        return;
      }
      if (stamp < 0 || (!Q.still && t - stamp >= (Q.name === 'low' ? 0.12 : 0.039))) {
        engine.render((t * Math.PI) / 8);
        stamp = t;
      }
      var k = Math.max(w / 1672, h / 941),
        side = clock ? 0.5 : 0.973;
      c.drawImage(surface, (w - 1672 * k) * side, (h - 941 * k) * 0.54, 1672 * k, 941 * k);
    },
    stop: function () {
      dead = true;
      room.onload = wool.onload = null;
      mode(false);
      if (original.stop) original.stop();
      surface = engine = null;
    }
  };
}
