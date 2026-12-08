package com.eating.syncapp.auth;

import android.content.Context;
import android.content.SharedPreferences;
import com.eating.syncapp.widget.QuickAccountingStore;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

public final class NativeOAuthTokenManager {

    private static final String PREFS_NAME = "syncapp_native_oauth_prefs";
    private static final String KEY_ACCESS_TOKEN = "access_token";
    private static final String KEY_EXPIRES_AT = "expires_at";
    private static final String KEY_REFRESH_TOKEN = "refresh_token";
    private static final String KEY_CLIENT_ID = "android_client_id";
    private static final String OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
    private static final int TIMEOUT_MS = 15000;

    private NativeOAuthTokenManager() {}

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static synchronized void saveTokens(
        Context context,
        String accessToken,
        long expiresAt,
        String refreshTokenOrNull,
        String clientIdOrNull
    ) {
        if (accessToken == null || accessToken.isEmpty() || "mock-token".equals(accessToken)) {
            return;
        }
        SharedPreferences.Editor editor = prefs(context).edit()
            .putString(KEY_ACCESS_TOKEN, accessToken)
            .putLong(KEY_EXPIRES_AT, expiresAt);
        if (refreshTokenOrNull != null && !refreshTokenOrNull.isEmpty()) {
            editor.putString(KEY_REFRESH_TOKEN, refreshTokenOrNull);
        }
        if (clientIdOrNull != null && !clientIdOrNull.isEmpty()) {
            editor.putString(KEY_CLIENT_ID, clientIdOrNull);
        }
        editor.apply();

        QuickAccountingStore.saveAuthToken(context, accessToken, expiresAt);
    }

    public static synchronized void clearTokens(Context context) {
        prefs(context).edit()
            .remove(KEY_ACCESS_TOKEN)
            .remove(KEY_EXPIRES_AT)
            .remove(KEY_REFRESH_TOKEN)
            .apply();
    }

    public static synchronized boolean hasRefreshToken(Context context) {
        SharedPreferences p = prefs(context);
        String rt = p.getString(KEY_REFRESH_TOKEN, "");
        String cid = p.getString(KEY_CLIENT_ID, "");
        return rt != null && !rt.isEmpty() && cid != null && !cid.isEmpty();
    }

    public static synchronized long getTokenExpiresAt(Context context) {
        long stored = prefs(context).getLong(KEY_EXPIRES_AT, 0L);
        return stored > 0L ? stored : QuickAccountingStore.getTokenExpiresAt(context);
    }

    public static String getValidAccessTokenSync(Context context, boolean forceRefresh) {
        final Context appCtx = context.getApplicationContext();
        String cachedToken;
        long expiresAt;
        String refreshToken;
        String clientId;

        synchronized (NativeOAuthTokenManager.class) {
            SharedPreferences p = prefs(appCtx);
            cachedToken = p.getString(KEY_ACCESS_TOKEN, "");
            expiresAt = p.getLong(KEY_EXPIRES_AT, 0L);
            if (cachedToken == null || cachedToken.isEmpty()) {
                cachedToken = QuickAccountingStore.getAccessToken(appCtx);
                expiresAt = QuickAccountingStore.getTokenExpiresAt(appCtx);
            }
            refreshToken = p.getString(KEY_REFRESH_TOKEN, "");
            clientId = p.getString(KEY_CLIENT_ID, "");
        }

        boolean stillValid = cachedToken != null
            && !cachedToken.isEmpty()
            && !"mock-token".equals(cachedToken)
            && (expiresAt == 0L || System.currentTimeMillis() < expiresAt - 60_000L);

        if (!forceRefresh && stillValid) {
            return cachedToken;
        }

        if (refreshToken != null && !refreshToken.isEmpty() && clientId != null && !clientId.isEmpty()) {
            String refreshed = refreshWithRefreshTokenSync(appCtx, clientId, refreshToken);
            if (refreshed != null && !refreshed.isEmpty()) {
                return refreshed;
            }
        }

        return (!forceRefresh && cachedToken != null) ? cachedToken : "";
    }

    public static TokenExchangeResult exchangeAuthCodeSync(
        Context context,
        String clientId,
        String redirectUri,
        String code,
        String codeVerifier
    ) {
        try {
            String form = "grant_type=authorization_code"
                + "&client_id=" + urlEncode(clientId)
                + "&redirect_uri=" + urlEncode(redirectUri)
                + "&code=" + urlEncode(code)
                + "&code_verifier=" + urlEncode(codeVerifier);
            HttpResult res = postForm(OAUTH_TOKEN_URL, form);
            if (res.code >= 200 && res.code < 300) {
                JSONObject json = new JSONObject(res.body);
                String accessToken = json.optString("access_token", "");
                long expiresInSec = json.optLong("expires_in", 3600L);
                String refreshToken = json.optString("refresh_token", "");
                if (!accessToken.isEmpty()) {
                    long ttlMs = Math.max(60L, expiresInSec - 180L) * 1000L;
                    long expiresAt = System.currentTimeMillis() + ttlMs;
                    saveTokens(context, accessToken, expiresAt, refreshToken, clientId);
                    return new TokenExchangeResult(true, accessToken, expiresInSec, !refreshToken.isEmpty(), "");
                }
            }
            return new TokenExchangeResult(false, "", 0L, false, "token_exchange_failed_" + res.code);
        } catch (Exception e) {
            return new TokenExchangeResult(false, "", 0L, false, e.getMessage() != null ? e.getMessage() : "exchange_error");
        }
    }

    private static String refreshWithRefreshTokenSync(Context context, String clientId, String refreshToken) {
        try {
            String form = "grant_type=refresh_token"
                + "&client_id=" + urlEncode(clientId)
                + "&refresh_token=" + urlEncode(refreshToken);
            HttpResult res = postForm(OAUTH_TOKEN_URL, form);
            if (res.code >= 200 && res.code < 300) {
                JSONObject json = new JSONObject(res.body);
                String accessToken = json.optString("access_token", "");
                long expiresInSec = json.optLong("expires_in", 3600L);
                String rotatedRefresh = json.optString("refresh_token", "");
                if (!accessToken.isEmpty()) {
                    long ttlMs = Math.max(60L, expiresInSec - 180L) * 1000L;
                    long expiresAt = System.currentTimeMillis() + ttlMs;
                    saveTokens(context, accessToken, expiresAt, rotatedRefresh, clientId);
                    return accessToken;
                }
            } else if (res.code == 400 && res.body != null && res.body.contains("invalid_grant")) {
                synchronized (NativeOAuthTokenManager.class) {
                    prefs(context).edit().remove(KEY_REFRESH_TOKEN).apply();
                }
            }
        } catch (Exception ignored) {
            // Fall back to existing token or pending queue
        }
        return "";
    }

    private static HttpResult postForm(String urlStr, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(TIMEOUT_MS);
        conn.setReadTimeout(TIMEOUT_MS);
        conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8");
        conn.setDoOutput(true);
        conn.setFixedLengthStreamingMode(bytes.length);
        try (OutputStream os = conn.getOutputStream()) {
            os.write(bytes);
        }
        int code = conn.getResponseCode();
        InputStream is = code >= 200 && code < 400 ? conn.getInputStream() : conn.getErrorStream();
        String respBody = readStream(is);
        conn.disconnect();
        return new HttpResult(code, respBody);
    }

    private static String readStream(InputStream is) throws IOException {
        if (is == null) return "";
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int len;
        while ((len = is.read(buf)) != -1) {
            baos.write(buf, 0, len);
        }
        return new String(baos.toByteArray(), StandardCharsets.UTF_8);
    }

    private static String urlEncode(String s) throws IOException {
        return URLEncoder.encode(s != null ? s : "", "UTF-8");
    }

    private static final class HttpResult {
        final int code;
        final String body;

        HttpResult(int code, String body) {
            this.code = code;
            this.body = body;
        }
    }

    public static final class TokenExchangeResult {
        public final boolean ok;
        public final String accessToken;
        public final long expiresIn;
        public final boolean hasRefreshToken;
        public final String error;

        public TokenExchangeResult(boolean ok, String accessToken, long expiresIn, boolean hasRefreshToken, String error) {
            this.ok = ok;
            this.accessToken = accessToken;
            this.expiresIn = expiresIn;
            this.hasRefreshToken = hasRefreshToken;
            this.error = error;
        }
    }
}
