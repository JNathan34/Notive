package io.github.jnathan34.folio;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.util.Arrays;

/** Private, independently installed review packages only. Never in a Play bundle. */
@CapacitorPlugin(name = "AppUpdates")
public final class AppUpdates extends Plugin {
    private static final String REFUSED = "This is not a verified, newer Notive review package.";
    private StagedExport pending;
    private ReviewUpdate request;
    private File output;
    private File staging;

    @Override public void load() {
        output = new File(getContext().getCacheDir(), "notive-updates");
        staging = new File(getContext().getCacheDir(), "notive-update-parts");
        // Leave time for the system to finish reading a previously opened APK.
        long before = System.currentTimeMillis() - 86400000L;
        for (File dir : new File[]{output, staging}) {
            File[] stale = dir.listFiles();
            if (stale != null) for (File file : stale) {
                if (file.isFile() && file.lastModified() < before
                        && file.getName().matches("Notive-.*\\.apk|vault-.*\\.part") && !file.delete())
                    file.deleteOnExit();
            }
        }
    }

    private static String version() { return BuildConfig.VERSION_NAME.replaceFirst("-review$", ""); }

    @PluginMethod public void updateInfo(PluginCall call) {
        call.resolve(new JSObject().put("target", "android-review")
                .put("version", version()).put("build", BuildConfig.VERSION_CODE));
    }

    private void reset() {
        if (pending != null) pending.discard();
        pending = null;
        request = null;
    }

    @PluginMethod public synchronized void begin(PluginCall call) {
        if (pending != null) {
            call.reject("Finish your existing update first.");
            return;
        }
        try {
            request = new ReviewUpdate(call.getString("record"), call.getString("signature"),
                    BuildConfig.UPDATE_PUBLISHER, BuildConfig.VERSION_CODE, version());
            if (!staging.isDirectory() && !staging.mkdir()) throw new IllegalStateException();
            pending = new StagedExport(staging, "update.bin", request.size);
            call.resolve(new JSObject().put("id", pending.id));
        } catch (Exception e) {
            reset();
            call.reject(REFUSED);
        }
    }

    @PluginMethod public synchronized void append(PluginCall call) {
        try {
            String data = call.getString("data");
            if (data == null || data.length() > ShellRules.PART * 4 / 3) throw new IllegalArgumentException();
            pending.append(call.getString("id"), call.getInt("offset", -1), Base64.decode(data, Base64.NO_WRAP));
            call.resolve();
        } catch (Exception e) {
            call.reject(REFUSED);
        }
    }

    @PluginMethod public synchronized void cancel(PluginCall call) {
        if (pending != null && pending.id.equals(call.getString("id"))) reset();
        call.resolve();
    }

    @SuppressWarnings("deprecation")
    private static Signature[] signers(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.signingInfo.getApkContentsSigners() : info.signatures;
    }

    @SuppressWarnings("deprecation")
    private void verifyIdentity(PackageManager pm, File apk) throws Exception {
        String name = getContext().getPackageName();
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo expected = pm.getPackageInfo(name, flags);
        PackageInfo found = pm.getPackageArchiveInfo(apk.getAbsolutePath(), flags);
        if (!"io.github.jnathan34.folio.review".equals(name) || found == null || !name.equals(found.packageName)
                || !(request.version + "-review").equals(found.versionName)
                || (Build.VERSION.SDK_INT >= 28 ? found.getLongVersionCode() : found.versionCode) != request.build
                || signers(expected) == null || signers(expected).length == 0
                || !Arrays.equals(signers(expected), signers(found))) throw new IllegalArgumentException();
    }

    @PluginMethod public synchronized void finish(PluginCall call) {
        if (pending == null || !pending.id.equals(call.getString("id"))) {
            call.reject(REFUSED);
            return;
        }
        File apk = null;
        try {
            pending.seal(call.getString("id"));
            if (!output.isDirectory() && !output.mkdir()) throw new IllegalStateException();
            apk = File.createTempFile("Notive-", ".apk", output);
            try (FileOutputStream writer = new FileOutputStream(apk)) {
                pending.publish(writer);
                writer.getFD().sync();
            }
            request.verifyFile(apk);
            PackageManager pm = getContext().getPackageManager();
            verifyIdentity(pm, apk);
            if (!pm.canRequestPackageInstalls()) {
                // Only the user can grant access. Returning from settings will
                // never start an install without another explicit button press.
                getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getContext().getPackageName())));
                call.resolve(new JSObject().put("status", "settings"));
            } else {
                Uri file = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".updates", apk);
                getActivity().startActivity(new Intent(Intent.ACTION_VIEW)
                        .setDataAndType(file, "application/vnd.android.package-archive")
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                apk = null;
                call.resolve(new JSObject().put("status", "opened"));
            }
        } catch (Exception e) {
            call.reject(REFUSED);
        } finally {
            if (apk != null && !apk.delete()) apk.deleteOnExit();
            reset();
        }
    }

    @Override protected synchronized void handleOnDestroy() { reset(); }
}
