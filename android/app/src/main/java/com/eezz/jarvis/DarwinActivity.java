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
    static final String GRAB = "(function(){if(document.querySelector('input[type=password]'))return '__LOGIN__';"
        + "var h=location.host,seen={},links=[];document.querySelectorAll('a[href]').forEach(function(a){"
        + "if(a.host===h&&!seen[a.href]&&links.length<300){seen[a.href]=1;links.push([a.href,(a.innerText||a.title||'').trim().slice(0,60)]);}});"
        + "return JSON.stringify({text:(document.body?document.body.innerText:'').slice(0,20000),links:links});})()";

    /**
     * Clicks the attendance page's "list view" switch: a small icon-only control whose tooltip or label says list or table.
     * Never anything with text on it (Request, Apply…), so it can't change anything in the account.
     * shortcut: guessed from how such switches are usually labelled; if Darwinbox labels it differently, the calendar stays.
     */
    static final String LIST_VIEW = "(function(){var els=document.querySelectorAll('button,[role=button],[mattooltip],[title],[aria-label],[ng-reflect-message]');"
        + "for(var i=0;i<els.length;i++){var e=els[i],l=[e.getAttribute('mattooltip'),e.getAttribute('title'),e.getAttribute('aria-label'),e.getAttribute('ng-reflect-message')].join(' ');"
        + "if(/list|table/i.test(l)&&!/request|apply|delete|remove|approve|reject|cancel|submit/i.test(l)&&!(e.innerText||'').trim()){e.click();return 'clicked';}}return 'none';})()";

    /** Darwinbox's phone layout drops table columns such as "Break Duration": ask for the computer layout, in both the login screen and the reader (same browser, same session). */
    static final String DESKTOP = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    /** Only Darwinbox's own sites. shortcut: companies on a custom domain aren't covered; add theirs here if needed. */
    static boolean darwinbox(Uri u) {
        return u != null && "https".equals(u.getScheme()) && u.getHost() != null
            && u.getHost().toLowerCase(java.util.Locale.ROOT).matches("([a-z0-9-]+\\.)+darwinbox\\.(in|com)");
    }

    WebView web;

    /** The Darwinbox pages Jarvis rereads (newest last). The first version kept one page under "dbUrl". */
    static java.util.List<String> pages(android.content.Context c) {
        java.util.List<String> out = new java.util.ArrayList<>();
        try {
            org.json.JSONArray a = new org.json.JSONArray(MsgService.prefs(c).getString("dbUrls", "[]"));
            for (int i = 0; i < a.length(); i++) out.add(a.getString(i));
        } catch (Exception ignored) {}
        String old = MsgService.prefs(c).getString("dbUrl", "");
        if (!old.isEmpty() && !out.contains(old)) out.add(0, old);
        return out;
    }
    static void savePages(android.content.Context c, java.util.List<String> list) {
        MsgService.prefs(c).edit().remove("dbUrl").putString("dbUrls", new org.json.JSONArray(list).toString()).apply();
    }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        Uri start = Uri.parse(getIntent().getStringExtra("url"));
        if (!darwinbox(start)) { finish(); return; }

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setBackgroundColor(0xFF05080D);
        TextView hint = new TextView(this);
        hint.setText("Log in to Darwinbox as usual, then tap the button. Jarvis finds and reads your pages by itself.");
        hint.setTextColor(0xFFCFEFFF);
        hint.setPadding(24, 16, 24, 8);
        Button use = new Button(this);
        use.setText("✓ Done: I'm logged in");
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
        s.setUserAgentString(DESKTOP);
        s.setUseWideViewPort(true);        // computer layout, zoomed to fit; pinch to zoom
        s.setLoadWithOverviewMode(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        CookieManager.getInstance().setAcceptCookie(true);
        web.setWebViewClient(new WebViewClient() {
            // Company sign-in may pass through Google or Microsoft: any https page may load here, nothing else.
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return !"https".equals(r.getUrl().getScheme());
            }
        });
        web.loadUrl(start.toString());

        use.setOnClickListener(b -> web.evaluateJavascript(GRAB, text -> {
            if (text == null || text.contains("__LOGIN__")) { Toast.makeText(this, "Log in first", Toast.LENGTH_SHORT).show(); return; }
            CookieManager.getInstance().flush();
            MainActivity a = MainActivity.live;
            if (a != null) a.emit("darwin", "login", null);
            finish();
        }));
    }

    @Override public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack(); else super.onBackPressed();
    }

    @Override protected void onDestroy() {
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
