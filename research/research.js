"use strict";
// Takes what people find in the mining locations of planets, and shows what everyone has found so far
(function () {
  const API = "https://api.warmedxmints.co.uk/v1/mining-research";
  const LOCATION = "$PlanetaryMiningLocation_Name;", SAVED = "mining-research", NAME = "commander-name", MOST_SITES = 200;
  // The server has the same names, without spaces and in small letters
  const TYPES = {
    "icy body": { key: "icy", name: "Icy", ores: ["Deuterium", "Helium-3", "Low Temperature Diamonds", "Methanol Monohydrate Crystals", "Tritium", "Water"] },
    "rocky body": { key: "rocky", name: "Rocky", ores: ["Alexandrite", "Bastnasite", "Copper", "Deuterium", "Diamond", "Gold", "Grandidierite", "Haematite", "Helium", "Jadeite", "Low Temperature Diamonds", "Magnesite", "Monazite", "Olivine", "Palladium", "Periclase Dunite", "Quartz Pyroxenite", "Ruby", "Samarium", "Sapphire", "Serendibite", "Silver", "Thorium", "Thortveitite", "Uraninite"] },
    "rocky ice body": { key: "rockyice", name: "Rocky ice", ores: ["Copper", "Deuterium", "Diamond", "Haematite", "Helium", "Low Temperature Diamonds", "Methanol Monohydrate Crystals", "Olivine", "Palladium", "Water"] },
    "metal rich body": { key: "metalrich", name: "Metal-rich", ores: [] },
    "high metal content body": { key: "highmetal", name: "High metal content", ores: ["Copper", "Diamond", "Gold", "Haematite", "Helium", "Iridium", "Lithium", "Osmium", "Palladium", "Platinum", "Rhodplumsite", "Ruby", "Samarium", "Sapphire", "Silver", "Tantalum", "Thorium", "Titanium", "Uranium"] },
  };
  TYPES["metal rich body"].ores = TYPES["high metal content body"].ores;
  const ALL = [...new Set(Object.values(TYPES).flatMap(x => x.ores))].sort();
  const keyOf = name => name.toLowerCase().replace(/[^a-z0-9]/g, "");
  const NAMES = Object.fromEntries(ALL.map(x => [keyOf(x), x]));

  // Firewalls can block a domain for being new, and the browser doesn't say why it wasn't reached
  const BLOCKED = `A firewall, ad blocker or VPN may be blocking it. If you use one, allow ${new URL(API).host}`;
  // Browsers from before 2022 don't have it
  const within = seconds => AbortSignal.timeout?.(seconds * 1000);

  const $ = id => document.getElementById(id);
  const count = (n, one, many) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
  const make = (tag, text, name) => {
    const made = document.createElement(tag);
    if (text !== undefined) made.textContent = text;
    if (name) made.className = name;
    return made;
  };

  // ---- Reading events. Each planet has its scan, its signals, or both, and what has been filled in
  const planets = new Map();
  let current = null, editing = 0;

  const typeOf = planet => TYPES[String(planet.scan?.PlanetClass).toLowerCase()];
  const signalCount = signals => Number(signals?.Signals?.find?.(x => x?.Type === LOCATION)?.Count) || 0;
  const isReady = planet => !!(planet.scan && planet.signals);
  const nameOf = planet => String((planet.scan ?? planet.signals).BodyName ?? "Unknown planet");
  const filled = planet => Object.keys(planet.sites).length;

  function add(event) {
    if (!event || typeof event !== "object" || !Number.isInteger(event.SystemAddress) || !Number.isInteger(event.BodyID)) return;
    const key = event.SystemAddress + ":" + event.BodyID;
    const get = () => planets.get(key) ?? planets.set(key, { key, id: crypto.randomUUID(), sites: {}, time: "" }).get(key);
    if (event.event === "Scan") {
      if (!event.Landable || !TYPES[String(event.PlanetClass).toLowerCase()]) return;
      const planet = get();
      // A later scan can say less than a detailed one
      if (!planet.scan || event.Materials || !planet.scan.Materials) planet.scan = event;
      planet.time = String(event.timestamp ?? "");
    } else if (event.event === "FSSBodySignals" || event.event === "SAASignalsFound") {
      const found = signalCount(event);
      if (found < 1 || found > MOST_SITES) return;
      get().signals = event;
    }
  }

  // Each { ... } in the text, even if several are on one line or one is over several
  function* eventsIn(text) {
    let depth = 0, start = 0, inText = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inText) {
        if (c === "\\") i++;
        else if (c === '"') inText = false;
      } else if (c === '"' && depth) inText = true;
      else if (c === "{" && depth++ === 0) start = i;
      else if (c === "}" && depth && --depth === 0) {
        try { yield JSON.parse(text.slice(start, i + 1)); } catch { /* Not one of the game's */ }
      }
    }
  }

  function readJournal(text) {
    for (const line of text.split("\n")) {
      if (!line.includes(LOCATION) && !line.includes('"Landable":true')) continue;
      try { add(JSON.parse(line)); } catch { /* Half a line, as the game is still writing it */ }
    }
  }

  let reading = 0;
  $("files").addEventListener("change", async () => {
    const files = [...$("files").files], id = ++reading;
    $("files").value = "";
    if (!files.length) return;
    $("found").textContent = "Reading";
    try {
      for (const file of files) {
        const text = await file.text();
        if (id !== reading) return;
        readJournal(text);
      }
      list(null, `No planets with mining locations were found in ${count(files.length, "that file", "those files")}. Both the scan and the signals are needed, so add the file from when you scanned it.`);
    } catch {
      if (id === reading) $("found").textContent = "That couldn’t be read. Choose it again, or paste the two events.";
    }
  });

  $("paste").addEventListener("input", () => {
    const text = $("paste").value;
    if (!text.trim()) return;
    const events = [...eventsIn(text)];
    events.forEach(add);
    const keys = [...new Set(events.map(x => x.SystemAddress + ":" + x.BodyID))].filter(x => planets.has(x));
    const ready = keys.filter(x => isReady(planets.get(x)));
    if (ready.length) return list(ready[ready.length - 1]);
    const halves = keys.map(x => planets.get(x));
    $("found").textContent = halves.length > 1 && halves.some(x => x.scan) && halves.some(x => x.signals) ? "Those events are for different planets."
      : halves.length ? halves[0].scan ? `That is the scan of ${nameOf(halves[0])}. Now add its FSS Body Signals or SAA Signals Found below it.` : `Those are the signals of ${nameOf(halves[0])}. Now add its Scan below them.`
      : events.length ? "Neither event is for a planet that you can land on with mining locations." : "That isn’t a whole event. Each one starts with { and ends with }.";
  });

  function list(choose, none) {
    const ready = [...planets.values()].filter(isReady).sort((a, b) => filled(b) > 0 && !filled(a) ? 1 : filled(a) > 0 && !filled(b) ? -1 : b.time.localeCompare(a.time));
    $("choice").hidden = !ready.length;
    if (!ready.length) {
      $("found").textContent = none ?? "";
      show(null);
      return;
    }
    $("found").textContent = ready.length === 1 ? "" : count(ready.length, "planet", "planets") + " with mining locations. The newest is first.";
    $("planets").replaceChildren(...ready.map(x => {
      const option = make("option", `${nameOf(x)} (${typeOf(x).name}, ${count(signalCount(x.signals), "location", "locations")}${filled(x) ? `, ${filled(x)} filled in` : ""})`);
      option.value = x.key;
      return option;
    }));
    const key = choose ?? (current && filled(current) && planets.has(current.key) ? current.key : ready[0].key);
    $("planets").value = key;
    show(planets.get(key));
  }

  $("planets").addEventListener("change", () => show(planets.get($("planets").value)));

  // ---- Filling in
  const describe = site => [...site.ores.map(x => NAMES[x]), ...(site.other ? [site.other] : [])].join(", ");

  function show(planet) {
    current = planet;
    $("fill").hidden = !planet;
    if (!planet) return;
    $("sent").textContent = "";
    const volcanism = String(planet.scan.Volcanism || "no volcanism");
    $("about").textContent = `${nameOf(planet)} is ${typeOf(planet).key === "icy" ? "an" : "a"} ${typeOf(planet).name.toLowerCase()} planet with ${volcanism}.`;
    $("sites").replaceChildren(...Array.from({ length: signalCount(planet.signals) }, (_, i) => {
      const row = make("li"), button = make("button");
      button.type = "button";
      button.append(make("strong", String(i + 1)), make("span"));
      button.addEventListener("click", () => open(i + 1));
      row.append(button);
      return row;
    }));
    refresh();
  }

  function refresh() {
    const total = signalCount(current.signals), done = filled(current);
    [...$("sites").children].forEach((row, i) => {
      const site = current.sites[i + 1], button = row.firstChild;
      button.lastChild.textContent = site ? describe(site) : "Choose the ores";
      button.classList.toggle("empty", !site);
    });
    $("progress").textContent = `${done} of ${total} filled in.`;
    $("send").disabled = !done || isSending;
    $("send").textContent = done && done < total ? `Send these ${done}` : "Send";
  }

  function boxes(names, chosen) {
    return names.map(name => {
      const label = make("label"), box = make("input");
      box.type = "checkbox";
      box.value = keyOf(name);
      box.checked = chosen.includes(box.value);
      label.append(box, name);
      return label;
    });
  }

  function fill(site) {
    const usual = typeOf(current).ores, unusual = ALL.filter(x => !usual.includes(x)), chosen = site?.ores ?? [];
    $("ores").replaceChildren(...boxes(usual, chosen));
    $("others").replaceChildren(...boxes(unusual, chosen));
    $("other").value = site?.other ?? "";
    $("more").open = !!site?.other || unusual.some(x => chosen.includes(keyOf(x)));
  }

  function open(number) {
    editing = number;
    const total = signalCount(current.signals), before = current.sites[number - 1];
    $("picker-title").textContent = `Location ${number} of ${total}`;
    fill(current.sites[number]);
    $("same").hidden = !before;
    $("same").textContent = `Same as ${number - 1}`;
    $("next").hidden = number === total;
    $("done").classList.toggle("main", number === total);
    if (!$("picker").open) $("picker").showModal();
    $("ores").querySelector("input")?.focus();
  }

  function keep() {
    const ores = [...$("picker").querySelectorAll("input:checked")].map(x => x.value).sort(), other = $("other").value.trim();
    if (ores.length || other) current.sites[editing] = other ? { ores, other } : { ores };
    else delete current.sites[editing];
    refresh();
    save();
  }

  $("same").addEventListener("click", () => fill(current.sites[editing - 1]));
  $("clear").addEventListener("click", () => fill(null));
  $("next").addEventListener("click", e => {
    e.preventDefault();
    // Enter in the text box also ends up here, on the last one as well
    keep();
    if (editing === signalCount(current.signals)) $("picker").close();
    else open(editing + 1);
  });
  // Not when it has closed, as browsers can be late to say so. Escape keeps what was chosen as well
  $("done").addEventListener("click", keep);
  $("picker").addEventListener("cancel", keep);
  $("picker").addEventListener("close", () => {
    $("sites").children[editing - 1]?.firstChild.focus();
  });

  // ---- Kept in the browser until it is sent
  function save() {
    try {
      const kept = [...planets.values()].filter(x => isReady(x) && filled(x));
      if (kept.length) localStorage.setItem(SAVED, JSON.stringify(kept));
      else localStorage.removeItem(SAVED);
    } catch { /* Full, or not allowed */ }
  }

  $("sender").addEventListener("input", () => {
    const name = $("sender").value.trim();
    try {
      if (name) localStorage.setItem(NAME, name);
      else localStorage.removeItem(NAME);
    } catch { /* Not allowed */ }
  });

  function load() {
    try {
      $("sender").value = localStorage.getItem(NAME) ?? "";
    } catch { /* Not allowed */ }
    try {
      for (const planet of JSON.parse(localStorage.getItem(SAVED)) ?? []) {
        if (planet?.key && planet.id && planet.sites && typeOf(planet) && signalCount(planet.signals)) planets.set(planet.key, planet);
      }
    } catch { /* Changed by hand */ }
    if (planets.size) list();
  }

  // ---- Sending
  let isSending = false;

  $("send").addEventListener("click", async () => {
    const planet = current;
    if (!planet || isSending || !filled(planet)) return;
    isSending = true;
    refresh();
    $("sent").textContent = "Sending";
    let text = `The server couldn’t be reached. ${BLOCKED}, then try again. What you filled in is kept here.`, isSent = false;
    try {
      const sites = Object.entries(planet.sites).map(([site, x]) => ({ site: Number(site), ...x }));
      // As text, or browsers ask the server for permission first
      const reply = await fetch(API, { method: "POST", body: JSON.stringify({ id: planet.id, scan: planet.scan, signals: planet.signals, sites, name: $("sender").value }), credentials: "omit", referrerPolicy: "no-referrer", signal: within(30) });
      isSent = reply.ok;
      if (reply.status === 429) text = "That is a lot of planets, thank you! Wait an hour, then send the rest. They are kept here.";
      else if (!isSent) text = `The server had a problem (error ${reply.status}). What you filled in is kept here, so try again in a few minutes.`;
      if (reply.status === 400) text = `It wasn’t accepted. The server says: ${(await reply.json()).error}.`;
    } catch { /* Not reached */ }
    isSending = false;
    if (isSent) {
      const missing = signalCount(planet.signals) - filled(planet);
      text = missing > 0 ? `Sent, thank you! ${nameOf(planet)} counts in the results once the other ${missing} have been filled in too.` : `Sent, thank you! ${nameOf(planet)} is finished, and is in the results.`;
      planets.delete(planet.key);
      save();
      if (current === planet) current = null;
      $("paste").value = "";
      list();
      showResults();
    } else if (current) refresh();
    $("sent").textContent = text;
  });

  // ---- Results
  function table(groups) {
    const sites = groups.reduce((sum, x) => sum + x.sites, 0), ores = {};
    for (const group of groups) for (const [ore, found] of Object.entries(group.ores)) ores[ore] = (ores[ore] ?? 0) + found;
    const box = make("div", undefined, "scroll"), made = make("table"), body = make("tbody"), head = make("tr");
    head.append(make("th", "Ore"), make("th", "Chance in a location"), make("th", "Found in"));
    [...head.children].forEach(x => x.scope = "col");
    const top = make("thead");
    top.append(head);
    for (const [ore, found] of Object.entries(ores).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
      const row = make("tr"), name = make("th", NAMES[ore] ?? ore), chance = make("td"), bar = make("meter");
      name.scope = "row";
      bar.value = found / sites;
      const percent = 100 * found / sites;
      chance.append(bar, " " + (percent > 0 && percent < 1 ? "under 1" : Math.round(percent)) + "%");
      row.append(name, chance, make("td", `${found.toLocaleString("en")} of ${sites.toLocaleString("en")}`));
      body.append(row);
    }
    made.append(top, body);
    box.append(made);
    return box;
  }

  const total = groups => `${count(groups.reduce((sum, x) => sum + x.planets, 0), "planet", "planets")}, ${count(groups.reduce((sum, x) => sum + x.sites, 0), "location", "locations")}`;

  async function showResults() {
    let isReached = false;
    try {
      const reply = await fetch(API, { credentials: "omit", cache: "no-cache", signal: within(15) });
      isReached = true;
      if (!reply.ok) throw new Error(reply.status);
      const results = await reply.json(), unfinished = results.unfinished ? ` Another ${count(results.unfinished, "planet has", "planets have")} some locations still to fill in.` : "";
      $("summary").textContent = results.planets ? `From ${count(results.planets, "planet", "planets")} with every location filled in.${unfinished} With only a few planets of a type, the chances can be a long way out.` : `No planets are finished yet, so yours could be the first.${unfinished}`;
      $("tables").replaceChildren(...Object.values(TYPES).flatMap(type => {
        const groups = results.groups.filter(x => x.type === type.key);
        if (!groups.length) return results.planets ? [make("h3", type.name), make("p", "None yet.")] : [];
        const made = [make("h3", type.name), make("p", total(groups), "small"), table(groups)];
        if (groups.length > 1) {
          const split = make("details");
          split.append(make("summary", "By volcanism"));
          for (const group of groups) split.append(make("h4", group.volcanism === "none" ? "No volcanism" : group.volcanism[0].toUpperCase() + group.volcanism.slice(1)), make("p", total([group]), "small"), table([group]));
          made.push(split);
        }
        return made;
      }));
    } catch {
      $("summary").textContent = isReached ? "The results can’t be loaded at the moment. Try again in a few minutes." : `The results can’t be loaded, as the server couldn’t be reached. ${BLOCKED}.`;
    }
  }

  load();
  showResults();
})();
