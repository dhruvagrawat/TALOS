"""Answer questions with an open model over retrieved context.

LLM backends (local, no API keys):

  ollama   http://localhost:11434, default model ``qwen2.5:3b`` (``ollama pull qwen2.5:3b``);
           ``llama3.2:3b``, ``phi4-mini`` and ``gemma3:4b`` also work well on a laptop
  openai   any OpenAI-compatible server: llama.cpp ``llama-server``, LM Studio, vLLM —
           set ``TALOS_LLM_URL`` (e.g. http://localhost:8080/v1) and ``TALOS_LLM_MODEL``

Without a running model it prints the retrieved passages, which is often enough.
"""

from __future__ import annotations

import json
import os
import urllib.request

from .index import OLLAMA, Index

SYSTEM = (
    "You are the TALOS assistant. TALOS is an open-source camera-first autonomous driving stack. "
    "Answer using only the numbered context passages. Cite passages like [2]. If the context does not "
    "contain the answer, say so and suggest where in the repository to look. Be concise and exact about units."
)


def _post(url: str, body: dict, timeout: float = 300) -> dict:
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers={"content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read())


def build_prompt(question: str, hits) -> str:
    ctx = "\n\n".join(f"[{i + 1}] {c.title} ({c.source})\n{c.text}" for i, (c, _) in enumerate(hits))
    return f"Context:\n{ctx}\n\nQuestion: {question}"


def ask(question: str, index: Index, k: int = 6, backend: str = "auto", model: str | None = None) -> dict:
    hits = index.search(question, k=k)
    prompt = build_prompt(question, hits)
    sources = [{"n": i + 1, "title": c.title, "source": c.source} for i, (c, _) in enumerate(hits)]
    messages = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": prompt}]
    url = os.environ.get("TALOS_LLM_URL")
    errors = []
    if backend in ("auto", "openai") and url:
        try:
            r = _post(
                url.rstrip("/") + "/chat/completions",
                {
                    "model": model or os.environ.get("TALOS_LLM_MODEL", "local"),
                    "messages": messages,
                    "temperature": 0.2,
                },
            )
            return {"answer": r["choices"][0]["message"]["content"], "sources": sources, "backend": "openai"}
        except Exception as e:  # noqa: BLE001
            errors.append(f"openai-compatible server at {url}: {e}")
    if backend in ("auto", "ollama"):
        try:
            r = _post(
                f"{OLLAMA}/api/chat",
                {
                    "model": model or os.environ.get("TALOS_LLM_MODEL", "qwen2.5:3b"),
                    "messages": messages,
                    "stream": False,
                    "options": {"temperature": 0.2},
                },
            )
            return {"answer": r["message"]["content"], "sources": sources, "backend": "ollama"}
        except Exception as e:  # noqa: BLE001
            errors.append(f"ollama at {OLLAMA}: {e}")
    return {
        "answer": None,
        "sources": sources,
        "passages": [{"title": c.title, "source": c.source, "text": c.text} for c, _ in hits],
        "backend": None,
        "errors": errors,
    }
