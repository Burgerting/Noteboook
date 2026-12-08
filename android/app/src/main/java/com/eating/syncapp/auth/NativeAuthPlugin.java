package com.eating.syncapp.auth;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.util.Base64;
import com.eating.syncapp.R;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "NativeAuth")
public class NativeAuthPlugin extends Plugin {

    private static final String PKCE_PREFS = "syncapp_pkce_state_prefs";
    private static final String KEY_VERIFIER = "pkce_verifier";
    private static final String KEY_STATE = "pkce_state";
    private static final String KEY_REDIRECT_URI = "pkce_redirect_uri";
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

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

    public static void handleOAuthIntent(Context context, Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) {
            return;
        }
        Uri uri = intent.getData();
        if (uri == null) {
            return;
        }
        String scheme = uri.getScheme();
        String host = uri.getHost();
        String path = uri.getPath();

        boolean isBridgeCallback = "syncapp".equals(scheme) && "oauth-callback".equals(host);
        boolean isPkceRedirect = (scheme != null && (scheme.startsWith("com.googleusercontent.apps.") || "com.eating.syncapp".equals(scheme)))
            && ("/oauth2redirect".equals(path) || "oauth2redirect".equals(host));

        if (!isBridgeCallback && !isPkceRedirect) {
            return;
        }

        // Clear URI data so configuration changes do not replay the same callback
        intent.setData(null);

        if (isBridgeCallback) {
            Map<String, String> fragmentParams = parseKeyValues(uri.getFragment());
            String accessToken = getParam(uri, fragmentParams, "access_token");
            String expiresIn = getParam(uri, fragmentParams, "expires_in");
            String state = getParam(uri, fragmentParams, "state");
            String error = getParam(uri, fragmentParams, "error");

            if (!accessToken.isEmpty() && context != null) {
                long expSec = 3600L;
                try {
                    if (!expiresIn.isEmpty()) expSec = Long.parseLong(expiresIn);
                } catch (NumberFormatException ignored) {}
                long expiresAt = System.currentTimeMillis() + Math.max(60L, expSec - 180L) * 1000L;
                NativeOAuthTokenManager.saveTokens(context, accessToken, expiresAt, null, null);
            }

            JSObject payload = new JSObject();
            payload.put("accessToken", accessToken);
            payload.put("expiresIn", expiresIn);
            payload.put("state", state);
            payload.put("error", error);
            deliverCallback(payload);
            return;
        }

        // Native PKCE authorization code callback
        if (context == null) return;
        final Context appCtx = context.getApplicationContext();
        final String code = getParam(uri, parseKeyValues(uri.getFragment()), "code");
        final String state = getParam(uri, parseKeyValues(uri.getFragment()), "state");
        final String error = getParam(uri, parseKeyValues(uri.getFragment()), "error");

        if (!error.isEmpty() || code.isEmpty()) {
            JSObject payload = new JSObject();
            payload.put("state", state);
            payload.put("error", !error.isEmpty() ? error : "missing_code");
            deliverCallback(payload);
            return;
        }

        SharedPreferences p = appCtx.getSharedPreferences(PKCE_PREFS, Context.MODE_PRIVATE);
        final String verifier = p.getString(KEY_VERIFIER, "");
        final String expectedState = p.getString(KEY_STATE, "");
        final String redirectUri = p.getString(KEY_REDIRECT_URI, "");
        p.edit().clear().apply();

        if (expectedState.isEmpty() || !expectedState.equals(state) || verifier.isEmpty()) {
            JSObject payload = new JSObject();
            payload.put("state", state);
            payload.put("error", "state_mismatch");
            deliverCallback(payload);
            return;
        }

        final String clientId = getAndroidClientId(appCtx);
        EXECUTOR.execute(() -> {
            NativeOAuthTokenManager.TokenExchangeResult res = NativeOAuthTokenManager.exchangeAuthCodeSync(
                appCtx,
                clientId,
                redirectUri,
                code,
                verifier
            );
            JSObject payload = new JSObject();
            payload.put("state", state);
            if (res.ok) {
                payload.put("accessToken", res.accessToken);
                payload.put("expiresIn", String.valueOf(res.expiresIn));
                payload.put("hasRefreshToken", res.hasRefreshToken);
            } else {
                payload.put("error", res.error);
            }
            deliverCallback(payload);
        });
    }

    private static void deliverCallback(JSObject payload) {
        NativeAuthPlugin instance = activeInstance;
        if (instance != null && instance.hasListeners("oauthCallback")) {
            instance.notifyListeners("oauthCallback", payload, false);
        } else {
            pendingCallback = payload;
        }
    }

    private static String getAndroidClientId(Context context) {
        try {
            String raw = context.getString(R.string.android_oauth_client_id);
            return raw != null ? raw.trim() : "";
        } catch (Exception e) {
            return "";
        }
    }

    private static String buildReversedClientRedirectUri(String clientId) {
        String suffix = ".apps.googleusercontent.com";
        if (clientId != null && clientId.endsWith(suffix)) {
            String prefix = clientId.substring(0, clientId.length() - suffix.length());
            return "com.googleusercontent.apps." + prefix + ":/oauth2redirect";
        }
        return "com.eating.syncapp:/oauth2redirect";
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

    private static String generateCodeVerifier() {
        byte[] bytes = new byte[48];
        new SecureRandom().nextBytes(bytes);
        return Base64.encodeToString(bytes, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
    }

    private static String computeS256Challenge(String verifier) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        byte[] digest = md.digest(verifier.getBytes(StandardCharsets.US_ASCII));
        return Base64.encodeToString(digest, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
    }

    @PluginMethod
    public void getNativeOAuthConfig(PluginCall call) {
        Context ctx = getContext();
        String clientId = getAndroidClientId(ctx);
        JSObject res = new JSObject();
        res.put("pkceEnabled", !clientId.isEmpty());
        res.put("hasRefreshToken", NativeOAuthTokenManager.hasRefreshToken(ctx));
        call.resolve(res);
    }

    @PluginMethod
    public void startNativePkceOAuth(PluginCall call) {
        Context ctx = getContext();
        String clientId = getAndroidClientId(ctx);
        if (clientId.isEmpty()) {
            call.reject("Android OAuth Client ID is not configured");
            return;
        }
        String scope = call.getString("scope", "");
        String state = call.getString("state", "");
        String hint = call.getString("hint", "");
        String prompt = call.getString("prompt", "consent");
        if (state == null || state.isEmpty()) {
            call.reject("Missing state");
            return;
        }
        try {
            String verifier = generateCodeVerifier();
            String challenge = computeS256Challenge(verifier);
            String redirectUri = buildReversedClientRedirectUri(clientId);

            ctx.getApplicationContext().getSharedPreferences(PKCE_PREFS, Context.MODE_PRIVATE).edit()
                .putString(KEY_VERIFIER, verifier)
                .putString(KEY_STATE, state)
                .putString(KEY_REDIRECT_URI, redirectUri)
                .apply();

            Uri.Builder authUrl = Uri.parse("https://accounts.google.com/o/oauth2/v2/auth").buildUpon()
                .appendQueryParameter("client_id", clientId)
                .appendQueryParameter("redirect_uri", redirectUri)
                .appendQueryParameter("response_type", "code")
                .appendQueryParameter("scope", scope != null ? scope : "")
                .appendQueryParameter("code_challenge", challenge)
                .appendQueryParameter("code_challenge_method", "S256")
                .appendQueryParameter("access_type", "offline")
                .appendQueryParameter("include_granted_scopes", "true")
                .appendQueryParameter("prompt", (prompt != null && !prompt.isEmpty()) ? prompt : "consent")
                .appendQueryParameter("state", state);
            if (hint != null && !hint.isEmpty()) {
                authUrl.appendQueryParameter("login_hint", hint);
            }

            launchBrowserUrl(authUrl.build());
            call.resolve();
        } catch (Exception e) {
            call.reject("Failed to start PKCE OAuth: " + e.getMessage());
        }
    }

    @PluginMethod
    public void refreshAccessToken(PluginCall call) {
        final Context appCtx = getContext().getApplicationContext();
        EXECUTOR.execute(() -> {
            String fresh = NativeOAuthTokenManager.getValidAccessTokenSync(appCtx, true);
            long expiresAt = NativeOAuthTokenManager.getTokenExpiresAt(appCtx);
            long remainingSec = expiresAt > System.currentTimeMillis()
                ? Math.max(60L, (expiresAt - System.currentTimeMillis()) / 1000L)
                : 3600L;
            JSObject res = new JSObject();
            res.put("accessToken", fresh != null ? fresh : "");
            res.put("expiresIn", remainingSec);
            res.put("refreshed", fresh != null && !fresh.isEmpty() && NativeOAuthTokenManager.hasRefreshToken(appCtx));
            call.resolve(res);
        });
    }

    @PluginMethod
    public void clearNativeTokens(PluginCall call) {
        NativeOAuthTokenManager.clearTokens(getContext());
        call.resolve();
    }

    @PluginMethod
    public void openExternalBrowser(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || url.isEmpty() || !url.startsWith("https://")) {
            call.reject("Invalid HTTPS URL");
            return;
        }
        launchBrowserUrl(Uri.parse(url));
        call.resolve();
    }

    private void launchBrowserUrl(Uri uri) {
        Intent browserIntent = new Intent(Intent.ACTION_VIEW, uri);
        browserIntent.addCategory(Intent.CATEGORY_BROWSABLE);
        Activity activity = getActivity();
        if (activity != null) {
            activity.startActivity(browserIntent);
        } else {
            browserIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(browserIntent);
        }
    }

    @PluginMethod
    public void getPendingOAuthCallback(PluginCall call) {
        JSObject payload = pendingCallback;
        pendingCallback = null;
        call.resolve(payload != null ? payload : new JSObject());
    }
}
