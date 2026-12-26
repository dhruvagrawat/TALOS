"""
Ride memory — retrieval over fleet ride reports (the "R" in RAG), dependency-free.

Every ride TALOS completes is summarised by Core and stored by the fleet server
(services/fleet, data/fleet/reports.jsonl). This tool turns those reports into short
text "scenario cards" and retrieves the most relevant ones for a question or a
location, so that a planner, an LLM co-pilot or a human analyst can ask:

    python ml/rag/ride_memory.py "hard braking for pedestrians near 37.775,-122.419"
    python ml/rag/ride_memory.py --near 37.7749,-122.4194 --radius 300

It uses BM25 + an optional geographic filter: no GPU, no embeddings service needed.
Swap `score()` for vector search (e.g. sentence-transformers + FAISS) once the
fleet is large — the card format stays the same and can be fed to an LLM as context.
"""

from __future__ import annotations

import argparse
import json
import math
import re
from collections import Counter
from pathlib import Path

TOKEN = re.compile(r"[a-z0-9_-]+")


def cards(path: Path):
    for line in path.read_text().splitlines():
        if not line.strip():
            continue
        r = json.loads(line)
        if r.get("kind") == "ride":
            modes = ", ".join(f"{k.lower()} {v:.0f}s" for k, v in (r.get("modeTime") or {}).items())
            ev = "; ".join(f"{e.get('type')} ({(e.get('detail') or {}).get('cls', '')})" for e in r.get("events", []))
            dis = "; ".join(d.get("reason", "") for d in r.get("disengagements", []))
            text = (
                f"ride {r.get('id')} vehicle {r.get('vehicleId')} drove {r.get('distanceM', 0)} m "
                f"({r.get('engagedM', 0)} m autonomous) max {r.get('maxSpeed', 0)} m/s. modes: {modes}. "
                f"events: {ev or 'none'}. disengagements: {dis or 'none'}. sensors: "
                + ", ".join(f"{s.get('position')} {s.get('source')}" for s in r.get("sensors", []))
            )
            where = r.get("from")
            yield {"text": text, "at": where, "record": r}
            for e in r.get("events", []):
                if e.get("at"):
                    yield {
                        "text": f"event {e.get('type')} {(e.get('detail') or {}).get('cls', '')} during ride {r.get('id')}",
                        "at": e["at"],
                        "record": e,
                    }
        elif r.get("kind") == "hazard":
            yield {"text": f"hazard {r.get('type')} reported: {r.get('note', '')}", "at": r.get("at"), "record": r}


def haversine(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a["lat"], a["lon"], b["lat"], b["lon"]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 6371000 * math.asin(math.sqrt(h))


def bm25(docs, query, k1=1.4, b=0.75):
    toks = [TOKEN.findall(d["text"].lower()) for d in docs]
    avg = sum(map(len, toks)) / max(1, len(toks))
    df = Counter(t for ts in toks for t in set(ts))
    q = TOKEN.findall(query.lower())
    out = []
    for d, ts in zip(docs, toks):
        tf = Counter(ts)
        s = 0.0
        for t in q:
            if t not in tf:
                continue
            idf = math.log(1 + (len(docs) - df[t] + 0.5) / (df[t] + 0.5))
            s += idf * tf[t] * (k1 + 1) / (tf[t] + k1 * (1 - b + b * len(ts) / avg))
        out.append(s)
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("query", nargs="?", default="")
    ap.add_argument("--data", default="data/fleet/reports.jsonl")
    ap.add_argument("--near", help="lat,lon")
    ap.add_argument("--radius", type=float, default=250, help="metres")
    ap.add_argument("-k", type=int, default=5)
    a = ap.parse_args()
    path = Path(a.data)
    if not path.exists():
        raise SystemExit(f"{path} not found — run the fleet server and drive a little first")
    docs = list(cards(path))
    if a.near:
        lat, lon = map(float, a.near.split(","))
        docs = [d for d in docs if d["at"] and haversine(d["at"], {"lat": lat, "lon": lon}) <= a.radius]
    scores = bm25(docs, a.query) if a.query else [0.0] * len(docs)
    ranked = sorted(zip(scores, docs), key=lambda p: -p[0])[: a.k]
    for s, d in ranked:
        print(f"[{s:5.2f}] {d['text']}")
    if not ranked:
        print("no matching memories")


if __name__ == "__main__":
    main()
