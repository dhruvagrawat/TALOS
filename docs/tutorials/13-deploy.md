# Tutorial 13: Deploy the website and simulators to Vercel

> **Time:** 10 minutes · **You need:** a GitHub fork of the repository and a free [Vercel](https://vercel.com) account · **You'll learn:** what the static build contains, and how to deploy it to Vercel or any other static host.

Everything that runs in a browser deploys as one static site: the website with its documentation and these tutorials at `/`, the Delhi and grid simulators, the driver app and the camera node. The brain is WebAssembly, so no server is needed. (TALOS Core and Fleet are servers, and run on your own machine or in the car: [Deployment](../DEPLOYMENT.md).)

## 1. Build it locally first

```bash
npm run build:web
# prerender: 40 pages, 32 docs → apps/site/dist
# built _site/: about 11,100 files, about 71 MB (website at /, Delhi simulator at /apps/web/sim/delhi.html)
```

Preview exactly what will be deployed:

```bash
cd _site && python3 -m http.server 4300
```

Then open <http://localhost:4300>. Check the home page, `/docs/`, `/contribute/` and `/apps/web/sim/delhi.html`.

What's inside `_site/`:

| Path | What |
| --- | --- |
| `/`, `/docs/…`, `/contribute/`, … | The website (`apps/site`), prerendered to static HTML: each page has its own title, description, Open Graph card and structured data, plus `sitemap.xml` and `robots.txt` |
| `/apps/web/sim/delhi.html` | The Delhi simulator and its compiled world (nearly all of the 71 MB: 10,959 tiles) |
| `/apps/web/sim/`, `/apps/web/app/`, `/apps/web/camera/` | Grid simulator, driver app, camera node |
| `/packages/…` | The brain (`.wasm`) and the JavaScript modules the apps import |

## 2. Deploy to Vercel

1. Push your fork to GitHub.
2. In Vercel: **Add New → Project → Import** your fork.
3. Leave every setting as it is: [`vercel.json`](../../vercel.json) already sets the install command (`npm ci`), the build command (`node scripts/build-web.mjs`), the output directory (`_site`), the redirects and the cache headers.
4. **Deploy.**

Or use the **Deploy with Vercel** button at the top of the [README](../../README.md).

Every push to your default branch then redeploys, and every pull request gets a preview URL.

## 3. Your own domain

In the Vercel project: **Settings → Domains → Add**, then follow the DNS instructions. Then point canonical links, the sitemap and social cards at it:

- set the environment variable `SITE_URL=https://your.domain` in **Settings → Environment Variables**;
- change `url` in [`apps/site/src/lib/site.ts`](../../apps/site/src/lib/site.ts).

## 4. Other static hosts

`_site/` is plain files. To serve it anywhere (Netlify, Cloudflare Pages, GitHub Pages, S3, nginx…):

- **build command:** `npm ci && node scripts/build-web.mjs`; **publish directory:** `_site`;
- serve `.wasm` as `application/wasm` (most hosts already do);
- optionally add the short links from `vercel.json`: `/drive` → `/apps/web/sim/delhi.html`, `/app` → `/apps/web/app/`, `/camera` → `/apps/web/camera/`.

## Check it worked

- `https://<your-project>.vercel.app/` shows the website, and `/drive` opens the Delhi simulator.
- `https://<your-project>.vercel.app/sitemap.xml` lists every page.
- The browser console on `/drive` shows no errors, and the brain panel says "Rust → WebAssembly".

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Build fails: "prerender: missing docs: …" | The website prerenders the Markdown files listed in `apps/site/scripts/prerender.mjs`; one of them was moved or deleted. Restore it or update the list |
| Simulator: "Could not load the delhi map from worlds/delhi" | The deployment is missing `apps/web/sim/worlds/delhi/`. Check that your fork has the files: a partial clone or Git LFS settings can drop them |
| `.wasm` fails to load: "incorrect MIME type" | Serve it as `application/wasm` (vercel.json does this) |
| Upload size limits on another host | The world is about 11,000 small files. Hosts with file-count limits may need `?worldUrl=` pointing at a CDN copy of `worlds/delhi/` |

That's the last tutorial. To contribute what you've built, see [Contributing](../../CONTRIBUTING.md).
