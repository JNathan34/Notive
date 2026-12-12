import UIKit
import WebKit
import Capacitor
import CryptoKit

private final class StagedExport {
    static let root = FileManager.default.temporaryDirectory.appendingPathComponent("NotiveExports", isDirectory: true)
    let id = UUID().uuidString
    let file: URL
    private let directory: URL
    private let expected: Int
    private var received = 0
    private var stream: FileHandle?
    private var digest = SHA256()

    init(name: String?, size: Int) throws {
        guard let name, !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              !name.hasPrefix("."), !name.hasSuffix("."), !name.hasSuffix(" "), name.utf8.count <= 220,
              !ShellRules.matches(name, #"[\x00-\x1f\x7f/\\:*?"<>|\x{202a}-\x{202e}\x{2066}-\x{2069}]"#),
              (0...600 * 1024 * 1024).contains(size) else { throw DeviceError.invalid }
        expected = size
        directory = Self.root.appendingPathComponent(id, isDirectory: true)
        file = directory.appendingPathComponent(name, isDirectory: false)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try Data().write(to: file, options: [.withoutOverwriting, .completeFileProtection])
        stream = try FileHandle(forWritingTo: file)
    }

    func append(offset: Int, base64: String?) throws {
        guard let stream, offset == received, let base64, base64.utf8.count <= 256 * 1024,
              let data = Data(base64Encoded: base64), !data.isEmpty, received + data.count <= expected
        else { throw DeviceError.invalid }
        try stream.write(contentsOf: data)
        received += data.count
        digest.update(data: data)
    }

    func seal() throws {
        guard let handle = stream, received == expected else { throw DeviceError.invalid }
        try handle.synchronize()
        try handle.close()
        stream = nil
        let verify = try FileHandle(forReadingFrom: file)
        defer { try? verify.close() }
        var known = SHA256()
        while let chunk = try verify.read(upToCount: 65536), !chunk.isEmpty {
            known.update(data: chunk)
        }
        guard known.finalize() == digest.finalize() else { throw DeviceError.invalid }
    }

    deinit {
        try? stream?.close()
        try? FileManager.default.removeItem(at: directory)
    }
}

@objc(VaultDevice)
public final class VaultDevice: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate {
    public let identifier = "VaultDevice"
    public let jsName = "VaultDevice"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "openExternal", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "exportStart", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "exportChunk", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "exportFinish", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "exportCancel", returnType: CAPPluginReturnPromise)
    ]

    // Own all mutable transfer state and file access on one queue. The picker stays on the main thread.
    private let work = DispatchQueue(label: "io.github.jnathan34.folio.mobile-transfer")
    private var pending: StagedExport?
    private var pickerCall: CAPPluginCall?

    @objc override public func load() {
        work.async { try? FileManager.default.removeItem(at: StagedExport.root) }
    }

    @objc override public func shouldOverrideLoad(_ navigationAction: WKNavigationAction) -> NSNumber? {
        guard navigationAction.targetFrame?.isMainFrame == true,
              let url = navigationAction.request.url, url.scheme == "capacitor", url.host == "notive.localhost",
              url.port == nil, url.user == nil, url.password == nil, url.query == nil,
              ["", "/", "/index.html", "/upgrade.html"].contains(url.path) else { return NSNumber(value: true) }
        return NSNumber(value: false)
    }

    @objc func openExternal(_ call: CAPPluginCall) {
        guard let url = try? ShellRules.pairing(call.getString("url")) else {
            call.reject("Invalid sign-in request.")
            return
        }
        DispatchQueue.main.async {
            UIApplication.shared.open(url, options: [:]) { opened in
                if opened { call.resolve() }
                else { call.reject("Could not open the sign-in page. Check your browser.") }
            }
        }
    }

    @objc func getSession(_ call: CAPPluginCall) {
        do {
            let origin = try ShellRules.origin(call.getString("origin"))
            if let token = try SecureSessions.get(origin) { call.resolve(["token": token]) }
            else { call.resolve() }
        } catch { call.reject("Unlock this device and reconnect your account.") }
    }

    @objc func setSession(_ call: CAPPluginCall) {
        do {
            let origin = try ShellRules.origin(call.getString("origin"))
            let token = call.options["token"] is NSNull ? nil : try ShellRules.session(call.getString("token"))
            try SecureSessions.set(origin, token)
            call.resolve()
        } catch { call.reject("Secure sign-in requires a device passcode. Check Settings and try again.") }
    }

    @objc func exportStart(_ call: CAPPluginCall) {
        work.async {
            guard self.pending == nil else { call.reject("Finish your previous export first."); return }
            do {
                let job = try StagedExport(name: call.getString("name"), size: call.getInt("size") ?? -1)
                self.pending = job
                call.resolve(["id": job.id])
            } catch { call.reject("Could not stage this export. Check the filename and free space.") }
        }
    }

    @objc func exportChunk(_ call: CAPPluginCall) {
        work.async {
            do {
                guard let job = self.pending, call.getString("id") == job.id else { throw DeviceError.invalid }
                try job.append(offset: call.getInt("offset") ?? -1, base64: call.getString("data"))
                call.resolve()
            } catch { call.reject("Could not stage this export. Check device storage and try again.") }
        }
    }

    @objc func exportCancel(_ call: CAPPluginCall) {
        work.async {
            if self.pickerCall == nil, let job = self.pending, call.getString("id") == job.id {
                self.pending = nil
            }
            call.resolve()
        }
    }

    @objc func exportFinish(_ call: CAPPluginCall) {
        work.async {
            do {
                guard let job = self.pending, call.getString("id") == job.id, self.pickerCall == nil
                else { throw DeviceError.invalid }
                try job.seal()
                self.pickerCall = call
                DispatchQueue.main.async {
                    guard let view = self.bridge?.viewController, view.presentedViewController == nil else {
                        self.finish(saved: false)
                        return
                    }
                    let picker = UIDocumentPickerViewController(forExporting: [job.file], asCopy: true)
                    picker.delegate = self
                    picker.modalPresentationStyle = .fullScreen
                    view.present(picker, animated: true)
                }
            } catch { call.reject("The export is incomplete. Save a new copy.") }
        }
    }

    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        finish(saved: !urls.isEmpty)
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        finish(saved: false)
    }

    private func finish(saved: Bool) {
        work.async {
            let call = self.pickerCall
            self.pickerCall = nil
            self.pending = nil
            if saved { call?.resolve() }
            else { call?.reject("Export cancelled.", "CANCELLED") }
        }
    }
}
