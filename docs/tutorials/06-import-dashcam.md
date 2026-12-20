# Tutorial 6: Import dashcam footage

> **Time:** 15 minutes · **You need:** Node 20+, `ffmpeg`, a dashcam video and a GPS track of the same drive (GPX, NMEA or CSV) · **You'll learn:** how to turn footage into a scored, privacy-filtered TALOS drive log, and how calibration affects its quality.

Most dashcams record GPS alongside the video, as an NMEA `.txt`/`.nmea` file or embedded data that their desktop app exports to GPX. Phone apps such as GPSLogger or OsmAnd record GPX too. If you recorded with the TALOS app at the same time, its drive has the GPS and IMU; `talos-log import` brings in the video.

## 1. Check your files

```bash
npm run doctor        # ffmpeg must be ✓
ffprobe -v error -show_entries format=duration:stream=width,height,avg_frame_rate front.mp4
head -5 ride.gpx
```

The track and the video must cover the same drive. Their clocks may differ slightly; step 4 handles that.

## 2. Import

```bash
npx talos-log import \
  --track ride.gpx \
  --video front.mp4 --camera front --fov 120 --height 1.3 \
  --source dashcam \
  --out ride.talos.zip
```

| Flag | Meaning |
| --- | --- |
| `--track` | GPX, NMEA (`$GPRMC`/`$GPGGA`) or CSV with `time,lat,lon[,speed,heading]` columns |
| `--video` | The footage, which `ffprobe` reads for resolution, frame rate and duration |
| `--camera` | The camera's name in the log, for example `front` or `rear-cam` |
| `--position` | Which way it faces: `front` (default), `rear`, `left`, `right`… |
| `--fov` | Horizontal field of view in degrees. It's on the box or spec sheet; typical dashcams are 120–140° |
| `--height` | Lens height above the road, in metres. Measure it: range estimates depend on it |
| `--offset` | Where the video's first frame falls on the track's clock, in seconds (default 0) |
| `--duration`, `--fps` | Only if `ffprobe` can't read them from the file |

The import prints the report straight away. A real run, with a 4-minute drive and a 1280×720 30 fps video:

```
score 72/100 (B)  accepted for the dataset   valid
  breakdown   gps 25/30 · imu 0/20 · camera 27/30 · content 20/20
  content     240 s · 1910 m · moving 100% · 7440 records
  gps         240 fixes @ 1 Hz · accuracy p50 – m · 0 jumps · 0 gaps
  camera front 7200 frames · 30 fps · dropped 0% · jitter 0 ms · calibration basic
  info No accelerometer data — With IMU data TALOS can estimate how the camera is mounted (pitch, roll, yaw).
```

## 3. Improve the calibration

**calibration basic** means TALOS knows the field of view and height, but not the lens's exact intrinsics. With a checkerboard you can measure them, and the camera score goes up:

1. Print a 9×6 inner-corner checkerboard with 25 mm squares (any "OpenCV checkerboard" PDF) and tape it to something flat.
2. With the dashcam, take 15–20 photos of it at different angles and distances, filling the frame's corners too.
3. Run the calibration (needs the Python package, [tutorial 7](07-train-a-policy.md) step 1, with the `vision` extra):

   ```bash
   pip install -e "ml[vision]"
   talos-ml calib photos/*.jpg --board 9x6 --square-mm 25
   ```

   It prints `fx, fy, cx, cy`, the distortion coefficients and the true horizontal field of view. Use that field of view for `--fov`, and see [Drive log format → Cameras and calibration](../DATA_FORMAT.md) to store the full intrinsics.

## 4. Line up the clocks

If events in the video happen before or after the track says they do (the car moves in the video while the track shows it stopped), find a clear moment, such as pulling away from a red light, and note the difference. Re-import with `--offset <seconds>`: positive if the video started recording *after* the track did, negative if before.

## 5. Privacy

Before sharing, trim the ends and remove places you don't want in the data:

```bash
npx talos-log privacy ride.talos.zip --trim 200 --zone 28.6129,77.2295,150 --out ride.private.talos.zip
# removed 1612 records near the start and end; wrote ride.private.talos.zip
```

`--zone lat,lon,radiusM` can be repeated with `;`, for example `--zone "28.61,77.22,300;28.55,77.20,200"`. To blur **faces and number plates in the frames** too:

```bash
talos-ml privacy blur ride.private.talos.zip --out ride.blurred.talos.zip
```

## 6. Validate and upload

```bash
npx talos-log validate ride.private.talos.zip          # prints "valid", exit code 0
npx talos-log upload ride.private.talos.zip --fleet http://localhost:8090
# uploaded: d7e2f794-… · score 72 (B) · accepted
```

Uploading the same file again is harmless:

```
already uploaded: d7e2f794-… · the fleet kept the first copy
```

## Check it worked

- `talos-log report` shows a camera line with your frame count and fps.
- `curl localhost:8090/v1/contributions/stats` counts the upload, with `bySource: {dashcam: 1}`.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `ffprobe: not found` | Install ffmpeg (it includes ffprobe) |
| "no GPS fixes found in ride.gpx" | Check the format: GPX needs `<trkpt>` with `<time>`; NMEA needs RMC or GGA sentences with a valid fix; CSV needs `time`, `lat` and `lon` columns |
| GPS jumps reported | Tunnels and flyovers: the jumps are flagged and kept, so nothing is silently smoothed |
| Upload: 413 too large | Default limit 512 MB: split the video (`ffmpeg -ss … -t …`) and import each part with its own track section |
| Camera score low | Dropped frames or variable frame rate in the source. Re-encode at a constant rate: `ffmpeg -i in.mp4 -r 30 -c:v libx264 out.mp4` |

**Next:** [Tutorial 7](07-train-a-policy.md): train a driving policy.
