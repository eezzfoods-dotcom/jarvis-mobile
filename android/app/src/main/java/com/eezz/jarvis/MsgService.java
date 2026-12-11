package com.eezz.jarvis;

import android.app.Notification;
import android.app.PendingIntent;
import android.app.RemoteInput;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.speech.tts.TextToSpeech;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Sees new WhatsApp and SMS messages (only after the user turns on Notification access for Jarvis):
 * keeps the last few so Jarvis can read them and reply, reads them aloud when wanted, and rings the phone
 * loudly when a message contains the user's "find my phone" code word.
 */
public class MsgService extends NotificationListenerService {
    static final List<String> APPS = List.of("com.whatsapp", "com.whatsapp.w4b", "com.google.android.apps.messaging",
        "com.samsung.android.messaging", "com.android.mms");

    static class Msg { String key, app, who, text; long t; Notification.Action reply; }
    static final List<Msg> recent = new ArrayList<>();          // newest last, at most 30
    static volatile boolean connected;
    TextToSpeech tts;
    volatile boolean ttsReady;

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("jarvis", MODE_PRIVATE); }

    @Override public void onListenerConnected() { connected = true; }
    @Override public void onListenerDisconnected() { connected = false; }

    @Override public void onCreate() {
        super.onCreate();
        tts = new TextToSpeech(this, s -> ttsReady = s == TextToSpeech.SUCCESS);
    }
    @Override public void onDestroy() { if (tts != null) tts.shutdown(); super.onDestroy(); }

    @Override public void onNotificationPosted(StatusBarNotification sbn) {
        if (!APPS.contains(sbn.getPackageName())) return;
        Notification n = sbn.getNotification();
        if ((n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;      // "5 new messages" summaries
        Bundle x = n.extras;
        CharSequence who = x.getCharSequence(Notification.EXTRA_TITLE), text = x.getCharSequence(Notification.EXTRA_TEXT);
        if (who == null || text == null) return;
        String w = who.toString(), t = text.toString();
        if (t.matches("(?i)\\d+ new messages?|checking for new messages|.*calling.*")) return;

        String code = prefs(this).getString("findCode", "");
        if (code.length() >= 4 && t.toLowerCase(Locale.ROOT).contains(code.toLowerCase(Locale.ROOT))) { Ringer.ring(this); return; }

        synchronized (recent) {
            for (Msg m : recent) if (m.key.equals(sbn.getKey()) && m.text.equals(t)) return;   // same notification updated, nothing new
            Msg m = new Msg();
            m.key = sbn.getKey(); m.app = sbn.getPackageName().contains("whatsapp") ? "WhatsApp" : "SMS";
            m.who = w; m.text = t; m.t = System.currentTimeMillis(); m.reply = replyAction(n);
            recent.add(m);
            while (recent.size() > 30) recent.remove(0);
        }
        MainActivity a = MainActivity.live;
        if (a != null) a.emit("msgs", "new", null);
        if (shouldRead()) say("Message from " + w + " on " + (sbn.getPackageName().contains("whatsapp") ? "WhatsApp" : "SMS") + ". " + t);
    }

    static Notification.Action replyAction(Notification n) {
        if (n.actions == null) return null;
        for (Notification.Action a : n.actions)
            if (a.getRemoteInputs() != null && a.getRemoteInputs().length > 0) return a;
        return null;
    }

    /** "off", "auto" (only with the car, Bluetooth or wired earphones) or "always". */
    boolean shouldRead() {
        String mode = prefs(this).getString("readMode", "auto");
        if (mode.equals("always")) return true;
        if (!mode.equals("auto")) return false;
        for (AudioDeviceInfo d : getSystemService(AudioManager.class).getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            int t = d.getType();
            if (t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES || t == AudioDeviceInfo.TYPE_WIRED_HEADSET
                || t == AudioDeviceInfo.TYPE_USB_HEADSET || t == AudioDeviceInfo.TYPE_BLE_HEADSET) return true;
        }
        return false;
    }

    void say(String text) {
        if (!ttsReady) return;
        tts.setLanguage(langOf(text));
        tts.speak(text, TextToSpeech.QUEUE_ADD, null, "msg" + System.nanoTime());
    }

    /** Pick the voice by the script the text is written in. */
    static Locale langOf(String text) {
        return Locale.forLanguageTag(text.matches("(?s).*[\\u0B80-\\u0BFF].*") ? "ta-IN" : text.matches("(?s).*[\\u0900-\\u097F].*") ? "hi-IN" : "en-IN");
    }

    static String json() {
        JSONArray a = new JSONArray();
        synchronized (recent) {
            for (Msg m : recent) try {
                a.put(new JSONObject().put("app", m.app).put("who", m.who).put("text", m.text).put("t", m.t).put("canReply", m.reply != null));
            } catch (Exception ignored) {}
        }
        return a.toString();
    }

    /** Reply through the message's own notification, the way Android Auto and smartwatches do. */
    static String reply(Context c, String to, String text) {
        Msg best = null;
        String want = to == null ? "" : to.toLowerCase(Locale.ROOT).trim();
        synchronized (recent) {
            for (Msg m : recent) if (m.reply != null && !want.isEmpty() && m.who.toLowerCase(Locale.ROOT).contains(want)) best = m;   // newest match wins
        }
        if (best == null) return "no recent message from " + to + " that can be answered";
        try {
            Intent fill = new Intent();
            Bundle b = new Bundle();
            for (RemoteInput in : best.reply.getRemoteInputs()) b.putCharSequence(in.getResultKey(), text);
            RemoteInput.addResultsToIntent(best.reply.getRemoteInputs(), fill, b);
            best.reply.actionIntent.send(c, 0, fill);
            return "sent to " + best.who;
        } catch (PendingIntent.CanceledException e) {
            return "that message can no longer be answered from here";
        }
    }

    /** Loud alarm sound, even on silent, for 45 seconds or until Jarvis is opened. */
    static class Ringer {
        static MediaPlayer player;
        static final Handler main = new Handler(Looper.getMainLooper());
        static synchronized void ring(Context c) {
            if (player != null) return;
            AudioManager am = c.getSystemService(AudioManager.class);
            am.setStreamVolume(AudioManager.STREAM_ALARM, am.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0);
            try {
                MediaPlayer p = new MediaPlayer();
                p.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
                p.setDataSource(c, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM) != null
                    ? RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM) : RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE));
                p.setLooping(true);
                p.prepare(); p.start();
                player = p;
                main.postDelayed(Ringer::stop, 45_000);
            } catch (Exception ignored) {}
        }
        static synchronized void stop() {
            if (player == null) return;
            try { player.stop(); } catch (Exception ignored) {}
            player.release(); player = null;
        }
    }
}
