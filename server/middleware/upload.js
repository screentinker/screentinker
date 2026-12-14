const multer = require('multer');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const config = require('../config');

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, config.contentDir);
  },
  filename: (req, file, cb) => {
    // file.originalname arrives already decoded as UTF-8 (`defParamCharset` below). Don't
    // re-decode it: the old latin1 → utf8 workaround here turned every non-ASCII name into
    // U+FFFD once multer 2 started passing that option through to busboy.
    // Deliberately NOT path.extname(file.originalname): the extension decides how a
    // browser interprets the file, and these are served from the dashboard's own origin,
    // so a caller must not choose it. multer picks the name before any bytes exist, so we
    // land on a neutral `.part` and lib/upload-sniff.finalizeUpload() renames it to a
    // content-derived extension once the bytes are on disk.
    cb(null, `${uuidv4()}.part`);
  }
});

/*
 * ⚠️ THIS GATE READS A HEADER THE CALLER WROTE, so it is a courtesy, not a control. The authority
 * is lib/upload-sniff.finalizeUpload, which reads the bytes on disk and unlinks anything it does
 * not recognise. This exists to reject the obvious early and cheaply.
 *
 * HTML bundles are admitted by EXTENSION as well as mimetype, because browsers are inconsistent
 * about a .wgt: Chrome sends application/octet-stream, some send application/x-zip-compressed, and
 * a few send nothing useful at all. Admitting bare octet-stream on its own would let every curl
 * default upload reach the disk before the sniffer refused it, so the extension has to agree.
 */
const ZIP_MIMETYPES = ['application/zip', 'application/x-zip-compressed', 'application/octet-stream', ''];
const fileFilter = (req, file, cb) => {
  const allowedTypes = [
    'video/mp4', 'video/webm', 'video/avi', 'video/mkv', 'video/mov',
    'video/x-msvideo', 'video/quicktime', 'video/x-matroska',
    'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/bmp',
    // Audio, for slide voiceovers and deck music beds. The prefix test below covers these too;
    // they are named for the same reason the video and image types are — so the list reads as the
    // set this product accepts rather than as whatever the prefix happens to admit.
    'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav', 'audio/x-wav', 'audio/flac', 'audio/x-flac',
  ];
  const looksLikeBundle = /\.(zip|wgt)$/i.test(file.originalname || '')
    && ZIP_MIMETYPES.includes(String(file.mimetype || '').toLowerCase());
  /*
   * Admitted by EXTENSION as well, for the same reason bundles are: callers disagree about media
   * types. A browser sends video/mp4 or audio/mpeg, but plenty of clients send octet-stream — curl
   * sends it for a .wav AND for a .mp4 — and refusing those makes uploading look broken for
   * anything that is not a file picker.
   *
   * ⚠️ EVERY MEDIA KIND, not just audio. This started as an audio-only fallback, which left the
   * product accepting a script-uploaded .wav and refusing the .mp4 beside it — an inconsistency
   * with no reason behind it, found by trying to upload a video from the command line.
   *
   * The extension has to AGREE with an unhelpful type, exactly as for a .wgt: bare octet-stream on
   * its own would let every default upload reach the disk. And the real gate is unchanged either
   * way — finalizeUpload reads the bytes and unlinks anything the magic does not recognise, so a
   * .mp4 full of something else gets no further than this filter lets it.
   */
  const looksLikeMedia = /\.(mp3|m4a|m4b|wav|ogg|oga|opus|flac|mp4|m4v|webm|mkv|mov|avi|mpg|mpeg|jpg|jpeg|png|gif|webp|avif|heic|bmp)$/i
    .test(file.originalname || '')
    && ZIP_MIMETYPES.includes(String(file.mimetype || '').toLowerCase());
  if (allowedTypes.includes(file.mimetype) || file.mimetype.startsWith('video/') || file.mimetype.startsWith('image/')
      || file.mimetype.startsWith('audio/')
      || looksLikeMedia
      || looksLikeBundle) {
    cb(null, true);
  } else {
    // status 400: a refused file is the request's fault (read by lib/api-errors.js).
    cb(Object.assign(new Error('Only audio, video, image and HTML-bundle files are allowed'), { status: 400 }), false);
  }
};

// Browsers and curl send non-ASCII filenames as raw UTF-8 in the plain `filename="..."` param.
// busboy reads params as latin1 unless told otherwise (mojibake: "ü" becomes "Ã¼"), so tell it.
// multer 1 never passed this option on; multer 2 does, and it covers `filename*=` too.
const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: config.maxFileSize },
  defParamCharset: 'utf8'
});

// #216: dedicated uploader for WebVTT subtitle files. The main `fileFilter` only allows
// video/image, so subtitles need their own instance. Written into the same content dir
// (served at /uploads/content/<file>) with a .vtt name; capped small — subtitles are tiny.
// A refused file type is the request's fault: status 400 is what lib/api-errors.js answers with
// (a bare Error would come back as a 500), the same as the main filter above.
const badType = (msg) => Object.assign(new Error(msg), { status: 400 });

const subtitleStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, config.contentDir),
  filename: (req, file, cb) => cb(null, `${uuidv4()}.vtt`),
});
const subtitleUpload = multer({
  storage: subtitleStorage,
  limits: { fileSize: 2 * 1024 * 1024 }, // 2MB — generous for a subtitle track
  fileFilter: (req, file, cb) => {
    // Browsers send .vtt as text/vtt; some send text/plain or application/octet-stream.
    // Gate on the extension (authoritative here) plus those benign text mimetypes.
    const okExt = /\.vtt$/i.test(file.originalname || '');
    const okMime = ['text/vtt', 'text/plain', 'application/octet-stream'].includes(file.mimetype);
    if (okExt && okMime) return cb(null, true);
    cb(badType('Only .vtt subtitle files are allowed'), false);
  },
});
upload.subtitleUpload = subtitleUpload;

// Visitor audio sync: per-language narration tracks for a video. Like subtitleUpload, a dedicated
// instance so the main video/image filter does not apply and the audio bytes skip the batch sniffer
// the same way subtitles do. Accepts `audio` (required) plus an optional `caption` .vtt via .fields();
// each lands in contentDir with a uuid name (served at /uploads/content/<file>).
const AUDIO_TRACK_EXT = /\.(mp3|m4a|m4b|aac|ogg|oga|opus|wav|flac)$/i;
const audioTrackUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, config.contentDir),
    filename: (req, file, cb) => {
      if (file.fieldname === 'caption') return cb(null, `${uuidv4()}.vtt`);
      const m = AUDIO_TRACK_EXT.exec(file.originalname || '');
      cb(null, `${uuidv4()}${m ? m[0].toLowerCase() : '.m4a'}`);
    },
  }),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB per language track
  fileFilter: (req, file, cb) => {
    if (file.fieldname === 'caption') {
      const ok = /\.vtt$/i.test(file.originalname || '')
        && ['text/vtt', 'text/plain', 'application/octet-stream'].includes(file.mimetype);
      return ok ? cb(null, true) : cb(badType('Caption must be a .vtt file'), false);
    }
    const okExt = AUDIO_TRACK_EXT.test(file.originalname || '');
    const okMime = String(file.mimetype || '').startsWith('audio/')
      || ['application/ogg', 'application/octet-stream', ''].includes(file.mimetype);
    return (okExt && okMime) ? cb(null, true) : cb(badType('Audio must be an mp3/m4a/aac/ogg/wav/flac file'), false);
  },
});
upload.audioTrackUpload = audioTrackUpload;

module.exports = upload;
