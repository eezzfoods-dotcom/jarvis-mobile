package com.eezz.jarvis;

import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaDescription;
import android.media.MediaMetadata;
import android.media.browse.MediaBrowser.MediaItem;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Bundle;
import android.os.Process;
import android.service.media.MediaBrowserService;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.DateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Jarvis on the car screen. Android Auto only shows media, messaging and maps apps,
 * so Jarvis is a "media" app whose tracks are spoken answers.
 * Voice: the mic button in Jarvis on the car screen, or "Hey Google, play <question> on Jarvis" — both arrive as onPlayFromSearch.
 */
public class CarService extends MediaBrowserService {
    static final String[] MODELS = {"gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-flash-latest"};
    static final String[] GROQ = {"groq/compound-mini", "llama-3.3-70b-versatile", "openai/gpt-oss-120b"};   // compound models search the web themselves
    static final List<String> CALLERS = Arrays.asList("com.google.android.projection.gearhead",
        "com.google.android.googlequicksearchbox", "com.google.android.carassistant", "com.android.systemui");
    static final long ACTIONS = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_STOP
        | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_PLAY_FROM_SEARCH | PlaybackState.ACTION_PLAY_FROM_MEDIA_ID;
    static final String HINT = "Tap the mic and ask your question. Or say: Hey Google, play, then your question, on Jarvis.";

    MediaSession session;
    TextToSpeech tts;
    volatile boolean ttsReady;
    volatile String pending;
    AudioManager am;
    AudioFocusRequest focus;
    final ExecutorService bg = Executors.newSingleThreadExecutor();
    final JSONArray chat = new JSONArray();   // the last few car questions and answers, so follow-ups make sense
    volatile String lastQ = "", lastA = "";
    volatile int job;                         // bumped on each new question, so a slow old answer is dropped

    @Override public void onCreate() {
        super.onCreate();
        am = getSystemService(AudioManager.class);
        AudioAttributes aa = new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();
        focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT).setAudioAttributes(aa).build();
        tts = new TextToSpeech(this, s -> {
            ttsReady = s == TextToSpeech.SUCCESS;
            String p = pending; pending = null;
            if (p != null) say(p);
        });
        tts.setAudioAttributes(aa);
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String id) {}
            @Override public void onDone(String id) { done(); }
            @Override public void onError(String id) { done(); }
        });
        session = new MediaSession(this, "Jarvis");
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlayFromSearch(String q, Bundle extras) { ask(q); }
            @Override public void onPlayFromMediaId(String id, Bundle extras) { play(id); }
            @Override public void onPlay() { if (lastA.isEmpty()) play("ask"); else { show(lastQ, lastA); say(lastA); } }
            @Override public void onPause() { quiet(); }
            @Override public void onStop() { quiet(); }
        });
        state(PlaybackState.STATE_STOPPED);
        session.setActive(true);
        setSessionToken(session.getSessionToken());
    }

    @Override public void onDestroy() {
        quiet();
        session.release();
        tts.shutdown();
        bg.shutdownNow();
        super.onDestroy();
    }

    // Only the car, Google Assistant and Jarvis itself may browse; any other app gets nothing.
    @Override public BrowserRoot onGetRoot(String pkg, int uid, Bundle hints) {
        return uid == Process.myUid() || CALLERS.contains(pkg) ? new BrowserRoot("root", null) : null;
    }

    @Override public void onLoadChildren(String parent, Result<List<MediaItem>> result) {
        List<MediaItem> list = new ArrayList<>();
        if ("root".equals(parent)) {
            list.add(item("ask", "Ask Jarvis", "Tap the mic and speak"));
            list.add(item("brief", "Morning briefing", "Weather and top news"));
            list.add(item("news", "News", "Top headlines right now"));
            list.add(item("msgs", "Read my messages", "Latest WhatsApp and SMS"));
        }
        result.sendResult(list);
    }

    static MediaItem item(String id, String title, String sub) {
        return new MediaItem(new MediaDescription.Builder().setMediaId(id).setTitle(title).setSubtitle(sub).build(), MediaItem.FLAG_PLAYABLE);
    }

    void play(String id) {
        if (id == null) id = "ask";
        switch (id) {
            case "brief": ask("Give me my morning briefing: today's weather where I am, and the 3 most important news headlines for me today."); break;
            case "news": ask("What are the 5 most important news headlines right now? One short sentence each."); break;
            case "msgs": job++; speakNow("Your messages", messages()); break;
            default: job++; speakNow("Ask Jarvis", HINT);
        }
    }

    void ask(String q) {
        if (q == null || q.trim().isEmpty()) { play("ask"); return; }
        final int my = ++job;
        show(q, "Thinking…");
        state(PlaybackState.STATE_BUFFERING);
        bg.execute(() -> {
            String a;
            try { a = answer(q); }
            catch (Exception e) { a = "Sorry, I couldn't get an answer right now. " + (e.getMessage() == null ? "" : e.getMessage()); }
            if (my != job) return;
            remember(q, a);
            speakNow(q, a);
        });
    }

    void speakNow(String title, String text) {
        lastQ = title; lastA = text;
        show(title, text);
        say(text);
    }

    void say(String text) {
        if (!ttsReady) { pending = text; return; }
        am.requestAudioFocus(focus);   // Spotify etc. pause while Jarvis talks, then carry on
        tts.setLanguage(MsgService.langOf(text));
        String t = text.length() >= TextToSpeech.getMaxSpeechInputLength() ? text.substring(0, TextToSpeech.getMaxSpeechInputLength() - 1) : text;
        state(PlaybackState.STATE_PLAYING);
        tts.speak(t, TextToSpeech.QUEUE_FLUSH, null, "car" + System.nanoTime());
    }

    void done() {
        am.abandonAudioFocusRequest(focus);
        state(PlaybackState.STATE_PAUSED);   // paused, so the car's play button repeats the answer
    }

    void quiet() {
        job++;
        pending = null;
        if (tts != null) tts.stop();
        done();
    }

    void state(int s) {
        session.setPlaybackState(new PlaybackState.Builder().setActions(ACTIONS).setState(s, 0, 1f).build());
    }

    void show(String title, String text) {
        session.setMetadata(new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, title).putString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE, title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, text).putString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE, text).build());
    }

    String messages() {
        StringBuilder b = new StringBuilder();
        synchronized (MsgService.recent) {
            List<MsgService.Msg> r = MsgService.recent;
            for (int i = r.size() - 1, n = 0; i >= 0 && n < 5; i--, n++)
                b.append(r.get(i).app).append(" from ").append(r.get(i).who).append(": ").append(r.get(i).text).append(". ");
        }
        return b.length() > 0 ? b.toString().trim()
            : "No new messages. If that's wrong, open Jarvis on your phone and allow it to see messages.";
    }

    void remember(String q, String a) {
        try {
            chat.put(new JSONObject().put("q", q).put("a", a));
            while (chat.length() > 6) chat.remove(0);
        } catch (Exception ignored) {}
    }

    // ---- the brain: Gemini first, then the free Groq backup ----

    String answer(String q) throws Exception {
        JSONObject car = new JSONObject(MsgService.prefs(this).getString("car", "{}"));
        String key = car.optString("key"), groq = car.optString("groq");
        if (key.isEmpty() && groq.isEmpty()) return "Open Jarvis on your phone, add your Gemini key in settings and press Save. Then I can answer in the car.";
        JSONArray facts = car.optJSONArray("facts");
        String sys = "You are JARVIS, the user's personal assistant, speaking to them while they drive. Your reply is read aloud in the car: "
            + "1 to 3 short sentences, no lists, no markdown, no links, no emojis. Reply in the language of the question; write Indian languages in their own script. "
            + "Today is " + DateFormat.getDateTimeInstance(DateFormat.FULL, DateFormat.SHORT).format(new Date()) + ". "
            + (car.optString("place").isEmpty() ? "" : "The user is near " + car.optString("place") + ". ")
            + (facts == null || facts.length() == 0 ? "" : "Facts about the user: " + facts.join("; ") + ". ")
            + "From the car you can only talk; if asked to send messages, call or play music, say to use the phone or Google Assistant.";
        String err = "";
        if (!key.isEmpty()) {
            try { String a = gemini(key, sys, q); if (a != null) return a; }
            catch (Exception e) { err = e.getMessage(); }
        }
        if (!groq.isEmpty()) {
            String news = headlines(), found = search(q);
            String a = groq(groq, sys + " If you have web search, use it for live information; otherwise, for live information not given below, say you can't check right now."
                + (found.isEmpty() ? "" : " Google News search results for the question, fetched just now: \n" + found)
                + (news.isEmpty() ? "" : " Live headlines fetched just now from Google News India: \n" + news), q);
            if (a != null) return a;
        }
        throw new Exception(err.isEmpty() ? "Gemini is used up for now and there is no working backup." : err);
    }

    String gemini(String key, String sys, String q) throws Exception {
        JSONArray contents = new JSONArray();
        for (int i = 0; i < chat.length(); i++) {
            contents.put(msg("user", chat.getJSONObject(i).getString("q")));
            contents.put(msg("model", chat.getJSONObject(i).getString("a")));
        }
        contents.put(msg("user", q));
        for (String m : MODELS) for (int thinkOff = 0; thinkOff < 2; thinkOff++) {
            JSONObject body = new JSONObject()
                .put("systemInstruction", new JSONObject().put("parts", new JSONArray().put(new JSONObject().put("text", sys))))
                .put("contents", contents)
                .put("tools", new JSONArray().put(new JSONObject().put("google_search", new JSONObject())));
            if (thinkOff == 0) body.put("generationConfig", new JSONObject().put("thinkingConfig", new JSONObject().put("thinkingLevel", "minimal")));
            String[] r = post("https://generativelanguage.googleapis.com/v1beta/models/" + m + ":generateContent", "x-goog-api-key", key, body);
            int code = Integer.parseInt(r[0]);
            if (code == 200) {
                JSONArray parts = new JSONObject(r[1]).getJSONArray("candidates").getJSONObject(0).getJSONObject("content").getJSONArray("parts");
                StringBuilder b = new StringBuilder();
                for (int i = 0; i < parts.length(); i++) if (!parts.getJSONObject(i).optBoolean("thought")) b.append(parts.getJSONObject(i).optString("text"));
                String a = clean(b.toString());
                if (!a.isEmpty()) return a;
                break;
            }
            if (code == 400 && thinkOff == 0 && r[1].toLowerCase(Locale.ROOT).contains("think")) continue;   // this model can't turn thinking down
            if (code == 400 && r[1].contains("API key")) throw new Exception("Your Gemini key was refused. Check it in Jarvis settings.");
            break;   // used up, busy or not found: try the next model
        }
        return null;
    }

    String groq(String key, String sys, String q) throws Exception {
        JSONArray msgs = new JSONArray().put(new JSONObject().put("role", "system").put("content", sys));
        for (int i = 0; i < chat.length(); i++) {
            msgs.put(new JSONObject().put("role", "user").put("content", chat.getJSONObject(i).getString("q")));
            msgs.put(new JSONObject().put("role", "assistant").put("content", chat.getJSONObject(i).getString("a")));
        }
        msgs.put(new JSONObject().put("role", "user").put("content", q));
        for (String m : GROQ) {
            String[] r = post("https://api.groq.com/openai/v1/chat/completions", "Authorization", "Bearer " + key,
                new JSONObject().put("model", m).put("messages", msgs).put("max_tokens", 400));
            if (!"200".equals(r[0])) continue;
            String a = clean(new JSONObject(r[1]).getJSONArray("choices").getJSONObject(0).getJSONObject("message").optString("content")
                .replaceAll("(?s)<think>.*?</think>", ""));
            if (!a.isEmpty()) return a;
        }
        return null;
    }

    /** Today's top headlines from Google News India, one per line. Needs no key; used when the backup (no web search) answers. */
    static String headlines() { return rss("https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en"); }

    /** Google News search for a question ("when is India's next match"): newest matching headlines with their dates. No key. */
    static String search(String q) {
        if (q == null || q.trim().isEmpty()) return "";
        try { return rss("https://news.google.com/rss/search?hl=en-IN&gl=IN&ceid=IN:en&q=" + java.net.URLEncoder.encode(q.trim(), "UTF-8")); }
        catch (Exception e) { return ""; }
    }

    static String rss(String url) {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(5000); c.setReadTimeout(8000);
            StringBuilder xml = new StringBuilder();
            try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
                for (String line; (line = r.readLine()) != null; ) xml.append(line).append('\n');
            }
            StringBuilder out = new StringBuilder();
            java.util.regex.Matcher m = java.util.regex.Pattern.compile("<item>.*?<title>(?:<!\\[CDATA\\[)?(.*?)(?:\\]\\]>)?</title>(?:.*?<pubDate>(.*?)</pubDate>)?", java.util.regex.Pattern.DOTALL).matcher(xml);
            for (int n = 0; n < 12 && m.find(); n++) {
                out.append("- ").append(m.group(1).replace("&amp;", "&").replace("&quot;", "\"").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">"));
                if (m.group(2) != null) out.append(" (").append(m.group(2).replaceFirst(":\\d\\d GMT$", " GMT")).append(")");
                out.append('\n');
            }
            return out.toString().trim();
        } catch (Exception e) { return ""; }
    }

    static JSONObject msg(String role, String text) throws Exception {
        return new JSONObject().put("role", role).put("parts", new JSONArray().put(new JSONObject().put("text", text)));
    }

    /** Markdown and links read badly aloud. */
    static String clean(String s) {
        return s.replaceAll("\\[([^\\]]*)\\]\\([^)]*\\)", "$1").replaceAll("https?://\\S+", "")
            .replaceAll("[*#_`>|]", "").replaceAll("\\s+", " ").trim();
    }

    static String[] post(String url, String header, String value, JSONObject body) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(10000);
        c.setReadTimeout(30000);
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/json");
        c.setRequestProperty(header, value);
        try (OutputStream o = c.getOutputStream()) { o.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
        int code = c.getResponseCode();
        InputStream in = code < 400 ? c.getInputStream() : c.getErrorStream();
        StringBuilder b = new StringBuilder();
        if (in != null) try (BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            for (String line; (line = r.readLine()) != null; ) b.append(line).append('\n');
        }
        c.disconnect();
        return new String[]{String.valueOf(code), b.toString()};
    }
}
