from pathlib import Path

from talos_ml.rag.ask import build_prompt
from talos_ml.rag.index import Chunk, Index, chunk_markdown, stem, tokenize


def test_stemming_groups_word_forms():
    assert len({stem(w) for w in ["calibrated", "calibration", "calibrating", "calibrate"]}) == 1
    assert "the" not in tokenize("the signal")


def test_chunk_markdown(tmp_path: Path):
    md = tmp_path / "x.md"
    md.write_text(
        "# Title\n\nIntro paragraph that is long enough to be kept as a chunk of text.\n\n## Signals\n\nGreen lasts 24 seconds, amber 3 and all-red 2 in every phase of the cycle.\n"
    )
    chunks = chunk_markdown(md, root=tmp_path)
    assert [c.title for c in chunks] == ["Title", "Title › Signals"]


def test_bm25_ranks_the_right_chunk():
    idx = Index(
        [
            Chunk("a", "a.md", "Signals", "Green lasts 24 s, amber 3 s, all-red 2 s at every junction controller."),
            Chunk(
                "b", "b.md", "Calibration", "Measure the mount height of the camera; it sets the scale of distances."
            ),
            Chunk("c", "c.md", "Fleet", "Uploads are deduplicated by SHA-256 and rate limited per IP."),
        ]
    )
    assert idx.search("how is the camera calibrated", k=1)[0][0].id == "b"
    assert idx.search("how long is the amber light", k=1)[0][0].id == "a"


def test_ask_without_a_model_returns_passages(monkeypatch):
    monkeypatch.setenv("OLLAMA_HOST", "http://127.0.0.1:9")
    import importlib

    import talos_ml.rag.ask as ask_mod
    import talos_ml.rag.index as index_mod

    importlib.reload(index_mod)
    importlib.reload(ask_mod)
    idx = index_mod.Index([index_mod.Chunk("a", "a.md", "Signals", "Green lasts 24 seconds.")])
    r = ask_mod.ask("how long is green", idx, backend="ollama")
    assert r["answer"] is None and r["passages"][0]["title"] == "Signals"
    assert "[1] Signals" in build_prompt("q", idx.search("green"))


def test_docs_retrieval_quality():
    """Questions in plain English find the section that is about them, not one that only mentions them."""
    from talos_ml.rag.index import Index, stem

    assert stem("stopping") == stem("stops") == "stop" and stem("called") == "call"
    ix = Index.build(embed="none")
    cases = {
        "safety supervisor stop": "Safety",
        "how do I calibrate a dashcam": "Recording",
        "how do I deploy the website": "Deploy",
        "pure pursuit look-ahead": "pure pursuit",
    }
    for q, want in cases.items():
        top = ix.search(q, k=1)[0][0].title
        assert want.lower() in top.lower(), (q, top)
