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
        if (t.matches("(?is).*\\b(otp|one.?time password|do not share|verification code)\\b.*")) return false;
        return t.matches("(?is).*(rs\\.?|inr|\u20b9)\\s?[\\d,]+.*") &&
               t.matches("(?is).*\\b(debited|sent|paid|spent|withdrawn|transferred|credited|received|deposited)\\b.*");
    }

    static void send(Context c, String from, String text, long at) {
        if (!isTxn(text)) return;
        try {
            JSONObject car = new JSONObject(MsgService.prefs(c).getString("car", "{}"));
            String sar = car.optString("sar").trim().replaceAll("/+$", ""), tok = car.optString("sarTok");
            if (sar.isEmpty() || tok.isEmpty() || !"https".equals(Uri.parse(sar).getScheme())) return;  // only to the user's own https Sarathi
            String body = new JSONObject().put("from", from).put("text", text).put("at", at).toString();
            new Thread(() -> {
                try {
                    HttpURLConnection h = (HttpURLConnection) new URL(sar + "/txn").openConnection();
                    h.setRequestMethod("POST"); h.setDoOutput(true); h.setConnectTimeout(10000); h.setReadTimeout(10000);
                    h.setRequestProperty("Authorization", "Bearer " + tok);
                    h.setRequestProperty("Content-Type", "application/json");
                    try (OutputStream o = h.getOutputStream()) { o.write(body.getBytes(StandardCharsets.UTF_8)); }
                    h.getResponseCode(); h.disconnect();
                } catch (Exception ignored) { }   // shortcut: an SMS that fails to send (no network) is not retried
            }).start();
        } catch (Exception ignored) { }
    }
}
