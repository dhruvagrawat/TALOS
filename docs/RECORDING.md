# Recording drives and contributing data

Autonomy improves with data from real roads, and Indian roads are badly under-represented in public driving datasets. If you drive, you can help.

- Record with your phone or a dashcam.
- Check the quality score.
- Strip anything private.
- Upload to the open dataset.

Every drive uses the [TALOS Drive Log format](DATA_FORMAT.md). It is licensed CC-BY-4.0 by default, and you can choose CC0 instead.

> **Safety first.** Mount the phone or camera before you drive, and never touch it while moving. A passenger can operate the app. Never break traffic law to get "interesting" footage. Hard-brake events happen on their own, and they are the most valuable part of a drive anyway.

## Ways to record

| You have | Use | You get |
| --- | --- | --- |
| An Android phone | The TALOS app (Expo Go): **Record** tab | GPS + IMU at 50 Hz, a parked calibration check, a live quality score, privacy trim and private zones, upload. No camera frames (film with a dashcam alongside and merge with `talos-log import`). See [Mobile app](MOBILE_APP.md). |
| Any phone with a browser | `apps/web/camera/` camera node (HTTPS) | Frames + GPS + IMU streamed to TALOS Core, recorded by Core. |
| A dashcam or GoPro | `talos-log import` with the video and its GPS track (GPX, NMEA or CSV) | Video + GPS, calibrated from the lens preset and the mount height. |
| A car running TALOS Core | Planned: Core will write the same format (see the [roadmap](ROADMAP.md)) | All cameras, vehicle state, the autopilot's commands and events. |
| Nothing | The simulator: press **L** while driving | Perfectly labelled synthetic data with ground-truth objects. |

## Mounting and calibration

Calibration turns pixels into metres. Without it, the distances to cars and pedestrians in your footage are guesses.

1. **Mount it rigidly** behind the windscreen, centred, inside the wiper area. Suction mounts vibrate less than vent clips. A wobbling camera shows up as high IMU vibration and costs points.
2. **Level it.** The horizon should cross the image near its middle. Up to about 5° of pitch or roll is fine, because it is estimated and corrected.
3. **Measure the mount height** from the road to the lens, in metres: usually 1.1–1.4 m in a hatchback or sedan, and 1.5–1.8 m in an SUV. This single number sets the scale of every distance estimate, so measure it with a tape.
4. **Pick the lens** (only if you film). Use the lens presets below with `--fov`, or a checkerboard calibration (`talos-ml calib`) for full intrinsics:

   | Lens | Horizontal field of view |
   | --- | --- |
   | Phone main | 70–78° |
   | Phone ultrawide | 105–120° |
   | Dashcam | 120–140° |
   | GoPro wide | 118° |

5. **Start parked.** Keep the car still for the first 5–10 seconds of each drive. While the car is still, the accelerometer measures only gravity, which gives the mount pitch and roll and the sensor noise floor.
6. **Drive normally.** The mount's yaw (whether it points straight ahead) is estimated by matching speed changes against the accelerometer. For that, the drive needs some ordinary speeding up and slowing down; straight cruising alone doesn't give enough signal.

The quality report tells you what came out:

- **Gravity error.** It should be under 3 %; more means a bad sensor.
- **Mount pitch and roll.**
- **Yaw alignment and its confidence.** High means r > 0.8.
- **Clock offset between GPS and IMU.**
- **Calibration level** of each camera: full, estimated, basic or none.

## Quality score

`talos-log report drive.talos.zip`, the app and the fleet server all compute the same score out of 100. [Data format → quality metrics](DATA_FORMAT.md#quality-metrics) has the full breakdown.

| Part | Max | Raise it by |
| --- | --- | --- |
| GPS | 30 | Recording outdoors with a clear sky; 1 Hz or faster; no gaps. |
| IMU | 20 | A rigid mount, 50 Hz, and a parked start. |
| Camera | 30 | At least 10 fps, few dropped frames, and calibration. |
| Content | 20 | At least 2 minutes and 500 m, mostly moving. |

Grades: A ≥ 85, B ≥ 70, C ≥ 55, D ≥ 40, F below 40.

Drives scoring 40 or more, with GPS, lasting at least 30 s and with no blocking errors are **accepted** into the dataset. The others are kept for review and are not thrown away.

## Dashcam footage, step by step

```bash
# 1. export the video and the GPS track from the dashcam's app or SD card
#    (most dashcams write NMEA .txt or .nmea, GPX, or embed GPS you can extract with exiftool)
exiftool -ee -p gpx.fmt front.mp4 > ride.gpx        # if GPS is embedded

# 2. import: --height is the camera mount height above the road in metres
npx talos-log import --track ride.gpx --video front.mp4 --camera front --fov 130 --height 1.25 \
    --source dashcam --city "New Delhi" --country IN --out ride.talos.zip

#    if the clock of the video and the GPS differ, shift the track (seconds, + = GPS later)
#    --offset 2.5

# 3. check quality and calibration
npx talos-log report ride.talos.zip

# 4. remove the start and end of the drive (home, work) and any other place you want private
npx talos-log privacy ride.talos.zip --trim 300 --zone 28.5921,77.0460,250

# 5. upload
npx talos-log upload ride.private.talos.zip --fleet https://your-fleet-server
```

`ffprobe` (part of FFmpeg) must be installed for `import` to read the video's resolution, frame rate and duration. Without it, pass `--duration` (seconds) and `--fps`.

## Privacy

What leaves your device is under your control:

- **Trim ends.** Everything within 200 m of where you started and stopped is removed by default, including frames. Use `--trim` to change the distance.
- **Zones.** Remove extra circles around places you never want shared.
- **Coarse time.** Only the date and the minute are kept; the true start time and time zone are not.
- **No account needed.** The contributor handle is optional and free-form. The fleet server never returns coordinates in its public listing.
- **Faces and number plates.** These are blurred with `talos-ml privacy blur` before frames enter the published dataset. The manifest records whether that has happened.

Don't upload footage from inside private property, or footage where you were breaking the law.

## Where uploads go

`POST /v1/contributions` on the [fleet server](FLEET.md) takes the raw `.talos.zip` as the request body.

**Checks on arrival**

| Check | Response |
| --- | --- |
| Size limit (`FLEET_MAX_UPLOAD_MB`, default 512 MB) | The upload is refused. |
| Rate limit per IP (`FLEET_UPLOADS_PER_HOUR`, default 30 an hour) | `429` |
| Duplicate (same SHA-256 as an earlier upload) | `200`, marked `duplicate` |
| Not a valid drive log | `422`, with the reason |
| Optional bearer token (`FLEET_CONTRIB_TOKEN`) | `401` without the right token |

**After the checks**

1. Valid logs are scored.
2. They are filed under `data/fleet/contributions/accepted/` or `review/`.
3. They are added to the stats at `GET /v1/contributions/stats`.

The ML pipeline reads the accepted folder directly. See [AI / ML](AI_ML.md).

To run your own intake server:

```bash
npm start -w @talos/fleet                              # :8090, data in data/fleet
FLEET_CONTRIB_TOKEN=secret npm start -w @talos/fleet   # require a token for uploads
```

## What makes a drive valuable

- **Places and conditions that are rare in datasets:** Indian roads, monsoon rain, night, fog and haze, unmarked roads, roundabouts, flyover merges, construction zones and market streets.
- **Hard brakes, near misses and takeovers.** These are flagged automatically.
- **Long continuous drives,** rather than many 30-second clips.
- **Several cameras,** front plus rear or sides, at a known mount.
