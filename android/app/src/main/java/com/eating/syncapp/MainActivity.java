package com.eating.syncapp;

import android.content.Context;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.eating.syncapp.auth.NativeAuthPlugin;
import com.eating.syncapp.widget.QuickAccountingWidgetPlugin;
import com.eating.syncapp.widget.StickyNoteWidgetPlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private ConnectivityManager connectivityManager;
    private ConnectivityManager.NetworkCallback networkCallback;

    private boolean isNetworkAvailable() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return true;
            Network active = cm.getActiveNetwork();
            if (active == null) return false;
            NetworkCapabilities caps = cm.getNetworkCapabilities(active);
            return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        } catch (Exception ignored) {
            return true;
        }
    }

    private void applyWebViewCacheMode(boolean online) {
        if (getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView == null) return;
        WebSettings settings = webView.getSettings();
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setCacheMode(online ? WebSettings.LOAD_DEFAULT : WebSettings.LOAD_CACHE_ELSE_NETWORK);
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(StickyNoteWidgetPlugin.class);
        registerPlugin(QuickAccountingWidgetPlugin.class);
        registerPlugin(NativeAuthPlugin.class);
        super.onCreate(savedInstanceState);

        boolean online = isNetworkAvailable();
        applyWebViewCacheMode(online);
        if (!online && getBridge() != null && getBridge().getWebView() != null && getBridge().getServerUrl() != null) {
            WebView webView = getBridge().getWebView();
            webView.stopLoading();
            webView.loadUrl(getBridge().getServerUrl());
        }

        try {
            connectivityManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (connectivityManager != null) {
                networkCallback = new ConnectivityManager.NetworkCallback() {
                    @Override
                    public void onAvailable(Network network) {
                        runOnUiThread(() -> applyWebViewCacheMode(true));
                    }

                    @Override
                    public void onLost(Network network) {
                        runOnUiThread(() -> applyWebViewCacheMode(isNetworkAvailable()));
                    }
                };
                NetworkRequest request = new NetworkRequest.Builder()
                        .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                        .build();
                connectivityManager.registerNetworkCallback(request, networkCallback);
            }
        } catch (Exception ignored) {
        }

        StickyNoteWidgetPlugin.handleOpenNoteIntent(this, getIntent());
        NativeAuthPlugin.handleOAuthIntent(this, getIntent());
    }

    @Override
    public void onResume() {
        super.onResume();
        applyWebViewCacheMode(isNetworkAvailable());
    }

    @Override
    public void onDestroy() {
        if (connectivityManager != null && networkCallback != null) {
            try {
                connectivityManager.unregisterNetworkCallback(networkCallback);
            } catch (Exception ignored) {
            }
        }
        super.onDestroy();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        StickyNoteWidgetPlugin.handleOpenNoteIntent(this, intent);
        NativeAuthPlugin.handleOAuthIntent(this, intent);
    }
}
