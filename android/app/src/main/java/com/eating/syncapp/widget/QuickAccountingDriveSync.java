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
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

public final class QuickAccountingDriveSync {

    public interface Callback {
        void onResult(boolean ok, boolean authExpired, String message);
    }

    private static final String QUICK_TEXT_FILE_NAME = "快速記帳.txt";
    private static final String DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files";
    private static final String DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";
    private static final int TIMEOUT_MS = 15000;
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    private QuickAccountingDriveSync() {}

    public static void uploadPendingAsync(Context context, Callback callback) {
        final Context appCtx = context.getApplicationContext();
        EXECUTOR.execute(() -> {
            try {
                String token = NativeOAuthTokenManager.getValidAccessTokenSync(appCtx, false);
                String folderId = QuickAccountingStore.getFolderId(appCtx);
                String fileId = QuickAccountingStore.getFileId(appCtx);
                String content = QuickAccountingStore.getContent(appCtx);

                if (token == null || token.isEmpty() || "mock-token".equals(token) || folderId == null || folderId.isEmpty()) {
                    QuickAccountingStore.markSyncPending(appCtx, "待登入同步");
                    QuickAccountingWidgetProvider.updateAllWidgets(appCtx);
                    notifyCallback(callback, false, true, "已存本機，請開啟 SyncApp 登入後自動同步");
                    return;
                }

                if (fileId == null || fileId.isEmpty()) {
                    try {
                        fileId = findFileIdInFolder(token, folderId);
                    } catch (AuthExpiredException authEx) {
                        String retriedToken = NativeOAuthTokenManager.getValidAccessTokenSync(appCtx, true);
                        if (retriedToken != null && !retriedToken.isEmpty() && !retriedToken.equals(token)) {
                            token = retriedToken;
                            fileId = findFileIdInFolder(token, folderId);
                        } else {
                            handleAuthExpired(appCtx, callback);
                            return;
                        }
                    }
                }

                if (fileId != null && !fileId.isEmpty()) {
                    HttpResult patchRes = patchFileMedia(token, fileId, content);
                    if (patchRes.code == 401) {
                        String retriedToken = NativeOAuthTokenManager.getValidAccessTokenSync(appCtx, true);
                        if (retriedToken != null && !retriedToken.isEmpty() && !retriedToken.equals(token)) {
                            token = retriedToken;
                            patchRes = patchFileMedia(token, fileId, content);
                        }
                    }
                    if (patchRes.code == 401) {
                        handleAuthExpired(appCtx, callback);
                        return;
                    }
                    if (patchRes.code >= 200 && patchRes.code < 300) {
                        QuickAccountingStore.markSyncSuccess(appCtx, fileId, null);
                        QuickAccountingWidgetProvider.updateAllWidgets(appCtx);
                        notifyCallback(callback, true, false, "快速記帳已同步至雲端");
                        return;
                    }
                    throw new IOException("PATCH failed HTTP " + patchRes.code);
                }

                HttpResult createRes = createTextFileMultipart(token, folderId, content);
                if (createRes.code == 401) {
                    String retriedToken = NativeOAuthTokenManager.getValidAccessTokenSync(appCtx, true);
                    if (retriedToken != null && !retriedToken.isEmpty() && !retriedToken.equals(token)) {
                        token = retriedToken;
                        createRes = createTextFileMultipart(token, folderId, content);
                    }
                }
                if (createRes.code == 401) {
                    handleAuthExpired(appCtx, callback);
                    return;
                }
                if (createRes.code >= 200 && createRes.code < 300) {
                    String newId = "";
                    try {
                        JSONObject json = new JSONObject(createRes.body);
                        newId = json.optString("id", "");
                    } catch (Exception ignored) {
                        // Ignored
                    }
                    QuickAccountingStore.markSyncSuccess(appCtx, newId, null);
                    QuickAccountingWidgetProvider.updateAllWidgets(appCtx);
                    notifyCallback(callback, true, false, "快速記帳已同步至雲端");
                    return;
                }
                throw new IOException("POST failed HTTP " + createRes.code);
            } catch (Exception e) {
                QuickAccountingStore.markSyncPending(appCtx, "待同步(離線)");
                QuickAccountingWidgetProvider.updateAllWidgets(appCtx);
                notifyCallback(callback, false, false, "已儲存本機，稍後自動同步");
            }
        });
    }

    public static void fetchFromDriveAsync(Context context, Callback callback) {
        final Context appCtx = context.getApplicationContext();
        EXECUTOR.execute(() -> {
            try {
                if (QuickAccountingStore.isPendingSync(appCtx)) {
                    uploadPendingSyncInternal(appCtx, callback);
                    return;
                }

                String token = NativeOAuthTokenManager.getValidAccessTokenSync(appCtx, false);
                String folderId = QuickAccountingStore.getFolderId(appCtx);
                String fileId = QuickAccountingStore.getFileId(appCtx);

                if (token == null || token.isEmpty() || "mock-token".equals(token) || folderId == null || folderId.isEmpty()) {
                    notifyCallback(callback, false, true, "尚未登入或未選擇空間");
                    return;
                }

                if (fileId == null || fileId.isEmpty()) {
                    try {
                        fileId = findFileIdInFolder(token, folderId);
                    } catch (AuthExpiredException authEx) {
                        String retriedToken = NativeOAuthTokenManager.getValidAccessTokenSync(appCtx, true);
                        if (retriedToken != null && !retriedToken.isEmpty() && !retriedToken.equals(token)) {
                            token = retriedToken;
                            fileId = findFileIdInFolder(token, folderId);
                        } else {
                            QuickAccountingStore.markSyncPending(appCtx, "待同步(授權逾時)");
                            QuickAccountingWidgetProvider.updateAllWidgets(appCtx);
                            notifyCallback(callback, false, true, "授權已逾時，請開啟 App 續期");
                            return;
                        }
                    }
                }
                if (fileId == null || fileId.isEmpty()) {
                    QuickAccountingStore.markSyncSuccess(appCtx, "", "");
                    QuickAccountingWidgetProvider.updateAllWidgets(appCtx);
                    notifyCallback(callback, true, false, "雲端尚無快速記帳.txt");
                    return;
                }

                String url = DRIVE_FILES_URL + "/" + URLEncoder.encode(fileId, "UTF-8") + "?alt=media&supportsAllDrives=true";
                HttpResult res = request("GET", url, token, null, null);
                if (res.code == 401) {
                    String retriedToken = NativeOAuthTokenManager.getValidAccessTokenSync(appCtx, true);
                    if (retriedToken != null && !retriedToken.isEmpty() && !retriedToken.equals(token)) {
                        res = request("GET", url, retriedToken, null, null);
                    }
                }
                if (res.code == 401) {
                    QuickAccountingStore.markSyncPending(appCtx, "待同步(授權逾時)");
                    QuickAccountingWidgetProvider.updateAllWidgets(appCtx);
                    notifyCallback(callback, false, true, "授權已逾時，請開啟 App 續期");
                    return;
                }
                if (res.code >= 200 && res.code < 300) {
                    QuickAccountingStore.markSyncSuccess(appCtx, fileId, res.body != null ? res.body : "");
                    QuickAccountingWidgetProvider.updateAllWidgets(appCtx);
                    notifyCallback(callback, true, false, "已從雲端更新");
                    return;
                }
                notifyCallback(callback, false, false, "雲端讀取失敗 (" + res.code + ")");
            } catch (Exception e) {
                notifyCallback(callback, false, false, "目前無法連線至雲端");
            }
        });
    }

    private static void uploadPendingSyncInternal(Context appCtx, Callback callback) {
        try {
            String token = NativeOAuthTokenManager.getValidAccessTokenSync(appCtx, false);
            String folderId = QuickAccountingStore.getFolderId(appCtx);
            String fileId = QuickAccountingStore.getFileId(appCtx);
            String content = QuickAccountingStore.getContent(appCtx);

            if (token == null || token.isEmpty() || "mock-token".equals(token) || folderId == null || folderId.isEmpty()) {
                QuickAccountingStore.markSyncPending(appCtx, "待登入同步");
                QuickAccountingWidgetProvider.updateAllWidgets(appCtx);
                notifyCallback(callback, false, true, "已存本機，請開啟 App 登入後自動同步");
                return;
            }
            if (fileId == null || fileId.isEmpty()) {
                try {
                    fileId = findFileIdInFolder(token, folderId);
                } catch (AuthExpiredException authEx) {
                    String retriedToken = NativeOAuthTokenManager.getValidAccessTokenSync(appCtx, true);
                    if (retriedToken != null && !retriedToken.isEmpty() && !retriedToken.equals(token)) {
                        token = retriedToken;
                        fileId = findFileIdInFolder(token, folderId);
                    } else {
                        handleAuthExpired(appCtx, callback);
                        return;
                    }
                }
            }
            HttpResult res = (fileId != null && !fileId.isEmpty())
                ? patchFileMedia(token, fileId, content)
                : createTextFileMultipart(token, folderId, content);

            if (res.code == 401) {
                String retriedToken = NativeOAuthTokenManager.getValidAccessTokenSync(appCtx, true);
                if (retriedToken != null && !retriedToken.isEmpty() && !retriedToken.equals(token)) {
                    token = retriedToken;
                    res = (fileId != null && !fileId.isEmpty())
                        ? patchFileMedia(token, fileId, content)
                        : createTextFileMultipart(token, folderId, content);
                }
            }
            if (res.code == 401) {
                handleAuthExpired(appCtx, callback);
                return;
            }
            if (res.code >= 200 && res.code < 300) {
                String resolvedId = fileId;
                if (resolvedId == null || resolvedId.isEmpty()) {
                    try {
                        resolvedId = new JSONObject(res.body).optString("id", "");
                    } catch (Exception ignored) {
                        // Ignored
                    }
                }
                QuickAccountingStore.markSyncSuccess(appCtx, resolvedId, null);
                QuickAccountingWidgetProvider.updateAllWidgets(appCtx);
                notifyCallback(callback, true, false, "已將待同步內容上傳至雲端");
                return;
            }
            QuickAccountingStore.markSyncPending(appCtx, "待同步(離線)");
            QuickAccountingWidgetProvider.updateAllWidgets(appCtx);
            notifyCallback(callback, false, false, "待同步上傳失敗，稍後重試");
        } catch (Exception e) {
            QuickAccountingStore.markSyncPending(appCtx, "待同步(離線)");
            QuickAccountingWidgetProvider.updateAllWidgets(appCtx);
            notifyCallback(callback, false, false, "待同步上傳失敗，稍後重試");
        }
    }

    private static void handleAuthExpired(Context appCtx, Callback callback) {
        QuickAccountingStore.markSyncPending(appCtx, "待同步(授權逾時)");
        QuickAccountingWidgetProvider.updateAllWidgets(appCtx);
        notifyCallback(callback, false, true, "已存本機，進 App 續期後自動上傳");
    }

    private static String findFileIdInFolder(String token, String folderId) throws Exception {
        String q = "'" + folderId + "' in parents and name = '" + QUICK_TEXT_FILE_NAME + "' and trashed = false";
        String url = DRIVE_FILES_URL
            + "?q=" + URLEncoder.encode(q, "UTF-8")
            + "&fields=" + URLEncoder.encode("files(id)", "UTF-8")
            + "&supportsAllDrives=true&includeItemsFromAllDrives=true";
        HttpResult res = request("GET", url, token, null, null);
        if (res.code == 401) {
            throw new AuthExpiredException();
        }
        if (res.code >= 200 && res.code < 300 && res.body != null) {
            JSONObject json = new JSONObject(res.body);
            JSONArray arr = json.optJSONArray("files");
            if (arr != null && arr.length() > 0) {
                return arr.getJSONObject(0).optString("id", "");
            }
        }
        return "";
    }

    private static HttpResult patchFileMedia(String token, String fileId, String content) throws IOException {
        String url = DRIVE_UPLOAD_URL + "/" + URLEncoder.encode(fileId, "UTF-8") + "?uploadType=media&supportsAllDrives=true";
        byte[] bytes = (content != null ? content : "").getBytes(StandardCharsets.UTF_8);
        return request("PATCH", url, token, "text/plain; charset=UTF-8", bytes);
    }

    private static HttpResult createTextFileMultipart(String token, String folderId, String content) throws Exception {
        String boundary = "----SyncAppQuickBoundary" + UUID.randomUUID().toString().replace("-", "");
        JSONObject meta = new JSONObject();
        meta.put("name", QUICK_TEXT_FILE_NAME);
        meta.put("mimeType", "text/plain");
        JSONArray parents = new JSONArray();
        parents.put(folderId);
        meta.put("parents", parents);

        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        baos.write(("--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n").getBytes(StandardCharsets.UTF_8));
        baos.write(meta.toString().getBytes(StandardCharsets.UTF_8));
        baos.write(("\r\n--" + boundary + "\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n").getBytes(StandardCharsets.UTF_8));
        baos.write((content != null ? content : "").getBytes(StandardCharsets.UTF_8));
        baos.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));

        String url = DRIVE_UPLOAD_URL + "?uploadType=multipart&supportsAllDrives=true&fields=id";
        return request("POST", url, token, "multipart/related; boundary=" + boundary, baos.toByteArray());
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

    private static final class AuthExpiredException extends RuntimeException {}
}
