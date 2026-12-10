package com.eating.syncapp.widget;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.widget.RemoteViews;
import com.eating.syncapp.MainActivity;
import com.eating.syncapp.R;
import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONObject;

public class StickyNoteWidgetProvider extends AppWidgetProvider {

    public static final String EXTRA_OPEN_NOTE_ID = "syncapp_open_note_id";
    public static final String EXTRA_OPEN_FOLDER_ID = "syncapp_open_folder_id";

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateAppWidget(context, appWidgetManager, appWidgetId);
        }
    }

    @Override
    public void onDeleted(Context context, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            StickyNoteStore.removeWidgetBinding(context, appWidgetId);
        }
    }

    public static void updateAllWidgets(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        ComponentName componentName = new ComponentName(context, StickyNoteWidgetProvider.class);
        int[] ids = manager.getAppWidgetIds(componentName);
        StickyNoteStore.pruneStaleBindings(context, ids);
        for (int id : ids) {
            updateAppWidget(context, manager, id);
        }
    }

    public static void updateWidgetsForNote(Context context, String noteId) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] boundIds = StickyNoteStore.getWidgetIdsForNote(context, noteId);
        for (int id : boundIds) {
            updateAppWidget(context, manager, id);
        }
    }

    public static void updateAppWidget(Context context, AppWidgetManager manager, int appWidgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_sticky_note);
        JSONObject binding = StickyNoteStore.getWidgetBinding(context, appWidgetId);

        String theme = binding != null ? StickyNoteStore.normalizeTheme(binding.optString("colorTheme", "yellow")) : "yellow";
        applyTheme(views, theme);

        // Always allow reconfiguring note & color via top-right gear button
        Intent configIntent = new Intent(context, StickyNoteWidgetConfigureActivity.class);
        configIntent.setAction("com.eating.syncapp.ACTION_RECONFIGURE_WIDGET_" + appWidgetId);
        configIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        PendingIntent configPendingIntent = PendingIntent.getActivity(
            context,
            appWidgetId * 10 + 1,
            configIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_btn_config, configPendingIntent);

        if (binding == null || binding.optString("noteId", "").isEmpty()) {
            views.setTextViewText(R.id.widget_title, "JunHouse 便利貼");
            views.setTextViewText(R.id.widget_folder_badge, "未綁定");
            views.setTextViewText(R.id.widget_body, "點擊此便利貼選擇要顯示的筆記");
            views.setTextViewText(R.id.widget_updated_at, "可放置多張");
            views.setOnClickPendingIntent(R.id.widget_root, configPendingIntent);
            manager.updateAppWidget(appWidgetId, views);
            return;
        }

        String noteId = binding.optString("noteId", "");
        String boundFolderId = binding.optString("folderId", "");
        String boundFolderName = binding.optString("folderName", "");
        JSONObject note = StickyNoteStore.getNote(context, noteId);

        if (note == null) {
            views.setTextViewText(R.id.widget_title, "筆記不存在或已刪除");
            views.setTextViewText(R.id.widget_folder_badge, boundFolderName.isEmpty() ? "需重新綁定" : boundFolderName);
            views.setTextViewText(R.id.widget_body, "點擊右上角設定圖示，切換其他便條紙");
            views.setTextViewText(R.id.widget_updated_at, "");
            views.setOnClickPendingIntent(R.id.widget_root, configPendingIntent);
            manager.updateAppWidget(appWidgetId, views);
            return;
        }

        String title = note.optString("title", "未命名筆記");
        String folderId = note.optString("folderId", boundFolderId);
        String folderName = note.optString("folderName", boundFolderName);
        String rawContent = note.optString("content", "");
        String formattedBody = StickyNoteStore.formatMarkdownForWidget(rawContent);
        if (formattedBody.isEmpty()) {
            formattedBody = "（尚無快取內容，點擊直接在桌面輸入／編輯）";
        }
        boolean isPending = note.optBoolean("pendingSync", false);
        String syncStatusText = note.optString("syncStatusText", "");
        String modifiedLabel = (isPending && !syncStatusText.isEmpty())
            ? syncStatusText
            : formatModifiedTime(note.optString("modifiedTime", ""));

        views.setTextViewText(R.id.widget_title, title);
        views.setTextViewText(R.id.widget_folder_badge, folderName.isEmpty() ? "筆記" : folderName);
        views.setTextViewText(R.id.widget_body, formattedBody);
        views.setTextViewText(R.id.widget_updated_at, modifiedLabel);

        Intent editIntent = new Intent(context, StickyNoteEditActivity.class);
        editIntent.setAction("com.eating.syncapp.ACTION_EDIT_NOTE_" + appWidgetId);
        editIntent.putExtra(StickyNoteEditActivity.EXTRA_EDIT_NOTE_ID, noteId);
        editIntent.putExtra(StickyNoteEditActivity.EXTRA_EDIT_FOLDER_ID, folderId);
        editIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);

        PendingIntent editPendingIntent = PendingIntent.getActivity(
            context,
            appWidgetId * 10 + 2,
            editIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_root, editPendingIntent);
        views.setOnClickPendingIntent(R.id.widget_body, editPendingIntent);

        manager.updateAppWidget(appWidgetId, views);
    }

    private static void applyTheme(RemoteViews views, String theme) {
        int bgRes;
        int titleColor;
        int bodyColor;
        int mutedColor;
        boolean isDark = "dark".equals(theme);

        switch (theme) {
            case "blue":
                bgRes = R.drawable.widget_bg_blue;
                break;
            case "green":
                bgRes = R.drawable.widget_bg_green;
                break;
            case "pink":
                bgRes = R.drawable.widget_bg_pink;
                break;
            case "dark":
                bgRes = R.drawable.widget_bg_dark;
                break;
            case "yellow":
            default:
                bgRes = R.drawable.widget_bg_yellow;
                break;
        }

        if (isDark) {
            titleColor = Color.parseColor("#F8FAFC");
            bodyColor = Color.parseColor("#E2E8F0");
            mutedColor = Color.parseColor("#94A3B8");
        } else {
            titleColor = Color.parseColor("#3D2C1E");
            bodyColor = Color.parseColor("#3D2C1E");
            mutedColor = Color.parseColor("#7A6A55");
        }

        views.setInt(R.id.widget_root, "setBackgroundResource", bgRes);
        views.setTextColor(R.id.widget_title, titleColor);
        views.setTextColor(R.id.widget_body, bodyColor);
        views.setTextColor(R.id.widget_folder_badge, mutedColor);
        views.setTextColor(R.id.widget_updated_at, mutedColor);
        views.setInt(R.id.widget_btn_config, "setColorFilter", mutedColor);
    }

    private static String formatModifiedTime(String iso) {
        if (iso == null || iso.isEmpty()) return "";
        String[] patterns = new String[] {
            "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
            "yyyy-MM-dd'T'HH:mm:ss'Z'"
        };
        for (String pat : patterns) {
            try {
                SimpleDateFormat parser = new SimpleDateFormat(pat, Locale.US);
                parser.setTimeZone(TimeZone.getTimeZone("UTC"));
                Date d = parser.parse(iso);
                if (d != null) {
                    SimpleDateFormat out = new SimpleDateFormat("MM/dd HH:mm", Locale.TAIWAN);
                    out.setTimeZone(TimeZone.getTimeZone("Asia/Taipei"));
                    return out.format(d);
                }
            } catch (ParseException ignored) {}
        }
        return iso.length() >= 10 ? iso.substring(5, 10) : iso;
    }
}
