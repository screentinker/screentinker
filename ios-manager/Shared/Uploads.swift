import Foundation

/// Photos and videos to the server's library: POST /api/content, the same endpoint and field ("files")
/// the dashboard's uploader uses (android-admin ShareUploader). The body is written to a file first and
/// sent with uploadTask(fromFile:), so a large video is never held in memory.
enum Uploads {
    static let maxFiles = 50

    struct File {
        let url: URL
        let name: String
        let mimeType: String
    }

    enum Failure: Error, LocalizedError {
        case notSignedIn
        case server(String)
        case unreadable(String)
        var errorDescription: String? {
            switch self {
            case .notSignedIn: return L("share_sign_in_first")
            case .server(let m): return m
            case .unreadable(let n): return n
            }
        }
    }

    /// The multipart body, streamed to `dest` from the files in order.
    static func writeBody(_ files: [File], boundary: String, to dest: URL) throws {
        FileManager.default.createFile(atPath: dest.path, contents: nil)
        let out = try FileHandle(forWritingTo: dest)
        defer { try? out.close() }
        func put(_ s: String) { out.write(Data(s.utf8)) }
        for f in files {
            let name = f.name.replacingOccurrences(of: "\"", with: "").replacingOccurrences(of: "\r", with: "").replacingOccurrences(of: "\n", with: "")
            put("--\(boundary)\r\n")
            put("Content-Disposition: form-data; name=\"files\"; filename=\"\(name)\"\r\n")
            put("Content-Type: \(f.mimeType)\r\n\r\n")
            guard let input = try? FileHandle(forReadingFrom: f.url) else { throw Failure.unreadable(name) }
            defer { try? input.close() }
            while true {
                let chunk = input.readData(ofLength: 256 * 1024)
                if chunk.isEmpty { break }
                out.write(chunk)
            }
            put("\r\n")
        }
        put("--\(boundary)--\r\n")
    }

    /// The new items' ids, from an answer that is either an array or one object.
    static func contentIds(_ data: Data) -> [String] {
        let json = try? JSONSerialization.jsonObject(with: data)
        let objects: [[String: Any]]
        if let arr = json as? [Any] { objects = arr.compactMap { $0 as? [String: Any] } }
        else if let o = json as? [String: Any] { objects = [o] }
        else { objects = [] }
        return objects.compactMap { $0["id"] as? String }.filter(ShareProtocol.isID)
    }

    /// The hidden page ids in a /api/auth/me body (member groups, server lib/page-access.js).
    static func hiddenPages(_ data: Data) -> Set<String> {
        guard let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let arr = o["hidden_pages"] as? [Any] else { return [] }
        return Set(arr.compactMap { $0 as? String }.filter { !$0.isEmpty })
    }

    /// Has this person's workspace hidden the Content page from them? Then a share is not offered as an
    /// upload. Any failure answers false: the server still decides.
    static func uploadsHidden(origin: String, token: String) async -> Bool {
        guard let url = URL(string: origin + "/api/auth/me") else { return false }
        var req = URLRequest(url: url, timeoutInterval: 15)
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        guard let r = try? await URLSession.shared.data(for: req),
              let http = r.1 as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { return false }
        return hiddenPages(r.0).contains("content")
    }

    /// Is this session still good? (A 401 means the person signed out since the app last saw it.)
    static func sessionValid(origin: String, token: String) async -> Bool? {
        guard let url = URL(string: origin + "/api/auth/me") else { return nil }
        var req = URLRequest(url: url, timeoutInterval: 15)
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        guard let r = try? await URLSession.shared.data(for: req), let http = r.1 as? HTTPURLResponse else { return nil }
        if http.statusCode == 401 || http.statusCode == 403 { return false }
        return (200..<300).contains(http.statusCode) ? true : nil
    }

    /// Upload, then answer the new ids. `progress` gets 0...1.
    static func upload(_ files: [File], origin: String, token: String,
                       progress: @escaping (Double) -> Void = { _ in }) async throws -> [String] {
        guard let url = URL(string: origin + "/api/content") else { throw Failure.server("bad address") }
        let boundary = "----stm" + UUID().uuidString.replacingOccurrences(of: "-", with: "")
        let body = FileManager.default.temporaryDirectory.appendingPathComponent("upload-\(UUID().uuidString).multipart")
        defer { try? FileManager.default.removeItem(at: body) }
        try writeBody(files, boundary: boundary, to: body)

        var req = URLRequest(url: url, timeoutInterval: 300)
        req.httpMethod = "POST"
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")

        let delegate = ProgressDelegate(progress)
        let session = URLSession(configuration: .default, delegate: delegate, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        let (data, res) = try await session.upload(for: req, fromFile: body)
        let status = (res as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401 { throw Failure.notSignedIn }
        guard (200..<300).contains(status) else {
            let msg = ((try? JSONSerialization.jsonObject(with: data)) as? [String: Any])?["error"] as? String
            throw Failure.server((msg?.isEmpty == false ? msg! : "HTTP \(status)"))
        }
        return contentIds(data)
    }

    private final class ProgressDelegate: NSObject, URLSessionTaskDelegate {
        let report: (Double) -> Void
        init(_ report: @escaping (Double) -> Void) { self.report = report }
        func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64,
                        totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
            guard totalBytesExpectedToSend > 0 else { return }
            report(Double(totalBytesSent) / Double(totalBytesExpectedToSend))
        }
    }
}

/// Ids the Share Extension uploaded, waiting for the app to open "Which screens?" with them
/// (#/simple/upload?ids=…, as the Android app does straight after its upload).
struct PendingUpload: Codable, Equatable {
    static let maxAge: TimeInterval = 30 * 60
    private static let key = "upload.pending"

    var origin: String
    var ids: [String]
    var createdAt: Date

    func save(_ defaults: UserDefaults = AppGroup.defaults) {
        if let d = try? JSONEncoder().encode(self) { defaults.set(d, forKey: Self.key) }
    }

    /// Read once, for this server only; stale or foreign entries are dropped.
    static func take(for origin: String, _ defaults: UserDefaults = AppGroup.defaults, now: Date = Date()) -> PendingUpload? {
        guard let d = defaults.data(forKey: key), let p = try? JSONDecoder().decode(PendingUpload.self, from: d) else { return nil }
        let age = now.timeIntervalSince(p.createdAt)
        if age < -5 || age > maxAge { defaults.removeObject(forKey: key); return nil }
        guard p.origin == origin else { return nil }
        defaults.removeObject(forKey: key)
        let ids = p.ids.filter(ShareProtocol.isID)
        return ids.isEmpty ? nil : PendingUpload(origin: p.origin, ids: Array(ids.prefix(Uploads.maxFiles)), createdAt: p.createdAt)
    }

    /// The Simple view's "Upload photos" task at "Which screens?" with these items.
    var route: String { "#/simple/upload?ids=" + ids.joined(separator: ",") }
}
