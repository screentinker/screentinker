'use strict';

/*
 * #1192: the screens a limited person may choose a playlist for (docs/scoped-roles.md).
 *
 *   GET  /api/my-screens                  the granted screens: name, online or not, what they play
 *   PUT  /api/my-screens/:id/playlist     { playlist_id }: play one of their playlists there
 *
 * ⚠️ A SMALL DOOR ON PURPOSE. /api/devices stays refused for a limited person: its thirty-odd routes
 * hold commands, remote control, addresses, tokens, reports and moves. This one can do two things, and
 * says about a screen only what is listed in `present`. A person who is not limited is sent to
 * /api/devices (404 here), so there is one set of rules to judge and not two.
 */
const express = require('express');
const router = express.Router();
// Abuse backstop (lib/backstop-limiter.js): already counted app-wide; here so this router is never unguarded.
router.use(require('../lib/backstop-limiter'));
const { db } = require('../db/database');
const rscope = require('../lib/resource-scope');
const corpGuard = require('../lib/corporate/guard');
const { denyReadOnly } = require('../lib/tenancy');

const NOT_FOUND = { error: 'Screen not found' };

function limited(req, res, next) {
  const scope = req.workspaceId ? rscope.scopeFor(db, req, req.workspaceId) : null;
  if (!scope) return res.status(404).json({ error: 'Not found' });
  req.myScope = scope;
  next();
}

/** What a limited person learns about a granted screen: a playlist by name only when it is theirs. */
function present(row, scope) {
  const mandated = !!corpGuard.activeMandateFor(db, row.id);
  const own = row.playlist_id && scope.playlists.has(row.playlist_id);
  return {
    id: row.id,
    name: row.name,
    online: row.status === 'online',
    playlist: own ? { id: row.playlist_id, name: row.playlist_name } : null,
    plays_other: !!row.playlist_id && !own,
    locked: mandated ? 'head_office' : (row.wall_id ? 'wall' : null),
    scheduled: row.source === 'schedule',
  };
}

const SELECT = `SELECT d.id, d.name, d.status, d.wall_id, r.playlist_id, r.source, p.name AS playlist_name
  FROM devices d
  LEFT JOIN device_resolved_playlist r ON r.device_id = d.id
  LEFT JOIN playlists p ON p.id = r.playlist_id
  WHERE d.workspace_id = ? AND d.id IN (SELECT value FROM json_each(?))
  ORDER BY d.name COLLATE NOCASE, d.id`;

router.get('/', limited, (req, res) => {
  const scope = req.myScope;
  res.json(db.prepare(SELECT).all(req.workspaceId, JSON.stringify([...scope.screens])).map((r) => present(r, scope)));
});

router.put('/:id/playlist', limited, (req, res) => {
  const scope = req.myScope;
  if (!scope.screens.has(String(req.params.id))) return res.status(404).json(NOT_FOUND);
  if (denyReadOnly(req, res)) return;
  const playlistId = req.body && req.body.playlist_id;
  if (typeof playlistId !== 'string' || !playlistId) return res.status(400).json({ error: 'playlist_id required' });
  if (!scope.playlists.has(playlistId)) return res.status(404).json({ error: 'Playlist not found' });
  const device = db.prepare('SELECT id, wall_id FROM devices WHERE id = ? AND workspace_id = ?').get(req.params.id, req.workspaceId);
  const playlist = db.prepare('SELECT id FROM playlists WHERE id = ? AND workspace_id = ?').get(playlistId, req.workspaceId);
  if (!device) return res.status(404).json(NOT_FOUND);
  if (!playlist) return res.status(404).json({ error: 'Playlist not found' });
  // The same two refusals as POST /api/playlists/:id/assign, without naming the wall or the mandate.
  if (device.wall_id) return res.status(409).json({ error: 'This screen is part of a video wall, so it plays the playlist of the wall.', code: 'scope_screen_wall' });
  if (corpGuard.activeMandateFor(db, device.id)) return res.status(409).json({ error: 'Head office decides what this screen plays.', code: 'scope_screen_mandated' });

  db.prepare("UPDATE devices SET playlist_id = ?, playlist_source = 'device' WHERE id = ?").run(playlistId, device.id);
  try {
    const io = req.app.get('io');
    if (io) {
      const { buildPlaylistPayload } = require('../ws/deviceSocket');
      require('../lib/command-queue').queueOrEmitPlaylistUpdate(io.of('/device'), device.id, buildPlaylistPayload);
    }
  } catch (_) { /* the row is the truth; the next connect sends it */ }
  res.json(present(db.prepare(SELECT).get(req.workspaceId, JSON.stringify([device.id])), scope));
});

module.exports = router;
