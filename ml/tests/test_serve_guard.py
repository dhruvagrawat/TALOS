import struct
import sys
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "serve"))
from guard import MAX_PIXELS, check_image, image_size


def png(width: int, height: int) -> bytes:
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    chunk = b"IHDR" + ihdr
    return b"\x89PNG\r\n\x1a\n" + struct.pack(">I", len(ihdr)) + chunk + struct.pack(">I", zlib.crc32(chunk))


def jpeg(width: int, height: int) -> bytes:
    app0 = b"\xff\xe0" + struct.pack(">H", 16) + b"JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00"
    sof = b"\xff\xc0" + struct.pack(">HBHHB", 11, 8, height, width, 1) + b"\x01\x11\x00"
    return b"\xff\xd8" + app0 + sof + b"\xff\xd9"


def test_reads_dimensions_from_headers():
    assert image_size(png(640, 480)) == (640, 480)
    assert image_size(jpeg(1280, 720)) == (1280, 720)
    assert image_size(b"GIF89a....") is None


def test_normal_camera_frames_pass():
    assert check_image(png(1920, 1080)) is None
    assert check_image(jpeg(1280, 720)) is None


def test_decompression_bomb_is_refused_before_decoding():
    status, reason = check_image(png(60000, 60000))
    assert status == 413 and "megapixels" in reason
    assert 60000 * 60000 > MAX_PIXELS


def test_not_an_image_and_oversized_bodies():
    assert check_image(b"hello")[0] == 415
    assert check_image(png(0, 10))[0] == 415
    assert check_image(b"\xff\xd8" + b"\x00" * (9 * 2**20))[0] == 413
