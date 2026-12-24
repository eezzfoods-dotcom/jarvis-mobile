package com.eezz.jarvis;

import android.Manifest;
import android.app.Activity;
import android.app.SearchManager;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.view.KeyEvent;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * JARVIS for Android: shows the Jarvis web app (so it updates without reinstalling) and gives it what a
 * web app cannot have: open apps without a tap, play Spotify, skip songs, the phone's own voice and recogniser.
 */
public class MainActivity extends Activity {
    static final String HOST = "eezzfoods-dotcom.github.io";
    static final String HOME = "https://" + HOST + "/jarvis-mobile/";
    static final int REQ_PERMS = 1, REQ_GEO = 2, REQ_CAMERA = 3, REQ_FILE = 4;
    static final int BG = 0xff01070d;

    WebView web;
    android.widget.FrameLayout frame;
    WebView dbWeb;                       // reads the saved Darwinbox page out of sight, behind Jarvis
    int dbJob;
    volatile boolean trusted;            // only our own page may use the bridge
    PermissionRequest pendingPerm;
    GeolocationPermissions.Callback geoCb;
    String geoOrigin;
    ValueCallback<Uri[]> pendingFiles;
    WebChromeClient.FileChooserParams pendingParams;
    Uri photoUri;
    SpeechRecognizer sr;
    String srId;
    TextToSpeech tts;
    volatile boolean ttsReady;
    static volatile MainActivity live;   // lets the message service tell the page about new messages

    static boolean ours(Uri u) {
        return u != null && "https".equals(u.getScheme()) && HOST.equals(u.getHost())
            && u.getPath() != null && u.getPath().startsWith("/jarvis-mobile");
    }

    /** Permission requests carry only the site's origin (https://host/), no path. */
    static boolean ourOrigin(Uri u) {
        return u != null && "https".equals(u.getScheme()) && HOST.equals(u.getHost());
    }

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().getDecorView().setBackgroundColor(BG);
        web = new WebView(this);
        web.setBackgroundColor(BG);
        frame = new android.widget.FrameLayout(this);
        frame.setBackgroundColor(BG);
        frame.addView(web);
        if (Build.VERSION.SDK_INT >= 35) {   // Android 15+ draws apps edge to edge: keep the page clear of the status and nav bars
            frame.setOnApplyWindowInsetsListener((v, insets) -> {
                Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime() | WindowInsets.Type.displayCutout());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setGeolocationEnabled(true);
        s.setUserAgentString(s.getUserAgentString() + " JarvisApp/1");
        web.addJavascriptInterface(new Bridge(), "JarvisNative");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if (ours(r.getUrl())) return false;
                open(r.getUrl().toString());
                return true;
            }
            @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap icon) {
                trusted = ours(Uri.parse(url));
            }
        });
        web.setWebChromeClient(new Chrome());
        setContentView(frame);
        tts = new TextToSpeech(this, status -> {
            ttsReady = status == TextToSpeech.SUCCESS;
            if (ttsReady) emit("voices", "list", voicesJson());
        });
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String id) {}
            @Override public void onDone(String id) { emit(id, "end", null); }
            @Override public void onError(String id) { emit(id, "end", null); }
            @Override public void onStop(String id, boolean interrupted) { emit(id, "end", null); }
        });
        if (saved == null || web.restoreState(saved) == null) web.loadUrl(HOME);
    }

    @Override protected void onSaveInstanceState(Bundle out) { super.onSaveInstanceState(out); web.saveState(out); }

    @Override public void onBackPressed() {
        web.evaluateJavascript("window.__back ? window.__back() : false", v -> {
            if ("true".equals(v)) return;
            if (web.canGoBack()) web.goBack(); else moveTaskToBack(true);
        });
    }

    @Override protected void onResume() { super.onResume(); live = this; MsgService.Ringer.stop(); }   // found the phone: stop ringing

    @Override protected void onDestroy() {
        if (live == this) live = null;
        if (sr != null) sr.destroy();
        if (tts != null) tts.shutdown();
        web.destroy();
        super.onDestroy();
    }

    /** Send an event to the page: window.__native(id, type, data). */
    void emit(String id, String type, String jsonData) {
        runOnUiThread(() -> web.evaluateJavascript("window.__native && window.__native(" + JSONObject.quote(id) + ","
            + JSONObject.quote(type) + "," + (jsonData == null ? "null" : jsonData) + ")", null));
    }

    /** Open a link or an Android intent outside Jarvis. Only ordinary app/link schemes; never files or other apps' private screens. */
    boolean open(String url) {
        try {
            Uri u = Uri.parse(url);
            String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase(Locale.ROOT);
            Intent i;
            if (scheme.equals("intent")) {
                i = Intent.parseUri(url, Intent.URI_INTENT_SCHEME);
                i.setComponent(null);
                i.setSelector(null);
                try { i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); startActivity(i); return true; }
                catch (Exception e) {
                    String fb = i.getStringExtra("browser_fallback_url");
                    return fb != null && fb.startsWith("https://") && open(fb);
                }
            }
            if (!List.of("http", "https", "tel", "sms", "smsto", "mailto", "geo", "spotify", "whatsapp").contains(scheme)) return false;
            i = new Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    boolean has(String perm) { return checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED; }

    // ── what the page can ask for ───────────────────────────────────────────────
    class Bridge {
        @JavascriptInterface public String version() { return "2"; }

        // messages (needs Notification access, which only the user can turn on in Android settings)
        @JavascriptInterface public boolean msgAccess() {
            String on = android.provider.Settings.Secure.getString(getContentResolver(), "enabled_notification_listeners");
            return on != null && on.contains(getPackageName());
        }
        @JavascriptInterface public void openMsgAccess() {
            if (trusted) startActivity(new Intent(android.provider.Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        }
        @JavascriptInterface public String messages() { return trusted ? MsgService.json() : "[]"; }
        @JavascriptInterface public String reply(String to, String text) {
            return trusted ? MsgService.reply(MainActivity.this, to, text) : "not allowed";
        }
        /** readMode: unused since 2.4 (new messages are never spoken). findCode: the word that makes the phone ring (4+ letters, or empty for off). */
        @JavascriptInterface public void setPrefs(String readMode, String findCode) {
            if (!trusted) return;
            MsgService.prefs(MainActivity.this).edit().putString("readMode", readMode).putString("findCode", findCode == null ? "" : findCode.trim()).apply();
        }
        /** What the car needs to answer on its own: keys, remembered facts, home area. Stays on the phone. */
        @JavascriptInterface public void setCar(String json) {
            if (trusted) MsgService.prefs(MainActivity.this).edit().putString("car", json).apply();
        }
        /** Today's headlines for the free backup, which can't search the web. Fixed source, so the page can't fetch anything else. */
        @JavascriptInterface public void news(String id) {
            if (!trusted) return;
            new Thread(() -> emit(id, "news", JSONObject.quote(CarService.headlines()))).start();
        }
        /** Google News search for the free backup (it can't search the web itself). Fixed site, so the page can't fetch anything else. */
        @JavascriptInterface public void searchNews(String id, String q) {
            if (!trusted) return;
            new Thread(() -> emit(id, "news", JSONObject.quote(CarService.search(q)))).start();
        }
        /** Darwinbox: open the company's login inside Jarvis (DarwinActivity). domain like "acme.darwinbox.in". */
        @JavascriptInterface public boolean darwinOpen(String domain) {
            if (!trusted || domain == null) return false;
            // The one link the user gives is where Jarvis starts; it finds the other pages from there.
            Uri u = Uri.parse("https://" + domain.trim().replaceFirst("(?i)^https?://", ""));
            if (!DarwinActivity.darwinbox(u)) return false;
            DarwinActivity.savePages(MainActivity.this, java.util.Collections.singletonList(u.toString()));
            startActivity(new Intent(MainActivity.this, DarwinActivity.class).putExtra("url", u.toString()));
            return true;
        }
        @JavascriptInterface public String darwinPages() { return trusted ? new JSONArray(DarwinActivity.pages(MainActivity.this)).toString() : "[]"; }
        /** Read a page of the user's Darwinbox; emits {text, links} as JSON text, or "__LOGIN__" when logged out. */
        @JavascriptInterface public void darwinRead(String id, String url) { if (trusted) runOnUiThread(() -> readDarwin(id, url)); }
        /** Forget the page and the login (clears the in-app browser's cookies; Jarvis itself keeps its data in storage, not cookies). */
        @JavascriptInterface public void darwinForget() {
            if (!trusted) return;
            MsgService.prefs(MainActivity.this).edit().remove("dbUrl").remove("dbUrls").apply();
            android.webkit.CookieManager.getInstance().removeAllCookies(null);
        }
        // Google TV remote on the home Wi-Fi (TvRemote). Results come back as "tv" events.
        @JavascriptInterface public void tvFind(String id) { if (trusted) TvRemote.find(MainActivity.this, json -> emit(id, "tv", JSONObject.quote(json))); }
        @JavascriptInterface public void tvPair(String id, String host) {
            if (trusted) new Thread(() -> emit(id, "tv", JSONObject.quote(TvRemote.pairStart(MainActivity.this, host)))).start();
        }
        @JavascriptInterface public void tvCode(String id, String code) {
            if (trusted) new Thread(() -> emit(id, "tv", JSONObject.quote(TvRemote.pairFinish(MainActivity.this, code)))).start();
        }
        @JavascriptInterface public void tvSend(String id, String json) {
            if (trusted) new Thread(() -> emit(id, "tv", JSONObject.quote(TvRemote.command(MainActivity.this, json)))).start();
        }
        @JavascriptInterface public String tvHost() { return trusted ? TvRemote.paired(MainActivity.this) : ""; }
        @JavascriptInterface public void tvForget() { if (trusted) TvRemote.forget(MainActivity.this); }
        /** Pilot: "on" if the accessibility service is enabled. */
        @JavascriptInterface public String pilotState() { return trusted && PilotService.live != null ? (PilotService.running ? "running" : "on") : "off"; }
        @JavascriptInterface public void pilotSettings() {
            if (trusted) startActivity(new Intent(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        }
        @JavascriptInterface public void pilot(String id, String goal) {
            if (!trusted) return;
            PilotService p = PilotService.live;
            if (p == null) { emit(id, "pilot", JSONObject.quote("off|Turn on JARVIS Pilot in Accessibility settings first.")); return; }
            String key;
            try { key = new JSONObject(MsgService.prefs(MainActivity.this).getString("car", "{}")).optString("key"); } catch (Exception e) { key = ""; }
            if (key.isEmpty()) { emit(id, "pilot", JSONObject.quote("error|Add your Gemini key in ⚙ first.")); return; }
            final String k = key;
            new Thread(() -> p.run(goal, k, (type, text) -> emit(id, "pilot", JSONObject.quote(type + "|" + text)))).start();
        }
        @JavascriptInterface public void pilotStop() { PilotService.stop = true; }
        @JavascriptInterface public void testRing() { if (trusted) MsgService.Ringer.ring(MainActivity.this); }
        @JavascriptInterface public void stopRing() { MsgService.Ringer.stop(); }

        /** Ask Spotify to find and start playing something, the way Google Assistant does. */
        @JavascriptInterface public boolean playMusic(String query) {
            if (!trusted) return false;
            Intent i = new Intent(MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH)
                .setPackage("com.spotify.music")
                .putExtra(SearchManager.QUERY, query)
                .putExtra(MediaStore.EXTRA_MEDIA_FOCUS, "vnd.android.cursor.item/*")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try { startActivity(i); return true; }
            catch (Exception e) { return open("spotify:search:" + Uri.encode(query)); }
        }

        /** Next / previous / pause / play for whatever app is playing music (Spotify, YouTube Music, ...). */
        @JavascriptInterface public boolean media(String cmd) {
            if (!trusted) return false;
            int code;
            switch (cmd == null ? "" : cmd.toLowerCase(Locale.ROOT)) {
                case "next": code = KeyEvent.KEYCODE_MEDIA_NEXT; break;
                case "previous": case "back": code = KeyEvent.KEYCODE_MEDIA_PREVIOUS; break;
                case "pause": case "stop": code = KeyEvent.KEYCODE_MEDIA_PAUSE; break;
                case "play": case "resume": code = KeyEvent.KEYCODE_MEDIA_PLAY; break;
                default: return false;
            }
            AudioManager am = getSystemService(AudioManager.class);
            am.dispatchMediaKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, code));
            am.dispatchMediaKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, code));
            return true;
        }

        @JavascriptInterface public boolean open(String url) { return trusted && MainActivity.this.open(url); }

        @JavascriptInterface public void keepScreenOn(boolean on) {
            runOnUiThread(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

        // speech recognition (one phrase per start, like Chrome's)
        @JavascriptInterface public void srStart(String id, String lang) { if (trusted) runOnUiThread(() -> startRecognizer(id, lang)); }
        @JavascriptInterface public void srStop(String id) { runOnUiThread(() -> { if (sr != null && id.equals(srId)) sr.stopListening(); }); }
        @JavascriptInterface public void srAbort(String id) {
            runOnUiThread(() -> { if (sr != null && id.equals(srId)) { sr.cancel(); srId = null; emit(id, "end", null); } });
        }

        // the phone's voice
        @JavascriptInterface public String ttsVoices() { return voicesJson(); }
        @JavascriptInterface public void ttsSpeak(String id, String text, String lang, String voiceName, float rate) {
            if (!trusted || !ttsReady) { emit(id, "end", null); return; }
            Voice pick = null;
            if (voiceName != null && !voiceName.isEmpty()) for (Voice v : tts.getVoices()) if (v.getName().equals(voiceName)) pick = v;
            if (pick != null) tts.setVoice(pick);
            else if (lang != null && !lang.isEmpty()) tts.setLanguage(Locale.forLanguageTag(lang));
            tts.setSpeechRate(rate > 0 ? rate : 1f);
            tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, id);
        }
        @JavascriptInterface public void ttsStop() { if (ttsReady) tts.stop(); }
    }

    void readDarwin(String id, String url) {
        // Only pages on the user's own Darwinbox (the host of the link they gave).
        List<String> mine = DarwinActivity.pages(this);
        Uri want = Uri.parse(url == null ? "" : url);
        if (mine.isEmpty() || !DarwinActivity.darwinbox(want) || !want.getHost().equalsIgnoreCase(Uri.parse(mine.get(0)).getHost())) { emit(id, "text", JSONObject.quote("__NOURL__")); return; }
        if (dbWeb == null) {
            dbWeb = new WebView(this);
            dbWeb.getSettings().setJavaScriptEnabled(true);
            dbWeb.getSettings().setDomStorageEnabled(true);
            dbWeb.getSettings().setUserAgentString(DarwinActivity.DESKTOP);
            dbWeb.getSettings().setUseWideViewPort(true);
            dbWeb.setWebViewClient(new WebViewClient() {
                @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return !"https".equals(r.getUrl().getScheme()); }
            });
            frame.addView(dbWeb, 0, new android.widget.FrameLayout.LayoutParams(-1, -1));   // full size so the page lays out, hidden behind Jarvis
        }
        final int job = ++dbJob;
        final long t0 = System.currentTimeMillis();
        final String[] last = {null};
        final boolean[] triedList = {false};
        final Runnable[] poll = new Runnable[1];
        // The page fills in its data after loading: wait until its text stops changing (or 25 s).
        poll[0] = () -> {
            if (job != dbJob) return;
            dbWeb.evaluateJavascript(DarwinActivity.GRAB, text -> {
                if (job != dbJob) return;
                boolean login = text != null && text.contains("__LOGIN__");
                boolean settled = text != null && text.length() > 300 && text.equals(last[0]);
                // Attendance opens as a calendar without break times: switch once to its list view, which has "Break Duration".
                if (settled && !triedList[0] && url.contains("/attendance") && !text.contains("Break Duration")) {
                    triedList[0] = true;
                    last[0] = null;
                    dbWeb.evaluateJavascript(DarwinActivity.LIST_VIEW, null);
                    web.postDelayed(poll[0], 3000);
                    return;
                }
                if (login || settled || System.currentTimeMillis() - t0 > 25000) {
                    dbJob++;
                    emit(id, "text", text == null ? "\"\"" : text);
                    dbWeb.loadUrl("about:blank");
                    return;
                }
                last[0] = text;
                web.postDelayed(poll[0], 2000);
            });
        };
        dbWeb.loadUrl(url);
        web.postDelayed(poll[0], 3000);
    }

    String voicesJson() {
        JSONArray a = new JSONArray();
        try {
            if (ttsReady && tts.getVoices() != null) for (Voice v : tts.getVoices()) {
                if (v.isNetworkConnectionRequired() && v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) continue;
                a.put(new JSONObject().put("name", v.getName()).put("lang", v.getLocale().toLanguageTag()));
            }
        } catch (Exception ignored) {}
        return a.toString();
    }

    void startRecognizer(String id, String lang) {
        if (srId != null) { String old = srId; srId = null; if (sr != null) sr.cancel(); emit(old, "end", null); }
        if (!has(Manifest.permission.RECORD_AUDIO)) {
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_PERMS);
            emit(id, "error", JSONObject.quote("not-allowed")); emit(id, "end", null); return;
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            emit(id, "error", JSONObject.quote("service-not-allowed")); emit(id, "end", null); return;
        }
        if (sr == null) sr = SpeechRecognizer.createSpeechRecognizer(this);
        srId = id;
        sr.setRecognitionListener(new RecognitionListener() {
            void text(Bundle b, boolean fin) {
                ArrayList<String> r = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                if (r == null || r.isEmpty() || !id.equals(srId)) return;
                try { emit(id, "result", new JSONObject().put("text", r.get(0)).put("final", fin).toString()); } catch (Exception ignored) {}
            }
            void done() { if (id.equals(srId)) { srId = null; emit(id, "end", null); } }
            @Override public void onReadyForSpeech(Bundle p) { emit(id, "start", null); }
            @Override public void onPartialResults(Bundle b) { text(b, false); }
            @Override public void onResults(Bundle b) { text(b, true); done(); }
            @Override public void onError(int e) {
                String err = e == SpeechRecognizer.ERROR_NO_MATCH || e == SpeechRecognizer.ERROR_SPEECH_TIMEOUT ? "no-speech"
                    : e == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ? "not-allowed"
                    : e == SpeechRecognizer.ERROR_CLIENT ? "aborted" : "network";
                if (id.equals(srId)) emit(id, "error", JSONObject.quote(err));
                done();
            }
            @Override public void onBeginningOfSpeech() {}
            @Override public void onRmsChanged(float v) {}
            @Override public void onBufferReceived(byte[] b) {}
            @Override public void onEndOfSpeech() {}
            @Override public void onEvent(int t, Bundle b) {}
        });
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        sr.startListening(i);
    }

    // ── mic, camera, location and photo picking for the page ──────────────────
    class Chrome extends WebChromeClient {
        @Override public void onPermissionRequest(PermissionRequest req) {
            if (!ourOrigin(req.getOrigin())) { req.deny(); return; }
            List<String> need = new ArrayList<>();
            for (String r : req.getResources()) {
                if (r.equals(PermissionRequest.RESOURCE_AUDIO_CAPTURE) && !has(Manifest.permission.RECORD_AUDIO)) need.add(Manifest.permission.RECORD_AUDIO);
                if (r.equals(PermissionRequest.RESOURCE_VIDEO_CAPTURE) && !has(Manifest.permission.CAMERA)) need.add(Manifest.permission.CAMERA);
            }
            if (need.isEmpty()) { grantAllowed(req); return; }
            pendingPerm = req;
            requestPermissions(need.toArray(new String[0]), REQ_PERMS);
        }

        @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback cb) {
            if (!ourOrigin(Uri.parse(origin))) { cb.invoke(origin, false, false); return; }
            if (has(Manifest.permission.ACCESS_FINE_LOCATION) || has(Manifest.permission.ACCESS_COARSE_LOCATION)) { cb.invoke(origin, true, false); return; }
            geoCb = cb; geoOrigin = origin;
            requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_GEO);
        }

        @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
            if (pendingFiles != null) pendingFiles.onReceiveValue(null);
            pendingFiles = cb; pendingParams = params;
            if (!has(Manifest.permission.CAMERA)) requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA);
            else chooseFile();
            return true;
        }
    }

    void grantAllowed(PermissionRequest req) {
        List<String> ok = new ArrayList<>();
        for (String r : req.getResources()) {
            if (r.equals(PermissionRequest.RESOURCE_AUDIO_CAPTURE) && has(Manifest.permission.RECORD_AUDIO)) ok.add(r);
            if (r.equals(PermissionRequest.RESOURCE_VIDEO_CAPTURE) && has(Manifest.permission.CAMERA)) ok.add(r);
        }
        if (ok.isEmpty()) req.deny(); else req.grant(ok.toArray(new String[0]));
    }

    /** Camera (when allowed) plus the gallery; the photo is saved to Pictures/Jarvis so the camera app can write it. */
    void chooseFile() {
        Intent pick = pendingParams.createIntent();
        Intent camera = null;
        if (has(Manifest.permission.CAMERA)) {
            ContentValues cv = new ContentValues();
            cv.put(MediaStore.Images.Media.DISPLAY_NAME, "jarvis_" + System.currentTimeMillis() + ".jpg");
            cv.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
            cv.put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/Jarvis");
            photoUri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, cv);
            if (photoUri != null) camera = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, photoUri)
                .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        }
        Intent chooser;
        if (camera != null && pendingParams.isCaptureEnabled()) chooser = camera;
        else {
            chooser = Intent.createChooser(pick, "Photo");
            if (camera != null) chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{camera});
        }
        try { startActivityForResult(chooser, REQ_FILE); }
        catch (Exception e) { finishFile(null); }
    }

    void finishFile(Uri[] result) {
        if (result == null && photoUri != null) getContentResolver().delete(photoUri, null, null);
        photoUri = null;
        if (pendingFiles != null) pendingFiles.onReceiveValue(result);
        pendingFiles = null; pendingParams = null;
    }

    @Override protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req != REQ_FILE) return;
        if (res != RESULT_OK) { finishFile(null); return; }
        Uri picked = data != null ? data.getData() : null;
        if (picked != null) {
            if (photoUri != null) getContentResolver().delete(photoUri, null, null);
            photoUri = null;
            if (pendingFiles != null) pendingFiles.onReceiveValue(new Uri[]{picked});
            pendingFiles = null; pendingParams = null;
        } else {
            Uri shot = photoUri; photoUri = null;
            if (pendingFiles != null) pendingFiles.onReceiveValue(shot == null ? null : new Uri[]{shot});
            pendingFiles = null; pendingParams = null;
        }
    }

    @Override public void onRequestPermissionsResult(int req, String[] perms, int[] results) {
        if (req == REQ_PERMS && pendingPerm != null) { grantAllowed(pendingPerm); pendingPerm = null; }
        if (req == REQ_GEO && geoCb != null) {
            boolean ok = has(Manifest.permission.ACCESS_FINE_LOCATION) || has(Manifest.permission.ACCESS_COARSE_LOCATION);
            geoCb.invoke(geoOrigin, ok, false); geoCb = null;
        }
        if (req == REQ_CAMERA && pendingFiles != null) chooseFile();
    }
}
