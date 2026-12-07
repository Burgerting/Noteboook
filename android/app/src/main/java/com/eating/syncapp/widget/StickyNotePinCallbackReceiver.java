package com.eating.syncapp.widget;

import android.appwidget.AppWidgetManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import org.json.JSONObject;

public class StickyNotePinCallbackReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        int appWidgetId = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) return;

        JSONObject pending = StickyNoteStore.consumePendingPinPayload(context);
        if (pending != null) {
            StickyNoteStore.saveWidgetBinding(
                context,
                appWidgetId,
                pending.optString("noteId", ""),
                pending.optString("folderId", ""),
                pending.optString("folderName", ""),
                pending.optString("colorTheme", "yellow")
            );
        }
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        StickyNoteWidgetProvider.updateAppWidget(context, manager, appWidgetId);
    }
}
