(() => {
  const form = document.getElementById("settings");
  const result = document.getElementById("result");
  const save = document.getElementById("save");
  const fields = [...form.elements].filter(e => e.name);

  async function load() {
    try {
      const res = await fetch("/api/config", { cache: "no-store" });
      if (!res.ok) throw new Error();
      const cfg = await res.json();
      for (const f of fields) {
        if (f.type === "checkbox") f.checked = cfg[f.name];
        else f.value = cfg[f.name];
      }
      save.disabled = false;
      result.textContent = "";
    } catch {
      result.textContent = "Could not load settings. Reload the page.";
    }
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const body = {};
    for (const f of fields) {
      if (f.type === "checkbox") body[f.name] = f.checked;
      else body[f.name] = (f.type === "number" || f.name === "count" || f.name === "rows" || f.name === "changes") ? Number(f.value) : f.value;
    }
    result.textContent = "Saving…";
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      result.textContent = res.ok ? "Saved." : "Not saved: " + (await res.text());
    } catch {
      result.textContent = "Not saved: could not reach the server.";
    }
  });

  load();
})();
