"use strict";
// The link, or what our server has for a short one, is a Loadout like the game's journal has, packed with zlib, then base 64. The app reads the same thing
const MAX_LENGTH = 1024 * 1024, MAX_MODULES = 200;
// Windows browsers don't open app links that are longer than about this
const MAX_APP_LINK = 2000;
const $ = id => document.getElementById(id);
let reading = 0;

async function unpack(data) {
  const binary = atob(data.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "", length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return JSON.parse(text + decoder.decode());
    length += value.length;
    // A short link could unpack to gigabytes
    if (length > MAX_LENGTH) { reader.cancel(); throw new Error("too long"); }
    text += decoder.decode(value, { stream: true });
  }
}

// The same order as the app's ShipDesign.GetFigures
const number = digits => value => value.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
const FIGURES = [
  ["Max jump", number(2), " ly"], ["Laden jump", number(2), " ly"], ["Top speed", number(0), " m/s"], ["Boost", number(0), " m/s"],
  ["Shields", number(0), " MJ"], ["Armour", number(0), ""], ["Damage", number(1), "/s"], ["Cargo", number(0), " t"], ["Fuel", number(0), " t"],
  ["Mass, empty", number(1), " t"], ["Cost", value => number(1)(value / 1e6), "M CR"],
];
// Not worth showing when there is none
const OPTIONAL = new Set(["Shields", "Damage", "Cargo", "Cost"]);

const CORE = [
  ["armour", "Armour"], ["powerplant", "Power plant"], ["mainengines", "Thrusters"], ["frameshiftdrive", "FSD"], ["lifesupport", "Life support"],
  ["powerdistributor", "Distributor"], ["radar", "Sensors"], ["fueltank", "Fuel tank"],
];
const ARMOUR = {
  grade1: "Lightweight Alloy", grade2: "Reinforced Alloy", grade3: "Military Grade Composite", mirrored: "Mirrored Surface Composite", reactive: "Reactive Surface Composite",
};
const SIZES = ["huge", "large", "medium", "small"];
const RESTRICTED = { military: "Military", cargo: "Cargo", passenger: "Cabin", limpetcontroller: "Limpets", fighterbay: "Hangar" };
const GROUPS = ["Hardpoints", "Utility mounts", "Core internals", "Military", "Optional internals"];

// Null for paint jobs, the cargo hatch and anything else that isn't chosen
function readSlot(name) {
  const slot = clean(name).toLowerCase();
  const core = CORE.findIndex(x => x[0] === slot);
  if (core >= 0) return { group: 2, name: CORE[core][1], order: core };
  let match = /^(huge|large|medium|small|tiny)(mining)?hardpoint(\d{1,3})$/.exec(slot);
  if (match) {
    const size = SIZES.indexOf(match[1]), at = Number(match[3]);
    if (size < 0) return { group: 1, name: "Utility " + at, order: at };
    return { group: 0, name: capital(match[1]) + (match[2] ? " mining " : " ") + at, order: size * 1000 + at };
  }
  match = /^slot(\d{1,3})_size(\d)$/.exec(slot);
  if (match) return { group: 4, name: "Size " + match[2], order: Number(match[1]) };
  match = /^(military|cargo|passenger|limpetcontroller|fighterbay)(\d{1,3})$/.exec(slot);
  if (!match) return null;
  const at = Number(match[2]);
  return { group: match[1] === "military" ? 3 : 4, name: RESTRICTED[match[1]] + " " + at, order: 1000 * (1 + Object.keys(RESTRICTED).indexOf(match[1])) + at };
}

const capital = text => text ? text[0].toUpperCase() + text.slice(1) : "";

function clean(text) {
  return typeof text === "string" ? text.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, 80) : "";
}

// Something newer than this page is shown as the journal has it
function getName(names, key) {
  const name = clean(key);
  return Object.hasOwn(names, name.toLowerCase()) ? names[name.toLowerCase()] : capital(name.replace(/_/g, " "));
}

function getModule(item) {
  const grade = /_armour_(\w+)$/.exec(clean(item).toLowerCase())?.[1];
  // Most ships have the same names for it, so only the others are in the list
  return grade && Object.hasOwn(ARMOUR, grade) && !Object.hasOwn(NAMES.modules, clean(item).toLowerCase()) ? ARMOUR[grade] : getName(NAMES.modules, item);
}

function describe(engineering) {
  if (!engineering || typeof engineering !== "object") return "";
  const grade = Number.isInteger(engineering.Level) && engineering.Level >= 1 && engineering.Level <= 5 ? " grade " + engineering.Level : "";
  const blueprint = clean(engineering.BlueprintName) ? getName(NAMES.blueprints, engineering.BlueprintName) + grade : "";
  const effect = clean(engineering.ExperimentalEffect) ? getName(NAMES.effects, engineering.ExperimentalEffect) : "";
  const text = [blueprint, effect].filter(Boolean).join(" + ");
  // The app marks those that came ready made with this
  return text && engineering.Lock === 1 ? "Pre-engineered: " + text : text;
}

function fail(title, text) {
  document.title = "Ship build - OD Elite Tracker";
  $("name").textContent = title;
  $("summary").textContent = text;
  $("build").hidden = true;
}

// Everything in a build is someone else's text, so it is only ever set as text and never as HTML
function add(parent, tag, text, className) {
  const element = parent.appendChild(document.createElement(tag));
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function showFigures(values) {
  const box = $("figures");
  box.replaceChildren();
  if (Array.isArray(values)) FIGURES.forEach(([name, format, unit], i) => {
    const value = values[i];
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || !value && OPTIONAL.has(name)) return;
    const card = add(box, "div");
    add(card, "dt", name);
    add(card, "dd", format(value) + unit);
  });
  box.hidden = !box.childElementCount;
}

function showModules(modules) {
  const box = $("groups");
  box.replaceChildren();
  GROUPS.forEach((title, group) => {
    const own = modules.filter(x => x.slot.group === group).sort((a, b) => a.slot.order - b.slot.order);
    if (!own.length) return;
    const section = add(box, "section");
    add(section, "h2", title);
    const body = add(add(add(section, "div", "", "scroll"), "table"), "tbody");
    for (const module of own) {
      const row = add(body, "tr", "", module.on ? "" : "off");
      add(row, "th", module.slot.name).scope = "row";
      const cell = add(row, "td", module.name + (module.on ? "" : " (switched off)"));
      if (module.engineering) add(cell, "small", module.engineering);
    }
  });
}

async function show() {
  const id = ++reading;
  const hash = location.hash.slice(1);
  if (!hash) return fail("No build here", "The link should have a code after the #. Copy all of it, then try again.");
  if (typeof DecompressionStream === "undefined") return fail("This browser is too old", "Open the link in an up to date browser, or copy the whole link and use Import Build in Elite Tracker's ship editor.");

  const { data, id: shortId, title, text } = await getShared("build", hash);
  if (id !== reading) return;
  if (!data) return fail(title, text);

  let build = null;
  try {
    if (/^[A-Za-z0-9_-]+$/.test(data)) build = await unpack(data);
  } catch { /* Shown below */ }
  if (id !== reading) return;

  if (!build || !clean(build.Ship) || !Array.isArray(build.Modules)) return fail("That build can't be read", "Part of the link is missing or has changed. Copy all of it, then try again.");

  const modules = build.Modules.slice(0, MAX_MODULES).filter(x => x && typeof x === "object" && clean(x.Item)).map(x => ({
    slot: readSlot(x.Slot), name: getModule(x.Item), engineering: describe(x.Engineering), on: x.On !== false,
  })).filter(x => x.slot);
  const ship = getName(NAMES.ships, build.Ship), name = clean(build.ShipName) || ship;
  const engineered = modules.filter(x => x.engineering).length;

  $("name").textContent = name;
  document.title = name + " - ship build";
  $("summary").textContent = (name === ship ? "" : ship + ", ") + modules.length + (modules.length === 1 ? " module" : " modules") + (engineered ? ", " + engineered + " engineered" : "");
  showFigures(build.Figures);
  showModules(modules);

  // Every version opens the long one, so it is only used without its data when it has to be
  let link = "odet://import?data=" + data;
  if (link.length > MAX_APP_LINK && shortId) link = "odet://import?s=" + shortId;
  const fits = link.length <= MAX_APP_LINK;
  $("open").hidden = !fits;
  $("open").href = fits ? link : "#";
  $("copy").className = fits ? "" : "main";
  $("help").textContent = fits
    ? "If nothing happens, copy the link and choose Import Build in the ship editor. To use the button, choose \"Open Links Here\" in the Engineering view first, or tick \"Open Links From Websites\" in the settings."
    : "This build is too big for a browser to open. Copy the link, then choose Import Build in the ship editor.";
  $("build").hidden = false;
}

$("copy").addEventListener("click", async () => {
  const button = $("copy");
  // Always the public address, as that is what the app looks for
  const link = "https://odelitetracker.github.io/build/" + location.hash;
  try {
    await navigator.clipboard.writeText(link);
    button.textContent = "Copied";
  } catch {
    // Not allowed, so give them something to copy
    prompt("Copy this link", link);
  }
  setTimeout(() => button.textContent = "Copy link", 2000);
});
addEventListener("hashchange", show);
show();
