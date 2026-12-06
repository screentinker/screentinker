"""When a running player must restart itself into a newer installed package.

⚠️ WHY. A package upgrade replaces the player's files under the running process, and only
something outside the process can make it run the new code. The .deb's postinst restarts the Lite
mode systemd service, and nothing restarts a DESKTOP mode player (an XDG autostart entry has no
supervisor). Seen on a Pi 5 on 2026-12-04: the self-update installed 3.3.0 at 14:05, the player
kept running 3.2.6, still reported 3.2.6 to every update check, and reinstalled the same package
every 30 minutes.

The rule: the version stamped on disk differs from the one this process started with, and has
for GRACE_MS. The grace leaves a supervised player to its supervisor (postinst restarts the Lite
service within seconds, which ends this process first) and lets dpkg finish unpacking.
"""

GRACE_MS = 2 * 60 * 1000


def step(running, on_disk, first_seen_ms, now_ms, grace_ms=GRACE_MS):
    """One observation. Returns (first_seen_ms, restart_now).

    `on_disk` None (unreadable) or a "-dev" build never restarts anything: a source checkout is
    edited in place all the time, and an unreadable file is not evidence of an upgrade.
    """
    if not on_disk or on_disk.endswith("-dev") or on_disk == running:
        return None, False
    if first_seen_ms is None:
        return now_ms, False
    return first_seen_ms, now_ms - first_seen_ms >= grace_ms
