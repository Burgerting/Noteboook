package com.eating.syncapp.widget;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "StickyNoteWidget")
public class StickyNoteWidgetPlugin extends Plugin {

    private static volatile StickyNoteWidgetPlugin activeInstance;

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

    public static void handleOpenNoteIntent(Context context, Intent intent) {
        if (intent == null) return;
        String noteId = intent.getStringExtra(StickyNoteWidgetProvider.EXTRA_OPEN_NOTE_ID);
        String folderId = intent.getStringExtra(StickyNoteWidgetProvider.EXTRA_OPEN_FOLDER_ID);
        if (noteId == null || noteId.isEmpty()) return;

        StickyNoteStore.setPendingOpen(context, noteId, folderId);

        StickyNoteWidgetPlugin instance = activeInstance;
        if (instance != null) {
            JSObject payload = new JSObject();
            payload.put("noteId", noteId);
            payload.put("folderId", folderId != null ? folderId : "");
            instance.notifyListeners("widgetOpenNote", payload, true);
        }
    }

    @PluginMethod
    public void syncNotesCatalog(PluginCall call) {
        String folderId = call.getString("folderId", "");
        String folderName = call.getString("folderName", "");
        JSArray notesArr = call.getArray("notes");
        JSONArray jsonArr = notesArr != null ? notesArr : new JSONArray();

        StickyNoteStore.upsertNotesCatalog(getContext(), folderId, folderName, jsonArr);
        StickyNoteWidgetProvider.updateAllWidgets(getContext());
        call.resolve();
    }

    @PluginMethod
    public void updateNoteContent(PluginCall call) {
        String noteId = call.getString("noteId", "");
        String folderId = call.getString("folderId", "");
        String folderName = call.getString("folderName", "");
        String title = call.getString("title", "");
        String content = call.getString("content", "");
        String modifiedTime = call.getString("modifiedTime", "");
        Boolean clearPendingObj = call.getBoolean("clearPending", true);
        boolean clearPending = clearPendingObj == null || clearPendingObj;

        if (noteId == null || noteId.isEmpty()) {
            call.resolve();
            return;
        }

        StickyNoteStore.upsertNoteContent(getContext(), noteId, folderId, folderName, title, content, modifiedTime, clearPending);
        StickyNoteWidgetProvider.updateWidgetsForNote(getContext(), noteId);
        call.resolve();
    }

    @PluginMethod
    public void getPendingNotes(PluginCall call) {
        List<JSONObject> pending = StickyNoteStore.getPendingNotes(getContext());
        JSArray arr = new JSArray();
        for (JSONObject n : pending) {
            arr.put(n);
        }
        JSObject res = new JSObject();
        res.put("notes", arr);
        call.resolve(res);
    }

    @PluginMethod
    public void removeNote(PluginCall call) {
        String noteId = call.getString("noteId", "");
        if (noteId != null && !noteId.isEmpty()) {
            StickyNoteStore.removeNote(getContext(), noteId);
            StickyNoteWidgetProvider.updateWidgetsForNote(getContext(), noteId);
        }
        call.resolve();
    }

    @PluginMethod
    public void getPendingOpenNote(PluginCall call) {
        JSONObject pending = StickyNoteStore.consumePendingOpen(getContext());
        JSObject res = new JSObject();
        if (pending != null) {
            res.put("noteId", pending.optString("noteId", ""));
            res.put("folderId", pending.optString("folderId", ""));
        }
        call.resolve(res);
    }

    @PluginMethod
    public void getWidgetBindings(PluginCall call) {
        Context ctx = getContext();
        AppWidgetManager manager = AppWidgetManager.getInstance(ctx);
        int[] activeIds = manager.getAppWidgetIds(new ComponentName(ctx, StickyNoteWidgetProvider.class));
        StickyNoteStore.pruneStaleBindings(ctx, activeIds);

        List<JSONObject> bindings = StickyNoteStore.getAllBindings(ctx);
        JSArray arr = new JSArray();
        for (JSONObject b : bindings) {
            arr.put(b);
        }
        JSObject res = new JSObject();
        res.put("bindings", arr);
        call.resolve(res);
    }

    @PluginMethod
    public void requestPinWidget(PluginCall call) {
        String noteId = call.getString("noteId", "");
        String folderId = call.getString("folderId", "");
        String folderName = call.getString("folderName", "");
        String title = call.getString("title", "");
        String content = call.getString("content", "");
        String modifiedTime = call.getString("modifiedTime", "");
        String colorTheme = call.getString("colorTheme", "yellow");

        if (noteId == null || noteId.isEmpty()) {
            call.reject("Missing noteId");
            return;
        }

        Context ctx = getContext();
        StickyNoteStore.upsertNoteContent(ctx, noteId, folderId, folderName, title, content, modifiedTime, false);

        JSObject res = new JSObject();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            AppWidgetManager appWidgetManager = ctx.getSystemService(AppWidgetManager.class);
            ComponentName provider = new ComponentName(ctx, StickyNoteWidgetProvider.class);
            if (appWidgetManager != null && appWidgetManager.isRequestPinAppWidgetSupported()) {
                StickyNoteStore.setPendingPinPayload(ctx, noteId, folderId, folderName, colorTheme);
                Intent callbackIntent = new Intent(ctx, StickyNotePinCallbackReceiver.class);
                callbackIntent.setAction("com.eating.syncapp.ACTION_PIN_WIDGET_CALLBACK");
                int mutabilityFlag = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0;
                PendingIntent successCallback = PendingIntent.getBroadcast(
                    ctx,
                    (int) (System.currentTimeMillis() & 0x7fffffff),
                    callbackIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT | mutabilityFlag
                );
                boolean requested = appWidgetManager.requestPinAppWidget(provider, null, successCallback);
                res.put("supported", true);
                res.put("requested", requested);
                call.resolve(res);
                return;
            }
        }
        res.put("supported", false);
        res.put("requested", false);
        call.resolve(res);
    }
}
