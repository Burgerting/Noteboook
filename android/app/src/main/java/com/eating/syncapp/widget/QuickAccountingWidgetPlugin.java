package com.eating.syncapp.widget;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.os.Build;
import com.eating.syncapp.auth.NativeOAuthTokenManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;

@CapacitorPlugin(name = "QuickAccountingWidget")
public class QuickAccountingWidgetPlugin extends Plugin {

    @PluginMethod
    public void syncAuthToken(PluginCall call) {
        String accessToken = call.getString("accessToken", "");
        Long expiresAtObj = call.getLong("expiresAt", 0L);
        long expiresAt = expiresAtObj != null ? expiresAtObj : 0L;

        Context ctx = getContext();
        NativeOAuthTokenManager.saveTokens(ctx, accessToken, expiresAt, null, null);
        if (QuickAccountingStore.isPendingSync(ctx) && QuickAccountingStore.hasUsableToken(ctx)) {
            QuickAccountingDriveSync.uploadPendingAsync(ctx, null);
        }
        StickyNoteDriveSync.flushAllPendingAsync(ctx);
        call.resolve();
    }

    @PluginMethod
    public void syncQuickAccountingState(PluginCall call) {
        String folderId = call.getString("folderId", "");
        String folderName = call.getString("folderName", "");
        String fileId = call.getString("fileId", "");
        String content = call.getString("content", "");
        String accessToken = call.getString("accessToken", "");
        Long expiresAtObj = call.getLong("expiresAt", 0L);
        long expiresAt = expiresAtObj != null ? expiresAtObj : 0L;
        Boolean clearPendingObj = call.getBoolean("clearPending", false);
        boolean clearPending = clearPendingObj != null && clearPendingObj;

        Context ctx = getContext();
        if (accessToken != null && !accessToken.isEmpty() && !"mock-token".equals(accessToken)) {
            NativeOAuthTokenManager.saveTokens(ctx, accessToken, expiresAt, null, null);
        }
        QuickAccountingStore.saveFromApp(ctx, folderId, folderName, fileId, content, accessToken, expiresAt, clearPending);
        if (call.hasOption("summaryMonth")) {
            QuickAccountingStore.saveSummary(
                ctx,
                call.getString("summaryMonth", ""),
                call.getLong("monthGeneralExpense", 0L),
                call.getLong("monthFixedExpense", 0L),
                call.getLong("todayExpense", 0L),
                call.getLong("monthIncome", 0L),
                call.getLong("monthBalance", 0L)
            );
        }
        QuickAccountingWidgetProvider.updateAllWidgets(ctx);
        call.resolve();
    }

    @PluginMethod
    public void syncAccountingSummary(PluginCall call) {
        Context ctx = getContext();
        QuickAccountingStore.saveSummary(
            ctx,
            call.getString("summaryMonth", ""),
            call.getLong("monthGeneralExpense", 0L),
            call.getLong("monthFixedExpense", 0L),
            call.getLong("todayExpense", 0L),
            call.getLong("monthIncome", 0L),
            call.getLong("monthBalance", 0L)
        );
        QuickAccountingWidgetProvider.updateAllWidgets(ctx);
        call.resolve();
    }

    @PluginMethod
    public void getQuickAccountingState(PluginCall call) {
        Context ctx = getContext();
        JSONObject state = QuickAccountingStore.getStateJson(ctx);
        JSObject res;
        try {
            res = new JSObject(state.toString());
        } catch (Exception e) {
            res = new JSObject();
        }
        call.resolve(res);
    }

    @PluginMethod
    public void requestPinQuickWidget(PluginCall call) {
        Context ctx = getContext();
        JSObject res = new JSObject();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            AppWidgetManager appWidgetManager = ctx.getSystemService(AppWidgetManager.class);
            ComponentName provider = new ComponentName(ctx, QuickAccountingWidgetProvider.class);
            if (appWidgetManager != null && appWidgetManager.isRequestPinAppWidgetSupported()) {
                boolean requested = appWidgetManager.requestPinAppWidget(provider, null, null);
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
