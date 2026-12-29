CREATE TABLE IF NOT EXISTS plans (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    display_name    TEXT NOT NULL,
    max_devices     INTEGER NOT NULL DEFAULT 2,
    max_storage_mb  INTEGER NOT NULL DEFAULT 500,
    remote_control  INTEGER NOT NULL DEFAULT 0,
    remote_url      INTEGER NOT NULL DEFAULT 0,
    priority_support INTEGER NOT NULL DEFAULT 0,
    price_monthly   REAL NOT NULL DEFAULT 0,
    price_yearly    REAL NOT NULL DEFAULT 0,
    stripe_monthly_id TEXT,
    stripe_yearly_id  TEXT,
    sort_order      INTEGER NOT NULL DEFAULT 0,
    active          INTEGER NOT NULL DEFAULT 1
);

-- Default plans
INSERT OR IGNORE INTO plans (id, name, display_name, max_devices, max_storage_mb, remote_control, remote_url, priority_support, price_monthly, price_yearly, sort_order)
VALUES
  ('free',       'free',       'Free',       2,    500,   0, 0, 0, 0,     0,     0),
  ('starter',    'starter',    'Starter',    8,    2048,  1, 0, 0, 9.99,  99,    1),
  ('pro',        'pro',        'Pro',        25,   10240, 1, 1, 0, 24.99, 249,   2),
  ('enterprise', 'enterprise', 'Enterprise', -1,   -1,    1, 1, 1, 49.99, 499,   3);

CREATE TABLE IF NOT EXISTS users (
    id              TEXT PRIMARY KEY,
    email           TEXT UNIQUE NOT NULL,
    name            TEXT NOT NULL DEFAULT '',
    password_hash   TEXT,
    auth_provider   TEXT NOT NULL DEFAULT 'local',
    provider_id     TEXT,
    avatar_url      TEXT,
    role            TEXT NOT NULL DEFAULT 'user',
    plan_id         TEXT DEFAULT 'free' REFERENCES plans(id),
    stripe_customer_id TEXT,
    stripe_subscription_id TEXT,
    subscription_status TEXT DEFAULT 'active',
    subscription_ends  INTEGER,
    -- #100: TOTP MFA (opt-in, local accounts only). totp_secret_enc is secretbox-
    -- encrypted (REVERSIBLE - the server recomputes codes). totp_last_step blocks
    -- intra-window replay (a code from an already-consumed 30s step is rejected).
    totp_secret_enc TEXT,
    totp_enabled    INTEGER NOT NULL DEFAULT 0,
    totp_last_step  INTEGER NOT NULL DEFAULT 0,
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    updated_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

-- #100: single-use TOTP recovery codes. SHA-256 hashed (same discipline as
-- api_tokens.token_hash); plaintext shown once at enrollment. used_at NULL = available.
CREATE TABLE IF NOT EXISTS totp_recovery_codes (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash   TEXT NOT NULL,
    created_at  INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    used_at     INTEGER
);
CREATE INDEX IF NOT EXISTS idx_totp_recovery_user ON totp_recovery_codes(user_id);

CREATE TABLE IF NOT EXISTS devices (
    id              TEXT PRIMARY KEY,
    user_id         TEXT REFERENCES users(id),
    name            TEXT NOT NULL DEFAULT 'Unnamed Display',
    pairing_code    TEXT UNIQUE,
    settings_pin    TEXT,
    status          TEXT NOT NULL DEFAULT 'offline',
    blocked         INTEGER NOT NULL DEFAULT 0,
    last_heartbeat  INTEGER,
    ip_address      TEXT,
    android_version TEXT,
    app_version     TEXT,
    screen_width    INTEGER,
    screen_height   INTEGER,
    playlist_id     TEXT REFERENCES playlists(id) ON DELETE SET NULL,
    -- embedded-renderer: JSON screen profile for MCU clients (see lib/embedded-profiles.js)
    screen_profile  TEXT,
    -- embedded-renderer: one-time secret for claim polling security
    claim_secret    TEXT,
    orientation     TEXT DEFAULT 'landscape',
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    updated_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS device_telemetry (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id       TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    battery_level   INTEGER,
    battery_charging INTEGER NOT NULL DEFAULT 0,
    storage_free_mb INTEGER,
    storage_total_mb INTEGER,
    ram_free_mb     INTEGER,
    ram_total_mb    INTEGER,
    cpu_usage       REAL,
    wifi_ssid       TEXT,
    wifi_rssi       INTEGER,
    uptime_seconds  INTEGER,
    power_source    TEXT,
    temperature_c   REAL,
    humidity        REAL,
    reported_at     INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

CREATE INDEX IF NOT EXISTS idx_telemetry_device ON device_telemetry(device_id, reported_at DESC);

CREATE TABLE IF NOT EXISTS content (
    id              TEXT PRIMARY KEY,
    user_id         TEXT REFERENCES users(id),
    filename        TEXT NOT NULL,
    filepath        TEXT NOT NULL DEFAULT '',
    mime_type       TEXT NOT NULL,
    file_size       INTEGER NOT NULL DEFAULT 0,
    duration_sec    REAL,
    thumbnail_path  TEXT,
    width           INTEGER,
    height          INTEGER,
    remote_url      TEXT,
    -- Tags: JSON string array. Meta: JSON object. Copied onto the published snapshot
    -- so a screen can skip on them with the WAN down.
    tags            TEXT,
    meta            TEXT,
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    -- Bumped whenever the BYTES change (PUT /:id/replace). Players cache media by id, and an id
    -- whose bytes changed underneath them is the one way a cached asset can be stale forever: the
    -- URL is identical, so every offline cache we have would keep serving the old file. This is
    -- what makes the URL differ exactly when the content differs.
    updated_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS assignments (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id       TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    content_id      TEXT REFERENCES content(id) ON DELETE CASCADE,
    widget_id       TEXT REFERENCES widgets(id) ON DELETE CASCADE,
    zone_id         TEXT,
    sort_order      INTEGER NOT NULL DEFAULT 0,
    duration_sec    INTEGER NOT NULL DEFAULT 10,
    schedule_start  TEXT,
    schedule_end    TEXT,
    schedule_days   TEXT,
    enabled         INTEGER NOT NULL DEFAULT 1,
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS screenshots (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id       TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    filepath        TEXT NOT NULL,
    captured_at     INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

CREATE INDEX IF NOT EXISTS idx_screenshots_device ON screenshots(device_id, captured_at DESC);

-- ===================== LAYOUTS & ZONES =====================

CREATE TABLE IF NOT EXISTS layouts (
    id              TEXT PRIMARY KEY,
    user_id         TEXT REFERENCES users(id),
    team_id         TEXT,
    name            TEXT NOT NULL,
    width           INTEGER NOT NULL DEFAULT 1920,
    height          INTEGER NOT NULL DEFAULT 1080,
    is_template     INTEGER NOT NULL DEFAULT 0,
    template_category TEXT,
    thumbnail_data  TEXT,
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    updated_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS layout_zones (
    id              TEXT PRIMARY KEY,
    layout_id       TEXT NOT NULL REFERENCES layouts(id) ON DELETE CASCADE,
    name            TEXT NOT NULL DEFAULT 'Zone',
    x_percent       REAL NOT NULL DEFAULT 0,
    y_percent       REAL NOT NULL DEFAULT 0,
    width_percent   REAL NOT NULL DEFAULT 100,
    height_percent  REAL NOT NULL DEFAULT 100,
    z_index         INTEGER NOT NULL DEFAULT 0,
    zone_type       TEXT NOT NULL DEFAULT 'content',
    fit_mode        TEXT NOT NULL DEFAULT 'contain',
    background_color TEXT DEFAULT '#000000',
    sort_order      INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_zones_layout ON layout_zones(layout_id);

-- Seed templates
INSERT OR IGNORE INTO layouts (id, user_id, name, is_template, template_category) VALUES
  ('tpl-fullscreen',  NULL, 'Fullscreen',           1, 'basic'),
  ('tpl-split-h',     NULL, 'Split Horizontal',     1, 'split'),
  ('tpl-split-v',     NULL, 'Split Vertical',       1, 'split'),
  ('tpl-l-bar',       NULL, 'L-Bar with Ticker',    1, 'news'),
  ('tpl-pip',         NULL, 'Picture in Picture',   1, 'overlay'),
  ('tpl-thirds',      NULL, 'Three Column',         1, 'grid'),
  ('tpl-quad',        NULL, 'Four Quadrants',       1, 'grid');

INSERT OR IGNORE INTO layout_zones (id, layout_id, name, x_percent, y_percent, width_percent, height_percent, z_index, sort_order) VALUES
  ('z-fs-1',    'tpl-fullscreen', 'Main',           0, 0, 100, 100, 0, 0),
  ('z-sh-1',    'tpl-split-h',   'Left',            0, 0, 50, 100, 0, 0),
  ('z-sh-2',    'tpl-split-h',   'Right',           50, 0, 50, 100, 0, 1),
  ('z-sv-1',    'tpl-split-v',   'Top',             0, 0, 100, 50, 0, 0),
  ('z-sv-2',    'tpl-split-v',   'Bottom',          0, 50, 100, 50, 0, 1),
  ('z-lb-1',    'tpl-l-bar',     'Main Content',    0, 0, 75, 85, 0, 0),
  ('z-lb-2',    'tpl-l-bar',     'Side Panel',      75, 0, 25, 100, 0, 1),
  ('z-lb-3',    'tpl-l-bar',     'Bottom Ticker',   0, 85, 75, 15, 1, 2),
  ('z-pip-1',   'tpl-pip',       'Background',      0, 0, 100, 100, 0, 0),
  ('z-pip-2',   'tpl-pip',       'PiP Window',      65, 5, 30, 30, 1, 1),
  ('z-th-1',    'tpl-thirds',    'Left',            0, 0, 33.33, 100, 0, 0),
  ('z-th-2',    'tpl-thirds',    'Center',          33.33, 0, 33.34, 100, 0, 1),
  ('z-th-3',    'tpl-thirds',    'Right',           66.67, 0, 33.33, 100, 0, 2),
  ('z-q-1',     'tpl-quad',      'Top Left',        0, 0, 50, 50, 0, 0),
  ('z-q-2',     'tpl-quad',      'Top Right',       50, 0, 50, 50, 0, 1),
  ('z-q-3',     'tpl-quad',      'Bottom Left',     0, 50, 50, 50, 0, 2),
  ('z-q-4',     'tpl-quad',      'Bottom Right',    50, 50, 50, 50, 0, 3);

-- Portrait templates. Zones are percentages, so these differ from the landscape set only in the
-- layout's own width/height and in PROPORTIONS chosen for a tall screen. A landscape template
-- rotated is not a portrait template: "Three Column" at 33% each becomes three tall slivers, and a
-- 15%-tall ticker that reads well across 1080px is a 288px band on a 1920px-tall panel.
INSERT OR IGNORE INTO layouts (id, user_id, name, width, height, is_template, template_category) VALUES
  ('tpl-p-full',    NULL, 'Portrait Fullscreen',         1080, 1920, 1, 'basic'),
  ('tpl-p-halves',  NULL, 'Portrait Split',              1080, 1920, 1, 'split'),
  ('tpl-p-ticker',  NULL, 'Portrait with Ticker',        1080, 1920, 1, 'news'),
  ('tpl-p-banner',  NULL, 'Portrait Banner + Body',      1080, 1920, 1, 'news'),
  ('tpl-p-thirds',  NULL, 'Portrait Three Stacked',      1080, 1920, 1, 'grid'),
  ('tpl-p-pip',     NULL, 'Portrait Picture in Picture', 1080, 1920, 1, 'overlay');

INSERT OR IGNORE INTO layout_zones (id, layout_id, name, x_percent, y_percent, width_percent, height_percent, z_index, sort_order) VALUES
  ('z-pf-1',   'tpl-p-full',   'Main',            0, 0, 100, 100, 0, 0),
  ('z-ph-1',   'tpl-p-halves', 'Top',             0, 0, 100, 50, 0, 0),
  ('z-ph-2',   'tpl-p-halves', 'Bottom',          0, 50, 100, 50, 0, 1),
  ('z-pt-1',   'tpl-p-ticker', 'Main Content',    0, 0, 100, 88, 0, 0),
  ('z-pt-2',   'tpl-p-ticker', 'Bottom Ticker',   0, 88, 100, 12, 1, 1),
  ('z-pb-1',   'tpl-p-banner', 'Top Banner',      0, 0, 100, 15, 0, 0),
  ('z-pb-2',   'tpl-p-banner', 'Body',            0, 15, 100, 85, 0, 1),
  ('z-p3-1',   'tpl-p-thirds', 'Top',             0, 0, 100, 33.33, 0, 0),
  ('z-p3-2',   'tpl-p-thirds', 'Middle',          0, 33.33, 100, 33.34, 0, 1),
  ('z-p3-3',   'tpl-p-thirds', 'Bottom',          0, 66.67, 100, 33.33, 0, 2),
  ('z-pp-1',   'tpl-p-pip',    'Background',      0, 0, 100, 100, 0, 0),
  ('z-pp-2',   'tpl-p-pip',    'PiP Window',      58, 4, 38, 20, 1, 1);

-- ===================== WIDGETS =====================

CREATE TABLE IF NOT EXISTS widgets (
    id              TEXT PRIMARY KEY,
    user_id         TEXT REFERENCES users(id),
    team_id         TEXT,
    widget_type     TEXT NOT NULL,
    name            TEXT NOT NULL,
    config          TEXT NOT NULL DEFAULT '{}',
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    updated_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

-- ===================== SCHEDULES =====================

CREATE TABLE IF NOT EXISTS schedules (
    id              TEXT PRIMARY KEY,
    user_id         TEXT NOT NULL REFERENCES users(id),
    device_id       TEXT REFERENCES devices(id) ON DELETE CASCADE,
    group_id        TEXT REFERENCES device_groups(id) ON DELETE SET NULL,
    zone_id         TEXT REFERENCES layout_zones(id) ON DELETE CASCADE,
    content_id      TEXT REFERENCES content(id) ON DELETE CASCADE,
    widget_id       TEXT REFERENCES widgets(id) ON DELETE CASCADE,
    layout_id       TEXT REFERENCES layouts(id) ON DELETE SET NULL,
    playlist_id     TEXT REFERENCES playlists(id) ON DELETE SET NULL,
    title           TEXT NOT NULL DEFAULT '',
    start_time      TEXT NOT NULL,
    end_time        TEXT NOT NULL,
    timezone        TEXT NOT NULL DEFAULT 'UTC',
    recurrence      TEXT,
    recurrence_end  TEXT,
    priority        INTEGER NOT NULL DEFAULT 0,
    enabled         INTEGER NOT NULL DEFAULT 1,
    color           TEXT DEFAULT '#3B82F6',
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    updated_at      INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    -- A schedule targets exactly one of: a screen, a group, a video wall (whole wall, so it never tears).
    wall_id         TEXT REFERENCES video_walls(id) ON DELETE CASCADE,
    CHECK ((device_id IS NOT NULL) + (group_id IS NOT NULL) + (wall_id IS NOT NULL) = 1)
);

CREATE INDEX IF NOT EXISTS idx_schedules_device ON schedules(device_id, enabled);
-- Note: idx_schedules_group is created by the phase4 migration which rebuilds the table

-- ===================== VIDEO WALLS =====================

CREATE TABLE IF NOT EXISTS video_walls (
    id              TEXT PRIMARY KEY,
    user_id         TEXT NOT NULL REFERENCES users(id),
    team_id         TEXT,
    name            TEXT NOT NULL,
    grid_cols       INTEGER NOT NULL DEFAULT 2,
    grid_rows       INTEGER NOT NULL DEFAULT 2,
    bezel_h_mm      REAL NOT NULL DEFAULT 0,
    bezel_v_mm      REAL NOT NULL DEFAULT 0,
    screen_w_mm     REAL NOT NULL DEFAULT 400,
    screen_h_mm     REAL NOT NULL DEFAULT 225,
    sync_mode       TEXT NOT NULL DEFAULT 'leader',
    leader_device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
    content_id      TEXT REFERENCES content(id) ON DELETE SET NULL,
    playlist_id     TEXT REFERENCES playlists(id) ON DELETE SET NULL,
    -- Free-form player rect on the wall canvas (NULL = use bounding box of screens)
    player_x        REAL,
    player_y        REAL,
    player_width    REAL,
    player_height   REAL,
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    updated_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS video_wall_devices (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    wall_id         TEXT NOT NULL REFERENCES video_walls(id) ON DELETE CASCADE,
    device_id       TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    grid_col        INTEGER NOT NULL,
    grid_row        INTEGER NOT NULL,
    rotation        INTEGER NOT NULL DEFAULT 0,
    -- Free-form canvas rect (NULL = derive from grid_col/row + bezel as a fallback)
    canvas_x        REAL,
    canvas_y        REAL,
    canvas_width    REAL,
    canvas_height   REAL,
    UNIQUE(wall_id, device_id),
    UNIQUE(wall_id, grid_col, grid_row)
);

-- ===================== TEAMS =====================

CREATE TABLE IF NOT EXISTS teams (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    owner_id        TEXT NOT NULL REFERENCES users(id),
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS team_members (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id         TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role            TEXT NOT NULL DEFAULT 'viewer',
    invited_by      TEXT REFERENCES users(id),
    joined_at       INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    UNIQUE(team_id, user_id)
);

CREATE TABLE IF NOT EXISTS team_invites (
    id              TEXT PRIMARY KEY,
    team_id         TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    email           TEXT NOT NULL,
    role            TEXT NOT NULL DEFAULT 'viewer',
    invited_by      TEXT NOT NULL REFERENCES users(id),
    expires_at      INTEGER NOT NULL,
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

-- ===================== PROOF-OF-PLAY =====================

CREATE TABLE IF NOT EXISTS play_logs (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id       TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    content_id      TEXT REFERENCES content(id) ON DELETE SET NULL,
    widget_id       TEXT REFERENCES widgets(id) ON DELETE SET NULL,
    zone_id         TEXT,
    content_name    TEXT NOT NULL DEFAULT '',
    started_at      INTEGER NOT NULL,
    ended_at        INTEGER,
    duration_sec    INTEGER,
    completed       INTEGER NOT NULL DEFAULT 0,
    trigger_type    TEXT DEFAULT 'playlist',
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    -- #299: id minted by the PLAYER for a play it recorded while offline. It exists so a
    -- replayed backlog is idempotent: a player that flushes, crashes before it sees the ack,
    -- and flushes again must not double-count the same play. NULL for live plays, which are
    -- reported once and need no key.
    client_event_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_play_logs_device ON play_logs(device_id, started_at DESC);
-- ⚠️ No idx_play_logs_content here. The migrations DROP it (#451), and this file is exec'd on EVERY
-- boot before they run, so keeping it built that 260 MB index synchronously on each restart only
-- for it to be dropped a few statements later (prod: ~236 MB of freed pages after one boot). The
-- foreign-key lookups it might seem to serve use the partial idx_play_logs_content_ref instead.
CREATE INDEX IF NOT EXISTS idx_play_logs_time ON play_logs(started_at, ended_at);
-- ⚠️ idx_play_logs_client_event is created by the MIGRATIONS, not here. This file is exec'd
-- wholesale before the migrations run, so on a database that predates client_event_id the index
-- would reference a column the ALTER TABLE has not added yet — which throws during the schema
-- exec and takes the whole server down at import, not just the index.

-- ===================== DEVICE GROUPS =====================

CREATE TABLE IF NOT EXISTS device_groups (
    id              TEXT PRIMARY KEY,
    user_id         TEXT NOT NULL REFERENCES users(id),
    name            TEXT NOT NULL,
    color           TEXT DEFAULT '#3B82F6',
    playlist_id     TEXT REFERENCES playlists(id) ON DELETE SET NULL,
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS device_group_members (
    device_id       TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    group_id        TEXT NOT NULL REFERENCES device_groups(id) ON DELETE CASCADE,
    PRIMARY KEY (device_id, group_id)
);

-- ===================== PLAYLISTS =====================

CREATE TABLE IF NOT EXISTS playlists (
    id              TEXT PRIMARY KEY,
    user_id         TEXT NOT NULL REFERENCES users(id),
    name            TEXT NOT NULL,
    description     TEXT DEFAULT '',
    is_auto_generated INTEGER NOT NULL DEFAULT 0,
    status          TEXT NOT NULL DEFAULT 'draft',
    published_snapshot TEXT,
    -- sequential (default) | shuffle | weighted. Draft vs published so a mode
    -- change does not hit devices until publish.
    playback_order  TEXT NOT NULL DEFAULT 'sequential',
    published_playback_order TEXT,
    -- Smart playlist rule set (JSON, lib/smart-playlist.js). NULL = items are added by hand.
    smart_rules     TEXT,
    published_smart_rules TEXT,
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    updated_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS playlist_items (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    playlist_id     TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    content_id      TEXT REFERENCES content(id) ON DELETE CASCADE,
    widget_id       TEXT REFERENCES widgets(id) ON DELETE CASCADE,
    zone_id         TEXT REFERENCES layout_zones(id) ON DELETE SET NULL,
    sort_order      INTEGER NOT NULL DEFAULT 0,
    duration_sec    INTEGER NOT NULL DEFAULT 10,
    muted           INTEGER NOT NULL DEFAULT 0,
    -- Inclusive local wall-clock interval (YYYY-MM-DDTHH:MM). Null on a side = unbounded.
    -- Evaluated on the device with the daypart blocks (AND). Empty = always in the loop.
    play_from       TEXT,
    play_until      TEXT,
    -- 0 = skip (deactivate). Dropped from published_snapshot so old players skip too.
    enabled         INTEGER NOT NULL DEFAULT 1,
    -- 0 = do not write proof-of-play. Default 1. Additive; old players keep logging.
    log_play        INTEGER NOT NULL DEFAULT 1,
    -- contain | cover | fill. Null = inherit the zone's fit_mode.
    fit_mode        TEXT,
    -- JSON { slug, path, op, value } — skip unless the named data source matches. Fail open.
    play_when       TEXT,
    -- Used only when the playlist's playback_order is 'weighted'. Default 1.
    weight          INTEGER NOT NULL DEFAULT 1,
    -- Sequential playlists only: weave this item in every N seconds (lib/repeat-every.js). NULL = once per loop.
    repeat_every_sec INTEGER,
    -- YouTube only: 1 = advance when the video ends; duration_sec is then the cap (lib/play-to-end.js). NULL = off.
    play_to_end     INTEGER,
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    updated_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

-- Per-playlist-item schedule blocks (#74 dayparting + #75 expiry). 1-to-many:
-- an item with ZERO rows here is always on; otherwise it shows when device-local
-- "now" matches at least one block. Wall-clock rules (local HH:MM + local dates),
-- evaluated on the device via the shared evaluator (server/lib/schedule-eval.js).
-- Pure child of playlist_items: cascade-deleted, and tenant isolation flows
-- through the parent item/playlist, so no workspace_id is needed here.
CREATE TABLE IF NOT EXISTS playlist_item_schedules (
    id               TEXT PRIMARY KEY,
    playlist_item_id INTEGER NOT NULL REFERENCES playlist_items(id) ON DELETE CASCADE,
    active_days      TEXT NOT NULL DEFAULT '0,1,2,3,4,5,6',  -- comma-separated 0(Sun)-6(Sat)
    start_time       TEXT NOT NULL DEFAULT '00:00',          -- local HH:MM
    end_time         TEXT NOT NULL DEFAULT '24:00',          -- local HH:MM ("24:00" = end of day)
    start_date       TEXT,                                   -- local YYYY-MM-DD, nullable = no lower bound
    end_date         TEXT,                                   -- local YYYY-MM-DD, nullable = no upper bound
    sort_order       INTEGER NOT NULL DEFAULT 0,
    created_at       INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    updated_at       INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);
CREATE INDEX IF NOT EXISTS idx_playlist_item_schedules_item ON playlist_item_schedules(playlist_item_id);

-- ===================== ACTIVITY LOG =====================

CREATE TABLE IF NOT EXISTS activity_log (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id         TEXT REFERENCES users(id),
    device_id       TEXT,
    action          TEXT NOT NULL,
    details         TEXT,
    ip_address      TEXT,
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

CREATE INDEX IF NOT EXISTS idx_activity_log_time ON activity_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_log_user ON activity_log(user_id, created_at DESC);

-- ===================== EMAIL ALERTS =====================

-- ===================== WHITE LABEL =====================

CREATE TABLE IF NOT EXISTS white_labels (
    id              TEXT PRIMARY KEY,
    user_id         TEXT NOT NULL REFERENCES users(id),
    brand_name      TEXT NOT NULL DEFAULT 'ScreenTinker',
    logo_url        TEXT,
    favicon_url     TEXT,
    primary_color   TEXT DEFAULT '#3B82F6',
    secondary_color TEXT DEFAULT '#1E293B',
    bg_color        TEXT DEFAULT '#111827',
    custom_domain   TEXT,
    custom_css      TEXT,
    hide_branding   INTEGER DEFAULT 0,
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    updated_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

-- ===================== AI (BYOK) SETTINGS =====================
-- #41: per-workspace AI design generation. Bring-your-own OpenAI-COMPATIBLE
-- endpoint (OpenAI cloud, or self-hosted: Ollama / LM Studio / llama.cpp, and
-- AUTOMATIC1111 etc. for images), so the operator bears no AI cost. api_key_enc
-- is AES-256-GCM encrypted (lib/secretbox.js); it is never returned to clients.
CREATE TABLE IF NOT EXISTS ai_settings (
    workspace_id    TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    base_url        TEXT,
    api_key_enc     TEXT,
    model           TEXT,
    image_base_url  TEXT,
    image_model     TEXT,
    image_provider  TEXT,
    image_api_key_enc TEXT,
    updated_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

-- ===================== KIOSK PAGES =====================

CREATE TABLE IF NOT EXISTS kiosk_pages (
    id              TEXT PRIMARY KEY,
    user_id         TEXT NOT NULL REFERENCES users(id),
    name            TEXT NOT NULL,
    config          TEXT NOT NULL DEFAULT '{}',
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    updated_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

-- ===================== DEVICE STATUS LOG =====================

CREATE TABLE IF NOT EXISTS device_status_log (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id       TEXT NOT NULL,
    status          TEXT NOT NULL,
    timestamp       INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);
-- #142: index the per-device + time-window access pattern. Both the dashboard
-- uptime query (WHERE device_id=? AND timestamp>?) and the retention prune
-- (WHERE device_id=? AND timestamp<?) were full table scans; at 1M+ rows that
-- was the dashboard-degradation cause in the outage report.
CREATE INDEX IF NOT EXISTS idx_device_status_log_device_ts ON device_status_log(device_id, timestamp);

-- ===================== EVENT LOOP LAG (#142) =====================
-- Event-loop delay telemetry from perf_hooks.monitorEventLoopDelay(). Bounded
-- from day one: indexed on sampled_at and pruned on a schedule (see
-- services/loop-lag.js, LAG_TELEMETRY_RETENTION_DAYS) so it can never become a
-- second unbounded-growth table.
CREATE TABLE IF NOT EXISTS event_loop_lag (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    sampled_at  INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    mean_ms     REAL NOT NULL,
    p50_ms      REAL NOT NULL,
    p99_ms      REAL NOT NULL,
    max_ms      REAL NOT NULL,
    band        TEXT NOT NULL DEFAULT 'normal'
);
CREATE INDEX IF NOT EXISTS idx_event_loop_lag_sampled ON event_loop_lag(sampled_at);

-- ===================== DEVICE FINGERPRINTS =====================

CREATE TABLE IF NOT EXISTS device_fingerprints (
    fingerprint     TEXT NOT NULL,
    device_id       TEXT REFERENCES devices(id) ON DELETE SET NULL,
    user_id         TEXT REFERENCES users(id),
    first_seen      INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    last_seen       INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    PRIMARY KEY (fingerprint)
);

CREATE TABLE IF NOT EXISTS alert_configs (
    id              TEXT PRIMARY KEY,
    user_id         TEXT NOT NULL REFERENCES users(id),
    alert_type      TEXT NOT NULL,
    enabled         INTEGER NOT NULL DEFAULT 1,
    config          TEXT NOT NULL DEFAULT '{}',
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

-- ===================== PLAYER DEBUG LOGS =====================
-- Smart TVs (Tizen, WebOS, Fire TV, etc.) have no accessible devtools. The
-- player captures errors into window.__debugLog client-side and POSTs them
-- to /api/player-debug. This table stores those reports. Submitter is
-- unauthenticated by design - the player may not have paired yet when an
-- error fires. device_id is nullable for unpaired players.
--
-- Capped at 10,000 rows with FIFO eviction on insert (route-side, no sweep).
-- error_fingerprint is a client-computed hash of (error message + first stack
-- frame) - indexed so a future "top N unique errors this week" query is fast
-- without a schema change.

CREATE TABLE IF NOT EXISTS player_debug_logs (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id         TEXT,
    ip                TEXT,
    user_agent        TEXT,
    url               TEXT,
    error_fingerprint TEXT,
    error_data        TEXT,
    context           TEXT,
    created_at        INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

CREATE INDEX IF NOT EXISTS idx_player_debug_fingerprint ON player_debug_logs(error_fingerprint);
CREATE INDEX IF NOT EXISTS idx_player_debug_created_at ON player_debug_logs(created_at);

-- ===================== API TOKENS (public API, Phase 1) =====================
-- Scoped personal access tokens for the public API. The full token (st_...) is
-- shown to its owner exactly once at creation; only its SHA-256 hash is stored.
-- A token is bound to ONE workspace and a scope (read|write|full) and always acts
-- with the owner's workspace role - never platform/cross-org powers (apiTokenAuth
-- forces the effective platform role to 'user').
CREATE TABLE IF NOT EXISTS api_tokens (
    id              TEXT PRIMARY KEY,
    token_hash      TEXT NOT NULL UNIQUE,                     -- SHA-256 hex of the full token
    prefix          TEXT NOT NULL,                            -- e.g. 'st_a1b2c3d4' (display only)
    name            TEXT NOT NULL,                            -- user-given label
    user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    workspace_id    TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    scope           TEXT NOT NULL DEFAULT 'read',             -- 'read' | 'write' | 'full' | 'agency' | 'billing:read'
    auto_publish    INTEGER NOT NULL DEFAULT 0,                -- #73: agency only. 0 = items land DRAFT (default, fail-safe); 1 = admin opted this agency out of approval
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    last_used_at    INTEGER,
    revoked_at      INTEGER
);
CREATE INDEX IF NOT EXISTS idx_api_tokens_hash ON api_tokens(token_hash);

-- #73: target allowlist for capability-restricted ('agency') tokens. An agency token
-- (scope='agency', OFF the read/write/full ladder so tokenScopeGate rejects it on every
-- other router) may act ONLY on the playlists listed here, enforced at the single
-- agencyGate seam. FK cascade both ways: revoke the token or delete the playlist and the
-- grant disappears.
CREATE TABLE IF NOT EXISTS api_token_targets (
    token_id    TEXT NOT NULL REFERENCES api_tokens(id) ON DELETE CASCADE,
    playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    created_at  INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    PRIMARY KEY (token_id, playlist_id)
);
CREATE INDEX IF NOT EXISTS idx_api_tokens_user ON api_tokens(user_id);

-- #1194: zero-touch enrollment keys (lib/enrollment-keys.js, docs/zero-touch-enrollment.md). A key
-- lets a player that boots with it add itself to ONE workspace, with no pairing code on screen.
-- Only the SHA-256 of the key is kept (shown once at creation, like an API token); `prefix` is the
-- display-only start of it. use_count is bumped in the same transaction that creates the screen, so
-- max_uses cannot be overrun. Node-local: never replicated (lib/mesh/replication.js TABLES).
-- Not the same thing as devices.enrol_key (#313), which names ONE existing display.
CREATE TABLE IF NOT EXISTS enrollment_keys (
    id                  TEXT PRIMARY KEY,
    key_hash            TEXT NOT NULL UNIQUE,                 -- SHA-256 hex of the full key
    prefix              TEXT NOT NULL,                        -- e.g. 'ste_a1b2c3d4' (display only)
    name                TEXT NOT NULL,
    workspace_id        TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    created_by          TEXT REFERENCES users(id) ON DELETE SET NULL,
    default_group_id    TEXT REFERENCES device_groups(id) ON DELETE SET NULL,
    default_playlist_id TEXT REFERENCES playlists(id) ON DELETE SET NULL,
    name_prefix         TEXT,                                 -- enrolled screens are named "<prefix> <n>"
    max_uses            INTEGER,                              -- NULL = no limit
    use_count           INTEGER NOT NULL DEFAULT 0,
    expires_at          INTEGER,                              -- unix seconds; NULL = never
    revoked_at          INTEGER,
    revoked_by          TEXT,
    last_used_at        INTEGER,
    created_at          INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);
CREATE INDEX IF NOT EXISTS idx_enrollment_keys_workspace ON enrollment_keys(workspace_id);

-- #73: agency-upload notification queue. The agency endpoint enqueues one row per item added
-- (only when email is configured); a 15-min flush job groups per token+playlist+action and
-- sends one digest per group, stamping sent_at ONLY after a successful send (failed -> retry).
CREATE TABLE IF NOT EXISTS agency_notifications (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id TEXT NOT NULL,
    token_id     TEXT NOT NULL,
    playlist_id  TEXT NOT NULL,
    action       TEXT NOT NULL,                            -- 'draft' | 'published'
    content_id   TEXT,
    created_at   INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    sent_at      INTEGER                                   -- NULL = unsent
);
CREATE INDEX IF NOT EXISTS idx_agency_notifications_unsent ON agency_notifications(sent_at);

-- ===================== SCHEMA MIGRATIONS =====================

CREATE TABLE IF NOT EXISTS schema_migrations (
    id              TEXT PRIMARY KEY,
    ran_at          INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

-- embedded-renderer: server-side item cursor so an MCU can wake, fetch the current frame,
-- then sleep for exactly X-ST-Expires-In seconds without any local playlist state.
-- started_at = Unix seconds; the route advances item_index when now-started_at >= duration_sec.
CREATE TABLE IF NOT EXISTS embedded_cursor (
    device_id   TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
    item_index  INTEGER NOT NULL DEFAULT 0,
    started_at  INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);
CREATE TABLE IF NOT EXISTS embedded_zone_cursor (
    device_id   TEXT REFERENCES devices(id) ON DELETE CASCADE,
    zone_id     TEXT NOT NULL,
    item_index  INTEGER NOT NULL DEFAULT 0,
    started_at  INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    PRIMARY KEY (device_id, zone_id)
);

-- ===================== DATA SOURCES & INTEGRATIONS ENGINE =====================
-- Universal data sources (iCal feeds, REST APIs, Google Sheets, SQL queries).
-- Server polls on a configured interval, caches structured JSON state,
-- and injects dynamic fields into slide templates and widgets.
CREATE TABLE IF NOT EXISTS data_sources (
    id              TEXT PRIMARY KEY,
    workspace_id    TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    slug            TEXT NOT NULL,
    name            TEXT NOT NULL,
    type            TEXT NOT NULL,                            -- 'ical' | 'json_api' | 'google_sheets' | 'mysql'
    config          TEXT NOT NULL,                            -- JSON: { url, interval_min, filters, auth, locale, ... }
    cached_data     TEXT,                                     -- JSON payload of last successful fetch
    last_fetched_at INTEGER DEFAULT 0,                        -- Unix seconds
    last_status     TEXT DEFAULT 'ok',                        -- 'ok' | 'error' | 'pending'
    last_error      TEXT,                                     -- Diagnostic message on failure
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    updated_at      INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    UNIQUE(workspace_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_data_sources_workspace ON data_sources(workspace_id);
CREATE INDEX IF NOT EXISTS idx_data_sources_slug ON data_sources(workspace_id, slug);

-- ─── Version history and content approval ────────────────────────────────────────────────
-- One revision model for every authored resource (content, playlist, layout, slide_deck, widget):
-- an immutable JSON snapshot of the state that was saved, who saved it and how, and where the
-- bytes of a replaced media file were retained. lib/revisions.js owns the shape. Approval binds
-- a submission to exactly one revision (its state hash), so approval can never transfer to
-- content that changed after review. lib/release-policy.js is the single gate every publish
-- path consults.
CREATE TABLE IF NOT EXISTS revisions (
    id              TEXT PRIMARY KEY,
    workspace_id    TEXT,
    resource_type   TEXT NOT NULL,                            -- content | playlist | layout | slide_deck | widget
    resource_id     TEXT NOT NULL,
    rev_no          INTEGER NOT NULL,
    created_at      INTEGER NOT NULL,
    actor_user_id   TEXT,
    actor_kind      TEXT NOT NULL DEFAULT 'user',             -- user | api_token | import | mesh | system | baseline | restore
    actor_label     TEXT,
    summary         TEXT NOT NULL DEFAULT '',
    state           TEXT NOT NULL,                            -- JSON, immutable
    state_hash      TEXT NOT NULL,
    file_ref        TEXT,                                     -- content: retained bytes, relative to the content dir
    thumb_ref       TEXT,
    parent_id       TEXT,
    submission_id   TEXT,
    published_at    INTEGER,
    published_by    TEXT,
    is_baseline     INTEGER NOT NULL DEFAULT 0,
    UNIQUE(resource_type, resource_id, rev_no)
);
CREATE INDEX IF NOT EXISTS idx_revisions_resource ON revisions(resource_type, resource_id, rev_no);
CREATE INDEX IF NOT EXISTS idx_revisions_workspace ON revisions(workspace_id, created_at);

CREATE TABLE IF NOT EXISTS submissions (
    id              TEXT PRIMARY KEY,
    workspace_id    TEXT NOT NULL,
    resource_type   TEXT NOT NULL,
    resource_id     TEXT NOT NULL,
    revision_id     TEXT NOT NULL REFERENCES revisions(id),
    state_hash      TEXT NOT NULL,
    deps            TEXT NOT NULL DEFAULT '{}',               -- JSON: referenced asset revs at submission
    note            TEXT,
    submitted_by    TEXT,
    submitted_at    INTEGER NOT NULL,
    status          TEXT NOT NULL DEFAULT 'submitted',        -- submitted | changes_requested | approved | withdrawn | superseded | published | cancelled
    reviewer_id     TEXT,
    decided_at      INTEGER,
    comment         TEXT,
    published_at    INTEGER,
    published_by    TEXT,
    version         INTEGER NOT NULL DEFAULT 1,               -- optimistic concurrency for reviews
    updated_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_submissions_queue ON submissions(workspace_id, status, submitted_at);
CREATE INDEX IF NOT EXISTS idx_submissions_resource ON submissions(resource_type, resource_id, status);

CREATE TABLE IF NOT EXISTS workspace_reviewers (
    workspace_id    TEXT NOT NULL,
    user_id         TEXT NOT NULL,
    added_by        TEXT,
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    PRIMARY KEY (workspace_id, user_id)
);

-- Plugin enablement is instance-global (see server/lib/plugins/). Empty on a host that
-- never sets PLUGINS_ENABLED; CREATE IF NOT EXISTS so a host that never uses plugins
-- still has a table that does nothing.
CREATE TABLE IF NOT EXISTS plugin_state (
    id         TEXT PRIMARY KEY,
    enabled    INTEGER NOT NULL DEFAULT 0,
    error      TEXT,
    loaded_at  INTEGER,
    settings   TEXT,
    allowlist_required INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

-- Uploaded plugin packages. Bytes sit in $DATA_DIR/plugin-inbox until approved or rejected.
-- The loader never scans that directory. Approve copies into $DATA_DIR/plugins and pins the hash.
CREATE TABLE IF NOT EXISTS plugin_submissions (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    plugin_id       TEXT NOT NULL,
    name            TEXT,
    version         TEXT,
    description     TEXT,
    sha256          TEXT NOT NULL,
    tree_sha256     TEXT,
    archive_name    TEXT NOT NULL,
    manifest_json   TEXT NOT NULL,
    files_json      TEXT NOT NULL,
    size_bytes      INTEGER NOT NULL,
    submitted_by    TEXT NOT NULL,
    workspace_id    TEXT,
    submitted_at    INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    status          TEXT NOT NULL DEFAULT 'pending',
    decided_by      TEXT,
    decided_at      INTEGER,
    decision_note   TEXT
);

CREATE INDEX IF NOT EXISTS idx_plugin_submissions_plugin_status
    ON plugin_submissions(plugin_id, status);

CREATE TABLE IF NOT EXISTS plugin_allowlist (
    plugin_id      TEXT PRIMARY KEY,
    sha256         TEXT NOT NULL,
    source         TEXT NOT NULL,
    submission_id  INTEGER,
    approved_by    TEXT NOT NULL,
    approved_at    INTEGER NOT NULL,
    note           TEXT
);

-- #3 / mcu#9: Diagnostic log buffers uploaded by embedded/fielded devices
CREATE TABLE IF NOT EXISTS device_diagnostic_logs (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id       TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    log_json        TEXT NOT NULL,
    log_count       INTEGER NOT NULL DEFAULT 0,
    battery         INTEGER,
    wifi_rssi       INTEGER,
    version         TEXT,
    uploaded_at     INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

CREATE INDEX IF NOT EXISTS idx_device_diagnostic_logs_dev
    ON device_diagnostic_logs(device_id, uploaded_at DESC);


-- Stream outputs (lib/stream-out.js, routes/stream-out.js): a program output of the vision mixer
-- that goes to a streaming service instead of a screen. Self-hosted instances only. The stream key
-- is stored encrypted (lib/secretbox.js) and never returned by the API; feed_secret is what the
-- server's own renderer uses to fetch what this output is showing.
CREATE TABLE IF NOT EXISTS stream_outputs (
    id              TEXT PRIMARY KEY,
    workspace_id    TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name            TEXT NOT NULL,
    kind            TEXT NOT NULL,
    url             TEXT,
    key_enc         TEXT,
    playlist_id     TEXT,
    gfx_json        TEXT,
    width           INTEGER NOT NULL DEFAULT 1280,
    height          INTEGER NOT NULL DEFAULT 720,
    fps             INTEGER NOT NULL DEFAULT 30,
    bitrate_k       INTEGER NOT NULL DEFAULT 3500,
    audio_content_id TEXT,                                   -- the audio bed (an uploaded audio item), or none
    audio_level     REAL NOT NULL DEFAULT 1,
    audio_muted     INTEGER NOT NULL DEFAULT 0,
    audio_mix       TEXT,                                    -- JSON: the mixer's strips (lib/stream-audio.js cleanSettings)
    record          INTEGER NOT NULL DEFAULT 0,              -- also write the stream to a file on this server
    feed_secret     TEXT NOT NULL UNIQUE,
    guest_invite    TEXT,                                    -- the open invite link's token (lib/mixer-guests.js), kept across restarts
    guest_invite_until INTEGER,                              -- when that invite stops letting new guests in (ms)
    resume_state    TEXT,                                    -- 'standby' while the operator has it running: brought back on standby after a restart
    screens_json    TEXT,                                    -- the screens following this stream (ids), kept across restarts
    screens_sound   INTEGER NOT NULL DEFAULT 0,              -- screens showing it get its sound too
    guest_personal  TEXT,                                    -- JSON: its personal guest links [{ id, token, name, until }]
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);
CREATE INDEX IF NOT EXISTS idx_stream_outputs_ws ON stream_outputs(workspace_id);

-- Scenes of the vision mixer (routes/mixer.js): a named look recalled with one key. A scene is a
-- source (playlist), the graphic keyed over it (or none), and camera positions to recall.
CREATE TABLE IF NOT EXISTS mixer_scenes (
    id              TEXT PRIMARY KEY,
    workspace_id    TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name            TEXT NOT NULL,
    playlist_id     TEXT,
    gfx_json        TEXT,
    ptz_json        TEXT,
    sort_order      INTEGER NOT NULL DEFAULT 0,
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);
CREATE INDEX IF NOT EXISTS idx_mixer_scenes_ws ON mixer_scenes(workspace_id);
