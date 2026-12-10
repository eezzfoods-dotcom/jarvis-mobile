"""
plugins/_hands.py — find one hand in a camera frame and return its 21 points.

Runs the two MediaPipe models in models/hands/ through OpenCV's own DNN module,
on this computer only. Pre- and post-processing follow the OpenCV Model Zoo's
reference code (mp_palmdet.py, mp_handpose.py), Apache License 2.0 — see
models/hands/NOTICE.md.

    HandTracker().find(frame_bgr) -> np.ndarray (21, 2) in frame pixels, or None

Landmark numbering is MediaPipe's: 0 wrist, 1-4 thumb, 5-8 index, 9-12 middle,
13-16 ring, 17-20 pinky (the last of each finger is its tip).
"""
from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np

_MODELS = Path(__file__).resolve().parent.parent / "models" / "hands"
PALM_MODEL = _MODELS / "palm_detection_mediapipe_2023feb.onnx"
POSE_MODEL = _MODELS / "handpose_estimation_mediapipe_2023feb.onnx"


def _palm_anchors() -> np.ndarray:
    """The detector's 2016 SSD anchor centres, normalised: 24x24 cells x 2 at
    stride 8, then 12x12 cells x 6 at stride 16 (three layers merged)."""
    out = []
    for cells, per in ((24, 2), (12, 6)):
        for y in range(cells):
            for x in range(cells):
                out += [((x + 0.5) / cells, (y + 0.5) / cells)] * per
    return np.array(out, dtype=np.float32)


def _crop_square(image, box, shift, enlarge, diagonal=False):
    """Shift and enlarge a [top-left, bottom-right] box, crop it, pad to a square.
    Returns (crop, box_used, bias) where bias maps crop pixels back to image pixels."""
    wh = box[1] - box[0]
    box = box + np.array(shift) * wh
    centre, half = box.sum(axis=0) / 2, (box[1] - box[0]) * enlarge / 2
    box = np.array([centre - half, centre + half]).astype(np.int32)
    box[:, 0] = np.clip(box[:, 0], 0, image.shape[1])
    box[:, 1] = np.clip(box[:, 1], 0, image.shape[0])
    crop = image[box[0][1]:box[1][1], box[0][0]:box[1][0], :]
    side = int(np.linalg.norm(crop.shape[:2]) if diagonal else max(crop.shape[:2]))
    pad_h, pad_w = side - crop.shape[0], side - crop.shape[1]
    left, top = pad_w // 2, pad_h // 2
    crop = cv2.copyMakeBorder(crop, top, pad_h - top, left, pad_w - left,
                              cv2.BORDER_CONSTANT, None, (0, 0, 0))
    return crop, box, box[0] - [left, top]


class HandTracker:
    PALM_SIZE = 192
    POSE_SIZE = 224

    def __init__(self, palm_score: float = 0.6, hand_score: float = 0.8):
        self._palm = cv2.dnn.readNet(str(PALM_MODEL))
        self._pose = cv2.dnn.readNet(str(POSE_MODEL))
        self._anchors = _palm_anchors()
        self.palm_score, self.hand_score = palm_score, hand_score

    # ── palm ──────────────────────────────────────────────────────────────
    def _find_palm(self, rgb: np.ndarray):
        """The best palm as (box (2,2), 7 palm points (7,2)) in image pixels, or None."""
        h, w = rgb.shape[:2]
        size = self.PALM_SIZE
        ratio = min(size / h, size / w)
        rh, rw = int(h * ratio), int(w * ratio)
        left, top = (size - rw) // 2, (size - rh) // 2
        img = cv2.resize(rgb, (rw, rh))
        img = cv2.copyMakeBorder(img, top, size - rh - top, left, size - rw - left,
                                 cv2.BORDER_CONSTANT, None, (0, 0, 0))
        self._palm.setInput((img.astype(np.float32) / 255.0)[np.newaxis])
        deltas, scores = self._palm.forward(self._palm.getUnconnectedOutLayersNames())
        scores = 1 / (1 + np.exp(-scores[0, :, 0].astype(np.float64)))
        best = int(np.argmax(scores))
        if scores[best] < self.palm_score:
            return None
        d = deltas[0, best]
        scale, pad = max(h, w), np.array([left, top]) / ratio
        anchor = self._anchors[best]
        cxy, wh = d[:2] / size, d[2:4] / size
        box = np.array([cxy - wh / 2 + anchor, cxy + wh / 2 + anchor]) * scale - pad
        points = (d[4:18].reshape(7, 2) / size + anchor) * scale - pad
        return box, points

    # ── hand ──────────────────────────────────────────────────────────────
    def find(self, frame_bgr: np.ndarray):
        """21 hand points (21, 2) in frame pixels, or None when no hand is seen."""
        rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
        palm = self._find_palm(rgb)
        if palm is None:
            return None
        box, points = palm

        # Crop generously, then rotate so the hand points straight up.
        image, _, bias = _crop_square(rgb, box, (0, 0), 4, diagonal=True)
        if image.size == 0:
            return None
        points = points - bias
        base, middle = points[0], points[2]
        radians = np.pi / 2 - np.arctan2(-(middle[1] - base[1]), middle[0] - base[0])
        radians -= 2 * np.pi * np.floor((radians + np.pi) / (2 * np.pi))
        angle = float(np.rad2deg(radians))
        centre = (box - bias).sum(axis=0) / 2
        rot = cv2.getRotationMatrix2D((float(centre[0]), float(centre[1])), angle, 1.0)
        rotated = cv2.warpAffine(image, rot, (image.shape[1], image.shape[0]))
        rpoints = np.c_[points, np.ones(len(points))] @ rot.T
        rbox = np.array([rpoints.min(axis=0), rpoints.max(axis=0)])

        crop, rbox, _ = _crop_square(rotated, rbox, (0, -0.4), 3)
        if crop.size == 0:
            return None
        blob = cv2.resize(crop, (self.POSE_SIZE, self.POSE_SIZE),
                          interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
        self._pose.setInput(blob[np.newaxis])
        marks, conf, _handed, _world = self._pose.forward(self._pose.getUnconnectedOutLayersNames())
        if float(conf[0][0]) < self.hand_score:
            return None

        # Back from the 224 crop to the rotated image, then undo the rotation.
        marks = marks[0].reshape(21, 3)[:, :2]
        scale = float(max((rbox[1] - rbox[0]) / self.POSE_SIZE))
        marks = (marks - self.POSE_SIZE / 2) * scale
        marks = marks @ cv2.getRotationMatrix2D((0, 0), angle, 1.0)[:, :2]
        inv = cv2.invertAffineTransform(rot)
        centre = inv @ np.append(rbox.sum(axis=0) / 2, 1)
        return marks + centre + bias
