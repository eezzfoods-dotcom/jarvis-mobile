"""
Hand control — drive the computer with hand gestures in front of the webcam.

    Index finger up (point)            the cursor follows your hand
    Pinch thumb and index              grab: click, or hold and move to drag
    Open palm, held a moment           maximise the window under the cursor
                                       (again: put it back to its old size)
    Fist, held a moment                minimise the window under the cursor

Stops by voice ("stop hand control"), after 10 minutes without a hand in view,
or by pushing the real mouse into a screen corner (pyautogui's fail-safe).
While Face Lock holds the computer, gestures do nothing.
"""
from __future__ import annotations

import platform
import threading
import time

import numpy as np

PLUGIN = {
    "name": "hand_control",
    "description": (
        "Start or stop controlling the computer with hand gestures seen by the "
        "webcam, like Iron Man: the hand moves the cursor, a pinch grabs and drags, "
        "an open palm maximises the window under the cursor, a fist minimises it. "
        "Use for 'start hand control', 'gesture mode', 'let me use my hands', "
        "'stop hand control'. For window commands spoken by name ('maximise "
        "Chrome') use window_control instead."
    ),
    "parameters": {
        "type": "OBJECT",
        "properties": {
            "action": {"type": "STRING", "description": "start, stop or status"},
        },
        "required": ["action"],
    },
}

IDLE_STOP_S = 600        # no hand this long → stop on its own
HOLD_S = 0.8             # open palm / fist must be held this long
COOLDOWN_S = 1.5         # between two window actions
SMOOTH = 0.35            # cursor smoothing: share of the new position per frame
ACTIVE_BOX = 0.6         # the middle 60% of the picture spans the whole screen
CONFIRM_FRAMES = 2       # a pinch must be seen (or gone) this many frames in a row

_stop = threading.Event()
_thread: threading.Thread | None = None


# ── gestures (pure geometry, tested in _self_test) ─────────────────────────
def classify(p: np.ndarray) -> str:
    """'pinch' | 'palm' | 'fist' | 'point' from 21 (x, y) hand points."""
    size = np.linalg.norm(p[9] - p[0]) or 1.0
    if np.linalg.norm(p[4] - p[8]) < 0.3 * size:
        return "pinch"
    out = [np.linalg.norm(p[tip] - p[0]) > 1.15 * np.linalg.norm(p[pip] - p[0])
           for tip, pip in ((8, 6), (12, 10), (16, 14), (20, 18))]
    if all(out):
        return "palm"
    if not any(out):
        return "fist"
    return "point"


def to_screen(p: np.ndarray, frame_w: int, frame_h: int, screen_w: int, screen_h: int):
    """The palm centre as a screen point: mirrored, the active box stretched to
    the screen, kept off the corners (they trip the fail-safe)."""
    x, y = p[9] / (frame_w, frame_h)
    m = (1 - ACTIVE_BOX) / 2
    x = 1 - np.clip((x - m) / ACTIVE_BOX, 0, 1)
    y = np.clip((y - m) / ACTIVE_BOX, 0, 1)
    return (int(np.clip(x * screen_w, 3, screen_w - 4)),
            int(np.clip(y * screen_h, 3, screen_h - 4)))


# ── window actions ─────────────────────────────────────────────────────────
def _toggle_maximise_at(x: int, y: int) -> str:
    # shortcut: Windows only; macOS/Linux would need their own window calls.
    if platform.system() != "Windows":
        return ""
    import ctypes
    from ctypes import wintypes
    user32 = ctypes.WinDLL("user32")
    user32.WindowFromPoint.restype = wintypes.HWND
    user32.WindowFromPoint.argtypes = (wintypes.POINT,)
    user32.GetAncestor.restype = wintypes.HWND
    hwnd = user32.GetAncestor(user32.WindowFromPoint(wintypes.POINT(x, y)), 2)
    if not hwnd:
        return ""
    if user32.IsZoomed(hwnd):
        user32.ShowWindow(hwnd, 9)               # SW_RESTORE
        return "restored"
    user32.ShowWindow(hwnd, 3)                   # SW_MAXIMIZE
    time.sleep(0.2)
    return "maximised" if user32.IsZoomed(hwnd) else ""


# ── the loop ───────────────────────────────────────────────────────────────
def _log(player, text: str) -> None:
    if player:
        try:
            player.write_log(f"JARVIS: {text}")
        except Exception:
            pass


def _loop(player) -> None:
    from core import cameras, inputlock, screenact
    from plugins._hands import HandTracker

    gui = screenact.pyautogui
    cam = cameras.Camera(cameras.chosen(), fast=True)
    tracker = HandTracker()
    sw, sh = gui.size()
    pos = None
    pressed = False
    streak = {"pinch": 0, "open": 0}
    held_pose, held_since, last_action = "", 0.0, 0.0
    last_hand = time.monotonic()
    why = "stopped"
    try:
        while not _stop.is_set():
            frame = cam.read()
            if frame is None:
                time.sleep(0.2)
                continue
            hand = tracker.find(frame)
            now = time.monotonic()
            if hand is None or inputlock.held():
                if pressed:
                    gui.mouseUp()
                    pressed = False
                held_pose, pos = "", None
                if now - last_hand > IDLE_STOP_S:
                    why = "no hand seen for 10 minutes, so hand control stopped"
                    break
                continue
            last_hand = now
            pose = classify(hand)

            # Cursor: smoothed, so a shaky hand gives a steady pointer.
            if pose in ("point", "pinch"):
                tx, ty = to_screen(hand, frame.shape[1], frame.shape[0], sw, sh)
                pos = (tx, ty) if pos is None else (
                    pos[0] + SMOOTH * (tx - pos[0]), pos[1] + SMOOTH * (ty - pos[1]))
                gui.moveTo(int(pos[0]), int(pos[1]), duration=0)

            # Grab: a pinch must hold (or let go) for a couple of frames.
            streak["pinch"] = streak["pinch"] + 1 if pose == "pinch" else 0
            streak["open"] = streak["open"] + 1 if pose != "pinch" else 0
            if not pressed and streak["pinch"] >= CONFIRM_FRAMES:
                gui.mouseDown()
                pressed = True
            elif pressed and streak["open"] >= CONFIRM_FRAMES:
                gui.mouseUp()
                pressed = False

            # Palm / fist: held still for a moment, then one action.
            if pose != held_pose:
                held_pose, held_since = pose, now
            elif (pose in ("palm", "fist") and now - held_since >= HOLD_S
                    and now - last_action >= COOLDOWN_S):
                x, y = gui.position()
                if pose == "palm":
                    done = _toggle_maximise_at(int(x), int(y))
                else:
                    done = "minimised" if screenact.minimize_window_at(int(x), int(y)) else ""
                _log(player, f"Gesture: {done} the window." if done
                     else f"Gesture: {pose} seen, but that window could not be changed.")
                last_action, held_since = now, now
    except Exception as e:
        why = ("the mouse hit a screen corner, so hand control stopped"
               if type(e).__name__ == "FailSafeException"
               else f"hand control stopped: {type(e).__name__}: {e}")
    finally:
        if pressed:
            try:
                gui.mouseUp()
            except Exception:
                pass
        cam.release()
        _stop.set()
        _log(player, why)


# ── the tool ───────────────────────────────────────────────────────────────
def run(parameters: dict, player=None, session_memory=None) -> str:
    global _thread
    action = str(parameters.get("action", "start")).strip().lower()
    running = _thread is not None and _thread.is_alive()
    try:
        if action == "stop":
            if not running:
                return "Hand control is not running."
            _stop.set()
            return "Hand control stopped."
        if action == "status":
            return "Hand control is on." if running else "Hand control is off."
        if running:
            return "Hand control is already on."

        from core import screenact
        from plugins import _hands
        ok, why = screenact.available()
        if not ok:
            return f"I can't control the mouse here: {why}"
        if not _hands.PALM_MODEL.exists() or not _hands.POSE_MODEL.exists():
            return "The hand models are missing from models/hands, so I can't track hands."
        _stop.clear()
        _thread = threading.Thread(target=_loop, args=(player,), name="hand_control", daemon=True)
        _thread.start()
        _log(player, "Hand control on — point to move, pinch to grab, open palm to "
                     "maximise, fist to minimise. Mouse into a corner stops it.")
        return ("Hand control is on. Point to move the cursor, pinch to grab, hold an "
                "open palm to maximise a window, or a fist to minimise it.")
    except Exception as e:
        return f"Hand control failed to start: {e}"


def _self_test() -> None:
    """Gesture geometry on hand-made skeletons: python -m plugins.hand_control"""
    def hand(curled, pinch=False):
        p = np.zeros((21, 2))
        p[9] = (0, -100)                              # middle knuckle: hand size 100
        for f, (pip, tip) in enumerate(((6, 8), (10, 12), (14, 16), (18, 20))):
            x = -30 + 20 * f
            p[pip] = (x, -130)
            p[tip] = (x, -110) if curled[f] else (x, -190)
        p[4] = p[8] + (5, 5) if pinch else (-90, -60)
        return p
    assert classify(hand([0, 0, 0, 0])) == "palm"
    assert classify(hand([1, 1, 1, 1])) == "fist"
    assert classify(hand([0, 1, 1, 1])) == "point"
    assert classify(hand([0, 0, 0, 0], pinch=True)) == "pinch"
    centre = np.zeros((21, 2)); centre[9] = (320, 240)
    assert to_screen(centre, 640, 480, 1920, 1080) == (960, 540)
    corner = np.zeros((21, 2)); corner[9] = (0, 0)
    assert to_screen(corner, 640, 480, 1920, 1080) == (1916, 3)   # mirrored, off the corner
    print("hand_control self-test passed")


if __name__ == "__main__":
    _self_test()
