package com.eezz.jarvis;

import android.content.Context;
import android.net.Uri;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/** Bank and UPI SMS (GPay, transfers) go to the user's own Sarathi (/txn) so Kuberan can track money. No AI on the way;
 *  OTPs and anything without an amount and a debit/credit word never leave the phone. */
final class Money {
    static boolean isTxn(String t) {
        if (isOtp(t)) return false;
        return t.matches("(?is).*(rs\\.?|inr|\u20b9)\\s?[\\d,]+.*") &&
               t.matches("(?is).*\\b(debited|sent|paid|spent|withdrawn|transferred|credited|received|deposited)\\b.*");
    }

    /** "TTFOWA Committee (3 messages): Ravi" -> chat "TTFOWA Committee", sender "Ravi"; null if the chat isn't followed. */
    static String[] followed(String follow, String chatTitle, String title) {
        String chat = chatTitle.replaceAll("\\s*\\(\\d+ (new )?messages?\\)", "").replaceAll(":.*$", "").trim();
        String sender = title.contains(":") ? title.substring(title.indexOf(':') + 1).trim() : (chat.equals(title) ? chat : title);
        for (String f : follow.split(",")) {
            String n = f.trim().toLowerCase();
            if (n.length() >= 3 && chat.toLowerCase().contains(n)) return new String[] { chat, sender };
        }
        return null;
    }

    static void sendChat(Context c, String chatTitle, String title, String text, long at) {
        try {
            JSONObject car = new JSONObject(MsgService.prefs(c).getString("car", "{}"));
            String[] cs = followed(car.optString("wa"), chatTitle, title);
            if (cs == null || isOtp(text)) return;
            post(c, "/wa", new JSONObject().put("chat", cs[0]).put("from", cs[1]).put("text", text).put("at", at).toString());
        } catch (Exception ignored) { }
    }

    static boolean isOtp(String t) { return t.matches("(?is).*\\b(otp|one.?time password|do not share|verification code)\\b.*"); }

    static void send(Context c, String from, String text, long at) {
        if (!isTxn(text)) return;
        try { post(c, "/txn", new JSONObject().put("from", from).put("text", text).put("at", at).toString()); } catch (Exception ignored) { }
    }

    static void post(Context c, String path, String body) throws Exception {
        JSONObject car = new JSONObject(MsgService.prefs(c).getString("car", "{}"));
        String sar = car.optString("sar").trim().replaceAll("/+$", ""), tok = car.optString("sarTok");
        if (sar.isEmpty() || tok.isEmpty() || !"https".equals(Uri.parse(sar).getScheme())) return;  // only to the user's own https Sarathi
        new Thread(() -> {
            try {
                HttpURLConnection h = (HttpURLConnection) new URL(sar + path).openConnection();
                h.setRequestMethod("POST"); h.setDoOutput(true); h.setConnectTimeout(10000); h.setReadTimeout(10000);
                h.setRequestProperty("Authorization", "Bearer " + tok);
                h.setRequestProperty("Content-Type", "application/json");
                try (OutputStream o = h.getOutputStream()) { o.write(body.getBytes(StandardCharsets.UTF_8)); }
                h.getResponseCode(); h.disconnect();
            } catch (Exception ignored) { }   // shortcut: a message that fails to send (no network) is not retried
        }).start();
    }
}
