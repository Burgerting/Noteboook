package com.eating.syncapp.widget;

import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.TextView;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;
import com.eating.syncapp.MainActivity;
import com.eating.syncapp.R;
import java.util.List;
import org.json.JSONObject;

public class StickyNoteWidgetConfigureActivity extends AppCompatActivity {

    private int appWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID;
    private String selectedColorTheme = "yellow";
    private String currentBoundNoteId = "";

    private TextView chipYellow;
    private TextView chipBlue;
    private TextView chipGreen;
    private TextView chipPink;
    private TextView chipDark;

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setResult(RESULT_CANCELED);
        setContentView(R.layout.activity_sticky_note_configure);

        Intent intent = getIntent();
        Bundle extras = intent != null ? intent.getExtras() : null;
        if (extras != null) {
            appWidgetId = extras.getInt(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        }
        if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish();
            return;
        }

        JSONObject existingBinding = StickyNoteStore.getWidgetBinding(this, appWidgetId);
        if (existingBinding != null) {
            selectedColorTheme = StickyNoteStore.normalizeTheme(existingBinding.optString("colorTheme", "yellow"));
            currentBoundNoteId = existingBinding.optString("noteId", "");
        }

        chipYellow = findViewById(R.id.chip_color_yellow);
        chipBlue = findViewById(R.id.chip_color_blue);
        chipGreen = findViewById(R.id.chip_color_green);
        chipPink = findViewById(R.id.chip_color_pink);
        chipDark = findViewById(R.id.chip_color_dark);

        setupColorChip(chipYellow, "yellow");
        setupColorChip(chipBlue, "blue");
        setupColorChip(chipGreen, "green");
        setupColorChip(chipPink, "pink");
        setupColorChip(chipDark, "dark");
        refreshColorChipStyles();

        List<JSONObject> notes = StickyNoteStore.getAllNotes(this);
        ListView listView = findViewById(R.id.configure_notes_list);
        LinearLayout emptyBox = findViewById(R.id.configure_empty_box);
        Button openAppBtn = findViewById(R.id.configure_btn_open_app);

        openAppBtn.setOnClickListener(v -> {
            Intent launch = new Intent(this, MainActivity.class);
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            startActivity(launch);
            finish();
        });

        if (notes.isEmpty()) {
            listView.setVisibility(View.GONE);
            emptyBox.setVisibility(View.VISIBLE);
        } else {
            emptyBox.setVisibility(View.GONE);
            listView.setVisibility(View.VISIBLE);
            ArrayAdapter<JSONObject> adapter = new ArrayAdapter<JSONObject>(this, R.layout.item_sticky_note_option, notes) {
                @NonNull
                @Override
                public View getView(int position, @Nullable View convertView, @NonNull ViewGroup parent) {
                    View row = convertView;
                    if (row == null) {
                        row = LayoutInflater.from(getContext()).inflate(R.layout.item_sticky_note_option, parent, false);
                    }
                    JSONObject item = getItem(position);
                    TextView titleView = row.findViewById(R.id.item_note_title);
                    TextView folderView = row.findViewById(R.id.item_note_folder);
                    TextView previewView = row.findViewById(R.id.item_note_preview);
                    TextView activeTag = row.findViewById(R.id.item_note_selected);

                    if (item != null) {
                        String id = item.optString("id", "");
                        String title = item.optString("title", "未命名筆記");
                        String folder = item.optString("folderName", "筆記");
                        String snippet = StickyNoteStore.formatMarkdownForWidget(item.optString("content", ""));
                        if (snippet.isEmpty()) {
                            snippet = "（點擊釘選後可於 App 內開啟讀取完整內容）";
                        } else if (snippet.length() > 80) {
                            snippet = snippet.substring(0, 80) + "…";
                        }
                        titleView.setText(title);
                        folderView.setText(folder);
                        previewView.setText(snippet);
                        activeTag.setVisibility(id.equals(currentBoundNoteId) ? View.VISIBLE : View.GONE);
                    }
                    return row;
                }
            };
            listView.setAdapter(adapter);
            listView.setOnItemClickListener((parent, view, position, id) -> {
                JSONObject chosen = notes.get(position);
                if (chosen == null) return;
                String noteId = chosen.optString("id", "");
                String folderId = chosen.optString("folderId", "");
                String folderName = chosen.optString("folderName", "");

                StickyNoteStore.saveWidgetBinding(
                    StickyNoteWidgetConfigureActivity.this,
                    appWidgetId,
                    noteId,
                    folderId,
                    folderName,
                    selectedColorTheme
                );

                AppWidgetManager appWidgetManager = AppWidgetManager.getInstance(StickyNoteWidgetConfigureActivity.this);
                StickyNoteWidgetProvider.updateAppWidget(StickyNoteWidgetConfigureActivity.this, appWidgetManager, appWidgetId);

                Intent resultValue = new Intent();
                resultValue.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
                setResult(RESULT_OK, resultValue);
                finish();
            });
        }
    }

    private void setupColorChip(TextView chip, String theme) {
        chip.setOnClickListener(v -> {
            selectedColorTheme = theme;
            refreshColorChipStyles();
        });
    }

    private void refreshColorChipStyles() {
        styleChip(chipYellow, "yellow".equals(selectedColorTheme));
        styleChip(chipBlue, "blue".equals(selectedColorTheme));
        styleChip(chipGreen, "green".equals(selectedColorTheme));
        styleChip(chipPink, "pink".equals(selectedColorTheme));
        styleChip(chipDark, "dark".equals(selectedColorTheme));
    }

    private void styleChip(TextView chip, boolean active) {
        chip.setAlpha(active ? 1.0f : 0.55f);
        chip.setScaleX(active ? 1.06f : 1.0f);
        chip.setScaleY(active ? 1.06f : 1.0f);
        if (chip == chipDark) {
            chip.setTextColor(active ? Color.parseColor("#FFFFFF") : Color.parseColor("#CBD5E1"));
        }
    }
}
