"""Read TALOS Drive Logs (``.talos.zip``, format v1; see docs/DATA_FORMAT.md) in Python."""

from __future__ import annotations

import io
import json
import zipfile
from dataclasses import dataclass
from pathlib import Path

import numpy as np

FORMAT, VERSION = "talos-drive-log", 1


@dataclass
class DriveLog:
    manifest: dict
    records: list[dict]
    zip: zipfile.ZipFile | None = None

    @classmethod
    def open(cls, path: str | Path) -> DriveLog:
        z = zipfile.ZipFile(path)
        manifest = json.loads(z.read("manifest.json"))
        if manifest.get("format") != FORMAT:
            raise ValueError(f"{path}: not a TALOS drive log (format={manifest.get('format')!r})")
        if manifest.get("version") != VERSION:
            raise ValueError(
                f"{path}: unsupported drive-log version {manifest.get('version')} (this reader understands {VERSION})"
            )
        text = z.read("telemetry.ndjson").decode("utf-8") if "telemetry.ndjson" in z.namelist() else ""
        records = [json.loads(line) for line in text.splitlines() if line.strip()]
        records.sort(key=lambda r: r.get("t", 0))
        return cls(manifest, records, z)

    def of(self, kind: str) -> list[dict]:
        return [r for r in self.records if r.get("type") == kind]

    def table(self, kind: str, fields: list[str]) -> np.ndarray:
        """Columns ``t`` (s) + ``fields`` as a float array; missing values are NaN."""
        rows = self.of(kind)
        out = np.full((len(rows), 1 + len(fields)), np.nan)
        for i, r in enumerate(rows):
            out[i, 0] = r["t"] / 1000.0
            for j, f in enumerate(fields):
                v = r.get(f)
                if isinstance(v, (int, float)):
                    out[i, 1 + j] = v
        return out

    def frames(self, camera: str | None = None):
        """Yield (record, image bytes) for frames stored as files in the archive."""
        for r in self.of("frame"):
            if camera and r.get("camera") != camera:
                continue
            f = r.get("file")
            if f and self.zip is not None and f in self.zip.namelist():
                yield r, self.zip.read(f)

    def summary_card(self) -> str:
        """A short text description used by the retrieval index (no exact coordinates)."""
        m = self.manifest
        st = m.get("stats", {})
        met = st.get("metrics", {})
        ev = {}
        for r in self.of("event"):
            ev[r.get("kind", "?")] = ev.get(r.get("kind", "?"), 0) + 1
        region = m.get("region", {})
        parts = [
            f"Drive {m.get('id')} recorded {m.get('createdAt', '')[:10]} by {m.get('source', {}).get('kind')} ({m.get('source', {}).get('app', '')}).",
            f"Region: {region.get('city') or 'unknown city'} {region.get('country') or ''}.",
            f"Duration {met.get('content', {}).get('durationS', st.get('durationS', '?'))} s, distance {met.get('content', {}).get('distanceM', st.get('distanceM', '?'))} m.",
            f"Quality score {met.get('score', '?')} grade {met.get('grade', '?')}.",
            f"Cameras: {', '.join(c.get('id', '?') + ' ' + str(c.get('fov', '?')) + '°' for c in m.get('cameras', [])) or 'none'}.",
            f"Events: {', '.join(f'{k} ×{v}' for k, v in sorted(ev.items())) or 'none'}.",
        ]
        if m.get("notes"):
            parts.append(f"Notes: {m['notes']}")
        return " ".join(parts)


def write_minimal(path: str | Path, records: list[dict], manifest: dict | None = None) -> Path:
    """Write a small drive log (used by tests and converters)."""
    man = {
        "format": FORMAT,
        "version": VERSION,
        "id": "test-drive-0001",
        "createdAt": "2026-01-01T00:00:00Z",
        "source": {"kind": "other", "app": "talos-ml"},
        "cameras": [],
        "license": "CC-BY-4.0",
        **(manifest or {}),
    }
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("manifest.json", json.dumps(man))
        z.writestr("telemetry.ndjson", "\n".join(json.dumps(r) for r in records) + "\n")
    Path(path).write_bytes(buf.getvalue())
    return Path(path)
