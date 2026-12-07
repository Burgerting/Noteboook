package com.eating.syncapp.auth;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

@CapacitorPlugin(name = "NativeAuth")
public class NativeAuthPlugin extends Plugin {

    private static volatile NativeAuthPlugin activeInstance;
    private static volatile JSObject pendingCallback;

    @Override
    public void load() {
        super.load();
        activeInstance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.handleOnDestroy();
    }

    public static void handleOAuthIntent(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) {
            return;
        }
        Uri uri = intent.getData();
        if (uri == null || !"syncapp".equals(uri.getScheme()) || !"oauth-callback".equals(uri.getHost())) {
            return;
        }

        Map<String, String> fragmentParams = parseKeyValues(uri.getFragment());
        String accessToken = getParam(uri, fragmentParams, "access_token");
        String expiresIn = getParam(uri, fragmentParams, "expires_in");
        String state = getParam(uri, fragmentParams, "state");
        String error = getParam(uri, fragmentParams, "error");

        // Clear URI data so configuration changes do not replay the same callback
        intent.setData(null);

        JSObject payload = new JSObject();
        payload.put("accessToken", accessToken);
        payload.put("expiresIn", expiresIn);
        payload.put("state", state);
        payload.put("error", error);

        NativeAuthPlugin instance = activeInstance;
        if (instance != null && instance.hasListeners("oauthCallback")) {
            instance.notifyListeners("oauthCallback", payload, false);
        } else {
            pendingCallback = payload;
        }
    }

    private static String getParam(Uri uri, Map<String, String> fragmentParams, String key) {
        String val = uri.getQueryParameter(key);
        if (val != null && !val.isEmpty()) {
            return val;
        }
        String fragVal = fragmentParams.get(key);
        return fragVal != null ? fragVal : "";
    }

    private static Map<String, String> parseKeyValues(String raw) {
        Map<String, String> result = new HashMap<>();
        if (raw == null || raw.isEmpty()) {
            return result;
        }
        String[] pairs = raw.split("&");
        for (String pair : pairs) {
            int idx = pair.indexOf('=');
            if (idx <= 0) {
                continue;
            }
            try {
                String k = URLDecoder.decode(pair.substring(0, idx), StandardCharsets.UTF_8.name());
                String v = URLDecoder.decode(pair.substring(idx + 1), StandardCharsets.UTF_8.name());
                result.put(k, v);
            } catch (Exception ignored) {
                // Ignore malformed key-value pairs
            }
        }
        return result;
    }

    @PluginMethod
    public void openExternalBrowser(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || url.isEmpty() || !url.startsWith("https://")) {
            call.reject("Invalid HTTPS URL");
            return;
        }
        Intent browserIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        browserIntent.addCategory(Intent.CATEGORY_BROWSABLE);
        Activity activity = getActivity();
        if (activity != null) {
            activity.startActivity(browserIntent);
        } else {
            browserIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(browserIntent);
        }
        call.resolve();
    }

    @PluginMethod
    public void getPendingOAuthCallback(PluginCall call) {
        JSObject payload = pendingCallback;
        pendingCallback = null;
        call.resolve(payload != null ? payload : new JSObject());
    }
}
