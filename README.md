# Frameserve 📸

**A digital photo frame served over the web.**

Frameserve turns a folder of photos into a full-screen slideshow you can open in any browser: TVs, tablets, old laptops, wall displays and kiosks. There are no galleries, uploads or databases. The photos folder is the source of truth.

This is a fork of [davidhfrankelcodes/frameserve](https://github.com/davidhfrankelcodes/frameserve).

## What's changed in this fork

- **Side-by-side vertical photos:** 2 or 3 across on landscape screens.
- **One-at-a-time changes:** one vertical photo is replaced while the others stay, in a random position.
- **Subfolders:** photos in all subfolders are included.
- **Better shuffle:** photos already shown are remembered in the browser, even across reloads, to cut down on repeats.
- **Random transitions:** fade, slides, zoom and wipe.
- **Blurred background:** optional, instead of black.
- **Ken Burns effect:** a slow zoom and pan on each photo.
- **Click or tap to navigate:** right half for forward, left half for back.
- **Server settings:** configure the slideshow with environment variables.
- **Bug fix:** `order=name_asc` now sorts correctly.

The published `davidhfrankelcodes/frameserve` Docker image does **not** include these changes. You need to build this fork yourself.

## Quick start (Docker Compose)

```bash
git clone https://github.com/YOURNAME/frameserve.git
cd frameserve
mkdir -p photos          # add your pictures here; subfolders are fine
docker compose up -d --build
```

Open `http://<your-server>:8080/?token=YOURTOKEN` once on each device.

**Set your own token.** The compose file's default is `change-me-to-your-password`. Put your own in a `.env` file next to `docker-compose.yaml`:

```
AUTH_TOKEN=some-long-random-string
HOST_PORT=8080
```

## Unraid

1. In the Unraid terminal, download and build the image:
   ```bash
   mkdir -p /mnt/user/appdata/frameserve-src
   cd /mnt/user/appdata/frameserve-src
   wget -qO- https://github.com/YOURNAME/frameserve/archive/refs/heads/main.tar.gz | tar xz --strip-components=1
   docker build -t frameserve-pairs .
   ```
2. On the **Docker** tab, add or edit the container:
   - **Repository:** `frameserve-pairs`
   - **Port:** container `80` to host `8080`
   - **Path:** container `/photos` to your picture share, read-only
   - **Variables:** any settings from the table below, plus `AUTH_TOKEN` if you want a password
3. Click **Apply**.

To update, repeat step 1, then apply the container again.

## Settings

| Variable | Values | Default | What it does |
|---|---|---|---|
| `IMAGES_PER_SLIDE` | `1`, `2`, `3` | `2` | Vertical photos side by side (`1` turns it off) |
| `SLIDE_SECONDS` | `1` to `3600` | `10` | Delay between changes |
| `SHUFFLE` | `true`, `false` | `true` | Random order, or newest first |
| `ONE_AT_A_TIME` | `true`, `false` | `true` | Replace one vertical photo at a time |
| `TRANSITION` | `random`, `fade`, `slide`, `slide-right`, `slide-up`, `zoom`, `wipe`, `none` | `random` | Animation between photos |
| `BACKGROUND` | `black`, `blur` | `black` | What fills the space around photos |
| `KEN_BURNS` | `off`, `subtle`, `medium`, `strong`, `extreme` | `medium` | Strength of the slow zoom and pan |
| `AUTH_TOKEN` | any string | none (Compose file sets one) | Shared password |

With one-at-a-time on, `SLIDE_SECONDS` is the time between single swaps. With 3 across and 10 seconds, each photo stays up about 30 seconds.

## Per-screen URL options

These override the server settings for one device, for example `/?count=3&seconds=20&bg=blur`.

| Option | Values |
|---|---|
| `count` | `1`, `2`, `3` |
| `seconds` | `1` to `3600` |
| `shuffle`, `single` | `1` or `0` |
| `kenburns` | same values as `KEN_BURNS` |
| `transition` | same values as `TRANSITION` |
| `bg` | `black`, `blur` |
| `fit` | `contain` (default), `cover` |
| `order` | `mtime_desc` (default), `mtime_asc`, `name_asc`, `name_desc` |
| `refresh` | seconds between folder re-scans (default `60`) |
| `hud` | `1` shows the status overlay |
| `awake` | `0` stops requesting that the screen stay on |

## Controls

| Input | Action |
|---|---|
| Click or tap right half, or **→** | Forward |
| Click or tap left half, or **←** | Back |
| **Space** | Pause or resume |
| **F** | Fullscreen |
| **H** | Show or hide the status overlay |

## Phones and tablets

- **Keeping the screen on needs HTTPS.** Browsers only allow the Wake Lock feature over HTTPS (or `localhost`), so put Frameserve behind a reverse proxy with a trusted certificate.
- **Tap once** after the page loads to go fullscreen. Later taps move forward or back.
- If you leave fullscreen or reload the page, tap once again.
- On Android, choose **Add to Home screen** in Chrome to open it like an app.
- Battery saver can override keep-awake. Keep a wall-mounted device plugged in.
- `?fullscreen=0` turns off fullscreen and `?awake=0` turns off keep-awake.

### Reverse proxy

Point the proxy at `http://<your-server>:8080` and have it send the `X-Forwarded-Proto` header (most do by default). Serve Frameserve at the root of its own hostname, such as `frame.example.com`, not under a subfolder. Set `AUTH_TOKEN`, especially if the address is reachable from the internet.

## Photos

- Formats: JPG, PNG, WebP and GIF. HEIC is not supported.
- Hidden files and folders, and Synology `@eaDir` folders, are skipped.
- Symlinked folders are not followed.
- Side-by-side needs vertical photos on a landscape screen. Horizontal photos show on their own.
- A vertical photo may be reused to fill an empty spot.

## Troubleshooting

- **Settings have no effect:** open `/api/config`. A `404` means an old image is still running, so rebuild and recreate the container.
- **No pictures:** add `?hud=1` to see the status message, and check the container logs.
- **Choppy animation on older devices:** set `KEN_BURNS=off` or `BACKGROUND=black`.

## Endpoints

| Path | Purpose |
|---|---|
| `/` | Slideshow |
| `/info` | Usage help |
| `/api/photos` | List of photos |
| `/api/config` | Current server settings |
| `/photos/<path>` | Image files |
| `/healthz` | Health check (no password) |
