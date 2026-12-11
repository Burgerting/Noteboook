package com.eating.syncapp.widget;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Iterator;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public final class StickyNoteStore {

    private static final String PREFS_NAME = "syncapp_sticky_widget_prefs";
    private static final String KEY_NOTES_CATALOG = "notes_catalog";
    private static final String KEY_WIDGET_BINDINGS = "widget_bindings";
    private static final String KEY_PENDING_OPEN = "pending_open";
    private static final String KEY_PENDING_PIN = "pending_pin";

    private static final Pattern IMG_PATTERN = Pattern.compile("!\\[[^\\]]*\\]\\([^)]*\\)");
    private static final Pattern LINK_PATTERN = Pattern.compile("\\[([^\\]]+)\\]\\([^)]*\\)");
    private static final Pattern CHECKBOX_UNCHECKED = Pattern.compile("(?m)^\\s*(?:>\\s*)*(?:[*+-]|\\d+\\.)\\s+\\[ \\]\\s*");
    private static final Pattern CHECKBOX_CHECKED = Pattern.compile("(?m)^\\s*(?:>\\s*)*(?:[*+-]|\\d+\\.)\\s+\\[[xX]\\]\\s*");
    private static final Pattern BULLET_PATTERN = Pattern.compile("(?m)^\\s*[*+-]\\s+");
    private static final Pattern HEADING_PATTERN = Pattern.compile("(?m)^#{1,6}\\s+");
    private static final Pattern MULTI_BLANK_LINES = Pattern.compile("\\n{3,}");

    private StickyNoteStore() {}

    private static SharedPreferences getPrefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    private static synchronized JSONObject readObject(Context context, String key) {
        String raw = getPrefs(context).getString(key, null);
        if (raw == null || raw.isEmpty()) {
            return new JSONObject();
        }
        try {
            return new JSONObject(raw);
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    private static synchronized void writeObject(Context context, String key, JSONObject obj) {
        getPrefs(context).edit().putString(key, obj.toString()).apply();
    }

    public static synchronized void upsertNotesCatalog(
        Context context,
        String folderId,
        String folderName,
        JSONArray notes
    ) {
        if (notes == null) return;
        JSONObject catalog = readObject(context, KEY_NOTES_CATALOG);
        for (int i = 0; i < notes.length(); i++) {
            JSONObject item = notes.optJSONObject(i);
            if (item == null) continue;
            String id = item.optString("id", "").trim();
            if (id.isEmpty()) continue;

            JSONObject existing = catalog.optJSONObject(id);
            JSONObject merged = existing != null ? existing : new JSONObject();
            try {
                merged.put("id", id);
                merged.put("folderId", !item.optString("folderId", "").isEmpty() ? item.optString("folderId") : folderId);
                merged.put("folderName", !item.optString("folderName", "").isEmpty() ? item.optString("folderName") : folderName);
                merged.put("title", item.optString("title", item.optString("name", merged.optString("title", "未命名筆記"))));
                String incomingMod = item.optString("modifiedTime", "");
                if (!incomingMod.isEmpty()) {
                    merged.put("modifiedTime", incomingMod);
                }
                if (merged.optBoolean("pendingSync", false)) {
                    // Preserve unsynced local home-screen edit until flushed
                    if (!merged.has("content")) merged.put("content", "");
                } else if (item.has("content") && !item.isNull("content")) {
                    merged.put("content", item.optString("content", ""));
                } else if (!merged.has("content")) {
                    merged.put("content", "");
                }
                catalog.put(id, merged);
            } catch (JSONException ignored) {}
        }
        writeObject(context, KEY_NOTES_CATALOG, catalog);
    }

    public static synchronized void upsertNoteContent(
        Context context,
        String noteId,
        String folderId,
        String folderName,
        String title,
        String content,
        String modifiedTime
    ) {
        upsertNoteContent(context, noteId, folderId, folderName, title, content, modifiedTime, true);
    }

    public static synchronized void upsertNoteContent(
        Context context,
        String noteId,
        String folderId,
        String folderName,
        String title,
        String content,
        String modifiedTime,
        boolean clearPending
    ) {
        if (noteId == null || noteId.trim().isEmpty()) return;
        JSONObject catalog = readObject(context, KEY_NOTES_CATALOG);
        JSONObject existing = catalog.optJSONObject(noteId);
        JSONObject entry = existing != null ? existing : new JSONObject();
        boolean preservePending = !clearPending && entry.optBoolean("pendingSync", false);
        try {
            entry.put("id", noteId);
            if (folderId != null && !folderId.isEmpty()) entry.put("folderId", folderId);
            if (folderName != null && !folderName.isEmpty()) entry.put("folderName", folderName);
            if (title != null && !title.isEmpty()) entry.put("title", title);
            if (!preservePending) {
                entry.put("content", content != null ? content : "");
                entry.put("pendingSync", false);
                entry.put("syncStatusText", "");
            }
            if (modifiedTime != null && !modifiedTime.isEmpty()) entry.put("modifiedTime", modifiedTime);
            catalog.put(noteId, entry);
            writeObject(context, KEY_NOTES_CATALOG, catalog);
        } catch (JSONException ignored) {}
    }

    public static synchronized void saveLocalNoteEdit(Context context, String noteId, String content) {
        if (noteId == null || noteId.trim().isEmpty()) return;
        JSONObject catalog = readObject(context, KEY_NOTES_CATALOG);
        JSONObject existing = catalog.optJSONObject(noteId);
        JSONObject entry = existing != null ? existing : new JSONObject();
        try {
            entry.put("id", noteId);
            entry.put("content", content != null ? content : "");
            entry.put("pendingSync", true);
            entry.put("syncStatusText", "同步中...");
            catalog.put(noteId, entry);
            writeObject(context, KEY_NOTES_CATALOG, catalog);
        } catch (JSONException ignored) {}
    }

    public static synchronized void markNoteSyncSuccess(
        Context context,
        String noteId,
        String contentOrNull,
        String modifiedTime
    ) {
        if (noteId == null || noteId.trim().isEmpty()) return;
        JSONObject catalog = readObject(context, KEY_NOTES_CATALOG);
        JSONObject entry = catalog.optJSONObject(noteId);
        if (entry == null) return;
        try {
            if (contentOrNull != null) {
                entry.put("content", contentOrNull);
            }
            if (modifiedTime != null && !modifiedTime.isEmpty()) {
                entry.put("modifiedTime", modifiedTime);
            }
            entry.put("pendingSync", false);
            entry.put("syncStatusText", "");
            catalog.put(noteId, entry);
            writeObject(context, KEY_NOTES_CATALOG, catalog);
        } catch (JSONException ignored) {}
    }

    public static synchronized void markNoteSyncPending(Context context, String noteId, String statusText) {
        if (noteId == null || noteId.trim().isEmpty()) return;
        JSONObject catalog = readObject(context, KEY_NOTES_CATALOG);
        JSONObject entry = catalog.optJSONObject(noteId);
        if (entry == null) return;
        try {
            entry.put("pendingSync", true);
            entry.put("syncStatusText", statusText != null && !statusText.isEmpty() ? statusText : "待同步");
            catalog.put(noteId, entry);
            writeObject(context, KEY_NOTES_CATALOG, catalog);
        } catch (JSONException ignored) {}
    }

    public static synchronized List<JSONObject> getPendingNotes(Context context) {
        JSONObject catalog = readObject(context, KEY_NOTES_CATALOG);
        List<JSONObject> list = new ArrayList<>();
        Iterator<String> keys = catalog.keys();
        while (keys.hasNext()) {
            JSONObject obj = catalog.optJSONObject(keys.next());
            if (obj != null && obj.optBoolean("pendingSync", false)) {
                list.add(obj);
            }
        }
        return list;
    }

    public static synchronized void removeNote(Context context, String noteId) {
        if (noteId == null || noteId.trim().isEmpty()) return;
        JSONObject catalog = readObject(context, KEY_NOTES_CATALOG);
        if (catalog.has(noteId)) {
            catalog.remove(noteId);
            writeObject(context, KEY_NOTES_CATALOG, catalog);
        }
    }

    public static synchronized JSONObject getNote(Context context, String noteId) {
        if (noteId == null || noteId.trim().isEmpty()) return null;
        JSONObject catalog = readObject(context, KEY_NOTES_CATALOG);
        return catalog.optJSONObject(noteId);
    }

    public static synchronized List<JSONObject> getAllNotes(Context context) {
        JSONObject catalog = readObject(context, KEY_NOTES_CATALOG);
        List<JSONObject> list = new ArrayList<>();
        Iterator<String> keys = catalog.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            JSONObject obj = catalog.optJSONObject(key);
            if (obj != null) list.add(obj);
        }
        Collections.sort(list, (a, b) -> {
            String ma = a.optString("modifiedTime", "");
            String mb = b.optString("modifiedTime", "");
            return mb.compareTo(ma);
        });
        return list;
    }

    public static synchronized void saveWidgetBinding(
        Context context,
        int appWidgetId,
        String noteId,
        String folderId,
        String folderName,
        String colorTheme
    ) {
        JSONObject bindings = readObject(context, KEY_WIDGET_BINDINGS);
        JSONObject entry = new JSONObject();
        try {
            entry.put("appWidgetId", appWidgetId);
            entry.put("noteId", noteId != null ? noteId : "");
            entry.put("folderId", folderId != null ? folderId : "");
            entry.put("folderName", folderName != null ? folderName : "");
            entry.put("colorTheme", normalizeTheme(colorTheme));
            bindings.put(String.valueOf(appWidgetId), entry);
            writeObject(context, KEY_WIDGET_BINDINGS, bindings);
        } catch (JSONException ignored) {}
    }

    public static synchronized JSONObject getWidgetBinding(Context context, int appWidgetId) {
        JSONObject bindings = readObject(context, KEY_WIDGET_BINDINGS);
        return bindings.optJSONObject(String.valueOf(appWidgetId));
    }

    public static synchronized List<JSONObject> getAllBindings(Context context) {
        JSONObject bindings = readObject(context, KEY_WIDGET_BINDINGS);
        List<JSONObject> list = new ArrayList<>();
        Iterator<String> keys = bindings.keys();
        while (keys.hasNext()) {
            JSONObject obj = bindings.optJSONObject(keys.next());
            if (obj != null) list.add(obj);
        }
        return list;
    }

    public static synchronized void removeWidgetBinding(Context context, int appWidgetId) {
        JSONObject bindings = readObject(context, KEY_WIDGET_BINDINGS);
        String key = String.valueOf(appWidgetId);
        if (bindings.has(key)) {
            bindings.remove(key);
            writeObject(context, KEY_WIDGET_BINDINGS, bindings);
        }
    }

    public static synchronized void pruneStaleBindings(Context context, int[] activeWidgetIds) {
        JSONObject bindings = readObject(context, KEY_WIDGET_BINDINGS);
        List<String> toRemove = new ArrayList<>();
        Iterator<String> keys = bindings.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            boolean found = false;
            for (int id : activeWidgetIds) {
                if (key.equals(String.valueOf(id))) {
                    found = true;
                    break;
                }
            }
            if (!found) {
                toRemove.add(key);
            }
        }
        if (!toRemove.isEmpty()) {
            for (String k : toRemove) {
                bindings.remove(k);
            }
            writeObject(context, KEY_WIDGET_BINDINGS, bindings);
        }
    }

    public static synchronized int[] getWidgetIdsForNote(Context context, String noteId) {
        if (noteId == null || noteId.isEmpty()) return new int[0];
        JSONObject bindings = readObject(context, KEY_WIDGET_BINDINGS);
        List<Integer> ids = new ArrayList<>();
        Iterator<String> keys = bindings.keys();
        while (keys.hasNext()) {
            JSONObject obj = bindings.optJSONObject(keys.next());
            if (obj != null && noteId.equals(obj.optString("noteId", ""))) {
                int id = obj.optInt("appWidgetId", -1);
                if (id != -1) ids.add(id);
            }
        }
        int[] arr = new int[ids.size()];
        for (int i = 0; i < ids.size(); i++) arr[i] = ids.get(i);
        return arr;
    }

    public static synchronized void setPendingOpen(Context context, String noteId, String folderId) {
        if (noteId == null || noteId.isEmpty()) return;
        JSONObject obj = new JSONObject();
        try {
            obj.put("noteId", noteId);
            obj.put("folderId", folderId != null ? folderId : "");
            writeObject(context, KEY_PENDING_OPEN, obj);
        } catch (JSONException ignored) {}
    }

    public static synchronized JSONObject consumePendingOpen(Context context) {
        JSONObject obj = readObject(context, KEY_PENDING_OPEN);
        if (obj.has("noteId")) {
            getPrefs(context).edit().remove(KEY_PENDING_OPEN).apply();
            return obj;
        }
        return null;
    }

    public static synchronized void setPendingPinPayload(
        Context context,
        String noteId,
        String folderId,
        String folderName,
        String colorTheme
    ) {
        JSONObject obj = new JSONObject();
        try {
            obj.put("noteId", noteId != null ? noteId : "");
            obj.put("folderId", folderId != null ? folderId : "");
            obj.put("folderName", folderName != null ? folderName : "");
            obj.put("colorTheme", normalizeTheme(colorTheme));
            writeObject(context, KEY_PENDING_PIN, obj);
        } catch (JSONException ignored) {}
    }

    public static synchronized JSONObject consumePendingPinPayload(Context context) {
        JSONObject obj = readObject(context, KEY_PENDING_PIN);
        if (obj.has("noteId") && !obj.optString("noteId", "").isEmpty()) {
            getPrefs(context).edit().remove(KEY_PENDING_PIN).apply();
            return obj;
        }
        return null;
    }

    public static String normalizeTheme(String colorTheme) {
        if ("blue".equals(colorTheme) || "green".equals(colorTheme) || "pink".equals(colorTheme) || "dark".equals(colorTheme)) {
            return colorTheme;
        }
        return "yellow";
    }

    public static String formatMarkdownForWidget(String md) {
        if (md == null) return "";
        String text = md.replace("\r\n", "\n").trim();
        if (text.isEmpty()) return "";

        text = IMG_PATTERN.matcher(text).replaceAll("[圖片]");
        text = LINK_PATTERN.matcher(text).replaceAll("$1");
        text = CHECKBOX_UNCHECKED.matcher(text).replaceAll("☐ ");
        text = CHECKBOX_CHECKED.matcher(text).replaceAll("☑ ");
        text = HEADING_PATTERN.matcher(text).replaceAll("");
        text = BULLET_PATTERN.matcher(text).replaceAll("• ");
        text = text.replace("**", "").replace("__", "").replace("`", "");
        text = MULTI_BLANK_LINES.matcher(text).replaceAll("\n\n");
        return text.trim();
    }

    public static int[] countTodos(String md) {
        if (md == null || md.isEmpty()) return new int[] {0, 0};
        String normalized = md.replace("\r\n", "\n");
        int unchecked = 0;
        int checked = 0;
        Matcher m1 = CHECKBOX_UNCHECKED.matcher(normalized);
        while (m1.find()) unchecked++;
        Matcher m2 = CHECKBOX_CHECKED.matcher(normalized);
        while (m2.find()) checked++;
        return new int[] {checked, checked + unchecked};
    }

    public static String toggleNextUncheckedTodo(String md) {
        if (md == null || md.isEmpty()) return null;
        Pattern p = Pattern.compile("(?m)^(\\s*(?:>\\s*)*(?:[*+-]|\\d+\\.)\\s+)\\[ \\]");
        Matcher m = p.matcher(md);
        if (!m.find()) return null;
        return m.replaceFirst("$1[x]");
    }
}
