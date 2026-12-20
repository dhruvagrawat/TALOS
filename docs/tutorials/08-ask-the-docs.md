# Tutorial 8: Ask the docs with a local model (RAG)

> **Time:** 15 minutes · **You need:** the Python package from [tutorial 7](07-train-a-policy.md) (`npm run setup -- --ml` is enough) and, for written answers, [Ollama](https://ollama.com) or any OpenAI-compatible server · **You'll learn:** how retrieval-augmented generation works here, and how to search your own drives.

`talos-ml rag` is a local assistant. It indexes the documentation, the code's docstrings and, optionally, your drive logs. For each question it retrieves the most relevant passages and asks an **open model running on your machine** to answer from them, citing its sources. Nothing leaves your computer, and no API key is needed.

```
question ─► retrieve (BM25 + optional embeddings, fused by rank) ─► top passages ─► local model ─► answer [1][2] + sources
```

## 1. Build the index

```bash
source ml/.venv/bin/activate
cd ml
talos-ml rag index
# no embedding backend found (start Ollama or install sentence-transformers); using BM25 only
# 228 chunks → ml/.rag (embeddings: none, BM25 only)
```

Docs are split by heading into chunks of about 1,600 characters, each titled with its heading path (for example "Safety › The supervisor is a separate layer").

## 2. Search, with no model at all

```bash
talos-ml rag search "safety supervisor stop"
talos-ml rag search "how do I calibrate a dashcam"
```

```
0.0164  Safety › The supervisor is a separate layer  (docs/SAFETY.md)
…
```

BM25 is keyword search done well: rare words count more, and a section's title counts three times, so a section *about* a topic beats one that merely mentions it. It needs nothing installed and is often enough.

## 3. Add a local model for answers

Install [Ollama](https://ollama.com/download), then:

```bash
ollama pull qwen2.5:3b            # ~2 GB, runs on a laptop CPU; llama3.2:3b, phi4-mini, gemma3:4b also work
ollama pull nomic-embed-text      # optional: embeddings for semantic search
talos-ml rag index                # re-index: now uses embeddings too
talos-ml rag ask "what happens when the front camera stops sending frames?"
```

The answer cites passages as [1], [2]…, followed by the list of sources. If no model is running, `ask` still prints the most relevant passages and tells you how to start one.

**Other servers.** Anything that speaks the OpenAI chat API works: llama.cpp's `llama-server`, vLLM, LM Studio…

```bash
export TALOS_LLM_URL=http://localhost:8000/v1
export TALOS_LLM_MODEL=<model name the server expects>
talos-ml rag ask "how is the Delhi world compiled?"
```

**Embeddings without Ollama:** `pip install -e ".[rag]"` adds sentence-transformers (BAAI/bge-small-en-v1.5, CPU), and `talos-ml rag index --embed sentence-transformers`.

## 4. Search your drives

Index folders of drive logs alongside the docs:

```bash
talos-ml rag index --logs ~/drives data/fleet/contributions/accepted
talos-ml rag search "hard braking at night"
```

Drive summaries are indexed **without coordinates**: duration, distance, quality grade, cameras and event counts. You can find drives by what happened in them without the index holding where they went.

For the fleet server's ride reports there is a separate tool with geofenced search:

```bash
python ml/rag/ride_memory.py "hard-brake pedestrian"
python ml/rag/ride_memory.py --near 28.6315,77.2167 --radius 300
```

## Check it worked

- `talos-ml rag search "pure pursuit"` puts "Perception & planning › Lateral — pure pursuit" first.
- With Ollama running, `talos-ml rag ask …` prints an answer and a Sources list.
- `pytest tests/test_rag.py` passes; it checks that plain-English questions find the right sections.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| "No local model answered (… Connection refused)" | Start Ollama (`ollama serve`) and pull the model, or set `TALOS_LLM_URL` |
| Answers are slow | 3B models on CPU take 5–20 s. Fewer passages: `-k 4`. Smaller model: `--model qwen2.5:1.5b` |
| Results ignore new docs | Re-run `talos-ml rag index`: the index is a snapshot |
| Answers wander off the docs | The system prompt tells the model to answer only from the passages and to say when they don't cover the question; smaller models follow it less well. Try a larger model |

**Next:** [Tutorial 9](09-real-detector.md): real object detection for Core.
