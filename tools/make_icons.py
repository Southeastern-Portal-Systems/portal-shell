"""Generate neutral placeholder PWA icons for the portal shell.

Standard library only. Run from the project root:

    py tools/make_icons.py

The generated icons use the shell graphite background and teal accent so a
client build starts with valid install metadata before custom brand artwork is
added.
"""

from __future__ import annotations

import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ICONS_DIR = ROOT / "shell" / "icons"

BACKGROUND = (20, 24, 29, 255)
ACCENT = (79, 184, 166, 255)
DOT = (232, 237, 243, 255)


def _chunk(tag: bytes, data: bytes) -> bytes:
    body = tag + data
    return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)


def _png(width: int, height: int, pixels: bytes) -> bytes:
    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)
        raw.extend(pixels[y * stride : (y + 1) * stride])
    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + _chunk(b"IHDR", header)
        + _chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + _chunk(b"IEND", b"")
    )


def _render(size: int, safe_scale: float = 0.78) -> bytes:
    pixels = bytearray(BACKGROUND * (size * size))
    center = (size - 1) / 2.0
    ring_outer = size * 0.34 * safe_scale
    ring_inner = size * 0.24 * safe_scale
    dot_radius = size * 0.09 * safe_scale
    for y in range(size):
        for x in range(size):
            dx = x - center
            dy = y - center
            distance = (dx * dx + dy * dy) ** 0.5
            color = BACKGROUND
            if ring_inner <= distance <= ring_outer:
                color = ACCENT
            elif distance <= dot_radius:
                color = DOT
            offset = (y * size + x) * 4
            pixels[offset : offset + 4] = bytes(color)
    return _png(size, size, bytes(pixels))


def main() -> None:
    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    outputs = {
        "icon-192.png": _render(192),
        "icon-512.png": _render(512),
        "maskable-512.png": _render(512, safe_scale=0.62),
    }
    for name, data in outputs.items():
        (ICONS_DIR / name).write_bytes(data)
        print(f"wrote {ICONS_DIR / name} ({len(data)} bytes)")


if __name__ == "__main__":
    main()
