import Foundation

/// The Rust lyric engine, which searches the lyric libraries from this phone.
enum Engine {
    static let shared = Library(
        lyrics: { try await request("lyrics", $0) },
        sources: { try await request("sources", $0) },
        search: { try await request("search", ["q": $0]) },
        align: { try await request("align", $0) }
    )

    private struct Request<Params: Encodable>: Encodable {
        let method: String
        let params: Params
    }

    private struct Reply<Value: Decodable>: Decodable {
        let ok: Value?
        let error: String?
    }

    private static let offline = Failure("Lyrics could not be loaded. Check the connection and try again.")

    static func request<Value: Decodable>(_ method: String, _ params: some Encodable) async throws -> Value {
        let body = String(decoding: try Coding.encoder.encode(Request(method: method, params: params)), as: UTF8.self)
        let text = try await withCheckedThrowingContinuation { (waiter: CheckedContinuation<Data, Error>) in
            let token = Waiting.shared.add(waiter)
            verse_request(body, token) { token, reply in
                guard let reply else { return Waiting.shared.finish(token, .failure(Engine.offline)) }
                Waiting.shared.finish(token, .success(Data(bytes: reply, count: strlen(reply))))
            }
            DispatchQueue.global().asyncAfter(deadline: .now() + 30) {
                Waiting.shared.finish(token, .failure(Engine.offline))
            }
        }
        let reply = try Coding.decoder.decode(Reply<Value>.self, from: text)
        if let value = reply.ok { return value }
        throw Failure(reply.error ?? offline.message)
    }

    /// The requests that have not been answered. Whichever comes first, the reply or the time limit, takes the waiter away.
    private final class Waiting: @unchecked Sendable {
        static let shared = Waiting()
        private let lock = NSLock()
        private var next: UInt64 = 0
        private var waiters: [UInt64: CheckedContinuation<Data, Error>] = [:]

        func add(_ waiter: CheckedContinuation<Data, Error>) -> UInt64 {
            lock.withLock {
                next += 1
                waiters[next] = waiter
                return next
            }
        }

        func finish(_ token: UInt64, _ result: Result<Data, Error>) {
            lock.withLock { waiters.removeValue(forKey: token) }?.resume(with: result)
        }
    }
}

struct LyricsQuery: Encodable, Equatable {
    var source: String?
    var id: String?
    var title: String?
    var artist: String?
    var album: String?
    var duration: Double?
    var lang: String?
}

struct AlignRequest: Encodable {
    var originals: [String]
    var paste: String
    var title: String
    var artist: String
    var apiKey: String?
}

struct AlignReply: Decodable {
    var lines: [String?]
}

/// Where lyrics come from. Tests put their own answers here.
struct Library: Sendable {
    var lyrics: @Sendable (LyricsQuery) async throws -> Song
    var sources: @Sendable (LyricsQuery) async throws -> [SourceTiming]
    var search: @Sendable (String) async throws -> [TrackHit]
    var align: @Sendable (AlignRequest) async throws -> AlignReply
    /// Asks again for lyrics that `lyrics` may have kept.
    var renew: (@Sendable (LyricsQuery) async throws -> Song)?

    func lyrics(_ query: LyricsQuery, fresh: Bool) async throws -> Song { try await (fresh ? renew ?? lyrics : lyrics)(query) }
}
