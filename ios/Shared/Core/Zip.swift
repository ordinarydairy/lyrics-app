import Compression
import Foundation

enum Zip {
    private static let unreadable = Failure("That zip file could not be read.")
    /// Far more than any lyric file, so that a broken size cannot use up the memory.
    private static let largest = 32_000_000

    static func read(_ data: Data) throws -> [LyricFile] {
        let bytes = [UInt8](data)
        func u16(_ at: Int) throws -> Int {
            guard at >= 0, at + 2 <= bytes.count else { throw unreadable }
            return Int(bytes[at]) | Int(bytes[at + 1]) << 8
        }
        func u32(_ at: Int) throws -> Int { try u16(at) | u16(at + 2) << 16 }

        guard bytes.count >= 22 else { throw unreadable }
        let lowest = max(0, bytes.count - 22 - 65535)
        guard let end = try stride(from: bytes.count - 22, through: lowest, by: -1).first(where: { try u32($0) == 0x0605_4b50 }) else { throw unreadable }
        var at = try u32(end + 16)
        var files: [LyricFile] = []
        for _ in 0..<(try u16(end + 10)) {
            guard try u32(at) == 0x0201_4b50 else { throw unreadable }
            let flags = try u16(at + 8), method = try u16(at + 10)
            let packed = try u32(at + 20), size = try u32(at + 24)
            let nameLength = try u16(at + 28)
            let local = try u32(at + 42)
            let next = try at + 46 + nameLength + u16(at + 30) + u16(at + 32)
            guard at + 46 + nameLength <= bytes.count else { throw unreadable }
            let path = String(decoding: bytes[(at + 46)..<(at + 46 + nameLength)], as: UTF8.self).replacingOccurrences(of: "\\", with: "/")
            at = next
            let base = path.split(separator: "/").last ?? ""
            if path.isEmpty || path.hasSuffix("/") || path.hasPrefix("__MACOSX/") || base == ".DS_Store" || base.hasPrefix("._") { continue }
            if flags & 1 != 0 { throw Failure("That zip file is password-protected.") }
            guard try u32(local) == 0x0403_4b50 else { throw unreadable }
            let start = try local + 30 + u16(local + 26) + u16(local + 28)
            guard start + packed <= bytes.count, size <= largest else { throw unreadable }
            let raw = Array(bytes[start..<(start + packed)])
            switch method {
            case 0: files.append(LyricFile(path: path, data: Data(raw)))
            case 8: files.append(LyricFile(path: path, data: try inflate(raw, size: size)))
            default: throw Failure("That zip file uses a compression method Verse cannot read.")
            }
        }
        if files.isEmpty { throw Failure("That zip file has no lyric files to upload.") }
        return files
    }

    private static func inflate(_ raw: [UInt8], size: Int) throws -> Data {
        if size == 0 { return Data() }
        var out = [UInt8](repeating: 0, count: size)
        let count = compression_decode_buffer(&out, size, raw, raw.count, nil, COMPRESSION_ZLIB)
        guard count == size else { throw unreadable }
        return Data(out)
    }

    /// A zip without compression, which every computer can open.
    static func write(_ files: [(name: String, text: String)]) -> Data {
        var body = Data(), index = Data()
        func put(_ data: inout Data, _ values: [(Int, Int)]) {
            for (value, bytes) in values { for i in 0..<bytes { data.append(UInt8(truncatingIfNeeded: value >> (8 * i))) } }
        }
        for file in files {
            let name = Data(file.name.utf8), text = Data(file.text.utf8), offset = body.count, crc = Int(crc32(text))
            // 0x0800 says that names are UTF-8.
            put(&body, [(0x0403_4b50, 4), (20, 2), (0x0800, 2), (0, 2), (0, 4), (crc, 4), (text.count, 4), (text.count, 4), (name.count, 2), (0, 2)])
            body.append(name)
            body.append(text)
            put(&index, [(0x0201_4b50, 4), (20, 2), (20, 2), (0x0800, 2), (0, 2), (0, 4), (crc, 4), (text.count, 4), (text.count, 4)])
            put(&index, [(name.count, 2), (0, 2), (0, 2), (0, 2), (0, 2), (0, 4), (offset, 4)])
            index.append(name)
        }
        let start = body.count
        body.append(index)
        put(&body, [(0x0605_4b50, 4), (0, 4), (files.count, 2), (files.count, 2), (index.count, 4), (start, 4), (0, 2)])
        return body
    }

    private static func crc32(_ data: Data) -> UInt32 {
        ~data.reduce(~UInt32(0)) { crc, byte in
            (0..<8).reduce(crc ^ UInt32(byte)) { crc, _ in crc & 1 == 1 ? crc >> 1 ^ 0xedb8_8320 : crc >> 1 }
        }
    }
}
