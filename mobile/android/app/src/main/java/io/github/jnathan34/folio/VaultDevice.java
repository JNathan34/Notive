package io.github.jnathan34.folio;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * No arbitrary file paths, deep links, shell commands or provider tokens.
 * Application files are published only after a successful system picker return.
 */
@CapacitorPlugin(name = "VaultDevice")
public final class VaultDevice extends Plugin {
    private SessionStore sessions;
    private File staging;
    private StagedExport pending;
    private boolean picking;

    @Override
    public void load() {
        sessions = new SessionStore(getContext());
        staging = new File(getContext().getCacheDir(), "notive-export");
        File[] stale = staging.listFiles();
        if (stale != null) {
            for (File entry : stale) {
                if (entry.isFile() && entry.getName().endsWith(".part") && !entry.delete())
                    entry.deleteOnExit();
            }
        }
    }

    @Override
    public Boolean shouldOverrideLoad(Uri target) {
        return !MainActivity.localDocument(target);
    }

    @PluginMethod
    public void openExternal(PluginCall call) {
        try {
            String value = ShellRules.pairing(call.getString("url"));
            Intent browser = new Intent(Intent.ACTION_VIEW, Uri.parse(value))
                    .addCategory(Intent.CATEGORY_BROWSABLE);
            getActivity().startActivity(browser);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open the secure sign-in page. Check your browser.");
        }
    }

    @PluginMethod
    public void getSession(PluginCall call) {
        try {
            String value = sessions.get(call.getString("origin"));
            JSObject result = new JSObject();
            if (value != null) result.put("token", value);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Unlock this device and reconnect your account.");
        }
    }

    @PluginMethod
    public void setSession(PluginCall call) {
        try {
            if (!call.getData().has("token")) throw new IllegalArgumentException();
            String token = call.getData().isNull("token") ? null : ShellRules.session(call.getString("token"));
            sessions.set(call.getString("origin"), token);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not update the secure session. Check device storage.");
        }
    }

    @PluginMethod
    public synchronized void exportStart(PluginCall call) {
        try {
            if (pending != null) {
                call.reject("Finish your previous export first.");
                return;
            }
            if (!staging.isDirectory() && !staging.mkdirs()) throw new IllegalStateException();
            pending = new StagedExport(staging, call.getString("name"), call.getInt("size", -1));
            JSObject result = new JSObject();
            result.put("id", pending.id);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Could not stage this export. Check the filename and free space.");
        }
    }

    @PluginMethod
    public synchronized void exportChunk(PluginCall call) {
        try {
            String data = call.getString("data");
            if (pending == null || data == null || data.length() > ShellRules.PART / 3 * 4)
                throw new IllegalArgumentException();
            pending.append(call.getString("id"), call.getInt("offset", -1),
                    Base64.decode(data, Base64.NO_WRAP));
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not stage this export. Check device storage and try again.");
        }
    }

    @PluginMethod
    public synchronized void exportCancel(PluginCall call) {
        if (!picking && pending != null && pending.id.equals(call.getString("id"))) discard();
        call.resolve();
    }

    @PluginMethod
    public synchronized void exportFinish(PluginCall call) {
        try {
            if (pending == null || picking) throw new IllegalStateException();
            pending.seal(call.getString("id"));
            Intent picker = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(ShellRules.contentType(pending.name))
                    .putExtra(Intent.EXTRA_TITLE, pending.name);
            picking = true;
            getBridge().executeOnMainThread(() -> {
                try {
                    startActivityForResult(call, picker, "onExportDestination");
                } catch (Exception e) {
                    discard();
                    call.reject("No file picker is available. Try another device.");
                }
            });
        } catch (Exception e) {
            call.reject("The export is incomplete. Save a new copy.");
        }
    }

    @ActivityCallback
    private void onExportDestination(PluginCall call, ActivityResult result) {
        execute(() -> finish(call, result));
    }

    private synchronized void finish(PluginCall call, ActivityResult result) {
        if (call == null) return; // Android restored a picker after the original process ended.
        if (!picking || pending == null || !pending.id.equals(call.getString("id"))) {
            call.reject("The app was interrupted. Export a fresh copy.");
            return;
        }
        try {
            Intent response = result.getData();
            if (result.getResultCode() != Activity.RESULT_OK || response == null) {
                call.reject("Export cancelled.", "CANCELLED");
                return;
            }
            Uri uri = response.getData();
            if (uri == null || !"content".equals(uri.getScheme())
                    || (response.getFlags() & Intent.FLAG_GRANT_WRITE_URI_PERMISSION) == 0)
                throw new IllegalArgumentException();
            ContentResolver resolver = getContext().getContentResolver();
            try (OutputStream output = resolver.openOutputStream(uri, "wt")) {
                pending.publish(output);
            }
            try (InputStream check = resolver.openInputStream(uri)) {
                pending.verify(check, null);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not verify the saved copy. Export again to a local folder.");
        } finally {
            discard();
        }
    }

    private synchronized void discard() {
        if (pending != null) pending.discard();
        pending = null;
        picking = false;
    }

    @Override protected void handleOnDestroy() { discard(); }

    @Override protected void handleOnResume() {
        getBridge().triggerWindowJSEvent("notive-resume");
    }
}
