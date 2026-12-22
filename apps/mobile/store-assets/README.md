# Google Play store assets (TALOS v0.1.0)

Start with **[listing.md](listing.md)**. It covers every Play Console section, with files, copy-paste text,
content rating, Data safety, app access and testing. [privacy-policy.md](privacy-policy.md) is the
policy text to publish at https://talos.dhruvagrawat.com/privacy (that page doesn't exist yet).

| File | Play Console field | Spec |
|------|--------------------|------|
| `play-icon-512.png` | App icon | 512×512 PNG |
| `feature-graphic-1024x500.png` | Feature graphic | 1024×500, 24-bit PNG |
| `screenshots/phone/01…06-*.png` | Phone screenshots (in this order) | 1080×1920 |
| `aab/*.aab` | App bundle (git-ignored; rebuild with `npx eas-cli build -p android --profile production`) | |

The screenshots are real captures of the app's screens (web build of the same code, demo car).
