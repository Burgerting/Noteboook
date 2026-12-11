package com.eating.syncapp.widget;

import android.content.Context;
import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageButton;
import android.widget.TextView;
import android.widget.Toast;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.eating.syncapp.R;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

public class QuickAccountingEditActivity extends AppCompatActivity {

    private EditText editText;
    private TextView statusView;
    private boolean userEdited = false;
    private boolean suppressWatch = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_quick_accounting_edit);

        View scrim = findViewById(R.id.qa_overlay_scrim);
        View card = findViewById(R.id.qa_overlay_card);
        TextView subtitleView = findViewById(R.id.qa_overlay_subtitle);
        ImageButton closeBtn = findViewById(R.id.qa_overlay_close);
        Button chipToday = findViewById(R.id.qa_chip_today);
        Button chipEnzo = findViewById(R.id.qa_chip_enzo);
        Button chipLily = findViewById(R.id.qa_chip_lily);
        Button chipAmt50 = findViewById(R.id.qa_chip_amt_50);
        Button chipAmt100 = findViewById(R.id.qa_chip_amt_100);
        Button chipAmt200 = findViewById(R.id.qa_chip_amt_200);
        Button chipAmt500 = findViewById(R.id.qa_chip_amt_500);
        Button chipPull = findViewById(R.id.qa_chip_pull);
        editText = findViewById(R.id.qa_edit_text);
        statusView = findViewById(R.id.qa_edit_status);
        Button cancelBtn = findViewById(R.id.qa_btn_cancel);
        Button saveBtn = findViewById(R.id.qa_btn_save);

        ViewCompat.setOnApplyWindowInsetsListener(scrim, (v, insets) -> {
            Insets sysBars = insets.getInsets(WindowInsetsCompat.Type.systemBars());
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            int pad = dpToPx(12);
            int topPad = pad + sysBars.top;
            int bottomPad = pad + Math.max(sysBars.bottom, ime.bottom);
            v.setPadding(pad + sysBars.left, topPad, pad + sysBars.right, bottomPad);

            int totalHeight = v.getHeight() > 0 ? v.getHeight() : getResources().getDisplayMetrics().heightPixels;
            int availableForCard = totalHeight - topPad - bottomPad;
            int maxEditorPx = Math.max(dpToPx(96), availableForCard - dpToPx(205));
            editText.setMaxHeight(maxEditorPx);
            return insets;
        });
        ViewCompat.requestApplyInsets(scrim);

        String folderName = QuickAccountingStore.getFolderName(this);
        String syncStatus = QuickAccountingStore.getSyncStatusText(this);
        subtitleView.setText(
            (folderName.isEmpty() ? "未綁定空間" : folderName)
                + (syncStatus.isEmpty() ? "" : " · " + syncStatus)
        );

        String initialText = QuickAccountingStore.getContent(this);
        boolean quickAppend = getIntent() != null
            && getIntent().getBooleanExtra(QuickAccountingWidgetProvider.EXTRA_QUICK_APPEND, false);

        if (quickAppend) {
            initialText = prepareQuickAppendText(initialText);
        }

        suppressWatch = true;
        editText.setText(initialText);
        editText.setSelection(initialText.length());
        suppressWatch = false;

        editText.addTextChangedListener(new TextWatcher() {
            @Override
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {}

            @Override
            public void onTextChanged(CharSequence s, int start, int before, int count) {
                if (!suppressWatch) {
                    userEdited = true;
                }
            }

            @Override
            public void afterTextChanged(Editable s) {}
        });

        scrim.setOnClickListener(v -> finish());
        card.setOnClickListener(v -> {});
        closeBtn.setOnClickListener(v -> finish());
        cancelBtn.setOnClickListener(v -> finish());

        chipToday.setOnClickListener(v -> insertSnippet(todayDateStr() + " ", true));
        chipEnzo.setOnClickListener(v -> insertSnippet("@Enzo ", false));
        chipLily.setOnClickListener(v -> insertSnippet("@Lily ", false));
        chipAmt50.setOnClickListener(v -> insertSnippet("50元", false));
        chipAmt100.setOnClickListener(v -> insertSnippet("100元", false));
        chipAmt200.setOnClickListener(v -> insertSnippet("200元", false));
        chipAmt500.setOnClickListener(v -> insertSnippet("500元", false));
        chipPull.setOnClickListener(v -> pullFromCloud(true));

        saveBtn.setOnClickListener(v -> saveAndClose());

        if (!QuickAccountingStore.hasUsableToken(this) || QuickAccountingStore.getFolderId(this).isEmpty()) {
            statusView.setText("尚未連結雲端登入，儲存後會在下次開啟 SyncApp 時自動上傳。");
        } else if (QuickAccountingStore.isPendingSync(this)) {
            statusView.setText("目前有待同步變更，儲存後將立即嘗試上傳 Google Drive。");
        } else {
            statusView.setText("編輯完成按「儲存並同步」即可更新桌面並上傳雲端");
            if (!quickAppend) {
                pullFromCloud(false);
            }
        }

        if (getWindow() != null) {
            getWindow().setSoftInputMode(
                WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE
                    | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
            );
        }
        editText.requestFocus();
        editText.post(() -> {
            InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) {
                imm.showSoftInput(editText, InputMethodManager.SHOW_IMPLICIT);
            }
        });
    }

    private void pullFromCloud(boolean forceApply) {
        if (!QuickAccountingStore.hasUsableToken(this) || QuickAccountingStore.getFolderId(this).isEmpty()) {
            if (forceApply) {
                statusView.setText("尚未登入 Google，無法抓取雲端資料");
            }
            return;
        }
        if (forceApply) {
            statusView.setText("正在讀取雲端最新內容...");
        }
        QuickAccountingDriveSync.fetchFromDriveAsync(this, (ok, authExpired, message) ->
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                if (ok && (forceApply || !userEdited)) {
                    String latest = QuickAccountingStore.getContent(this);
                    if (!latest.equals(editText.getText().toString())) {
                        suppressWatch = true;
                        editText.setText(latest);
                        editText.setSelection(latest.length());
                        suppressWatch = false;
                    }
                    statusView.setText(message);
                } else if (forceApply || authExpired) {
                    statusView.setText(message);
                }
            })
        );
    }

    private void saveAndClose() {
        String updated = editText.getText() != null ? editText.getText().toString() : "";
        final Context appCtx = getApplicationContext();
        QuickAccountingStore.saveLocalEdit(appCtx, updated);
        QuickAccountingWidgetProvider.updateAllWidgets(appCtx);

        QuickAccountingDriveSync.uploadPendingAsync(appCtx, (ok, authExpired, message) ->
            new android.os.Handler(appCtx.getMainLooper()).post(() ->
                Toast.makeText(appCtx, message, Toast.LENGTH_SHORT).show()
            )
        );
        finish();
    }

    private void insertSnippet(String snippet, boolean startNewLineIfNeeded) {
        Editable editable = editText.getText();
        if (editable == null) return;
        int start = Math.max(0, editText.getSelectionStart());
        int end = Math.max(0, editText.getSelectionEnd());
        if (start > end) {
            int tmp = start;
            start = end;
            end = tmp;
        }
        String toInsert = snippet;
        if (startNewLineIfNeeded && start > 0 && editable.charAt(start - 1) != '\n') {
            toInsert = "\n" + snippet;
        }
        editable.replace(start, end, toInsert);
        userEdited = true;
    }

    private String prepareQuickAppendText(String existing) {
        String base = existing != null ? existing.replace("\r\n", "\n") : "";
        String today = todayDateStr();
        String trimmedEnd = base.replaceAll("\\s+$", "");
        if (trimmedEnd.isEmpty()) {
            return today + " ";
        }
        int lastNl = trimmedEnd.lastIndexOf('\n');
        String lastLine = lastNl >= 0 ? trimmedEnd.substring(lastNl + 1).trim() : trimmedEnd.trim();
        if (lastLine.startsWith(today)) {
            return trimmedEnd + " ";
        }
        return trimmedEnd + "\n" + today + " ";
    }

    private int dpToPx(int dp) {
        return Math.round(dp * getResources().getDisplayMetrics().density);
    }

    private static String todayDateStr() {
        SimpleDateFormat sdf = new SimpleDateFormat("yyyy/M/d", Locale.US);
        sdf.setTimeZone(TimeZone.getTimeZone("Asia/Taipei"));
        return sdf.format(new Date());
    }
}
