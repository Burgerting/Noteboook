package com.eating.syncapp.widget;

import android.content.Context;
import com.eating.syncapp.auth.NativeOAuthTokenManager;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

public final class StickyNoteDriveSync {

    public interface Callback {
        void onResult(boolean ok, boolean authExpired, String message);
    }

    private static final String DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files";
    private static final String DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";
    private static final int TIMEOUT_MS = 15000;
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    private StickyNoteDriveSync() {}

    public static void uploadNoteAsync(Context context, String noteId, Callback callback) {
        final Context appCtx = context.getApplicationContext();
        EXECUTOR.execute(() -> uploadSingleNoteInternal(appCtx, noteId, callback));
    }

    public static void flushAllPendingAsync(Context context) {
        final Context appCtx = context.getApplicationContext();
        EXECUTOR.execute(() -> {
            List<JSONObject> pending = StickyNoteStore.getPendingNotes(appCtx);
            for (JSONObject note : pending) {
                String id = note.optString("id", "");
                if (!id.isEmpty()) {
                    uploadSingleNoteInternal(appCtx, id, null);
                }
            }
        });
    }

    public static void fetchNoteAsync(Context context, String noteId, Callback callback) {
        final Context appCtx = context.getApplicationContext();
        EXECUTOR.execute(() -> {
            try {
                JSONObject note = StickyNoteStore.getNote(appCtx, noteId);
                if (note != null && note.optBoolean("pendingSync", false)) {
                    uploadSingleNoteInternal(appCtx, noteId, callback);
                    return;
                }

                String token = NativeOAuthTokenManager.getValidAccessTokenSync(appCtx, false);
                if (token == null || token.isEmpty() || "mock-token".equals(token)) {
                    notifyCallback(callback, false, true, "尚未登入，顯示本機快取內容");
                    return;
                }

                String url = DRIVE_FILES_URL + "/" + URLEncoder.encode(noteId, "UTF-8") + "?alt=media&supportsAllDrives=true";
                HttpResult res = request("GET", url, token, null, null);
                if (res.code == 401) {
                    String retried = NativeOAuthTokenManager.getValidAccessTokenSync(appCtx, true);
                    if (retried != null && !retried.isEmpty() && !retried.equals(token)) {
                        token = retried;
                        res = request("GET", url, token, null, null);
                    }
                }
                if (res.code == 401) {
                    notifyCallback(callback, false, true, "授權已逾時，請開啟 App 續期");
                    return;
                }
                if (res.code >= 200 && res.code < 300) {
                    StickyNoteStore.markNoteSyncSuccess(appCtx, noteId, res.body != null ? res.body : "", null);
                    StickyNoteWidgetProvider.updateWidgetsForNote(appCtx, noteId);
                    notifyCallback(callback, true, false, "已從雲端更新便條紙");
                    return;
                }
                notifyCallback(callback, false, false, "雲端讀取失敗 (" + res.code + ")");
            } catch (Exception e) {
                notifyCallback(callback, false, false, "目前無法連線至雲端");
            }
        });
    }

    private static void uploadSingleNoteInternal(Context appCtx, String noteId, Callback callback) {
        try {
            JSONObject note = StickyNoteStore.getNote(appCtx, noteId);
            if (note == null) {
                notifyCallback(callback, false, false, "找不到便條紙內容");
                return;
            }
            String content = note.optString("content", "");
            String token = NativeOAuthTokenManager.getValidAccessTokenSync(appCtx, false);
            if (token == null || token.isEmpty() || "mock-token".equals(token)) {
                StickyNoteStore.markNoteSyncPending(appCtx, noteId, "待登入同步");
                StickyNoteWidgetProvider.updateWidgetsForNote(appCtx, noteId);
                notifyCallback(callback, false, true, "已存本機，開啟 App 登入後自動上傳");
                return;
            }

            String url = DRIVE_UPLOAD_URL + "/" + URLEncoder.encode(noteId, "UTF-8")
                + "?uploadType=media&supportsAllDrives=true&fields=id,modifiedTime";
            byte[] bytes = content.getBytes(StandardCharsets.UTF_8);
            HttpResult res = request("PATCH", url, token, "text/markdown; charset=UTF-8", bytes);
            if (res.code == 401) {
                String retried = NativeOAuthTokenManager.getValidAccessTokenSync(appCtx, true);
                if (retried != null && !retried.isEmpty() && !retried.equals(token)) {
                    token = retried;
                    res = request("PATCH", url, token, "text/markdown; charset=UTF-8", bytes);
                }
            }
            if (res.code == 401) {
                StickyNoteStore.markNoteSyncPending(appCtx, noteId, "待同步(授權逾時)");
                StickyNoteWidgetProvider.updateWidgetsForNote(appCtx, noteId);
                notifyCallback(callback, false, true, "已存本機，開啟 App 續期後自動上傳");
                return;
            }
            if (res.code >= 200 && res.code < 300) {
                String modifiedTime = "";
                try {
                    modifiedTime = new JSONObject(res.body).optString("modifiedTime", "");
                } catch (Exception ignored) {}
                StickyNoteStore.markNoteSyncSuccess(appCtx, noteId, null, modifiedTime);
                StickyNoteWidgetProvider.updateWidgetsForNote(appCtx, noteId);
                notifyCallback(callback, true, false, "便條紙已同步至雲端");
                return;
            }
            throw new IOException("PATCH failed HTTP " + res.code);
        } catch (Exception e) {
            StickyNoteStore.markNoteSyncPending(appCtx, noteId, "待同步(離線)");
            StickyNoteWidgetProvider.updateWidgetsForNote(appCtx, noteId);
            notifyCallback(callback, false, false, "已存本機，稍後自動同步");
        }
    }

    private static HttpResult request(
        String method,
        String urlStr,
        String token,
        String contentType,
        byte[] body
    ) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setRequestMethod(method);
        conn.setConnectTimeout(TIMEOUT_MS);
        conn.setReadTimeout(TIMEOUT_MS);
        conn.setRequestProperty("Authorization", "Bearer " + token);
        if (contentType != null) {
            conn.setRequestProperty("Content-Type", contentType);
        }
        if (body != null) {
            conn.setDoOutput(true);
            conn.setFixedLengthStreamingMode(body.length);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(body);
            }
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

    private static void notifyCallback(Callback callback, boolean ok, boolean authExpired, String message) {
        if (callback != null) {
            callback.onResult(ok, authExpired, message);
        }
    }

    private static final class HttpResult {
        final int code;
        final String body;

        HttpResult(int code, String body) {
            this.code = code;
            this.body = body;
        }
    }
}
