/* PlaylistPlayer — fullscreen single-zone renderer for the Tizen player.
 * Mirrors the Android player's content rules:
 *   image        -> shown for duration_sec (min 3s), then advance
 *   video        -> plays to end then advance; single item loops
 *   video/youtube-> iframe embed; single item loops, multi advances after duration
 *   remote_url   -> same as image/video but src = remote_url
 *   widget       -> iframe of {server}/api/widgets/{id}/render for duration_sec
 *   html bundle  -> sandboxed iframe of {server}/api/content/{content_id}/bundle for duration_sec
 *                   (the server flattens the .wgt/.zip; this player unpacks nothing)
 * Content file URL: {server}/api/content/{content_id}/file  (public)
 */
// Minimal i18n for the Tizen player (no shared i18n module here). Falls back to en, per key.
// 3.0 TV-safe video: the tall_video_* notes, and portrait_video_unsupported no longer promises a
// "mark it Landscape" switch that did not exist — it names the real one (video_prerotated).
var TIZEN_I18N = {
  en: {
    paused_for_safety: 'Paused for safety. This screen comes back by itself.',
    nothing_scheduled: 'Nothing scheduled right now',
    no_content: 'No content assigned yet',
    portrait_video_unsupported: 'This TV couldn’t play this video rotated. Upload a copy already turned for portrait screens and tick “Already rotated for portrait screens” in its details.',
    tall_video_preparing: 'This TV can’t play tall videos directly. ScreenTinker is preparing a TV-friendly copy — it will play automatically once ready.',
    tall_video_no_ffmpeg: 'This TV can’t play tall videos directly, and the ScreenTinker server can’t make a TV-friendly copy because ffmpeg isn’t installed on it. Install ffmpeg on the server, or upload a landscape version.',
    tall_video_unavailable: 'This TV can’t play tall videos directly, and no TV-friendly copy is available. Upload a landscape version, or ask your administrator.'
  },
  es: {
    paused_for_safety: 'En pausa por seguridad. Esta pantalla volverá a funcionar sola.',
    nothing_scheduled: 'No hay nada programado en este momento',
    no_content: 'Aún no hay contenido asignado',
    portrait_video_unsupported: 'Este televisor no pudo reproducir este vídeo girado. Sube una copia ya girada para pantallas en vertical y marca «Ya está girado para pantallas en vertical» en sus detalles.',
    tall_video_preparing: 'Este televisor no puede reproducir vídeos altos directamente. ScreenTinker está preparando una copia apta para TV: se reproducirá automáticamente cuando esté lista.',
    tall_video_no_ffmpeg: 'Este televisor no puede reproducir vídeos altos directamente y el servidor de ScreenTinker no puede crear una copia apta para TV porque no tiene ffmpeg instalado. Instala ffmpeg en el servidor o sube una versión horizontal.',
    tall_video_unavailable: 'Este televisor no puede reproducir vídeos altos directamente y no hay ninguna copia apta para TV. Sube una versión horizontal o consulta a tu administrador.'
  },
  fr: {
    paused_for_safety: 'En pause par sécurité. Cet écran reprendra tout seul.',
    nothing_scheduled: 'Rien de programmé pour le moment',
    no_content: 'Aucun contenu attribué pour l’instant',
    portrait_video_unsupported: 'Ce téléviseur n’a pas pu lire cette vidéo pivotée. Importez une copie déjà tournée pour les écrans en portrait et cochez « Déjà pivotée pour les écrans en portrait » dans ses détails.',
    tall_video_preparing: 'Ce téléviseur ne peut pas lire directement les vidéos hautes. ScreenTinker prépare une copie adaptée — elle sera lue automatiquement une fois prête.',
    tall_video_no_ffmpeg: 'Ce téléviseur ne peut pas lire directement les vidéos hautes, et le serveur ScreenTinker ne peut pas créer de copie adaptée car ffmpeg n’y est pas installé. Installez ffmpeg sur le serveur, ou importez une version paysage.',
    tall_video_unavailable: 'Ce téléviseur ne peut pas lire directement les vidéos hautes, et aucune copie adaptée n’est disponible. Importez une version paysage, ou contactez votre administrateur.'
  },
  de: {
    paused_for_safety: 'Aus Sicherheitsgründen angehalten. Dieser Bildschirm läuft von selbst wieder an.',
    nothing_scheduled: 'Derzeit ist nichts geplant',
    no_content: 'Noch kein Inhalt zugewiesen',
    portrait_video_unsupported: 'Dieser TV konnte das Video nicht gedreht abspielen. Lade eine bereits für Hochformat-Bildschirme gedrehte Kopie hoch und aktiviere in den Details „Bereits für Hochformat-Bildschirme gedreht“.',
    tall_video_preparing: 'Dieser TV kann hohe Videos nicht direkt abspielen. ScreenTinker bereitet eine TV-taugliche Kopie vor – sie wird automatisch abgespielt, sobald sie fertig ist.',
    tall_video_no_ffmpeg: 'Dieser TV kann hohe Videos nicht direkt abspielen, und der ScreenTinker-Server kann keine TV-taugliche Kopie erstellen, weil ffmpeg dort nicht installiert ist. Installiere ffmpeg auf dem Server oder lade eine Querformat-Version hoch.',
    tall_video_unavailable: 'Dieser TV kann hohe Videos nicht direkt abspielen, und es gibt keine TV-taugliche Kopie. Lade eine Querformat-Version hoch oder wende dich an deine Administration.'
  },
  pt: {
    paused_for_safety: 'Em pausa por segurança. Esta tela volta sozinha.',
    nothing_scheduled: 'Nada programado no momento',
    no_content: 'Nenhum conteúdo atribuído ainda',
    portrait_video_unsupported: 'Esta TV não conseguiu reproduzir este vídeo girado. Envie uma cópia já girada para telas em retrato e marque “Já está girado para telas em retrato” nos detalhes.',
    tall_video_preparing: 'Esta TV não consegue reproduzir vídeos altos diretamente. O ScreenTinker está preparando uma cópia própria para TV — ela será reproduzida automaticamente quando estiver pronta.',
    tall_video_no_ffmpeg: 'Esta TV não consegue reproduzir vídeos altos diretamente, e o servidor do ScreenTinker não pode criar uma cópia para TV porque o ffmpeg não está instalado nele. Instale o ffmpeg no servidor ou envie uma versão em paisagem.',
    tall_video_unavailable: 'Esta TV não consegue reproduzir vídeos altos diretamente, e não há cópia própria para TV disponível. Envie uma versão em paisagem ou fale com o administrador.'
  },
  it: {
    paused_for_safety: 'In pausa per sicurezza. Questo schermo riprenderà da solo.',
    portrait_video_unsupported: 'Questa TV non è riuscita a riprodurre il video ruotato. Carica una copia già ruotata per schermi verticali e seleziona “Già ruotato per schermi verticali” nei dettagli.',
    tall_video_preparing: 'Questa TV non riesce a riprodurre direttamente i video alti. ScreenTinker sta preparando una copia adatta alla TV: verrà riprodotta automaticamente quando è pronta.',
    tall_video_no_ffmpeg: 'Questa TV non riesce a riprodurre direttamente i video alti e il server ScreenTinker non può creare una copia adatta perché ffmpeg non è installato. Installa ffmpeg sul server o carica una versione orizzontale.',
    tall_video_unavailable: 'Questa TV non riesce a riprodurre direttamente i video alti e non è disponibile alcuna copia adatta. Carica una versione orizzontale o rivolgiti all’amministratore.'
  },
  ja: {
    paused_for_safety: '安全のため一時停止しています。この画面は自動的に再開します。',
    portrait_video_unsupported: 'このテレビでは、この動画を回転して再生できませんでした。縦向き画面用に回転済みのコピーをアップロードし、詳細で「縦向き画面用に回転済み」をオンにしてください。',
    tall_video_preparing: 'このテレビは縦長の動画を直接再生できません。ScreenTinker がテレビ向けのコピーを準備しています。準備ができ次第、自動的に再生されます。',
    tall_video_no_ffmpeg: 'このテレビは縦長の動画を直接再生できません。また、ScreenTinker サーバーに ffmpeg がインストールされていないため、テレビ向けのコピーを作成できません。サーバーに ffmpeg をインストールするか、横向きの動画をアップロードしてください。',
    tall_video_unavailable: 'このテレビは縦長の動画を直接再生できず、テレビ向けのコピーもありません。横向きの動画をアップロードするか、管理者にお問い合わせください。'
  },
  nl: {
    paused_for_safety: 'Gepauzeerd voor de veiligheid. Dit scherm gaat vanzelf weer verder.',
    portrait_video_unsupported: 'Deze tv kon deze video niet gedraaid afspelen. Upload een kopie die al gedraaid is voor staande schermen en vink in de details “Al gedraaid voor staande schermen” aan.',
    tall_video_preparing: 'Deze tv kan hoge video’s niet direct afspelen. ScreenTinker maakt een tv-geschikte kopie — die speelt automatisch zodra hij klaar is.',
    tall_video_no_ffmpeg: 'Deze tv kan hoge video’s niet direct afspelen, en de ScreenTinker-server kan geen tv-geschikte kopie maken omdat ffmpeg er niet op staat. Installeer ffmpeg op de server, of upload een liggende versie.',
    tall_video_unavailable: 'Deze tv kan hoge video’s niet direct afspelen, en er is geen tv-geschikte kopie. Upload een liggende versie, of vraag het je beheerder.'
  },
  zh: {
    paused_for_safety: '为安全起见已暂停。此屏幕会自动恢复。',
    portrait_video_unsupported: '此电视无法旋转播放此视频。请上传已为竖屏旋转好的副本，并在其详情中勾选“已为竖屏旋转”。',
    tall_video_preparing: '此电视无法直接播放竖长视频。ScreenTinker 正在准备适合电视的副本，准备好后会自动播放。',
    tall_video_no_ffmpeg: '此电视无法直接播放竖长视频，而且 ScreenTinker 服务器未安装 ffmpeg，无法制作适合电视的副本。请在服务器上安装 ffmpeg，或上传横屏版本。',
    tall_video_unavailable: '此电视无法直接播放竖长视频，且没有可用的适合电视的副本。请上传横屏版本，或联系管理员。'
  },
  hi: {
    paused_for_safety: 'सुरक्षा के लिए रोका गया। यह स्क्रीन अपने आप वापस चलेगी।',
    portrait_video_unsupported: 'यह टीवी इस वीडियो को घुमाकर नहीं चला सका। पोर्ट्रेट स्क्रीन के लिए पहले से घुमाई गई कॉपी अपलोड करें और उसके विवरण में “पोर्ट्रेट स्क्रीन के लिए पहले से घुमाया हुआ” चुनें।',
    tall_video_preparing: 'यह टीवी लंबे वीडियो सीधे नहीं चला सकता। ScreenTinker टीवी-अनुकूल कॉपी तैयार कर रहा है — तैयार होते ही यह अपने-आप चलेगी।',
    tall_video_no_ffmpeg: 'यह टीवी लंबे वीडियो सीधे नहीं चला सकता, और ScreenTinker सर्वर पर ffmpeg इंस्टॉल न होने से टीवी-अनुकूल कॉपी नहीं बन सकती। सर्वर पर ffmpeg इंस्टॉल करें, या लैंडस्केप वर्ज़न अपलोड करें।',
    tall_video_unavailable: 'यह टीवी लंबे वीडियो सीधे नहीं चला सकता, और कोई टीवी-अनुकूल कॉपी उपलब्ध नहीं है। लैंडस्केप वर्ज़न अपलोड करें, या अपने एडमिनिस्ट्रेटर से पूछें।'
  }
};
/* The mime lib/html-bundle.js stamps on an uploaded HTML bundle. Matches no image/ or video/
 * prefix, so nothing in the dispatch chains below routes it as media by accident. */
var BUNDLE_MIME = 'application/vnd.screentinker.bundle+zip';

/*
 * #649: a bundle can ask to be skipped — parent.postMessage({ type: 'screentinker:skip', reason }, '*').
 * The rules are window.BundleSkip (js/bundle-skip.js, copied from server/lib/bundle-skip.js and held
 * to shared/bundle-skip-vectors.json); this is WHO may ask. Every bundle frame is registered when it
 * is mounted and revoked when its item stops being current, and a message counts only when its
 * source is a registered, live frame's window — not another frame, not one the bundle embeds, not a
 * bundle already replaced. Same behaviour as the web player (server/player/index.html).
 * window.__stBundleLog (set by app.js) carries the log line to the dashboard.
 */
var stBundleFrames = [];
function stRegisterBundleFrame(f, onSkip) {
  var reg = { f: f, onSkip: onSkip, live: true, ignoredLogged: false };
  stBundleFrames.push(reg);
  if (stBundleFrames.length > 32) stBundleFrames.shift();   // bounded: a revoke normally keeps this at 1-2
  return reg;
}
function stRevokeBundleFrame(reg) {
  if (!reg) return;
  reg.live = false;
  var i = stBundleFrames.indexOf(reg);
  if (i >= 0) stBundleFrames.splice(i, 1);
}
function stBundleLog(level, msg) {
  try { console.log('[bundle] ' + msg); } catch (e) {}
  try { if (typeof window.__stBundleLog === 'function') window.__stBundleLog(level, msg); } catch (e) {}
}
function stBundleLabel(item) { return (item && (item.filename || item.title || item.content_id)) || 'bundle'; }
function stBundleIgnored(reg, item, why) {
  if (reg.ignoredLogged) return;
  reg.ignoredLogged = true;
  var text = why === 'sync' ? 'this screen is on a shared clock (wall or synced group)'
    : why === 'alone' ? 'there is nothing else to play'
      : why === 'repeat' ? 'it already skipped this pass, so it plays its duration' : why;
  stBundleLog('info', 'skip ignored for "' + stBundleLabel(item) + '": ' + text);
}
function stNewSkipGuard() {
  return (typeof BundleSkip !== 'undefined' && BundleSkip.Guard) ? new BundleSkip.Guard() : null;
}
(function () {
  if (typeof window === 'undefined' || !window.addEventListener) return;
  window.addEventListener('message', function (ev) {
    if (typeof BundleSkip === 'undefined' || !ev || !ev.source || !BundleSkip.isSkipMessage(ev.data)) return;
    for (var i = 0; i < stBundleFrames.length; i++) {
      var r = stBundleFrames[i];
      if (r.live && r.f.contentWindow === ev.source) {
        try { r.onSkip(r, BundleSkip.sanitizeReason(ev.data.reason)); } catch (e) { stBundleLog('warn', 'skip failed: ' + (e && e.message)); }
        return;
      }
    }
  });
})();

/*
 * "Now serving" chime (server/lib/queue/widget.js). The queue widget only ASKS, with
 * {type:'st-queue-chime', volume, widget_id}; the rules are window.StQueueChime (js/queue-chime.js),
 * this is WHO may ask and WHAT decides silence. Every widget-render frame (full screen, zone, wall
 * zone) is registered when it is mounted, with a function that answers "is this frame silent now?"
 * from the same rule its path applies to video: a wall follower, a wall zone this panel does not
 * voice, the operator's live mute (device:mute-changed, noted by app.js through stNoteLiveMute) and
 * the item's own flag. A message counts only when its source is a registered frame's window, so not
 * another frame, not one the widget embeds, and not a frame already taken off the screen (a removed
 * iframe has no contentWindow). The widget id in the message is not trusted: the registration says
 * which item the frame is. Same behaviour as the web player's playQueueChime (server/player/index.html).
 * window.__stChimeMediaVolume (set by app.js) is the media volume the chime is scaled by.
 */
var stChimeFrames = [];
var stChimeGate = (typeof StQueueChime !== 'undefined') ? new StQueueChime.Gate() : null;
var stChimeCtx = null;
var stLiveMute = {};   // widget_id -> the operator's last live mute toggle for it
function stRegisterChimeFrame(f, silentFn) {
  for (var i = stChimeFrames.length - 1; i >= 0; i--) { if (!stChimeFrames[i].f.contentWindow) stChimeFrames.splice(i, 1); }
  stChimeFrames.push({ f: f, silent: silentFn });
  if (stChimeFrames.length > 32) stChimeFrames.shift();
}
function stNoteLiveMute(data) {
  if (data && data.widget_id) stLiveMute[String(data.widget_id)] = !!data.muted;
}
function stLiveMuteFor(item) {
  var id = item && item.widget_id ? String(item.widget_id) : '';
  return id && Object.prototype.hasOwnProperty.call(stLiveMute, id) ? stLiveMute[id] : null;
}
function stChimeMediaVolume() {
  try { return typeof window.__stChimeMediaVolume === 'function' ? window.__stChimeMediaVolume() : null; } catch (e) { return null; }
}
function stQueueChime(reg, data) {
  var d = StQueueChime.decide({
    silent: reg.silent(), volume: data.volume, mediaVolume: stChimeMediaVolume(), now: Date.now(), gate: stChimeGate,
  });
  if (!d.play) return;
  if (!stChimeCtx) {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    stChimeCtx = new AC();
  }
  StQueueChime.play(stChimeCtx, d.level);
}
(function () {
  if (typeof window === 'undefined' || !window.addEventListener) return;
  window.addEventListener('message', function (ev) {
    if (typeof StQueueChime === 'undefined' || !ev || !ev.source || !StQueueChime.isChimeMessage(ev.data)) return;
    for (var i = 0; i < stChimeFrames.length; i++) {
      var r = stChimeFrames[i];
      if (r.f.contentWindow && r.f.contentWindow === ev.source && r.f.isConnected !== false) {
        try { stQueueChime(r, ev.data); } catch (e) { /* sound is optional; never disturb playback */ }
        return;
      }
    }
  });
})();

/*
 * A HOLD item (server/lib/hold-item.js): show nothing new for the item's duration.
 *   hold://blank   the screen / zone goes to its background
 *   hold://freeze  the outgoing picture stays up, paused
 * It has NO file: remote_url is hold://… and nothing may fetch, cache or src= it. The server only
 * sends one to a player that declares playback.hold (capabilities.js), because a player that treats
 * it as "unknown type -> skip" silently shortens the timeline it exists to keep.
 */
var HOLD_MIME = 'application/x-st-hold';
function stIsHold(it) { return !!(it && it.mime_type === HOLD_MIME); }
function stHoldMode(it) { return it && it.remote_url === 'hold://freeze' ? 'freeze' : 'blank'; }
/*
 * The name a play is recorded under (play_start content_name), QA devices-p6-4. _logPlay sent
 * item.filename || 'Unknown', and every widget (an emergency alert card included) has a null filename,
 * so Reports listed it as "Unknown". The native Pi player's rule (logic/display_name.py, #1227): the
 * filename, else widget_name, name or title; an alert card reads "Emergency alert: <name>" (or just
 * "Emergency alert"), the alert's headline (alert_headline) taking the place of <name> when it has one;
 * else the widget type or MIME type, else "content"; never a stream address.
 */
function stPlayName(it) {
  if (!it) return '';
  var keys = ['filename', 'widget_name', 'name', 'title'], name = '';
  function usable(v) {
    var t = typeof v === 'string' ? v.replace(/^\s+|\s+$/g, '') : '';
    return (!t || t.indexOf('://') !== -1) ? '' : t.slice(0, 200);
  }
  for (var i = 0; i < keys.length && !name; i++) name = usable(it[keys[i]]);
  // QA pass 7: an alert card names the alert it shows (its headline) when the server sent one.
  if (it.widget_type === 'cap_alert' && usable(it.alert_headline)) name = usable(it.alert_headline);
  if (it.widget_type === 'cap_alert' || it.interrupt === true) {
    if (!name) return 'Emergency alert';
    return name.toLowerCase().indexOf('emergency alert') === 0 ? name : ('Emergency alert: ' + name).slice(0, 200);
  }
  return name || usable(it.widget_type) || usable(it.mime_type) || 'content';
}

/*
 * An uploaded audio file (MP3, M4A, Ogg, WAV, FLAC). Uploads have always accepted these, but no
 * branch here played them: full screen they fell to "unknown -> skip", in a zone to an empty div.
 * It now plays like a clip (same mute, error skip, advance on end, loop when alone) on an HTML5
 * <video> element, NOT AVPlay and NOT a separate <audio> element:
 *   - AVPlay exists here only to rotate the hardware video plane for portrait (#170). Audio has no
 *     picture to rotate, and an AVPlay session would show its black #avPlayer plane over the card
 *     and leave currentVideoEl null (no live mute, no wall drift-correct).
 *   - a <video> is what every existing teardown already looks for (clearStage, screen off, screen
 *     share, hold freeze, wall-zone release all query 'video'), so nothing can keep sounding after
 *     the item leaves. A media element with no video track paints nothing.
 * Full screen it sits on stAudioCard so the screen is not an empty frame; in a zone it has no
 * picture. Mirrors the web player (server/player/index.html isAudioMime / audioCard).
 */
function stIsAudio(it) { return !!(it && typeof it.mime_type === 'string' && it.mime_type.indexOf('audio/') === 0); }
var ST_AUDIO_EL_CSS = 'position:absolute;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
function stAudioTitle(item) { return String((item && (item.filename || item.title)) || '').replace(/\.[a-z0-9]{2,4}$/i, ''); }
function stAudioCard(item) {
  var card = document.createElement('div');
  card.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;display:-webkit-flex;display:flex;'
    + '-webkit-flex-direction:column;flex-direction:column;-webkit-align-items:center;align-items:center;'
    + '-webkit-justify-content:center;justify-content:center;background:#111;color:#ddd;'
    + 'font:600 4vmin sans-serif;text-align:center';
  var note = document.createElement('div');
  note.style.cssText = 'font-size:14vmin;line-height:1;opacity:.85';
  note.textContent = '\u266A';
  var title = document.createElement('div');
  title.style.cssText = 'margin-top:3vmin;max-width:80%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
  title.textContent = stAudioTitle(item);
  card.appendChild(note); card.appendChild(title);
  return card;
}

/*
 * The CANONICAL clock-slot rule shared by group sync and wall zones — and by the web and Android
 * engines, so a mixed group/wall agrees on where everything is: each schedule-allowed item occupies
 * max(1, duration_sec || 10) seconds, in order; a dwell-0 live HLS item is infinite and gets NO slot.
 * Deliberately NOT durationMs() (its MIN_DURATION=3 clamp would diverge from the other players).
 */
function stClockSlots(items, allows) {
  var acc = 0, s = [];
  for (var i = 0; i < (items || []).length; i++) {
    var it = items[i];
    if (!it) continue;
    if (allows && !allows(it)) continue;
    if (it.mime_type === 'video/hls' && !(Number(it.duration_sec) > 0)) continue;
    var d = Math.max(1, Number(it.duration_sec) || 10) * 1000;
    s.push({ index: i, start: acc, dur: d }); acc += d;
  }
  return { slots: s, period: acc };
}
// Where the clock says a list is right now: the slot containing (nowMs mod period), the position in
// it, its length, and its neighbours (prev wraps — a freeze uses it; next drives preloading).
function stClockTarget(items, nowMs, allows) {
  var r = stClockSlots(items, allows);
  if (!r.slots.length || r.period <= 0) return null;
  var phase = ((nowMs % r.period) + r.period) % r.period;
  var ci = -1;
  for (var i = 0; i < r.slots.length; i++) { var x = r.slots[i]; if (phase >= x.start && phase < x.start + x.dur) { ci = i; break; } }
  if (ci < 0) ci = r.slots.length - 1;
  var n = r.slots.length, s = r.slots[ci], nx = r.slots[(ci + 1) % n], pv = r.slots[(ci - 1 + n) % n];
  return {
    index: s.index, posSec: (phase - s.start) / 1000, slotSec: s.dur / 1000,
    prevIndex: pv.index, nextIndex: nx.index, secToBoundary: (s.start + s.dur - phase) / 1000,
    // Which pass of the loop this is. A wall zone with ONE slot never changes index, so without this
    // in its mount key a non-looping clip would sit on its last frame forever.
    period: r.period, cycle: Math.floor(nowMs / r.period)
  };
}
/*
 * One drift-correction step against a clock target (the group-sync maths, shared per wall zone):
 *   first step after a mount -> align (seek only if > 0.05s off), rate 1.0
 *   > 0.3s off and >= 1.2s since the last seek -> hard seek (decoder-thrash guard)
 *   > 0.05s off -> nudge playbackRate 0.97 / 1.03
 *   else -> ride at 1.0
 * `st` carries alignPending / lastSeekAt. Returns the action taken, for the live log.
 */
function stDriftCorrect(v, target, st, nowMs, opts) {
  var drift = (v.currentTime || 0) - target, ad = Math.abs(drift);
  var noRate = !!(opts && opts.noRateNudge);
  var seekThresh = (opts && opts.seekThresholdSec) || 0.3;
  var seekCooldown = (opts && opts.seekCooldownMs) || 1200;
  if (st.alignPending) {
    if (ad > (noRate ? 0.25 : 0.05)) { v.currentTime = target; st.lastSeekAt = nowMs; }
    if (!noRate) v.playbackRate = 1.0;
    st.alignPending = false;
    return 'align ' + drift.toFixed(2);
  }
  if (ad > seekThresh && nowMs - (st.lastSeekAt || 0) > seekCooldown) {
    v.currentTime = target;
    if (!noRate) v.playbackRate = 1.0;
    st.lastSeekAt = nowMs;
    return 'seek ' + drift.toFixed(2);
  }
  if (!noRate && ad > 0.05) { v.playbackRate = drift > 0 ? 0.97 : 1.03; return 'nudge ' + drift.toFixed(2); }
  if (!noRate && v.playbackRate !== 1.0) v.playbackRate = 1.0;
  return 'hold';
}
// 3.0 TV-safe video: the URL of a server-made copy (js/video-plan.js), the cached one when held.
function variantUrl(base, item, kind) {
  var mc = window.MediaCache && window.__stMediaCache;
  var local = mc && window.__stMediaCache.localUrl(StVideoPlan.cacheKey(item, kind), item.video_variants[kind]);
  return local || (base + StVideoPlan.variantPath(item, kind));
}
var TZ_LANG = (function () { try { return (localStorage.getItem('rd_lang') || navigator.language || 'en').split('-')[0]; } catch (e) { return 'en'; } })();
function tzt(k) { return (TIZEN_I18N[TZ_LANG] && TIZEN_I18N[TZ_LANG][k]) || TIZEN_I18N.en[k] || k; }

function PlaylistPlayer(stageEl, getBase, getDeviceId) {
  this.stage = stageEl;
  this.getBase = getBase;
  this.getDeviceId = getDeviceId || function () { return ''; };
  this.items = [];
  this.index = 0;
  this.timer = null;
  this.sig = '';
  this.timezone = null; // #74/#75: device-effective IANA tz for schedule eval
  this.wallFollower = false;   // video-wall: a follower holds the leader's item, no auto-advance
  this.currentVideoEl = null;  // current <video> (wall leader reads position; follower drift-corrects)
  // Slide audio: a voiceover that belongs to one item, and a music bed that outlives the advance.
  // Mirrors server/player/index.html — same fields, same rule for when the bed restarts.
  this._voEl = null;
  this._bedEl = null;
  this._bedTrackId = null;
  this.itemStartedAt = 0;      // wall position fallback for non-video items
  // #170: current device orientation. Portrait/flipped VIDEO must rotate the Tizen hardware video
  // plane via AVPlay (CSS rotate can't touch it -> black screen). Set by app.js applyOrientation.
  this.orientation = 'landscape';
  this.avActive = false;       // an AVPlay session is live (portrait video)
  this.DEFAULT_DURATION = 10;
  this.MIN_DURATION = 3;
  this.preloadEl = null;       // #group-sync double buffer: pre-buffered next <video>
  this.preloadIdx = -1;
  // #187 image double buffer: pre-DECODED next <img> (detached — decode() warms the bitmap without
  // the DOM, so clearStage can't wipe it). Mirrors preloadEl/preloadIdx. Swapped in decode-gated so
  // the image path never clears the stage to black before the new frame is paint-ready.
  this.preloadImgEl = null;
  this.preloadImgIdx = -1;
  // #157: schedule-driven (group-sync) mode — set by app.js. Group-sync advances via its own tick,
  // not the solo timer, and Tizen group-sync doesn't use wallFollower, so this gates the deferral.
  this.scheduleDriven = false;
  // #624 play to end: the YouTube embed's listener (StPlayToEnd.listen), and whether a wall drives
  // the screen (app.js wires it to WallController.active()). A wall or group ignores play to end.
  this._ytStop = null;
  this.wallActive = function () { return false; };
  // #157 deferred rotation-out: when a removed-but-live item should finish before we swap in the list.
  this._deferredRotation = false;
  this._deferredSuccessorId = null;
  // Proof-of-play (parity with the web/Android players): onPlayEvent is a hook set by app.js that
  // forwards device:play-event to the server (populates play_logs / Reports). _loggedItem is the item
  // we last emitted play_start for, so we can close it with play_end on the next show.
  this.onPlayEvent = null;
  this._loggedItem = null;
  // #473 interactive web pages (js/kiosk-session.js). app.js sets the session and decides whether
  // this screen may run one (fullscreen only: never in a wall, a synced group or as a follower).
  this.kiosk = null;
  this.interactiveAllowed = true;
  this.held = false;           // a visitor is using the page: nothing moves the playlist on
  this._parked = null;         // the latest playlist update that arrived while held (a thunk)
  this._playSeq = 0;           // bumped by every playCurrent, so release() can tell if a parked update moved playback
  // #649: the bundle on screen that may ask to be skipped, the once-per-pass guard, and whether the
  // advance under way is a skip (not the item's end).
  this._bundleReg = null;
  this._skipGuard = stNewSkipGuard();
  this._skipAdvancing = false;
  // 3.0 campaigns (js/campaign.js): a full-screen campaign step plays its one item through this
  // player, and its end (or its dwell) calls _stepDone instead of moving to a next item.
  this._stepDone = null;
  // tizen-portrait-mute: the TV's own mute, which the AVPlay paths use for a muted item (AVPlay has
  // no mute of its own). A run that ended with it on (a crash, a power cut) left a note: undo it.
  this._avMuted = false;
  this._recoverAvMute();
}

/*
 * #473: hold / release, mirroring Android's PlaylistController. While HELD: no advance timer, no
 * deferred-swap deadline, and a playlist update is PARKED (latest wins) — applying it would restart
 * the item under someone filling in a form. release() applies whatever was parked, then advances
 * off the page the visitor used unless the parked update already moved playback elsewhere.
 */
PlaylistPlayer.prototype.setKiosk = function (k) { this.kiosk = k || null; };
PlaylistPlayer.prototype.setInteractiveAllowed = function (b) { this.interactiveAllowed = !!b; };
PlaylistPlayer.prototype.isHeld = function () { return !!this.held; };
PlaylistPlayer.prototype.kioskSessionActive = function () {
  try { return !!(this.kiosk && this.kiosk.sessionActive()); } catch (e) { return false; }
};
PlaylistPlayer.prototype.hold = function () {
  if (this.held) return;
  // Only the page that is actually the current item may hold. A page still on screen after the
  // operator removed it (deferred rotation: the index already points elsewhere) must not hold, or
  // the deferral below is thrown away and nothing would ever release it.
  var cur = this.items[this.index];
  if (!cur || !this.kiosk || !this.kiosk.isShowingItem(this._kioskKey(cur))) return;
  this.held = true;
  this._holdSeq = this._playSeq;
  if (this.timer) { clearTimeout(this.timer); this.timer = null; }
  if (this._deferredDeadline) { clearTimeout(this._deferredDeadline); this._deferredDeadline = null; }
  this._deferredRotation = false; this._deferredSuccessorId = null;
};
/** Park an update while held (latest wins). Returns true when parked. */
PlaylistPlayer.prototype.park = function (thunk) {
  if (!this.held) return false;
  this._parked = thunk;
  return true;
};
/** Clear a hold WITHOUT advancing (the caller is about to replace playback anyway). */
PlaylistPlayer.prototype.dropHold = function () { this.held = false; this._parked = null; };
PlaylistPlayer.prototype._kioskKey = function (item) { return this.itemIdentity(item) + '|' + (item.widget_rev || 0); };
/*
 * The page left the screen by some path OTHER than the session's own release (a playCurrent from a
 * visibility resume or screen_on, a clearStage by another renderer). The hold must not outlive the
 * page — a hold with no page behind it never releases and wedges the playlist. Release WITHOUT
 * advancing (playback is already moving to whatever replaced it) and apply the parked update after
 * the current render returns, never inside it.
 */
PlaylistPlayer.prototype._endHoldQuietly = function () {
  if (!this.held) return;
  this.held = false;
  var parked = this._parked; this._parked = null;
  if (parked) setTimeout(function () { try { parked(); } catch (e) {} }, 0);
};
PlaylistPlayer.prototype.release = function () {
  if (!this.held) return;
  this.held = false;
  var parked = this._parked; this._parked = null;
  if (parked) { try { parked(); } catch (e) {} }
  // Advance off the page only if NOTHING has played or stopped since the hold began: the parked
  // update (or a resume / screen_on re-render while the wipe was finishing) may already have moved
  // playback, and advancing again would skip an item — or play the old list over a new layout.
  if (this._playSeq === this._holdSeq && !this.held) this.advance();
};
/** The interactive config for this item on THIS screen, or null (passive render). */
PlaylistPlayer.prototype.kioskConfigFor = function (item) {
  if (!item || !this.kiosk || !this.interactiveAllowed || stLocked() || this.wallFollower || this.scheduleDriven) return null;
  if (!(item.widget_id && !item.content_id)) return null;
  try { return (typeof KioskLogic !== 'undefined') ? KioskLogic.parse(item.widget_type, item.widget_config) : null; }
  catch (e) { return null; }
};

// #157 continuity helpers (mirror the web/Android players).
PlaylistPlayer.prototype.setScheduleDriven = function (b) { this.scheduleDriven = !!b; };
PlaylistPlayer.prototype.itemIdentity = function (x) {
  return x ? [x.content_id || '', x.widget_id || '', x.remote_url || '', x.filepath || ''].join('|') : '';
};
/*
 * EMERGENCY ALERTS CUT IN. The server marks an emergency alert card (the hidden 'cap_alert' widget,
 * lib/cap/feeds.js cardItem) `interrupt: true`, and nothing else. When the SET of those differs
 * between the playlist on screen and the one arriving — an alert raised or cleared — load() applies
 * it at once, mid-item: no #157 deferral and no parking behind an interactive session. An ordinary
 * edit (the set unchanged, "no alert" both sides included) behaves exactly as before. Same contract
 * as the web player's interruptChanged, Android's Interrupt and the native player.
 */
PlaylistPlayer.prototype.interruptKeys = function (list) {
  var out = [];
  for (var i = 0; list && i < list.length; i++) if (list[i] && list[i].interrupt === true) out.push(this.itemIdentity(list[i]));
  return out.sort().join('\n');
};
PlaylistPlayer.prototype.interruptChanged = function (oldList, newList) {
  return this.interruptKeys(oldList) !== this.interruptKeys(newList);
};
PlaylistPlayer.prototype.indexOfIdentity = function (arr, id) {
  for (var i = 0; i < arr.length; i++) if (this.itemIdentity(arr[i]) === id) return i;
  return -1;
};
PlaylistPlayer.prototype.hasContentOnScreen = function () {
  if (this._holdShowing) return true;   // a blank hold is on screen even with nothing mounted
  if (this.avActive) return true;       // hardware AVPlay session is live
  if (this._flatEl && this._flatEl.querySelector && this._flatEl.querySelector('video')) return true;   // 3.0 TV-safe video
  return !!(this.stage && this.stage.querySelector &&
    (this.stage.querySelector('video') || this.stage.querySelector('img') || this.stage.querySelector('iframe')));
};

// Double buffer: build a hidden, buffering <video> for the next clip (in document.body so clearStage
// won't wipe it) so renderVideo can mount it instantly at the boundary (no black hold). Videos only.
PlaylistPlayer.prototype.preloadVideo = function (idx) {
  if (this.preloadIdx === idx) return;   // already handled this boundary
  var item = this.items[idx];
  if (!item) return;
  // Audio is not warmed either: there is no black hold to hide (its card mounts at once), and
  // renderAudio never takes a preload, so a warmed element would only hold a decoder.
  if ((item.mime_type || '').indexOf('video/') !== 0) { this.preloadIdx = idx; this.preloadEl = null; return; }
  // 3.0 TV-safe video: only the plain <video> path takes a preload; warming a file the flat layer,
  // AVPlay or a note will handle instead only costs a decoder.
  if (typeof StVideoPlan !== 'undefined' && StVideoPlan.plan(item, this.orientation, this.avAvailable()).mode !== 'html5') {
    this.preloadIdx = idx; this.preloadEl = null; return;
  }
  // Tizen < 5.0 (QM32R-AN / Chromium 56): only skip HTML5 preload when the AVPlay route is active
  // (solo fullscreen). Wall and group-sync screens still use <video> and keep their preload.
  if (this._useLegacyAv() && (item.mime_type || '') !== 'video/hls') { this.preloadIdx = idx; this.preloadEl = null; return; }
  try {
    if (this.preloadEl && this.preloadEl.parentNode) this.preloadEl.parentNode.removeChild(this.preloadEl);
    var v = document.createElement('video');
    v.muted = true; v.setAttribute('playsinline', ''); v.preload = 'auto';
    v.style.cssText = 'position:absolute;width:1px;height:1px;opacity:0;left:-9999px';
    v.src = this.contentUrl(item);
    v.load();
    document.body.appendChild(v);
    this.preloadEl = v; this.preloadIdx = idx;
  } catch (e) { this.preloadEl = null; this.preloadIdx = -1; }
};
PlaylistPlayer.prototype._takePreload = function (idx) {
  if (this.preloadIdx === idx && this.preloadEl) {
    var el = this.preloadEl; this.preloadEl = null; this.preloadIdx = -1;
    if (el.parentNode) el.parentNode.removeChild(el);
    return el;
  }
  return null;
};

// #187 image double buffer (mirrors preloadVideo/_takePreload for the IMAGE path). Only the NEXT
// item, only when it's an image, ONE-ahead. Builds a DETACHED <img>, sets src, and warms the decoded
// bitmap via HTMLImageElement.decode() (feature-detected — Tizen 5.0 / SSSP6 may lack it, so the
// element still loads and the swap path falls back to onload/complete). At the boundary renderImage
// _takePreloadImage()s it and swaps it in with no black hold.
PlaylistPlayer.prototype.preloadImage = function (idx) {
  if (this.preloadImgIdx === idx) return;   // already handled this boundary
  this._releasePreloadImage();              // index moved off the warmed image -> drop the stale one
  var item = this.items[idx];
  if (!item) { this.preloadImgIdx = -1; return; }
  // One-ahead ONLY, images only. A non-image next: mark this boundary handled, nothing to warm.
  if ((item.mime_type || '').indexOf('image/') !== 0) { this.preloadImgIdx = idx; return; }
  try {
    var img = document.createElement('img');
    this.fit(img, item);
    img.src = this.contentUrl(item);
    // Warm the decoded bitmap. A decode() rejection (broken URL) is swallowed here and re-surfaces at
    // the swap (renderImage re-runs decode()/onerror -> skipSoon), so a bad image still skips.
    if (typeof img.decode === 'function') { img.decode().catch(function () {}); }
    this.preloadImgEl = img; this.preloadImgIdx = idx;
  } catch (e) { this._releasePreloadImage(); }
};
PlaylistPlayer.prototype._takePreloadImage = function (idx) {
  if (this.preloadImgIdx === idx && this.preloadImgEl) {
    var el = this.preloadImgEl; this.preloadImgEl = null; this.preloadImgIdx = -1;
    if (el.parentNode) el.parentNode.removeChild(el);   // detached in practice; defensive parity
    return el;
  }
  return null;
};
PlaylistPlayer.prototype._releasePreloadImage = function () {
  if (this.preloadImgEl) {
    try { this.preloadImgEl.onload = this.preloadImgEl.onerror = null; this.preloadImgEl.src = ''; } catch (e) {}
  }
  this.preloadImgEl = null; this.preloadImgIdx = -1;
};

PlaylistPlayer.prototype.load = function (assignments, playbackOrder) {
  var selfL = this;
  // An alert raised or cleared is never parked behind a visitor: drop the hold and apply it now
  // (playCurrent of the new item hides the interactive page, which closes the session record).
  if (this.held && this.interruptChanged(this.items, Array.isArray(assignments) ? assignments : [])) this.dropHold();
  if (this.park(function () { selfL.load(assignments, playbackOrder); })) return;   // #473 held: apply on release
  this._stepDone = null;   // an ordinary playlist again: no campaign step owns this player
  var nextOrder = playbackOrder || this.playbackOrder || 'sequential';
  if (nextOrder !== this.playbackOrder) this.playOrderState = {};
  this.playbackOrder = nextOrder;
  this.playOrderState = this.playOrderState || {};
  // B3: a malformed device:playlist-update with a non-array `assignments` used to throw
  // (.filter is not a function) out of the socket handler; coerce to [] instead.
  var items = (Array.isArray(assignments) ? assignments : []).filter(function (a) {
    return a && (a.content_id || a.widget_id || a.remote_url);
  });
  // Stable order
  items.sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); });

  var sig = JSON.stringify(items.map(function (a) {
    // STRUCTURAL only. #74/#75: include schedules so a schedule edit (same content) re-renders.
    // transition-engine: include the per-item transition, or a transition change keeps the same
    // signature -> "unchanged" -> the player never applies the new transitions.
    // duration_sec is EXCLUDED so a duration edit applies in place (below), not as a restart.
      // widget_rev for the same reason as schedules and transition above: a widget's IDENTITY
      // is unchanged when it is EDITED, so a content edit produced an identical signature, the
      // update was treated as unchanged, and the screen kept the old render until a restart.
      // 3.0 TV-safe video: a copy becoming ready (or the pre-rotated flag changing) must remount the
      // item, or a screen showing the "preparing" note would keep showing it.
      return [a.content_id, a.widget_id, a.widget_rev || 0, a.remote_url, a.mime_type, a.schedules || [], a.play_from || '', a.play_until || '', a.enabled === 0 ? 0 : 1, a.fit_mode || '', a.play_when || null, a.tags || [], a.meta || {}, a.transition || null, a.video_variants || null, a.video_prerotated ? 1 : 0, a.transparent_bg ? 1 : 0];
  }));
  if (sig === this.sig && this.items.length) {
    // In-place duration/weight refresh: patch live items so a duration or weight edit takes effect
    // WITHOUT restarting playback.
    for (var k = 0; k < this.items.length && k < items.length; k++) {
      if (this.items[k].duration_sec !== items[k].duration_sec) this.items[k].duration_sec = items[k].duration_sec;
      if (this.items[k].weight !== items[k].weight) this.items[k].weight = items[k].weight;
    }
    return;
  }

  // Structural change. Preserve continuity like the web/Android players instead of always
  // restarting from the top: if the on-screen item survives, keep playing it; if it was removed
  // while live in SOLO playback (#157 e.g. an expiry), let it finish then rotate to the successor.
  // Everything about the OUTGOING playlist is captured here, BEFORE this.items is replaced below;
  // everything after the swap must read oldItems / oldIndex / curId, not this.items / this.index.
  var oldItems = this.items;
  var oldIndex = this.index;
  var curId = this.itemIdentity(oldItems[oldIndex]);
  this.sig = sig;
  this.items = items;
  // #187: the warmed image is cached BY INDEX; a structural change can repoint that index at a
  // different item, so drop it (the next dwell re-warms the correct successor).
  this._releasePreloadImage();
  this._deferredRotation = false;
  this._deferredSuccessorId = null;

  if (!items.length) { this.index = 0; this.startPlayback(); return; }

  // Current item survives -> keep playing it, just retarget the index (no restart).
  if (curId && !this._forceRender) {
    var stay = this.indexOfIdentity(items, curId);
    if (stay >= 0 && this.hasContentOnScreen()) {
      this.index = stay;
      // A widget edited in place keeps its identity but gets a new rev, and so a new page: render it
      // now, as the web player does ("Widget edited - re-rendering in place"). Keeping it on screen
      // left the old page up until the next playlist reassignment.
      var was = oldItems[oldIndex], now = items[stay];
      if (now && now.widget_id && was && (was.widget_rev || 0) !== (now.widget_rev || 0)) { this.playCurrent(); return; }
      // A one-item playlist renders its item as "single": no dwell timer, a looping clip, no
      // advance on end. Items added around it must start rotating, or the screen stays on it
      // until a refresh (3.3.0 emulator pass; the web player's releaseSingleItemHold, #632).
      if (this._renderedSingle && oldItems.length <= 1 && items.length > 1) this._releaseSoloHold(now);
      return;
    }
  }
  this._forceRender = false;

  // Anchor gone: walk forward from the OLD position to the first item that still exists.
  var nextIdx = 0;
  if (oldItems.length) {
    for (var w = 1; w <= oldItems.length; w++) {
      var pid = this.itemIdentity(oldItems[(oldIndex + w) % oldItems.length]);
      if (!pid || pid === curId) continue;
      var f = this.indexOfIdentity(items, pid);
      if (f >= 0) { nextIdx = f; break; }
    }
  }

  // #157: removed-but-live in solo playback -> don't interrupt; rotate out on the next advance
  // (the current item's video onended / image timer still fires advance()). Group-sync (schedule-
  // driven) and wall followers reconcile via their own tick, so play through immediately as before.
  // ...but only when an advance is actually coming. Single-item playback here deliberately has
  // none: `single` makes renderImage, renderVideo and renderWidget all skip their timer (a solo
  // item is meant to sit there), so replacing the one item of a one-item playlist deferred forever
  // and the old content stayed on the screen. On Tizen this strands IMAGES too, not just video and
  // widgets as on the web player, because the timer is skipped for every type.
  // ⚠️ OUTGOING list, never this.items: that was replaced with the incoming list above, so reading
  // it here measured the NEW playlist. A one-item list replaced by a longer one was then deferred
  // (its solo item has no timer -> stuck for the full 60 s deadline), and a playing multi-item
  // list replaced by a one-item one was cut mid-item instead of deferred. Same as the web player's
  // `oldPlaylist.length <= 1`.
  var outgoingNeverAdvances = !oldItems || oldItems.length <= 1;
  // An emergency alert raised or cleared cuts in now. Followers already swap at once (they obey the
  // leader's index); this makes the leader do the same, so a wall switches together.
  var interruptNow = this.interruptChanged(oldItems, items);
  if (this.hasContentOnScreen() && !this.wallFollower && !this.scheduleDriven && !outgoingNeverAdvances && !interruptNow) {
    this._deferredRotation = true;
    this._deferredSuccessorId = this.itemIdentity(items[nextIdx]);
    // Safety net: a deferral is a bet that an advance will arrive. If it does not, apply the
    // change anyway rather than leave the screen on content the operator has replaced.
    var self = this;
    if (this._deferredDeadline) clearTimeout(this._deferredDeadline);
    this._deferredDeadline = setTimeout(function () {
      if (!self._deferredRotation) return;
      self._deferredRotation = false;
      var di = -1;
      for (var k = 0; k < self.items.length; k++) {
        if (self.itemIdentity(self.items[k]) === self._deferredSuccessorId) { di = k; break; }
      }
      self.startPlaybackAt(di === -1 ? 0 : di);
    }, 60000);
    return;
  }

  this.startPlaybackAt(nextIdx);
};

PlaylistPlayer.prototype.stop = function () {
  if (this.timer) { clearTimeout(this.timer); this.timer = null; }
  this._stepDone = null;
  this.dropHold(); this._playSeq++;   // #473: ends any hold; "playback moved", so release() can't advance (see release)
  // Here and not in clearStage(): that runs on every advance, and the bed has to survive those.
  this.stopSlideAudio();
  this._releasePreloadImage();   // #187: drop any warmed next-image bitmap on teardown
  // A pending #157 deferred rotation would otherwise fire up to 60s later and paint this player over
  // whichever renderer took the stage (zones / wall zones).
  if (this._deferredDeadline) { clearTimeout(this._deferredDeadline); this._deferredDeadline = null; }
  this._deferredRotation = false; this._deferredSuccessorId = null;
  this.clearStage();
  // Proof-of-play: close the open row so its duration is recorded on teardown.
  this._stopPlayLoop();
  if (this._loggedItem) { this._logPlay('play_end', this._loggedItem, true); this._loggedItem = null; }
};

PlaylistPlayer.prototype.clearStage = function () {
  this._holdShowing = false;
  if (this._ytStop) { try { this._ytStop(); } catch (e) {} this._ytStop = null; }   // #624
  if (this.avActive) this.avStop(); // #170: tear down any AVPlay session (portrait video)
  // #473: the interactive page lives in the stage; leaving it must end (and wipe) the session, not
  // just drop its DOM. hide() is a no-op when nothing is showing.
  if (this.kiosk && this.kiosk.isShowing()) { try { this.kiosk.hide(); } catch (e) {} this._endHoldQuietly(); }
  // Pause any video before removing so audio doesn't linger.
  var v = this.stage.querySelector('video');
  if (v) { try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) {} }
  this.stage.innerHTML = '';
  this._clearFlat();
};

/*
 * 3.0 TV-safe video: the unrotated full-screen layer (#flatVideo, a sibling of #stage like the AVPlay
 * object). A video already turned for a portrait-mounted screen — the server's rot_cw/rot_ccw copy,
 * or an original the operator marked pre-rotated — plays here, because inside the CSS-rotated stage
 * the Tizen video plane blacks out (#170), and the file needs no rotation anyway.
 */
PlaylistPlayer.prototype._flatLayer = function () {
  if (this._flatEl) return this._flatEl;
  var el = (typeof document.getElementById === 'function') ? document.getElementById('flatVideo') : null;
  if (!el) {
    el = document.createElement('div');
    el.id = 'flatVideo';
    el.className = 'flat-video';
    if (document.body && document.body.appendChild) document.body.appendChild(el);
  }
  this._flatEl = el;
  return el;
};
PlaylistPlayer.prototype._clearFlat = function () {
  var el = this._flatEl;
  if (!el) return;
  var v = el.querySelector && el.querySelector('video');
  if (v) { try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) {} }
  el.innerHTML = '';
  el.style.display = 'none';
};
PlaylistPlayer.prototype._mediaEls = function () {
  var list = Array.prototype.slice.call(this.stage.querySelectorAll('video, audio'));
  if (this._flatEl && this._flatEl.querySelectorAll) list = list.concat(Array.prototype.slice.call(this._flatEl.querySelectorAll('video')));
  return list;
};

// default/standby content: if the device carries a fallback IMAGE (set by app.js from the payload's
// top-level default_content), render it in place of an idle card. Returns true when it took the stage.
// It is NOT in the items list, so renderImage's staleness gate keys on defaultContent instead of the
// item index (see renderImage). single=true -> no advance timer is armed; the image just stays until
// the next payload (idle) or the next daypart re-check (nothingScheduled) supersedes it.
PlaylistPlayer.prototype.showDefaultContent = function () {
  var dc = this.defaultContent;
  if (!dc || (dc.mime_type || '').indexOf('image/') !== 0) return false;
  this._releasePreloadImage();   // never mount a warmed NEXT-item image as the default
  this.renderImage(dc, true);
  return true;
};

PlaylistPlayer.prototype.idle = function () {
  // Playback moved off the current item: an image decode or clip warm-up still in flight for it must
  // not mount over the idle screen or the default image (warm-up staleness is _playSeq + identity,
  // and idle() leaves the index where it was). The web player's teardown bumps renderSeq the same way.
  this._playSeq++;
  if (this.showDefaultContent()) return;   // no playlist / empty playlist -> fallback image if set
  this.clearStage();
  this.stage.innerHTML =
    '<div class="card" style="position:relative"><h1>ScreenTinker</h1>' +
    '<p class="sub">' + tzt(stLocked() ? 'paused_for_safety' : 'no_content') + '</p></div>';
};

PlaylistPlayer.prototype.durationMs = function (item) {
  // B3: a non-numeric duration_sec ("abc") used to yield NaN -> schedule(NaN) -> fire-ASAP spin.
  // Coerce; any non-positive/NaN falls back to the default.
  var d = Number(item.duration_sec);
  if (!(d > 0)) d = this.DEFAULT_DURATION;
  if (d < this.MIN_DURATION) d = this.MIN_DURATION;
  return d * 1000;
};

PlaylistPlayer.prototype.contentUrl = function (item) {
  if (item.remote_url) return item.remote_url;
  if (!item.content_id) return null;
  // 3.0 TV-safe video: a tall video plays the server's copy for this orientation when one is ready
  // (js/video-plan.js) — cached under its own key, since it is a different file from the original.
  var vk = (typeof StVideoPlan !== 'undefined' && (item.mime_type || '').indexOf('video/') === 0)
    ? StVideoPlan.variantKind(item, this.orientation) : null;
  if (vk) return variantUrl(this.getBase(), item, vk);
  // A cached copy is preferred whenever we hold the revision this item asks for. That is what keeps
  // the screen alive through an outage — and the revision check is what stops it keeping the screen
  // alive with the WRONG asset after somebody replaced it in the dashboard.
  var local = window.MediaCache && window.__stMediaCache
    && window.__stMediaCache.localUrl(item.content_id, item.content_rev);
  if (local) return local;
  // Signing (js/trust.js): with blocking on, never the server's copy of a file this TV can check first.
  if (window.__stTrust && window.__stMediaCache && window.__stTrust.enforce() && window.__stTrust.want(item.content_id, item.content_rev)) return 'data:,';
  return this.getBase() + '/api/content/' + item.content_id + '/file'
    + (item.content_rev ? '?rev=' + encodeURIComponent(item.content_rev) : '');
};

PlaylistPlayer.prototype.advance = function () {
  if (this.held) return;   // #473: a visitor is using the page; release() advances
  // #649: any end but a bundle's own skip, after a real run, closes the skip guard's pass.
  if (!this._skipAdvancing && this._skipGuard) this._skipGuard.ended(Date.now() - this.itemStartedAt);
  // 3.0 campaigns: a full-screen step ends here (the clip ended, or its dwell ran out); the campaign
  // decides what comes next.
  if (this._stepDone) { var stepDone = this._stepDone; stepDone(); return; }
  // #157: apply a deferred rotation-out — the removed-but-live item just finished, so swap in the
  // stashed list and continue at the preserved successor instead of interrupting/restarting.
  if (this._deferredRotation) {
    this._deferredRotation = false;
    if (this._deferredDeadline) { clearTimeout(this._deferredDeadline); this._deferredDeadline = null; }
    var sid = this._deferredSuccessorId; this._deferredSuccessorId = null;
    var to = sid ? this.indexOfIdentity(this.items, sid) : -1;
    this.startPlaybackAt(to >= 0 ? to : 0);
    return;
  }
  if (!this.items.length) return;
  // #74/#75: advance to the next schedule-active item; idle if none.
  var idx = this.nextActiveIndex(this.index);
  if (idx < 0) { this.nothingScheduled(); return; }
  this.index = idx;
  this.playCurrent();
};

// Play a specific index (schedule-permitting); mirrors the web player's startPlaybackAt.
PlaylistPlayer.prototype.startPlaybackAt = function (idx) {
  if (!this.items.length) { this.idle(); return; }
  if (idx < 0 || idx >= this.items.length) idx = 0;
  if (this.scheduleAllows(this.items[idx])) { this.index = idx; this.playCurrent(); return; }
  var a = this.nextActiveIndex(idx);
  if (a >= 0) { this.index = a; this.playCurrent(); } else this.nothingScheduled();
};

/*
 * The on-screen item was rendered as the only item (single: looping clip, no dwell, no advance on
 * end) and the playlist has since grown around it. Let it go on the normal rotation, as the
 * non-single render of the same type would have:
 *  - live HLS: duration_sec > 0 is its dwell, 0 means stay on the channel (no timer); a VOD
 *    stream that ends advances
 *  - a looping <video> (uploaded/remote clip, audio): finishes this pass, then advances, with the
 *    usual safety net from the time it has left
 *  - AVPlay (portrait): its completion handler advances instead of looping (_soloReleased), with a
 *    safety net from the time it has left
 *  - YouTube and everything else: the normal dwell, counted from now
 * Only called when THIS render was single (_renderedSingle); a wall follower, a group-sync member
 * and a held kiosk page are left alone (the leader / the group clock / release() advance them).
 */
PlaylistPlayer.prototype._releaseSoloHold = function (item) {
  try {
    // Group-sync members (scheduleDriven) are moved by the group's clock, as on the web player.
    if (!item || this.wallFollower || this.scheduleDriven || this.held) return;
    var self = this;
    var mime = item.mime_type || '';
    var v = this.currentVideoEl;
    this._soloReleased = true;
    // It rotates now: its play ends when it leaves the screen (playCurrent), not once per loop.
    this._stopPlayLoop();
    if (mime === 'video/hls') {
      if (v) { v.loop = false; v.onended = function () { self.advance(); }; }
      if (Number(item.duration_sec) > 0) this.schedule(this.durationMs(item));
      return;
    }
    if (v && v.loop) {
      v.loop = false;
      v.onended = function () { self.advance(); };
      var left = 0;
      try { left = (Number(v.duration) || 0) - (Number(v.currentTime) || 0); } catch (e) { left = 0; }
      var secs = isFinite(left) && left > 0 ? left : (Number(item.content_duration || item.duration_sec) || this.DEFAULT_DURATION);
      this.schedule((secs + 5) * 1000);   // safety net if 'ended' never fires
      return;
    }
    if (mime.indexOf('video/') === 0 && mime !== 'video/youtube') {
      // AVPlay: onstreamcompleted now advances (it checks _soloReleased); this is only the net.
      var remMs = 0;
      try { remMs = Number(webapis.avplay.getDuration()) - Number(webapis.avplay.getCurrentTime()); } catch (e) { remMs = 0; }
      var netMs = isFinite(remMs) && remMs > 0 ? remMs
        : (Number(item.content_duration || item.duration_sec) || this.DEFAULT_DURATION) * 1000;
      this.schedule(netMs + 5000);
      return;
    }
    this.schedule(this.durationMs(item));   // YouTube, images, widgets, pages: the normal dwell from now
  } catch (e) { /* never let this break a playlist update */ }
};

PlaylistPlayer.prototype.schedule = function (ms) {
  if (this.held) return;   // #473: no advance timer while a visitor is using the page
  var self = this;
  if (this.timer) clearTimeout(this.timer);
  this.timer = setTimeout(function () { self.advance(); }, ms);
};

// #74/#75: per-item schedule gating (mirrors the web/Android players). No blocks =
// always on. Fails open: any evaluator error means the item plays.
PlaylistPlayer.prototype.setTimezone = function (tz) { this.timezone = tz || null; };

// ---- video-wall support (used by WallController) ----
// A follower holds the leader's current item and never auto-advances; entering or
// leaving wall mode (or a role flip) calls invalidate() so the next load re-renders
// with the right semantics instead of being de-duped by the unchanged signature.
PlaylistPlayer.prototype.setWallFollower = function (b) { this.wallFollower = !!b; };
PlaylistPlayer.prototype.invalidate = function () {
  this.sig = '';
  // Clearing the signature alone was not enough: load() returns at the continuity check ("current
  // item survives -> keep playing it, just retarget the index") BEFORE reaching any render, so the
  // invalidate had no effect and the item kept the semantics of the mode we had just left. Leaving
  // a sync group or a wall therefore froze the screen on one clip — rendered with `single`, so
  // looping with no timer — and every later refresh took the unchanged path because the element
  // was attached and playing, i.e. healthy. This flag makes the next load actually re-render.
  this._forceRender = true;
};
PlaylistPlayer.prototype.getIndex = function () { return this.index; };
PlaylistPlayer.prototype.getItemCount = function () { return this.items.length; };
PlaylistPlayer.prototype.isWallFollower = function () { return !!this.wallFollower; };
PlaylistPlayer.prototype.getCurrentItem = function () { return this.items[this.index] || null; };
PlaylistPlayer.prototype.getCurrentVideo = function () { return this.currentVideoEl; };
PlaylistPlayer.prototype.getItemStartedAt = function () { return this.itemStartedAt; };
// Follower jumps to the leader's index. No-op if already there (avoids a needless
// restart that would re-buffer the same item).
PlaylistPlayer.prototype.gotoIndex = function (idx) {
  if (!this.items.length) return;
  var n = this.items.length;
  idx = ((idx % n) + n) % n;
  if (idx === this.index) return;
  this.index = idx;
  this.playCurrent();
};

PlaylistPlayer.prototype.scheduleAllows = function (item) {
  try {
    return (typeof ScheduleEval !== 'undefined')
      ? ScheduleEval.itemShouldPlay(item, Date.now(), this.timezone) : true;
  } catch (e) { return true; }
};

PlaylistPlayer.prototype.anyScheduled = function () {
  for (var i = 0; i < this.items.length; i++) {
    var it = this.items[i];
    if ((it.schedules && it.schedules.length) || it.play_from || it.play_until || it.play_when) return true;
  }
  return false;
};

PlaylistPlayer.prototype.firstActiveIndex = function () {
  try {
    // Wall followers and group-sync (scheduleDriven) members MUST stay sequential — the
    // leader index / shared clock is the source of truth, and a private shuffle would
    // desync the wall. Today they never reach here (the solo timer is suppressed), so this
    // guard is defense-in-depth matching the web player.
    if (typeof PlayOrder !== 'undefined' && !this.wallFollower && !this.scheduleDriven) {
      return PlayOrder.firstIndex(this.items, function (it) { return this.scheduleAllows(it); }.bind(this), this.playbackOrder || 'sequential', this.playOrderState);
    }
  } catch (e) {}
  for (var i = 0; i < this.items.length; i++) if (this.scheduleAllows(this.items[i])) return i;
  return -1;
};

PlaylistPlayer.prototype.nextActiveIndex = function (from) {
  try {
    // See firstActiveIndex: solo/fullscreen shuffles, wall-followers and group-sync stay sequential.
    if (typeof PlayOrder !== 'undefined' && !this.wallFollower && !this.scheduleDriven) {
      return PlayOrder.nextIndex(this.items, from, function (it) { return this.scheduleAllows(it); }.bind(this), this.playbackOrder || 'sequential', this.playOrderState);
    }
  } catch (e) {}
  if (!this.items.length) return -1;
  for (var i = 1; i <= this.items.length; i++) {
    var idx = (from + i) % this.items.length;
    if (this.scheduleAllows(this.items[idx])) return idx;
  }
  return -1;
};

PlaylistPlayer.prototype.startPlayback = function () {
  if (!this.items.length) { this.idle(); return; }
  var idx = this.firstActiveIndex();
  if (idx < 0) { this.nothingScheduled(); return; }
  this.index = idx;
  this.playCurrent();
};

// Every item filtered out: idle and re-check shortly (a daypart may open).
PlaylistPlayer.prototype.nothingScheduled = function () {
  this._playSeq++;   // as idle(): an in-flight decode/warm-up must not mount over the nothing-scheduled screen
  if (this.timer) { clearTimeout(this.timer); this.timer = null; }
  var self = this;
  // Keep re-checking regardless of what we paint: a daypart may open, and startPlayback then swaps the
  // scheduled item back in over the fallback image.
  this.timer = setTimeout(function () { self.startPlayback(); }, 30000);
  this.paintNothingScheduled();
};
// A playlist exists but every item is filtered out by its schedule -> show the fallback image if the
// device has one, else the "nothing scheduled" card (renderImage owns the decode-gated swap). Also
// the idle screen of a campaign with no step allowed now (js/campaign.js), which re-checks itself.
PlaylistPlayer.prototype.paintNothingScheduled = function () {
  if (this.showDefaultContent()) return;
  this.clearStage();
  this.stage.innerHTML =
    '<div class="card" style="position:relative"><h1>ScreenTinker</h1>' +
    '<p class="sub">' + tzt('nothing_scheduled') + '</p></div>';
};

/*
 * 3.0 campaigns (js/campaign.js): play ONE item full screen as a campaign step. It renders exactly as
 * a playlist item does (AVPlay for a portrait clip, the flat layer, slide audio, proof of play), but
 * never as "single": a clip plays once to its end, an image or a page keeps its dwell, and that end
 * calls onDone instead of looping or moving to another item. load() or stop() ends step mode.
 */
PlaylistPlayer.prototype.playStep = function (item, onDone) {
  if (this.timer) { clearTimeout(this.timer); this.timer = null; }
  this.dropHold();
  if (this._deferredDeadline) { clearTimeout(this._deferredDeadline); this._deferredDeadline = null; }
  this._deferredRotation = false; this._deferredSuccessorId = null;
  this._releasePreloadImage();
  // playCurrent closes only a DIFFERENT outgoing item, and a campaign may show the same item object
  // again (a one-step campaign, or the same step after a wrap): close its row here so every step is
  // its own play.
  this._stopPlayLoop();
  if (this._loggedItem) { this._logPlay('play_end', this._loggedItem, true); this._loggedItem = null; }
  this._stepDone = typeof onDone === 'function' ? onDone : null;
  this.items = item ? [item] : [];
  this.index = 0;
  // A later load() must render, never treat its list as "unchanged" against this step.
  this.sig = '';
  this._forceRender = true;
  this.playCurrent();
};
// The campaign moved off its full-screen step (or stopped): forget the step's item.
PlaylistPlayer.prototype.endStep = function () {
  this._stepDone = null;
  this.items = [];
  this.index = 0;
  this.sig = '';
  this._forceRender = true;
};

/*
 * QA devices-p6-3 on the full screen: a one-item playlist loops in place (no playCurrent per loop),
 * so its one row stayed open and the server's stale-play sweep closed it at the item's length + 60 s
 * (completed=0) while it kept playing. Once per slot (max(1, duration_sec || 10) s) the play is ended
 * and a new one started: one closed row per loop, as the web player records a one-item playlist.
 */
PlaylistPlayer.prototype._armPlayLoop = function (item) {
  var self = this;
  this._stopPlayLoop();
  if (typeof this.onPlayEvent !== 'function') return;   // nothing records plays (a preview, a test)
  var slot = Math.max(1, Number(item.duration_sec) || 10) * 1000;
  var t = this._playLoopTimer = setTimeout(function loop() {
    if (self._playLoopTimer !== t || self._loggedItem !== item) return;
    self._logPlay('play_end', item, true);
    self._logPlay('play_start', item, false);
    t = self._playLoopTimer = setTimeout(loop, slot);
  }, slot);
};
PlaylistPlayer.prototype._stopPlayLoop = function () {
  if (this._playLoopTimer) { clearTimeout(this._playLoopTimer); this._playLoopTimer = null; }
};

// Proof-of-play: build + forward a device:play-event payload via the onPlayEvent hook (set by app.js).
// Widgets carry no content_id, so key on widget_id — keeping play_start/play_end consistent so the
// row's duration closes. Mirrors server/player/index.html and the Android WebSocketService.
PlaylistPlayer.prototype._logPlay = function (event, item, completed) {
  if (typeof this.onPlayEvent !== 'function' || !item) return;
  if (item.log_play === 0) return;
  var cid = item.content_id || item.widget_id || '';
  var payload = {
    device_id: this.getDeviceId(),
    event: event,
    content_id: cid || null,
    content_name: stPlayName(item)
  };
  if (event === 'play_start') payload.duration_sec = (item.duration_sec > 0 ? item.duration_sec : null);
  else payload.completed = !!completed;
  try { this.onPlayEvent(payload); } catch (e) {}
};

/*
 * Slide audio — a voiceover per item, one music bed across items.
 *
 * ⚠️ MIRRORS THE WEB PLAYER ON PURPOSE (applySlideAudio in server/player/index.html), the same way
 * this file already mirrors media-mute and schedule-eval. The rule that matters is identical: the
 * bed is compared by TRACK ID, and a matching id is left completely alone. Re-assigning src, or
 * calling play() on something already playing, is audible as a stutter at every slide change — and
 * a deck publishes the same id onto all of its slides precisely so this branch is not taken.
 *
 * ⚠️ THE ELEMENTS ARE NOT IN THE STAGE. clearStage() empties it on every item, which is exactly
 * right for a voiceover and exactly wrong for a bed, so both live on document.body and are managed
 * here instead. The bed is torn down by stop(), not by an advance.
 *
 * ⚠️ NO AUTOPLAY GESTURE IS NEEDED HERE. Tizen is a privileged app — the same reason renderVideo
 * below can unmute once playing — so unlike a browser tab this actually makes sound on a wall.
 */
PlaylistPlayer.prototype.applySlideAudio = function (item) {
  var a = (item && item.audio) || {};
  var self = this;
  // Same precedence the video path uses: a wall follower is silent regardless, so a room never
  // gets the same voice from six panels a few milliseconds apart.
  var wantMuted = this.wallFollower ? true : !!(item && item.muted);

  // ---- voiceover: this item's, and only this item's.
  if (this._voEl) { try { this._voEl.pause(); this._voEl.parentNode && this._voEl.parentNode.removeChild(this._voEl); } catch (e) {} this._voEl = null; }
  if (a.vo_url) {
    var vo = document.createElement('audio');
    vo.src = this.absUrl(a.vo_url);
    try { vo.volume = typeof a.vo_volume === 'number' ? a.vo_volume : 1; } catch (e) {}
    vo.muted = wantMuted;
    document.body.appendChild(vo);
    try { vo.play(); } catch (e) {}
    this._voEl = vo;
  }

  // ---- bed: continuous while consecutive items name the same track.
  if (!a.music_id) { this.stopSlideBed(); return; }
  if (a.music_id !== this._bedTrackId) {
    this.stopSlideBed();
    var bed = document.createElement('audio');
    bed.src = this.absUrl(a.music_url);
    bed.loop = true;
    document.body.appendChild(bed);
    try { bed.play(); } catch (e) {}
    this._bedEl = bed;
    this._bedTrackId = a.music_id;
  }
  // Same track: volume and mute only — never src, never play().
  if (this._bedEl) {
    try { this._bedEl.volume = typeof a.music_volume === 'number' ? a.music_volume : 0.4; } catch (e) {}
    this._bedEl.muted = wantMuted;
    this.syncSlideBed(this._bedEl, a.music_at);
  }
};

// Mirrors syncSlideBed in server/player/index.html: moves the bed only when the deck asked for its
// music to stay in time (music_at) and it is audibly off.
PlaylistPlayer.prototype.syncSlideBed = function (el, at) {
  if (typeof at !== 'number' || !(at >= 0)) return;
  var since = Date.now();
  var align = function () {
    el.removeEventListener('loadedmetadata', align);
    var d = el.duration;
    if (!(d > 0) || !isFinite(d)) return;
    var want = (at + (Date.now() - since) / 1000) % d;
    var off = Math.abs(el.currentTime - want);
    if (Math.min(off, d - off) > 0.25) { try { el.currentTime = want; } catch (e) {} }
  };
  if (el.readyState >= 1) align();
  else el.addEventListener('loadedmetadata', align);
};

PlaylistPlayer.prototype.stopSlideBed = function () {
  if (!this._bedEl) return;
  try { this._bedEl.pause(); this._bedEl.parentNode && this._bedEl.parentNode.removeChild(this._bedEl); } catch (e) {}
  this._bedEl = null;
  this._bedTrackId = null;
};

PlaylistPlayer.prototype.stopSlideAudio = function () {
  if (this._voEl) { try { this._voEl.pause(); this._voEl.parentNode && this._voEl.parentNode.removeChild(this._voEl); } catch (e) {} this._voEl = null; }
  this.stopSlideBed();
};

/*
 * ⚠️ ABSOLUTE, ALWAYS. The payload gives audio as a server-relative path (/uploads/content/...),
 * and a Tizen player is a packaged .wgt — its document origin is the widget, not the server, so a
 * relative URL resolves against the package and 404s. getBase() is the same resolver contentUrl
 * uses two functions up, for exactly this reason.
 */
PlaylistPlayer.prototype.absUrl = function (u) {
  if (!u) return u;
  if (/^https?:/i.test(u)) return u;
  return this.getBase() + u;
};

/* Signing (js/trust.js): may this item take the screen? An interactive site is not one of our pages. */
PlaylistPlayer.prototype._showable = function (item) {
  return !item || (!item.widget_id && item.mime_type !== BUNDLE_MIME) || (!!item.widget_id && !!item.content_id) || stCanShow(item, this.getBase(), this.getDeviceId()) || !!this.kioskConfigFor(item);
};

/* A page that is not checked yet is passed over; with nothing else to show, what is on screen stays and it is tried again. */
PlaylistPlayer.prototype._passOver = function () {
  if (this._showable(this.items[this.index])) return false;
  if (!this._stepDone && !this.wallFollower && !this.scheduleDriven && !this.wallActive()) {
    for (var n = 0, j = this.index; n < this.items.length; n++) {
      j = this.nextActiveIndex(j);
      if (j < 0) break;
      if (this._showable(this.items[j])) { this.index = j; return false; }
    }
  }
  if (this._stepDone) { this.schedule(2000); return true; }
  var self = this;
  if (this.timer) clearTimeout(this.timer);
  this.timer = setTimeout(function () { if (!self.held) self.playCurrent(); }, 3000);
  return true;
};

PlaylistPlayer.prototype.playCurrent = function () {
  if (this.items.length && this._passOver()) return;
  if (this.timer) { clearTimeout(this.timer); this.timer = null; }
  // #649: whatever bundle was on screen may no longer ask to be skipped.
  if (this._bundleReg) { stRevokeBundleFrame(this._bundleReg); this._bundleReg = null; }
  if (!this.items.length) { this.idle(); return; }

  this.itemStartedAt = Date.now();   // wall position fallback for non-video items
  this.currentVideoEl = null;        // set by renderVideo when applicable

  var item = this.items[this.index];
  this._playSeq++;
  // #473: moving to anything but the interactive page on screen ends that visitor's session now
  // (wipe included), rather than when some later swap happens to empty the stage.
  if (this.kiosk && this.kiosk.isShowing() && !this.kioskConfigFor(item)) { try { this.kiosk.hide(); } catch (e) {} this._endHoldQuietly(); }

  // Slide audio: replaces the voiceover, leaves a matching bed playing.
  this.applySlideAudio(item);

  // Proof-of-play (parity with the web/Android players): close the outgoing item and open this one.
  // Wall followers don't log — the leader's single row represents the whole wall.
  // The open play ALWAYS ends first, even when the same item is shown again (QA devices-p6-2: a start
  // with no end opened a second row for one showing).
  this._stopPlayLoop();
  if (!this.wallFollower) {
    if (this._loggedItem) this._logPlay('play_end', this._loggedItem, true);
    this._logPlay('play_start', item, false);
    this._loggedItem = item;
  }

  // Scheduled playlists cycle even with one active item so windows re-evaluate.
  // A wall FOLLOWER also behaves "single": it holds the leader's current item
  // (looping, no auto-advance) and only switches when wall:sync says the index moved.
  var single = !this._stepDone && (this.wallFollower || (this.items.length === 1 && !this.anyScheduled()));
  if (single && !this.wallFollower && item.log_play !== 0 && !stIsHold(item)) this._armPlayLoop(item);
  // load() releases a "single" render when items are added around it (_releaseSoloHold); it must
  // know whether THIS render was single, not guess from the old list's length.
  this._renderedSingle = single;
  this._soloReleased = false;
  var mime = item.mime_type || '';
  // A HOLD shows nothing new: it never reaches the type dispatch below (whose remote_url fallback
  // would iframe hold://…, and whose "unknown -> skip" would shorten the timeline it keeps).
  this._holdShowing = false;
  if (stIsHold(item)) return this.renderHold(item, single);
  // #187: the IMAGE path decode-gates and SWAPS (it clears the stage only after the new frame is
  // paint-ready, inside renderImage) so slow Tizen decode HW no longer black-flashes between images.
  // Every OTHER type keeps the pre-dispatch clearStage() exactly as before — this mirrors the same
  // branch order used in the dispatch below, so an item routed to renderImage is the only one skipped.
  var isImage = mime !== 'video/youtube'
    && !(item.widget_id && !item.content_id)
    && mime.indexOf('video/') !== 0
    && mime.indexOf('image/') === 0;
  // Widgets also buffer-swap (renderWidget reveals the new iframe on load, then clears), so they skip
  // the pre-dispatch clearStage too — kills the black flash on directory-board/widget reloads.
  var isWidget = !!(item.widget_id && !item.content_id);
  // An HTML bundle buffer-swaps for the same reason a widget does — renderBundle reveals on load —
  // so it must skip the pre-dispatch clearStage too, or it black-flashes for as long as the
  // flattened document takes to parse, which on a TV is longer than a widget's.
  var isBundle = mime === BUNDLE_MIME;
  // Skip the pre-dispatch clearStage for an image (it decode-gates + swaps inside renderImage) AND for a
  // landscape video that will composite into a wipe (renderVideoBuffered needs the outgoing frame to
  // capture as `from`, then clears inside its own mount). Everything else clears up front as before.
  if (!isImage && !isWidget && !isBundle && !this._videoWillComposite(item)) this.clearStage();

  try {
    if (mime === 'video/youtube') return this.renderYouTube(item, single);
    if (item.widget_id && !item.content_id) return this.renderWidget(item, single);
    if (isBundle) return this.renderBundle(item, single);
    if (mime.indexOf('video/') === 0) return this.renderVideo(item, single);
    if (stIsAudio(item)) return this.renderAudio(item, single);
    if (mime.indexOf('image/') === 0) return this.renderImage(item, single);
    // Fallback: a remote_url with unknown mime -> try iframe
    if (item.remote_url) return this.renderFrame(item.remote_url, single ? 0 : this.durationMs(item));
  } catch (e) {
    this.skipSoon();
    return;
  }
  // Unknown item -> skip
  this.skipSoon();
};

/*
 * A hold on the whole screen (solo, synced group, or a wall without a layout).
 *   FREEZE keeps the outgoing picture up, paused — and lets go of it as currentVideoEl, so neither
 *          the group-sync tick nor the wall relay (both drift-correct getCurrentVideo()) seeks it.
 *          An AVPlay session (portrait video) is paused in place; the next item's clearStage stops it.
 *   BLANK  clears the stage to its background.
 * Either way it lasts max(1, duration_sec || 10) s — the canonical slot rule, not durationMs()'s
 * 3s floor, so a timeline agrees with the clock-driven players. A schedule-driven screen (group
 * member / wall follower: `single` is true there) moves on by its tick, not by a timer.
 */
PlaylistPlayer.prototype.renderHold = function (item, single) {
  if (stHoldMode(item) === 'freeze') {
    var vids = this.stage.querySelectorAll ? this.stage.querySelectorAll('video') : [];
    for (var i = 0; i < vids.length; i++) {
      try { vids[i].onended = null; vids[i].onerror = null; vids[i].pause(); } catch (e) {}
    }
    if (this.avActive) { try { webapis.avplay.pause(); } catch (e) {} }
  } else {
    this.clearStage();
  }
  this.currentVideoEl = null;
  this._holdShowing = true;   // hasContentOnScreen(): a hold IS what is on screen (continuity)
  if (!single) this.schedule(Math.max(1, Number(item.duration_sec) || 10) * 1000);
};

/*
 * QA devices-p5-3: a clip that cannot load while the server is unreachable is skipped within a few
 * seconds. Tizen 4.0 has no offline media cache (js/media-cache.js), and an unreachable src raises no
 * media error there, so the screen stayed black for the clip's length plus the 5 s net. Like the web
 * player's armVideoStallWatchdog (#1210) this watches for PROGRESS, not a deadline: a moving
 * currentTime, a new high in readyState or more buffered resets it. It only acts while the app says
 * it is offline (isOffline, set by app.js from the socket), so a slow first load online keeps its net
 * and a held copy that plays is never cut. Not on a wall follower (the leader moves it), and not while
 * the app is suspended or hidden.
 */
PlaylistPlayer.prototype.VIDEO_OFFLINE_STALL_MS = 5000;
PlaylistPlayer.prototype.VIDEO_STALL_POLL_MS = 1000;
PlaylistPlayer.prototype.isOffline = function () { return false; };
PlaylistPlayer.prototype._armVideoStallGuard = function (v, item) {
  var self = this;
  if (this._videoStallTimer) { clearInterval(this._videoStallTimer); this._videoStallTimer = null; }
  if (this.wallFollower) return;
  var timer = stWatchVideoOffline(v, item, {
    stallMs: this.VIDEO_OFFLINE_STALL_MS, pollMs: this.VIDEO_STALL_POLL_MS,
    current: function () { return self.currentVideoEl === v; },
    held: function () { return self._suspended || self.held; },
    offline: function () { return self.isOffline(); },
    done: function () { if (self._videoStallTimer === timer) self._videoStallTimer = null; },
    stalled: function () { self.skipSoon(); }
  });
  this._videoStallTimer = timer;
};

/*
 * The progress watcher itself, shared by the full-screen player (above) and layout zones
 * (ZoneRenderer.showItem). Polls every pollMs; any progress, a hold (opts.held, or the page hidden)
 * or being online resets the quiet clock. After stallMs of quiet it reports, drops the src and calls
 * opts.stalled(). It stops by itself once the clip ends, leaves the stage or is no longer current;
 * opts.done() runs whenever it stops. Returns the interval id (clearInterval stops it early).
 */
function stWatchVideoOffline(v, item, opts) {
  var lastT = Number(v.currentTime) || 0, maxRs = Number(v.readyState) || 0, maxBuf = -1, quietSince = Date.now();
  var bufferedEnd = function () {
    try { var b = v.buffered; return (b && b.length) ? b.end(b.length - 1) : 0; } catch (e) { return 0; }
  };
  var timer = setInterval(function () {
    if (v.ended || !opts.current() || !v.parentNode || !(v.src || (v.getAttribute && v.getAttribute('src')))) {
      clearInterval(timer); opts.done(); return;
    }
    var now = Date.now(), t = Number(v.currentTime) || 0, rs = Number(v.readyState) || 0, buf = bufferedEnd();
    var held = opts.held() || (typeof document !== 'undefined' && document.hidden);
    if (t !== lastT || rs > maxRs || buf > maxBuf || held || !opts.offline()) quietSince = now;
    lastT = t; if (rs > maxRs) maxRs = rs; if (buf > maxBuf) maxBuf = buf;
    if (now - quietSince < opts.stallMs) return;
    clearInterval(timer); opts.done();
    try { console.error('[media] video stalled offline (no progress for ' + Math.round((now - quietSince) / 1000)
      + 's; readyState=' + rs + ' networkState=' + v.networkState + ') ' + (item && (item.content_id || item.remote_url) || '')); } catch (e) {}
    try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) {}
    opts.stalled();
  }, opts.pollMs);
  return timer;
}

// Give a broken item ~2s then move on so the loop never wedges.
PlaylistPlayer.prototype.skipSoon = function () {
  // A campaign step that cannot play ends after the same beat, so the campaign moves on.
  if (this.items.length > 1 || this._stepDone) { this.schedule(2000); return; }
  // A1: a SINGLE-item playlist used to WEDGE on a broken item — skipSoon did nothing, so a transient
  // failure (CDN blip, brief network loss, a 404 that later resolves) left a permanent black screen
  // while the heartbeat still reported the device online. Retry the SAME item after a backoff so it
  // self-heals instead of going dark forever.
  var self = this;
  if (this.timer) clearTimeout(this.timer);
  this.timer = setTimeout(function () { self.playCurrent(); }, 5000);
};

PlaylistPlayer.prototype.fit = function (el, item) {
  // assignment may carry a fit hint; default cover (matches Android default). fit_mode is the
  // playlist item's own setting (Fit / Fill / Crop in the dashboard) — read first: this used to look
  // only at fit/scale, which the server never sends, so a per-item "Fit" did nothing full-screen here.
  var f = String(item.fit_mode || item.fit || item.scale || 'cover').toLowerCase();
  if (f === 'contain' || f === 'fit') el.className = 'contain';
  else if (f === 'fill' || f === 'stretch') el.className = 'fill';
  else el.className = 'cover';
};

// #187: decode-gated one-ahead double buffer for images (mirrors the video preloader). The stage is
// NEVER cleared to black before the new image is paint-ready: we take the warmed pre-decoded <img>
// (or decode a fresh one), and ONLY THEN clearStage()+append — a swap, never clear-then-load.
PlaylistPlayer.prototype.renderImage = function (item, single) {
  var self = this;
  var targetIdx = this.index;
  var seq = this._playSeq;
  var img = this._takePreloadImage(targetIdx);   // pre-decoded from the previous item's dwell?
  if (!img) {
    this._releasePreloadImage();                 // any warmed image is for a different index now — drop it
    img = document.createElement('img');
    this.fit(img, item);
    img.src = this.contentUrl(item);
  }
  var settled = false;
  // default/standby content is rendered from renderImage too, but it is NOT in the items list, so the
  // index-based staleness check below would always read it as stale and blank. For it, "stale" means
  // only that a newer payload replaced the fallback mid-decode.
  var isDefault = (item === self.defaultContent);
  var stale = function () {
    if (isDefault) return item !== self.defaultContent;
    // A next()/gotoIndex/playlist change mid-decode must not mount a now-stale image over the current
    // item (mirrors how renderVideo's _takePreload only fires for the still-current index).
    // stop() bumps _playSeq: a decode that finishes after the stage was handed to another renderer
    // (zones / wall zones) must not mount over it.
    // By IDENTITY, not object: every structural load() builds fresh item objects, so a reference
    // check made a still-current item look stale and the decode was dropped with no timer armed.
    // _playSeq still catches every new render and stop().
    return self._playSeq !== seq || self.itemIdentity(self.items[self.index]) !== self.itemIdentity(item);
  };
  var mount = function () {
    if (settled) return; settled = true;
    if (stale()) { try { img.src = ''; } catch (e) {} return; }
    // transition-engine: if this item carries a transition and the outgoing frame is a live image,
    // composite instead of hard-swapping. _runImageTransition owns clear+append+schedule+preload, and
    // falls back to the plain swap on any failure (never blank). Video is unaffected (AVPlay plane).
    var t = item.transition;
    if (self._glTxAbort) self._glTxAbort(); // settle any in-flight wipe first — one at a time on the shared renderer
    var from = self._texturableStageFrame(); // may snapshot an outgoing <video> -> video→image wipes
    if (t && t.effects && t.effects.length && from && self._transitionRuntimeReady()) {
      self._runImageTransition(from, img, t, item, targetIdx, single);
      return;
    }
    self.clearStage();                 // SWAP: clear only now, with the decoded image ready to paint
    self.stage.appendChild(img);
    if (!single) {
      self.schedule(self.durationMs(item));
      self.preloadImage(self.nextActiveIndex(self.index));   // warm the NEXT image while THIS one dwells (index may have been retargeted)
    }
  };
  var fail = function () {
    if (settled) return; settled = true;
    if (stale()) return;
    self.skipSoon();                   // broken URL / decode reject -> skip (A1 self-heals a single item)
  };
  img.onerror = fail;
  // Feature-detect decode() (Tizen 5.0 / SSSP6 may lack it) -> onload/complete fallback.
  if (typeof img.decode === 'function') {
    img.decode().then(mount).catch(fail);
  } else if (img.complete) {
    if (img.naturalWidth > 0) mount(); else fail();   // warmed element already loaded (ok) or errored
  } else {
    img.onload = mount;                // onerror set above routes a load error to fail
  }
};

// ---- transition-engine: GL image->image transition on the Tizen player ----
// Images only (video lives on the AVPlay hardware plane and can't be textured). Every failure path
// falls back to the plain clear+append swap, so a transition never leaves the screen blank.
PlaylistPlayer.prototype._transitionRuntimeReady = function () {
  return !!(window.TransitionRenderer && window.TransitionParams && window.__TRANSITION_SHADERS);
};
PlaylistPlayer.prototype._texturableStageImage = function () {
  var img = this.stage.querySelector('img');
  return (img && img.complete && img.naturalWidth > 0) ? img : null;
};
// Is there a paintable frame on the stage right now (img OR video)? Cheap existence check (no snapshot),
// used to decide whether a video will composite before we skip the pre-dispatch clearStage.
PlaylistPlayer.prototype._hasStageFrame = function () {
  var img = this.stage.querySelector('img');
  if (img && img.complete && img.naturalWidth > 0) return true;
  var v = this.stage.querySelector('video');
  return !!(v && v.readyState >= 2 && v.videoWidth > 0);
};
// The on-stage frame as a texturable source: the live <img>, or — so a wipe can start FROM a playing
// clip (video→image / video→video) — a snapshot canvas of the outgoing <video>'s current frame. A
// cross-origin video with no CORS taints the snapshot; that surfaces later as a texImage2D SecurityError
// in _runGlWipe and hard-cuts (never blank). Returns null if nothing on stage is paintable yet.
PlaylistPlayer.prototype._texturableStageFrame = function () {
  var img = this.stage.querySelector('img');
  if (img && img.complete && img.naturalWidth > 0) return img;
  var v = this.stage.querySelector('video');
  if (v && v.readyState >= 2 && v.videoWidth > 0 && this._videoFramesReadable(v)) {
    try {
      var w = this.stage.clientWidth || 1280, h = this.stage.clientHeight || 720;
      var mode = v.className === 'contain' ? 'contain' : (v.className === 'fill' ? 'fill' : 'cover');
      return this._fitToCanvas(v, w, h, mode);
    } catch (e) { return null; }
  }
  return null;
};
// #1240: can this runtime read a video's pixels at all? Where <video> is composited on a hardware
// plane, drawImage(video) succeeds, throws nothing and paints no picture: fully transparent on some
// runtimes (BrightSign, the web player's videoFrameIsCapturable), opaque BLACK on the Tizen 7
// emulator. The wipe then ran from or into that empty frame, and its opaque canvas sat over the video
// plane: the change showed black for the length of the wipe. A 16x16 probe:
//   - a pixel with some colour: frames arrive. Kept for the session (a property of the runtime).
//   - every pixel transparent: no frames, ever. Kept too.
//   - every pixel opaque pure black: no picture HERE. It may be a clip that really is black at this
//     instant (a fade from black), so it is not kept: this change cuts, the next one asks again.
// Unreadable: a video change keeps the outgoing frame up until the incoming clip can show, then
// cuts; image-to-image still wipes.
PlaylistPlayer.prototype._videoFramesReadable = function (v) {
  if (this._videoReadable === true || this._videoReadable === false) return this._videoReadable;
  if (!v || v.readyState < 2 || !v.videoWidth) return true;   // undecided: do not keep a guess
  var verdict = 'none';
  try {
    var probe = document.createElement('canvas');
    probe.width = 16; probe.height = 16;
    var pctx = probe.getContext('2d');
    if (pctx) {
      pctx.drawImage(v, 0, 0, 16, 16);
      try {
        var data = pctx.getImageData(0, 0, 16, 16).data;
        for (var i = 0; i < data.length; i += 4) {
          if (data[i + 3] === 0) continue;
          if (data[i] || data[i + 1] || data[i + 2]) { verdict = 'picture'; break; }
          verdict = 'black';
        }
      } catch (e) { verdict = 'picture'; }   // SecurityError: the canvas is tainted, so pixels did land
    }
  } catch (e) { verdict = 'none'; }        // the draw itself failed: nothing landed
  if (verdict === 'picture') { this._videoReadable = true; return true; }
  if (verdict === 'none') this._videoReadable = false;
  if (!this._videoUnreadableLogged) {
    this._videoUnreadableLogged = true;
    console.log('[transition] no video picture could be read (' + (verdict === 'none' ? 'transparent' : 'black') +
      ', hardware plane?): video changes cut, image-to-image still wipes');
  }
  return false;
};
PlaylistPlayer.prototype._fitMode = function (item) {
  var f = String(item.fit_mode || item.fit || item.scale || 'cover').toLowerCase();
  if (f === 'contain' || f === 'fit') return 'contain';
  if (f === 'fill' || f === 'stretch') return 'fill';
  return 'cover';
};
// draw a source image onto a stage-sized canvas honoring the item's fit mode, so the transition frames
// match the static <img>'s object-fit (no pop). Stays texturable iff the source is (else texImage2D throws).
// #1240: the wipe canvas is opaque (alpha:false), so whatever a frame leaves uncovered (the letterbox
// of a contain fit, the clear parts of a PNG) came out BLACK for the length of the wipe, while the
// stage shows the screen's background colour (#325) there before and after. `backdrop` paints that
// colour under the frame. `into`: a canvas to draw into again (the live frame of a clip coming in)
// instead of a new one per call.
PlaylistPlayer.prototype._fitToCanvas = function (src, w, h, mode, backdrop, into) {
  var c = into || document.createElement('canvas');
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  var cx = c.getContext('2d');
  if (backdrop) { cx.fillStyle = backdrop; cx.fillRect(0, 0, w, h); }
  else if (into) cx.clearRect(0, 0, w, h);
  // a <video> exposes its intrinsic size as videoWidth/Height, not naturalWidth/width — check both,
  // else the divisor is 0 and drawImage paints NaN/blank.
  var iw = src.naturalWidth || src.videoWidth || src.width, ih = src.naturalHeight || src.videoHeight || src.height;
  var dw, dh;
  if (mode === 'fill') { dw = w; dh = h; }
  else { var s = (mode === 'cover') ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih); dw = iw * s; dh = ih * s; }
  cx.drawImage(src, (w - dw) / 2, (h - dh) / 2, dw, dh);
  return c;
};
// #1240: the colour the stage shows behind content that does not fill it: #stage's (app.js
// applyBackground sets it from background_color), else the body's, else black. Read when a wipe starts.
PlaylistPlayer.prototype._wipeBackdrop = function () {
  try {
    var els = [this.stage, document.body];
    for (var i = 0; i < els.length; i++) {
      if (!els[i] || typeof getComputedStyle !== 'function') continue;
      var b = getComputedStyle(els[i]).backgroundColor;
      if (b && b !== 'transparent' && !/^rgba\(.*,\s*0\)$/.test(b)) return b;
    }
  } catch (e) {}
  return '#000';
};
// ONE persistent WebGL renderer, reused for every transition. A context per transition leaks GPU
// contexts and chokes real hardware after a few; detaching the canvas between transitions keeps the
// context alive, and only a genuine context loss forces a rebuild.
PlaylistPlayer.prototype._getGlTransition = function () {
  if (this._glTx && !this._glTx.renderer.lost) return this._glTx;
  try {
    var self = this;
    var canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%';
    var renderer = window.TransitionRenderer.createRenderer(canvas, window.TransitionParams, {
      onContextLost: function () { var a = self._glTxAbort; self._glTx = null; self._glTxAbort = null; if (a) a(); },
    });
    this._glTx = { canvas: canvas, renderer: renderer };
    return this._glTx;
  } catch (e) { this._glTx = null; return null; }
};
// Shared GL-wipe core for EVERY Tizen transition — image OR (landscape) video target. Renders
// `fromFrame` (img|video|canvas) -> `toTex` on the persistent canvas; on completion (rAF p>=1, the
// deadline, or context loss) it detaches the canvas (Tizen keeps the context alive by detaching, not
// hiding) and calls mount(), which swaps in the real incoming element (img, or video+play) and owns its
// schedule/preload. onStart() runs once the wipe is committed (the image path schedules its dwell there
// for overlap timing; video advances on 'ended'). Any setup failure / missing runtime / tainted source
// calls hardCut() — never a blank stage. dwellMs bounds the wipe so it can't outlast an image's dwell.
//
// live (#1240): the incoming <video>, PLAYING (muted, off the page). Its current frame replaces the
// `to` texture on every wipe frame, so the clip coming in moves through the wipe instead of standing
// still on its first frame for the whole wipe and only then starting. A frame that takes too long to
// copy (a weak GPU) pauses the clip where it is and the rest of the wipe holds that frame, which is
// the old behaviour from there on.
PlaylistPlayer.prototype._runGlWipe = function (fromFrame, toTex, t, item, dwellMs, onStart, mount, hardCut, live) {
  var self = this, stage = this.stage;
  var effect = t.effects[Math.floor(Math.random() * t.effects.length)];   // vary among the chosen effects
  var src = effect && window.__TRANSITION_SHADERS[effect.shader];
  var gl = src ? this._getGlTransition() : null;
  if (!gl) { hardCut(); return; }                            // no shader / no WebGL -> hard cut
  var canvas = gl.canvas, renderer = gl.renderer;
  var mode = this._fitMode(item);
  var w = stage.clientWidth || 1280, h = stage.clientHeight || 720;
  var raf = 0, startTs = 0, done = false, deadline = 0, liveCanvas = null;
  var backdrop = this._wipeBackdrop();
  var stopLive = function () {
    if (!live) return;
    try { live.pause(); } catch (e) {}                       // hold the clip on the frame the wipe shows
    live = null;
  };
  var refreshLive = function () {
    if (!live || live.readyState < 2 || !live.videoWidth) return;
    var t0 = Date.now();
    try {
      liveCanvas = self._fitToCanvas(live, w, h, mode, backdrop, liveCanvas);
      renderer.setTo(liveCanvas);
    } catch (e) { stopLive(); return; }
    if (Date.now() - t0 > 30) stopLive();                    // too slow here: the rest of the wipe holds this frame
  };
  var finish = function () {
    if (done) return; done = true;
    live = null;
    if (raf) cancelAnimationFrame(raf);
    if (deadline) clearTimeout(deadline);
    if (self._glTxAbort === finish) self._glTxAbort = null;
    try { if (canvas.parentNode) canvas.parentNode.removeChild(canvas); } catch (e) {} // detach, keep context
    mount();                                                  // swap in the incoming element + own its schedule/preload
  };
  try {
    renderer.resize(w, h);                                    // size the persistent canvas to the stage
    renderer.setFrom(self._fitToCanvas(fromFrame, w, h, mode, backdrop)); // throws (SecurityError) on a tainted source
    renderer.setTo(self._fitToCanvas(toTex, w, h, mode, backdrop));
    renderer.setShader(src);                                  // throws on a bad shader
    renderer.render(0, effect.params);
  } catch (e) { try { if (canvas.parentNode) canvas.parentNode.removeChild(canvas); } catch (x) {} hardCut(); return; }
  self._glTxAbort = finish;                                   // context lost mid-transition -> finish (hard cut)
  stage.appendChild(canvas);                                  // over the outgoing frame, both live
  onStart();                                                  // OVERLAP: image dwell starts now (video: no-op)
  var durMs = Math.min(t.durationMs, Math.max(150, dwellMs - 100));
  // safety net: mount the target from a timer too, not only rAF — survives rAF throttling/freeze
  deadline = setTimeout(finish, durMs + 80);
  var frame = function (ts) {
    if (done) return;
    if (renderer.lost) { finish(); return; }
    if (!startTs) startTs = ts;
    var p = Math.min(1, (ts - startTs) / durMs);
    refreshLive();
    if (!renderer.render(p, effect.params)) { finish(); return; }
    if (p >= 1) { finish(); return; }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
};
// Image target: wipe fromImg -> toImg, then swap in the plain <img>. Dwell is scheduled at wipe START
// (overlap timing); the mount just swaps the frame (no re-schedule). hardCut = the plain swap.
PlaylistPlayer.prototype._runImageTransition = function (fromImg, toImg, t, item, targetIdx, single) {
  var self = this, stage = this.stage;
  var dwellMs = this.durationMs(item);
  var swapPlain = function () {                               // plain hard-cut swap (schedules the dwell)
    self.clearStage(); stage.appendChild(toImg);
    if (!single) { self.schedule(self.durationMs(item)); self.preloadImage(self.nextActiveIndex(self.index)); }
  };
  this._runGlWipe(fromImg, toImg, t, item, dwellMs,
    function () { if (!single) self.schedule(dwellMs); },     // onStart: schedule the dwell for overlap
    function () {                                             // mount: swap in the image (dwell already scheduled)
      self.clearStage(); stage.appendChild(toImg);
      if (!single) self.preloadImage(self.nextActiveIndex(self.index));
    },
    swapPlain);                                               // hardCut
};
// Landscape VIDEO target (image→video / video→video): warm-play the incoming clip MUTED offscreen until
// its first frame is PRESENTED (a just-'loadeddata' <video> won't reliably drawImage), snapshot that
// frame as the wipe's `to`, run the wipe with the clip still playing (#1240: the wipe redraws its
// current frame, see _runGlWipe `live`), then swap in the real <video> where it has got to. Every failure path hard-cuts to a plain video mount. Only reached for landscape (portrait
// video rides the AVPlay hardware plane, which can't be textured — always a hard cut there).
PlaylistPlayer.prototype.renderVideoBuffered = function (item, single) {
  var self = this, stage = this.stage;
  var from = this._texturableStageFrame();   // capture the outgoing frame NOW (playCurrent skipped clearStage)
  var t = item.transition;
  // The warm-play (first-frame wait + wipe) is async; if the current item changes mid-window (playlist
  // push / advance), a stale clip must NOT clear the stage + mount over the newer content. Mirrors the
  // stale() guard renderImage already uses.
  var seq = this._playSeq;
  // By IDENTITY, not object (see renderImage's stale): a playlist update that keeps this item builds
  // a fresh object for it, and a reference check abandoned the warming clip with nothing armed.
  var stale = function () { return self._playSeq !== seq || self.itemIdentity(self.items[self.index]) !== self.itemIdentity(item); };
  var abandon = function () { try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) {} };
  var v = document.createElement('video');
  this.fit(v, item);
  v.muted = true; v.setAttribute('playsinline', '');         // warm-play MUST be muted (autoplay policy)
  v.loop = single;                                           // single item loops; multi advances on end
  v.style.cssText = '';
  var done = false, watchdog = null;
  var mountVideo = function () {                             // full clear + append + resume from the snapshot frame
    if (stale()) { abandon(); return; }                     // a newer item took over during the wipe — don't clobber it
    self.clearStage();
    self.currentVideoEl = v;                                 // wall/group drift-correct this (only after clearStage)
    stage.appendChild(v);
    // A playlist that grew during the warm-up already released this solo clip (_releaseSoloHold
    // ran before the element existed): it plays one pass and advances instead of looping.
    if (single && self._soloReleased) v.loop = false;
    v.onended = function () { if (!single || self._soloReleased) self.advance(); };
    v.onerror = function () { self.skipSoon(); };
    var p = v.play(); if (p && p.catch) p.catch(function () {});
    // The clip warmed MUTED; mounted, it takes the item's mute and the screen's volume, as the plain
    // path does. A clip still playing from the live wipe fires no 'play' here, so app.js's volume
    // listener never sees it either.
    self._applyClipAudio(v, item);
    self._armVideoStallGuard(v, item);                       // QA devices-p5-3: an unreachable clip offline
    if (!single || self._soloReleased) {
      if ((item.mime_type || '') === 'video/hls') {
        // Live HLS never ends: duration_sec is its dwell, 0 stays on the channel (renderVideo's rule).
        if (Number(item.duration_sec) > 0) self.schedule(self.durationMs(item));
      } else {
        var secs = Number(item.content_duration || item.duration_sec) || self.DEFAULT_DURATION;
        self.schedule((secs + 5) * 1000);                    // safety net if 'ended' never fires
      }
    }
  };
  var onFirstFrame = function () {
    if (done) return; done = true;
    if (watchdog) clearTimeout(watchdog);
    if (stale()) { abandon(); return; }                     // superseded before the wipe even started
    var w = stage.clientWidth || 1280, h = stage.clientHeight || 720;
    var to = null;
    if (v.readyState >= 2 && v.videoWidth > 0 && self._videoFramesReadable(v)) { try { to = self._fitToCanvas(v, w, h, self._fitMode(item)); } catch (e) { to = null; } }
    if (from && to && t && t.effects && t.effects.length && self._transitionRuntimeReady()) {
      // #1240: the clip keeps playing (muted) through the wipe, which draws its current frame each
      // time, so it does not stand still on its first frame for the whole wipe. Not a clip that
      // would end before the wipe does (its 'ended' is not wired until mountVideo): that one is held
      // on its first frame, as before.
      var left = (v.duration || 0) - (v.currentTime || 0);
      var keepPlaying = !isFinite(v.duration) || left > (t.durationMs + 500) / 1000;
      if (!keepPlaying) { try { v.pause(); } catch (e) {} }  // hold at the snapshot frame; mountVideo resumes here
      self._runGlWipe(from, to, t, item, t.durationMs + 200, function () {}, mountVideo, mountVideo, keepPlaying ? v : null);
    } else {
      try { v.pause(); } catch (e) {}                        // no wipe: mountVideo resumes from this frame
      mountVideo();
    }
  };
  var armFrame = function () {
    // #1240: the Tizen 7 runtime never calls requestVideoFrameCallback for a <video> that is not in
    // the page, so the change waited for the 800 ms watchdog. A timer backs it up (onFirstFrame runs once).
    if ('requestVideoFrameCallback' in v) { v.requestVideoFrameCallback(function () { onFirstFrame(); }); setTimeout(onFirstFrame, 300); }
    else setTimeout(onFirstFrame, 150);
  };
  v.addEventListener('loadeddata', function () { var p = v.play(); if (p && p.then) p.then(armFrame).catch(armFrame); else armFrame(); }, { once: true });
  v.addEventListener('error', function () { if (done) return; done = true; if (watchdog) clearTimeout(watchdog); self.skipSoon(); });
  watchdog = setTimeout(function () { if (done) return; done = true; if (stale()) { abandon(); return; } mountVideo(); }, 800); // cold/slow clip -> hard cut
  v.src = this.contentUrl(item);
  v.load();
};
// The item's mute (#129) and the screen's media volume, on a clip that warmed muted. Mute is applied
// once the clip plays (a reused or warmed clip may already be playing: then at once), so autoplay is
// never refused; a wall follower stays silent. The volume is app.js's media level
// (window.__stChimeMediaVolume: null when the TV's own volume took it, or when none was set).
PlaylistPlayer.prototype._applyClipAudio = function (v, item) {
  var self = this;
  var apply = function () {
    try { v.muted = self.wallFollower ? true : !!(item && item.muted); } catch (e) {}
    var mv = null;
    try { mv = typeof window.__stChimeMediaVolume === 'function' ? window.__stChimeMediaVolume() : null; } catch (e) {}
    if (typeof mv === 'number' && isFinite(mv)) { try { v.volume = Math.max(0, Math.min(1, mv)); } catch (e) {} }
  };
  v.addEventListener('playing', apply, { once: true });
  if (!v.paused && v.readyState >= 2) apply();
};
// A landscape video will composite into the wipe iff it carries a transition, the runtime is ready, and
// there's a texturable frame on stage. Portrait/flipped video uses the AVPlay hardware plane (untexturable)
// -> never composites. playCurrent uses this to skip the pre-dispatch clearStage (keep the outgoing frame);
// renderVideo uses it to route here. Both are synchronous with an unchanged stage, so they always agree.
PlaylistPlayer.prototype._videoWillComposite = function (item) {
  var mime = item.mime_type || '';
  if (mime.indexOf('video/') !== 0) return false;
  if (this.orientation === 'portrait' || this.orientation === 'portrait-flipped') return false;
  if (this._useLegacyAv() && mime !== 'video/hls') return false;
  var t = item.transition;
  if (!(t && t.effects && t.effects.length)) return false;
  if (!this._transitionRuntimeReady()) return false;
  if (!this._hasStageFrame()) return false;
  // #1240: an outgoing clip whose picture cannot be read (a hardware plane) cannot be wiped from, and
  // warming the incoming clip off the page there took the plane: the screen went black for the 800 ms
  // watchdog while the clip played unseen, and it came in half a second late. Such a change takes the
  // plain path, as a change without a transition does.
  var v = this.stage.querySelector('img') ? null : this.stage.querySelector('video');
  return !v || this._videoFramesReadable(v);
};

PlaylistPlayer.prototype.setOrientation = function (o) { this.orientation = o || 'landscape'; };
PlaylistPlayer.prototype.avAvailable = function () { return !!(window.webapis && webapis.avplay); };
PlaylistPlayer.prototype._useLegacyAv = function () {
  var inWall = this.wallActive() || !!(this.stage && this.stage.classList && this.stage.classList.contains('wall-mode'));
  return this._isLegacyTizen() && this.avAvailable() && !this.wallFollower && !this.scheduleDriven && !inWall;
};
PlaylistPlayer.prototype._isLegacyTizen = function () {
  if (this._legacyTizen !== undefined) return this._legacyTizen;
  try {
    var v = window.tizen && tizen.systeminfo && tizen.systeminfo.getCapability('http://tizen.org/feature/platform.version');
    this._legacyTizen = !!(v && parseFloat(v) < 5);
  } catch (e) { this._legacyTizen = false; }
  return this._legacyTizen;
};

// #170: on Tizen the HTML5 <video> is composited on a hardware plane that ignores CSS rotate,
// so portrait/portrait-flipped orientation blacks the video out. AVPlay's setDisplayRotation
// rotates the hardware plane itself. We also use it on Tizen < 5.0 (Chromium 56) for solo
// fullscreen landscape playback, where HTML5 <video> stutters on Blink's pipeline.
PlaylistPlayer.prototype.renderVideoAv = function (item, single, noRotate) {
  var self = this;
  var url = this.contentUrl(item);
  if (!url) { this.skipSoon(); return; }
  var rotMap = {
    'portrait': 'PLAYER_DISPLAY_ROTATION_90',
    'portrait-flipped': 'PLAYER_DISPLAY_ROTATION_270',
    'landscape-flipped': 'PLAYER_DISPLAY_ROTATION_180'
  };
  var rot = noRotate ? 'PLAYER_DISPLAY_ROTATION_NONE' : (rotMap[this.orientation] || 'PLAYER_DISPLAY_ROTATION_NONE');
  this._avNoRotate = !!noRotate;
  var dispMethod = this._fitMode(item) === 'fill' ? 'PLAYER_DISPLAY_MODE_FULL_SCREEN' : 'PLAYER_DISPLAY_MODE_LETTER_BOX';
  var obj = document.getElementById('avPlayer');
  var w = window.innerWidth || (window.screen && screen.width) || 1920;
  var h = window.innerHeight || (window.screen && screen.height) || 1080;
  var seq = this._playSeq;
  // currentVideoEl stays null: wall/group-sync per-frame drift needs an HTML5 element;
  // solo fullscreen / portrait signage uses AVPlay hardware decode directly.
  this.currentVideoEl = null;
  // tizen-portrait-mute: the item's mute (#129). AVPlay has none of its own, so it is the TV's mute,
  // on only while this muted clip plays; avStop (every way out of AVPlay) puts it back. Set before
  // open so a muted clip never makes a sound. A wall follower is silent, as on the other paths.
  this._setAvMute(this.wallFollower ? true : !!item.muted);
  try { webapis.avplay.close(); } catch (e) {}            // reset any prior session
  try {
    webapis.avplay.open(url);
    if (obj) obj.style.display = 'block';
    webapis.avplay.setDisplayRect(0, 0, w, h);
    try { webapis.avplay.setDisplayMethod(dispMethod); } catch (e) {}
    if (rot !== 'PLAYER_DISPLAY_ROTATION_NONE') webapis.avplay.setDisplayRotation(rot);
    else { try { webapis.avplay.setDisplayRotation(rot); } catch (e) {} }
    webapis.avplay.setListener({
      onstreamcompleted: function () {
        if (seq !== self._playSeq) return;
        if (single && !self._soloReleased) { try { webapis.avplay.seekTo(0); webapis.avplay.play(); } catch (e) { self.avStop(); self.skipSoon(); } }
        else { self.advance(); }
      },
      onerror: function (err) {
        try { console.warn('[avplay] onerror:', err); } catch (e) {}
        if (seq === self._playSeq) self.avFallback(item);
      }
    });
    this.avActive = true;
    webapis.avplay.prepareAsync(
      function () {
        if (seq !== self._playSeq) return;
        try { webapis.avplay.play(); } catch (e) {
          try { console.warn('[avplay] play error:', e && e.message ? e.message : e); } catch (x) {}
          self.avFallback(item);
        }
      },
      function (err) {
        try { console.warn('[avplay] prepareAsync error:', err); } catch (e) {}
        if (seq === self._playSeq) self.avFallback(item);
      }
    );
    // Safety net (mirrors the <video> path): advance after the known duration if
    // onstreamcompleted never fires.
    if (!single) {
      var secs = Number(item.content_duration || item.duration_sec) || this.DEFAULT_DURATION;
      this.schedule((secs + 5) * 1000);
    }
  } catch (e) {
    try { console.warn('[avplay] open/setup error:', e && e.message ? e.message : e); } catch (x) {}
    this.avFallback(item);
  }
};

// Multitasking (Samsung certification CO-MT-01: "when the application resumes, media playback
// resumes in the same state"). When the app is hidden (Smart Hub, another app, source change) the
// platform pauses every <video> and the AVPlay session and, with background-support off, freezes
// our JS. Nothing here ever restarted anything on resume, so a single looping video came back as
// a frozen frame for good — the exact test a Samsung QA tester runs. Multi-item playlists only
// recovered because the advance timer happened to fire.
//
// suspend(): note what was playing and pause it (AVPlay: suspend(), which Samsung's multitasking
// guide requires — the platform does not do it for us). resume(): AVPlay restore(), else play()
// every element we paused; anything that cannot be resumed (ended, play() rejected) is re-mounted
// via onReplay, which the app maps to playCurrent() or a zone re-render, whichever owns the stage.
PlaylistPlayer.prototype.suspend = function () {
  this._suspended = true;
  if (this.avActive) { try { webapis.avplay.suspend(); } catch (e) {} }
  // The TV's mute is the whole TV's: an app or an input the viewer switches to must not come up
  // muted by our clip. Put back while hidden, turned on again on show.
  this._avMuteOnResume = this._avMuted;
  this._restoreAvMute();
  var media = this._mediaEls();
  for (var i = 0; i < media.length; i++) {
    var m = media[i];
    try { if (!m.paused && !m.ended) { m.__stWasPlaying = true; m.pause(); } } catch (e) {}
  }
  if (this._bedEl) { try { if (!this._bedEl.paused) { this._bedEl.__stWasPlaying = true; this._bedEl.pause(); } } catch (e) {} }
};

PlaylistPlayer.prototype.resume = function (onReplay) {
  if (!this._suspended) return;
  this._suspended = false;
  var replay = false;
  if (this.avActive) {
    try { webapis.avplay.restore(); } catch (e) { replay = true; }
    if (this._avMuteOnResume) this._setAvMute(true);
  }
  this._avMuteOnResume = false;
  var list = this._mediaEls();
  if (this._bedEl) list.push(this._bedEl);
  for (var i = 0; i < list.length; i++) {
    var m = list[i];
    if (!m.__stWasPlaying) continue;
    delete m.__stWasPlaying;
    if (m.ended) { replay = true; continue; }
    try {
      var p = m.play();
      if (p && typeof p.catch === 'function') p.catch(function () { if (onReplay) onReplay(); });
    } catch (e) { replay = true; }
  }
  if (replay && onReplay) onReplay();
};

// AVPlay missing/failed on this device -> honest note (never a silent black), then move on.
// 3.0: the note says what is actually true — a tall video's TV-friendly copy is being prepared (it
// will play by itself, the payload remounts it), the server cannot make one (no ffmpeg), or none is
// available — and the wide-video case names the real "already rotated" switch.
PlaylistPlayer.prototype.avFallback = function (item) {
  var noRotate = !!this._avNoRotate;
  this.avStop();
  var single = !this._stepDone && (this.wallFollower || (this.items.length === 1 && !this.anyScheduled()));
  // If AVPlay failed on a pre-rotated/flat portrait copy, fall back to the unrotated <video> layer.
  if (noRotate) { this._renderVideoFlatHtml5(item, single); return; }
  // On landscape Tizen 4.0, fall back to HTML5 <video> if AVPlay fails, unless the clip is a tall
  // video still waiting on its server copy.
  var isLandscape = this.orientation !== 'portrait' && this.orientation !== 'portrait-flipped';
  if (isLandscape && !(item && item.video_variant_state === 'preparing')) {
    this._renderVideoHtml5(item, single);
    return;
  }
  var key = typeof StVideoPlan !== 'undefined' ? StVideoPlan.noteKey(item) : 'portrait_video_unsupported';
  this.stage.innerHTML =
    '<div class="card" style="position:relative"><h1>ScreenTinker</h1>' +
    '<p class="sub">' + tzt(key) + '</p></div>';
  // Don't wedge on a single looping item; re-check after a beat (or the item's duration).
  this.schedule(Math.max(this.durationMs(item), 30000));
};

PlaylistPlayer.prototype.avStop = function () {
  this._restoreAvMute();   // the TV mute the AVPlay paths set for a muted item (tv2-4, portrait)
  if (!this.avActive) return;
  try { webapis.avplay.stop(); } catch (e) {}
  try { webapis.avplay.close(); } catch (e) {}
  var obj = document.getElementById('avPlayer');
  if (obj) obj.style.display = 'none';
  this._avNoRotate = false;
  this.avActive = false;
};

/*
 * QA tv2-4: this wall panel's slice of a landscape video through AVPlay: setDisplayRect where the
 * slice is visible, setVideoRoi for the part of the frame that belongs there (js/wall-video-crop.js
 * says why and when). A hard cut, like the other AVPlay path. currentVideoEl is a small adapter over
 * AVPlay, so the wall relay still reads (leader) and corrects (follower) the position: a seek when
 * it drifts more than 0.3 s; AVPlay has no fine rate nudge. Any failure turns the path off for this
 * session and plays the item on the normal <video> path. ⚠️ Needs a check on a real panel.
 */
PlaylistPlayer.prototype.renderVideoWallCrop = function (item, single) {
  var self = this;
  var url = this.contentUrl(item);
  if (!url) { this.skipSoon(); return; }
  var C = window.StWallVideoCrop, c = this.wallCrop;
  var r = C.displayRect(c.dest), roi = c.roi;
  this.clearStage();   // playCurrent may have kept the outgoing frame for a wipe this path does not do
  var av = webapis.avplay;
  var seq = this._playSeq;
  var failed = false;
  var fail = function (why) {
    if (failed || seq !== self._playSeq) return;
    failed = true;
    try { console.warn('[wall] AVPlay crop failed (' + why + '), using <video> from now on'); } catch (e) {}
    self._wallCropOff = true;
    self.avStop();
    self._restoreAvMute();
    self.renderVideo(item, single);
  };
  var adapter = {
    loop: !!single, onended: null, paused: false, volume: 1, _muted: true, playbackRate: 1,
    play: function () { try { av.play(); adapter.paused = false; } catch (e) {} },
    pause: function () { try { av.pause(); adapter.paused = true; } catch (e) {} }
  };
  try {
    Object.defineProperty(adapter, 'currentTime', {
      get: function () { try { return (Number(av.getCurrentTime()) || 0) / 1000; } catch (e) { return 0; } },
      set: function (sec) { try { av.seekTo(Math.max(0, Math.round(Number(sec) * 1000))); } catch (e) {} }
    });
    Object.defineProperty(adapter, 'duration', {
      get: function () { try { var d = Number(av.getDuration()) / 1000; return d > 0 ? d : NaN; } catch (e) { return NaN; } }
    });
    // Muting is the TV's own audio (AVPlay has none of its own). A follower is always silent.
    Object.defineProperty(adapter, 'muted', {
      get: function () { return adapter._muted; },
      set: function (m) { adapter._muted = self.wallFollower ? true : !!m; self._setAvMute(adapter._muted); }
    });
  } catch (e) { fail('adapter'); return; }
  try { av.close(); } catch (e) {}
  try {
    av.open(url);
    var obj = document.getElementById('avPlayer');
    if (obj) obj.style.display = 'block';
    av.setDisplayRect(r.x, r.y, r.w, r.h);
    try { av.setDisplayMethod('PLAYER_DISPLAY_MODE_FULL_SCREEN'); } catch (e) {}   // fill, as object-fit: fill in wall mode
    av.setListener({
      onstreamcompleted: function () {
        if (seq !== self._playSeq) return;
        if (adapter.loop) { try { av.seekTo(0); av.play(); } catch (e) { fail('loop'); } }
        else if (typeof adapter.onended === 'function') adapter.onended();
        else self.advance();
      },
      onerror: function () { fail('error'); }
    });
    this.avActive = true;
    this.currentVideoEl = adapter;
    av.prepareAsync(function () {
      if (seq !== self._playSeq) return;
      // setVideoRoi is allowed from READY: after prepare, before play.
      try { av.setVideoRoi(roi.x, roi.y, roi.w, roi.h); } catch (e) { fail('roi'); return; }
      try { av.play(); } catch (e) { fail('play'); return; }
      adapter.muted = !!item.muted;   // the follower rule is in the setter
    }, function () { fail('prepare'); });
  } catch (e) { fail('open'); return; }
  if (!single) {
    adapter.onended = function () { self.advance(); };
    var secs = Number(item.content_duration || item.duration_sec) || this.DEFAULT_DURATION;
    this.schedule((secs + 5) * 1000);                        // safety net if 'ended' never fires
  }
};
// The TV's own mute for an AVPlay item (the wall crop and portrait paths); put back on leaving it,
// and only if this player turned it on: a TV the viewer had muted already stays muted. A note in
// localStorage says the mute is ours, so a run that dies with it on is undone on the next start.
var ST_AV_MUTE_KEY = 'st_av_tv_muted';
PlaylistPlayer.prototype._setAvMute = function (m) {
  try {
    var ac = window.tizen && tizen.tvaudiocontrol;
    if (!ac || typeof ac.setMute !== 'function') return;
    if (m && !this._avMuted) {
      var already = false;
      try { already = typeof ac.isMute === 'function' && !!ac.isMute(); } catch (e) {}
      if (already) return;   // the viewer's mute, not ours: never undone here
      ac.setMute(true); this._avMuted = true;
      try { localStorage.setItem(ST_AV_MUTE_KEY, '1'); } catch (e) {}
    } else if (!m && this._avMuted) {
      this._avMuted = false;
      try { localStorage.removeItem(ST_AV_MUTE_KEY); } catch (e) {}
      ac.setMute(false);
    }
  } catch (e) {}
};
PlaylistPlayer.prototype._restoreAvMute = function () { if (this._avMuted) this._setAvMute(false); };
PlaylistPlayer.prototype._recoverAvMute = function () {
  try {
    if (localStorage.getItem(ST_AV_MUTE_KEY) !== '1') return;
    localStorage.removeItem(ST_AV_MUTE_KEY);
    var ac = window.tizen && tizen.tvaudiocontrol;
    if (ac && typeof ac.setMute === 'function') ac.setMute(false);
  } catch (e) {}
};

// 3.0 TV-safe video: an already-turned video in the unrotated layer (see _flatLayer). A hard cut —
// like the AVPlay path, nothing here composites into a transition — and the same end/advance rules
// as the <video> path below.
PlaylistPlayer.prototype.renderVideoFlat = function (item, single) {
  if (this._useLegacyAv()) {
    return this.renderVideoAv(item, single, true);
  }
  return this._renderVideoFlatHtml5(item, single);
};

PlaylistPlayer.prototype._renderVideoFlatHtml5 = function (item, single) {
  var self = this;
  var url = this.contentUrl(item);
  if (!url) { this.skipSoon(); return; }
  var layer = this._flatLayer();
  this._clearFlat();
  var v = document.createElement('video');
  this.currentVideoEl = v;
  this.fit(v, item);
  v.autoplay = true; v.muted = true; v.setAttribute('playsinline', '');
  v.loop = single;
  v.onended = function () { if (!single) self.advance(); };
  v.onerror = function () { self.skipSoon(); };
  v.src = url;
  layer.appendChild(v);
  layer.style.display = 'block';
  var p = v.play(); if (p && p.catch) p.catch(function () {});
  var applyMute = function () { try { v.muted = self.wallFollower ? true : !!item.muted; } catch (e) {} };
  v.addEventListener('playing', applyMute, { once: true });
  if (!single) {
    var secs = Number(item.content_duration || item.duration_sec) || this.DEFAULT_DURATION;
    this.schedule((secs + 5) * 1000);                        // safety net if 'ended' never fires
  }
};

/*
 * An audio item full screen (see stIsAudio): the "now playing" card plus a 1px media element with
 * the plain-<video> rules of renderVideo below. Every orientation takes this path: the card is in
 * #stage, which CSS rotates for portrait, and an audio-only element has no hardware plane to black
 * out, so StVideoPlan / AVPlay / the flat layer never apply. A hard cut: there is no frame to
 * composite a transition from or into.
 */
PlaylistPlayer.prototype.renderAudio = function (item, single) {
  var self = this;
  var url = this.contentUrl(item);
  if (!url) { this.skipSoon(); return; }
  this.stage.appendChild(stAudioCard(item));
  var v = document.createElement('video');
  this.currentVideoEl = v; // live mute, volume keys, wall leader position / follower drift-correct
  v.autoplay = true; v.muted = true; v.setAttribute('playsinline', ''); v.preload = 'auto';
  v.loop = single; // single item loops; multi advances on end
  v.onended = function () { if (!single) self.advance(); };
  v.onerror = function () { self.skipSoon(); };
  v.style.cssText = ST_AUDIO_EL_CSS;
  v.src = url;
  this.stage.appendChild(v);
  var p = v.play(); if (p && p.catch) p.catch(function () {});
  // Same mute rule as a clip (#129): warm muted, then the item's flag; a wall follower stays silent.
  var applyMute = function () { try { v.muted = self.wallFollower ? true : !!item.muted; } catch (e) {} };
  v.addEventListener('playing', applyMute, { once: true });
  if (!single) {
    var secs = Number(item.content_duration || item.duration_sec) || this.DEFAULT_DURATION;
    this.schedule((secs + 5) * 1000);                        // safety net if 'ended' never fires
  }
};

PlaylistPlayer.prototype.renderVideo = function (item, single) {
  // 3.0 TV-safe video (js/video-plan.js): a portrait screen plays an already-turned file — the
  // server's copy of a tall video, or an original marked pre-rotated — unrotated, full-screen.
  var plan = typeof StVideoPlan !== 'undefined' ? StVideoPlan.plan(item, this.orientation, this.avAvailable()) : null;
  if (plan && plan.mode === 'flat') return this.renderVideoFlat(item, single);
  if (plan && plan.mode === 'note') return this.avFallback(item);
  // #170: portrait/flipped video must rotate the Tizen HARDWARE video plane, which a CSS transform
  // on #stage can't do (black screen). Route it through AVPlay; landscape stays on <video>.
  if ((this.orientation === 'portrait' || this.orientation === 'portrait-flipped') && this.avAvailable()) {
    return this.renderVideoAv(item, single);
  }
  // QA tv2-4: a wall panel on Tizen 7+ crops its video slice at the source (js/wall-video-crop.js);
  // the hardware plane would otherwise show the whole frame in the panel. Not live HLS (its dwell
  // rules live in the <video> path below), and never again this session once it has failed.
  if (this.wallCrop && !this._wallCropOff && (item.mime_type || '') !== 'video/hls' && this.avAvailable()) {
    return this.renderVideoWallCrop(item, single);
  }
  // Landscape: if this video has a transition and there's a texturable outgoing frame, wipe INTO it
  // (image→video / video→video). playCurrent skipped the pre-dispatch clearStage for exactly this case,
  // so the outgoing frame is still on stage to capture. Plain videos fall through to the proven path.
  if (this._videoWillComposite(item)) { return this.renderVideoBuffered(item, single); }
  // Tizen < 5.0 (QM32R-AN / Chromium 56): use AVPlay hardware decoder for solo fullscreen
  // videos (not wall/group-sync, not HLS) instead of HTML5 <video>.
  if (this._useLegacyAv() && (item.mime_type || '') !== 'video/hls') {
    return this.renderVideoAv(item, single);
  }
  return this._renderVideoHtml5(item, single);
};

PlaylistPlayer.prototype._renderVideoHtml5 = function (item, single) {
  var self = this;
  // A live HLS channel (video/hls + remote_url .m3u8) is a plain <video> whose src is the stream URL
  // — shaped exactly like a remote MP4 — but it NEVER ends, so its duration_sec is DWELL (how long to
  // hold the channel), not clip length. See the advance block at the end of this function.
  var isHls = (item.mime_type || '') === 'video/hls';
  // Double buffer: reuse the pre-buffered element for this index if warmed (no black hold); its src
  // is already set + buffering, so playback starts near-instantly.
  var pre = this._takePreload(this.index);
  var v = pre || document.createElement('video');
  this.currentVideoEl = v; // wall: leader reads currentTime; follower drift-corrects this
  this.fit(v, item);
  v.autoplay = true; v.muted = true; v.setAttribute('playsinline', ''); // warm muted so autoplay is guaranteed
  v.loop = single; // single item loops; multi advances on end
  v.onended = function () { if (!single) self.advance(); };
  v.onerror = function () { self.skipSoon(); };
  if (!pre) v.src = this.contentUrl(item);
  v.style.cssText = ''; // clear the offscreen-hide style if reused
  this.stage.appendChild(v);
  var p = v.play(); if (p && p.catch) p.catch(function () {});
  this._armVideoStallGuard(v, item);   // QA devices-p5-3: skip a clip that cannot load while offline
  // Audio parity (#129): honor per-item mute. Warm-play stays muted so autoplay can't be blocked,
  // then apply the real state once playing (Tizen is a privileged app, so unmuted playback is fine).
  // Wall followers stay muted — only the audio leader is unmuted by the dashboard/remote.
  this._applyClipAudio(v, item);   // a reused preload may already be playing: then at once
  // Advance timing splits by whether the clip ENDS:
  //  - normal uploaded/remote video: 'ended' advances; the timer is only a safety net (duration + buf).
  //  - live HLS (video/hls): the stream never ends, so 'ended' never fires. duration_sec is DWELL:
  //      dwell > 0      -> arm the finite advance timer for the dwell (durationMs), like an image.
  //      dwell 0/absent -> arm NO timer: stay on the channel (never spin). It leaves only when the
  //                        ~60s schedule re-check (app.js register -> device:playlist-update -> load)
  //                        finds it ineligible, or the playlist is otherwise advanced.
  if (!single) {
    if (isHls) {
      if (Number(item.duration_sec) > 0) this.schedule(this.durationMs(item));
    } else {
      var secs = Number(item.content_duration || item.duration_sec) || this.DEFAULT_DURATION; // B3: numeric
      this.schedule((secs + 5) * 1000);
    }
  }
};

// Flip an already-playing YouTube embed without reloading it. The IFrame API accepts commands by
// postMessage when enablejsapi=1, which is the only handle on a cross-origin iframe — setting
// `muted` on the element reaches nothing, which is why the toggle appeared to do nothing here.
PlaylistPlayer.prototype.setYouTubeMuted = function (muted) {
  try {
    var f = document.querySelector('iframe[src*="youtube.com/embed"]');
    if (!f || !f.contentWindow) return false;
    f.contentWindow.postMessage(JSON.stringify({
      event: 'command', func: muted ? 'mute' : 'unMute', args: []
    }), 'https://www.youtube.com');
    return true;
  } catch (e) { return false; }
};

PlaylistPlayer.prototype.renderYouTube = function (item, single) {
  var id = this.youtubeId(item.remote_url);
  if (!id) { this.skipSoon(); return; }
  var vertical = /st_aspect=vertical/.test(item.remote_url || '');
  // Audio parity (#129) — this URL hardcoded `mute=1`, so YouTube on Tizen was permanently silent:
  // the per-item mute flag was never consulted and nothing could ever unmute it. Same feature as
  // the `<video>` path a few lines up, which honoured the flag correctly.
  //
  // The rule is the one in server/lib/media-mute.js, mirrored rather than imported because this
  // file ships inside the .wgt: a wall follower is always silent (one wall, one audio source),
  // otherwise the item's flag decides. Tizen is a privileged app with no autoplay-gesture
  // requirement, so there is no user-gesture term here.
  var muted = this.wallFollower ? true : !!item.muted;
  // enablejsapi lets a live mute toggle reach the embed by postMessage without reloading it —
  // reloading would restart the video from zero every time an operator touched the control.
  //
  // #624 play to end: no loop, and the embed's own length/ENDED reports move the playlist on
  // (js/play-to-end.js). The item's duration is only the fallback until the length arrives.
  var P = typeof StPlayToEnd !== 'undefined' ? StPlayToEnd : null;
  var toEnd = !single && !!P && P.applies(item, this.wallFollower || this.scheduleDriven || this.wallActive(), this.items.length);
  var loop = P ? P.loopParams(id, toEnd) : '&loop=1&playlist=' + id;
  var src = 'https://www.youtube.com/embed/' + id +
    '?autoplay=1&mute=' + (muted ? 1 : 0) +
    '&controls=0&rel=0&modestbranding=1' + loop + '&playsinline=1&enablejsapi=1';
  var ms = single ? 0 : (toEnd ? P.waitMs(this.durationMs(item)) : this.durationMs(item));
  var f = this.renderFrame(src, ms, 'autoplay; encrypted-media', vertical);
  if (!toEnd || !f) return;
  var self = this, seq = this._playSeq, started = Date.now();
  if (this._ytStop) { try { this._ytStop(); } catch (e) {} }
  this._ytStop = P.listen(f, function (lengthSec) {
    if (seq !== self._playSeq) return;
    var safety = P.safetyMs(lengthSec, Date.now() - started);
    if (safety !== null) self.schedule(safety);
  }, function () {
    if (seq !== self._playSeq || !P.endedCounts(Date.now() - started)) return;
    if (self._ytStop) { try { self._ytStop(); } catch (e) {} self._ytStop = null; }
    self.advance();
  });
};

PlaylistPlayer.prototype.renderWidget = function (item, single) {
  var self = this;
  // #473: an interactive webpage plays in the player's own frame of the SITE (not the server's
  // sandboxed render), fullscreen only. Plays like any item until touched; the first touch holds.
  var kcfg = this.kioskConfigFor(item);
  if (kcfg) {
    var key = this._kioskKey(item);
    if (!this.kiosk.isShowingItem(key)) {
      this.clearStage();                       // ends any previous page's session, empties the stage
      this.kiosk.show(key, kcfg, item.widget_id);
    }
    if (!single) this.schedule(this.durationMs(item));
    return;
  }
  var src = this.getBase() + '/api/widgets/' + item.widget_id + '/render' + (this.getDeviceId() ? '?device=' + encodeURIComponent(this.getDeviceId()) : '?d=') + '&rev=' + (item.widget_rev || 0) + (item.transparent_bg ? '&transparent=1' : '');   // #660
  // st-end: when this player will move on, so a slide plays its exits before the cut (server
  // lib/slide-render.js EXIT_SCRIPT). Only where the solo timer below ends the item: never held,
  // never on a wall or in a synced group (every screen there must look the same). In the fragment,
  // so it is never sent and is part of no cache key.
  var endMs = null;
  if (!single && !this.scheduleDriven && !this.wallActive() && this.items.length > 1) {
    endMs = Date.now() + this.durationMs(item);
    src += '#st-end=' + endMs;
  }
  // #939: a slide held on the panel (page, fonts, media) plays from there, online and offline.
  var held = stHeldWidget(item, this.getBase(), endMs);
  // Anti-flash (#directory-board, parity with the web player): build the new iframe hidden ON TOP of the
  // current content and reveal it on load, THEN drop everything else — so a widget/directory-board
  // reload never black-flashes the stage (playCurrent skipped the pre-clear for widgets).
  var f = document.createElement('iframe');
  f.setAttribute('frameborder', '0');
  f.setAttribute('allowfullscreen', '');
  f.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;border:0;opacity:0';
  var revealed = false, revealSeq = this._playSeq;
  var reveal = function () {
    if (revealed || f.__stWait) return;                                 // still empty: its page is being checked
    revealed = true;
    if (f.parentNode !== self.stage || self._playSeq !== revealSeq) return;   // too late: something else has the stage
    var kids = self.stage.children;
    for (var i = kids.length - 1; i >= 0; i--) { if (kids[i] !== f) self.stage.removeChild(kids[i]); }
    f.style.opacity = '1';
  };
  f.addEventListener('load', reveal);
  setTimeout(reveal, 4000); // fallback: reveal even if a blocked widget never fires load
  if (held) stMountHeld(f, held);
  if ((!held || held.old) && !stMountChecked(f, item, src, this.getBase(), this.getDeviceId(), endMs, held) && !held) f.src = src;
  this.stage.appendChild(f);
  // "Now serving" chime: silent for a wall follower, under the operator's live mute or the item's
  // own, and once this frame's item is no longer the one playing (the anti-flash swap above keeps
  // the outgoing frame mounted for a moment; it must not chime for a screen that has moved on).
  stRegisterChimeFrame(f, function () {
    if (self.wallFollower) return true;
    var cur = self.getCurrentItem();
    if (!cur || cur !== item) return true;
    return StQueueChime.silent({ follower: false, liveMuted: stLiveMuteFor(item), itemMuted: !!item.muted });
  });
  if (!single) this.schedule(this.durationMs(item));
};

/*
 * An HTML bundle, mounted the way a widget is.
 *
 * The server flattens the archive into one self-contained document; this player unpacks nothing.
 * `rev` is content_rev, so replacing the archive replaces what is framed — the same contract the
 * media cache uses to decide a re-download.
 *
 * ⚠️ SANDBOXED, WHICH NO OTHER IFRAME IN THIS FILE IS. Widgets and YouTube here are network-origin
 * URLs, cross-origin to this widget's app:// origin, so the same-origin policy already isolates
 * them and no sandbox attribute was ever needed. A bundle is operator-uploaded HTML, and the day it
 * is ever mounted from local storage rather than over HTTP that free isolation disappears — so the
 * attribute is set here, now, while the reason is written down, rather than left as a gap for the
 * offline work to walk into.
 */
// #660: server lib/backgrounds.js forceTransparent, byte for byte, for a bundle played from the store.
var TRANSPARENT_CSS = '<style id="st-transparent">html,body,.stage{background:transparent!important;background-color:transparent!important}</style>';
function forceTransparent(html) {
  var at = html.search(/<\/head>/i);
  return at >= 0 ? html.slice(0, at) + TRANSPARENT_CSS + html.slice(at) : TRANSPARENT_CSS + html;
}

PlaylistPlayer.prototype.renderBundle = function (item, single) {
  var self = this;
  // #660: the store keeps the PLAIN document (one copy per revision); a see-through item gets the
  // server's style added to a cached copy, and asks the server for it over the network.
  var plainSrc = this.getBase() + '/api/content/' + item.content_id + '/bundle?rev=' + (item.content_rev || 0);
  var src = plainSrc + (item.transparent_bg ? '&transparent=1' : '');
  var f = document.createElement('iframe');
  f.setAttribute('frameborder', '0');
  f.setAttribute('sandbox', 'allow-scripts');
  f.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;border:0;opacity:0';
  var revealed = false, revealSeq = this._playSeq;
  var reveal = function () {
    if (revealed || f.__stWait) return;                                 // still empty: its page is being checked
    revealed = true;
    if (f.parentNode !== self.stage || self._playSeq !== revealSeq) return;   // too late: something else has the stage
    var kids = self.stage.children;
    for (var i = kids.length - 1; i >= 0; i--) { if (kids[i] !== f) self.stage.removeChild(kids[i]); }
    f.style.opacity = '1';
  };
  f.addEventListener('load', reveal);
  // Longer than the widget path's 4s: a widget's `load` means "the server answered", but a
  // flattened bundle's means "the parser walked a document full of data: URIs", and TV silicon is
  // slow at that. Revealing early shows a half-painted page.
  setTimeout(reveal, 8000);

  /*
   * ⚠️ CACHED COPY FIRST, NETWORK SECOND — and the ORDER is the offline story.
   *
   * There is no service worker in this runtime (app:// origin, see media-cache.js), so nothing
   * caches the render for us the way it does on the web player. BundleStore keeps it on disk; if a
   * copy for THIS revision is there, the bundle plays with the WAN down.
   *
   * ⚠️ AND THE ONLINE PATH IS DELIBERATELY LEFT AS src=. srcdoc is used ONLY for a cached document,
   * because a srcdoc frame inherits its parent's CSP and a flattened bundle is nothing but data:
   * URIs — measured on the web player, where the same document runs on the CSP-exempt /player and
   * is silently script-dead on the dashboard. config.xml now declares a policy that permits data:,
   * but that is NOT confirmed on a panel, so the proven path stays the default and the unproven one
   * only ever replaces "nothing to show at all".
   */
  var cached = null;
  try {
    cached = (typeof BundleStore !== 'undefined' && BundleStore.available())
      ? BundleStore.load(item.content_id, item.content_rev || 0) : null;
  } catch (e) { cached = null; }

  if (stMountBundle(f, item, src, this.getBase(), this.getDeviceId(), !!cached)) {
    // Signing (js/trust.js): checked before it is shown, and kept with the checked pages.
  } else if (cached) {
    f.srcdoc = item.transparent_bg ? forceTransparent(cached) : cached;
  } else {
    f.src = src;
    // Warm the store for next time, including the next power cut. Fire-and-forget: a failure here
    // must never touch playback, and the item is already rendering from the network.
    try {
      if (typeof BundleStore !== 'undefined' && BundleStore.available()) {
        var xhr = new XMLHttpRequest();
        xhr.open('GET', plainSrc, true);
        xhr.timeout = 30000;
        xhr.onload = function () {
          if (xhr.status >= 200 && xhr.status < 300 && xhr.responseText) {
            BundleStore.save(item.content_id, item.content_rev || 0, xhr.responseText);
          }
        };
        xhr.onerror = function () {};
        xhr.ontimeout = function () {};
        xhr.send();
      }
    } catch (e) { /* never let caching break playback */ }
  }

  // #649: this frame, and only while it is the item on screen, may ask to be skipped — from the
  // moment it exists, before its own load event.
  this._bundleReg = stRegisterBundleFrame(f, function (reg, reason) { self._bundleSkip(reg, item, reason); });
  this.stage.appendChild(f);
  if (!single) this.schedule(this.durationMs(item));
};

/*
 * #649: the fullscreen bundle asked to be skipped. Moves on as if its duration had ended, minus the
 * play: the play_start already sent is retracted (play_end skipped:true — the server deletes the row;
 * app.js drops an offline one). Ignored on a shared clock (wall follower, synced group, a wall), with
 * nothing else to play, or when the guard says it already skipped this pass.
 */
PlaylistPlayer.prototype._bundleSkip = function (reg, mounted, reason) {
  var item = this.items[this.index];
  if (reg !== this._bundleReg || !item || this.itemIdentity(item) !== this.itemIdentity(mounted)) return;   // stale
  var sync = !!(this.wallFollower || this.scheduleDriven || this.wallActive());
  var next = this.nextActiveIndex(this.index);
  var canAdvance = next >= 0 && next !== this.index && !this.held;
  var verdict = this._skipGuard ? this._skipGuard.decide(this.index + '|' + this.itemIdentity(item), canAdvance, sync) : 'sync';
  if (verdict !== 'skip') { stBundleIgnored(reg, item, verdict); return; }
  stRevokeBundleFrame(reg);
  this._bundleReg = null;
  stBundleLog('info', 'skipped "' + stBundleLabel(item) + '"' + (reason ? ' \u2014 ' + reason : ''));
  if (this._loggedItem === item) {
    if (typeof this.onPlayEvent === 'function' && item.log_play !== 0) {
      try {
        this.onPlayEvent({
          device_id: this.getDeviceId(), event: 'play_end',
          content_id: item.content_id || item.widget_id || null, content_name: stPlayName(item),
          completed: false, skipped: true, elapsed_ms: Math.max(0, Date.now() - this.itemStartedAt)
        });
      } catch (e) {}
    }
    this._loggedItem = null;   // so the next playCurrent sends no play_end for it
    this._stopPlayLoop();
  }
  if (this.timer) { clearTimeout(this.timer); this.timer = null; }
  this._skipAdvancing = true;
  try { this.advance(); } finally { this._skipAdvancing = false; }
};

PlaylistPlayer.prototype.renderFrame = function (src, advanceMs, allow, vertical) {
  var f = document.createElement('iframe');
  f.setAttribute('frameborder', '0');
  f.setAttribute('allowfullscreen', '');
  if (allow) f.setAttribute('allow', allow);
  // Vertical (Shorts): center a 9:16 iframe on the black stage instead of the
  // stylesheet's full-bleed 100%x100% (which pillarboxes vertical video badly).
  if (vertical) f.style.cssText = 'position:absolute;top:0;bottom:0;left:0;right:0;margin:auto;height:100%;width:auto;aspect-ratio:9/16;max-width:100%;border:0';
  f.src = src;
  this.stage.appendChild(f);
  if (advanceMs > 0) this.schedule(advanceMs);
  return f;
};

PlaylistPlayer.prototype.youtubeId = function (url) {
  if (!url) return null;
  var m = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  if (m) return m[1];
  if (/^[A-Za-z0-9_-]{11}$/.test(url)) return url; // bare id
  return null;
};

/* ZoneRenderer — multi-zone layout renderer for the Tizen player.
 * Ports the Android player's ZoneManager (player/ZoneManager.kt). A layout is a set of
 * absolutely-positioned zones (percent geometry + z-index + fit_mode + background), and
 * EACH zone rotates its own list of assignments independently: images/widgets advance on
 * a duration timer, videos advance on 'ended' (a single-item zone loops). The same
 * per-item schedule gating (#74/#75) used in single-zone applies per zone. Assignments are
 * grouped by zone_id and sorted by sort_order; unassigned content (zone_id null) goes to
 * the FIRST zone only. Single-zone playback stays in PlaylistPlayer; app.js chooses the
 * renderer from payload.layout.
 */
function ZoneRenderer(stageEl, getBase, getDeviceId) {
  this.stage = stageEl;
  this.getBase = getBase;
  this.getDeviceId = getDeviceId || function () { return ''; };
  this.timezone = null;
  this.zones = [];
  this.timers = {}; // zoneId -> timeout id
  this.videos = {}; // zoneId -> <video> (pause before removal)
  this.sig = '';
  this.DEFAULT_DURATION = 10;
  this.MIN_DURATION = 3;
  // 3.0 campaigns: called with (item, zone) each time a zone shows an item (js/campaign.js records
  // proof of play for it). null outside a campaign, where onPlayEvent below records the zone plays.
  this.onItemShow = null;
  // QA devices-p6-1: proof of play for an ordinary multi-zone layout (set by app.js; a device:play-event
  // payload goes in). Each zone records its own rows, keyed by zone_id, like the web player's zoneLogShow.
  this.onPlayEvent = null;
  // QA pass 7 devices-p7-2: a campaign layout step records its zones through the same rules
  // (_zoneLogShow: ends, per-loop rows, end-all at clear) with { layoutId, emit } set here by
  // js/campaign.js; each start then carries layout_id. null outside a campaign.
  this.campaignLog = null;
  this.playLoopTimers = {}; // zoneId -> a one-item zone's proof-of-play loop
  this.stallTimers = {}; // zoneId -> offline stall watcher (QA devices-p5-3, stWatchVideoOffline)
}

/*
 * QA devices-p5-3 in layout zones: a zone clip that cannot load while the server is unreachable is
 * skipped within a few seconds, as the full-screen player does. app.js sets isOffline (the socket)
 * and isHeld (the app is suspended: player.suspend paused every clip on the shared stage). Only a
 * rotating zone is watched: a one-item zone has nothing to skip to, and dropping its src would leave
 * it black after the server comes back. Zones never run on a wall follower (walls use
 * WallZoneRenderer), so there is no follower case here.
 */
ZoneRenderer.prototype.VIDEO_OFFLINE_STALL_MS = PlaylistPlayer.prototype.VIDEO_OFFLINE_STALL_MS;
ZoneRenderer.prototype.VIDEO_STALL_POLL_MS = PlaylistPlayer.prototype.VIDEO_STALL_POLL_MS;
ZoneRenderer.prototype.isOffline = function () { return false; };
ZoneRenderer.prototype.isHeld = function () { return false; };
ZoneRenderer.prototype._stopStallWatch = function (zoneId) {
  if (this.stallTimers && this.stallTimers[zoneId]) { clearInterval(this.stallTimers[zoneId]); this.stallTimers[zoneId] = null; }
};
ZoneRenderer.prototype._armZoneVideoStallGuard = function (zone, v, item, onStall) {
  var self = this, zid = zone.id;
  this._stopStallWatch(zid);
  var timer = stWatchVideoOffline(v, item, {
    stallMs: this.VIDEO_OFFLINE_STALL_MS, pollMs: this.VIDEO_STALL_POLL_MS,
    current: function () { return self.videos[zid] === v && self.zones.indexOf(zone) !== -1; },
    held: function () { return self.isHeld(); },
    offline: function () { return self.isOffline(); },
    done: function () { if (self.stallTimers[zid] === timer) self.stallTimers[zid] = null; },
    stalled: onStall
  });
  this.stallTimers[zid] = timer;
};

ZoneRenderer.prototype.setTimezone = function (tz) { this.timezone = tz || null; };
ZoneRenderer.prototype.active = function () { return this.zones.length > 0; };
// #162: drop the cached signature so the next render() repaints even if the layout is
// unchanged — used when the shared #stage was blanked by the other (single-zone) renderer.
ZoneRenderer.prototype.invalidate = function () { this.sig = ''; };

ZoneRenderer.prototype.cancelAll = function () {
  for (var k in this.timers) { if (this.timers.hasOwnProperty(k) && this.timers[k]) clearTimeout(this.timers[k]); }
  this.timers = {};
  for (var sk in this.stallTimers) { if (this.stallTimers.hasOwnProperty(sk)) this._stopStallWatch(sk); }
  // #624: a play-to-end YouTube zone's listener must not move a zone that is gone.
  var stops = this.ytStops || {};
  for (var z in stops) { if (stops.hasOwnProperty(z) && stops[z]) { try { stops[z](); } catch (e) {} } }
  this.ytStops = {};
};

/*
 * Signing (js/trust.js): the boxes whose new list has nothing checked to show yet, by zone id. They stay up as they are
 * (the element is not moved: a moved iframe loads again) until showItem has something to put there.
 */
ZoneRenderer.prototype._keepBoxes = function (layout, byZone, unassigned) {
  var keep = {}, self = this, t = (typeof window !== 'undefined') ? window.__stTrust : null;
  if (!t || !t.enforce()) return keep;
  var used = false;
  this.zones.slice().sort(function (a, b) { return a.z - b.z; }).forEach(function (zone) {
    var list = byZone[zone.id];
    if (!list && !used) { used = true; list = unassigned; }
    list = (list || []).filter(function (a) { return self.allows(a); });
    if (!layout.zones.some(function (z) { return z.id === zone.id; })) return;
    if (!zone.el || !zone.el.firstChild || !list.length || list.some(function (a) { return self._showable(a); })) return;
    if (zone.bundleReg) { stRevokeBundleFrame(zone.bundleReg); zone.bundleReg = null; }
    var v = self.videos[zone.id];
    if (v) { v.onended = null; v.onerror = null; delete self.videos[zone.id]; }   // plays out and stands still
    keep[zone.id] = zone.el;
  });
  return keep;
};

ZoneRenderer.prototype.clear = function (keep) {
  // Every zone's open play ends: its last item leaves the screen.
  for (var zi = 0; zi < this.zones.length; zi++) this._zoneEndPlay(this.zones[zi]);
  this.cancelAll();
  for (var k in this.videos) {
    if (this.videos.hasOwnProperty(k) && this.videos[k]) {
      try { this.videos[k].pause(); this.videos[k].removeAttribute('src'); this.videos[k].load(); } catch (e) {}
    }
  }
  this.videos = {};
  this.zones = [];
  this.sig = '';
  var kept = keep ? Object.keys(keep).map(function (k) { return keep[k]; }) : [];
  if (!kept.length) { this.stage.innerHTML = ''; return; }
  for (var c = this.stage.childNodes.length - 1; c >= 0; c--) if (kept.indexOf(this.stage.childNodes[c]) < 0) this.stage.removeChild(this.stage.childNodes[c]);
};

ZoneRenderer.prototype.signature = function (layout, assignments) {
  var zsig = (layout.zones || []).map(function (z) {
    return [z.id, z.x_percent, z.y_percent, z.width_percent, z.height_percent, z.z_index, z.fit_mode, z.background_color];
  });
  var asig = (assignments || []).map(function (a) {
    return [a.zone_id || '', a.content_id, a.widget_id, a.remote_url, a.duration_sec, a.mime_type, a.sort_order, a.schedules || [], a.play_from || '', a.play_until || '', a.enabled === 0 ? 0 : 1, a.fit_mode || '', a.play_when || null, a.transparent_bg ? 1 : 0];
  });
  return JSON.stringify([layout.id || '', zsig, asig]);
};

ZoneRenderer.prototype.render = function (layout, assignments) {
  if (!layout || !layout.zones || !layout.zones.length) { this.clear(); return; }
  var sig = this.signature(layout, assignments);
  if (sig === this.sig && this.zones.length) return; // unchanged — keep zones playing

  // Group assignments by zone_id (sorted by sort_order); zone_id null -> first zone only.
  var byZone = {}, unassigned = [];
  (assignments || []).forEach(function (a) {
    if (!a || !(a.content_id || a.widget_id || a.remote_url)) return;
    if (a.zone_id == null || a.zone_id === '') unassigned.push(a);
    else (byZone[a.zone_id] = byZone[a.zone_id] || []).push(a);
  });
  function bySort(a, b) { return (a.sort_order || 0) - (b.sort_order || 0); }
  for (var zid in byZone) if (byZone.hasOwnProperty(zid)) byZone[zid].sort(bySort);
  unassigned.sort(bySort);

  var keep = this._keepBoxes(layout, byZone, unassigned);
  this.clear(keep);
  this.sig = sig;

  // The stage must be a positioned containing block so zone % geometry resolves against
  // it (applyOrientation leaves the stage static in landscape).
  if (!this.stage.style.position) this.stage.style.position = 'relative';

  this.zones = layout.zones.map(function (z) {
    return {
      id: z.id, name: z.name || 'Zone',
      x: zrNum(z.x_percent, 0), y: zrNum(z.y_percent, 0),
      w: zrNum(z.width_percent, 100), h: zrNum(z.height_percent, 100),
      z: zrNum(z.z_index, 0),
      sort: zrNum(z.sort_order, 0),   // the first zone (0) is the one that may sound, as on the web player
      fit: z.fit_mode || 'cover',
      main: z.is_main === true || Number(z.is_main) === 1   // remote key focus starts here (QA devices-1, js/app.js)
    };
  });

  var self = this, unassignedUsed = false;
  this.zones.slice().sort(function (a, b) { return a.z - b.z; }).forEach(function (zone) {
    var list = byZone[zone.id];
    if (!list && !unassignedUsed) { unassignedUsed = true; list = unassigned; }
    list = list || [];

    var div = keep[zone.id] || document.createElement('div');
    div.style.position = 'absolute';
    div.style.left = zone.x + '%'; div.style.top = zone.y + '%';
    div.style.width = zone.w + '%'; div.style.height = zone.h + '%';
    div.style.overflow = 'hidden';
    div.style.zIndex = String(zone.z);
    // ⚠️ NO FILL (#657). Every zone is saved with background_color "#000000" unless someone changes
    // it, and the web player and Android paint none in a layout zone: a full-screen zone holding a
    // transparent PNG is a frame over the zones beneath, not a black sheet. Wall zones keep theirs.
    if (zone.main) div.setAttribute('data-st-main', '1'); else if (keep[zone.id]) div.removeAttribute('data-st-main');
    div.setAttribute('data-st-zone', '1');   // remote key focus follows the zone (js/app.js keyFocusFrame)
    if (!keep[zone.id]) self.stage.appendChild(div);
    zone.el = div;

    if (list.length) self.showItem(zone, list, 0);
  });
};

/* #649: a zone's bundle asked to be skipped — the zone moves on; the other zones keep their timers. */
ZoneRenderer.prototype._zoneBundleSkip = function (reg, zone, list, idx, item, advance, reason) {
  if (zone.bundleReg !== reg) return;   // stale: the zone moved on
  if (!zone.skipGuard) zone.skipGuard = stNewSkipGuard();
  var self = this;
  var canAdvance = false;
  for (var i = 0; i < list.length; i++) { if (i !== idx && self.allows(list[i])) { canAdvance = true; break; } }
  var key = idx + '|' + (item.content_id || '') + '|' + (item.widget_id || '') + '|' + (item.remote_url || '');
  var verdict = zone.skipGuard ? zone.skipGuard.decide(key, canAdvance, false) : 'sync';
  if (verdict !== 'skip') { stBundleIgnored(reg, item, verdict); return; }
  stRevokeBundleFrame(reg);
  zone.bundleReg = null;
  stBundleLog('info', 'skipped "' + stBundleLabel(item) + '" in zone "' + (zone.name || zone.id) + '"' + (reason ? ' \u2014 ' + reason : ''));
  if (this.timers[zone.id]) { clearTimeout(this.timers[zone.id]); this.timers[zone.id] = null; }
  zone.skipAdvancing = true;
  advance();
};

ZoneRenderer.prototype.scheduleAdvance = function (zone, ms, fn) {
  if (this.timers[zone.id]) clearTimeout(this.timers[zone.id]);
  this.timers[zone.id] = setTimeout(fn, ms);
};

// Per-item schedule gating, mirrors PlaylistPlayer / Android. No blocks = always on;
// fails open (any evaluator error means the item plays).
ZoneRenderer.prototype.allows = function (item) {
  try {
    return (typeof ScheduleEval !== 'undefined')
      ? ScheduleEval.itemShouldPlay(item, Date.now(), this.timezone) : true;
  } catch (e) { return true; }
};

ZoneRenderer.prototype.setPlaybackOrder = function (mode) {
  var m = mode || 'sequential';
  if (m !== this.playbackOrder) this.orderState = {};
  this.playbackOrder = m;
  this.orderState = this.orderState || {};
};

ZoneRenderer.prototype._showable = function (a) {
  return !(a.widget_type || (a.widget_id && !a.content_id) || a.mime_type === BUNDLE_MIME) || stCanShow(a, this.getBase(), this.getDeviceId());
};
ZoneRenderer.prototype.nextActive = function (list, from, zoneId) {
  try {
    if (typeof PlayOrder !== 'undefined') {
      if (!this.orderState) this.orderState = {};
      var key = zoneId || '_';
      if (!this.orderState[key]) this.orderState[key] = {};
      return PlayOrder.nextIndex(list, from - 1, function (it) { return this.allows(it); }.bind(this), this.playbackOrder || 'sequential', this.orderState[key]);
    }
  } catch (e) {}
  for (var i = 0; i < list.length; i++) {
    var idx = (from + i) % list.length;
    if (this.allows(list[idx])) return idx;
  }
  return -1;
};

ZoneRenderer.prototype.durationMs = function (item) {
  var d = item.duration_sec || this.DEFAULT_DURATION;
  if (d < this.MIN_DURATION) d = this.MIN_DURATION;
  return d * 1000;
};

ZoneRenderer.prototype.contentUrl = function (item) {
  if (item.remote_url) return item.remote_url;
  if (!item.content_id) return null;
  // 3.0 TV-safe video: in a zone, a tall video plays its upright 'fit' copy when there is one — the
  // original is taller than this TV's decoder opens. (A turned copy cannot fill a zone.)
  if (typeof StVideoPlan !== 'undefined' && (item.mime_type || '').indexOf('video/') === 0 &&
      StVideoPlan.variantKind(item, 'landscape') === 'fit') return variantUrl(this.getBase(), item, 'fit');
  // A cached copy is preferred whenever we hold the revision this item asks for. That is what keeps
  // the screen alive through an outage — and the revision check is what stops it keeping the screen
  // alive with the WRONG asset after somebody replaced it in the dashboard.
  var local = window.MediaCache && window.__stMediaCache
    && window.__stMediaCache.localUrl(item.content_id, item.content_rev);
  if (local) return local;
  // Signing (js/trust.js): with blocking on, never the server's copy of a file this TV can check first.
  if (window.__stTrust && window.__stMediaCache && window.__stTrust.enforce() && window.__stTrust.want(item.content_id, item.content_rev)) return 'data:,';
  return this.getBase() + '/api/content/' + item.content_id + '/file'
    + (item.content_rev ? '?rev=' + encodeURIComponent(item.content_rev) : '');
};

/*
 * Zone proof of play (QA devices-p6-1, p6-3). The zone's previous item ends, then the one it shows now
 * starts (not a hold, not log_play 0, not while a campaign records the zone through onItemShow). A
 * zone that holds one item never shows another, so once per slot (max(1, duration_sec || 10) s) its
 * play is ended and a new one started; the server's stale-play sweep would otherwise close the one row
 * at the item's length + 60 s while the zone kept playing. Live only, as the web player's zone plays.
 */
ZoneRenderer.prototype._zoneSink = function () {
  var c = this.campaignLog;
  if (c && typeof c.emit === 'function') return c.emit;
  return typeof this.onPlayEvent === 'function' ? this.onPlayEvent : null;
};
ZoneRenderer.prototype._zoneEmit = function (payload) {
  var sink = this._zoneSink();
  if (!sink) return;
  payload.device_id = this.getDeviceId();
  try { sink(payload); } catch (e) { /* proof of play is best effort */ }
};
ZoneRenderer.prototype._zoneEndPlay = function (zone) {
  if (!zone) return;
  if (this.playLoopTimers && this.playLoopTimers[zone.id]) { clearTimeout(this.playLoopTimers[zone.id]); this.playLoopTimers[zone.id] = null; }
  var open = zone.openPlay;
  if (!open) return;
  zone.openPlay = null;
  this._zoneEmit({ event: 'play_end', content_id: open.content_id, widget_id: open.widget_id, zone_id: open.zone_id, completed: true });
};
ZoneRenderer.prototype._zoneLogShow = function (zone, a, multi) {
  this._zoneEndPlay(zone);
  if (this.onItemShow || !this._zoneSink() || !a || a.log_play === 0 || stIsHold(a)) return;
  if (this.zones.indexOf(zone) === -1) return;   // a late callback of a zone clear() took down
  var open = { content_id: a.content_id || null, widget_id: a.widget_id || null, zone_id: zone.id };
  var start = {
    event: 'play_start', content_id: open.content_id, widget_id: open.widget_id, zone_id: zone.id,
    content_name: stPlayName(a), duration_sec: a.duration_sec || null
  };
  if (this.campaignLog && this.campaignLog.layoutId) start.layout_id = this.campaignLog.layoutId;
  this._zoneEmit(start);
  zone.openPlay = open;
  if (multi) return;
  var self = this;
  if (!this.playLoopTimers) this.playLoopTimers = {};
  this.playLoopTimers[zone.id] = setTimeout(function () {
    if (zone.openPlay === open) self._zoneLogShow(zone, a, false);
  }, Math.max(1, Number(a.duration_sec) || 10) * 1000);
};

ZoneRenderer.prototype.showItem = function (zone, list, index) {
  // #74/#75: skip items whose schedule excludes them now; blank-idle the zone and
  // re-check shortly (a daypart may open) if none are active.
  var self = this, activeIdx = this.nextActive(list, index, zone && zone.id);
  // Signing (js/trust.js): a page not checked yet is passed over; with nothing else, the zone keeps what it has.
  if (activeIdx >= 0 && !this._showable(list[activeIdx])) {
    for (var n = 1, ok = -1; n < list.length && ok < 0; n++) { var c = (activeIdx + n) % list.length; if (this.allows(list[c]) && this._showable(list[c])) ok = c; }
    if (ok < 0) { this.scheduleAdvance(zone, 3000, function () { self.showItem(zone, list, index); }); return; }
    activeIdx = ok;
  }
  if (this.timers[zone.id]) { clearTimeout(this.timers[zone.id]); this.timers[zone.id] = null; }
  this._stopStallWatch(zone.id);
  // #649: the zone's bundle may no longer ask to be skipped; an item that left by anything but its
  // own skip closes the zone's skip pass (one guard per zone, so a skip moves only its zone).
  if (zone.bundleReg) { stRevokeBundleFrame(zone.bundleReg); zone.bundleReg = null; }
  if (zone.skipGuard && !zone.skipAdvancing) zone.skipGuard.ended(Date.now() - (zone.shownAt || 0));
  zone.skipAdvancing = false;
  zone.shownAt = Date.now();
  // #624: whatever this zone showed before is gone, so its YouTube listener must not move it on.
  if (!this.ytStops) this.ytStops = {};
  if (this.ytStops[zone.id]) { try { this.ytStops[zone.id](); } catch (e) {} this.ytStops[zone.id] = null; }

  var a = activeIdx < 0 ? null : list[activeIdx];
  // Scheduled zones cycle even with one active item so windows re-evaluate.
  var multi = list.length > 1 || list.some(function (x) { return (x.schedules && x.schedules.length) || x.play_from || x.play_until; });
  var advance = function () { self.showItem(zone, list, activeIdx + 1); };
  this._zoneLogShow(zone, a, multi);

  // A HOLD: nothing new in this zone for its duration. FREEZE pauses the zone's media where it is
  // and keeps it on screen (its 'ended' can no longer advance the zone); BLANK clears the zone to
  // its background. Decided BEFORE the teardown below, which would otherwise wipe the frame a
  // freeze exists to keep. Lasts max(1, duration_sec || 10) s, the canonical slot rule.
  if (a && stIsHold(a)) {
    if (stHoldMode(a) === 'freeze') {
      var held = zone.el.querySelectorAll ? zone.el.querySelectorAll('video') : [];
      for (var hv = 0; hv < held.length; hv++) {
        try { held[hv].onended = null; held[hv].onerror = null; held[hv].pause(); } catch (e) {}
      }
    } else {
      if (this.videos[zone.id]) { try { this.videos[zone.id].pause(); this.videos[zone.id].removeAttribute('src'); this.videos[zone.id].load(); } catch (e) {} }
      this.videos[zone.id] = null;
      zone.el.innerHTML = '';
    }
    if (multi) this.scheduleAdvance(zone, Math.max(1, Number(a.duration_sec) || 10) * 1000, advance);
    return;
  }

  if (this.videos[zone.id]) { try { this.videos[zone.id].pause(); } catch (e) {} this.videos[zone.id] = null; }
  zone.el.innerHTML = '';
  if (activeIdx < 0) { this.scheduleAdvance(zone, 30000, function () { self.showItem(zone, list, 0); }); return; }
  // 3.0 campaigns: proof of play for the item this zone now shows. Only for a zone still on the stage:
  // a late callback of a zone that clear() already took down must not record a play.
  if (this.onItemShow && this.zones.indexOf(zone) !== -1) { try { this.onItemShow(a, zone); } catch (e) { /* never stops a zone */ } }
  var dur = this.durationMs(a);
  var mime = a.mime_type || '';

  try {
    if (mime === 'video/youtube') {
      var yid = zrYoutubeId(a.remote_url);
      if (!yid) { if (multi) this.scheduleAdvance(zone, 2000, advance); return; }
      var yvert = /st_aspect=vertical/.test(a.remote_url || '');
      // #624 play to end: the zone moves on when the video ends (a one-item zone loops); its duration
      // is only the fallback until the embed reports the length (js/play-to-end.js).
      var YP = typeof StPlayToEnd !== 'undefined' ? StPlayToEnd : null;
      var yToEnd = multi && !!YP && YP.applies(a, false, list.length);
      var ysrc = 'https://www.youtube.com/embed/' + yid +
        '?autoplay=1&mute=1&controls=0&rel=0&modestbranding=1' +
        (YP ? YP.loopParams(yid, yToEnd) : '&loop=1&playlist=' + yid) + '&playsinline=1' + (yToEnd ? '&enablejsapi=1' : '');
      var yframe = zrFrame(ysrc, 'autoplay; encrypted-media', yvert);
      zone.el.appendChild(yframe);
      if (multi) this.scheduleAdvance(zone, yToEnd ? YP.waitMs(dur) : dur, advance);
      if (yToEnd) {
        var ystarted = Date.now();
        this.ytStops[zone.id] = YP.listen(yframe, function (lengthSec) {
          var safety = YP.safetyMs(lengthSec, Date.now() - ystarted);
          if (safety !== null) self.scheduleAdvance(zone, safety, advance);
        }, function () {
          if (!YP.endedCounts(Date.now() - ystarted)) return;
          if (self.timers[zone.id]) { clearTimeout(self.timers[zone.id]); self.timers[zone.id] = null; }
          advance();
        });
      }
    } else if (a.widget_type || (a.widget_id && !a.content_id)) {
      // st-end for a slide's exits: only a rotating zone reaches an end (see renderWidget).
      var wEnd = multi ? Date.now() + dur : null;
      var wHeld = stHeldWidget(a, this.getBase(), wEnd);   // #939
      var wfSrc = this.getBase() + '/api/widgets/' + a.widget_id + '/render' + (this.getDeviceId() ? '?device=' + encodeURIComponent(this.getDeviceId()) : '?d=') + '&rev=' + (a.widget_rev || 0) + (a.transparent_bg ? '&transparent=1' : '') + (wEnd ? '#st-end=' + wEnd : '');
      var wf = zrFrame(null);
      if (wHeld) stMountHeld(wf, wHeld);
      if ((!wHeld || wHeld.old) && !stMountChecked(wf, a, wfSrc, this.getBase(), this.getDeviceId(), wEnd, wHeld) && !wHeld) wf.src = wfSrc;
      zone.el.appendChild(wf);
      // "Now serving" chime: the zone item's live mute, then its own flag (zones are never a wall).
      stRegisterChimeFrame(wf, function () { return StQueueChime.silent({ follower: false, liveMuted: stLiveMuteFor(a), itemMuted: !!a.muted }); });
      if (multi) this.scheduleAdvance(zone, dur, advance);
    } else if (mime === BUNDLE_MIME) {
      // A zone bundle is the same server-flattened document as the fullscreen one, sandboxed for
      // the reason renderBundle records. Without this branch a bundle in a zone matched nothing and
      // the zone rendered an empty div that never advanced.
      var bf = stBundleFrame(a, this.getBase(), this.getDeviceId());
      // #649: this zone's bundle may ask to be skipped; it moves THIS zone on.
      zone.bundleReg = stRegisterBundleFrame(bf, function (reg, reason) { self._zoneBundleSkip(reg, zone, list, activeIdx, a, advance, reason); });
      zone.el.appendChild(bf);
      if (multi) this.scheduleAdvance(zone, dur, advance);
    } else if (mime.indexOf('video/') === 0 || stIsAudio(a)) {
      // An audio item is a clip with no picture (see stIsAudio). Unlike a zone video it is HEARD,
      // but only in the FIRST zone (sort_order 0), the web player's rule, so two zones never play
      // over each other. It warms muted (TV autoplay) and then takes the item's own mute.
      var isAud = stIsAudio(a);
      var v = document.createElement('video');
      v.className = zrFitClass(a.fit_mode || zone.fit);
      if (isAud) v.style.cssText = ST_AUDIO_EL_CSS;
      // Zone videos are muted: TV web autoplay needs muted, and overlapping zone audio
      // is rarely intended. (Single-zone fullscreen handles audio in PlaylistPlayer.)
      v.autoplay = true; v.muted = true; v.setAttribute('playsinline', '');
      v.loop = !multi; // single-item zone loops; multi advances on end
      v.onended = function () { if (multi) advance(); };
      v.onerror = function () { if (multi) self.scheduleAdvance(zone, 2000, advance); };
      if (isAud && !(zone.sort > 0)) v.addEventListener('playing', function () { try { v.muted = !!a.muted; } catch (e) {} }, { once: true });
      v.src = this.contentUrl(a);
      zone.el.appendChild(v);
      this.videos[zone.id] = v;
      var p = v.play(); if (p && p.catch) p.catch(function () {});
      if (multi) {
        var secs = a.content_duration || a.duration_sec || this.DEFAULT_DURATION;
        this.scheduleAdvance(zone, (secs + 5) * 1000, advance); // safety net if 'ended' never fires
        // QA devices-p5-3: offline, a clip with no progress is skipped like one that errors.
        this._armZoneVideoStallGuard(zone, v, a, function () { self.scheduleAdvance(zone, 2000, advance); });
      }
    } else if (mime.indexOf('image/') === 0) {
      var img = document.createElement('img');
      img.className = zrFitClass(a.fit_mode || zone.fit);
      img.onerror = function () { if (multi) self.scheduleAdvance(zone, 2000, advance); };
      img.src = this.contentUrl(a);
      zone.el.appendChild(img);
      if (multi) this.scheduleAdvance(zone, dur, advance);
    } else if (a.remote_url) {
      zone.el.appendChild(zrFrame(a.remote_url));
      if (multi) this.scheduleAdvance(zone, dur, advance);
    } else {
      if (multi) this.scheduleAdvance(zone, dur, advance);
    }
  } catch (e) {
    if (multi) this.scheduleAdvance(zone, 2000, advance);
  }
};

// --- ZoneRenderer helpers ---
function zrNum(v, d) { var n = parseFloat(v); return isNaN(n) ? d : n; }
function zrFitClass(fit) {
  var f = String(fit || 'cover').toLowerCase();
  if (f === 'contain' || f === 'fit') return 'contain';
  if (f === 'fill' || f === 'stretch') return 'fill';
  return 'cover';
}
function zrFrame(src, allow, vertical) {
  var f = document.createElement('iframe');
  f.setAttribute('frameborder', '0');
  f.setAttribute('allowfullscreen', '');
  if (allow) f.setAttribute('allow', allow);
  if (vertical) f.style.cssText = 'position:absolute;top:0;bottom:0;left:0;right:0;margin:auto;height:100%;width:auto;aspect-ratio:9/16;max-width:100%;border:0';
  if (src) f.src = src;   // null: the caller mounts a held page (stMountHeld)
  return f;
}

/*
 * #939: a widget page held on the panel (js/slide-cache.js), as { html, sandbox }, or null when it
 * is not (yet) held, the platform cannot hold it, or anything at all goes wrong: the caller then
 * loads the server URL exactly as before. `endMs` is the #st-end moment or null.
 */
function stHeldWidget(item, base, endMs) {
  try {
    var sc = (typeof window !== 'undefined') ? window.__stSlideCache : null;
    return sc ? sc.mountSpec(item, base, endMs) : null;
  } catch (e) { return null; }
}
/*
 * ⚠️ SANDBOXED, like a held bundle (renderBundle): a srcdoc frame would otherwise share this app's
 * origin and its Tizen privileges. The sandbox goes on before srcdoc so the first document is
 * already in it.
 */
/* Not held, and this server signs its pages: checked first, then mounted. False = load the address as before. */
function stMountChecked(f, item, src, base, deviceId, endMs, old) {
  var t = (typeof window !== 'undefined') ? window.__stTrust : null;
  if (!t || !window.SlideCache || !(t.signs() || t.enforce() || t.locked())) return false;
  window.SlideCache.mountChecked(f, item, src, base, deviceId, endMs, t, old);
  return true;
}
/*
 * An HTML bundle on a server that signs: its page checked first, exactly like a widget's (SlideCache.asPage). False = load it as
 * before: nothing is signed here, or blocking is off and only the plain copy in the store can play right now.
 */
function stMountBundle(f, item, src, base, deviceId, inStore) {
  var t = (typeof window !== 'undefined') ? window.__stTrust : null;
  if (!t || !window.SlideCache || !window.SlideCache.asPage || !(t.signs() || t.enforce() || t.locked())) return false;
  var page = window.SlideCache.asPage(item), held = stHeldWidget(page, base, null);
  if (!held && inStore && !t.enforce() && !t.locked()) return false;
  if (held) stMountHeld(f, held);
  if (!held || held.old) stMountChecked(f, page, src, base, deviceId, null, held);
  return true;
}
/* The frame of a zone's bundle, single screen or wall. */
function stBundleFrame(a, base, deviceId) {
  var f = zrFrame(null), src = base + '/api/content/' + a.content_id + '/bundle?rev=' + (a.content_rev || 0) + (a.transparent_bg ? '&transparent=1' : '');
  f.setAttribute('sandbox', 'allow-scripts');
  if (!stMountBundle(f, a, src, base, deviceId, false)) f.src = src;
  return f;
}
function stLocked() { var t = (typeof window !== 'undefined') ? window.__stTrust : null; return !!(t && t.locked && t.locked()); }
function stCanShow(item, base, deviceId) {
  try { return !(typeof window !== 'undefined' && window.SlideCache && window.SlideCache.canShow) || window.SlideCache.canShow(item, base, deviceId); }
  catch (e) { return true; }     // the frame still checks its page
}
function stMountHeld(f, held) {
  f.setAttribute('sandbox', held.sandbox || 'allow-scripts');
  f.srcdoc = held.html;
}
function zrYoutubeId(url) {
  if (!url) return null;
  var m = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  if (m) return m[1];
  if (/^[A-Za-z0-9_-]{11}$/.test(url)) return url;
  return null;
}

/* WallController — video-wall sync for the Tizen player.
 * Mirrors the WEB player's wall logic (server/player/index.html); the Android player
 * has no wall support, so the web player is the reference. A wall maps one playlist
 * across several screens: each screen renders the FULL content (player_rect) but the
 * stage is positioned (in vw/vh) so only this screen's slice (screen_rect) is on-view,
 * with object-fit:fill so a given source row lands on the same physical line on every
 * screen sharing a viewport height. The LEADER plays normally and broadcasts wall:sync
 * at 4Hz; FOLLOWERS hold the leader's item (PlaylistPlayer.wallFollower) and keep their
 * video locked to the leader's clock with a latency-compensated drift controller.
 * (Tizen video is always muted, so the "followers stay silent" rule is automatic.)
 */
function WallController(stageEl, player, getSocket, getDeviceId, canEmit) {
  this.stage = stageEl;
  this.player = player;
  this.getSocket = getSocket;
  this.getDeviceId = getDeviceId;
  this.canEmit = canEmit; // () -> authenticated && socket connected (don't emit pre-register)
  this.config = null;
  this.timer = null;
  // Wall zones (WallZoneRenderer): every zone runs on the shared clock, so there is no one index to
  // relay — the leader emits no wall:sync and followers ignore any that arrive.
  this.zonesActive = false;
  this.lastSeekAt = 0;
}

WallController.prototype.active = function () { return !!this.config; };

// Map this screen's slice. left/top/width/height in vw/vh so the viewport fills
// edge-to-edge (no pillarbox at the seam between adjacent screens).
WallController.prototype.styleStage = function (config) {
  var s = config.screen_rect, p = config.player_rect;
  if (!s || !p || !s.w || !s.h) return;
  this.stage.classList.add('wall-mode');
  var st = this.stage.style;
  st.position = 'absolute';

  // #236: per-panel mounting rotation. Ported by hand from server/lib/wall-geometry.js, which is the
  // canonical rule and the only place it is tested — the .wgt is packaged, so it cannot pull the
  // shared script the web player loads. Any change there has to be mirrored here or a mixed wall
  // grows a seam. rotation is degrees CLOCKWISE the content is turned inside the framebuffer, the
  // same convention as the device orientation setting.
  var rot = [0, 90, 180, 270].indexOf(Number(config.rotation)) >= 0 ? Number(config.rotation) : 0;
  if (rot === 0) {
    // Left byte-identical to the pre-#236 expression on purpose: every wall in the field is
    // rotation 0 and must not shift by a float's worth after an update.
    st.left = (((p.x - s.x) / s.w) * 100) + 'vw';
    st.top = (((p.y - s.y) / s.h) * 100) + 'vh';
    st.width = ((p.w / s.w) * 100) + 'vw';
    st.height = ((p.h / s.h) * 100) + 'vh';
    st.transform = ''; st.transformOrigin = '';
    return;
  }
  var nx = (p.x + p.w / 2 - s.x) / s.w;
  var ny = (p.y + p.h / 2 - s.y) / s.h;
  var quarter = (rot === 90 || rot === 270);
  var cx, cy;
  if (rot === 90) { cx = 1 - ny; cy = nx; }
  else if (rot === 180) { cx = 1 - nx; cy = 1 - ny; }
  else { cx = ny; cy = 1 - nx; }
  st.left = (cx * 100) + 'vw';
  st.top = (cy * 100) + 'vh';
  // A quarter turn measures the wall's horizontal against the framebuffer's VERTICAL.
  st.width = ((p.w / s.w) * 100) + (quarter ? 'vh' : 'vw');
  st.height = ((p.h / s.h) * 100) + (quarter ? 'vw' : 'vh');
  // translate BEFORE rotate, or the -50% offset is rotated too and the tile lands on the wrong side.
  st.transform = 'translate(-50%, -50%) rotate(' + rot + 'deg)';
  st.transformOrigin = 'center center';
};

// #group-sync: the sync id is wall_id (WALL) or group_id (GROUP mode).
WallController.prototype.syncId = function (c) { return c && (c.mode === 'group' ? c.group_id : c.wall_id); };
// QA tv2-4: tell the player whether this panel crops its video through AVPlay (js/wall-video-crop.js).
WallController.prototype.updateVideoCrop = function (config) {
  var C = typeof window !== 'undefined' ? window.StWallVideoCrop : null;
  var crop = null;
  try {
    var ver = ''; try { ver = tizen.systeminfo.getCapability('http://tizen.org/feature/platform.version'); } catch (e) { ver = ''; }
    if (C && C.applies(config, { platformVersion: ver, avplay: window.webapis && webapis.avplay, zones: this.zonesActive, orientation: this.player.orientation })) crop = C.crop(config);
  } catch (e) { crop = null; }
  this.player.wallCrop = crop;
};
WallController.prototype.clearStageStyle = function () {
  this.player.wallCrop = null;
  this.stage.classList.remove('wall-mode');
  var st = this.stage.style;
  st.position = ''; st.left = ''; st.top = ''; st.width = ''; st.height = '';
  st.transform = ''; st.transformOrigin = '';
};

WallController.prototype.apply = function (config, opts) {
  var isGroup = config.mode === 'group';
  this.zonesActive = !isGroup && !!(opts && opts.zones);
  var id = this.syncId(config);
  var roleChanged = !this.config ||
    this.config.is_leader !== config.is_leader ||
    this.syncId(this.config) !== id;
  this.config = config;

  // WALL: map this screen's slice (transform). GROUP: full-screen — clear any wall styling; the
  // normal render path honors per-item mute (no forced follower mute).
  if (isGroup) this.clearStageStyle(); else { this.styleStage(config); this.updateVideoCrop(config); }
  this.player.setWallFollower(!config.is_leader);
  // Entering sync mode or flipping role: force a fresh render so leader/follower
  // semantics take effect (otherwise an unchanged signature de-dupes the load).
  if (roleChanged) this.player.invalidate();

  if (this.timer) { clearInterval(this.timer); this.timer = null; }
  var self = this;
  if (this.zonesActive) return;   // no relay in either direction while the zones own the clock
  if (config.is_leader) {
    // 4Hz so followers nudge playbackRate instead of jerk-seeking; immediate first
    // tick so any already-up follower aligns now (and on leader-reclaim after reconnect).
    this.timer = setInterval(function () { self.emitSync(); }, 250);
    setTimeout(function () { self.emitSync(); }, 100);
  } else {
    // Follower: ask the leader for its position now so we don't show the item start
    // until the next periodic tick (up to ~250ms of visible drift on a fresh join).
    var s = this.getSocket();
    if (s && this.canEmit()) {
      s.emit(isGroup ? 'group:sync-request' : 'wall:sync-request', isGroup ? { group_id: id } : { wall_id: id });
    }
  }
};

WallController.prototype.exit = function () {
  var wasActive = !!this.config || !!this.timer || this.stage.classList.contains('wall-mode');
  if (this.timer) { clearInterval(this.timer); this.timer = null; }
  this.config = null;
  this.zonesActive = false;
  this.player.setWallFollower(false);
  if (wasActive) {
    this.clearStageStyle();
    this.player.invalidate(); // re-render cleanly back into normal (non-sync) mode
  }
};

WallController.prototype.emitSync = function () {
  if (!this.config || !this.config.is_leader || !this.canEmit()) return;
  if (this.zonesActive) return;   // zones run on the shared clock; there is no one index to relay
  var s = this.getSocket(); if (!s) return;
  var item = this.player.getCurrentItem();
  if (!item) return;
  var v = this.player.getCurrentVideo();
  var pos = v ? (v.currentTime || 0)
              : Math.max(0, (Date.now() - this.player.getItemStartedAt()) / 1000);
  var msg = {
    device_id: this.getDeviceId(),
    current_index: this.player.getIndex(),
    content_id: item.content_id || null,
    position_sec: pos,
    sent_at: Date.now()
  };
  if (this.config.mode === 'group') { msg.group_id = this.config.group_id; s.emit('group:sync', msg); }
  else { msg.wall_id = this.config.wall_id; s.emit('wall:sync', msg); }
};

WallController.prototype.onSync = function (data) {
  var c = this.config;
  if (!c || c.is_leader || !data) return;
  if (this.zonesActive) return;   // each zone keeps its own place on the shared clock
  var isG = c.mode === 'group';
  if ((isG ? data.group_id : data.wall_id) !== this.syncId(c)) return;
  // Align to the leader's current item.
  if (typeof data.current_index === 'number' && data.current_index !== this.player.getIndex()) {
    this.player.gotoIndex(data.current_index);
  }
  // Hold close to the leader's clock, latency-compensated (mirrors the web player):
  //  > 0.3s  -> hard seek + reset rate
  //  > 0.05s -> nudge playbackRate +/-3% to converge gently
  //  else    -> ride at 1.0x
  var v = this.player.getCurrentVideo();
  if (v && typeof data.position_sec === 'number') {
    var latency = data.sent_at ? Math.max(0, (Date.now() - data.sent_at) / 1000) : 0;
    var target = data.position_sec + latency;
    var drift = (v.currentTime || 0) - target;
    var ad = Math.abs(drift);
    var nowMs = Date.now();
    try {
      if (this.player._isLegacyTizen()) {
        // Walls share one picture across bezels, so tighten the seek threshold to 0.4s there
        // while keeping 1.0s for groups; the 5s cooldown prevents decoder thrashing.
        var seekThresh = isG ? 1.0 : 0.4;
        if (ad > seekThresh && nowMs - (this.lastSeekAt || 0) > 5000 && isFinite(v.duration) && target < v.duration) {
          v.currentTime = target;
          this.lastSeekAt = nowMs;
        }
      } else {
        if (ad > 0.3 && isFinite(v.duration) && target < v.duration) { v.currentTime = target; v.playbackRate = 1.0; }
        else if (ad > 0.05) { v.playbackRate = drift > 0 ? 0.97 : 1.03; }
        else if (v.playbackRate !== 1.0) { v.playbackRate = 1.0; }
      }
    } catch (e) {}
  }
};

WallController.prototype.onSyncRequest = function (data) {
  var c = this.config;
  if (!c || !c.is_leader) return;
  var isG = c.mode === 'group';
  var dataId = data && (isG ? data.group_id : data.wall_id);
  if (dataId && dataId !== this.syncId(c)) return;
  this.emitSync();
};

/* GroupSyncController — clock/schedule group sync for the Tizen player. Mirrors the WEB player's
 * groupScheduleTick (server/player/index.html). Unlike WallController there is NO leader and NO
 * server relay: every same-playlist member lays the deterministic playlist schedule (each item
 * occupies durationMs, in order, dayparted items skipped) on a server-DISCIPLINED clock and derives
 * the identical (index, position) locally. That is offline-native (no server at play-time) and
 * cannot go split-brain. Reuses the player's wallFollower mode (loop + no auto-advance).
 */
function GroupSyncController(player, getOffsetMs, report) {
  this.player = player;
  this.getOffsetMs = getOffsetMs;   // () -> smoothed clock offset in ms (server is the time authority)
  this.report = report;             // (level, msg) -> dashboard live-log
  this.groupId = null;
  this.timer = null;
  this.dbgLast = 0;
  // A fresh item snaps ONCE to the exact schedule position (load-and-hold) instead of nudging away
  // the ~0.3s load offset over ~10s. Steady-state drift rides the gentle nudge afterward.
  this.alignPending = true;
  this.lastAlignedIndex = -1;
}
GroupSyncController.prototype.active = function () { return !!this.groupId; };
GroupSyncController.prototype.syncedNow = function () { return Date.now() + (this.getOffsetMs() || 0); };
// Same daypart filter as solo playback; the slot rule itself is stClockSlots (shared with wall zones,
// and canonical across the web + Android engines: max(1,dur||10)*1000, dwell-0 live HLS ineligible).
GroupSyncController.prototype.slots = function () {
  var p = this.player;
  return stClockSlots(p.items, function (it) { return p.scheduleAllows(it); });
};
GroupSyncController.prototype.target = function () {
  // nextIndex + secToBoundary drive the double buffer (preload the upcoming clip a few s early).
  var p = this.player;
  return stClockTarget(p.items, this.syncedNow(), function (it) { return p.scheduleAllows(it); });
};
GroupSyncController.prototype.tick = function () {
  if (!this.groupId || !this.player.items.length) return;
  // No target means every item is currently outside its daypart. Returning here left the whole
  // group displaying (or looping) whatever was in-window last, out of hours — while an identical
  // ungrouped screen correctly showed the idle card. Group members are schedule-driven, so no
  // renderer arms a timer and nothing else was watching for this.
  var t = this.target();
  if (!t) {
    if (this.player.hasContentOnScreen()) this.player.nothingScheduled();
    return;
  }
  // Double buffer: warm the next clip ~6s before the boundary (once per boundary).
  if (t.nextIndex !== t.index && t.secToBoundary >= 0 && t.secToBoundary <= 6) {
    this.player.preloadVideo(t.nextIndex);   // warm next clip (video-only; no-ops otherwise)
    this.player.preloadImage(t.nextIndex);   // #187: warm next image (image-only; separate buffer)
  }
  var action = 'hold';
  if (t.index !== this.player.getIndex()) {
    this.player.gotoIndex(t.index); action = 'jump>' + t.index;
  } else {
    var v = this.player.getCurrentVideo();
    if (v && isFinite(v.duration) && v.duration > 0) {
      var target = t.posSec % v.duration;                        // loop-safe when slot > clip length
      if (this.player.getIndex() !== this.lastAlignedIndex) this.alignPending = true;
      var aligning = this.alignPending;
      // stDriftCorrect: align once on a fresh item, then seek (with a cooldown) / nudge / ride.
      // On Tizen < 5.0 (Chromium 56), mutating playbackRate (0.97/1.03) and frequent hard seeks
      // flush the hardware decoder and cause severe stutter / backward jumps.
      var driftOpts = this.player._isLegacyTizen() ? { noRateNudge: true, seekThresholdSec: 1.0, seekCooldownMs: 5000 } : null;
      try { action = stDriftCorrect(v, target, this, Date.now(), driftOpts); } catch (e) {}
      if (aligning && !this.alignPending) this.lastAlignedIndex = this.player.getIndex();
    }
  }
  // Log discrete corrections (jump/align/seek) immediately so the transition is visible; only the
  // routine steady-state line (hold/nudge) is throttled — else the one-tick "align" on load reads
  // misleadingly (sampled over by a later hold/nudge).
  var now = Date.now();
  var discrete = action.indexOf('jump') === 0 || action.indexOf('align') === 0 || action.indexOf('seek') === 0;
  if ((discrete || now - this.dbgLast > 1000) && this.report) {
    this.dbgLast = now;
    this.report('info', 'idx=' + this.player.getIndex() + ' tgt=' + t.index + ' pos=' + t.posSec.toFixed(2) + ' off=' + (this.getOffsetMs() || 0) + 'ms ' + action);
  }
};
GroupSyncController.prototype.apply = function (groupId) {
  var first = !this.groupId;
  this.groupId = groupId;
  this.alignPending = true; this.lastAlignedIndex = -1;   // snap the first item into sync on entry
  this.player.setWallFollower(true);   // group member: loop + no local auto-advance (schedule drives)
  this.player.invalidate();            // force a clean re-render into follower semantics
  this.tick();                         // align immediately from the cached clock offset
  if (this.timer) clearInterval(this.timer);
  var self = this;
  this.timer = setInterval(function () { self.tick(); }, 250);   // 4Hz local correction
  if (this.report) this.report('info', 'group-sync ' + (first ? 'entered' : 'refresh') + ' group=' + String(groupId).slice(0, 8) + ' off=' + (this.getOffsetMs() || 0) + 'ms');
};
GroupSyncController.prototype.exit = function () {
  if (!this.groupId && !this.timer) return;
  if (this.timer) { clearInterval(this.timer); this.timer = null; }
  this.groupId = null;
  this.player.setWallFollower(false);
  this.player.invalidate();
  this.player._takePreload(this.player.preloadIdx);   // drop any warmed next-clip element
  this.player._releasePreloadImage();                 // #187: drop any warmed next-image bitmap
  if (this.report) this.report('info', 'group-sync exited');
};

/* WallZoneRenderer — a VIDEO WALL's own layout (wall zones). Mirrors the web player's
 * renderWallZones / wallZoneTick / mountWallZoneItem (server/player/index.html), which is the
 * behavioural reference; the server half is server/lib/wall-layout.js + the wall block in
 * server/ws/deviceSocket.js.
 *
 * Contract: wall_config.canvas_layout = true means payload.layout is the WALL's layout, its zones in
 * percent of the wall's PLAYER RECT. WallController.styleStage already positions the shared #stage as
 * that rect (vw/vh, rotation included), so a zone placed in percent of #stage lands on the right
 * pixels of every panel — including one that straddles a seam. This panel only builds the zones
 * that intersect its own screen_rect (nothing is decoded that cannot be seen).
 *
 * Each zone runs on the SHARED CLOCK (server-disciplined, the same offset group sync uses): there is
 * no leader relay, so a panel that joins, reboots or drops off the network lands on the same item and
 * the same frame as its neighbours by arithmetic alone. Slots use the canonical stClockSlots rule;
 * drift correction is stDriftCorrect, per zone, at 4 Hz.
 *
 * ⚠️ Zone video is ALWAYS an HTML5 <video>, never AVPlay. AVPlay draws on a hardware plane addressed
 * by setDisplayRect in SCREEN coordinates; CSS cannot crop or transform it, so a zone that spans a
 * seam (or a rotated panel) would come out at the wrong size in the wrong place.
 */
var WZ_LIVE_MIME = 'video/hls';
function WallZoneRenderer(stageEl, getBase, getDeviceId, getNowMs, report) {
  this.stage = stageEl;
  this.getBase = getBase;
  this.getDeviceId = getDeviceId || function () { return ''; };
  this.getNowMs = getNowMs || function () { return Date.now(); };
  this.report = report || null;
  this.timezone = null;
  this.layout = null;
  this.config = null;
  this.items = [];
  this.zones = [];       // per visible zone: { zone, div, audio, index, key, video, alignPending, lastSeekAt }
  this.timer = null;
  this.sig = '';
  this.built = false;
}

// Wall zones apply when the server says the layout is on the wall AND it really has zones (>= 2;
// one zone is just the wall canvas, which the plain wall path already draws).
WallZoneRenderer.wanted = function (wallConfig, layout) {
  return !!(wallConfig && wallConfig.canvas_layout && layout && Array.isArray(layout.zones) && layout.zones.length > 1);
};
WallZoneRenderer.playable = function (a) { return !!(a && (a.content_id || a.widget_id || a.remote_url)); };

// Zone membership, the web renderZones rules: an item on a zone this layout does not have shares the
// LARGEST zone; unassigned items fill the first zone (layout order) that has nothing of its own.
WallZoneRenderer.buckets = function (zones, items) {
  var valid = {}, i;
  for (i = 0; i < zones.length; i++) valid[zones[i].id] = true;
  var area = function (z) { return (Number(z.width_percent) || 0) * (Number(z.height_percent) || 0); };
  var largest = zones[0];
  for (i = 1; i < zones.length; i++) if (area(zones[i]) > area(largest)) largest = zones[i];
  var by = {};
  for (i = 0; i < (items || []).length; i++) {
    var a = items[i];
    if (!WallZoneRenderer.playable(a)) continue;
    var zid = a.zone_id || '__none__';
    if (a.zone_id && !valid[a.zone_id]) zid = largest.id;
    (by[zid] = by[zid] || []).push(a);
  }
  var bySort = function (x, y) { return (x.sort_order || 0) - (y.sort_order || 0); };
  for (var k in by) if (by.hasOwnProperty(k)) by[k].sort(bySort);
  var out = {}, unassignedUsed = false;
  for (i = 0; i < zones.length; i++) {
    var list = by[zones[i].id];
    if ((!list || !list.length) && !unassignedUsed && by.__none__) { unassignedUsed = true; list = by.__none__; }
    out[zones[i].id] = list || [];
  }
  return out;
};

// A zone's rect on the wall CANVAS (the coordinate space screen_rect is in).
WallZoneRenderer.zoneRect = function (zone, p) {
  return {
    x: p.x + (Number(zone.x_percent) || 0) / 100 * p.w, y: p.y + (Number(zone.y_percent) || 0) / 100 * p.h,
    w: (Number(zone.width_percent) || 0) / 100 * p.w, h: (Number(zone.height_percent) || 0) / 100 * p.h
  };
};
WallZoneRenderer.intersects = function (r, s) {
  return r.x < s.x + s.w && s.x < r.x + r.w && r.y < s.y + s.h && s.y < r.y + r.h;
};
WallZoneRenderer.zoneVisible = function (zone, config) {
  var p = config && config.player_rect, s = config && config.screen_rect;
  if (!p || !s || !s.w || !s.h) return true;   // no geometry to judge by: draw it rather than lose it
  return WallZoneRenderer.intersects(WallZoneRenderer.zoneRect(zone, p), s);
};
/*
 * ⚠️ Loop a clip ONLY if it is shorter than its slot. A clip as long as its slot (the usual case:
 * duration_sec defaults to the clip length) that loops wraps to frame 0 a few ms before the clock
 * moves the zone on — so a FREEZE hold after it freezes the FIRST frame, not the last (found on the
 * web player). Not looping, it ends and stays on its last frame until the boundary.
 */
WallZoneRenderer.shouldLoop = function (durationSec, slotSec) { return durationSec < slotSec - 0.3; };
// Same rule as the web player's itemFit, so a mixed wall frames a zone identically: the item's
// fit_mode, else the zone's, else contain.
WallZoneRenderer.fit = function (item, zone) {
  var m = String((item && item.fit_mode) || (zone && zone.fit_mode) || 'contain').toLowerCase();
  return (m === 'cover' || m === 'fill' || m === 'contain') ? m : 'contain';
};
// The audio rule: one panel voices each zone (the server's audio_zones list); a per-item mute wins.
WallZoneRenderer.muted = function (zoneAudio, item) { return !zoneAudio || !!(item && item.muted); };
WallZoneRenderer.itemKey = function (a) {
  return a ? [a.content_id || '', a.widget_id || '', a.widget_rev || 0, a.remote_url || '', a.content_rev || '',
    a.mime_type || '', a.fit_mode || '', a.muted ? 1 : 0, a.transparent_bg ? 't' : ''].join('|') : '';
};

WallZoneRenderer.prototype.active = function () { return this.built; };
WallZoneRenderer.prototype.setTimezone = function (tz) { this.timezone = tz || null; };
WallZoneRenderer.prototype.invalidate = function () { this.sig = ''; };
WallZoneRenderer.prototype.allows = ZoneRenderer.prototype.allows;
WallZoneRenderer.prototype.contentUrl = ZoneRenderer.prototype.contentUrl;   // cache-aware, rev-checked

WallZoneRenderer.prototype.signature = function (layout, config) {
  var c = config || {}, s = c.screen_rect || {}, p = c.player_rect || {};
  var zs = (layout.zones || []).map(function (z) {
    return [z.id, z.x_percent, z.y_percent, z.width_percent, z.height_percent, z.z_index, z.fit_mode, z.background_color];
  });
  // canvas_layout + audio_zones are part of the key: change which zones this panel voices (or the
  // wall geometry) and nothing in the item list changes, but the zones must be rebuilt.
  return JSON.stringify([layout.id || '', zs, c.wall_id || '', c.rotation || 0, [s.x, s.y, s.w, s.h], [p.x, p.y, p.w, p.h],
    c.canvas_layout ? 1 : 0, (c.audio_zones || []).slice().sort()]);
};

WallZoneRenderer.prototype.render = function (layout, assignments, config) {
  this.layout = layout;
  this.config = config;
  this.items = (Array.isArray(assignments) ? assignments : []).filter(WallZoneRenderer.playable);
  var sig = this.signature(layout, config);
  // Same zones, same wall: keep everything playing. The tick picks up new items / durations itself
  // (a changed item at a zone's slot changes that zone's key and remounts only that zone).
  if (sig === this.sig && this.built) { this.tick(); return; }
  this.clear();
  this.sig = sig;
  this.built = true;
  var audio = {};
  var az = Array.isArray(config.audio_zones) ? config.audio_zones : [];
  for (var i = 0; i < az.length; i++) audio[az[i]] = true;
  var self = this;
  layout.zones.forEach(function (zone) {
    if (!WallZoneRenderer.zoneVisible(zone, config)) return;
    var div = document.createElement('div');
    div.className = 'wall-zone';
    var st = div.style;
    st.position = 'absolute';
    st.left = zrNum(zone.x_percent, 0) + '%'; st.top = zrNum(zone.y_percent, 0) + '%';
    st.width = zrNum(zone.width_percent, 100) + '%'; st.height = zrNum(zone.height_percent, 100) + '%';
    st.overflow = 'hidden';
    st.zIndex = String(zrNum(zone.z_index, 0));
    st.background = zone.background_color || 'transparent';
    self.stage.appendChild(div);
    self.zones.push({ zone: zone, div: div, audio: !!audio[zone.id], index: -1, key: null, video: null, alignPending: true, lastSeekAt: 0 });
  });
  if (this.report) this.report('info', 'wall zones: ' + this.zones.length + '/' + layout.zones.length + ' visible on this panel, audio for ' + az.length);
  if (!this.zones.length) return;
  this.tick();
  this.timer = setInterval(function () { self.tick(); }, 250);
};

WallZoneRenderer.prototype.release = function (zs) {
  var vids = zs.div.querySelectorAll ? zs.div.querySelectorAll('video') : [];
  for (var i = 0; i < vids.length; i++) {
    try { vids[i].onended = null; vids[i].onerror = null; vids[i].pause(); vids[i].removeAttribute('src'); vids[i].load(); } catch (e) {}
  }
  zs.div.innerHTML = '';
  zs.video = null; zs.index = -1; zs.key = null;
};

// Leaving wall-zone mode (layout cleared, wall left, emergency, suspension, teardown).
WallZoneRenderer.prototype.clear = function () {
  if (this.timer) { clearInterval(this.timer); this.timer = null; }
  for (var i = 0; i < this.zones.length; i++) this.release(this.zones[i]);
  this.zones = [];
  this.sig = '';
  if (this.built) this.stage.innerHTML = '';
  this.built = false;
};

WallZoneRenderer.prototype.tick = function () {
  if (!this.zones.length || !this.layout) return;
  var self = this;
  var allows = function (it) { return self.allows(it); };
  var now = this.getNowMs();
  var buckets = WallZoneRenderer.buckets(this.layout.zones, this.items);
  for (var i = 0; i < this.zones.length; i++) {
    var zs = this.zones[i];
    var items = buckets[zs.zone.id] || [];
    var t = stClockTarget(items, now, allows);
    if (!t) { if (zs.index !== -1 || zs.div.firstChild) this.release(zs); continue; }
    var item = items[t.index];
    // A video CLIP remounts each pass of the loop (cycle), so a one-slot zone restarts its clip at the
    // boundary instead of holding the ended clip's last frame forever. Not live, not images/widgets.
    var mime = (item && item.mime_type) || '';
    var isClip = (mime.indexOf('video/') === 0 && mime !== WZ_LIVE_MIME) || stIsAudio(item);
    var key = t.index + '|' + WallZoneRenderer.itemKey(item) + (isClip ? '|c' + t.cycle : '');
    if (key !== zs.key) {
      if (((item.widget_id && !item.content_id) || item.mime_type === BUNDLE_MIME) && !stCanShow(item, this.getBase(), this.getDeviceId())) continue;   // Signing (js/trust.js): keep the old one, look again next tick
      this.mount(zs, item, t, items[t.prevIndex]);
      zs.key = key; zs.index = t.index;
      zs.alignPending = true;
      continue;
    }
    var v = zs.video;
    if (!v || !isFinite(v.duration) || v.duration <= 0) continue;
    // A clip that does not loop (it is about as long as its slot) is past its end: leave it on its
    // last frame. Correcting against posSec % duration here would seek it back to the start.
    if (!v.loop && t.posSec >= v.duration - 0.05) continue;
    try { stDriftCorrect(v, t.posSec % v.duration, zs, Date.now()); } catch (e) {}
  }
};

// Build one item's element for a zone. Returns { el, video } (video = the element to clock-align,
// null for anything that is not aligned), or null when the zone should just show its background.
WallZoneRenderer.prototype.element = function (zs, a, opts) {
  var mime = a.mime_type || '';
  var fit = WallZoneRenderer.fit(a, zs.zone);
  if (stIsHold(a)) return null;   // never a URL: hold://… has no file
  if (a.widget_id && !a.content_id) {
    var wzHeld = stHeldWidget(a, this.getBase(), null);   // #939 (a wall never ends a slide early)
    var wzfSrc = this.getBase() + '/api/widgets/' + a.widget_id + '/render' + (this.getDeviceId() ? '?device=' + encodeURIComponent(this.getDeviceId()) : '?d=') + '&rev=' + (a.widget_rev || 0) + (a.transparent_bg ? '&transparent=1' : '');
    var wzf = zrFrame(null);
    if (wzHeld) stMountHeld(wzf, wzHeld);
    if ((!wzHeld || wzHeld.old) && !stMountChecked(wzf, a, wzfSrc, this.getBase(), this.getDeviceId(), null, wzHeld) && !wzHeld) wzf.src = wzfSrc;
    // "Now serving" chime: the wall's audio rule (one panel voices each zone), then the live mute
    // and the item's flag, exactly as WallZoneRenderer.muted decides for this zone's video.
    stRegisterChimeFrame(wzf, function () { return StQueueChime.silent({ follower: !zs.audio, liveMuted: stLiveMuteFor(a), itemMuted: !!a.muted }); });
    return { el: wzf, video: null };
  }
  if (mime === BUNDLE_MIME) {
    var bf = stBundleFrame(a, this.getBase(), this.getDeviceId());
    return { el: bf, video: null };
  }
  var src = this.contentUrl(a);
  if (!src || /^hold:/i.test(src)) return null;
  if (mime.indexOf('image/') === 0) {
    var img = document.createElement('img');
    img.className = fit;
    img.style.objectFit = fit;
    img.src = src;
    return { el: img, video: null };
  }
  // YouTube cannot be clock-aligned and HDMI IN is not a Tizen source: the zone shows its background.
  // Audio is a clip with no picture (see stIsAudio): clock-aligned and voiced by the audio_zones
  // rule like any clip. A freeze after it has no last frame to keep, so the zone shows its background.
  var isAudio = stIsAudio(a);
  if (isAudio && opts && opts.frozenAtEnd) return null;
  if (isAudio || (mime.indexOf('video/') === 0 && mime !== 'video/youtube' && mime !== 'video/hdmi-in')) {
    var v = document.createElement('video');   // ⚠️ never AVPlay in a wall zone (see the header)
    v.className = fit;
    v.style.objectFit = fit;
    if (isAudio) v.style.cssText = ST_AUDIO_EL_CSS;
    v.setAttribute('playsinline', '');
    v.preload = 'auto';
    v.muted = WallZoneRenderer.muted(zs.audio, a);
    if (mime === WZ_LIVE_MIME) {   // live: nothing to align, it just plays
      v.autoplay = true;
      v.src = src;
      return { el: v, video: null };
    }
    v.loop = true;   // until loadedmetadata knows the clip length (see shouldLoop)
    if (opts && opts.frozenAtEnd) {
      v.autoplay = false;
      v.muted = true;
      v.addEventListener('loadedmetadata', function () {
        try { v.currentTime = Math.max(0, (v.duration || 0) - 0.05); v.pause(); } catch (e) {}
      }, { once: true });
      v.src = src;
      return { el: v, video: null };
    }
    v.autoplay = true;
    v.src = src;
    return { el: v, video: v };
  }
  return null;
};

function wzPlay(v) {
  try {
    var p = v.play();
    if (p && typeof p.then === 'function') p.catch(function () { try { v.muted = true; var q = v.play(); if (q && q.catch) q.catch(function () {}); } catch (e) {} });
  } catch (e) {}
}

WallZoneRenderer.prototype.mount = function (zs, a, t, prevItem) {
  // FREEZE keeps the zone's current picture up, paused. A panel that arrives mid-hold has nothing to
  // keep, so it builds the PREVIOUS slot's item at its last frame — what its neighbours are showing.
  if (stIsHold(a)) {
    if (stHoldMode(a) === 'freeze') {
      if (zs.div.firstChild) {
        var vids = zs.div.querySelectorAll ? zs.div.querySelectorAll('video') : [];
        for (var i = 0; i < vids.length; i++) { try { vids[i].onended = null; vids[i].pause(); } catch (e) {} }
        zs.video = null;
        return;
      }
      if (prevItem && !stIsHold(prevItem)) {
        var frozen = this.element(zs, prevItem, { frozenAtEnd: true });
        if (frozen) zs.div.appendChild(frozen.el);
      }
      zs.video = null;
      return;
    }
    this.release(zs);   // BLANK: the zone's background
    return;
  }
  var built = this.element(zs, a, null);
  if (!built) { this.release(zs); return; }
  // Buffered swap: the new element mounts underneath, invisible, and replaces the old one once it has
  // something to show — no black blink at every boundary in a zone.
  var old = Array.prototype.slice.call(zs.div.children || []);
  var el = built.el;
  el.style.opacity = '0';
  zs.div.appendChild(el);
  var done = false;
  var reveal = function () {
    if (done || el.__stWait) return; done = true;       // __stWait: a checked page is not in its frame yet
    el.style.opacity = '1';
    for (var k = 0; k < old.length; k++) {
      var o = old[k];
      if (o.tagName === 'VIDEO') { try { o.onended = null; o.onerror = null; o.pause(); o.removeAttribute('src'); o.load(); } catch (e) {} }
      try { if (o.parentNode) o.parentNode.removeChild(o); } catch (e) {}
    }
  };
  if (el.tagName === 'VIDEO') el.addEventListener('loadeddata', reveal, { once: true });
  else if (el.tagName === 'IMG') { el.onload = reveal; el.onerror = reveal; }
  else if (el.tagName === 'IFRAME') el.addEventListener('load', reveal);
  setTimeout(reveal, 1500);
  zs.video = built.video;
  var v = built.video;
  if (v) {
    var self = this;
    var mountedAt = Date.now();
    // Start where the clock says, not at 0: a panel that joins mid-clip lands on the same frame.
    v.addEventListener('loadedmetadata', function () {
      if (zs.video !== v) return;   // superseded before it loaded
      try {
        var d = v.duration;
        if (isFinite(d) && d > 0) {
          var pos = t.posSec + (Date.now() - mountedAt) / 1000;
          v.loop = WallZoneRenderer.shouldLoop(d, t.slotSec);
          if (v.loop) v.currentTime = pos % d;
          else if (pos >= d - 0.05) { v.currentTime = Math.max(0, d - 0.05); v.pause(); }   // joined after its end
          else v.currentTime = pos;
        }
      } catch (e) {}
    }, { once: true });
    wzPlay(v);
  } else if (el.tagName === 'VIDEO' && el.autoplay) {
    wzPlay(el);
  }
};
