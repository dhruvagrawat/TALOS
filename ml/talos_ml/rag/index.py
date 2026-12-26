"""A local retrieval index over the TALOS docs, code comments and drive-log summaries.

Retrieval is hybrid: BM25 (pure Python, always available) fused with dense embeddings
when an embedding backend is available, by reciprocal-rank fusion. Embedding backends,
tried in order unless one is named:

  ollama                 ``nomic-embed-text`` through a local Ollama server (http://localhost:11434)
  sentence-transformers  ``BAAI/bge-small-en-v1.5`` (≈130 MB, CPU) if the package is installed

The index is a directory with ``chunks.jsonl`` and, with embeddings, ``vectors.npy``.
Nothing leaves your machine.
"""

from __future__ import annotations

import json
import math
import os
import re
import urllib.request
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .. import REPO_ROOT

DEFAULT_INDEX = REPO_ROOT / "ml" / ".rag"
OLLAMA = os.environ.get("OLLAMA_HOST", "http://localhost:11434").rstrip("/")
TOKEN = re.compile(r"[a-z0-9]+(?:[._-][a-z0-9]+)*")
STOP = {
    "a",
    "an",
    "and",
    "are",
    "as",
    "at",
    "be",
    "by",
    "for",
    "from",
    "has",
    "have",
    "in",
    "is",
    "it",
    "its",
    "of",
    "on",
    "or",
    "that",
    "the",
    "this",
    "to",
    "was",
    "were",
    "will",
    "with",
    "you",
    "your",
    "we",
    "our",
    "not",
    "can",
    "how",
    "do",
    "does",
    "did",
    "what",
    "which",
    "when",
    "where",
    "why",
    "who",
    "whom",
    "me",
    "my",
    "mine",
    "should",
    "would",
    "could",
    "into",
    "about",
    "there",
    "their",
    "them",
    "if",
    "then",
    "than",
    "so",
    "but",
    "also",
    "any",
    "some",
    "all",
    "just",
    "get",
    "got",
    "use",
    "used",
    "using",
    "want",
    "need",
    "i",
}


SUFFIXES = (
    "ational",
    "ations",
    "ation",
    "ingly",
    "ings",
    "ing",
    "ness",
    "ments",
    "ment",
    "ities",
    "ity",
    "ies",
    "ied",
    "ers",
    "er",
    "ed",
    "es",
    "ly",
    "s",
)


def stem(t: str) -> str:
    """A light suffix stripper: 'calibrated', 'calibration', 'calibrating' → 'calibr'."""
    if len(t) <= 4 or not t.isalpha():
        return t
    for suf in SUFFIXES:
        if t.endswith(suf) and len(t) - len(suf) >= 3:
            t = t[: -len(suf)]
            # 'stopping' → 'stopp' → 'stop', but keep 'll', 'ss', 'zz' ('called' → 'call')
            if suf in ("ing", "ings", "ed", "er", "ers") and len(t) >= 4 and t[-1] == t[-2] and t[-1] not in "lsz":
                t = t[:-1]
            break
    if t.endswith("e") and len(t) > 4:
        t = t[:-1]
    if t.endswith("at") and len(t) > 6:
        t = t[:-2]
    return t


def tokenize(text: str) -> list[str]:
    return [stem(t) for t in TOKEN.findall(text.lower()) if t not in STOP and len(t) > 1]


@dataclass
class Chunk:
    id: str
    source: str
    title: str
    text: str


# ---------------------------------------------------------------------- chunking
def chunk_markdown(path: Path, root: Path = REPO_ROOT, max_chars: int = 1600) -> list[Chunk]:
    text = path.read_text(encoding="utf-8", errors="replace")
    rel = str(path.relative_to(root)) if path.is_relative_to(root) else str(path)
    doc_title = next((ln[2:].strip() for ln in text.splitlines() if ln.startswith("# ")), path.stem)
    sections, head, buf = [], doc_title, []
    in_code = False
    for line in text.splitlines():
        if line.startswith("```"):
            in_code = not in_code
        if not in_code and re.match(r"^#{2,4} ", line):
            if buf:
                sections.append((head, "\n".join(buf)))
            head, buf = line.lstrip("#").strip(), []
        else:
            buf.append(line)
    if buf:
        sections.append((head, "\n".join(buf)))
    out = []
    for i, (h, body) in enumerate(sections):
        body = body.strip()
        if len(body) < 40:
            continue
        # split long sections on paragraph boundaries
        parts, cur = [], ""
        for para in body.split("\n\n"):
            if len(cur) + len(para) > max_chars and cur:
                parts.append(cur)
                cur = ""
            cur += para + "\n\n"
        parts.append(cur)
        for j, p in enumerate(parts):
            title = f"{doc_title} › {h}" if h != doc_title else doc_title
            out.append(Chunk(id=f"{rel}#{i}.{j}", source=rel, title=title, text=p.strip()))
    return out


def chunk_code_docstrings(path: Path, root: Path = REPO_ROOT) -> list[Chunk]:
    """The leading block comment / docstring of a source file: it says what the module is for."""
    text = path.read_text(encoding="utf-8", errors="replace")
    m = re.match(r'\s*(?:#![^\n]*\n)?\s*(/\*\*.*?\*/|""".*?"""|(?://[^\n]*\n)+)', text, re.DOTALL)
    if not m or len(m.group(1)) < 120:
        return []
    body = re.sub(r"^\s*(/\*\*|\*/|\*|//|\"\"\")\s?", "", m.group(1), flags=re.MULTILINE).strip()
    rel = str(path.relative_to(root))
    return [Chunk(id=f"{rel}#doc", source=rel, title=f"Source: {rel}", text=body[:2400])]


def default_sources(root: Path = REPO_ROOT) -> list[Path]:
    md = [
        root / "README.md",
        root / "CONTRIBUTING.md",
        *sorted((root / "docs").glob("*.md")),
        root / "ml" / "README.md",
    ]
    code = []
    for pat in (
        "packages/*/src/*.js",
        "apps/web/sim/*.js",
        "apps/web/sim/osm/*.js",
        "services/*/src/*.js",
        "crates/*/src/*.rs",
        "tools/osm/*.mjs",
        "ml/talos_ml/**/*.py",
    ):
        code += sorted(root.glob(pat))
    return [p for p in md if p.exists()] + code


def drive_log_chunks(dirs: list[Path]) -> list[Chunk]:
    from ..data.tdl import DriveLog

    out = []
    for d in dirs:
        for f in sorted(Path(d).glob("**/*.zip")):
            try:
                dl = DriveLog.open(f)
            except Exception:  # noqa: BLE001, S112 - a corrupt upload must not stop indexing
                continue
            out.append(
                Chunk(
                    id=f"drive:{dl.manifest.get('id')}",
                    source=str(f),
                    title=f"Drive log {dl.manifest.get('id')}",
                    text=dl.summary_card(),
                )
            )
    return out


# ---------------------------------------------------------------------- embeddings
def _ollama_embed(texts: list[str], model: str) -> np.ndarray:
    vecs = []
    for i in range(0, len(texts), 32):
        req = urllib.request.Request(
            f"{OLLAMA}/api/embed",
            data=json.dumps({"model": model, "input": texts[i : i + 32]}).encode(),
            headers={"content-type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=120) as r:
            vecs += json.loads(r.read())["embeddings"]
    return np.asarray(vecs, dtype=np.float32)


class Embedder:
    def __init__(self, backend: str = "auto", model: str | None = None):
        self.backend, self.model, self._st = None, model, None
        order = ["ollama", "sentence-transformers"] if backend == "auto" else [backend]
        for b in order:
            if b == "none":
                return
            try:
                if b == "ollama":
                    m = model or "nomic-embed-text"
                    _ollama_embed(["ping"], m)
                    self.backend, self.model = "ollama", m
                    return
                if b == "sentence-transformers":
                    from sentence_transformers import SentenceTransformer

                    m = model or "BAAI/bge-small-en-v1.5"
                    self._st = SentenceTransformer(m, device="cpu")
                    self.backend, self.model = "sentence-transformers", m
                    return
            except Exception:  # noqa: BLE001, S112 - try the next backend
                continue

    def __call__(self, texts: list[str]) -> np.ndarray:
        if self.backend == "ollama":
            v = _ollama_embed(texts, self.model)
        elif self.backend == "sentence-transformers":
            v = np.asarray(self._st.encode(texts, batch_size=32, show_progress_bar=False), dtype=np.float32)
        else:
            raise RuntimeError("no embedding backend")
        return v / np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-9)


# ---------------------------------------------------------------------- index
class Index:
    def __init__(self, chunks: list[Chunk], vectors: np.ndarray | None = None, meta: dict | None = None):
        self.chunks = chunks
        self.vectors = vectors
        self.meta = meta or {}
        # the section title counts three times: a chunk *about* a topic beats one that mentions it
        self._docs = [tokenize(" ".join([c.title] * 3 + [c.text])) for c in chunks]
        self._df = Counter(t for d in self._docs for t in set(d))
        self._avg = sum(len(d) for d in self._docs) / max(1, len(self._docs))
        self._tf = [Counter(d) for d in self._docs]

    # -- persistence
    def save(self, d: Path = DEFAULT_INDEX) -> Path:
        d.mkdir(parents=True, exist_ok=True)
        with open(d / "chunks.jsonl", "w", encoding="utf-8") as f:
            f.writelines(json.dumps(c.__dict__, ensure_ascii=False) + "\n" for c in self.chunks)
        if self.vectors is not None:
            np.save(d / "vectors.npy", self.vectors)
        (d / "meta.json").write_text(json.dumps(self.meta, indent=2))
        return d

    @classmethod
    def load(cls, d: Path = DEFAULT_INDEX) -> Index:
        if not (d / "chunks.jsonl").exists():
            raise SystemExit(f"no index at {d}; run: talos-ml rag index")
        with open(d / "chunks.jsonl", encoding="utf-8") as f:
            chunks = [Chunk(**json.loads(line)) for line in f]
        vec = np.load(d / "vectors.npy") if (d / "vectors.npy").exists() else None
        meta = json.loads((d / "meta.json").read_text()) if (d / "meta.json").exists() else {}
        return cls(chunks, vec, meta)

    @classmethod
    def build(
        cls,
        paths: list[Path] | None = None,
        log_dirs: list[Path] | None = None,
        embed: str = "auto",
        embed_model: str | None = None,
        log=print,
    ) -> Index:
        chunks: list[Chunk] = []
        for p in paths or default_sources():
            chunks += chunk_markdown(p) if p.suffix == ".md" else chunk_code_docstrings(p)
        chunks += drive_log_chunks(log_dirs or [])
        emb = Embedder(embed, embed_model)
        vec = None
        if emb.backend:
            log(f"embedding {len(chunks)} chunks with {emb.backend}:{emb.model} …")
            vec = emb([c.title + "\n" + c.text for c in chunks])
        else:
            log("no embedding backend found (start Ollama or install sentence-transformers); using BM25 only")
        return cls(chunks, vec, {"embed_backend": emb.backend, "embed_model": emb.model, "chunks": len(chunks)})

    # -- search
    def bm25(self, query: str, k1: float = 1.4, b: float = 0.75) -> np.ndarray:
        q = tokenize(query)
        N = len(self.chunks)
        scores = np.zeros(N)
        for t in set(q):
            df = self._df.get(t)
            if not df:
                continue
            idf = math.log(1 + (N - df + 0.5) / (df + 0.5))
            for i, tf in enumerate(self._tf):
                f = tf.get(t)
                if f:
                    scores[i] += idf * f * (k1 + 1) / (f + k1 * (1 - b + b * len(self._docs[i]) / self._avg))
        return scores

    def search(self, query: str, k: int = 6) -> list[tuple[Chunk, float]]:
        bm = self.bm25(query)
        ranks = [np.argsort(-bm)]
        if self.vectors is not None and self.meta.get("embed_backend"):
            try:
                qv = Embedder(self.meta["embed_backend"], self.meta.get("embed_model"))([query])[0]
                ranks.append(np.argsort(-(self.vectors @ qv)))
            except Exception:  # noqa: BLE001, S110 - fall back to BM25 if the embedder is gone
                pass
        fused = np.zeros(len(self.chunks))
        for r in ranks:
            fused[r] += 1.0 / (60 + np.arange(len(r)))
        if len(ranks) == 1:
            fused = np.where(bm > 0, fused, 0)
        top = np.argsort(-fused)[:k]
        return [(self.chunks[i], float(fused[i])) for i in top if fused[i] > 0]
