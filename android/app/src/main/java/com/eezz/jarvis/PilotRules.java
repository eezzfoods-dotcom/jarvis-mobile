package com.eezz.jarvis;

import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/** Pilot's safety rules, kept apart from Android so they can be tested. */
final class PilotRules {
    /** Money, banking, passwords and phone security: Pilot never works inside these apps. */
    static final List<String> BLOCKED = List.of(
        "com.google.android.apps.nbu.paisa.user", "net.one97.paytm", "com.phonepe.app", "in.org.npci.upiapp", "in.amazon.mShop.android.shopping:pay",
        "com.sbi.lotusintouch", "com.sbi.upi", "com.snapwork.hdfc", "com.csam.icici.bank.imobile", "com.axis.mobile", "com.msf.kbank.mobile",
        "com.jana", "com.kotak", "com.cred.club", "com.dreamplug.androidapp", "com.mobikwik_new", "com.freecharge.android",
        "com.x8bit.bitwarden", "com.lastpass.lpandroid", "com.google.android.apps.authenticator2", "com.azure.authenticator",
        "com.android.settings", "com.samsung.android.lool", "com.google.android.gms", "com.android.vending");

    static boolean blocked(String pkg) {
        if (pkg == null) return false;
        String p = pkg.toLowerCase(Locale.ROOT);
        for (String b : BLOCKED) if (p.equals(b) || p.startsWith(b + ".")) return true;
        return p.contains("bank") || p.contains("upi") || p.contains("wallet") || p.contains("password");
    }

    static final Pattern MONEY_GOAL = Pattern.compile("(?i)\\b(pay|payment|transfer|send money|upi|password|otp|pin|bank|card number|cvv|withdraw|invest|buy stock)\\b");
    /** Taps that send, post, spend or delete wait for the user's Yes. */
    static final Pattern RISKY = Pattern.compile("(?i)\\b(send|post|publish|comment|share|reply|pay|buy|order|place order|book|checkout|delete|remove|uninstall|confirm|submit|transfer|call|subscribe|follow|unfollow|accept|allow|sign out|log ?out)\\b");

    /** Sending a message he dictated (goal names who and what) in a chat app: short countdown with Cancel instead of a Yes. */
    static boolean quickSend(String pkg, String label, String goal) {
        return pkg != null && (pkg.startsWith("com.whatsapp") || pkg.contains("messaging") || pkg.contains("mms"))
            && label != null && label.trim().matches("(?i)send( message)?") && goal != null && goal.matches("(?is).*\\b(send|message|tell|text|whatsapp)\\b.*:.+");
    }

    static boolean refuseGoal(String goal) { return goal == null || MONEY_GOAL.matcher(goal).find(); }
    static boolean risky(String label, boolean modelSaysRisky) { return modelSaysRisky || (label != null && RISKY.matcher(label).find()); }
}
