(() => {
  const slideA = document.getElementById("slideA");
  const slideB = document.getElementById("slideB");
  const hud = document.getElementById("hud");
  const statusEl = document.getElementById("status");

  // Query params (client-side only):
  //  - seconds=10
  //  - shuffle=1
  //  - fit=contain|cover
  //  - hud=1
  //  - order=mtime_desc|mtime_asc|name_asc|name_desc
  //  - refresh=60 (seconds to re-fetch list)
  //  - awake=1 (request Screen Wake Lock; default on)
  //  - transition=fade|none|slide (default: fade)
  //  - pair=1 (show two vertical photos side by side; default on)
  // Each effect animates the incoming slide over the outgoing one.
  const EFFECTS = {
    fade: [{ opacity: 0 }, { opacity: 1 }],
    slide: [{ transform: "translateX(100%)" }, { transform: "translateX(0)" }],
    "slide-right": [{ transform: "translateX(-100%)" }, { transform: "translateX(0)" }],
    "slide-up": [{ transform: "translateY(100%)" }, { transform: "translateY(0)" }],
    zoom: [{ opacity: 0, transform: "scale(1.25)" }, { opacity: 1, transform: "scale(1)" }],
    wipe: [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }],
  };
  let lastEffect = "";

  const params = new URLSearchParams(location.search);

  // Defaults come from the server (/api/config); URL params override them.
  let seconds = 10;
  let shuffle = true;
  let count = 2;
  let single = true;   // replace one vertical photo at a time
  let kenBurns = "medium";
  let shown = [];      // photos currently on screen
  const fit = (params.get("fit") || "contain").toLowerCase();
  const showHud = truthy(params.get("hud"), false);
  const order = (params.get("order") || "mtime_desc");
  const refreshSeconds = clampInt(params.get("refresh"), 60, 5, 3600);
  const keepAwake = truthy(params.get("awake"), true);
  let transition = "random";
  let background = "black";

  const stage = document.getElementById("stage");
  if (fit === "cover") stage.classList.add("fit-cover");

  if (!showHud) hud.classList.add("hidden");
  else hud.classList.remove("hidden");

  let photos = [];
  let queue = [];     // photos still to show in this cycle
  let history = [];   // slides already shown (1 or 2 photos each)
  let pos = -1;       // current position in history
  let busy = false;
  const portraitCache = new Map(); // url -> true | false | null (unloadable)
  let paused = false;
  let active = "A";
  let timer = null;
  let lastListHash = "";

  // ---- Wake Lock (best-effort; OS/browser may still dim/sleep) ----
  let wakeLock = null;

  async function requestWakeLock() {
    if (!keepAwake) return;
    if (!("wakeLock" in navigator)) {
      console.debug("Wake Lock API not supported");
      return;
    }

    // If we already have one, don't spam requests
    if (wakeLock) return;

    try {
      wakeLock = await navigator.wakeLock.request("screen");
      console.debug("Wake lock acquired");

      wakeLock.addEventListener("release", () => {
        console.debug("Wake lock released");
        wakeLock = null;
      });
    } catch (err) {
      console.warn("Wake lock request failed:", err);
      wakeLock = null;
    }
  }

  // Browsers commonly release wake locks when the tab loses visibility.
  document.addEventListener("visibilitychange", () => {
    if (!keepAwake) return;

    if (document.visibilityState === "visible") {
      requestWakeLock();
    } else {
      // We don't need to do anything here; release events will fire if it releases.
      // But we clear our reference to avoid thinking it's still held.
      wakeLock = null;
    }
  });
  // ---------------------------------------------------------------

  function setStatus(msg) {
    statusEl.textContent = msg;
  }

  function clampInt(v, def, min, max) {
    const n = parseInt(v, 10);
    if (Number.isNaN(n)) return def;
    return Math.max(min, Math.min(max, n));
  }

  function truthy(v, def) {
    if (v === null || v === undefined) return def;
    const s = String(v).toLowerCase().trim();
    return (s === "1" || s === "true" || s === "yes" || s === "on");
  }

  function validTransition(v) {
    const s = (v || "").toLowerCase().trim();
    return (s === "none" || s === "random" || Object.prototype.hasOwnProperty.call(EFFECTS, s)) ? s : "random";
  }

  const currentSlide = () => (active === "A" ? slideA : slideB);
  const nextSlide = () => (active === "A" ? slideB : slideA);

  function swapLayers() {
    const cur = currentSlide();
    const nxt = nextSlide();
    cur.classList.remove("visible");
    cur.classList.add("under");
    nxt.classList.remove("under");
    nxt.classList.add("visible");
    active = (active === "A") ? "B" : "A";
  }

  // Loads the photo and reports its orientation. Browsers apply EXIF rotation.
  function isPortrait(photo) {
    if (portraitCache.has(photo.url)) return Promise.resolve(portraitCache.get(photo.url));
    return new Promise((resolve) => {
      const i = new Image();
      const done = (v) => { portraitCache.set(photo.url, v); resolve(v); };
      i.onload = () => done(i.naturalHeight > i.naturalWidth);
      i.onerror = () => resolve(null);
      i.src = photo.url;
    });
  }

  // Names shown in the current cycle, oldest first. Saved so reloads don't restart it.
  const SEEN_KEY = "frameserve.seen";
  let seen = new Set();
  try { seen = new Set(JSON.parse(localStorage.getItem(SEEN_KEY)) || []); } catch {}

  function markSeen(slide) {
    for (const p of slide) { seen.delete(p.name); seen.add(p.name); }
    queue = queue.filter(p => !slide.some(s => s.name === p.name));
    try { localStorage.setItem(SEEN_KEY, JSON.stringify([...seen])); } catch {}
  }

  function refill() {
    queue = photos.slice();
    if (shuffle) {
      queue = photos.filter(p => !seen.has(p.name));
      if (!queue.length) { // everything has been shown: start a new cycle
        const last = new Set((history[history.length - 1] || []).map(p => p.name));
        seen.clear();
        queue = photos.filter(p => photos.length <= 2 || !last.has(p.name));
      }
    }
    if (!shuffle) return;
    for (let i = queue.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [queue[i], queue[j]] = [queue[j], queue[i]];
    }
  }

  // Takes the next photo, plus a partner if both are vertical.
  async function buildSlide() {
    for (let tries = 0; tries <= photos.length; tries++) {
      if (!queue.length) refill();
      const first = queue.shift();
      if (!first) return null;
      const portrait = await isPortrait(first);
      if (portrait === null) continue; // broken file: skip
      const slide = [first];
      if (!portrait || window.innerWidth <= window.innerHeight) return slide;

      // Fill the slide with photos not yet shown in this cycle.
      for (let i = 0; i < queue.length && slide.length < count; i++) {
        if (await isPortrait(queue[i])) { slide.push(queue.splice(i, 1)[0]); i--; }
      }
      // Not enough left: reuse the ones shown longest ago.
      const byName = new Map(photos.map(p => [p.name, p]));
      for (const name of [...seen]) {
        if (slide.length >= count) break;
        const p = byName.get(name);
        if (p && !slide.some(x => x.name === name) && await isPortrait(p)) slide.push(p);
      }
      return slide;
    }
    return null;
  }

  // Replaces one photo of the current set. Returns null when the whole screen should change.
  async function buildStep() {
    const prev = history[history.length - 1];
    if (!single || count < 2 || !prev || prev.length !== count) return null;
    if (window.innerWidth <= window.innerHeight) return null;
    if (!queue.length) refill();
    const changes = prev.changes || 0;

    // After a while, give horizontal photos their turn.
    if (changes >= count * 2) {
      for (let i = 0; i < queue.length; i++) {
        if (await isPortrait(queue[i]) === false) return queue.splice(i, 1);
      }
    }
    for (let i = 0; i < queue.length; i++) {
      if (prev.some(p => p.name === queue[i].name) || !await isPortrait(queue[i])) continue;
      const slide = prev.slice();
      // Random position. Each one changes once per round, in a new order each time.
      let bag = (prev.bag || []).slice();
      if (!bag.length) bag = [...Array(count).keys()];
      let choices = bag.filter(n => count < 3 || n !== prev.last);
      if (!choices.length) choices = bag;
      const slot = choices[Math.floor(Math.random() * choices.length)];
      slide[slot] = queue.splice(i, 1)[0];
      slide.bag = bag.filter(n => n !== slot);
      slide.last = slot;
      slide.changes = changes + 1;
      return slide;
    }
    return null;
  }

  function updateStatus() {
    const names = (history[pos] || []).map(p => p.name).join(" + ");
    setStatus(`${names} • ${photos.length} photos • ${paused ? "paused" : seconds + "s"} • ${shuffle ? "shuffle" : "ordered"} • fit=${fit}`);
  }

  // zoom = largest scale; drift = largest pan in percent (kept small enough to hide edges).
  const KEN_BURNS_LEVELS = {
    off: null,
    subtle: { zoom: 1.06, drift: 1 },
    medium: { zoom: 1.12, drift: 2 },
    strong: { zoom: 1.25, drift: 5 },
    extreme: { zoom: 1.4, drift: 8 },
  };

  function kenBurnsLevel(v) {
    const s = String(v || "").toLowerCase().trim();
    if (["0", "false", "no", "off"].indexOf(s) !== -1) return "off";
    return Object.prototype.hasOwnProperty.call(KEN_BURNS_LEVELS, s) ? s : "medium"; // includes "true"/"1"
  }

  // Slow zoom and drift that runs for as long as the photo is on screen.
  function startKenBurns(img) {
    const level = KEN_BURNS_LEVELS[kenBurns];
    if (!level || !img.animate) return;
    const drift = () => ((Math.random() * 2 - 1) * level.drift).toFixed(2) + "%";
    const frames = [
      { transform: "scale(1) translate(0, 0)" },
      { transform: `scale(${level.zoom}) translate(${drift()}, ${drift()})` },
    ];
    if (Math.random() < 0.5) frames.reverse(); // zoom out instead of in
    img.animate(frames, {
      duration: Math.min(40, Math.max(12, seconds * (single ? count : 1))) * 1000,
      iterations: Infinity,
      direction: "alternate",
      easing: "ease-in-out",
    });
  }

  async function makeLayer(p) {
    const layer = document.createElement("div");
    layer.className = "layer";
    const img = document.createElement("img");
    img.className = "photo";
    img.alt = "";
    img.src = p.url;
    if (background === "blur") {
      const back = img.cloneNode();
      back.className = "backdrop";
      layer.appendChild(back);
    }
    layer.appendChild(img);
    startKenBurns(img);
    await img.decode().catch(() => {});
    return layer;
  }

  function pickEffect() {
    let name = transition;
    if (name === "random") {
      const choices = Object.keys(EFFECTS).filter(n => n !== lastEffect);
      name = choices[Math.floor(Math.random() * choices.length)];
    }
    lastEffect = name;
    return EFFECTS[name];
  }

  async function render(slide) {
    const changed = slide.map((p, i) => i).filter(i => !shown[i] || shown[i].url !== slide[i].url);
    const oneOnly = single && slide.length > 1 && slide.length === shown.length && changed.length === 1;
    const effect = pickEffect();

    if (oneOnly) {
      // Animate just the cell that changes; the others stay put.
      const cell = currentSlide().children[changed[0]];
      const layer = await makeLayer(slide[changed[0]]);
      cell.appendChild(layer);
      if (effect && layer.animate) layer.animate(effect, { duration: 900, easing: "ease-in-out" });
      setTimeout(() => { while (cell.lastChild && cell.firstChild !== layer && layer.parentNode === cell) cell.removeChild(cell.firstChild); }, 950);
    } else {
      const layers = await Promise.all(slide.map(makeLayer));
      const target = nextSlide();
      target.textContent = "";
      for (const layer of layers) {
        const cell = document.createElement("div");
        cell.className = "cell";
        cell.appendChild(layer);
        target.appendChild(cell);
      }
      swapLayers();
      if (effect && target.animate) target.animate(effect, { duration: 900, easing: "ease-in-out" });
    }
    shown = slide;
    updateStatus();
  }

  // step: +1 for next, -1 for previous
  async function show(step) {
    if (busy || !photos.length) return;
    busy = true;
    try {
      if (step < 0) {
        if (pos <= 0) return;
        pos--;
      } else if (pos < history.length - 1) {
        pos++;
      } else {
        const slide = await buildStep() || await buildSlide();
        if (!slide) return;
        history.push(slide);
        markSeen(slide);
        if (history.length > 100) history.shift();
        pos = history.length - 1;
      }
      await render(history[pos]);
    } finally {
      busy = false;
    }
  }

  function startTimer() {
    stopTimer();
    timer = setInterval(() => {
      if (paused) return;
      show(1);
    }, seconds * 1000);
  }

  function stopTimer() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  async function fetchPhotos() {
    const url = new URL("/api/photos", location.origin);
    url.searchParams.set("order", order);

    const res = await fetch(url.toString(), { cache: "no-store" });
    if (!res.ok) throw new Error(`api returned ${res.status}`);
    const data = await res.json();
    const list = data.photos || [];

    // Create a simple hash signature to detect changes
    const signature = JSON.stringify(list.map(p => [p.name, p.mtime]));

    photos = list;
    lastListHash = signature;
  }

  function refreshListPeriodically() {
    setInterval(async () => {
      try {
        const before = new Set(photos.map(p => p.url));
        const oldHash = lastListHash;
        await fetchPhotos();
        if (lastListHash === oldHash) return;

        const now = new Set(photos.map(p => p.url));
        const added = photos.filter(p => !before.has(p.url));
        queue = queue.filter(p => now.has(p.url));
        if (shuffle) {
          for (const p of added) queue.splice(Math.floor(Math.random() * (queue.length + 1)), 0, p);
        } else {
          queue.unshift(...added);
        }
        history = history.filter(s => s.every(p => now.has(p.url)));
        pos = history.length - 1;
      } catch {
        // ignore
      }
    }, refreshSeconds * 1000);
  }

  // ---- Phones and tablets ----
  const isTouch = window.matchMedia("(pointer: coarse)").matches;
  const wantFullscreen = truthy(params.get("fullscreen"), true);
  const awakeVideo = document.getElementById("awakeVideo");

  // Both of these are only allowed by browsers in response to a tap.
  // Returns true if this tap was needed to set them up.
  function setUpMobile() {
    if (!isTouch) return false;
    let used = false;
    const root = document.documentElement;
    const installed = window.matchMedia("(display-mode: fullscreen)").matches;
    const enter = root.requestFullscreen || root.webkitRequestFullscreen;
    if (wantFullscreen && !installed && enter && !document.fullscreenElement && !document.webkitFullscreenElement) {
      Promise.resolve(enter.call(root, { navigationUI: "hide" })).catch(() => {});
      used = true;
    }
    if (keepAwake && awakeVideo.paused) {
      Promise.resolve(awakeVideo.play()).catch((err) => console.warn("Keep-awake video failed:", err));
      used = true;
    }
    return used;
  }

  document.addEventListener("visibilitychange", () => {
    // Resume after switching apps, if it was already started.
    if (document.visibilityState === "visible" && awakeVideo.currentTime > 0) {
      Promise.resolve(awakeVideo.play()).catch(() => {});
    }
  });

  // Click or tap: right half goes forward, left half goes back.
  function bindClicks() {
    stage.addEventListener("click", async (e) => {
      if (hud.contains(e.target)) return;
      requestWakeLock();
      if (setUpMobile()) return; // first tap only sets up the screen
      startTimer(); // give the chosen photo its full time
      await show(e.clientX >= window.innerWidth / 2 ? 1 : -1);
    });
  }

  function bindKeys() {
    window.addEventListener("keydown", async (e) => {
      if (e.key === " " || e.code === "Space") {
        e.preventDefault();
        paused = !paused;
        updateStatus();
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        await show(1);
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        await show(-1);
        return;
      }
      if (e.key.toLowerCase() === "f") {
        e.preventDefault();
        if (!document.fullscreenElement) {
          document.documentElement.requestFullscreen?.();
        } else {
          document.exitFullscreen?.();
        }
        return;
      }
      if (e.key.toLowerCase() === "h") {
        e.preventDefault();
        hud.classList.toggle("hidden");
        return;
      }
    });
  }

  async function loadConfig() {
    let cfg = {};
    try {
      const res = await fetch("/api/config", { cache: "no-store" });
      if (res.ok) cfg = await res.json();
    } catch {
      // keep built-in defaults
    }
    seconds = clampInt(params.get("seconds"), cfg.seconds || 10, 1, 3600);
    shuffle = truthy(params.get("shuffle"), cfg.shuffle ?? true);
    count = clampInt(params.get("count"), cfg.count || 2, 1, 3);
    if (!truthy(params.get("pair"), true)) count = 1;
    transition = validTransition(params.get("transition") || cfg.transition);
    single = truthy(params.get("single"), cfg.single ?? true);
    kenBurns = kenBurnsLevel(params.get("kenburns") || cfg.kenburns);
    background = (params.get("bg") || cfg.background || "black").toLowerCase();
  }

  async function boot() {
    await loadConfig();
    bindKeys();
    bindClicks();

    // Best-effort attempt to keep screen awake while visible.
    // Note: Some platforms require user interaction or may ignore due to power settings.
    requestWakeLock();

    try {
      setStatus("Loading photos…");
      await fetchPhotos();

      if (!photos.length) {
        setStatus("No photos found in /photos (mount your directory).");
        hud.classList.remove("hidden");
      } else {
        await show(1);
      }

      startTimer();
      refreshListPeriodically();
    } catch (err) {
      setStatus(`Error: ${err.message}`);
      hud.classList.remove("hidden");
    }
  }

  boot();
})();
