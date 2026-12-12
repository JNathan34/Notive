import SwiftUI
import WebKit
import Capacitor

struct CapacitorView: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> VaultController { VaultController() }
    func updateUIViewController(_ vc: VaultController, context: Context) {}
}

final class VaultController: CAPBridgeViewController, WKUIDelegate {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(BundledAssets())
        bridge?.registerPluginInstance(VaultDevice())
        webView?.uiDelegate = self
        webView?.allowsLinkPreview = false
        webView?.configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        NotificationCenter.default.addObserver(self, selector: #selector(resumed),
            name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    @objc private func resumed() {
        bridge?.triggerWindowJSEvent(eventName: "notive-resume")
    }

    // No untrusted popups or automatic launches from links in notes.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        nil
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(.deny)
    }
}

// Replace the optional runtime server-switching API with an empty method list.
@objc(BundledAssets)
final class BundledAssets: CAPPlugin, CAPBridgedPlugin {
    let identifier = "BundledAssets"
    let jsName = "WebView"
    let pluginMethods: [CAPPluginMethod] = []
}
