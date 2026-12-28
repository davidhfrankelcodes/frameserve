# Frameserve 📸

**A digital photo frame served over the web.**

Frameserve turns a folder of photos into a full-screen slideshow you can open in any browser: TVs, tablets, old laptops, wall displays and kiosks. There are no galleries, uploads or databases. The photos folder is the source of truth.

This is a fork of [davidhfrankelcodes/frameserve](https://github.com/davidhfrankelcodes/frameserve).

## What's changed in this fork

- **Photo grids:** up to 16 across and 8 high.
- **Transition time:** adjustable from 0 to 10 seconds.
- **One-at-a-time changes:** one vertical photo is replaced while the others stay, in a random position.
- **Subfolders:** photos in all subfolders are included.
- **Better shuffle:** photos already shown are remembered in the browser, even across reloads, to cut down on repeats.
- **Random transitions:** fades, slides, wipes, flips, spins and more. When several photos change together, each gets a different one.
- **Blurred background:** optional, instead of black.
- **Ken Burns effect:** a slow zoom and pan on each photo.
- **Click or tap to navigate:** right half for forward, left half for back.
- **Settings page:** change everything at `/admin`, plus an on-screen menu.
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
   - **Path:** container `/config` to `/mnt/user/appdata/frameserve`, read/write. First run `mkdir -p /mnt/user/appdata/frameserve && chown 65532:65532 /mnt/user/appdata/frameserve`
   - **Variables:** `AUTH_TOKEN` and optionally `ADMIN_PASSWORD`
3. Click **Apply**.

To update, repeat step 1, then apply the container again.

## Settings

Open `/admin`, or tap or move the mouse to show the **☰** button and choose **All settings**. Saved changes reach every screen within a few seconds.

The **☰** menu (or the **M** key) also sets 1 to 16 photos across and 1 to 8 rows for that screen only, along with seconds between changes, transition time, Ken Burns, background and photo fit. It also has a full screen button (not available on iPhone). **Use default** goes back to the server settings. URL options override both.

Settings are stored in `/config/settings.json`, so keep `/config` on a volume.

| Container variable | What it does |
|---|---|
| `AUTH_TOKEN` | Password for the whole app |
| `ADMIN_PASSWORD` | Extra password for the settings page (any user name) |

Older variables such as `IMAGES_PER_SLIDE` still set the starting values until you first save.

**Photos changed at once** is **All** or 1 to 7. **All** changes the whole screen. Photos that change together start at slightly different, random moments.

**Border between photos** applies when photo fit is **Fill the space**, and never goes around the outside. Set the width to 0 for none.

**Outside border** is a separate, optional frame around the screen, with its own width and color.

**Background** can be black, white, dark grey, light grey or blur.

## Per-screen URL options

These override the server settings for one device, for example `/?count=3&seconds=20&bg=blur`.

| Option | Values |
|---|---|
| `count` (across) | `1` to `16` |
| `rows` | `1` to `8` |
| `duration` | transition seconds, `0` to `10` |
| `seconds` | `0.07` to `3600` |
| `shuffle` | `1` or `0` |
| `kenburns` | same values as `KEN_BURNS` |
| `transition` | same values as `TRANSITION` |
| `bg` | `black`, `white`, `darkgrey`, `lightgrey`, `blur` |
| `changes` | `all`, or `1` to `7` |
| `outer` | `1` or `0` (outside border) |
| `outerwidth` | `0` to `100` pixels |
| `outercolor` | `black`, `white`, `darkgrey`, `lightgrey` |
| `border` | `0` to `50` pixels (crop mode) |
| `bordercolor` | `black`, `white`, `darkgrey`, `lightgrey` |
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
- With 1 row, only vertical photos sit side by side, on landscape screens. Horizontal photos show on their own.
- With 2 or more rows, all photos fill the grid. When the frames are taller than wide, a wide photo takes two of them. Set photo fit to **Fill the space** to remove gaps (this crops).
- A transition is never longer than 90% of the time between changes.
- A vertical photo may be reused to fill an empty spot.

## Troubleshooting

- **Settings will not save:** `/config` must be writable by user `65532`.
- **Settings have no effect:** check for URL options or a menu choice on that screen.
- **No pictures:** add `?hud=1` to see the status message, and check the container logs.
- **Choppy animation on older devices:** use a smaller grid, or turn off Ken Burns or blur.

## Endpoints

| Path | Purpose |
|---|---|
| `/` | Slideshow |
| `/info` | Usage help |
| `/api/photos` | List of photos |
| `/admin` | Settings page |
| `/api/config` | Current settings |
| `/api/settings` | Save settings (POST) |
| `/photos/<path>` | Image files |
| `/healthz` | Health check (no password) |
