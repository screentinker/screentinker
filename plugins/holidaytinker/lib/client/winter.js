// Static scenery on the existing still canvas. Only the lights, snow and route
// marker use the player's shared frame loop. Positions are in the original art.
function winterBackground(kind, fallback) {
  var src = W.HT_WINTER && W.HT_WINTER[kind];
  if (!src || !W.Image || !CXS) return fallback;
  var img, loaded = false, stopped = false, tree = kind === 'tree';
  var snow = new Snow(175, { wind: 0.36 }), points = [], box;
  var colors = ['#ffb537','#ff483d','#77e7ff','#b3fa98','#ffa4ed'];
  function size(w,h) {
    var wide = w / h, height = h;
    if (!tree) height = wide <= 1 ? Math.min(h * 0.52,w * 0.96) : Math.min(h,w * 0.61);
    var width = height * img.naturalWidth / img.naturalHeight;
    box = { x: tree ? (w-width)/2 : (wide <= 1 ? w*0.5 : w*0.255)-width*0.26,
      y: tree || wide <= 1 ? 0 : (h-height)/2, w:width, h:height };
  }
  function light(c,x,y,r,color,alpha) {
    c.globalAlpha = clamp(alpha,0,1);
    c.drawImage(glowSprite(color,48),x-r,y-r,2*r,2*r);
  }
  return {
    ready: function () { return loaded; },
    maxFps: function () { return Q.name === 'low' ? 10 : 24; },
    init: function (w,h) {
      fallback.init(w,h);
      snow.init(w,h);
      img = new W.Image();
      img.onload = function () {
        if (stopped || R.dead || !img.naturalWidth) return;
        loaded = true;
        if (tree) {
          // Small variations follow the triangular outline and spiral of the tree.
          var rand = rng(52);
          for (var i=0;i<155;i++) {
            var v = Math.sqrt(rand());
            points.push([0.5 + (rand()-0.5)*(0.027+v*0.315),0.14+0.585*v,rand()*6.28]);
          }
        }
        paintStill(); requestFrame();
      };
      // security-ok(url-sink): fixed inlined JPEGs from lib/render.js
      img.src = src;
    },
    resize: function (w,h) { snow.init(w,h); if (fallback.resize) fallback.resize(w,h); },
    still: function (c,w,h) {
      if (!loaded) { if (fallback.still) fallback.still(c,w,h); return; }
      size(w,h);
      c.fillStyle = '#020b20'; c.fillRect(0,0,w,h);
      var b=box;
      if (tree && b.x>0) {
        c.drawImage(img,0,0,1,img.naturalHeight,0,0,b.x+1,h);
        c.drawImage(img,img.naturalWidth-1,0,1,img.naturalHeight,w-b.x-1,0,b.x+1,h);
      }
      c.drawImage(img,b.x,b.y,b.w,b.h);
      if (!tree) {
        var g=c.createLinearGradient(0,b.y+b.h*0.77,0,b.y+b.h);
        g.addColorStop(0,'rgba(2,11,32,0)'); g.addColorStop(1,'#020b20');
        c.fillStyle=g;c.fillRect(0,b.y+b.h*0.77,w,b.h*0.24);
      }
    },
    draw: function (c,w,h,t,dt) {
      if (!loaded || !box) { fallback.draw(c,w,h,t,dt); return; }
      var b=box, i, p, x, y, a, r, pat=CFG.opts.lights;
      if (Q.still) t=0;
      c.save();
      c.translate(b.x,b.y);
      if (tree) {
        c.globalCompositeOperation='lighter';
        for (i=0;i<points.length;i+=(Q.name==='low'?3:1)) {
          p=points[i]; x=p[0]*b.w; y=p[1]*b.h;
          a=pat==='steady'?0.52:0.5+0.49*Math.sin(t*2.3+p[2]);
          if (pat==='chase') a=Math.pow((1+Math.cos(t*4-p[1]*32))/2,4);
          light(c,x,y,b.h*0.015,pat==='rainbow'?colors[i%5]:(pat==='warm'?'#fff3ce':'#ffbc57'),a*0.88);
        }
        light(c,b.w*0.5,b.h*0.092,b.h*0.085,'#ffbf51',pat==='steady'?0.55:0.48+0.2*Math.sin(t*1.8));
        c.globalCompositeOperation='source-over'; c.globalAlpha=1;
        for (i=0;i<fallback.extra;i++) {
          p=points[i];x=p[0]*b.w;y=p[1]*b.h;r=b.h*0.009;
          c.beginPath();c.arc(x,y,r,0,6.284);c.fillStyle=i%2?'#cf2031':'#e8a639';c.fill();
          c.beginPath();c.arc(x-r*0.32,y-r*0.35,r*0.29,0,6.284);c.fillStyle='#fff6da';c.fill();
        }
      } else {
        c.translate(b.w*0.258,b.h*0.445);
        c.rotate(-0.31); r=b.h*0.354;
        var f=clamp(journey().k,0,1), angle=3.25+f*5.85;
        c.scale(1,0.39); c.beginPath();c.arc(0,0,r,3.25,angle);
        c.strokeStyle='rgba(255,221,145,0.9)';c.lineWidth=Math.max(2,b.h*0.005);c.stroke();
        c.scale(1,1/0.39);x=Math.cos(angle)*r;y=Math.sin(angle)*r*0.39;
        light(c,x,y,b.h*0.05,'#ffb236',0.78+0.2*Math.sin(t*2.5));
        c.globalAlpha=1;c.fillStyle='#fffae8';c.beginPath();c.arc(x,y,b.h*0.008,0,6.284);c.fill();
      }
      c.restore();
      if (tree && !Q.still) snow.draw(c,w,h,t,dt);
    },
    stop: function () { stopped=true; if (img) img.onload=img.onerror=null; img=null; if (fallback.stop) fallback.stop(); }
  };
}

// The home page opens the map only once per browser session, then stays on its menu, so a playlist
// loop would show the menu from the second time on. While Santa flies, open the site's map by itself:
// that page also has no cookie notice over the map.
function santaFlies() {
  var d=new Date();
  return d.getMonth()===11 && (d.getDate()===24 || d.getDate()===25);
}

function observatoryScene() {
  var status, next, eta, fill, frame, slot;
  var hosted=W.parent!==W && /(?:#|&)st-holiday-v1=1(?:&|$)/.test(W.location.hash);
  function tracker(show) {
    W.parent.postMessage({type:'st-holiday-tracker-v1',show:show},'*');
  }
  var route=CFG.pack.northpole.route || [];
  function connect() {
    if (frame || !slot || W.navigator.onLine===false || R.dead) return;
    if (hosted) { tracker(true); return; }
    frame=el('iframe','official-map');
    frame.title='NORAD Tracks Santa';
    // The site reads localStorage as it starts and throws without its own origin, leaving a dark blue
    // panel. Its origin is never ours, so this gives it no access to this page or the server.
    frame.setAttribute('sandbox','allow-scripts allow-same-origin');
    frame.setAttribute('referrerpolicy','no-referrer');
    // security-ok(url-sink): opt-in, fixed official website. Never load an operator-supplied URL.
    var map=santaFlies(), k=Math.min(1,(slot.clientWidth||900)/900);
    frame.src='https://www.noradsanta.org/'+(map ? 'assets/map/embed.html' : '?embed=true');
    if (map && k<1) {
      // In a narrow panel the site stacks its header over half the map: lay it out 900px wide and shrink it.
      frame.style.width=frame.style.height=(100/k)+'%';
      frame.style.transformOrigin='0 0';frame.style.transform='scale('+k+')';
      slot.style.overflow='hidden';
    }
    slot.appendChild(frame);
  }
  function disconnect() {
    if (hosted && slot) tracker(false);
    if (frame && frame.parentNode) frame.parentNode.removeChild(frame);
    frame=null;
  }
  return {
    bg:function(){ return winterBackground('pole',new NorthPoleBg()); },
    mount:function (parent) {
      var root=el('div','observatory'), panel=el('div','polar-panel');
      root.appendChild(panel);
      panel.appendChild(el('div','polar-kicker','NORTH POLE  /  FLIGHT DESK'));
      panel.appendChild(el('div','polar-title','Santa’s journey'));
      panel.appendChild(el('div','polar-note',str('np_simulated')));
      status=el('div','polar-state'); panel.appendChild(status);
      eta=el('div','polar-clock'); panel.appendChild(eta);
      var line=el('div','polar-line'); fill=el('div','polar-fill');line.appendChild(fill);panel.appendChild(line);
      next=el('div','polar-stop');panel.appendChild(next);
      if (CFG.norad) {
        var link=el('div','polar-link'), label=el('div');
        if (CFG.norad_qr) {
          var img=el('img','polar-code');
          img.alt='Scan for NORAD Tracks Santa';
          // security-ok(url-sink): local QR as a data URI for the fixed public address
          img.src=CFG.norad_qr; link.appendChild(img);
        }
        label.appendChild(el('div','polar-site','noradsanta.org'));
        label.appendChild(el('div','polar-small','Official tracking on December 24'));
        link.appendChild(label);panel.appendChild(link);
      }
      parent.appendChild(root);
      // A cached snapshot must never turn on an external connection on its own.
      var enabledByFeed = FEED !== CFG.snapshot && (exp().northpole || {}).norad_embed === true;
      if ((CFG.norad_embed || enabledByFeed) && !CFG.preview) {
        slot=el('div','polar-slot');root.appendChild(slot);
        on(W,'online',connect); on(W,'offline',disconnect); connect();
      }
      this.second();
    },
    second:function(){
      var j=journey(), k=clamp(j.k,0,1), n=exp().northpole||{}, c=TM.countdown(j.left,0);
      var i=Math.floor(k*Math.max(0,route.length-1))+1;
      var stop=i>=route.length-1 ? n.region : (route[i]||{}).name;
      setText(status, j.done ? str('np_status_landed') : str('np_eta'));
      setText(eta,j.done ? str('merry_christmas') : pad2(c.d*24+c.h)+':'+pad2(c.m)+':'+pad2(c.s));
      fill.style.width=(k*100)+'%';
      setText(next,j.done ? (n.greeting||str('season_greeting')) : j.before ? str('np_status_preflight') : str('np_next')+' · '+(stop||str('np_status_flight')));
      if (!Q.fps && !Q.still) requestFrame();
    },
    update:function(){this.second();},
    closeFrame:disconnect,
    unmount:function(){if(slot){off(W,'online',connect);off(W,'offline',disconnect);disconnect();slot=null;}}
  };
}
