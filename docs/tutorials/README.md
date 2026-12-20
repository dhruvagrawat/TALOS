# Tutorials

Hands-on, step-by-step guides. Each one starts from a fresh clone, says what you need and how long it takes, and ends with a way to check that it worked. The reference docs ([docs/README.md](../README.md)) explain *how things work*. These tutorials show *how to do things*.

**Before any of them:** clone the repository and run the setup. It checks your tools and installs what's needed:

```bash
git clone https://github.com/dhruvagrawat/TALOS
cd TALOS
npm run setup              # add --mobile, --ml or --all for the app and the Python side
npm run doctor             # re-check at any time; changes nothing
```

## Drive and watch

| # | Tutorial | Time | You need |
| --- | --- | --- | --- |
| 1 | [Drive New Delhi in your browser](01-drive-delhi.md) | 10 min | A browser |
| 2 | [Run the whole stack: TALOS Core drives the simulator](02-run-the-stack.md) | 15 min | Node 20+ |
| 3 | [Turn a phone, webcam or dashcam into a camera](03-phone-as-camera.md) | 20 min | A phone, or a video file |
| 4 | [Control the car from the Android app](04-mobile-app.md) | 20 min | An Android phone with Expo Go |

## Contribute data

| # | Tutorial | Time | You need |
| --- | --- | --- | --- |
| 5 | [Record a drive with your phone and contribute it](05-record-a-drive.md) | 10 min + your drive | Android phone, a car mount |
| 6 | [Import dashcam footage](06-import-dashcam.md) | 15 min | A dashcam video and its GPS track |

## Learn and build

| # | Tutorial | Time | You need |
| --- | --- | --- | --- |
| 7 | [Train a driving policy on your laptop](07-train-a-policy.md) | 30 min | Python 3.10+ |
| 8 | [Ask the docs with a local model (RAG)](08-ask-the-docs.md) | 15 min | Python, optionally Ollama |
| 9 | [Plug in a real object detector](09-real-detector.md) | 20 min | Python, ~1 GB of disk |
| 10 | [Build your own city from OpenStreetMap](10-your-city.md) | 20 min + download | Node, internet |
| 11 | [Shadow mode and writing a vehicle adapter](11-vehicle-adapter.md) | 30 min | Node |
| 12 | [Change the Rust brain](12-change-the-brain.md) | 30 min | Rust |
| 13 | [Deploy the website and simulators to Vercel](13-deploy.md) | 10 min | A Vercel account |

## Conventions

- Commands run from the repository root unless a step says otherwise. `$` is not part of the command.
- `localhost` means the computer running TALOS. From a phone, use that computer's LAN address instead, for example `192.168.1.20`. Find it with `ipconfig` (Windows), `ipconfig getifaddr en0` (macOS) or `hostname -I` (Linux).
- On Windows, use PowerShell, and replace `source ml/.venv/bin/activate` with `ml\.venv\Scripts\activate`.
- **Safety:** TALOS is a research project. Nothing in these tutorials actuates a real vehicle. Tutorial 11 explains shadow mode, the only way to run TALOS in a real car.

Something unclear or broken? [Open an issue](https://github.com/dhruvagrawat/TALOS/issues): tutorials are tested, but your machine may find a case we didn't.
