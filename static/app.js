(() => {
  const slideA = document.getElementById("slideA");
  const slideB = document.getElementById("slideB");
  const hud = document.getElementById("hud");
  const statusEl = document.getElementById("status");

  // Settings come from /api/config (edited on /admin). The on-screen menu
  // overrides the photo count for this device, and URL options override both:
  // count, rows, changes, border, bordercolor, outer, outerwidth, outercolor, duration, seconds, shuffle, single, order, transition, bg, kenburns, fit,
  // refresh, hud, awake, fullscreen.

  // Each effect animates the incoming slide over the outgoing one.
  const EFFECTS = {
    fade: [{ opacity: 0 }, { opacity: 1 }],
    slide: [{ transform: "translateX(100%)" }, { transform: "translateX(0)" }],
    "slide-right": [{ transform: "translateX(-100%)" }, { transform: "translateX(0)" }],
    "slide-up": [{ transform: "translateY(100%)" }, { transform: "translateY(0)" }],
    zoom: [{ opacity: 0, transform: "scale(1.25)" }, { opacity: 1, transform: "scale(1)" }],
    wipe: [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }],
  };
  const from = (start, end) => [start, end];
  const clip = (start, end) => from({ clipPath: start }, { clipPath: end });
  const move = (start, end = "none") => from({ transform: start }, { transform: end });
  const appear = (start, extra = {}) => from({ opacity: 0, transform: start, ...extra }, { opacity: 1, transform: "none", ...(extra.filter ? { filter: "none" } : {}) });
  Object.assign(EFFECTS, {
    "slide-down": move("translateY(-100%)"),
    "slide-corner": move("translate(-100%, -100%)"),
    "slide-corner-up": move("translate(100%, 100%)"),
    "zoom-out": appear("scale(0.4)"),
    "wipe-left": clip("inset(0 0 0 100%)", "inset(0 0 0 0)"),
    "wipe-up": clip("inset(100% 0 0 0)", "inset(0 0 0 0)"),
    "wipe-down": clip("inset(0 0 100% 0)", "inset(0 0 0 0)"),
    "split-wide": clip("inset(0 50% 0 50%)", "inset(0 0 0 0)"),
    "split-tall": clip("inset(50% 0 50% 0)", "inset(0 0 0 0)"),
    circle: clip("circle(0% at 50% 50%)", "circle(75% at 50% 50%)"),
    diamond: clip("polygon(50% 50%, 50% 50%, 50% 50%, 50% 50%)", "polygon(50% -50%, 150% 50%, 50% 150%, -50% 50%)"),
    "flip-sideways": appear("perspective(900px) rotateY(90deg)"),
    "flip-over": appear("perspective(900px) rotateX(90deg)"),
    spin: appear("rotate(-180deg) scale(0.3)"),
    swing: appear("rotate(15deg) scale(1.1)"),
    grow: appear("scale(0.1)"),
    "blur-in": appear("none", { filter: "blur(24px)" }),
  });
  let lastEffect = "";

  const params = new URLSearchParams(location.search);

  // Defaults come from the server (/api/config); URL params override them.
  const COUNT_KEY = "frameserve.count";
  const ROWS_KEY = "frameserve.rows";
  const CHANGES_KEY = "frameserve.changes";
  const COLORS = { black: "#000", white: "#fff", darkgrey: "#333", lightgrey: "#ccc" };
  let changesAtOnce = 1;
  const TIME_KEYS = { seconds: "frameserve.seconds", duration: "frameserve.duration" };
  const CHOICE_KEYS = { kenburns: "frameserve.kenburns", bg: "frameserve.bg", fit: "frameserve.fit" };
  const fullscreenButton = document.getElementById("menuFullscreen");
  const timeInputs = [...document.getElementById("menu").querySelectorAll("input[data-key]")];
  const stage = document.getElementById("stage");
  const menu = document.getElementById("menu");
  const menuButton = document.getElementById("menuButton");

  let rows, total, durationMs;
  let seconds, shuffle, count, single, kenBurns, transition, background;
  let fit, order, refreshSeconds, showHud, keepAwake, wantFullscreen;
  let serverConfig = {};
  let configText = "";
  let refreshTimer = null;
  let shown = [];      // photos currently on screen

  function deviceValue(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }

  function applyConfig() {
    const cfg = serverConfig;
    const pick = (name, key) => params.get(name) ?? cfg[key || name];
    const bool = (name, def) => truthy(params.get(name), cfg[name] ?? def);
    const every = parseFloat(params.get("seconds") ?? deviceValue(TIME_KEYS.seconds) ?? cfg.seconds);
    seconds = Number.isFinite(every) ? Math.max(0.07, Math.min(3600, every)) : 10;
    count = clampInt(params.get("count") ?? deviceValue(COUNT_KEY) ?? cfg.count, 2, 1, 16);
    rows = clampInt(params.get("rows") ?? deviceValue(ROWS_KEY) ?? cfg.rows, 1, 1, 8);
    if (!truthy(params.get("pair"), true)) count = rows = 1;
    total = count * rows;
    const wanted = parseFloat(params.get("duration") ?? deviceValue(TIME_KEYS.duration) ?? cfg.duration);
    // Never longer than the time between changes.
    durationMs = Math.min(Number.isFinite(wanted) ? Math.max(0, Math.min(10, wanted)) : 0.9, seconds * 0.9) * 1000;
    shuffle = bool("shuffle", true);
    // 0 (or "all") changes the whole screen.
    const chosen = params.get("changes") ?? (truthy(params.get("single"), true) ? deviceValue(CHANGES_KEY) ?? cfg.changes : 0);
    const n = chosen === "all" ? 0 : clampInt(chosen, 1, 0, 7);
    single = n > 0;
    changesAtOnce = Math.max(1, n);
    kenBurns = kenBurnsLevel(params.get("kenburns") ?? deviceValue(CHOICE_KEYS.kenburns) ?? cfg.kenburns);
    transition = validTransition(pick("transition"));
    background = String(params.get("bg") ?? deviceValue(CHOICE_KEYS.bg) ?? cfg.background ?? "black").toLowerCase();
    fit = String(params.get("fit") ?? deviceValue(CHOICE_KEYS.fit) ?? cfg.fit ?? "contain").toLowerCase();
    order = pick("order") || "mtime_desc";
    refreshSeconds = clampInt(pick("refresh"), 60, 5, 3600);
    showHud = bool("hud", false);
    keepAwake = bool("awake", true);
    wantFullscreen = bool("fullscreen", true);

    // Show the chosen values; the transition may be capped by the change time.
    for (const input of timeInputs) {
      input.value = input.dataset.key === "seconds" ? seconds : (Number.isFinite(wanted) ? wanted : 0.9);
    }

    document.getElementById("menuKenBurns").value = kenBurns;
    if (background !== "blur" && !COLORS[background]) background = "black";
    document.getElementById("menuBackground").value = background;
    stage.style.setProperty("--bg", COLORS[background] || "#000");
    stage.style.setProperty("--frame", COLORS[pick("bordercolor")] || "#000");
    stage.style.setProperty("--border", clampInt(pick("border"), 8, 0, 50) + "px");
    stage.style.setProperty("--outer", (bool("outer", false) ? clampInt(pick("outerwidth"), 20, 0, 100) : 0) + "px");
    stage.style.setProperty("--outer-color", COLORS[pick("outercolor")] || "#000");
    for (const b of menu.querySelectorAll("button[data-changes]")) {
      b.classList.toggle("selected", b.dataset.changes === (single ? String(changesAtOnce) : "all"));
    }

    document.getElementById("menuFit").value = fit === "cover" ? "cover" : "contain";

    stage.classList.toggle("fit-cover", fit === "cover");
    hud.classList.toggle("hidden", !showHud);
    for (const b of menu.querySelectorAll("button[data-count]")) {
      b.classList.toggle("selected", b.dataset.count === String(count));
    }
    for (const b of menu.querySelectorAll("button[data-rows]")) {
      b.classList.toggle("selected", b.dataset.rows === String(rows));
    }
  }

  let photos = [];
  let queue = [];     // photos still to show in this cycle
  let history = [];   // slides already shown (1 to 75 photos each)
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

  // One row tiles vertical photos on landscape screens only.
  // Two or more rows make a grid that takes any photo on any screen.
  const tiling = () => total > 1 && (rows > 1 || window.innerWidth > window.innerHeight);

  async function fitsTile(photo) {
    const portrait = await isPortrait(photo);
    return rows > 1 ? portrait !== null : portrait === true;
  }

  // In a grid of tall frames, a wide photo takes two frames side by side.
  const tallFrames = () => count > 1 && window.innerWidth / count < window.innerHeight / rows;

  async function spanOf(photo) {
    const portrait = await isPortrait(photo);
    if (portrait === null) return null; // broken file
    return !portrait && tallFrames() ? 2 : 1;
  }

  // Takes the first upcoming photo of the wanted width, else the one shown longest ago.
  async function takePhoto(maxSpan, onScreen) {
    for (let i = 0; i < queue.length; i++) {
      if (onScreen.has(queue[i].name)) continue;
      const span = await spanOf(queue[i]);
      if (span !== null && span <= maxSpan) return { ...queue.splice(i, 1)[0], span };
    }
    const byName = new Map(photos.map(p => [p.name, p]));
    for (const name of [...seen]) {
      const p = byName.get(name);
      if (!p || onScreen.has(name)) continue;
      const span = await spanOf(p);
      if (span !== null && span <= maxSpan) return { ...p, span };
    }
    return null;
  }

  // Fills the grid row by row, so wide photos never leave holes.
  async function buildGrid() {
    if (!queue.length) refill();
    const slide = [];
    const onScreen = new Set();
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < count;) {
        let item = await takePhoto(count - col, onScreen);
        if (!item) {
          // Only wide photos left for a single frame: use one anyway.
          item = await takePhoto(2, onScreen);
          if (item) item.span = 1;
        }
        if (!item) return slide.length ? slide : null;
        onScreen.add(item.name);
        slide.push({ ...item, row, col });
        col += item.span;
      }
    }
    slide.full = true;
    slide.tall = tallFrames();
    return slide;
  }

  // Changes one spot in the grid. A wide photo can replace two vertical ones
  // that sit together, and two vertical photos can replace a wide one.
  async function stepGrid(prev, locked) {
    const onScreen = new Set(prev.map(p => p.name));
    const step = (prev.step || 0) + 1;
    const age = (group) => Math.max(...group.map(p => p.since || 0));
    // Random, but only from the half that has been up longest.
    const choose = (groups) => {
      const sorted = groups.map(g => [age(g), Math.random(), g]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      return sorted[Math.floor(Math.random() * Math.ceil(sorted.length / 2))][2];
    };
    const wide = prev.filter(p => p.span === 2).map(p => [p]);
    const narrow = prev.filter(p => p.span === 1).map(p => [p]);
    const pairs = [];
    for (const [a] of narrow) {
      const next = narrow.find(([b]) => b.row === a.row && b.col === a.col + 1);
      if (next) pairs.push([a, next[0]]);
    }

    for (let i = 0; i < queue.length; i++) {
      if (onScreen.has(queue[i].name)) continue;
      const span = await spanOf(queue[i]);
      if (span === null) continue;
      const free = (group) => !group.some(p => locked.has(p.name));
      const groups = (span === 2 ? wide.concat(pairs) : narrow.concat(wide)).filter(free);
      if (!groups.length) continue;
      const item = { ...queue.splice(i, 1)[0], span };
      let out = choose(groups);
      let added = [item];
      if (span === 1 && out[0].span === 2) {
        onScreen.add(item.name);
        const second = await takePhoto(1, onScreen);
        if (second && second.span === 1) added.push(second);
        else if (narrow.some(free)) out = choose(narrow.filter(free));
        else { queue.unshift(item); return null; }
      }
      let col = out[0].col;
      added = added.map((p) => {
        const placed = { ...p, row: out[0].row, col, since: step };
        col += p.span;
        return placed;
      });
      const slide = prev.filter(p => out.indexOf(p) === -1).concat(added);
      slide.full = true;
      slide.tall = prev.tall;
      slide.step = step;
      return slide;
    }
    return null;
  }

  // Takes the next photo, plus enough others to fill the screen.
  async function buildSlide() {
    if (rows > 1) return buildGrid();
    for (let tries = 0; tries <= photos.length; tries++) {
      if (!queue.length) refill();
      const first = queue.shift();
      if (!first) return null;
      if (await isPortrait(first) === null) continue; // broken file: skip
      const slide = [first];
      if (!tiling() || !await fitsTile(first)) return slide;

      // Fill the slide with photos not yet shown in this cycle.
      for (let i = 0; i < queue.length && slide.length < total; i++) {
        if (await fitsTile(queue[i])) { slide.push(queue.splice(i, 1)[0]); i--; }
      }
      // Not enough left: reuse the ones shown longest ago.
      const byName = new Map(photos.map(p => [p.name, p]));
      for (const name of [...seen]) {
        if (slide.length >= total) break;
        const p = byName.get(name);
        if (p && !slide.some(x => x.name === name) && await fitsTile(p)) slide.push(p);
      }
      return slide;
    }
    return null;
  }

  // Replaces one photo of the current set. Returns null when the whole screen should change.
  async function buildOne(prev, locked) {
    if (!single || !tiling() || !prev) return null;
    if (rows > 1) {
      if (!prev.full || prev.tall !== tallFrames()) return null;
      if (!queue.length) refill();
      return stepGrid(prev, locked);
    }
    if (prev.length !== total) return null;
    if (!queue.length) refill();
    const changes = prev.changes || 0;

    // With one row, give horizontal photos their turn after a while.
    if (rows === 1 && !locked.size && changes >= total * 2) {
      for (let i = 0; i < queue.length; i++) {
        if (await isPortrait(queue[i]) === false) return queue.splice(i, 1);
      }
    }
    for (let i = 0; i < queue.length; i++) {
      if (prev.some(p => p.name === queue[i].name) || !await fitsTile(queue[i])) continue;
      const slide = prev.slice();
      // Random position. Each one changes once per round, in a new order each time.
      let bag = (prev.bag || []).slice();
      if (!bag.length) bag = [...Array(total).keys()];
      const free = (n) => !locked.has(prev[n].name);
      let choices = bag.filter(n => free(n) && (total < 3 || n !== prev.last));
      if (!choices.length) choices = [...Array(total).keys()].filter(free);
      if (!choices.length) return null;
      const slot = choices[Math.floor(Math.random() * choices.length)];
      slide[slot] = queue.splice(i, 1)[0];
      slide.bag = bag.filter(n => n !== slot);
      slide.last = slot;
      slide.changes = changes + 1;
      return slide;
    }
    return null;
  }

  // Replaces the chosen number of photos. Returns null when the whole screen should change.
  async function buildStep() {
    let slide = history[history.length - 1];
    const locked = new Set();
    let result = null;
    for (let n = 0; n < changesAtOnce; n++) {
      const next = await buildOne(slide, locked);
      if (!next) break;
      for (const p of next) {
        if (!slide.some(q => q.name === p.name)) locked.add(p.name);
      }
      slide = result = next;
      if (next.length === 1 && total > 1) break; // a full-screen horizontal photo
    }
    return result;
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
    return Object.prototype.hasOwnProperty.call(KEN_BURNS_LEVELS, s) ? s : "medium";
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
      duration: Math.min(40, Math.max(12, seconds * (single ? total : 1))) * 1000,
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

  // One effect per changing photo. In random mode they are all different
  // until every effect has been used.
  function pickEffects(n) {
    if (transition !== "random") return Array(n).fill(EFFECTS[transition]);
    const names = [];
    while (names.length < n) {
      const pool = Object.keys(EFFECTS).filter(name => name !== lastEffect);
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      names.push(...pool.slice(0, n - names.length));
      lastEffect = names[names.length - 1];
    }
    return names.map(name => EFFECTS[name]);
  }

  // Start times for photos changing together: spread out in random order,
  // but all finished before the next change is due.
  function pickDelays(n) {
    if (n < 2) return Array(n).fill(0);
    const spread = Math.min(1000, Math.max(0, seconds * 1000 - durationMs) * 0.8);
    const delays = [...Array(n).keys()].map(i => spread * (i === 0 ? 0 : (i + Math.random() * 0.6 - 0.3) / (n - 1 + 0.3)));
    for (let i = n - 1; i > 0; i--) {
      const k = Math.floor(Math.random() * (i + 1));
      [delays[i], delays[k]] = [delays[k], delays[i]];
    }
    return delays;
  }

  function makeCell(item, layer) {
    const cell = document.createElement("div");
    cell.className = "cell";
    cell.style.gridArea = `${item.row + 1} / ${item.col + 1} / span 1 / span ${item.span}`;
    cell.dataset.key = item.key;
    cell.appendChild(layer);
    return cell;
  }

  async function render(slide) {
    // Where each photo goes. One-row slides have no stored positions.
    const items = slide.map((p, i) => {
      const item = { photo: p, row: p.row || 0, col: p.col === undefined ? i : p.col, span: p.span || 1 };
      item.key = [p.url, item.row, item.col, item.span].join("|");
      return item;
    });
    const single1 = slide.length === 1 && slide[0].col === undefined;
    const columns = single1 ? 1 : rows > 1 ? count : slide.length;
    const layout = `${columns}x${single1 ? 1 : rows}`;
    // Until its delay is up, a photo stays in the starting state of its effect.
    const animate = (el, effect, delay = 0) => {
      if (!el.animate) return;
      // With no transition, a delayed photo still has to stay hidden until its turn.
      if (!effect && delay) el.animate([{ opacity: 0 }, { opacity: 0 }], { duration: delay });
      else if (effect) el.animate(effect, { duration: durationMs, delay, fill: "backwards", easing: "ease-in-out" });
    };

    const current = currentSlide();
    const live = [...current.children].filter(c => !c.dataset.dead);
    const onScreen = new Set(live.map(c => c.dataset.key));
    const added = items.filter(item => !onScreen.has(item.key));
    const partial = single && current.dataset.layout === layout && shown.length > 1 &&
      added.length <= 2 * changesAtOnce && added.length < items.length;

    if (partial) {
      // Lay the new frames over the old ones, then drop the old ones.
      const layers = await Promise.all(added.map(item => makeLayer(item.photo)));
      const keys = new Set(items.map(item => item.key));
      const old = live.filter(c => !keys.has(c.dataset.key));
      const effects = pickEffects(added.length);
      const delays = pickDelays(added.length);
      added.forEach((item, i) => {
        current.appendChild(makeCell(item, layers[i]));
        animate(layers[i], effects[i], delays[i]);
      });
      for (const c of old) c.dataset.dead = "1";
      setTimeout(() => old.forEach(c => c.remove()), durationMs + Math.max(0, ...delays) + 50);
    } else {
      const layers = await Promise.all(items.map(item => makeLayer(item.photo)));
      const target = nextSlide();
      target.textContent = "";
      clearTimeout(target.clearTimer);
      clearTimeout(target.enterTimer);
      target.classList.remove("entering");
      target.dataset.layout = layout;
      target.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
      target.style.gridTemplateRows = `repeat(${single1 ? 1 : rows}, minmax(0, 1fr))`;
      items.forEach((item, i) => target.appendChild(makeCell(item, layers[i])));
      // Several photos: each arrives its own way, with the old screen showing
      // behind until they land. A single photo moves as the whole screen.
      const several = items.length > 1;
      if (several) target.classList.add("entering");
      swapLayers();
      const effects = pickEffects(several ? items.length : 1);
      let settled = durationMs; // when the new screen has fully arrived
      if (several) {
        const delays = pickDelays(items.length);
        layers.forEach((layer, i) => animate(layer, effects[i], delays[i]));
        target.enterTimer = setTimeout(() => target.classList.remove("entering"), durationMs + Math.max(...delays));
        settled += Math.max(...delays);
      } else {
        animate(target, effects[0]);
      }
      // Unload the old screen once it is covered, or it keeps costing memory and CPU.
      current.clearTimer = setTimeout(() => { current.textContent = ""; }, settled + 50);
    }
    shown = slide;
    updateStatus();
  }

  // For very fast timing, load the next few photos before they are needed.
  const ahead = new Map(); // url -> Image, kept so it stays in memory
  function preloadAhead() {
    if (seconds >= 1) return ahead.clear();
    const next = queue.slice(0, 12);
    const keep = new Set(next.map(p => p.url));
    for (const url of [...ahead.keys()]) if (!keep.has(url)) ahead.delete(url);
    for (const p of next) {
      if (ahead.has(p.url)) continue;
      const img = new Image();
      img.src = p.url;
      img.decode().catch(() => {});
      ahead.set(p.url, img);
    }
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
      preloadAhead();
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
    clearInterval(refreshTimer);
    refreshTimer = setInterval(async () => {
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

  // Fullscreen is only allowed in response to a tap.
  // Returns true if this tap was used to enter fullscreen.
  function enterFullscreen() {
    if (!isTouch || !wantFullscreen) return false;
    const root = document.documentElement;
    const installed = window.matchMedia("(display-mode: fullscreen)").matches;
    const enter = root.requestFullscreen || root.webkitRequestFullscreen;
    if (installed || !enter || document.fullscreenElement || document.webkitFullscreenElement) return false;
    Promise.resolve(enter.call(root, { navigationUI: "hide" })).catch(() => {});
    return true;
  }

  // Click or tap: right half goes forward, left half goes back.
  function bindClicks() {
    stage.addEventListener("click", async (e) => {
      if (hud.contains(e.target)) return;
      if (!menu.classList.contains("hidden")) {
        menu.classList.add("hidden"); // tapping outside closes the menu
        return;
      }
      requestWakeLock();
      if (enterFullscreen()) return; // first tap only goes fullscreen
      startTimer(); // give the chosen photo its full time
      await show(e.clientX >= window.innerWidth / 2 ? 1 : -1);
    });
  }

  function bindKeys() {
    window.addEventListener("keydown", async (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return; // typing in the menu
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

  // Start over with a fresh slide after a setting changes, without reloading
  // the page (a reload would drop fullscreen).
  async function restart() {
    while (busy) await new Promise(resolve => setTimeout(resolve, 100));
    const awakeBefore = keepAwake;
    applyConfig();
    history = [];
    pos = -1;
    shown = [];
    queue = [];
    if (!keepAwake && wakeLock) wakeLock.release();
    else if (keepAwake && !awakeBefore) requestWakeLock();
    await fetchPhotos();
    startTimer();
    refreshListPeriodically();
    await show(1);
  }

  async function fetchConfig() {
    const res = await fetch("/api/config", { cache: "no-store" });
    if (!res.ok) return false;
    const text = await res.text();
    if (text === configText) return false;
    serverConfig = JSON.parse(text);
    configText = text;
    return true;
  }

  // Picks up changes saved on the settings page.
  function watchConfig() {
    setInterval(async () => {
      try {
        if (await fetchConfig()) await restart();
      } catch {
        // ignore; try again next time
      }
    }, 5000);
  }

  const isFullscreen = () => !!(document.fullscreenElement || document.webkitFullscreenElement);

  function toggleFullscreen() {
    const root = document.documentElement;
    const action = isFullscreen()
      ? (document.exitFullscreen || document.webkitExitFullscreen).call(document)
      : (root.requestFullscreen || root.webkitRequestFullscreen).call(root, { navigationUI: "hide" });
    Promise.resolve(action).catch((err) => console.warn("Full screen failed:", err));
  }

  function bindFullscreenButton() {
    const root = document.documentElement;
    // Some browsers (notably iPhone Safari) cannot make a page full screen.
    if (!root.requestFullscreen && !root.webkitRequestFullscreen) {
      fullscreenButton.remove();
      return;
    }
    fullscreenButton.addEventListener("click", () => {
      toggleFullscreen();
      menu.classList.add("hidden");
    });
    const relabel = () => { fullscreenButton.textContent = isFullscreen() ? "Exit full screen" : "Full screen"; };
    document.addEventListener("fullscreenchange", relabel);
    document.addEventListener("webkitfullscreenchange", relabel);
  }

  function bindMenu() {
    bindFullscreenButton();
    let hideTimer = null;
    const reveal = () => {
      menuButton.classList.add("show");
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => menuButton.classList.remove("show"), 4000);
    };
    window.addEventListener("pointermove", reveal);
    window.addEventListener("pointerup", reveal);
    menuButton.addEventListener("click", (e) => {
      e.stopPropagation();
      menu.classList.toggle("hidden");
    });
    menu.addEventListener("click", async (e) => {
      e.stopPropagation();
      const { count: across, rows: high } = e.target.dataset;
      const swaps = e.target.dataset.changes;
      if (across === undefined && high === undefined && swaps === undefined) return;
      try {
        if (swaps !== undefined) localStorage.setItem(CHANGES_KEY, swaps);
        else if (high !== undefined) localStorage.setItem(ROWS_KEY, high);
        else if (across) localStorage.setItem(COUNT_KEY, across);
        else {
          localStorage.removeItem(COUNT_KEY);
          localStorage.removeItem(ROWS_KEY);
          localStorage.removeItem(CHANGES_KEY);
          Object.values(TIME_KEYS).forEach(k => localStorage.removeItem(k));
          Object.values(CHOICE_KEYS).forEach(k => localStorage.removeItem(k));
        }
      } catch {
        // storage blocked: the choice cannot be remembered
      }
      params.delete("count");
      params.delete("rows");
      params.delete("pair");
      if (swaps !== undefined || across === "") { params.delete("changes"); params.delete("single"); }
      if (across === "") { ["seconds", "duration", "kenburns", "bg", "fit"].forEach(k => params.delete(k)); }
      menu.classList.add("hidden");
      await restart();
    });
    menu.addEventListener("change", async (e) => {
      const input = e.target;
      const key = input.dataset.key;
      if (!key) return;
      if (CHOICE_KEYS[key]) {
        try {
          localStorage.setItem(CHOICE_KEYS[key], input.value);
        } catch {
          // storage blocked: the choice cannot be remembered
        }
        params.delete(key);
        await restart();
        return;
      }
      const value = parseFloat(input.value);
      if (Number.isFinite(value)) {
        const clamped = Math.max(Number(input.min), Math.min(Number(input.max), value));
        try {
          localStorage.setItem(TIME_KEYS[key], String(clamped));
        } catch {
          // storage blocked: the choice cannot be remembered
        }
        params.delete(key);
      }
      await restart();
    });
    window.addEventListener("keydown", (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
      if (e.key.toLowerCase() === "m") menu.classList.toggle("hidden");
      if (e.key === "Escape") menu.classList.add("hidden");
    });
  }

  async function boot() {
    try { await fetchConfig(); } catch {} // built-in defaults if unreachable
    applyConfig();
    bindMenu();
    watchConfig();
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
