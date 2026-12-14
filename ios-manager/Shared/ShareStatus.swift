import Foundation

/// The live state of a screen share, written by the Broadcast Extension and read by the app (and the
/// app's Stop request the other way). In the App Group's defaults; the app polls it while its "Share my
/// screen" sheet is open, the extension polls the stop flag once a second. Nothing secret in here.
struct ShareStatus: Codable, Equatable {
    /// "joining" | "connecting" | "negotiating" | "live" | "ended"
    var state: String
    var host: String
    var screenName: String
    var live: Int
    var total: Int
    /// Why it ended (the server's or this side's reason), once state is "ended".
    var ended: String?
    /// A screen that is not showing this share: (screen name, reason).
    var noticeScreen: String?
    var noticeReason: String?
    var updatedAt: Date

    var active: Bool { state != "ended" }

    private static let key = "share.status"
    private static let stopKey = "share.stop"

    static func read(_ defaults: UserDefaults = AppGroup.defaults) -> ShareStatus? {
        guard let d = defaults.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(ShareStatus.self, from: d)
    }

    func write(_ defaults: UserDefaults = AppGroup.defaults) {
        if let d = try? JSONEncoder().encode(self) { defaults.set(d, forKey: Self.key) }
    }

    static func clear(_ defaults: UserDefaults = AppGroup.defaults) {
        defaults.removeObject(forKey: key)
        defaults.removeObject(forKey: stopKey)
    }

    /// The app's Stop: the extension ends the share when it sees this.
    static func requestStop(_ defaults: UserDefaults = AppGroup.defaults, now: Date = Date()) {
        defaults.set(now.timeIntervalSince1970, forKey: stopKey)
    }

    /// True once after the app asked to stop (the flag is consumed).
    static func takeStopRequest(_ defaults: UserDefaults = AppGroup.defaults) -> Bool {
        guard defaults.object(forKey: stopKey) != nil else { return false }
        defaults.removeObject(forKey: stopKey)
        return true
    }

    /// The person-facing words for why a share ended: GuestShareActivity.endText.
    static func endText(_ reason: String, host: String) -> String {
        switch reason {
        case "stopped_by_sharer": return L("gs_end_stopped")
        case "invalid_code": return L("gs_end_invalid_code")
        case "busy": return L("gs_end_busy")
        case "slow_down": return L("gs_end_slow_down")
        case "offline", "screen_offline", "screen_left": return L("gs_end_offline")
        case "unsupported", "screen_unsupported": return L("gs_end_unsupported")
        case "disabled", "workspace_disabled", "disabled_by_admin": return L("gs_end_disabled")
        case "removed": return L("gs_end_removed")
        case "stopped_by_owner": return L("gs_end_owner")
        case "max_duration": return L("gs_end_max")
        case "connection_failed": return L("gs_end_failed")
        case "screen_unreachable", "not_connected": return L("gs_end_unreachable")
        case "signalling_failed", "signalling_closed": return L("gs_end_network", host)
        case "capture_failed": return L("gs_end_capture")
        case "not_started": return L("bc_not_started")
        default: return L("gs_end_generic")
        }
    }

    /// The line under "Sharing to …" while it runs.
    var stateText: String {
        switch state {
        case "live": return total > 1 ? L("gs_state_live_n", live, total) : L("gs_state_live")
        case "negotiating": return L("gs_state_negotiating")
        case "joining": return L("gs_state_joining")
        default: return L("gs_state_connecting")
        }
    }

    var noticeText: String? {
        guard let reason = noticeReason else { return nil }
        let screen = (noticeScreen ?? "").isEmpty ? host : noticeScreen!
        return reason == "single_presenter" ? L("gs_notice_single", screen) : L("gs_notice_skipped", screen)
    }
}

/// A localized string from this target's Localizable.strings (Shared/Resources), formatted.
func L(_ key: String, _ args: CVarArg...) -> String {
    let format = NSLocalizedString(key, tableName: nil, bundle: .main, value: key, comment: "")
    return args.isEmpty ? format : String(format: format, locale: Locale.current, arguments: args)
}
