package io.github.jnathan34.folio;

import android.content.Context;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;

import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.view.WindowCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.plugin.SystemBars;

import java.io.ByteArrayInputStream;
import java.util.Collections;

public final class MainActivity extends BridgeActivity {
    // A native review build always boots its signed, bundled files. Do not expose
    // the optional Capacitor API for changing the website's root at runtime.
    @CapacitorPlugin(name = "WebView")
    public static final class BundledAssets extends Plugin {}

    // When WebView handles insets through native padding, the window background
    // shows through behind system icons. Capacitor sets their appearance before
    // resolving this colour. Follow that selection even if the app theme differs
    // from the device theme. Capacitor keeps its keyboard and inset handling.
    @CapacitorPlugin(name = "SystemBars")
    public static final class EditorBars extends SystemBars {
        @Override public int getThemeColor(Context context, int attribute) {
            if (attribute != android.R.attr.windowBackground) return super.getThemeColor(context, attribute);
            Window window = getActivity().getWindow();
            boolean light = WindowCompat.getInsetsController(window, window.getDecorView())
                    .isAppearanceLightStatusBars();
            return context.getColor(light ? R.color.editor_light : R.color.editor_dark);
        }
    }

    private ValueCallback<Uri[]> selection;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable refreshRoute = this::reflectDefaultRoute;
    private ConnectivityManager connectivity;
    private ConnectivityManager.NetworkCallback networkChanges;
    private Boolean lastRoute;
    private final ActivityResultLauncher<Intent> picker =
            registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), this::documents);

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(BundledAssets.class);
        registerPlugin(EditorBars.class);
        registerPlugin(VaultDevice.class);
        registerPlugin(AppUpdates.class);
        super.onCreate(savedInstanceState);
        if (bridge == null) return;
        EdgeToEdge.enable(this);
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false);
        WebView web = bridge.getWebView();
        WebSettings settings = web.getSettings();
        settings.setAllowFileAccess(false);
        settings.setGeolocationEnabled(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                // The keyboard consumes Back first. Let the active dialog or drawer
                // apply its own cancellation rules before backgrounding the task.
                web.evaluateJavascript("window.dispatchEvent(new Event('notive-back',{cancelable:true}))",
                        result -> {
                            if (!"false".equals(result) && !isFinishing() && !isDestroyed())
                                moveTaskToBack(true);
                        });
            }
        });
        bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                lastRoute = null;
                reflectDefaultRoute();
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                // The packager ships no filesystem proxy or dynamic assets. Refuse Capacitor's
                // optional native file and HTTP proxy paths, including encoded aliases.
                if (ShellRules.HOST.equalsIgnoreCase(url.getHost()) &&
                        (!"https".equals(url.getScheme()) || !ShellRules.HOST.equals(url.getEncodedAuthority())
                        || !"GET".equals(request.getMethod()) || !bundledPath(url.getEncodedPath()))) {
                    return new WebResourceResponse("text/plain", "UTF-8", 403, "Denied",
                            Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
                }
                return super.shouldInterceptRequest(view, request);
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) { request.deny(); }

            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                                        FileChooserParams params) {
                if (selection != null || !localDocument(Uri.parse(view.getUrl()))) {
                    callback.onReceiveValue(null);
                    return true;
                }
                selection = callback;
                Intent choose = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("*/*")
                        .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                try {
                    picker.launch(choose);
                } catch (Exception error) {
                    selection = null;
                    callback.onReceiveValue(null);
                }
                return true;
            }
        });
    }

    // WebView may initialise navigator.onLine before its network observer is ready.
    // Use the OS route for this app, including Ethernet and private networks. A
    // default route doesn't prove that a particular sync server is reachable.
    private void reflectDefaultRoute() {
        if (networkChanges == null || bridge == null || isDestroyed()) return;
        boolean available = connectivity.getActiveNetwork() != null;
        if (lastRoute == null || available != lastRoute) {
            bridge.getWebView().setNetworkAvailable(available);
            lastRoute = available;
        }
    }

    @Override public void onResume() {
        super.onResume();
        if (bridge == null || networkChanges != null) return;
        connectivity = getSystemService(ConnectivityManager.class);
        if (connectivity == null) return;
        networkChanges = new ConnectivityManager.NetworkCallback() {
            private void changed() {
                if (networkChanges != this) return;
                // Read the current default after callback dispatch. Several
                // notifications may refer to a route that has already changed.
                main.removeCallbacks(refreshRoute);
                main.post(refreshRoute);
            }

            @Override public void onAvailable(Network network) { changed(); }
            @Override public void onLost(Network network) { changed(); }
            @Override public void onCapabilitiesChanged(Network network, NetworkCapabilities caps) { changed(); }
            @Override public void onBlockedStatusChanged(Network network, boolean blocked) { changed(); }
        };
        connectivity.registerDefaultNetworkCallback(networkChanges, main);
        lastRoute = null;
        reflectDefaultRoute();
    }

    @Override public void onPause() {
        if (networkChanges != null) {
            connectivity.unregisterNetworkCallback(networkChanges);
            networkChanges = null;
        }
        main.removeCallbacks(refreshRoute);
        super.onPause();
    }

    static boolean localDocument(Uri target) {
        return target != null && "https".equals(target.getScheme())
                && ShellRules.HOST.equals(target.getEncodedAuthority()) && target.getQuery() == null
                && ("/".equals(target.getEncodedPath()) || "/index.html".equals(target.getEncodedPath())
                || "/upgrade.html".equals(target.getEncodedPath()));
    }

    private static boolean bundledPath(String path) {
        return path != null && !path.startsWith("/_capacitor_") && (path.equals("/") || path.matches("/(?:assets/|brand/)?[a-zA-Z0-9_][a-zA-Z0-9_.-]*"));
    }

    private void documents(ActivityResult result) {
        ValueCallback<Uri[]> callback = selection;
        selection = null;
        if (callback == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != RESULT_OK || data == null
                || (data.getFlags() & Intent.FLAG_GRANT_READ_URI_PERMISSION) == 0) {
            callback.onReceiveValue(null);
            return;
        }
        int count = data.getClipData() == null ? 1 : data.getClipData().getItemCount();
        if (count < 1 || count > 128) {
            callback.onReceiveValue(null);
            return;
        }
        Uri[] uris = new Uri[count];
        for (int i = 0; i < count; i++) {
            Uri uri = data.getClipData() == null ? data.getData() : data.getClipData().getItemAt(i).getUri();
            if (uri == null || !"content".equals(uri.getScheme())) {
                callback.onReceiveValue(null);
                return;
            }
            uris[i] = uri;
        }
        callback.onReceiveValue(uris);
    }

    @Override public void onDestroy() {
        if (selection != null) selection.onReceiveValue(null);
        selection = null;
        super.onDestroy();
    }
}
