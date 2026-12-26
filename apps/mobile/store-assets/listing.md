# TALOS: Google Play listing kit (v0.1.0)

Everything for Play Console, in the order the Console asks for it. Text blocks are ready to
paste, and their lengths are checked against Play's limits.

Don't mention other apps, companies or brands in the title, description, tags or
screenshots. Play rejects listings that reference other products. The title is
**"TALOS: Autonomy Cockpit"** rather than a bare "TALOS" so it can't be confused with other
products that use the same word.

---

## 1. Files to upload (Grow → Store presence → Main store listing)

| Play Console field | File | Spec |
|---|---|---|
| App bundle | `aab/talos-0.1.0-vc3.aab` (not committed to git) | from EAS build `production` |
| App icon | `play-icon-512.png` | 512×512 PNG ✅ |
| Feature graphic | `feature-graphic-1024x500.png` | 1024×500, 24-bit PNG, no alpha ✅ |
| Phone screenshots | `screenshots/phone/01…06-*.png` | 6 images, 1080×1920 (9:16) ✅ |
| Tablet screenshots | *(leave empty)* | Optional |

The screenshots are real captures of the app's own screens, from the web build of the same
code (`expo export --platform web`) running the built-in **demo car**. Nothing is mocked up.
They show the "DEMO FEED" chip because the demo car is what a reviewer sees.

**Screenshot order:**
1. `01-drive.png`: live dashboard, engaged, with the one-tap disengage button
2. `02-map.png`: map, route and car position
3. `03-record.png`: drive recorder, with privacy trim and private zones
4. `04-events.png`: hazard reports and the event log
5. `05-settings.png`: demo car or TALOS Core connection, fleet server
6. `06-sensors.png`: camera health (the demo feed has no images, and the screen says so)

---

## 2. Store listing text

**App name** (≤30): 23 characters
```
TALOS: Autonomy Cockpit
```

**Short description** (≤80): 76 characters
```
Cockpit for an open-source self-driving car, plus a drive recorder for data.
```

**Full description** (≤4000)
```
TALOS is the phone app for TALOS, an open-source, camera-first autonomy stack for research cars and robots. It does two jobs: it is the cockpit for a TALOS car, and it records drives for an open driving dataset.

Try every screen right away: a built-in demo car drives a simulated loop around India Gate, New Delhi, so you can explore the app without any hardware. Everything the demo shows is simulated, and the app labels it clearly.

COCKPIT
• Live dashboard: speed, target speed, acceleration, steering, lead vehicle and traffic signal
• Hold-to-engage and a large one-tap disengage button
• Map with route, car position and destination search (OpenStreetMap)
• Camera health: frame rate, latency, dropped frames and detections
• Hazard reports: potholes, speed breakers, waterlogging, construction and more
• Event log with safety, route, hazard and sensor filters, plus haptic alerts

DRIVE RECORDER
• Records GPS and 50 Hz accelerometer and gyroscope data while you drive normally
• A parked calibration step, and a live quality score
• Privacy by default: the start and end of every drive are trimmed, and you can add private zones (home, work) that are cut out before a drive leaves the phone
• Crash recovery for interrupted recordings
• Share a drive as a file, or upload it to a fleet server you choose

CONNECTING TO A CAR
Point the app at TALOS Core, running on a laptop or in-car computer on the same network (a phone hotspot works). Setup guides are at talos.dhruvagrawat.com.

PRIVATE AND OPEN
No account, no ads and no analytics. Drives stay on your phone unless you choose to upload or share them. TALOS is open source under the MIT licence.

SAFETY
TALOS is research software. It is not a driver-assistance product for public roads. Never handle your phone while driving: mount it first, then start recording.
```

**Release notes** (≤500)
```
First public release of the TALOS app: a cockpit for TALOS cars, a built-in demo car, and a drive recorder with privacy trim and private zones.
```

---

## 3. Category, tags and contact (Store settings)

- **App or game:** App
- **Category:** Auto & Vehicles
- **Tags** (up to 5): Auto & Vehicles, Navigation, Tools, Productivity, Education. Pick from the
  Console's list; these are the closest matches.
- **Email:** hey@dhruvagrawat.com
- **Website:** https://talos.dhruvagrawat.com
- **Privacy policy URL:** ⚠️ **https://talos.dhruvagrawat.com/privacy does not exist yet (HTTP 404,
  checked 2026-12-22).** Play requires one for this app because it uses location. Publish the
  text in [`privacy-policy.md`](privacy-policy.md) at that address (or any public URL), then
  paste the URL here.

---

## 4. App content (Policy → App content)

### App access
Choose **"All functionality in my app is available without any access restrictions."**
There is no login or account. If the form still asks for instructions, paste:
```
No login is needed. The app opens on the built-in demo car (Settings → Connect to → Demo car), which simulates a vehicle so every screen works without hardware. Drive tab: press and hold HOLD TO ENGAGE for 1 second to engage the simulated car, and tap DISENGAGE to stop. Map tab: search a place or long-press to set a destination. Events tab: tap a hazard to report it. Record tab: drive recording needs a real phone in a moving vehicle; reviewers can open the screen, run the 4-second parked calibration, and start and stop a recording. Connecting to a real car (TALOS Core) is optional and needs the user's own hardware.
```

### Ads
**No, my app does not contain ads.**

### Content rating (IARC questionnaire)
- Category: **Reference, News, or Educational / All other app types** (not a game)
- Violence, fear, sexuality, language, controlled substances, gambling: **No**
- User-to-user communication or user-generated content shared with others: **No.** Hazard
  reports are short preset labels (such as "Pothole") sent only to the TALOS Core server the
  user connects to. There is no chat and no free text.
- Shares the user's current physical location with other users: **No**
- Digital purchases: **No**
- Unrestricted web browsing: **No.** The Docs and Source links open the phone's browser.

Expected result: **Everyone / PEGI 3**.

### Target audience
Select **18 and over** only. This is a vehicle and driving tool, so it isn't designed for
children. "Could your store listing unintentionally appeal to children?" → **No**.

### Data safety
What the app actually does (checked in the source code):

| Data | Where it goes | When |
|---|---|---|
| Precise location (GPS track), motion sensor data, device model, optional vehicle make/model and public handle | Inside a drive file on the phone. It leaves the phone **only** if the user taps **Upload** (to a fleet server address they type in; empty by default) or **Share** | User-initiated, optional |
| Destination search text and a ~25 km area around the car's position | OpenStreetMap Nominatim search | Only when the user presses search |
| Map area being viewed (tile requests) | OpenStreetMap tile servers (or a tile server the user sets) | While the Map tab is shown |
| Commands, destination and hazard reports with the car's position | The TALOS Core server the user connects to (their own laptop or car) | Only in TALOS Core mode |

There is no analytics, crash reporting, advertising SDK, advertising ID or account. The
developer runs no server that receives app data.

**Recommended answers** (conservative, because location can leave the device when the user chooses):
- Does your app collect or share any required user data types? **Yes**
- **Location → Precise location:** Collected: **Yes**. Shared: **No** (each transfer is the
  user's own action to a destination they pick, which Play doesn't count as sharing).
  Processed ephemerally: **No**. Required or optional: **Optional** (users can choose not to
  upload). Purpose: **App functionality**.
- **Location → Approximate location:** same answers as precise location (the search area
  sent to OpenStreetMap is derived from it).
- **App activity → Other user-generated content:** not collected (hazard labels are presets
  sent to the user's own Core).
- **Personal info → Name:** select it only if you count the optional "public handle" as a
  name. It's a free-text nickname that is only included in uploaded drives. Suggested: **No**.
- Is all user data encrypted in transit? **No.** TALOS Core runs on the local network over plain
  `ws://`, and the user can set an `http://` fleet server. OpenStreetMap requests use HTTPS.
- Can users request that data be deleted? Drives can be deleted on the phone at any time.
  Copies uploaded to a fleet server belong to whoever runs that server. Answer **No** to the
  deletion request mechanism unless you run a fleet server and offer deletion.

### Advertising ID
**No.** `AD_ID` is blocked in `app.json`.

### Location permission
Only **foreground** location (`ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`). Background
location is explicitly blocked, so Play's background-location declaration does not apply.

### Other declarations
Government app: **No** · Financial features: **None** · Health: **No** · News: **No**

### Permissions in the release build
`INTERNET`, `VIBRATE`, `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`. Blocked in `app.json`:
background location, foreground service, camera, microphone, storage, overlay and advertising ID.
Cleartext traffic is enabled on purpose so the app can reach TALOS Core at `ws://<laptop>:8080`
on the local network.

---

## 5. Testing before production

New **personal** developer accounts must run a **closed test with at least 12 testers opted in
for 14 days in a row** before production. See Dashboard → "Apply for production".

1. Testing → Closed testing → Create track, then upload the `.aab`.
2. Add testers (email list or Google Group) and share the opt-in link.
3. After 14 days, apply for production.

**Message to testers:**
```
Hi! I'm putting TALOS, my open-source self-driving car app, on Google Play and need testers for 14 days.
1) Join the test: <paste your opt-in link>
2) Install TALOS from the Play page that opens
3) Keep it installed for 14 days. Open it now and then and try the demo car (no hardware needed)
Thank you!
```

### Pre-submit checklist
- [ ] Privacy policy published and its URL entered (currently missing)
- [ ] `.aab` uploaded (versionCode is managed by EAS and auto-increments on each production build)
- [ ] Icon, feature graphic and 6 screenshots uploaded
- [ ] App access, ads, content rating, target audience, data safety and advertising ID all completed
- [ ] Play App Signing accepted (EAS holds the upload key; see `eas credentials`)
