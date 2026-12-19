package io.github.jnathan34.folio;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Google Play builds update exclusively through their store listing. */
@CapacitorPlugin(name = "AppUpdates")
public final class AppUpdates extends Plugin {
    @PluginMethod public void updateInfo(PluginCall call) {
        call.resolve(new JSObject().put("target", "android-play")
                .put("version", BuildConfig.VERSION_NAME).put("build", BuildConfig.VERSION_CODE));
    }

    @PluginMethod public void openStore(PluginCall call) {
        try {
            Uri listing = Uri.parse("https://play.google.com/store/apps/details?id=" + BuildConfig.APPLICATION_ID);
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW, listing).addCategory(Intent.CATEGORY_BROWSABLE));
            call.resolve();
        } catch (Exception e) {
            call.reject("Open Google Play to check for the latest version of Notive.");
        }
    }
}
