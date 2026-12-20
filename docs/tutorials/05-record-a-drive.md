# Tutorial 5: Record a drive with your phone and contribute it

> **Time:** 10 minutes of setup, plus your drive · **You need:** an Android phone with the TALOS app ([tutorial 4](04-mobile-app.md)), a rigid phone mount, and a fleet server to send the drive to · **You'll learn:** how to calibrate, record, protect your privacy, read the quality score, and upload.

Every real drive makes the simulator, the traffic models and the learned policies better, especially on Indian roads, where open driving data is scarce. The phone records **GPS and motion (IMU) at 50 Hz**, with no camera frames. To add video, film with a dashcam at the same time and merge the two ([tutorial 6](06-import-dashcam.md)).

<img src="../media/mobile-record.jpg" alt="The Record tab" width="240" />

> **Safety first.** Set everything up while parked. While driving, never touch the phone: the app needs nothing from you until you stop.

## 1. Set up once

In **Settings → Drive recording**:

| Field | What to enter |
| --- | --- |
| **Fleet server** | Where uploads go. Your own server, `http://<laptop-ip>:8090` (run `npm run start:fleet`), or a public TALOS fleet server if the project lists one on its website. Leave it empty to only save and share files. |
| Fleet token | Only if the server asks for one |
| Public handle | Optional, and shown as the contributor. Leave it empty to stay anonymous. |
| Licence | How others may use your data. CC-BY-4.0 is the default. |
| Make, Model | Your vehicle, for example Maruti Swift |
| **Mount height (m)** | Road to phone, measured. A typical windscreen mount is 1.1–1.3 m. |
| City | Helps people find drives from their city |

In **Settings → Privacy**:

- **Trim from both ends of every drive:** 200 m by default. Drives usually start and end at home or work, and the trim removes that.
- **Add private zone here:** stand at home (or anywhere you don't want in the data) and add a 300 m circle. Every part of every drive inside it is removed.

## 2. Mount the phone

- Use a **rigid** mount: windscreen or dashboard, not a loose cup holder. Vibration ruins IMU data.
- Mount it **portrait or landscape, but don't move it** after calibrating.
- Plug in power: a 30-minute drive at 50 Hz uses some battery, and the screen stays on while recording.

## 3. Calibrate (parked, engine on)

**Record tab → 1 · Parked calibration → Calibrate (4 s).** Keep the car still. You get:

| Result | Good | What it means if it's off |
| --- | --- | --- |
| Gravity | within 3 % of 9.81 m/s² | The phone's accelerometer is miscalibrated, or the car was moving |
| Vibration | under 0.35 m/s² RMS | The mount is loose, or the engine shakes it: stiffen the mount |
| Pitch, roll | any steady value | How the phone is tilted. It is stored so the data can be rotated into the car's frame |

If it says the phone is moving or tilted, fix the mount and press **Calibrate again**.

## 4. Drive

1. **2 · Drive → Start recording**, still parked.
2. Drive normally. The screen shows speed, GPS accuracy, IMU rate, the number of fixes and records, and a **live quality score**.
3. A passenger can tap **Mark moment** (something interesting happened) or **Pothole here** (adds a hazard event with its position).
4. When you've parked, tap **Stop & save**.

Keep the app open on the Record or Drive screen: the screen stays on while recording, and recording in the background is planned but not there yet ([Roadmap](../ROADMAP.md)). Data is written to a journal every 3 seconds, so if the app is killed or the phone dies, the drive shows under **Interrupted recordings** next time and you can **Finish** it.

## 5. Read the result

Each saved drive shows its **score out of 100** and grade:

| Part | Max | What earns it |
| --- | --- | --- |
| GPS | 30 | Steady fixes, good accuracy, no jumps or gaps |
| IMU | 20 | 50 Hz, gravity close to 9.81, low vibration |
| Content | 20 | Long enough, moving most of the time |
| Camera | 30 | Needs video: merge a dashcam with `talos-log import` |

A phone-only drive tops out at **70**. That is fine: drives of 40 and over are accepted into the dataset. The rest are kept for review.

If the drive was too short to survive the privacy trim, it is kept on the phone but marked **not shareable**, with the reason. The app never weakens the privacy filter to make a drive uploadable.

## 6. Upload or share

- **Upload** sends it to your fleet server. The answer is shown in plain words: accepted (with the grade), held for review, already uploaded, too large, or hourly limit reached.
- **Share file** sends the `.talos.zip` anywhere: Drive, email, your laptop. Check it there:

```bash
npx talos-log report drive.talos.zip
npx talos-log validate drive.talos.zip      # exit code 0 = valid
```

## Check it worked

On the fleet server's machine:

```bash
curl http://localhost:8090/v1/contributions/stats
# {"uploads":1,"accepted":1,"hours":0.4,"km":12.3,…}
ls data/fleet/contributions/accepted/
```

## What gets stored, and what doesn't

| Stored | Not stored |
| --- | --- |
| Positions after the privacy trim and zones | The first and last 200 m (or your setting); anything inside a private zone |
| Times relative to the start; the start time rounded to the minute | Exact start time, device identifiers, phone number, account |
| IMU samples, your markers and hazards | Audio, camera frames (the phone records none) |

The format is documented field by field in [Drive log format](../DATA_FORMAT.md).

## Troubleshooting

| Problem | Fix |
| --- | --- |
| GPS accuracy stays above 20 m | Wait a minute in the open before starting; tall buildings and flyovers degrade GPS |
| "Mocked" counter goes up | A mock-location app is active: those fixes are dropped. Turn it off |
| Upload: "the server needs a token" | Set Fleet token in Settings |
| Upload: "hourly limit reached" | The server allows 30 uploads an hour per address by default; try later |
| Score low on IMU | Vibration: use a stiffer mount, away from the dashboard speaker |

**Next:** [Tutorial 6](06-import-dashcam.md) adds video from a dashcam.
