import Foundation
import Security

/// Small secrets: the Spotify sign-in and the Gemini key. Tests keep them in memory instead.
struct Secrets: Sendable {
    var read: @Sendable (String) -> String?
    /// Nil removes the secret.
    var write: @Sendable (String, String?) -> Void

    static let keychain = Secrets(
        read: { name in
            var query = item(name)
            query[kSecReturnData] = true
            var found: CFTypeRef?
            query[kSecMatchLimit] = kSecMatchLimitOne
            guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess, let data = found as? Data else { return nil }
            return String(data: data, encoding: .utf8)
        },
        write: { name, value in
            SecItemDelete(item(name) as CFDictionary)
            guard let value else { return }
            var query = item(name)
            query[kSecValueData] = Data(value.utf8)
            query[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            // The widgets read the Spotify login too.
            if let group = Container.group {
                query[kSecAttrAccessGroup] = group
                if SecItemAdd(query as CFDictionary, nil) == errSecSuccess { return }
                // Better a login that only the app can read than none.
                query[kSecAttrAccessGroup] = nil
            }
            SecItemAdd(query as CFDictionary, nil)
        }
    )

    private static func item(_ name: String) -> [CFString: Any] {
        [kSecClass: kSecClassGenericPassword, kSecAttrService: "verse", kSecAttrAccount: name]
    }
}
