"""Device health report (logic/os_health.py): pending OS updates, reboot needed, power flags."""

from screentinker_native.logic import os_health as O

APT = """Listing...
firefox/stable 161.0-1+rpt1 arm64 [upgradable from: 145.0.1-1+rpt1]
libevent-2.1-7t64/stable-security 2.1.13-stable-1~deb13u1 arm64 [upgradable from: 2.1.12-stable-10+b1]
gstreamer1.0-libav/trixie-security,trixie 1.26.2-1+deb13u1 arm64 [upgradable from: 1.26.2-1]
linux-image-rpi-2712/stable 1:6.18.65-1+rpt1 arm64 [upgradable from: 1:6.12.47-1+rpt1]
"""


def test_counts_updates_and_security_updates():
    total, sec = O.parse_upgradable(APT)
    assert total == 4
    assert sec == ["libevent-2.1-7t64", "gstreamer1.0-libav"]


def test_nothing_pending_and_noise():
    assert O.parse_upgradable("Listing...\n\nWARNING: apt does not have a stable CLI interface.\n") == (0, [])
    assert O.parse_upgradable("") == (0, [])


def test_throttled_flags():
    f = O.parse_throttled("throttled=0x50005")
    assert f["undervoltage_now"] and f["undervoltage_seen"] and f["throttled_now"] and f["throttled_seen"]
    assert not f["soft_temp_limit_now"]
    clean = O.parse_throttled("throttled=0x0")
    assert not any(clean.values())
    assert O.parse_throttled("") is None
    assert O.parse_throttled("VCHI initialization failed") is None


def test_a_newer_kernel_of_the_running_flavour_needs_a_reboot():
    # Raspberry Pi OS sets no /run/reboot-required for a kernel (Pi 5, 2026-12-04).
    dirs = ["6.12.47+rpt-rpi-2712", "6.12.47+rpt-rpi-v8", "6.18.65+rpt-rpi-2712", "6.18.65+rpt-rpi-v8"]
    assert O.reboot_needed("6.12.47+rpt-rpi-2712", dirs, False) == (True, "kernel:6.18.65+rpt-rpi-2712")
    assert O.reboot_needed("6.18.65+rpt-rpi-2712", dirs, False) == (False, None)


def test_another_flavour_does_not_count():
    dirs = ["6.12.47+rpt-rpi-2712", "6.18.65+rpt-rpi-v8"]
    assert O.reboot_needed("6.12.47+rpt-rpi-2712", dirs, False) == (False, None)


def test_debian_abi_numbers_and_the_flag():
    assert O.reboot_needed("6.1.0-28-arm64", ["6.1.0-28-arm64", "6.1.0-30-arm64"], False)[0]
    assert not O.reboot_needed("6.1.0-30-arm64", ["6.1.0-28-arm64", "6.1.0-30-arm64"], False)[0]
    assert O.reboot_needed("6.1.0-30-arm64", [], True) == (True, "flag")
    assert O.reboot_needed("6.1.0-30-arm64", ["6.1.0-31-arm64"], False) == (True, "kernel_removed")


def test_report_shape():
    r = O.report("Debian GNU/Linux 13 (trixie)", "6.12.47+rpt-rpi-2712", APT, 3600, "throttled=0x10000",
                 ["6.12.47+rpt-rpi-2712"], False, {"mode": "all", "state": "done"}, True, 1)
    assert r["updates"] == 4 and r["security_updates"] == 2
    assert r["security_packages"] == ["gstreamer1.0-libav", "libevent-2.1-7t64"]
    assert r["other_packages"] == ["firefox", "linux-image-rpi-2712"]
    assert r["power"]["undervoltage_seen"] and not r["power"]["undervoltage_now"]
    assert r["reboot_required"] is False
    unread = O.report("x", "6.1.0-30-arm64", None, None, None, [], False, None, True, 1)
    assert unread["updates"] is None and unread["security_updates"] is None and unread["power"] == {}
    assert unread["other_packages"] == []


WU = ('{"ok":true,"updates":['
      '{"kb":"5070000","sec":true,"defs":false},'
      '{"kb":"2267602","sec":false,"defs":true},'
      '{"kb":"5069999","sec":false,"defs":false},'
      '{"kb":"","sec":true,"defs":false}]}')


def test_windows_updates_by_kb_without_defender_definitions():
    total, sec, other, sec_count = O.parse_windows_updates(WU)
    assert total == 3                      # the definition update is Windows' own business
    assert sec == ["KB5070000"] and other == ["KB5069999"]
    assert sec_count == 2                  # a security update with no KB still counts


def test_windows_one_update_comes_as_an_object_and_failures_stay_unknown():
    assert O.parse_windows_updates('{"ok":true,"updates":{"kb":"5070000","sec":true,"defs":false}}')[:2] == (1, ["KB5070000"])
    assert O.parse_windows_updates('{"ok":true,"updates":[]}') == (0, [], [], 0)
    assert O.parse_windows_updates('{"ok":false}') is None
    assert O.parse_windows_updates("") is None
    assert O.parse_windows_updates("not json") is None


def test_windows_report_shape_installs_nothing():
    r = O.windows_report("Windows 11 Pro", "10.0.26100.4349", WU, True, 1)
    assert r["updates"] == 3 and r["security_updates"] == 2
    assert r["security_packages"] == ["KB5070000"] and r["other_packages"] == ["KB5069999"]
    assert r["reboot_required"] is True and r["reboot_reason"] == "windows"
    assert r["auto_update_supported"] is False and r["last_upgrade"] is None
    unread = O.windows_report("Windows 11 Pro", "10.0.26100", "", False, 1)
    assert unread["updates"] is None and unread["security_updates"] is None and unread["reboot_required"] is False
