"""``talos-ml``: the command line for training, evaluation, data and retrieval.

Run ``talos-ml <command> -h`` for the options of each command.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path


def _env_factory(args):
    from .sim.env import DrivingEnv, EnvConfig
    from .world.graph import open_world

    g = open_world(args.world)
    cfg = EnvConfig(traffic=args.traffic, pedestrians=args.pedestrians)
    return lambda: DrivingEnv(g, cfg)


def _world_args(p):
    p.add_argument(
        "--world",
        default=None,
        help="'delhi' (default: the compiled world in the repo), 'synthetic', or a path to graph.json.gz",
    )
    p.add_argument("--traffic", type=float, default=1.0, help="vehicles per 100 m of route")
    p.add_argument("--pedestrians", type=float, default=0.25, help="crossing pedestrians per 100 m")


def cmd_world(args):
    from .world.graph import open_world

    g = open_world(args.world)
    km = g.length.sum() / 1000
    print(f"{g.n_nodes:,} junctions, {g.n_edges:,} edges, {km:,.0f} km of road, driving side: {g.driving_side}")
    print(f"signalised junctions: {int((g.nflags & 1).astype(bool).sum()):,}")


def cmd_collect(args):
    from .train.collect import collect

    env = _env_factory(args)()
    t0 = time.time()
    data = collect(env, args.episodes, args.out, noise=args.noise, seed0=args.seed)
    print(f"{len(data):,} samples → {args.out} in {time.time() - t0:.0f} s")


def cmd_train(args):
    from .policy import TorchPolicy
    from .rollout import Dataset, evaluate

    factory = _env_factory(args)
    out = Path(args.out)
    if args.algo == "bc":
        from .train.bc import fit

        data = Dataset.load(Path(args.data) / "data.npz" if Path(args.data).is_dir() else args.data)
        pol = TorchPolicy(hidden=tuple(args.hidden))
        print(f"behaviour cloning on {len(data):,} samples")
        info = fit(pol, data, epochs=args.epochs, lr=args.lr)
        info["eval"] = evaluate(factory, pol, episodes=args.eval_episodes)
    elif args.algo == "dagger":
        from .train.dagger import dagger

        pol = TorchPolicy.load(args.init)
        data = Dataset.load(Path(args.data) / "data.npz" if Path(args.data).is_dir() else args.data)
        data, hist = dagger(pol, data, factory, iters=args.iters, episodes=args.episodes, epochs=args.epochs)
        out.mkdir(parents=True, exist_ok=True)
        data.save(out / "data.npz")  # the aggregated dataset, to continue later
        info = {"history": hist, "samples": len(data), "eval": hist[-1] if hist else None}
    else:
        from .train.ppo import ppo

        pol = (
            TorchPolicy.load(args.init, with_value=True)
            if args.init
            else TorchPolicy(hidden=tuple(args.hidden), with_value=True)
        )
        hist = ppo(
            pol,
            factory,
            total_steps=args.steps,
            n_envs=args.envs,
            lr=args.lr,
            eval_episodes=min(args.eval_episodes, 20),
        )
        info = {"history": hist, "eval": hist[-1] if hist else None}
    pol.save(
        out, meta={"algo": args.algo, "world": args.world or "delhi", "created": time.strftime("%Y-%m-%dT%H:%M:%S")}
    )
    (out / "train.json").write_text(json.dumps(info, indent=2, default=float))
    ev = info.get("eval") or {}
    print(
        f"saved → {out}  (success {ev.get('success_rate')}, collisions/ep {ev.get('collision_rate')}, red {ev.get('red_violations')})"
    )


def cmd_eval(args):
    from . import registry
    from .policy import load_policy
    from .rollout import evaluate

    pol = load_policy(args.policy)
    t0 = time.time()
    m = evaluate(_env_factory(args), pol, episodes=args.episodes, seed0=args.seed)
    print(json.dumps(m, indent=2))
    print(f"({time.time() - t0:.0f} s)")
    if args.gate or args.register:
        cur = registry.load().get("current")
        ok, reasons = registry.gate(m, cur["metrics"] if cur else None)
        print("\n".join(reasons))
        print("GATE PASSED" if ok else "GATE FAILED")
        if args.register:
            registry.register(args.policy, m, promote=ok)
            print(f"registered in {registry.REGISTRY}{' and promoted to current' if ok else ''}")
        if not ok:
            sys.exit(2)


def cmd_export(args):
    from .export import export_json, export_onnx

    if args.onnx:
        print("ONNX →", export_onnx(args.run, args.onnx))
    if args.json:
        print("JSON →", export_json(args.run, args.json))
    if not (args.onnx or args.json):
        sys.exit("give --onnx and/or --json")


def cmd_data(args):
    from .data.tdl import DriveLog

    if args.action == "report":
        from .data.quality import assess, decode

        for f in args.files:
            dl = DriveLog.open(f)
            print(dl.summary_card())
            frames = [decode(b) for _, b in list(dl.frames())[:: max(1, args.every)][: args.max_frames]]
            if frames:
                print(json.dumps(assess(frames), indent=2))
            else:
                print("(no stored frames to assess)")
    elif args.action == "autolabel":
        from .data.vision import autolabel

        print(json.dumps(autolabel(args.files, args.out, model=args.model, conf=args.conf), indent=2))


def cmd_privacy(args):
    from .data.vision import blur_log

    out = args.out or args.file.replace(".zip", ".blurred.zip")
    print(json.dumps(blur_log(args.file, out, plate_model=args.plate_model), indent=2))


def cmd_calib(args):
    from .data.vision import calibrate

    cols, rows = map(int, args.board.lower().split("x"))
    print(json.dumps(calibrate(args.images, (cols, rows), args.square_mm), indent=2))


def cmd_rag(args):
    from .rag.index import DEFAULT_INDEX, Index

    d = Path(args.index) if args.index else DEFAULT_INDEX
    if args.action == "index":
        idx = Index.build(log_dirs=[Path(p) for p in args.logs], embed=args.embed, embed_model=args.embed_model)
        idx.save(d)
        print(f"{len(idx.chunks)} chunks → {d} (embeddings: {idx.meta.get('embed_backend') or 'none, BM25 only'})")
        return
    from .rag.ask import ask

    idx = Index.load(d)
    q = " ".join(args.question)
    if args.action == "search":
        for c, s in idx.search(q, k=args.k):
            print(f"{s:.4f}  {c.title}  ({c.source})")
        return
    r = ask(q, idx, k=args.k, backend=args.backend, model=args.model)
    if r["answer"]:
        print(r["answer"].strip())
        print("\nSources:")
    else:
        print(
            "No local model answered ("
            + "; ".join(r.get("errors", []))
            + ").\nStart one with `ollama serve` and `ollama pull qwen2.5:3b`, "
            "or set TALOS_LLM_URL to an OpenAI-compatible server. The most relevant passages:\n"
        )
        for i, p in enumerate(r["passages"]):
            print(f"[{i + 1}] {p['title']} ({p['source']})\n{p['text'][:700]}\n")
        print("Sources:")
    for s in r["sources"]:
        print(f"  [{s['n']}] {s['title']} — {s['source']}")


def main(argv=None):
    ap = argparse.ArgumentParser(
        prog="talos-ml", description="TALOS machine learning: train, evaluate, data, retrieval. Laptop-first."
    )
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("world", help="describe the road graph the environment uses")
    _world_args(p)
    p.set_defaults(fn=cmd_world)

    p = sub.add_parser("collect", help="record expert demonstrations")
    _world_args(p)
    p.add_argument("--episodes", type=int, default=200)
    p.add_argument("--out", default="data/expert")
    p.add_argument("--noise", type=float, default=0.15, help="DART action noise (executed, not labelled)")
    p.add_argument("--seed", type=int, default=0)
    p.set_defaults(fn=cmd_collect)

    p = sub.add_parser("train", help="train a policy: bc | dagger | ppo")
    p.add_argument("algo", choices=["bc", "dagger", "ppo"])
    _world_args(p)
    p.add_argument("--data", default="data/expert", help="dataset (bc, dagger)")
    p.add_argument("--init", default=None, help="start from this run (dagger: required; ppo: optional)")
    p.add_argument("--out", default=None)
    p.add_argument("--epochs", type=int, default=30)
    p.add_argument("--lr", type=float, default=None)
    p.add_argument("--hidden", type=int, nargs="+", default=[128, 128])
    p.add_argument("--iters", type=int, default=5, help="dagger iterations")
    p.add_argument("--episodes", type=int, default=40, help="dagger episodes per iteration")
    p.add_argument("--steps", type=int, default=200_000, help="ppo environment steps")
    p.add_argument("--envs", type=int, default=8, help="ppo parallel environments")
    p.add_argument("--eval-episodes", type=int, default=30)
    p.set_defaults(fn=cmd_train)

    p = sub.add_parser("eval", help="closed-loop evaluation on fixed seeds, optional promotion gate")
    p.add_argument("policy", help="a run directory, a .npz, or 'expert'")
    _world_args(p)
    p.add_argument("--episodes", type=int, default=50)
    p.add_argument("--seed", type=int, default=10_000)
    p.add_argument("--gate", action="store_true", help="compare with the registry's current model")
    p.add_argument(
        "--register", action="store_true", help="record in ml/models/registry.json (promote if the gate passes)"
    )
    p.set_defaults(fn=cmd_eval)

    p = sub.add_parser("export", help="export a run to ONNX and/or JSON weights")
    p.add_argument("run")
    p.add_argument("--onnx")
    p.add_argument("--json")
    p.set_defaults(fn=cmd_export)

    p = sub.add_parser("data", help="drive-log tools: report | autolabel")
    p.add_argument("action", choices=["report", "autolabel"])
    p.add_argument("files", nargs="+")
    p.add_argument("--out", default="data/yolo")
    p.add_argument("--model", default="yolo11n.pt")
    p.add_argument("--conf", type=float, default=0.35)
    p.add_argument("--every", type=int, default=5, help="report: assess every Nth frame")
    p.add_argument("--max-frames", type=int, default=200)
    p.set_defaults(fn=cmd_data)

    p = sub.add_parser("privacy", help="blur faces and number plates in a drive log's frames")
    p.add_argument("blur", choices=["blur"])
    p.add_argument("file")
    p.add_argument("--out")
    p.add_argument("--plate-model", default=None, help="a YOLO number-plate model (optional)")
    p.set_defaults(fn=cmd_privacy)

    p = sub.add_parser("calib", help="camera intrinsics from checkerboard photos")
    p.add_argument("images", nargs="+")
    p.add_argument("--board", default="9x6", help="inner corners, columns x rows")
    p.add_argument("--square-mm", type=float, default=25.0)
    p.set_defaults(fn=cmd_calib)

    p = sub.add_parser("rag", help="local retrieval assistant: index | search | ask")
    p.add_argument("action", choices=["index", "search", "ask"])
    p.add_argument("question", nargs="*")
    p.add_argument("--index", default=None, help="index directory (default ml/.rag)")
    p.add_argument("--logs", nargs="*", default=[], help="index: directories of drive logs to include")
    p.add_argument("--embed", default="auto", choices=["auto", "ollama", "sentence-transformers", "none"])
    p.add_argument("--embed-model", default=None)
    p.add_argument("--backend", default="auto", choices=["auto", "ollama", "openai"])
    p.add_argument("--model", default=None)
    p.add_argument("-k", type=int, default=6)
    p.set_defaults(fn=cmd_rag)

    args = ap.parse_args(argv)
    if getattr(args, "cmd", None) == "train":
        if args.out is None:
            args.out = f"runs/{args.algo}"
        if args.lr is None:
            args.lr = 1e-3 if args.algo != "ppo" else 3e-4
        if args.algo == "dagger" and not args.init:
            ap.error("dagger needs --init <bc run>")
    args.fn(args)


if __name__ == "__main__":
    main()
