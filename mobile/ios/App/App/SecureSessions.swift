import Foundation
import Security
import CryptoKit

enum DeviceError: Error { case invalid, unavailable }

enum ShellRules {
    static func matches(_ value: String, _ pattern: String) -> Bool {
        value.range(of: pattern, options: .regularExpression) != nil
    }

    static func origin(_ value: String?) throws -> String {
        guard let raw = value, raw.utf8.count <= 300,
              matches(raw, #"\Ahttps://(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::[1-9][0-9]{0,4})?\z"#),
              let url = URLComponents(string: raw), let host = url.host,
              !host.isEmpty, host != "notive.localhost", !host.hasSuffix("."), host.count <= 253,
              url.port != 443, (url.port ?? 443) <= 65535,
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil, url.path.isEmpty
        else { throw DeviceError.invalid }
        if matches(host, #"\A[0-9.]+\z"#) {
            let parts = host.components(separatedBy: ".")
            guard parts.count == 4, parts.allSatisfy({ part in
                guard let value = UInt8(part) else { return false }
                return String(value) == part
            }) else { throw DeviceError.invalid }
        } else if !host.contains(":") {
            guard host.components(separatedBy: ".").allSatisfy({
                matches($0, #"\A[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\z"#)
            }) else { throw DeviceError.invalid }
        }
        return raw
    }

    static func pairing(_ value: String?) throws -> URL {
        guard let raw = value, raw.utf8.count <= 400, let marker = raw.range(of: "/pair/#"),
              matches(String(raw[marker.upperBound...]), #"\A[a-zA-Z0-9_-]{32,80}\z"#),
              let url = URL(string: raw) else { throw DeviceError.invalid }
        _ = try origin(String(raw[..<marker.lowerBound]))
        return url
    }

    static func session(_ token: String?) throws -> String {
        guard let token, matches(token, #"\A[a-zA-Z0-9_-]{32,128}\z"#)
        else { throw DeviceError.invalid }
        return token
    }
}

// Only store a revocable application session. Never persist a provider token here.
enum SecureSessions {
    private static let service = "io.github.jnathan34.folio.sessions.v1"

    private static func query(_ origin: String) -> [String: Any] {
        let key = Data(SHA256.hash(data: Data(origin.utf8))).base64EncodedString()
        return [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrAccount as String: key,
            kSecAttrService as String: service,
            kSecAttrSynchronizable as String: false
        ]
    }

    static func get(_ origin: String) throws -> String? {
        var request = query(origin)
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var answer: CFTypeRef?
        let status = SecItemCopyMatching(request as CFDictionary, &answer)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let bytes = answer as? Data else { throw DeviceError.unavailable }
        return try ShellRules.session(String(data: bytes, encoding: .utf8))
    }

    static func set(_ origin: String, _ token: String?) throws {
        let request = query(origin)
        guard let token else {
            let status = SecItemDelete(request as CFDictionary)
            if status != errSecSuccess && status != errSecItemNotFound { throw DeviceError.unavailable }
            return
        }
        let data: [String: Any] = [
            kSecValueData as String: Data(try ShellRules.session(token).utf8),
            kSecAttrAccessible as String: kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly
        ]
        var status = SecItemUpdate(request as CFDictionary, data as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(request.merging(data) { _, update in update } as CFDictionary, nil)
        }
        if status != errSecSuccess { throw DeviceError.unavailable }
    }
}
