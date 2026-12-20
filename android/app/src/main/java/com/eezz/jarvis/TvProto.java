package com.eezz.jarvis;

import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.interfaces.RSAPublicKey;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * The Google TV remote protocol (the one Google's own TV remote app uses), without Android classes so it can be tested on a PC.
 * Messages are small protobufs, each sent with its length as a varint in front.
 * Pairing runs on port 6467, remote control on port 6466.
 */
final class TvProto {
    private TvProto() {}

    /** A protobuf message under construction. */
    static final class Pb {
        private final ByteArrayOutputStream b = new ByteArrayOutputStream();

        private Pb varint(long v) {
            while ((v & ~0x7FL) != 0) { b.write((int) ((v & 0x7F) | 0x80)); v >>>= 7; }
            b.write((int) v);
            return this;
        }
        Pb num(int field, long v) { varint((long) field << 3); return varint(v); }
        Pb bytes(int field, byte[] d) { varint(((long) field << 3) | 2); varint(d.length); b.write(d, 0, d.length); return this; }
        Pb str(int field, String s) { return bytes(field, s.getBytes(StandardCharsets.UTF_8)); }
        Pb msg(int field, Pb m) { return bytes(field, m.out()); }
        byte[] out() { return b.toByteArray(); }
    }

    /** Field number -> values (Long for numbers, byte[] for strings and sub-messages). Unknown wire types end the parse. */
    static Map<Integer, List<Object>> parse(byte[] d) {
        Map<Integer, List<Object>> m = new HashMap<>();
        int[] p = {0};
        while (p[0] < d.length) {
            long key = readVarint(d, p);
            int field = (int) (key >>> 3), wire = (int) (key & 7);
            Object v;
            if (wire == 0) v = readVarint(d, p);
            else if (wire == 2) {
                int n = (int) readVarint(d, p);
                if (n < 0 || p[0] + n > d.length) break;
                byte[] s = new byte[n];
                System.arraycopy(d, p[0], s, 0, n);
                p[0] += n;
                v = s;
            } else if (wire == 5) { p[0] += 4; continue; }
            else if (wire == 1) { p[0] += 8; continue; }
            else break;
            m.computeIfAbsent(field, k -> new ArrayList<>()).add(v);
        }
        return m;
    }

    private static long readVarint(byte[] d, int[] p) {
        long v = 0;
        for (int shift = 0; p[0] < d.length && shift < 64; shift += 7) {
            int x = d[p[0]++] & 0xFF;
            v |= (long) (x & 0x7F) << shift;
            if ((x & 0x80) == 0) break;
        }
        return v;
    }

    static long num(Map<Integer, List<Object>> m, int field, long def) {
        List<Object> l = m.get(field);
        return l != null && l.get(0) instanceof Long ? (Long) l.get(0) : def;
    }

    static byte[] sub(Map<Integer, List<Object>> m, int field) {
        List<Object> l = m.get(field);
        return l != null && l.get(0) instanceof byte[] ? (byte[]) l.get(0) : null;
    }

    /** Send one message: its length as a varint, then the bytes. */
    static void write(OutputStream out, byte[] msg) throws IOException {
        ByteArrayOutputStream f = new ByteArrayOutputStream();
        long n = msg.length;
        while ((n & ~0x7FL) != 0) { f.write((int) ((n & 0x7F) | 0x80)); n >>>= 7; }
        f.write((int) n);
        f.write(msg);
        out.write(f.toByteArray());
        out.flush();
    }

    /** Read one message. */
    static byte[] read(DataInputStream in) throws IOException {
        long n = 0;
        for (int shift = 0; ; shift += 7) {
            int x = in.readUnsignedByte();
            n |= (long) (x & 0x7F) << shift;
            if ((x & 0x80) == 0) break;
            if (shift > 28) throw new IOException("bad length from TV");
        }
        if (n > 1 << 20) throw new IOException("message from TV too large");
        byte[] d = new byte[(int) n];
        in.readFully(d);
        return d;
    }

    // ── pairing messages (port 6467) ────────────────────────────────────────
    static final int STATUS_OK = 200;

    /** Every pairing message is wrapped with protocol version 2 and status OK. */
    static Pb outer() { return new Pb().num(1, 2).num(2, STATUS_OK); }

    private static Pb hexSixEncoding() { return new Pb().num(1, 3).num(2, 6); }  // HEXADECIMAL, 6 symbols

    static byte[] pairingRequest(String clientName) { return outer().msg(10, new Pb().str(1, "atvremote").str(2, clientName)).out(); }
    static byte[] pairingOptions() { return outer().msg(20, new Pb().msg(1, hexSixEncoding()).num(3, 1)).out(); }  // we type the code
    static byte[] pairingConfiguration() { return outer().msg(30, new Pb().msg(1, hexSixEncoding()).num(2, 1)).out(); }
    static byte[] pairingSecret(byte[] secret) { return outer().msg(40, new Pb().bytes(1, secret)).out(); }

    /** The pairing secret: SHA-256 over both keys and the last 4 code characters. Null if the code is wrong (its first byte must match). */
    static byte[] secret(RSAPublicKey client, RSAPublicKey server, String code) throws Exception {
        String c = code.trim().toUpperCase(java.util.Locale.ROOT);
        if (!c.matches("[0-9A-F]{6}")) return null;
        MessageDigest h = MessageDigest.getInstance("SHA-256");
        h.update(unsigned(client.getModulus()));
        h.update(unsigned(client.getPublicExponent()));
        h.update(unsigned(server.getModulus()));
        h.update(unsigned(server.getPublicExponent()));
        h.update(new byte[] { (byte) Integer.parseInt(c.substring(2, 4), 16), (byte) Integer.parseInt(c.substring(4, 6), 16) });
        byte[] d = h.digest();
        return (d[0] & 0xFF) == Integer.parseInt(c.substring(0, 2), 16) ? d : null;
    }

    /** A big number's bytes without the sign byte Java adds in front. */
    static byte[] unsigned(BigInteger v) {
        byte[] b = v.toByteArray();
        int i = 0;
        while (i < b.length - 1 && b[i] == 0) i++;
        byte[] o = new byte[b.length - i];
        System.arraycopy(b, i, o, 0, o.length);
        return o;
    }

    // ── remote messages (port 6466) ─────────────────────────────────────────
    static final int FEATURES = 1 | 2 | 32 | 64 | 512;  // ping, keys, power, volume, app links
    static byte[] remoteConfigure() {
        Pb info = new Pb().str(1, "Jarvis").str(2, "eezz").num(3, 1).str(4, "1").str(5, "atvremote").str(6, "1.0.0");
        return new Pb().msg(1, new Pb().num(1, FEATURES).msg(2, info)).out();
    }
    static byte[] remoteSetActive() { return new Pb().msg(2, new Pb().num(1, FEATURES)).out(); }
    static byte[] pingResponse(long val) { return new Pb().msg(9, new Pb().num(1, val)).out(); }
    static byte[] key(int keyCode) { return new Pb().msg(10, new Pb().num(1, keyCode).num(2, 3)).out(); }  // 3 = a short press
    static byte[] appLink(String link) { return new Pb().msg(90, new Pb().str(1, link)).out(); }

    /** The keys Jarvis may press (Android key codes). Anything else is refused. */
    static final Map<String, Integer> KEYS = Map.ofEntries(
        Map.entry("POWER", 26), Map.entry("VOLUME_UP", 24), Map.entry("VOLUME_DOWN", 25), Map.entry("MUTE", 164),
        Map.entry("HOME", 3), Map.entry("BACK", 4), Map.entry("PLAY_PAUSE", 85), Map.entry("PLAY", 126), Map.entry("PAUSE", 127),
        Map.entry("UP", 19), Map.entry("DOWN", 20), Map.entry("LEFT", 21), Map.entry("RIGHT", 22), Map.entry("OK", 23),
        Map.entry("NEXT", 87), Map.entry("PREVIOUS", 88), Map.entry("FAST_FORWARD", 90), Map.entry("REWIND", 89),
        Map.entry("CHANNEL_UP", 166), Map.entry("CHANNEL_DOWN", 167), Map.entry("SETTINGS", 176), Map.entry("INPUT", 178));
}
