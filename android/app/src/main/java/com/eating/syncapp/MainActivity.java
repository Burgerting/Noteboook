package com.eating.syncapp;

import android.content.Intent;
import android.os.Bundle;
import com.eating.syncapp.widget.StickyNoteWidgetPlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(StickyNoteWidgetPlugin.class);
        super.onCreate(savedInstanceState);
        StickyNoteWidgetPlugin.handleOpenNoteIntent(this, getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        StickyNoteWidgetPlugin.handleOpenNoteIntent(this, intent);
    }
}
