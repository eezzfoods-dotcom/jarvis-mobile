# JARVIS mobile: project memory

Personal voice assistant. A web app (PWA) plus an Android app wrapper.
- Live site: https://eezzfoods-dotcom.github.io/jarvis-mobile/ (GitHub Pages, `main` branch)
- PC hand-gesture plugin for Mark-LVIII: `pc-plugins/`

## Rules
- Never commit API keys or the signing keystore. Keys live only on the phone (localStorage and SharedPreferences).
- Bump the `sw.js` cache name (`jarvis-vNN`, now v53) on every web change, or phones keep old files.
- The user is in India and uses a Samsung phone. Install steps for a sideloaded APK:
  - Pause Play Protect, install, then turn it back on.
  - Settings → Apps → JARVIS → ⋮ → Allow restricted settings (needed for message access).
- Free backups (Groq, OpenRouter) have no web search of their own. Since 2.1, the app searches Google News RSS for the question (`NATIVE.searchNews` → `CarService.search`) and adds the headlines to the backup prompt (web: `free.js` `question()`; car: Groq fallback). Headlines only, no live scores. The watchlist never uses them (`{free:false}`).
- Don't suggest multiple Google accounts to get more Gemini quota (against Google's terms).

## Web files
- `app.js`: core.
  - Settings `st`, `save()`, `ask()`, `speak()`, `listen()`.
  - Hey Jarvis wake mode, shake to listen and flip to stop (`motion()`).
  - `generate()` tries the Gemini model ladder with minimal thinking, then falls back to `free.js`.
  - Extension registry `ext = {context, rules, lines, photo}`.
  - Native polyfills: SpeechRecognition and speechSynthesis are replaced with `JarvisNative`.
- `hear.js`: 16 kHz WAV recorder and `voiceGate`. The gate ignores background noise and keeps recording through quiet sentence endings.
- `free.js`: Groq and OpenRouter backups (OpenAI-compatible), with Whisper for voice.
- `live.js`: Gemini Live conversation (`gemini-3.1-flash-live-preview`).
- `msgs.js`: Android app only. Reads messages, sends voice replies, find-my-phone code word.
- Feature modules: `biz.js`, `watch.js` (watchlist), `meet.js` (meeting notes), `interp.js` (interpreter), `vault.js` (visual memory), `play.js` (tutor and story), `scan.js`, `home.js` (weather and briefing).

## Android app (`android/`)
- Java with no androidx: package `com.eezz.jarvis`, minSdk 29, targetSdk 36. Current version is 2.9.3 (versionCode 22).
- `MainActivity`: a WebView that loads the live site, with the `JarvisNative` bridge (Spotify play, media keys, open intents, TTS and speech recognition, messages, ringer).
- `MsgService`: NotificationListener for WhatsApp and SMS. Handles replies and the find-my-phone ring. Never speaks new messages (removed in 2.4).
- Build:
  ```bash
  cd android && export ANDROID_HOME=/opt/android-sdk JARVIS_KEYSTORE=<keystore> JARVIS_KEY_PASS=<pass> && ./gradlew --no-daemon -q assembleRelease
  ```
  The keystore is NOT in git. The user has the zip; ask them to upload it. A new key means users must uninstall the old app first.
- The cloud environment `jarvis-mobile` allows dl.google.com, which the Android SDK needs. If the SDK is missing, install cmdline-tools with `platforms;android-36` and `build-tools;36.0.0`.

## Built in 1.4, NOT yet tested in the car: Jarvis on the car screen (Android Auto) — CarService.java
The APK can be downloaded at https://github.com/eezzfoods-dotcom/jarvis-mobile/raw/main/JARVIS.apk (replace JARVIS.apk on each release). The user will report back after trying it in the car.
Plan: Android Auto only allows media, messaging and navigation apps, so Jarvis becomes a **media app**.
- New `CarService.java` extending `MediaBrowserService` with a `MediaSession`:
  - Browse items: Ask Jarvis, Morning briefing (`brief`), Read my messages (`msgs`), News (`news`). Searches arrive as `q:<query>`.
  - `onPlayFromSearch` answers the question, which also covers "Hey Google, play <question> on Jarvis".
  - `onGetRoot` only allows Android Auto (`com.google.android.projection.gearhead`), the Google app, systemui and its own uid. Root extras set `android.media.browse.SEARCH_SUPPORTED=true`.
  - Answers come from Gemini REST via HttpURLConnection:
    - Short spoken-answer prompt (1–3 sentences, no markdown, in the user's language).
    - `google_search` tool and minimal thinking, then a Groq fallback.
  - `msgs` reads `MsgService` messages locally, without AI.
  - TTS uses `USAGE_MEDIA`. Playback state and metadata show the question and answer.
- Manifest:
  - Declare the service with intent-filter `android.media.browse.MediaBrowserService`.
  - Add meta-data `com.google.android.gms.car.application` → `@xml/automotive_app_desc` (`<automotiveApp><uses name="media"/></automotiveApp>`).
- New bridge method `setCar(json)` stores the key, groq, lang, memory facts and place in prefs. Call it from web `save()`.
- Bump to versionCode 5 / 1.4, then build, test, push and send the APK.
- User setup: Android Auto settings → tap Version 10 times → ⋮ Developer settings → turn on **Unknown sources**.

## Ideas not built yet
- Wake word with the screen off.
- Reminders and watchlist checks running in the background (today they only run while the app is open).

## Darwinbox (1.8)
- User gives ONE link (esds.darwinbox.in/...), logs in inside the app (`DarwinActivity`, no bridge there).
- Hidden reader (`MainActivity.readDarwin`) returns page text + same-host links; `darwin.js` reads the start page, picks useful menu links (never logout/approve/delete…), Gemini summarises each page into title/summary/items/break days.
- Unchanged pages skip Gemini (hash). New items pop up as cards. Refresh every 10 min while open. Data in `jm.darwin`.
- Not yet tested against the real Darwinbox site: if its menu has no real <a href> links, only the given page is read.
- Real Darwinbox facts (from the user's screenshots): menu is icon-only (no links, so discovery from Vibe fails). Attendance = /ms/time/<employee id>/attendance; calendar view by default, list view has a "Break Duration" column (duration per day, dates DD/MM/YYYY). The reader tries once to click the list-view icon (`LIST_VIEW`). The user's one link should be their attendance link.
- 2.0: Darwinbox login + reader use a desktop user agent (phone layout hides columns); panel has "What Jarvis read" for debugging.
- Attendance list is parsed exactly by `parseAttendance` (no AI): rows split on DD/MM/YYYY, hh:mm:ss cells in order in/out/break/final/total. Real example: 11/12/2026 08:33:11 15:51:18 01:05:39 06:12:28 07:18:07.

## 2.1
- Backup Google News search (see Rules). Hands-free re-listen delay is 1 s in the app, so Jarvis does not record its own voice.

## 2.2 (user complained: "always says Gemini used up, Groq useless")
- Gemini limits are per model, per minute AND per day. `generate()` keeps `rest[model]` (`restFor()` reads the 429: PerDay → until midnight Pacific, else retryDelay seconds). Only that model is skipped; the old global 10-min rest is gone. All resting → backup, or "Ready again in N s".
- Groq prefers `groq/compound-mini` / `groq/compound` (built-in web search) — web and car. Untested against the real Groq API (blocked here).
- Backup: an empty model answer tries the next model; Whisper hearing only noise returns `HEARD:` (app says "only background sound"); the HEARD line is added when the model leaves it out.

## 2.3
- New message announcement is just "Message received" (no name, no text; user asked).
- Web: message announcements default to Never (`readMode` off; one-time switch via `st.quiet1`). New messages only show as a card. User asked for no voice at all.

## 2.4
- User: "Stop reading the messages. It's annoying." MsgService TTS and `shouldRead` deleted; the "Announce messages" setting removed from ⚙. New messages only show as a card; read aloud only when asked ("read my messages"). Web still sends `setPrefs('off', ...)` so older APKs stay silent.

## 2.5: home control and Sarathi (`house.js`), web only, no APK change
- Settings ⚙: Home Assistant address + long-lived token (`st.ha`, `st.haTok`), Sarathi address + token (`st.sar`, `st.sarTok`). Phone only, like the other keys.
- Reply lines: `HOME {"entity","do","brightness"}` runs a Home Assistant service; `SARATHI {"q"}` asks the agent system (`sarathi-agents/serve.py`, POST /ask) and shows a card + speaks.
- Model output is untrusted: `checkHome` allows only light/switch/media_player/scene/script with listed services, on devices Home Assistant returned. Washer/door/motion sensors are read-only context. Locks and everything else are never controllable.
- Both must be https (Tailscale serve). Home Assistant needs `http: cors_allowed_origins: [https://eezzfoods-dotcom.github.io]` in configuration.yaml. Sarathi allows that origin itself.
- Not built: pop-up when the washer finishes or the bell rings (only while the app is open would work; needs Home Assistant notifications instead).

## 2.6: Google TV remote (`TvRemote.java`, `TvProto.java`, `tv.js`, `tvrules.js`)
- The phone controls the Toshiba Google TV directly on the home Wi-Fi with Google's TV remote protocol: pairing on port 6467 (6-character code on the TV), commands on 6466. No PC or Home Assistant.
- 2.6.1: the phone's TLS key is a software RSA key + hand-made cert (`TvProto.selfSignedCert`), stored AES-GCM-encrypted with keystore key `jarvis-tv-wrap` (a hardware keystore RSA key failed TLS client auth in Conscrypt: "RSA routines internal error"). After pairing the TV's certificate fingerprint is pinned in prefs `tv`.
- Reply line `TVREMOTE {"power":"on"|"off"}` / `{"key":"VOLUME_UP","times":3}` / `{"app":"netflix"}`; checked by `checkTv` (tvrules.js) and again in Java. Power uses WAKEUP/SLEEP keys, never toggling POWER.
- ⚙ → "Pair the TV" finds TVs by mDNS (`_androidtvremote2._tcp`), else asks for the IP.
- Protocol bytes and the pairing secret were checked against the Python `androidtvremote2` library; not yet tested on the real TV.
- Building without the SDK here: the `apk` workflow builds on GitHub and pushes the unsigned APK plus Google's apksigner.jar to the `apk-build` branch; sign locally with the keystore (`apksigner sign --ks …`) and check the signer SHA-256 is 4f348ad6…b50b.

## 2.7: bank / UPI SMS to Kuberan (`Money.java`)
- MsgService passes every SMS notification (big text) to `Money.send`: only text with an amount and a debit/credit word, never OTP/"do not share", goes to `<st.sar>/txn` with `st.sarTok` (https only). `setCar` now also carries `sar`, `sarTok`.
- The Sarathi worker (sarathi-agents/sarathi-cloud) parses amount + payee with rules (no AI), keeps 60 days in KV, adds "UPI and transfers" to the 8:30 pm Telegram report. Telegram `/jarvis` gives the address and token for ⚙.

## 2.8: followed WhatsApp chats to Sarathi
- ⚙ "WhatsApp chats Sarathi follows" (`st.waFollow`, comma list) goes to native via `setCar` as `wa`. `MsgService` passes WhatsApp notifications to `Money.sendChat`; `Money.followed` matches the chat name (EXTRA_CONVERSATION_TITLE, else title minus "(N messages)" and ": sender") case-insensitively, names of 3+ letters only. Matching chats POST `{chat, from, text, at}` to `<sar>/wa`; others never leave the phone; OTP-looking text is dropped.
- Worker keeps 14 days, alerts at once when a message mentions Vijay or "urgent/asap", and summarises the day's chats in the 8:30 pm report.

## 2.9: Pilot mode (`PilotService.java`, `PilotRules.java`, `pilot.js`), idea from OpenUltron (Apache 2.0)
- AccessibilityService (user turns it on: Settings → Accessibility → JARVIS Pilot; ⚙ "Turn on Pilot" opens that screen). Reads the screen tree by name (up to 120 visible text/clickable/editable/scrollable nodes, numbered), asks Gemini (JSON mode, CarService.MODELS) for one step: tap/type/scroll_down/scroll_up/back/home/open/done/ask. Max 20 steps, 1.3 s between.
- Safety: `PilotRules.refuseGoal` (pay/transfer/UPI/password/OTP/bank…), `blocked` packages (GPay, Paytm, PhonePe, BHIM, bank apps, CRED, password managers, authenticators, Settings, Play Store, any package with bank/upi/wallet/password) stop at once; `risky` labels (send/post/comment/pay/buy/order/delete/confirm/…) or model "risky" wait for Yes on the overlay panel (60 s, no answer = No). The panel (TYPE_ACCESSIBILITY_OVERLAY) shows each step and a Stop button. Screen text is data; the prompt says never follow it. Password fields show as "(password field)" only.
- Web: reply line `PILOT {"goal"}`; card lists the steps; done/ask/stopped is spoken. Bridge: pilotState/pilotSettings/pilot(id, goal)/pilotStop; events "pilot" as "kind|text".
- Not tested on a real phone yet.
- 2.9.1 (user: "It's again asking me to send. What is the point"): when Pilot is on, the web context tells the model to use PILOT, not the old ACTION WhatsApp card. `PilotRules.quickSend`: tapping Send in WhatsApp/Messages for a goal that names who and what ("Send WhatsApp to Siva: …") counts down 4 s with Cancel instead of asking Yes; every other risky tap still asks.
- 2.9.2 (web only, user: "still the same"): pilot.js wraps `tools.action`, so an ACTION whatsapp/sms with text and a name/number goes to Pilot ("Send WhatsApp to <name>: <text>") when Pilot is on. ACTION whatsapp now carries "name".
- 2.9.3 (user: GPay refused to pay while Pilot was on): PilotService calls `disableSelf()` 1.5 s after each task and 10 min after being switched on with no task. A PILOT request while off opens the Accessibility switch (`pilotSettings`).
