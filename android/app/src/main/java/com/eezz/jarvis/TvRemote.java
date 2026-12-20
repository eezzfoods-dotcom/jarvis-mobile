package com.eezz.jarvis;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.DataInputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.Principal;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.security.interfaces.RSAPublicKey;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLEngine;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509ExtendedKeyManager;
import javax.net.ssl.X509TrustManager;
import javax.security.auth.x500.X500Principal;

/**
 * Jarvis as a Google TV remote, on the home Wi-Fi: no PC, no Home Assistant.
 * The phone keeps its own key in the Android keystore; pairing once (a code on the TV) makes the TV trust it.
 * After pairing Jarvis remembers the TV's own certificate and refuses any other device at that address.
 */
final class TvRemote {
    private TvRemote() {}

    private static final String ALIAS = "atvremote";  // the key manager's name for our one key
    private static final int PAIR_PORT = 6467, REMOTE_PORT = 6466;

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences("tv", Context.MODE_PRIVATE); }

    /** The paired TV's address, or "" when none. */
    static String paired(Context c) { return prefs(c).getString("host", ""); }

    // ── the phone's key and TLS ─────────────────────────────────────────────
    // A software RSA key: TLS client auth with a hardware-keystore RSA key fails in Conscrypt on real phones
    // ("RSA routines: internal error"). The private key is stored encrypted with an AES key that never leaves the keystore.
    private static final String WRAP = "jarvis-tv-wrap";
    private static PrivateKey myKey;
    private static X509Certificate myCert;

    private static javax.crypto.SecretKey wrapKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias("jarvis-tv")) ks.deleteEntry("jarvis-tv");  // the 2.6.0 hardware key, which could not do TLS
        if (!ks.containsAlias(WRAP)) {
            javax.crypto.KeyGenerator g = javax.crypto.KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            g.init(new KeyGenParameterSpec.Builder(WRAP, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
            g.generateKey();
        }
        return (javax.crypto.SecretKey) ks.getKey(WRAP, null);
    }

    private static synchronized void loadKeys(Context c) throws Exception {
        if (myKey != null) return;
        SharedPreferences p = prefs(c);
        String sealed = p.getString("key", ""), cert = p.getString("cert", "");
        java.security.cert.CertificateFactory cf = java.security.cert.CertificateFactory.getInstance("X.509");
        if (!sealed.isEmpty() && !cert.isEmpty()) {
            byte[] box = android.util.Base64.decode(sealed, android.util.Base64.NO_WRAP);
            javax.crypto.Cipher ci = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding");
            ci.init(javax.crypto.Cipher.DECRYPT_MODE, wrapKey(), new javax.crypto.spec.GCMParameterSpec(128, box, 0, 12));
            byte[] pk = ci.doFinal(box, 12, box.length - 12);
            myKey = java.security.KeyFactory.getInstance("RSA").generatePrivate(new java.security.spec.PKCS8EncodedKeySpec(pk));
            myCert = (X509Certificate) cf.generateCertificate(new java.io.ByteArrayInputStream(android.util.Base64.decode(cert, android.util.Base64.NO_WRAP)));
            return;
        }
        KeyPairGenerator g = KeyPairGenerator.getInstance("RSA");
        g.initialize(2048);
        java.security.KeyPair kp = g.generateKeyPair();
        byte[] der = TvProto.selfSignedCert(kp, System.currentTimeMillis());
        javax.crypto.Cipher ci = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding");
        ci.init(javax.crypto.Cipher.ENCRYPT_MODE, wrapKey());
        byte[] iv = ci.getIV(), enc = ci.doFinal(kp.getPrivate().getEncoded()), box = new byte[iv.length + enc.length];
        System.arraycopy(iv, 0, box, 0, iv.length);
        System.arraycopy(enc, 0, box, iv.length, enc.length);
        p.edit().putString("key", android.util.Base64.encodeToString(box, android.util.Base64.NO_WRAP))
            .putString("cert", android.util.Base64.encodeToString(der, android.util.Base64.NO_WRAP)).apply();
        myKey = kp.getPrivate();
        myCert = (X509Certificate) cf.generateCertificate(new java.io.ByteArrayInputStream(der));
    }

    /** Holds the TV certificate seen in the handshake; checked against the paired one after connecting. */
    private static final class Seen implements X509TrustManager {
        X509Certificate cert;
        // The TV's certificate is self-signed, so there is no authority to check: we pin it at pairing instead (see pin()).
        @Override public void checkServerTrusted(X509Certificate[] chain, String auth) { cert = chain.length > 0 ? chain[0] : null; }
        @Override public void checkClientTrusted(X509Certificate[] chain, String auth) { throw new UnsupportedOperationException(); }
        @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
    }

    private static SSLSocket connect(Context c, String host, int port, Seen seen) throws Exception {
        loadKeys(c);
        PrivateKey key = myKey;
        X509Certificate cert = myCert;
        X509ExtendedKeyManager km = new X509ExtendedKeyManager() {
            @Override public String chooseClientAlias(String[] t, Principal[] i, Socket s) { return ALIAS; }
            @Override public String chooseEngineClientAlias(String[] t, Principal[] i, SSLEngine e) { return ALIAS; }
            @Override public X509Certificate[] getCertificateChain(String a) { return new X509Certificate[] { cert }; }
            @Override public PrivateKey getPrivateKey(String a) { return key; }
            @Override public String[] getClientAliases(String t, Principal[] i) { return new String[] { ALIAS }; }
            @Override public String[] getServerAliases(String t, Principal[] i) { return null; }
            @Override public String chooseServerAlias(String t, Principal[] i, Socket s) { return null; }
        };
        SSLContext ctx = SSLContext.getInstance("TLS");
        ctx.init(new X509ExtendedKeyManager[] { km }, new TrustManager[] { seen }, null);
        Socket raw = new Socket();
        raw.connect(new InetSocketAddress(host, port), 4000);
        SSLSocket s = (SSLSocket) ctx.getSocketFactory().createSocket(raw, host, port, true);
        s.setSoTimeout(15_000);
        s.startHandshake();
        return s;
    }

    private static String fingerprint(X509Certificate c) throws Exception {
        StringBuilder sb = new StringBuilder();
        for (byte b : MessageDigest.getInstance("SHA-256").digest(c.getEncoded())) sb.append(String.format("%02x", b));
        return sb.toString();
    }

    // ── finding the TV ──────────────────────────────────────────────────────
    /** Look for Google TVs on the Wi-Fi for about 5 seconds; answers a JSON list of {name, host}. */
    static void find(Context c, Consumer<String> done) {
        NsdManager nsd = (NsdManager) c.getSystemService(Context.NSD_SERVICE);
        JSONArray found = new JSONArray();
        Object lock = new Object();
        NsdManager.DiscoveryListener[] holder = new NsdManager.DiscoveryListener[1];
        holder[0] = new NsdManager.DiscoveryListener() {
            @Override public void onServiceFound(NsdServiceInfo info) {
                nsd.resolveService(info, new NsdManager.ResolveListener() {
                    @Override public void onResolveFailed(NsdServiceInfo i, int err) {}
                    @Override public void onServiceResolved(NsdServiceInfo i) {
                        if (i.getHost() == null) return;
                        synchronized (lock) {
                            try { found.put(new JSONObject().put("name", i.getServiceName()).put("host", i.getHost().getHostAddress())); }
                            catch (Exception ignored) {}
                        }
                    }
                });
            }
            @Override public void onServiceLost(NsdServiceInfo info) {}
            @Override public void onDiscoveryStarted(String type) {}
            @Override public void onDiscoveryStopped(String type) {}
            @Override public void onStartDiscoveryFailed(String type, int err) {}
            @Override public void onStopDiscoveryFailed(String type, int err) {}
        };
        try { nsd.discoverServices("_androidtvremote2._tcp", NsdManager.PROTOCOL_DNS_SD, holder[0]); }
        catch (Exception e) { done.accept("[]"); return; }
        new Thread(() -> {
            try { Thread.sleep(5000); } catch (InterruptedException ignored) {}
            try { nsd.stopServiceDiscovery(holder[0]); } catch (Exception ignored) {}
            synchronized (lock) { done.accept(found.toString()); }
        }).start();
    }

    // ── pairing (once) ──────────────────────────────────────────────────────
    private static SSLSocket pairSock;
    private static X509Certificate pairTv;
    private static String pairHost;

    private static Map<Integer, List<Object>> expect(DataInputStream in, int field) throws Exception {
        Map<Integer, List<Object>> m = TvProto.parse(TvProto.read(in));
        long status = TvProto.num(m, 2, 0);
        if (status != TvProto.STATUS_OK) throw new Exception(status == 402 ? "wrong code" : "the TV refused (status " + status + ")");
        if (!m.containsKey(field)) throw new Exception("unexpected answer from the TV");
        return m;
    }

    /** Start pairing: the TV shows a 6-character code. Answers "ok" or an error. */
    static synchronized String pairStart(Context c, String host) {
        closePairing();
        try {
            if (host == null || !host.matches("[0-9a-fA-F.:]{3,45}")) return "that doesn't look like an IP address";
            Seen seen = new Seen();
            SSLSocket s = connect(c, host, PAIR_PORT, seen);
            DataInputStream in = new DataInputStream(s.getInputStream());
            OutputStream out = s.getOutputStream();
            TvProto.write(out, TvProto.pairingRequest("Jarvis"));
            expect(in, 11);
            TvProto.write(out, TvProto.pairingOptions());
            expect(in, 20);
            TvProto.write(out, TvProto.pairingConfiguration());
            expect(in, 31);
            s.setSoTimeout(120_000);  // the person reads the code off the TV
            pairSock = s; pairTv = seen.cert; pairHost = host;
            return "ok";
        } catch (Exception e) {
            closePairing();
            String m = String.valueOf(e.getMessage());
            return "couldn't reach the TV: " + (m.length() > 120 ? m.substring(0, 120) + "…" : m);
        }
    }

    /** Finish pairing with the code shown on the TV. Answers "ok" or an error. */
    static synchronized String pairFinish(Context c, String code) {
        if (pairSock == null || pairTv == null) return "start pairing again";
        try {
            loadKeys(c);
            RSAPublicKey mine = (RSAPublicKey) myCert.getPublicKey();
            byte[] secret = TvProto.secret(mine, (RSAPublicKey) pairTv.getPublicKey(), code);
            if (secret == null) return "wrong code — check the 6 characters on the TV";
            TvProto.write(pairSock.getOutputStream(), TvProto.pairingSecret(secret));
            expect(new DataInputStream(pairSock.getInputStream()), 41);
            prefs(c).edit().putString("host", pairHost).putString("pin", fingerprint(pairTv)).apply();
            Conn.close();
            return "ok";
        } catch (Exception e) {
            return "pairing failed: " + e.getMessage();
        } finally {
            closePairing();
        }
    }

    private static void closePairing() {
        try { if (pairSock != null) pairSock.close(); } catch (Exception ignored) {}
        pairSock = null; pairTv = null; pairHost = null;
    }

    static void forget(Context c) { prefs(c).edit().remove("host").remove("pin").apply(); Conn.close(); }

    // ── remote control ──────────────────────────────────────────────────────
    /** One open connection to the TV, kept while it lasts; a reader thread answers the TV's pings. */
    private static final class Conn {
        static Conn cur;
        final SSLSocket s;
        final OutputStream out;
        volatile boolean ready, known, on, dead;

        Conn(SSLSocket s) throws Exception { this.s = s; this.out = s.getOutputStream(); }

        static synchronized Conn get(Context c) throws Exception {
            if (cur != null && !cur.dead) return cur;
            String host = paired(c), pin = prefs(c).getString("pin", "");
            if (host.isEmpty()) throw new Exception("pair the TV first");
            Seen seen = new Seen();
            SSLSocket s = connect(c, host, REMOTE_PORT, seen);
            if (seen.cert == null || !fingerprint(seen.cert).equals(pin)) {
                s.close();
                throw new Exception("this isn't the TV you paired — pair again in ⚙");
            }
            s.setSoTimeout(0);
            Conn k = new Conn(s);
            new Thread(k::readLoop, "tv-remote").start();
            for (int i = 0; i < 40 && !k.ready && !k.dead; i++) Thread.sleep(100);
            if (!k.ready) { k.shut(); throw new Exception("the TV didn't answer"); }
            cur = k;
            return k;
        }

        static synchronized void close() { if (cur != null) cur.shut(); cur = null; }

        void shut() { dead = true; try { s.close(); } catch (Exception ignored) {} }

        void send(byte[] msg) throws Exception { synchronized (out) { TvProto.write(out, msg); } }

        void readLoop() {
            try {
                DataInputStream in = new DataInputStream(s.getInputStream());
                while (!dead) {
                    Map<Integer, List<Object>> m = TvProto.parse(TvProto.read(in));
                    if (m.containsKey(1)) send(TvProto.remoteConfigure());
                    else if (m.containsKey(2)) { send(TvProto.remoteSetActive()); ready = true; }
                    else if (m.containsKey(8)) send(TvProto.pingResponse(TvProto.num(TvProto.parse(TvProto.sub(m, 8)), 1, 0)));
                    else if (m.containsKey(40)) { on = TvProto.num(TvProto.parse(TvProto.sub(m, 40)), 1, 0) == 1; known = true; ready = true; }
                }
            } catch (Exception ignored) {
            } finally {
                shut();
            }
        }
    }

    /**
     * Run one command: {"key":"VOLUME_UP","times":3} | {"power":"on"|"off"} | {"app":"https://…"}.
     * The page checks commands too, but they started as model output, so they are checked again here.
     */
    static String command(Context c, String json) {
        for (int attempt = 0; attempt < 2; attempt++) {
            try {
                JSONObject j = new JSONObject(json);
                Conn k = Conn.get(c);
                if (j.has("power")) {
                    boolean want = "on".equals(j.optString("power"));
                    if (k.known && k.on == want) return want ? "the TV is already on" : "the TV is already off";
                    k.send(TvProto.key(want ? 224 : 223));  // WAKEUP / SLEEP: unlike POWER, never the opposite of what was asked
                    return "ok";
                }
                if (j.has("app")) {
                    String link = j.optString("app");
                    if (!link.matches("https://[A-Za-z0-9.-]+(/[A-Za-z0-9._~/-]*)?")) return "not an app link";
                    k.send(TvProto.appLink(link));
                    return "ok";
                }
                Integer code = TvProto.KEYS.get(j.optString("key"));
                if (code == null) return "unknown key";
                int times = Math.max(1, Math.min(10, j.optInt("times", 1)));
                for (int i = 0; i < times; i++) { k.send(TvProto.key(code)); if (times > 1) Thread.sleep(120); }
                return "ok";
            } catch (Exception e) {
                Conn.close();
                if (attempt == 1) return e.getMessage() == null ? "couldn't reach the TV" : e.getMessage();
            }
        }
        return "couldn't reach the TV";
    }
}
