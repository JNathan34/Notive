package io.github.jnathan34.folio;

import static org.junit.Assert.*;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Bitmap;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.AtomicFile;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.PixelCopy;
import android.view.View;
import android.view.Window;
import android.webkit.WebView;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.filters.SdkSuppress;
import androidx.test.platform.app.InstrumentationRegistry;

import org.json.JSONArray;
import org.junit.Assume;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;

/** Only run on a fresh disposable test target with the independent .review package. */
@RunWith(AndroidJUnit4.class)
public class DeviceChecks {
    private static final String HOST = "https://notive.localhost";
    private static final String LABEL = "Offline notebook 早";
    private static final String EDIT = "Saved without a network 456";

    @Test public void navigationAndKeyStore() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals("io.github.jnathan34.folio.review", context.getPackageName());
        assertTrue(MainActivity.localDocument(Uri.parse(HOST + "/")));
        for (String bad : new String[]{HOST + ".evil/", HOST + "@host/", HOST + ":443/",
                HOST + "/_capacitor_file_/private", HOST + "/?session=foo", "file:///index.html",
                "data:text/html,untrusted", "javascript:alert(1)", "intent://external"})
            assertFalse(MainActivity.localDocument(Uri.parse(bad)));

        String first = "https://one.example", second = "https://two.example";
        SessionStore store = new SessionStore(context);
        String synthetic = UUID.randomUUID().toString() + "_sample";
        try {
            store.set(first, synthetic);
            assertEquals(synthetic, new SessionStore(context).get(first));
            assertNull(store.get(second));
            byte[] encrypted = store.file(first).readFully();
            assertFalse(new String(encrypted, StandardCharsets.UTF_8).contains(synthetic));
            AtomicFile other = store.file(second);
            FileOutputStream output = other.startWrite();
            output.write(encrypted);
            other.finishWrite(output);
            boolean rejected = false;
            try { store.get(second); }
            catch (Exception expected) { rejected = true; }
            assertTrue(rejected);
        } finally {
            store.set(first, null);
            store.set(second, null);
        }
        assertNull(store.get(first));
    }

    // CPU-only Android guests emulate the CPU and graphics stack. Only the
    // explicit instrumentation option changes deadlines. Assertions and the
    // shipped application keep exactly the same behaviour as on a device.
    private long seconds(int normal) {
        return "software".equals(InstrumentationRegistry.getArguments().getString("notiveEmulation"))
                ? normal * 8L : normal;
    }

    private String evaluate(ActivityScenario<MainActivity> activity, String expression) throws Exception {
        ArrayBlockingQueue<String> result = new ArrayBlockingQueue<>(1);
        activity.onActivity(instance -> {
            WebView view = instance.getBridge().getWebView();
            view.evaluateJavascript(expression, value -> result.offer(value == null ? "undefined" : value));
        });
        String value = result.poll(seconds(15), TimeUnit.SECONDS);
        assertNotNull("The Android WebView did not answer.", value);
        return value;
    }

    // Restrict diagnostics to flags and lengths. Never dump the DOM, selection,
    // console output, app storage, session values or the current URL to CI.
    private String uiState(ActivityScenario<MainActivity> activity) {
        try {
            String state = evaluate(activity, "(()=>{const e=document.querySelector('.cm-content'),"
                    + "s=window.getSelection(),r=document.querySelector('.prose');"
                    + "return 'UI state editable='+Number(e?.isContentEditable===true)"
                    + "+' focused='+Number(!!e && document.activeElement===e)"
                    + "+' documentFocus='+Number(document.hasFocus())"
                    + "+' selected='+Number(!!s?.anchorNode && !!e?.contains(s.anchorNode))"
                    + "+' selectionLength='+(s?.toString().length||0)"
                    + "+' editorLength='+(e?.textContent.length||0)"
                    + "+' lineLength='+(e?.querySelectorAll('.cm-line')[1]?.textContent.length||0)"
                    + "+' onLine='+Number(!!s?.anchorNode && !!e?.querySelectorAll('.cm-line')[1]?.contains(s.anchorNode))"
                    + "+' caretLine='+(1+Array.from(document.querySelectorAll('.cm-line')).findIndex(x=>x.contains(s?.anchorNode)))"
                    + "+' offset='+(s?.anchorOffset||0)"
                    + "+' inputIndex='+(1+(e?.textContent.indexOf('Saved')??-1))"
                    + "+' visibleLines='+Number(!!document.querySelector('.cm-focused'))"
                    + "+' lines='+document.querySelectorAll('.cm-line').length"
                    + "+' readerLength='+(r?.textContent.length||0)"
                    + "+' pending='+Number(!!document.querySelector('[data-native-pending=true]'))"
                    + "+' dialog='+Number(!!document.querySelector('dialog[open]'))"
                    + "+' alert='+Number(!!document.querySelector('[role=alert]'))"
                    + "+' failedFrame='+Number(window.notiveFrame?.startsWith('failed-')===true)"
                    + "})()");
            if (state.matches("\"UI state( [A-Za-z]+=[0-9]+)+\"")) return state.substring(1, state.length() - 1);
        } catch (Exception | AssertionError unavailable) {
            // Retain the original assertion if WebView stopped responding.
        }
        return "UI state available=0";
    }

    private void waitFor(ActivityScenario<MainActivity> activity, String expression) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(seconds(90));
        do {
            if ("true".equals(evaluate(activity, "Boolean(" + expression + ")"))) return;
            Thread.sleep(300);
        } while (System.nanoTime() < deadline);
        fail("Timed out waiting for " + expression + "\n" + uiState(activity));
    }

    private String button(String label) {
        return "Array.from((document.querySelector('dialog[open]')||document).querySelectorAll('button'))"
                + ".find(b => b.getClientRects().length && "
                + "!b.disabled && (b.getAttribute('aria-label') === '" + label + "' || b.textContent.trim() === '" + label + "'))";
    }

    private void click(ActivityScenario<MainActivity> activity, String label) throws Exception {
        String find = button(label);
        waitFor(activity, find);
        evaluate(activity, find + ".click()");
    }

    private static void pointer(Instrumentation runner, long start, int action, float[] point) {
        MotionEvent event = MotionEvent.obtain(start, SystemClock.uptimeMillis(), action, point[0], point[1], 0);
        event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        try { runner.sendPointerSync(event); }
        finally { event.recycle(); }
    }

    private void tap(ActivityScenario<MainActivity> activity, String target, boolean nearStart) throws Exception {
        Instrumentation runner = InstrumentationRegistry.getInstrumentation();
        activity.onActivity(instance -> {
            WebView web = instance.getBridge().getWebView();
            if (!web.hasFocus()) web.requestFocus();
        });
        runner.waitForIdleSync();
        // A focus change can relayout the toolbar between two WebView callbacks.
        // Find, scroll and measure in one frame, then deliver real pointer events.
        String measure = "(()=>{const node=(" + target + ");"
                + "if(!node?.getClientRects().length)return null;"
                + "node.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});"
                + "const rect=node.getBoundingClientRect();"
                + "if(rect.width<=0||rect.height<=0)return null;"
                + "const x=rect.left+" + (nearStart ? "Math.min(10,rect.width/2)" : "rect.width/2")
                + ",y=rect.top+rect.height/2;"
                + "if(!node.contains(document.elementFromPoint(x,y)))return null;"
                + "return [x,y,innerWidth]})()";
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(seconds(30));
        JSONArray css = null;
        do {
            String result = evaluate(activity, measure);
            if (result.startsWith("[")) {
                css = new JSONArray(result);
                break;
            }
            Thread.sleep(300);
        } while (System.nanoTime() < deadline);
        if (css == null) fail("Timed out waiting for a tappable item\n" + uiState(activity));
        float x = (float) css.getDouble(0), y = (float) css.getDouble(1), width = (float) css.getDouble(2);
        float[] point = new float[2];
        activity.onActivity(instance -> {
            WebView web = instance.getBridge().getWebView();
            int[] origin = new int[2];
            web.getLocationOnScreen(origin);
            float scale = web.getWidth() / width;
            assertTrue(instance.hasWindowFocus() && web.hasFocus());
            assertTrue(x > 0 && x * scale < web.getWidth() && y > 0 && y * scale < web.getHeight());
            point[0] = origin[0] + x * scale;
            point[1] = origin[1] + y * scale;
        });
        long start = SystemClock.uptimeMillis();
        pointer(runner, start, MotionEvent.ACTION_DOWN, point);
        SystemClock.sleep(60);
        pointer(runner, start, MotionEvent.ACTION_UP, point);
        runner.waitForIdleSync();
    }

    private void typeInGuide(ActivityScenario<MainActivity> activity) throws Exception {
        // The starter note has a blank line below the heading. Use its visible
        // bounding box rather than placing a DOM selection in virtualized text.
        String line = "document.querySelectorAll('.cm-content[contenteditable=true] .cm-line')[1]";
        waitFor(activity, line + "?.textContent === '' && document.fonts.status === 'loaded'");
        tap(activity, line, true);
        waitFor(activity, "document.hasFocus() && document.activeElement?.matches('.cm-content[contenteditable=true]')"
                + " && document.activeElement.contains(window.getSelection()?.anchorNode)");
        // Real Android keyboard events must reach the focused WebView. Verify
        // the resulting note through both CodeMirror and the Markdown reader.
        Instrumentation runner = InstrumentationRegistry.getInstrumentation();
        // The virtual keyboard and live heading can both reflow the note
        // on the first tap. Check the actual caret before sending any text.
        String atLine = "!!" + line + "?.contains(window.getSelection()?.anchorNode)";
        waitFor(activity, "document.querySelector('.cm-focused')");
        SystemClock.sleep(800);
        if (!"true".equals(evaluate(activity, atLine))) {
            tap(activity, line, true);
            SystemClock.sleep(800);
        }
        // Some Android IMEs snap a tap on an empty line to the nearest
        // word. Navigate with real arrow keys if the caret is on a neighbour.
        for (int move = 0; move < 6 && !"true".equals(evaluate(activity, atLine)); ++move) {
            String position = evaluate(activity, "Array.from(document.querySelectorAll('.cm-content .cm-line'))"
                    + ".findIndex(el=>el.contains(window.getSelection()?.anchorNode))");
            if (!position.matches("[0-9]+")) break;
            int row = Integer.parseInt(position);
            runner.sendKeyDownUpSync(row > 1 ? KeyEvent.KEYCODE_DPAD_UP : KeyEvent.KEYCODE_DPAD_DOWN);
            runner.waitForIdleSync();
            SystemClock.sleep(300);
        }
        assertEquals(uiState(activity), "true", evaluate(activity, atLine));
        // waitForIdleSync covers the Activity thread, not Chromium's renderer.
        // Wait for each physical-key event to reach the visible line before
        // sending the next one. Chrome may render a trailing space as NBSP.
        for (int i = 0; i < EDIT.length(); ++i) {
            runner.sendStringSync(EDIT.substring(i, i + 1));
            runner.waitForIdleSync();
            long until = System.nanoTime() + TimeUnit.SECONDS.toNanos(seconds(8));
            String received = line + "?.textContent.replace(/\\u00a0/g,' ').replace(/[\\u200b\\ufeff]/g,'') === '" + EDIT.substring(0, i + 1) + "'";
            while (!"true".equals(evaluate(activity, received))) {
                if (System.nanoTime() >= until)
                    fail("Timed out waiting for keyboard input at position " + i + "\n" + uiState(activity));
                Thread.sleep(150);
            }
        }
        waitFor(activity, "document.querySelector('.cm-content')?.textContent.includes('" + EDIT + "')");
        waitFor(activity, "!document.querySelector('[data-native-pending=true]')");
    }

    private void checkBarThemes(ActivityScenario<MainActivity> activity) throws Exception {
        waitFor(activity, "['light','dark'].includes(document.documentElement.dataset.theme)");
        boolean dark = "\"dark\"".equals(evaluate(activity, "document.documentElement.dataset.theme"));
        for (boolean target : new boolean[]{!dark, dark}) {
            click(activity, target ? "Use dark mode" : "Use light mode");
            waitFor(activity, "document.documentElement.dataset.theme === '" + (target ? "dark" : "light") + "'");
            long until = System.nanoTime() + TimeUnit.SECONDS.toNanos(seconds(10));
            boolean[] ready = new boolean[1];
            do {
                activity.onActivity(instance -> {
                    Window window = instance.getWindow();
                    WindowInsetsControllerCompat icons = WindowCompat.getInsetsController(window, window.getDecorView());
                    MainActivity.EditorBars bars = (MainActivity.EditorBars) instance.getBridge()
                            .getPlugin("SystemBars").getInstance();
                    int expected = instance.getColor(target ? R.color.editor_dark : R.color.editor_light);
                    ready[0] = icons.isAppearanceLightStatusBars() == !target
                            && icons.isAppearanceLightNavigationBars() == !target
                            && bars.getThemeColor(instance, android.R.attr.windowBackground) == expected;
                });
                if (!ready[0]) Thread.sleep(100);
            } while (!ready[0] && System.nanoTime() < until);
            assertTrue("Android bar theme mismatch dark=" + target, ready[0]);
        }
    }

    @SuppressWarnings("deprecation") // Inspect non-default transports too, only in this isolated test.
    private void requireOffline(ActivityScenario<MainActivity> activity) throws Exception {
        ConnectivityManager manager = InstrumentationRegistry.getInstrumentation().getTargetContext()
                .getSystemService(ConnectivityManager.class);
        assertNotNull(manager);
        long until = System.nanoTime() + TimeUnit.SECONDS.toNanos(seconds(15));
        boolean active, wired, internet, webOnline;
        do {
            active = manager.getActiveNetwork() != null;
            wired = false;
            internet = false;
            for (Network route : manager.getAllNetworks()) {
                NetworkCapabilities caps = manager.getNetworkCapabilities(route);
                if (caps == null) continue;
                wired |= caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET);
                internet |= caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
            }
            webOnline = !"false".equals(evaluate(activity, "navigator.onLine"));
            if (!active && !wired && !internet && !webOnline) break;
            Thread.sleep(250);
        } while (System.nanoTime() < until);
        String state = "Offline check default=" + active + " ethernet=" + wired
                + " internet=" + internet + " webOnline=" + webOnline;
        assertFalse(state, active || wired || internet || webOnline);
        assertNull(state, manager.getActiveNetwork());
        assertEquals(state, "false", evaluate(activity, "navigator.onLine"));
    }

    @Test public void createOffline() throws Exception {
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            waitFor(activity, "window.NotiveMobile?.platform === 'android' && window.isSecureContext && crypto.subtle");
            requireOffline(activity);
            activity.onActivity(instance -> {
                assertNull(instance.getBridge().getPlugin("CapacitorHttp"));
                assertNull(instance.getBridge().getPlugin("CapacitorCookies"));
                assertTrue(instance.getBridge().getPlugin("WebView").getInstance() instanceof MainActivity.BundledAssets);
            });
            evaluate(activity, "(async()=>{const m=window.NotiveMobile, host='https://bridge.example';"
                    + "const value=crypto.randomUUID()+'_sample';await m.setSession(host,value);"
                    + "const read=await m.getSession(host);await m.setSession(host,null);"
                    + "const missing=await m.getSession(host);"
                    + "window.sessionCheck=read===value && missing===null;})().catch(()=>{window.sessionCheck=false})");
            waitFor(activity, "window.sessionCheck === true");
            checkBarThemes(activity);
            // The bundled updater must identify this APK without a network.
            // An unsigned request may never reach the package installer.
            evaluate(activity, "(async()=>{const m=window.NotiveMobile,v=await m.updateInfo();"
                    + "if(v.target!=='android-review'||v.build!==" + BuildConfig.VERSION_CODE
                    + "||v.version!=='" + BuildConfig.VERSION_NAME.replace("-review", "") + "')return;"
                    + "try {await m.applyUpdate('invalid','',new Uint8Array([1]))}catch{window.badUpdateRefused=true}"
                    + "})()");
            waitFor(activity, "window.badUpdateRefused === true");
            click(activity, "Updates");
            waitFor(activity, "document.querySelector('.appUpdates')?.textContent.includes('build " + BuildConfig.VERSION_CODE + "')");
            waitFor(activity, "document.querySelector('.appUpdates [role=alert]')");
            click(activity, "Close");
            waitFor(activity, "!document.querySelector('dialog[open]')");
            click(activity, "Create a local vault");
            waitFor(activity, "document.querySelector('dialog input[data-focus]')");
            activity.onActivity(instance -> instance.getOnBackPressedDispatcher().onBackPressed());
            waitFor(activity, "!document.querySelector('dialog[open]')");
            click(activity, "Create a local vault");
            waitFor(activity, "document.querySelector('dialog input[data-focus]')");
            evaluate(activity, "(() => {const input=document.querySelector('dialog input[data-focus]');"
                    + "Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'" + LABEL + "');"
                    + "input.dispatchEvent(new Event('input',{bubbles:true}));})()");
            activity.onActivity(instance -> instance.getOnBackPressedDispatcher().onBackPressed());
            waitFor(activity, "document.querySelector('dialog input[data-focus]')?.value === '" + LABEL + "'");
            click(activity, "Create vault");
            waitFor(activity, "document.querySelector('.prose')?.textContent.includes('" + LABEL + "')");
            click(activity, "Edit");
            typeInGuide(activity);
            // A compact WebView hides navigation while the user is typing.
            // Exercise the pinned control with real Android pointer events.
            if ("true".equals(evaluate(activity, "matchMedia('(max-width: 760px), (max-width: 960px) and (max-height: 480px), (max-height: 520px) and (pointer: coarse)').matches"))) {
                tap(activity, button("Done typing"), false);
                waitFor(activity, "document.activeElement === document.querySelector('.cm-scroller')");
                waitFor(activity, "!document.querySelector('.cm-focused')");
            }
            click(activity, "Read");
            waitFor(activity, "document.querySelector('.prose')?.textContent.includes('" + EDIT + "')");
            waitFor(activity, "document.querySelector('.prose')?.textContent.includes('" + LABEL + "')");
            waitFor(activity, "!document.querySelector('[data-native-pending=true]')");
            waitFor(activity, "document.documentElement.scrollWidth <= innerWidth");
        }
    }

    @Test public void reopenOffline() throws Exception {
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            waitFor(activity, "window.NotiveMobile?.platform === 'android'");
            requireOffline(activity);
            waitFor(activity, "document.querySelector('.prose')?.textContent.includes('" + LABEL + "')");
            waitFor(activity, "document.querySelector('.prose')?.textContent.includes('" + EDIT + "')");
            activity.recreate();
            waitFor(activity, "document.querySelector('.prose')?.textContent.includes('" + EDIT + "')");
            requireOffline(activity);
        }
    }

    @Test public void cancelledSaveAndBrowserHandoff() throws Exception {
        // Exercise real host calls but intercept the external activities. No document
        // is published and no pairing website or external account is contacted.
        Instrumentation instrument = InstrumentationRegistry.getInstrumentation();
        Context context = instrument.getTargetContext();
        assertEquals("io.github.jnathan34.folio.review", context.getPackageName());
        IntentFilter choose = new IntentFilter(Intent.ACTION_CREATE_DOCUMENT);
        choose.addCategory(Intent.CATEGORY_OPENABLE);
        choose.addDataType("*/*");
        IntentFilter visit = new IntentFilter(Intent.ACTION_VIEW);
        visit.addCategory(Intent.CATEGORY_BROWSABLE);
        visit.addDataScheme("https");
        Instrumentation.ActivityMonitor picker = instrument.addMonitor(choose,
                new Instrumentation.ActivityResult(Activity.RESULT_CANCELED, null), true);
        Instrumentation.ActivityMonitor browser = instrument.addMonitor(visit, null, true);
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            waitFor(activity, "window.NotiveMobile?.platform === 'android'");
            requireOffline(activity);
            evaluate(activity, "(async()=>{const m=window.NotiveMobile;"
                    + "for(const size of [393217,0]){try{"
                    + "await m.save(new Blob([new Uint8Array(size)]),'Notebook 早.md');return;"
                    + "}catch(error){if(error.name!=='AbortError')return}}"
                    + "window.pickerCancelled=true})()");
            waitFor(activity, "window.pickerCancelled === true");
            assertEquals(2, picker.getHits());
            File staging = new File(context.getCacheDir(), "notive-export");
            String[] remains = staging.list();
            assertNotNull(remains);
            assertEquals(0, remains.length);
            evaluate(activity, "(async()=>{const origin='https://browser.example';"
                    + "const link=origin+'/pair/#'+'t'.repeat(43);"
                    + "try{await Capacitor.nativePromise('VaultDevice','openExternal',{url:link+'?query'});return}"
                    + "catch{} await window.NotiveMobile.openExternal(link);window.pairOpened=true})()");
            waitFor(activity, "window.pairOpened === true");
            assertEquals(1, browser.getHits());
            assertEquals("\"" + HOST + "/\"", evaluate(activity, "location.href"));
        } finally {
            instrument.removeMonitor(browser);
            instrument.removeMonitor(picker);
        }
    }

    /** Optional signed update test on an isolated, older build. No setting is
     * changed. Android's authorization or installation UI is intercepted. */
    @Test @SdkSuppress(minSdkVersion = 29)
    public void signedUpdateHandoff() throws Exception {
        Assume.assumeTrue("offline".equals(InstrumentationRegistry.getArguments().getString("notiveUpdate")));
        Instrumentation runner = InstrumentationRegistry.getInstrumentation();
        requireEmptySessionStore(runner.getTargetContext());
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class);
             ReviewDocuments documents = new ReviewDocuments(runner)) {
            waitFor(activity, "window.NotiveMobile?.platform === 'android'");
            requireOffline(activity);
            IntentFilter settings = new IntentFilter(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
            settings.addDataScheme("package");
            IntentFilter installer = new IntentFilter(Intent.ACTION_VIEW);
            installer.addDataScheme("content");
            installer.addDataType("application/vnd.android.package-archive");
            Instrumentation.ActivityResult cancelled = new Instrumentation.ActivityResult(Activity.RESULT_CANCELED, null);
            Instrumentation.ActivityMonitor permission = runner.addMonitor(settings, cancelled, true);
            Instrumentation.ActivityMonitor system = runner.addMonitor(installer, cancelled, true);
            try {
                click(activity, "Updates");
                documents.expectPicker(Intent.ACTION_OPEN_DOCUMENT, documents.updateFile(false));
                tap(activity, button("Open offline update"), false);
                waitFor(activity, "document.querySelector('.appUpdates')?.textContent.includes('Verified offline record')");
                documents.verifyPicker();
                documents.expectPicker(Intent.ACTION_OPEN_DOCUMENT, documents.updateFile(true));
                tap(activity, button("Choose installer"), false);
                waitFor(activity, "document.querySelector('.appUpdates')?.textContent.includes('signature, size and contents match')");
                documents.verifyPicker();
                tap(activity, button("Install update"), false);
                waitFor(activity, "/Android needs permission|Confirm the update/.test(document.querySelector('.appUpdates')?.textContent)");
                assertEquals(1, permission.getHits() + system.getHits());
            } finally {
                runner.removeMonitor(system);
                runner.removeMonitor(permission);
            }
        }
    }

    private static void requireEmptySessionStore(Context context) {
        File[] sessions = context.getNoBackupFilesDir().listFiles((dir, name) -> name.startsWith("session-"));
        assertNotNull(sessions);
        assertEquals("Captures require a fresh test installation.", 0, sessions.length);
    }

    @Test @SdkSuppress(minSdkVersion = 29)
    public void documentRoundTrip() throws Exception {
        Assume.assumeTrue("offline".equals(InstrumentationRegistry.getArguments().getString("notiveDocuments")));
        Instrumentation runner = InstrumentationRegistry.getInstrumentation();
        requireEmptySessionStore(runner.getTargetContext());
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class);
             ReviewDocuments documents = new ReviewDocuments(runner)) {
            waitFor(activity, "document.querySelector('.prose')?.textContent.includes('" + EDIT + "')");
            requireOffline(activity);
            documents.prepare();
            click(activity, "Edit");
            waitFor(activity, "document.querySelector('.cm-content')?.textContent.includes('" + EDIT + "')");
            documents.expectPicker(Intent.ACTION_OPEN_DOCUMENT, documents.attachment);
            tap(activity, button("Attach files"), false);
            String linked = "document.querySelector('.cm-content')?.textContent.includes('"
                    + ReviewDocuments.ATTACHMENT + "')";
            waitFor(activity, linked);
            documents.verifyPicker();
            click(activity, "Read");
            waitFor(activity, "document.querySelector('.prose')?.textContent.includes('" + EDIT + "')");
            click(activity, "More");
            documents.expectPicker(Intent.ACTION_CREATE_DOCUMENT, documents.archive);
            click(activity, "Export vault");
            waitFor(activity, "document.body.innerText.includes('ZIP verified.')");
            waitFor(activity, "!document.querySelector('[data-native-pending=true]')");
            documents.verifyPicker();
            documents.verifyArchive(LABEL, EDIT);

            // Keep the source vault. The importer must recognise the manifest
            // and reopen the separate restored copy after activity recreation.
            click(activity, "More");
            click(activity, "Switch vault");
            click(activity, "Add or import a vault");
            click(activity, "Import an existing vault");
            documents.expectPicker(Intent.ACTION_OPEN_DOCUMENT, documents.archive);
            tap(activity, button("Choose ZIP"), false);
            waitFor(activity, "document.body.innerText.includes('Backup verified')");
            waitFor(activity, "document.querySelector('dialog input[data-focus]')?.value === 'Notebook 早'");
            documents.verifyPicker();
            click(activity, "Import as new vault");
            waitFor(activity, "document.querySelector('.prose')?.textContent.includes('" + EDIT + "')");
            activity.recreate();
            waitFor(activity, "document.querySelector('.prose')?.textContent.includes('" + LABEL + "')");
            waitFor(activity, "document.querySelector('.prose')?.textContent.includes('" + EDIT + "')");
            click(activity, "Source");
            waitFor(activity, linked);
            click(activity, "Read");
            waitFor(activity, "document.querySelector('.prose')?.textContent.includes('" + LABEL + "')");
            requireOffline(activity);
        }
    }

    private void saveWindow(ActivityScenario<MainActivity> activity, Context context, File output) throws Exception {
        // Capture the app's own window only. Exclude the device keyboard, status
        // overlays, other apps and notifications from the review material.
        requireEmptySessionStore(context);
        assertEquals("true", evaluate(activity, "location.origin === '" + HOST + "' && !navigator.onLine && "
                + "window.NotiveMobile?.platform === 'android' && !!document.querySelector('.desk') && "
                + "!document.querySelector('dialog[open],input[type=password],.pairCode,.toast.critical,[data-native-pending=true]')"
                + " && !/[A-Za-z0-9_-]{43,}/.test(document.body.innerText)"));
        ArrayBlockingQueue<Bitmap> frames = new ArrayBlockingQueue<>(1);
        ArrayBlockingQueue<Integer> status = new ArrayBlockingQueue<>(1);
        activity.onActivity(instance -> {
            assertTrue(instance.hasWindowFocus());
            View view = instance.getWindow().getDecorView();
            Bitmap frame = Bitmap.createBitmap(view.getWidth(), view.getHeight(), Bitmap.Config.ARGB_8888);
            frames.add(frame);
            PixelCopy.request(instance.getWindow(), frame, status::offer, new Handler(Looper.getMainLooper()));
        });
        assertEquals(Integer.valueOf(PixelCopy.SUCCESS), status.poll(15, TimeUnit.SECONDS));
        Bitmap frame = frames.remove();
        try {
            requireEmptySessionStore(context);
            assertTrue(output.createNewFile());
            try (FileOutputStream image = new FileOutputStream(output)) {
                assertTrue(frame.compress(Bitmap.CompressFormat.JPEG, 97, image));
                image.getFD().sync();
            }
        } finally {
            frame.recycle();
        }
    }

    /** Only requested after all checks pass on an isolated, offline CI emulator. */
    @Test public void captureStoreImages() throws Exception {
        Assume.assumeTrue("offline".equals(InstrumentationRegistry.getArguments().getString("notiveCapture")));
        assertTrue(Build.HARDWARE.contains("ranchu") || Build.HARDWARE.contains("goldfish"));
        Instrumentation runner = InstrumentationRegistry.getInstrumentation();
        Context context = runner.getTargetContext();
        assertEquals("io.github.jnathan34.folio.review", context.getPackageName());
        requireEmptySessionStore(context);
        File directory = new File(context.getFilesDir(), "store-previews");
        assertTrue(directory.mkdir());
        String story;
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                runner.getContext().getAssets().open("play-story.js"), StandardCharsets.UTF_8))) {
            story = reader.lines().collect(Collectors.joining("\n"));
        }
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            waitFor(activity, "window.NotiveMobile?.platform === 'android'");
            requireOffline(activity);
            waitFor(activity, "document.querySelector('.prose')?.textContent.includes('" + LABEL + "')");
            evaluate(activity, story);
            for (String name : new String[]{"01-journal", "02-graph", "03-search", "04-tasks"}) {
                waitFor(activity, "window.notiveFrame === '" + name + "' || window.notiveFrame?.startsWith('failed-')");
                assertEquals(uiState(activity), "\"" + name + "\"", evaluate(activity, "window.notiveFrame"));
                saveWindow(activity, context, new File(directory, name + ".jpg"));
                evaluate(activity, "window.notiveFrame='continue'");
            }
            waitFor(activity, "window.notiveFrame === 'done'");
        }
    }
}
