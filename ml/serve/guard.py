"""Limits for images sent to the perception service, checked before anything is decoded.

A few hundred bytes of PNG or JPEG can declare a 60,000 x 60,000 canvas; decoding it
would need gigabytes. The dimensions are read from the file header instead.
"""

from __future__ import annotations

import os
import struct

MAX_BODY_BYTES = int(float(os.environ.get("TALOS_MAX_BODY_MB", "8")) * 2**20)
MAX_PIXELS = int(float(os.environ.get("TALOS_MAX_MEGAPIXELS", "24")) * 1e6)

# JPEG start-of-frame markers (baseline, progressive, lossless, ...); C4, C8 and CC are not frames
_SOF = {0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF}


def image_size(data: bytes) -> tuple[int, int] | None:
    """(width, height) from a PNG or JPEG header, or None if it is neither."""
    if data[:8] == b"\x89PNG\r\n\x1a\n" and len(data) >= 24 and data[12:16] == b"IHDR":
        return struct.unpack(">II", data[16:24])
    if data[:2] != b"\xff\xd8":
        return None
    i = 2
    while i + 4 <= len(data):
        if data[i] != 0xFF:
            return None
        marker = data[i + 1]
        if marker == 0xFF:  # fill byte
            i += 1
            continue
        if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7:  # markers without a length
            i += 2
            continue
        (length,) = struct.unpack(">H", data[i + 2 : i + 4])
        if marker in _SOF and i + 9 <= len(data):
            height, width = struct.unpack(">HH", data[i + 5 : i + 9])
            return width, height
        i += 2 + length
    return None


def check_image(data: bytes) -> tuple[int, str] | None:
    """None if the image may be decoded, otherwise (HTTP status, reason)."""
    if len(data) > MAX_BODY_BYTES:
        return 413, f"image larger than {MAX_BODY_BYTES // 2**20} MB"
    size = image_size(data)
    if size is None:
        return 415, "body must be a JPEG or PNG image"
    width, height = size
    if width == 0 or height == 0:
        return 415, "image has no pixels"
    if width * height > MAX_PIXELS:
        return 413, f"image is {width}x{height}: more than {MAX_PIXELS / 1e6:g} megapixels"
    return None
