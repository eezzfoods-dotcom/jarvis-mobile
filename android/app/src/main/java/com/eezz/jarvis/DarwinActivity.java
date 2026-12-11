package com.eezz.jarvis;

import android.app.Activity;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

/**
 * Darwinbox, the user's own company login, opened inside Jarvis. The user logs in on Darwinbox's own page
 * (Jarvis never sees the password), opens the page that shows their attendance and breaks, and taps "Use this page".
 * Jarvis then rereads that page in the background (MainActivity.darwinRead) with the same login cookies.
 * This WebView has no Jarvis bridge: Darwinbox pages can't reach any phone feature.
 */
public class DarwinActivity extends Activity {
    /** Reads the page as plain text, or says the login page is showing. Shared with the background reader. */
    static final String GRAB = "(function(){return document.querySelector('input[type=password]')?'__LOGIN__':(document.body?document.body.innerText:'').slice(0,20000)})()";

    /** Only Darwinbox's own sites. shortcut: companies on a custom domain aren't covered; add theirs here if needed. */
    static boolean darwinbox(Uri u) {
        return u != null && "https".equals(u.getScheme()) && u.getHost() != null
            && u.getHost().toLowerCase(java.util.Locale.ROOT).matches("([a-z0-9-]+\\.)+darwinbox\\.(in|com)");
    }

    WebView web;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        Uri start = Uri.parse(getIntent().getStringExtra("url"));
        if (!darwinbox(start)) { finish(); return; }

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setBackgroundColor(0xFF05080D);
        TextView hint = new TextView(this);
        hint.setText("1. Log in to Darwinbox.  2. Open the page that shows your attendance and breaks.  3. Tap the button.");
        hint.setTextColor(0xFFCFEFFF);
        hint.setPadding(24, 16, 24, 8);
        Button use = new Button(this);
        use.setText("✓ Use this page for Jarvis");
        box.addView(hint);
        box.addView(use);
        web = new WebView(this);
        box.addView(web, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        if (Build.VERSION.SDK_INT >= 35) {
            box.setOnApplyWindowInsetsListener((v, insets) -> {
                Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime() | WindowInsets.Type.displayCutout());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(box);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        CookieManager.getInstance().setAcceptCookie(true);
        web.setWebViewClient(new WebViewClient() {
            // Company sign-in may pass through Google or Microsoft: any https page may load here, nothing else.
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return !"https".equals(r.getUrl().getScheme());
            }
        });
        web.loadUrl(start.toString());

        use.setOnClickListener(b -> {
            Uri here = Uri.parse(web.getUrl() == null ? "" : web.getUrl());
            if (!darwinbox(here)) { Toast.makeText(this, "Open a Darwinbox page first", Toast.LENGTH_SHORT).show(); return; }
            web.evaluateJavascript(GRAB, text -> {
                if (text != null && text.contains("__LOGIN__")) { Toast.makeText(this, "Log in first", Toast.LENGTH_SHORT).show(); return; }
                MsgService.prefs(this).edit().putString("dbUrl", here.toString()).apply();
                CookieManager.getInstance().flush();
                MainActivity a = MainActivity.live;
                if (a != null) a.emit("darwin", "text", text == null ? "\"\"" : text);   // text is already a JSON string
                finish();
            });
        });
    }

    @Override public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack(); else super.onBackPressed();
    }

    @Override protected void onDestroy() {
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
