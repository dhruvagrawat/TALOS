# Tutorial 3: Turn a phone, webcam or dashcam into a camera

> **Time:** 20 minutes · **You need:** the stack from [tutorial 2](02-run-the-stack.md), and one of: a phone, a webcam, an IP camera or dashcam that streams, or just a video file · **You'll learn:** how cameras join TALOS Core, why phones need HTTPS, and how Core shares bandwidth between cameras.

TALOS is camera-first and hardware-agnostic: any camera that can reach Core over the network becomes one of the car's eyes. You declare **where it is mounted** (front, rear, left, right, corners, cabin) and **its field of view**; Core does the geometry.

<img src="../media/camera.gif" alt="The camera node streaming a phone camera to TALOS Core" width="800" />

There are two ways in:

| Path | Use it for | How |
| --- | --- | --- |
| **Camera node** (a web page) | Phones, laptops, USB webcams | Open `/apps/web/camera/` in the device's browser |
| **Camera bridge** (ffmpeg) | IP/RTSP cameras, Wi-Fi dashcams, GoPro, HDMI capture, video files | `npm run camera:bridge -- --input …` |

## Option A: replay a video file (no hardware)

This is the quickest way to see a camera join. Any `.mp4` works. Make sure `ffmpeg` is installed (`npm run doctor` checks).

```bash
npm run dev                      # terminal 1
npm run camera:bridge -- --input drive.mp4 --position front --fov 120 --realtime    # terminal 2
```

The bridge prints what Core asks of it, and adapts:

```
connected to ws://localhost:8080/ws/sensor as front camera
core budget: 30 fps, quality 0.5, scale 0.5 (~4493 kbps)
30 fps · 2235 kbps   30 fps · 2360 kbps …
core budget: 30 fps, quality 0.5, scale 0.75 (~5975 kbps)
```

Core sets every camera's frame rate, JPEG quality and scale from one shared bandwidth budget (`TALOS_BANDWIDTH_KBPS`, 6 Mbps by default). The front camera gets the most. When a camera joins or leaves, the budget is reshuffled and the bridge restarts ffmpeg with new settings.

## Option B: a phone

Browsers only allow camera access on `https://` or on `localhost`. A phone reaching your laptop at `http://192.168.1.20:8080` is neither, so pick one of these:

**B1. A tunnel** (easiest; needs internet):

```bash
cloudflared tunnel --url http://localhost:8080
# prints https://<random>.trycloudflare.com
```

On the phone, open `https://<random>.trycloudflare.com/apps/web/camera/`.

**B2. A local certificate** (works offline, for example on a car hotspot):

```bash
mkcert -install
mkcert 192.168.1.20                      # your laptop's LAN address
TALOS_TLS_CERT=192.168.1.20.pem TALOS_TLS_KEY=192.168.1.20-key.pem npm run dev
```

On the phone, open `https://192.168.1.20:8080/apps/web/camera/`. To stop the browser warning, install mkcert's root certificate on the phone (`mkcert -CAROOT` shows where it is).

Then, on the camera page:

1. **Camera:** choose the rear (environment) camera.
2. **Mounted facing:** where the phone points: front, rear, left, right…
3. **Lens field of view:** pick the phone's lens. The main lens is about 70°, ultra-wide about 120°.
4. **Mount height:** metres from the road to the lens. This is what turns a pixel into a distance.
5. Tick **Share GPS & motion sensors** on the phone that should give the car its position (usually the front one).
6. Press **Start streaming**.

The phone appears in the driver app's camera list and in `curl localhost:8080/api/status`.

## Option C: a webcam, IP camera, dashcam or GoPro

```bash
# USB webcam or HDMI capture stick (Linux)
npm run camera:bridge -- --input /dev/video0 --position rear --fov 120

# IP camera or dashcam with RTSP
npm run camera:bridge -- --input rtsp://user:pass@192.168.1.50/stream1 --position front --fov 110

# GoPro streaming its preview over UDP
npm run camera:bridge -- --input udp://@:8554 --position left --fov 118 --name gopro-left
```

Anything `ffmpeg -i <input>` can open works: RTSP, HTTP/MJPEG, UDP, V4L2 devices and files.

## Mounting for real use

- **Front camera:** centred, high on the windscreen, behind the area the wipers clear. Measure the mount height.
- **Level it:** the horizon should cross the middle of the frame. Tilt changes range estimates.
- **Don't block the driver's view**, and check your local laws on windscreen mounts.
- One phone per direction is plenty. Typical: front at 30 fps, rear and sides at 15 fps.

## Check it worked

```bash
curl -s localhost:8080/api/status | grep -o '"position":"[a-z]*"'
```

lists one entry per connected camera, and the driver app shows its live thumbnail.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Camera page says camera access is blocked | You are on plain `http://` with a LAN address: use B1 or B2 |
| Phone can't reach the laptop | Same Wi-Fi network? Some routers isolate clients; a phone hotspot works. Allow port 8080 in the laptop's firewall |
| Bridge exits at once | Run the same `ffmpeg -i <input>` yourself; the error will say why (wrong RTSP path, credentials, device busy) |
| Low frame rate | The budget is shared: fewer cameras, or raise `TALOS_BANDWIDTH_KBPS` if your network allows |
| Keeps reconnecting, and `curl <core>/api/health` shows `"tokenRequired":true` | Core has `TALOS_TOKEN` set: end the Core URL with `?token=…` |
| Engaged, then a minimal-risk stop | A critical camera (front) went silent for over 400 ms, so the supervisor stopped the car. Check Wi-Fi quality |

**Next:** [Tutorial 4](04-mobile-app.md) puts the controls on your phone.
