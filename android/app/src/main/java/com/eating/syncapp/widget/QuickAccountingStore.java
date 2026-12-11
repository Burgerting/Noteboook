package com.eating.syncapp.widget;

import android.content.Context;
import android.content.SharedPreferences;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONException;
import org.json.JSONObject;

public final class QuickAccountingStore {

    private static final String PREFS_NAME = "syncapp_quick_accounting_prefs";
    private static final String KEY_FOLDER_ID = "folder_id";
    private static final String KEY_FOLDER_NAME = "folder_name";
    private static final String KEY_FILE_ID = "file_id";
    private static final String KEY_CONTENT = "content";
    private static final String KEY_ACCESS_TOKEN = "access_token";
    private static final String KEY_TOKEN_EXPIRES_AT = "token_expires_at";
    private static final String KEY_UPDATED_AT = "updated_at";
    private static final String KEY_PENDING_SYNC = "pending_sync";
    private static final String KEY_SYNC_STATUS_TEXT = "sync_status_text";
    private static final String KEY_SUMMARY_MONTH = "summary_month";
    private static final String KEY_MONTH_GENERAL_EXPENSE = "month_general_expense";
    private static final String KEY_MONTH_FIXED_EXPENSE = "month_fixed_expense";
    private static final String KEY_TODAY_EXPENSE = "today_expense";
    private static final String KEY_MONTH_INCOME = "month_income";
    private static final String KEY_MONTH_BALANCE = "month_balance";
    private static final String KEY_HAS_SUMMARY = "has_summary";

    private QuickAccountingStore() {}

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static synchronized void saveAuthToken(Context context, String accessToken, long expiresAt) {
        if (accessToken == null || accessToken.isEmpty() || "mock-token".equals(accessToken)) {
            return;
        }
        prefs(context).edit()
            .putString(KEY_ACCESS_TOKEN, accessToken)
            .putLong(KEY_TOKEN_EXPIRES_AT, expiresAt)
            .apply();
    }

    public static synchronized void saveFromApp(
        Context context,
        String folderId,
        String folderName,
        String fileId,
        String content,
        String accessToken,
        long expiresAt,
        boolean clearPending
    ) {
        SharedPreferences p = prefs(context);
        String prevFolderId = p.getString(KEY_FOLDER_ID, "");
        boolean wasPending = p.getBoolean(KEY_PENDING_SYNC, false);
        boolean preservePendingContent = !clearPending && wasPending && folderId != null && folderId.equals(prevFolderId);

        SharedPreferences.Editor editor = p.edit();
        if (folderId != null && !folderId.isEmpty()) {
            editor.putString(KEY_FOLDER_ID, folderId);
        }
        if (folderName != null && !folderName.isEmpty()) {
            editor.putString(KEY_FOLDER_NAME, folderName);
        }
        if (fileId != null && !fileId.isEmpty()) {
            editor.putString(KEY_FILE_ID, fileId);
        } else if (folderId != null && !folderId.equals(prevFolderId)) {
            editor.remove(KEY_FILE_ID);
        }

        if (accessToken != null && !accessToken.isEmpty() && !"mock-token".equals(accessToken)) {
            editor.putString(KEY_ACCESS_TOKEN, accessToken);
            editor.putLong(KEY_TOKEN_EXPIRES_AT, expiresAt);
        }

        if (!preservePendingContent) {
            if (content != null) {
                editor.putString(KEY_CONTENT, content);
            }
            editor.putBoolean(KEY_PENDING_SYNC, false);
            editor.putLong(KEY_UPDATED_AT, System.currentTimeMillis());
            editor.putString(KEY_SYNC_STATUS_TEXT, "已同步 " + formatNowHHmm());
        }
        editor.apply();
    }

    public static synchronized void saveLocalEdit(Context context, String content) {
        prefs(context).edit()
            .putString(KEY_CONTENT, content != null ? content : "")
            .putLong(KEY_UPDATED_AT, System.currentTimeMillis())
            .putBoolean(KEY_PENDING_SYNC, true)
            .putString(KEY_SYNC_STATUS_TEXT, "同步中...")
            .apply();
    }

    public static synchronized void markSyncSuccess(Context context, String fileId, String contentOrNull) {
        SharedPreferences.Editor editor = prefs(context).edit();
        if (fileId != null && !fileId.isEmpty()) {
            editor.putString(KEY_FILE_ID, fileId);
        }
        if (contentOrNull != null) {
            editor.putString(KEY_CONTENT, contentOrNull);
        }
        editor.putBoolean(KEY_PENDING_SYNC, false)
            .putLong(KEY_UPDATED_AT, System.currentTimeMillis())
            .putString(KEY_SYNC_STATUS_TEXT, "已同步 " + formatNowHHmm())
            .apply();
    }

    public static synchronized void markSyncPending(Context context, String statusText) {
        prefs(context).edit()
            .putBoolean(KEY_PENDING_SYNC, true)
            .putString(KEY_SYNC_STATUS_TEXT, statusText != null && !statusText.isEmpty() ? statusText : "待同步")
            .apply();
    }

    public static synchronized String getFolderId(Context context) {
        return prefs(context).getString(KEY_FOLDER_ID, "");
    }

    public static synchronized String getFolderName(Context context) {
        return prefs(context).getString(KEY_FOLDER_NAME, "");
    }

    public static synchronized String getFileId(Context context) {
        return prefs(context).getString(KEY_FILE_ID, "");
    }

    public static synchronized String getContent(Context context) {
        return prefs(context).getString(KEY_CONTENT, "");
    }

    public static synchronized String getAccessToken(Context context) {
        return prefs(context).getString(KEY_ACCESS_TOKEN, "");
    }

    public static synchronized long getTokenExpiresAt(Context context) {
        return prefs(context).getLong(KEY_TOKEN_EXPIRES_AT, 0L);
    }

    public static synchronized boolean isPendingSync(Context context) {
        return prefs(context).getBoolean(KEY_PENDING_SYNC, false);
    }

    public static synchronized String getSyncStatusText(Context context) {
        return prefs(context).getString(KEY_SYNC_STATUS_TEXT, "");
    }

    public static synchronized void saveSummary(
        Context context,
        String summaryMonth,
        long monthGeneralExpense,
        long monthFixedExpense,
        long todayExpense,
        long monthIncome,
        long monthBalance
    ) {
        prefs(context).edit()
            .putBoolean(KEY_HAS_SUMMARY, true)
            .putString(KEY_SUMMARY_MONTH, summaryMonth != null ? summaryMonth : "")
            .putLong(KEY_MONTH_GENERAL_EXPENSE, monthGeneralExpense)
            .putLong(KEY_MONTH_FIXED_EXPENSE, monthFixedExpense)
            .putLong(KEY_TODAY_EXPENSE, todayExpense)
            .putLong(KEY_MONTH_INCOME, monthIncome)
            .putLong(KEY_MONTH_BALANCE, monthBalance)
            .apply();
    }

    public static synchronized boolean hasSummary(Context context) {
        return prefs(context).getBoolean(KEY_HAS_SUMMARY, false);
    }

    public static synchronized String getSummaryMonth(Context context) {
        return prefs(context).getString(KEY_SUMMARY_MONTH, "");
    }

    public static synchronized long getMonthGeneralExpense(Context context) {
        return prefs(context).getLong(KEY_MONTH_GENERAL_EXPENSE, 0L);
    }

    public static synchronized long getMonthFixedExpense(Context context) {
        return prefs(context).getLong(KEY_MONTH_FIXED_EXPENSE, 0L);
    }

    public static synchronized long getTodayExpense(Context context) {
        return prefs(context).getLong(KEY_TODAY_EXPENSE, 0L);
    }

    public static synchronized long getMonthIncome(Context context) {
        return prefs(context).getLong(KEY_MONTH_INCOME, 0L);
    }

    public static synchronized long getMonthBalance(Context context) {
        return prefs(context).getLong(KEY_MONTH_BALANCE, 0L);
    }

    public static synchronized boolean hasUsableToken(Context context) {
        String token = getAccessToken(context);
        return token != null && !token.isEmpty() && !"mock-token".equals(token);
    }

    public static synchronized JSONObject getStateJson(Context context) {
        SharedPreferences p = prefs(context);
        JSONObject obj = new JSONObject();
        try {
            obj.put("folderId", p.getString(KEY_FOLDER_ID, ""));
            obj.put("folderName", p.getString(KEY_FOLDER_NAME, ""));
            obj.put("fileId", p.getString(KEY_FILE_ID, ""));
            obj.put("content", p.getString(KEY_CONTENT, ""));
            obj.put("pendingSync", p.getBoolean(KEY_PENDING_SYNC, false));
            obj.put("updatedAt", p.getLong(KEY_UPDATED_AT, 0L));
            obj.put("syncStatusText", p.getString(KEY_SYNC_STATUS_TEXT, ""));
            String tok = p.getString(KEY_ACCESS_TOKEN, "");
            obj.put("hasToken", tok != null && !tok.isEmpty() && !"mock-token".equals(tok));
        } catch (JSONException ignored) {
            // Ignored
        }
        return obj;
    }

    public static String formatTailPreview(String content, int maxLines) {
        if (content == null || content.trim().isEmpty()) {
            return "";
        }
        String normalized = content.replace("\r\n", "\n").replace("\r", "\n");
        String[] rawLines = normalized.split("\n", -1);
        int end = rawLines.length;
        while (end > 0 && rawLines[end - 1].trim().isEmpty()) {
            end--;
        }
        if (end <= 0) {
            return "";
        }
        int start = Math.max(0, end - maxLines);
        StringBuilder sb = new StringBuilder();
        if (start > 0) {
            sb.append("… (前略 ").append(start).append(" 行)\n");
        }
        for (int i = start; i < end; i++) {
            if (i > start) {
                sb.append('\n');
            }
            sb.append(rawLines[i]);
        }
        return sb.toString();
    }

    private static String formatNowHHmm() {
        SimpleDateFormat sdf = new SimpleDateFormat("HH:mm", Locale.getDefault());
        sdf.setTimeZone(TimeZone.getTimeZone("Asia/Taipei"));
        return sdf.format(new Date());
    }
}
