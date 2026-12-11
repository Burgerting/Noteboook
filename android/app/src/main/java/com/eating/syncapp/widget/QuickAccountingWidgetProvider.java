package com.eating.syncapp.widget;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.widget.RemoteViews;
import com.eating.syncapp.MainActivity;
import com.eating.syncapp.R;
import java.text.NumberFormat;
import java.util.Locale;

public class QuickAccountingWidgetProvider extends AppWidgetProvider {

    public static final String ACTION_REFRESH_FROM_CLOUD = "com.eating.syncapp.ACTION_REFRESH_QUICK_ACCOUNTING";
    public static final String EXTRA_QUICK_APPEND = "syncapp_quick_append";

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (intent != null && (
            ACTION_REFRESH_FROM_CLOUD.equals(intent.getAction())
            || Intent.ACTION_DATE_CHANGED.equals(intent.getAction())
        )) {
            QuickAccountingDriveSync.fetchFromDriveAsync(context, null);
        }
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateAppWidget(context, appWidgetManager, appWidgetId);
        }
    }

    public static void updateAllWidgets(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        ComponentName componentName = new ComponentName(context, QuickAccountingWidgetProvider.class);
        int[] ids = manager.getAppWidgetIds(componentName);
        for (int id : ids) {
            updateAppWidget(context, manager, id);
        }
    }

    public static void updateAppWidget(Context context, AppWidgetManager manager, int appWidgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_quick_accounting);

        String folderName = QuickAccountingStore.getFolderName(context);
        String statusText = QuickAccountingStore.getSyncStatusText(context);
        String rawContent = QuickAccountingStore.getContent(context);
        String preview = QuickAccountingStore.formatTailPreview(rawContent, 10);

        views.setTextViewText(R.id.widget_qa_folder_badge, folderName.isEmpty() ? "未綁定空間" : folderName);
        views.setTextViewText(R.id.widget_qa_status, statusText.isEmpty() ? "點擊直接編輯" : statusText);

        if (QuickAccountingStore.hasSummary(context)) {
            views.setViewVisibility(R.id.widget_qa_summary_box, View.VISIBLE);
            NumberFormat nf = NumberFormat.getNumberInstance(Locale.US);
            String m = QuickAccountingStore.getSummaryMonth(context);
            long gen = QuickAccountingStore.getMonthGeneralExpense(context);
            long fix = QuickAccountingStore.getMonthFixedExpense(context);
            long todayExp = QuickAccountingStore.getTodayExpense(context);
            long inc = QuickAccountingStore.getMonthIncome(context);
            long bal = QuickAccountingStore.getMonthBalance(context);
            views.setTextViewText(
                R.id.widget_qa_summary_line1,
                (m.isEmpty() ? "本月" : m) + " 一般 $" + nf.format(gen) + " · 固定 $" + nf.format(fix) + " · 今日 $" + nf.format(todayExp)
            );
            String balStr = (bal < 0 ? "-$" + nf.format(Math.abs(bal)) : "$" + nf.format(bal));
            views.setTextViewText(
                R.id.widget_qa_summary_line2,
                "本月收入 $" + nf.format(inc) + " · 結餘 " + balStr
            );
        } else {
            views.setViewVisibility(R.id.widget_qa_summary_box, View.GONE);
        }

        if (preview.isEmpty()) {
            views.setTextViewText(
                R.id.widget_qa_body,
                folderName.isEmpty()
                    ? "請先開啟一次 JunHouse 記帳本同步空間與帳號"
                    : "（尚無內容，點擊即可在桌面直接記帳，不用開啟 App）"
            );
        } else {
            views.setTextViewText(R.id.widget_qa_body, preview);
        }

        // Tap "↗ App" -> open JunHouse App directly
        Intent openAppIntent = new Intent(context, MainActivity.class);
        openAppIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openAppPending = PendingIntent.getActivity(
            context,
            appWidgetId * 10 + 4,
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_qa_btn_open_app, openAppPending);

        // Tap card -> open floating editor directly over home screen
        Intent editIntent = new Intent(context, QuickAccountingEditActivity.class);
        editIntent.setAction("com.eating.syncapp.ACTION_QA_EDIT_" + appWidgetId);
        editIntent.putExtra(EXTRA_QUICK_APPEND, false);
        editIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent editPendingIntent = PendingIntent.getActivity(
            context,
            appWidgetId * 10 + 1,
            editIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_qa_root, editPendingIntent);
        views.setOnClickPendingIntent(R.id.widget_qa_body, editPendingIntent);

        // Tap "+ 記帳" -> open floating editor with today's date ready to append
        Intent addIntent = new Intent(context, QuickAccountingEditActivity.class);
        addIntent.setAction("com.eating.syncapp.ACTION_QA_APPEND_" + appWidgetId);
        addIntent.putExtra(EXTRA_QUICK_APPEND, true);
        addIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent addPendingIntent = PendingIntent.getActivity(
            context,
            appWidgetId * 10 + 2,
            addIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_qa_btn_add, addPendingIntent);

        // Tap refresh button -> sync with Google Drive in background
        Intent refreshIntent = new Intent(context, QuickAccountingWidgetProvider.class);
        refreshIntent.setAction(ACTION_REFRESH_FROM_CLOUD);
        PendingIntent refreshPendingIntent = PendingIntent.getBroadcast(
            context,
            appWidgetId * 10 + 3,
            refreshIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_qa_btn_refresh, refreshPendingIntent);

        manager.updateAppWidget(appWidgetId, views);
    }
}
