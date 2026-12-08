package com.eating.syncapp.widget;

import android.content.Context;
import android.content.Intent;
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
import com.eating.syncapp.MainActivity;
import com.eating.syncapp.R;
import com.eating.syncapp.auth.NativeOAuthTokenManager;
import org.json.JSONObject;

public class StickyNoteEditActivity extends AppCompatActivity {

    public static final String EXTRA_EDIT_NOTE_ID = "syncapp_edit_note_id";
    public static final String EXTRA_EDIT_FOLDER_ID = "syncapp_edit_folder_id";

    private String noteId = "";
    private String folderId = "";
    private EditText editText;
    private TextView statusView;
    private boolean userEdited = false;
    private boolean suppressWatch = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_sticky_note_edit);

        noteId = getIntent() != null ? getIntent().getStringExtra(EXTRA_EDIT_NOTE_ID) : "";
        folderId = getIntent() != null ? getIntent().getStringExtra(EXTRA_EDIT_FOLDER_ID) : "";
        if (noteId == null || noteId.isEmpty()) {
            finish();
            return;
        }

        JSONObject note = StickyNoteStore.getNote(this, noteId);
        if (note == null) {
            Toast.makeText(this, "找不到該便條紙內容，請先開啟 SyncApp 同步", Toast.LENGTH_SHORT).show();
            finish();
            return;
        }

        View scrim = findViewById(R.id.sn_overlay_scrim);
        View card = findViewById(R.id.sn_overlay_card);
        TextView titleView = findViewById(R.id.sn_overlay_title);
        TextView subtitleView = findViewById(R.id.sn_overlay_subtitle);
        Button openAppBtn = findViewById(R.id.sn_btn_open_app);
        ImageButton closeBtn = findViewById(R.id.sn_overlay_close);
        Button chipTodo = findViewById(R.id.sn_chip_todo);
        Button chipToggle = findViewById(R.id.sn_chip_toggle);
        Button chipPull = findViewById(R.id.sn_chip_pull);
        editText = findViewById(R.id.sn_edit_text);
        statusView = findViewById(R.id.sn_edit_status);
        Button cancelBtn = findViewById(R.id.sn_btn_cancel);
        Button saveBtn = findViewById(R.id.sn_btn_save);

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

        String title = note.optString("title", "未命名筆記");
        String folderName = note.optString("folderName", "筆記");
        if (folderId == null || folderId.isEmpty()) {
            folderId = note.optString("folderId", "");
        }
        boolean isPending = note.optBoolean("pendingSync", false);
        String syncStatus = note.optString("syncStatusText", "");

        titleView.setText(title);
        subtitleView.setText(folderName + (isPending && !syncStatus.isEmpty() ? " · " + syncStatus : ""));

        String initialText = note.optString("content", "");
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

        openAppBtn.setOnClickListener(v -> {
            Intent openIntent = new Intent(this, MainActivity.class);
            openIntent.putExtra(StickyNoteWidgetProvider.EXTRA_OPEN_NOTE_ID, noteId);
            openIntent.putExtra(StickyNoteWidgetProvider.EXTRA_OPEN_FOLDER_ID, folderId);
            openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            startActivity(openIntent);
            finish();
        });

        chipTodo.setOnClickListener(v -> insertTodoItem());
        chipToggle.setOnClickListener(v -> toggleCurrentLineCheckbox());
        chipPull.setOnClickListener(v -> pullFromCloud(true));
        saveBtn.setOnClickListener(v -> saveAndClose());

        String token = NativeOAuthTokenManager.getValidAccessTokenSync(this, false);
        if (token == null || token.isEmpty()) {
            statusView.setText("尚未連結雲端登入，儲存後會在下次開啟 SyncApp 時自動上傳。");
        } else if (isPending) {
            statusView.setText("目前有待同步變更，儲存後將立即嘗試上傳 Google Drive。");
        } else {
            statusView.setText("編輯完成按「儲存並同步」即可更新桌面並上傳雲端");
            pullFromCloud(false);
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
        if (forceApply) {
            statusView.setText("正在讀取雲端最新內容...");
        }
        StickyNoteDriveSync.fetchNoteAsync(this, noteId, (ok, authExpired, message) ->
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                if (ok && (forceApply || !userEdited)) {
                    JSONObject latestNote = StickyNoteStore.getNote(this, noteId);
                    String latest = latestNote != null ? latestNote.optString("content", "") : "";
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
        StickyNoteStore.saveLocalNoteEdit(appCtx, noteId, updated);
        StickyNoteWidgetProvider.updateWidgetsForNote(appCtx, noteId);

        StickyNoteDriveSync.uploadNoteAsync(appCtx, noteId, (ok, authExpired, message) ->
            new android.os.Handler(appCtx.getMainLooper()).post(() ->
                Toast.makeText(appCtx, message, Toast.LENGTH_SHORT).show()
            )
        );
        finish();
    }

    private void insertTodoItem() {
        Editable editable = editText.getText();
        if (editable == null) return;
        int start = Math.max(0, editText.getSelectionStart());
        int end = Math.max(0, editText.getSelectionEnd());
        if (start > end) {
            int tmp = start;
            start = end;
            end = tmp;
        }
        String toInsert = "- [ ] ";
        if (start > 0 && editable.charAt(start - 1) != '\n') {
            toInsert = "\n" + toInsert;
        }
        editable.replace(start, end, toInsert);
        userEdited = true;
    }

    private void toggleCurrentLineCheckbox() {
        Editable editable = editText.getText();
        if (editable == null) return;
        String text = editable.toString();
        int cursor = Math.max(0, Math.min(editText.getSelectionStart(), text.length()));
        int lineStart = text.lastIndexOf('\n', Math.max(0, cursor - 1));
        lineStart = lineStart < 0 ? 0 : lineStart + 1;
        int lineEnd = text.indexOf('\n', cursor);
        if (lineEnd < 0) lineEnd = text.length();

        String line = text.substring(lineStart, lineEnd);
        String replacement;
        if (line.contains("[ ]")) {
            replacement = line.replaceFirst("\\[ \\]", "[x]");
        } else if (line.contains("[x]") || line.contains("[X]")) {
            replacement = line.replaceFirst("\\[[xX]\\]", "[ ]");
        } else {
            replacement = "- [ ] " + line;
        }
        editable.replace(lineStart, lineEnd, replacement);
        userEdited = true;
    }

    private int dpToPx(int dp) {
        return Math.round(dp * getResources().getDisplayMetrics().density);
    }
}
