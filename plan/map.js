"use strict";
// Draws a system like the app's colony planner does. The layout, colours and slot rule are the same as in the app's
// SystemMapLayout, BodyImages, MapDrawing and ConstructionSlots, so change them here when they change there.
const SystemMap = (() => {
  const SOLAR_RADIUS_KM = 695500, METRES_PER_LS = 299792458;
  const HALO = 5, GIANT_HALO = 10, BRACKET_GAP = 16, STAR_BRACKET_GAP = 25, STAR_GAP = 14, STAR_STACK_GAP = 5, SLOT_GAP = 12;
  const STAR_GLOW = 1.07, SLOT_RADIUS = 6.5, BELT_WIDTH = 22, BELT_HEIGHT = 60;
  const LABEL_WIDTH = 26, LABEL_HEIGHT = 12, LABEL_ICON = 12.5, LABEL_MARGIN = 3, CROSS = 3.5, OUTER_RING = 1.95;
  const MAX_BODIES = 1000, MAX_ID = 100000, MAX_SLOTS = 2000, MAX_SCALE = 14;
  const FONT = 'Sintony, "Segoe UI", system-ui, sans-serif';

  const STARS = ["Star", "NeutronStar", "WhiteDwarf", "BlackHole"];
  const TYPES = {
    Barycentre: "Barycentre", Belt: "Asteroid belt", Star: "Star", NeutronStar: "Neutron star", WhiteDwarf: "White dwarf", BlackHole: "Black hole",
    MetalRich: "Metal-rich body", HighMetalContent: "High metal content world", Rocky: "Rocky body", RockyIce: "Rocky ice world", Icy: "Icy body",
    EarthLike: "Earth-like world", WaterWorld: "Water world", AmmoniaWorld: "Ammonia world", WaterGiant: "Water giant",
    GasGiantWaterLife: "Gas giant with water-based life", GasGiantAmmoniaLife: "Gas giant with ammonia-based life",
    GasGiantClass1: "Class I gas giant", GasGiantClass2: "Class II gas giant", GasGiantClass3: "Class III gas giant",
    GasGiantClass4: "Class IV gas giant", GasGiantClass5: "Class V gas giant", HeliumGasGiant: "Helium gas giant",
  };
  const RINGS = { Icy: "#b0b0b4", Metallic: "#968a80", MetalRich: "#aca4a0", Rocky: "#9e846c" };
  const STATUS_COLOURS = { Planned: "#4fb3e8", Building: "#f08a24", Built: "#f0f0f0" };

  /** What a build in the plan is. Null for any that are newer than this page. */
  function getKind(build) {
    if (typeof build !== "string") return null;
    if (/^SurfaceOutpost/.test(build)) return "SurfacePort";
    if (/^Settlement/.test(build)) return "Settlement";
    if (/^Hub/.test(build)) return "Hub";
    if (/^(Starport|Dodec)/.test(build)) return "Starport";
    if (/^OutpostP?$/.test(build)) return "Outpost";
    return /Installation$|^(Satellite_Comms|SpaceFarm|MiningOutpost|RelayStation|SecurityStation|ResearchStation)$/.test(build) ? "Installation" : null;
  }
  const isSurface = kind => kind === "SurfacePort" || kind === "Settlement" || kind === "Hub";

  // ---- Reading. The plan is from someone else, so nothing in it can be trusted
  function number(value) { return typeof value === "number" && value >= 0 && value <= 1e18 ? value : value === undefined ? 0 : NaN; }

  function readParents(text) {
    const parents = [];
    for (const part of (typeof text === "string" ? text : "").split(" ").filter(Boolean)) {
      const match = /^([BSP])(\d{1,5})$/.exec(part);
      if (!match || parents.length === 30) return null;
      parents.push({ type: match[1], id: +match[2] });
    }
    return parents;
  }

  function getSlots(slots, id) {
    const value = slots && typeof slots === "object" && Object.hasOwn(slots, id) ? slots[id] : null;
    return Number.isInteger(value) && value >= 0 && value <= 99 ? value : null;
  }

  function readBody(raw, plan, clean) {
    if (!raw || typeof raw !== "object" || !Number.isInteger(raw.id ?? 0) || !Object.hasOwn(TYPES, raw.type)) return null;
    const id = raw.id ?? 0, parents = readParents(raw.parents);
    if (id <= -MAX_ID * 100 || id >= MAX_ID || (raw.type === "Belt") !== id < 0 || !parents || raw.type === "Belt" && !parents.length) return null;

    const body = {
      id, parents, type: raw.type, name: clean(raw.name).slice(0, 40), star: clean(raw.star).slice(0, 40),
      radius: number(raw.radius), mass: number(raw.mass), orbit: number(raw.orbit), period: number(raw.period), distance: number(raw.distance),
      temperature: number(raw.temp), gravity: number(raw.gravity),
      landable: raw.landable === true, atmosphere: raw.atmosphere === true, terraformable: raw.terraformable === true,
      geo: raw.geo === true, bio: raw.bio === true, locked: raw.locked === true,
      isStar: STARS.includes(raw.type), rings: [], orbitalBuilds: [], surfaceBuilds: [],
    };
    body.isPlanet = !body.isStar && raw.type !== "Belt" && raw.type !== "Barycentre";
    if ([body.radius, body.mass, body.orbit, body.period, body.distance, body.temperature, body.gravity].some(Number.isNaN)) return null;

    for (const ring of (Array.isArray(raw.rings) ? raw.rings : []).slice(0, 20)) {
      const inner = number(ring?.inner), outer = number(ring?.outer);
      if (inner <= 1e7 && outer <= 1e7 && outer > inner && Object.hasOwn(RINGS, ring.type)) body.rings.push({ inner, outer, type: ring.type });
    }

    // The game has no slots in some systems, such as those that were there before colonisation
    const isClosed = plan.closed === true, known = isClosed ? 0 : getSlots(plan.surfaceSlots, id);
    body.orbitalSlots = isClosed ? null : getSlots(plan.orbitalSlots, id);
    body.isEstimate = known === null;
    body.surfaceSlots = known ?? estimateSlots(body);
    return body;
  }

  /** From CMDR Dubior's colonisation guide, from research by CMDR Nyatto, Flynnvali and others. */
  function estimateSlots(body) {
    if (!body.landable || body.temperature >= 700 || body.gravity >= 2.7) return 0;
    const size = body.radius < 1500 ? 1 : body.radius < 3750 ? 2 : body.radius < 6000 ? 3 : 4;
    return Math.min(size + (body.type === "HighMetalContent") + (body.atmosphere ? 2 : 0) + body.terraformable + body.geo, 7);
  }

  /** Something that orbits itself can't be drawn. The same for far more moons of moons than there could be. */
  function hasLoop(bodies) {
    const links = new Map();
    for (const body of bodies) {
      let child = body.id;
      for (const parent of body.parents) {
        if (!links.has(child)) links.set(child, new Set());
        links.get(child).add(parent.id);
        child = parent.id;
      }
    }
    for (let depth = 0; links.size; depth++) {
      const done = [...links].filter(([, parents]) => ![...parents].some(x => links.has(x))).map(x => x[0]);
      if (!done.length || depth === 30) return true;
      done.forEach(x => links.delete(x));
    }
    return false;
  }

  /** Everything in the system with what is built there. Empty when the link has no bodies, or they can't be drawn. */
  function read(plan, builds, clean) {
    const bodies = new Map();
    for (const raw of (Array.isArray(plan.bodies) ? plan.bodies : []).slice(0, MAX_BODIES)) {
      const body = readBody(raw, plan, clean);
      if (body && !bodies.has(body.id)) bodies.set(body.id, body);
    }
    if (hasLoop(bodies.values())) return [];
    // Too many to be real, and they would take forever to draw
    if ([...bodies.values()].reduce((sum, x) => sum + (x.orbitalSlots ?? 0), 0) > MAX_SLOTS) bodies.forEach(x => x.orbitalSlots = null);

    builds.forEach((raw, i) => {
      const body = bodies.get(raw.bodyId), kind = getKind(raw.build);
      if (!body || !kind) return;
      const build = { kind, status: Object.hasOwn(STATUS_COLOURS, raw.status) ? raw.status : "Planned", name: clean(raw.name) || clean(raw.type), isPrimary: i === 0 };
      (isSurface(kind) ? body.surfaceBuilds : body.orbitalBuilds).push(build);
    });
    // Belts go after their star
    const order = x => x.type === "Belt" ? x.parents[0].id : x.id;
    return [...bodies.values()].sort((a, b) => order(a) - order(b) || (a.type === "Belt") - (b.type === "Belt") || a.id - b.id);
  }

  // ---- Layout
  const getStarRadius = radius => Math.min(Math.max(135 * Math.pow(radius / SOLAR_RADIUS_KM, 0.33), 42), 620);
  function getRadius(body) {
    switch (body.type) {
      case "Barycentre": return 0;
      case "Belt": return BELT_WIDTH;
      case "NeutronStar": return 40;
      // Only one as big as Sagittarius A* is larger than this
      case "BlackHole": return Math.max(40, getStarRadius(body.radius));
      case "WhiteDwarf": return 45;
      case "Star": return body.radius <= 0 ? 88 : getStarRadius(body.radius);
      default:
        if (isGiant(body)) return body.radius <= 0 ? 6 : Math.max(6, 56 * Math.pow(body.radius / 70000, 0.77));
        return body.radius <= 0 ? 6 : Math.max(6, 9.6 * Math.sqrt(body.radius / 4319));
    }
  }

  const isGiant = body => body.type.includes("Giant");
  /** A water giant is marked with a blue ring, but not a gas giant. */
  const hasAtmosphereRing = body => body.type === "WaterGiant" || body.isPlanet && !isGiant(body) && body.atmosphere;
  // The game has three sizes of ring, which don't follow the size of the body
  const getAtmosphereRadius = body => Math.max(body.radius >= 20000 ? 32 : body.radius >= 7400 ? 20 : 14, getRadius(body) + 1.5);
  const getLandableRadius = body => getAtmosphereRadius(body) * 1.18;
  /** How far from its middle a body goes, with what is drawn around it. */
  const getOuterRadius = body => body.landable && body.isPlanet && !isGiant(body) ? getLandableRadius(body)
    : hasAtmosphereRing(body) ? getAtmosphereRadius(body) : getRadius(body);
  /** Kept free around a planet or moon. */
  const getSpace = body => Math.max(getRadius(body) + (isGiant(body) ? GIANT_HALO : HALO), getOuterRadius(body) + 1);

  const hasLabel = body => body.surfaceSlots > 0 || body.surfaceBuilds.length > 0;
  const getLabelText = body => body.surfaceBuilds.length + "/" + body.surfaceSlots;
  const box = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height });
  const least = (list, get) => list.reduce((a, b) => Math.min(a, get(b)), Infinity);
  const most = (list, get) => list.reduce((a, b) => Math.max(a, get(b)), -Infinity);

  class Node {
    constructor(body) { this.body = body; this.parent = null; this.children = []; }
    get isBarycentre() { return this.body.type === "Barycentre"; }

    finish() {
      const body = this.body;
      this.children.forEach(x => x.finish());
      this.children = this.children.filter(x => !x.isBarycentre || x.children.length);
      this.hasStar = body.isStar || this.children.some(x => x.hasStar);
      this.mass = this.children.reduce((sum, x) => sum + x.mass, body.mass);
      this.orbit = body.orbit > 0 ? body.orbit
        : (this.isBarycentre && this.children.length ? least(this.children, x => x.body.distance) : body.distance) * METRES_PER_LS;

      if (body.isPlanet) {
        // How far a pair is from the star says nothing about where it is around its planet
        for (const pair of this.children.filter(x => x.isBarycentre && x.body.orbit <= 0))
          pair.orbit = Math.max(0, most(this.children.filter(x => x.body.orbit > 0 && x.body.id < pair.body.id), x => x.orbit));
      }
      const byId = body.isPlanet && this.children.some(x => x.orbit <= 0);
      this.children.sort((a, b) => (byId ? 0 : a.orbit - b.orbit) || a.body.id - b.body.id);
    }
  }

  function buildTree(bodies) {
    const nodes = new Map(bodies.map(x => [x.id, new Node(x)]));
    for (const node of [...nodes.values()]) {
      let child = node;
      for (const parent of node.body.parents) {
        if (child.parent) break;
        let parentNode = nodes.get(parent.id);
        if (!parentNode) {
          const type = parent.type === "B" ? "Barycentre" : parent.type === "S" ? "Star" : "Unknown";
          parentNode = new Node({
            id: parent.id, type, name: type === "Barycentre" ? "" : "?", star: "", parents: [], rings: [], orbitalBuilds: [], surfaceBuilds: [], surfaceSlots: 0, orbitalSlots: null,
            radius: 0, mass: 0, orbit: 0, period: 0, distance: 0, temperature: 0, gravity: 0, isStar: type === "Star", isPlanet: false,
          });
          nodes.set(parent.id, parentNode);
        }
        child.parent = parentNode;
        parentNode.children.push(child);
        child = parentNode;
      }
    }
    const roots = [...nodes.values()].filter(x => !x.parent);
    roots.forEach(x => x.finish());
    return roots.filter(x => !x.isBarycentre || x.children.length).sort((a, b) => b.hasStar - a.hasStar || a.body.id - b.body.id);
  }

  /** The two that orbit each other take the same time to do it. Anything else orbits both. */
  function findPair(nodes) {
    let pair = null, closest = 0.001;
    for (let i = 0; i < nodes.length; i++) {
      const period = nodes[i].body.period;
      if (period <= 0) continue;
      for (let j = i + 1; j < nodes.length; j++) {
        const difference = Math.abs(period - nodes[j].body.period) / period;
        if (difference < closest) { closest = difference; pair = [nodes[i], nodes[j]]; }
      }
    }
    pair ??= [...nodes].sort((a, b) => b.mass - a.mass).slice(0, 2);
    return pair[1].mass > pair[0].mass ? [pair[1], pair[0]] : pair;
  }

  class Block {
    constructor() { this.items = []; this.lines = []; this.boxes = []; this.left = 0; }

    add(block, x, y) {
      for (const i of block.items) this.items.push({ ...i, x: i.x + x, y: i.y + y });
      for (const l of block.lines) this.lines.push([l[0] + x, l[1] + y, l[2] + x, l[3] + y]);
      for (const b of block.boxes) this.boxes.push({ left: b.left + x, top: b.top + y, right: b.right + x, bottom: b.bottom + y });
    }

    addLine(x1, y1, x2, y2) {
      this.lines.push([x1, y1, x2, y2]);
      this.boxes.push({ left: Math.min(x1, x2) - 1, top: Math.min(y1, y2) - 1, right: Math.max(x1, x2) + 1, bottom: Math.max(y1, y2) + 1 });
    }

    move(x, y) {
      const copy = new Block();
      copy.add(this, x, y);
      [this.items, this.lines, this.boxes] = [copy.items, copy.lines, copy.boxes];
    }

    getBottomClearance(other, gap) { return most(this.boxes, x => x.bottom) + gap - least(other.boxes, x => x.top); }

    /** How far to move the other block, right or down, for it to be past everything in this one. */
    getClearance(other, right, gap) {
      let distance = 0;
      for (const a of this.boxes) {
        for (const b of other.boxes) {
          if (right) {
            if (a.top < b.bottom && b.top < a.bottom) distance = Math.max(distance, a.right + gap - b.left);
          } else if (a.left < b.right && b.left < a.right) {
            distance = Math.max(distance, a.bottom + gap - b.top);
          }
        }
      }
      return distance;
    }
  }

  /** The line of things orbiting a body, going right or down. */
  class Row {
    constructor(block, right, lineStart, firstGap) { this.block = block; this.right = right; this.lineStart = lineStart; this.firstGap = firstGap; }

    place(item, lineGap, gap, isJoined = false) {
      const position = Math.max(this.block.getClearance(item, this.right, Math.max(gap, this.firstGap)), this.lineStart + lineGap);
      this.firstGap = -Infinity;
      this.block.add(item, this.right ? position : 0, this.right ? 0 : position);
      const lineEnd = position - lineGap;
      if (lineEnd > this.lineStart && !isJoined) {
        if (this.right) this.block.addLine(this.lineStart, 0, lineEnd, 0);
        else this.block.addLine(0, this.lineStart, 0, lineEnd);
      }
      this.lineStart = position + lineGap;
      return position;
    }
  }

  function createScene(bodies, labelWidth) {
    const getGap = node => 6 + getRadius(node.body) * 0.2;
    const getLabelBox = radius => box(-labelWidth / 2, -radius - 4 - LABEL_HEIGHT, labelWidth, LABEL_HEIGHT);

    function getBodyBoxes(body, radius) {
      if (body.type === "Belt") return [box(-BELT_WIDTH, -BELT_HEIGHT, BELT_WIDTH * 2, BELT_HEIGHT * 2)];
      const size = body.isStar ? radius * STAR_GLOW : getSpace(body);
      const boxes = [box(-size, -size, size * 2, size * 2)];
      if (body.rings.length) boxes.push(box(-radius * OUTER_RING, -radius * 0.5, radius * OUTER_RING * 2, radius));
      if (hasLabel(body)) boxes.push(getLabelBox(radius));
      return boxes;
    }

    function createStarBlock(node) {
      if (!node.isBarycentre) return createRow(node, true).block;
      const stars = node.children.filter(x => x.hasStar);
      if (!stars.length) return createCrossBlock(node.children);
      if (stars.length === 1) return createLoneStarBlock(node, stars[0]);

      const [first, second] = findPair(stars);
      const block = createStarBlock(first), firstLeft = block.left;
      const others = node.children.filter(x => x !== first && x !== second);
      let crossY = null;
      if (others.length) {
        const cross = createCrossBlock(others);
        crossY = block.getClearance(cross, false, 6);
        block.add(cross, 0, crossY);
      }
      const secondBlock = createStarBlock(second), secondY = block.getBottomClearance(secondBlock, STAR_STACK_GAP);
      block.add(secondBlock, 0, secondY);

      const left = least(block.boxes, x => x.left) - STAR_BRACKET_GAP;
      block.addLine(firstLeft, 0, left, 0);
      block.addLine(left, 0, left, secondY);
      block.addLine(left, secondY, secondBlock.left, secondY);
      block.move(0, -(crossY ?? secondY / 2));
      block.left = left;
      return block;
    }

    /** One star in a pair with a planet: the planet goes on the end of the star's row. */
    function createLoneStarBlock(node, star) {
      let others = node.children.filter(x => x !== star);
      const period = star.body.period;
      const partner = star.isBarycentre || period <= 0 ? null : others.find(x => Math.abs(period - x.body.period) / period < 0.001);
      let block;
      if (!partner) {
        block = createStarBlock(star);
      } else {
        const row = createRow(star, true), radius = getRadius(star.body);
        addBracket(row, { position: 0, start: radius, clear: radius }, addNode(row, partner, getGap(partner), true));
        block = row.block;
        others = others.filter(x => x !== partner);
      }
      if (others.length) {
        const cross = createCrossBlock(others);
        block.add(cross, 0, block.getClearance(cross, false, 6));
      }
      return block;
    }

    function createCrossBlock(nodes) {
      const block = new Block();
      block.items.push({ type: "Cross", body: nodes[0].body, x: 0, y: 0, radius: CROSS });
      block.boxes.push(box(-CROSS, -CROSS, CROSS * 2, CROSS * 2));
      block.left = -CROSS;
      addNodes(new Row(block, true, 0, 60), nodes);
      return block;
    }

    function createRow(node, right) {
      const body = node.body, radius = getRadius(body), block = new Block();
      block.left = -radius;
      block.items.push({ type: "Body", body, x: 0, y: 0, radius });
      block.boxes.push(...getBodyBoxes(body, radius));
      const row = new Row(block, right, body.type === "Belt" ? BELT_HEIGHT : radius, body.isStar ? STAR_GAP : -Infinity);
      for (let i = 0; i < Math.max(body.orbitalSlots ?? 0, body.orbitalBuilds.length); i++) {
        const slot = new Block();
        slot.items.push({ type: "OrbitalSlot", body, x: 0, y: 0, radius: SLOT_RADIUS, build: body.orbitalBuilds[i] });
        slot.boxes.push(box(-SLOT_RADIUS, -SLOT_RADIUS, SLOT_RADIUS * 2, SLOT_RADIUS * 2));
        row.place(slot, SLOT_RADIUS, SLOT_GAP);
      }
      addNodes(row, node.children);
      return row;
    }

    function addNodes(row, nodes) { for (const node of nodes) addNode(row, node, getGap(node)); }

    function addNode(row, node, gap, isJoined = false) {
      if (node.isBarycentre) return addPair(row, node, gap, isJoined);
      const block = createRow(node, !row.right).block, radius = getRadius(node.body);
      const position = row.place(block, node.body.type === "Belt" ? radius + 6 : radius, gap, isJoined);
      return { position, start: radius, clear: Math.max(getSpace(node.body), row.right && hasLabel(node.body) ? -getLabelBox(radius).top : 0) };
    }

    function addPair(row, node, gap, isJoined) {
      if (node.children.length === 1) return addNode(row, node.children[0], gap, isJoined);
      const [first, second] = findPair(node.children);
      const start = addNode(row, first, Math.max(gap, getGap(first)), isJoined);
      let bracket = addBracket(row, start, addNode(row, second, 2, true));
      for (const other of node.children.filter(x => x !== first && x !== second)) bracket = addBracket(row, bracket, addNode(row, other, getGap(other), true));
      return bracket;
    }

    /** Goes over the top of a row of planets, or to the left of a line of moons. */
    function addBracket(row, first, second) {
      const height = Math.max(first.clear, second.clear) + BRACKET_GAP;
      if (row.right) {
        row.block.addLine(first.position, -first.start, first.position, -height);
        row.block.addLine(first.position, -height, second.position, -height);
        row.block.addLine(second.position, -height, second.position, -second.start);
      } else {
        row.block.addLine(-first.start, first.position, -height, first.position);
        row.block.addLine(-height, first.position, -height, second.position);
        row.block.addLine(-height, second.position, -second.start, second.position);
      }
      return { position: (first.position + second.position) / 2, start: height, clear: height };
    }

    let system = null;
    for (const root of buildTree(bodies)) {
      const block = createStarBlock(root);
      if (system) system.add(block, 0, system.getBottomClearance(block, STAR_STACK_GAP));
      else system = block;
    }
    if (!system) return null;
    return {
      items: system.items, lines: system.lines, labelWidth, getLabelBox,
      bounds: { left: least(system.boxes, x => x.left), top: least(system.boxes, x => x.top), right: most(system.boxes, x => x.right), bottom: most(system.boxes, x => x.bottom) },
    };
  }

  // ---- Pictures of the bodies. The game's data doesn't say what one looks like, so these only show what kind it is
  const rgb = hex => [hex >> 16 & 255, hex >> 8 & 255, hex & 255];
  const limit = (value, low, high) => Math.min(Math.max(value, low), high);
  const contrast = (value, amount) => limit((value - 0.5) * amount + 0.5, 0, 1);
  function mix(a, b, amount) {
    amount = limit(amount, 0, 1);
    return [a[0] + (b[0] - a[0]) * amount, a[1] + (b[1] - a[1]) * amount, a[2] + (b[2] - a[2]) * amount];
  }
  function hash(x, y, z) {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1274126177) >>> 0;
    h = Math.imul(h ^ h >>> 13, 1274126177) >>> 0;
    return ((h ^ h >>> 16) & 0xffffff) / 0xffffff;
  }
  function smoothNoise(x, y, z) {
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    let fx = x - ix, fy = y - iy, fz = z - iz;
    fx *= fx * (3 - 2 * fx); fy *= fy * (3 - 2 * fy); fz *= fz * (3 - 2 * fz);
    const layer = k => {
      const a = hash(ix, iy, k), b = hash(ix, iy + 1, k);
      const c = a + (hash(ix + 1, iy, k) - a) * fx, d = b + (hash(ix + 1, iy + 1, k) - b) * fx;
      return c + (d - c) * fy;
    };
    const near = layer(iz);
    return near + (layer(iz + 1) - near) * fz;
  }
  function noise(x, y, z, layers) {
    let total = 0, strength = 1, sum = 0;
    for (let i = 0; i < layers; i++) {
      total += smoothNoise(x, y, z) * strength;
      sum += strength;
      strength *= 0.5;
      x = x * 2 + 11.7; y = y * 2 + 5.3; z = z * 2 + 7.9;
    }
    return total / sum;
  }

  const STAR_COLOURS = {
    O: [0x8fb4ff, 0xdce8ff], W: [0x9fc0ff, 0xeaf1ff], B: [0xa9cbe8, 0xeaf6ff], A: [0xc4d8ea, 0xffffff], F: [0xe9dda8, 0xfffff2], G: [0xf0b860, 0xfff0b8],
    K: [0xe08a3c, 0xffd070], M: [0xd8622a, 0xffb04c], C: [0xb8301c, 0xff7a3c], S: [0xc84a24, 0xff9a50], L: [0x980a1c, 0xd61052], T: [0x7e1850, 0x9c3a50],
    Y: [0x6e0a38, 0x7e3438], TTS: [0x5e0e3c, 0xa0304a], "?": [0xb0b0b0, 0xf0f0f0],
  };
  const ROCKS = {
    MetalRich: [[0x2a2624, 0x7a7068]],
    HighMetalContent: [[0x4a3a30, 0xa48a74], [0x3c3a3a, 0x8e8a86], [0x5a3e28, 0xb89468], [0x40444a, 0x8c9298]],
    Rocky: [[0x5e5048, 0xb8a898], [0x7a5c44, 0xd4b08c], [0x54504e, 0xa8a4a0], [0x6a4e42, 0xc09a84]],
    RockyIce: [[0x8a8c90, 0xdadde0]],
    Icy: [[0xc6c6c8, 0xf8f8fa], [0xbcbcc0, 0xf8f8fa]],
    Unknown: [[0x505050, 0x808080]],
  };
  const BANDS = {
    GasGiantClass1: [0xa08a70, 0xd2c2aa, 0xbca888],
    Cold: [0x24246c, 0x3c3c9c, 0x2e2e84],
    Mixed: [0x42427a, 0xd0c8b8, 0xb0a498],
    Brown: [0x584434, 0xa0948a, 0x786454],
    GasGiantClass2: [0xacaaa4, 0xe4e0d8, 0xccc6bc],
    GasGiantClass3: [0x22285c, 0x3c4688, 0x2c346e],
    Warm: [0x58545e, 0xa2847e, 0x7e6c6e],
    Hot: [0x2e2426, 0x706864, 0x443a3c],
    GasGiantClass4: [0x3a1e20, 0x7c3e3c, 0x582e2e],
    GasGiantClass5: [0x8c8a8a, 0xd0cecc, 0xb0aeae],
    Hottest: [0x4a403c, 0x928478, 0x6c5e58],
    GasGiantWaterLife: [0x8a8478, 0xccc8c0, 0xb2aa9a],
    GasGiantAmmoniaLife: [0x4e3820, 0xb4905a, 0x846034],
    WaterGiant: [0x50341a, 0xc6aa8a, 0x8a6a4a],
  };

  /** Most of a giant's colour goes by its temperature. These are halfway between those seen in the game. */
  function getGiantLook(body) {
    const heat = body.temperature;
    let type = body.type;
    // The game's helium giants look like the ordinary ones of the same temperature
    if (type === "HeliumGasGiant") type = "GasGiantClass" + (heat <= 0 ? 2 : heat < 150 ? 1 : heat < 350 ? 2 : heat < 850 ? 3 : heat < 1400 ? 4 : 5);
    if (type === "GasGiantClass1") return heat <= 0 ? type : heat < 74.5 ? "Cold" : heat < 83 ? "Mixed" : heat < 110 ? type : "Brown";
    if (type === "GasGiantClass3") return heat < 540 ? type : heat < 685 ? "Warm" : "Hot";
    return type === "GasGiantClass5" && heat > 2850 ? "Hottest" : type;
  }
  function getLook(body) {
    if (isGiant(body)) return getGiantLook(body);
    if (!body.isStar) return body.type;
    if (body.type !== "Star") return body.type;
    const star = body.star.toUpperCase();
    // Young stars look like any other of the same temperature
    if (body.temperature > 0 && (star.startsWith("TTS") || star.startsWith("AE"))) {
      const heat = body.temperature;
      return heat >= 10000 ? "B" : heat >= 7500 ? "A" : heat >= 6000 ? "F" : heat >= 5200 ? "G" : heat >= 3700 ? "K" : heat >= 2000 ? "M" : heat >= 1300 ? "L" : heat >= 700 ? "T" : "Y";
    }
    const look = star.startsWith("TTS") ? "TTS" : star.startsWith("AE") ? "A" : star.startsWith("MS") ? "S" : star.slice(0, 1);
    return Object.hasOwn(STAR_COLOURS, look) ? look : "?";
  }
  /** The game tints a system's planets with the light of the main star. */
  function getTint(bodies) {
    let star = null;
    for (const body of bodies) if (body.type === "Star" && (!star || body.radius > star.radius)) star = body;
    const look = star ? getLook(star) : "";
    return "OWB".includes(look) && look ? 0xdce4ff : look === "A" ? 0xe4e2ff : look === "K" ? 0xfff3eb
      : ["M", "C", "S", "L", "T", "Y", "TTS"].includes(look) ? 0xffe8cf : 0xffffff;
  }
  function getGlow(body) {
    return rgb(body.type === "NeutronStar" ? 0x7c86ff : body.type === "WhiteDwarf" ? 0xa8c4ff : (STAR_COLOURS[getLook(body)] ?? STAR_COLOURS["?"])[1]);
  }

  /** Gives the colour of a point on a body, for any point on a ball of size 1. */
  function getPainter(body, look, variant) {
    if (look === "BlackHole") return (x, y, z, distance) => mix([0, 0, 0], rgb(0x8c96b4), (distance - 0.95) * 20);
    if (look === "NeutronStar" || look === "WhiteDwarf") {
      const [a, b] = look === "NeutronStar" ? [rgb(0xd4d2ff), rgb(0xf2f0ff)] : [rgb(0xd0d8f4), rgb(0xf2f6ff)];
      return (x, y, z) => mix(a, b, noise(x * 3, y * 3, z * 3, 3));
    }
    if (body.isStar) {
      const [dark, light] = STAR_COLOURS[look].map(rgb);
      if (look === "T" || look === "Y" || look === "TTS")
        return (x, y, z) => mix(dark, light, contrast(noise(x * 0.8, y * 5 + noise(x * 2, y * 2, z * 2, 3) * 0.9, z * 0.8, 3), 2.4));
      return (x, y, z) => mix(dark, light, contrast(noise(x * 2.6, y * 2.6, z * 2.6, 4) * 0.5 + noise(x * 24, y * 24, z * 24, 3) * 0.5, 2.8) + 0.12);
    }
    const white = [255, 255, 255];
    // Only the thickest parts, or they hide what is below
    const clouds = (x, y, z) => contrast(noise(x * 2.4 + 20, y * 4.2, z * 2.4, 5) - 0.16, 4.5) * 0.85;
    if (look === "EarthLike") {
      const [forest, desert, deep, sea, ice] = [0x3e7030, 0x9c8450, 0x0c2c5c, 0x1f5f96, 0xf0f6fa].map(rgb);
      return (x, y, z) => {
        const height = noise(x * 1.8, y * 1.8, z * 1.8, 6);
        const ground = Math.abs(y) > 0.8 + height * 0.2 ? ice
          : height > 0.47 ? mix(forest, desert, contrast(noise(x * 3, y * 3, z * 3, 4) - 0.12, 2.5)) : mix(deep, sea, height * 1.7);
        return mix(ground, white, clouds(x, y, z));
      };
    }
    if (look === "WaterWorld") {
      const [deep, sea] = [rgb(0x0a2a66), rgb(0x2c78b4)];
      return (x, y, z) => mix(mix(deep, sea, noise(x * 2, y * 2, z * 2, 5)), white, clouds(x, y, z));
    }
    if (look === "AmmoniaWorld") {
      const [dark, light, cloud] = [0x5a3818, 0xc8a050, 0xead9a8].map(rgb);
      return (x, y, z) => mix(mix(dark, light, contrast(noise(x * 2, y * 2, z * 2, 5), 2)), cloud, clouds(x, y, z) * 0.7);
    }
    if (BANDS[look]) {
      const [dark, light, middle] = BANDS[look].map(rgb);
      return (x, y, z) => {
        const swirl = noise(x * 3, y * 6, z * 3, 4) - 0.5;
        return mix(mix(dark, light, contrast(noise(3, y * 5 + swirl * 0.7, 7, 4), 2.6)), middle, noise(x * 2, y * 9, z * 2, 3) * 0.7);
      };
    }
    const rocks = ROCKS[look] ?? ROCKS.Unknown;
    const [dark, light] = rocks[variant % rocks.length].map(rgb);
    const rock = (x, y, z) => mix(dark, light, contrast(noise(x * 1.7, y * 1.7, z * 1.7, 3) * 0.55 + noise(x * 6, y * 6, z * 6, 4) * 0.45, 2.4));
    if (look !== "Icy") return rock;
    const crack = rgb(0xa0968c);
    return (x, y, z) => mix(crack, rock(x, y, z), Math.min(1, 0.4 + Math.abs(noise(x * 3 + 9, y * 3, z * 3, 4) - 0.5) * 14));
  }

  const RING_LEAN = 14 * Math.PI / 180;
  const images = new Map();
  const getImageKey = (body, tint) => getLook(body) + "|" + Math.abs(body.id) % 4 + (body.isStar ? "" : "|" + tint);

  function createImage(body, tint) {
    const size = body.isStar ? 320 : 160, look = getLook(body), variant = Math.abs(body.id) % 4;
    const paint = getPainter(body, look, variant), offset = variant * 37.3;
    const shade = body.isStar ? [1, 1, 1] : rgb(tint).map(x => x / 255);
    // The bands lean the same way as the rings
    const lean = BANDS[look] || look === "T" || look === "Y" || look === "TTS" ? RING_LEAN : 0, leanX = Math.cos(lean), leanY = Math.sin(lean);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const context = canvas.getContext("2d"), image = context.createImageData(size, size), pixels = image.data;
    for (let row = 0, i = 0; row < size; row++) {
      const y = (row + 0.5) / size * 2 - 1;
      for (let column = 0; column < size; column++, i += 4) {
        const x = (column + 0.5) / size * 2 - 1, distance = Math.sqrt(x * x + y * y);
        const alpha = limit((1 - distance) * size / 2, 0, 1);
        if (alpha <= 0) continue;
        const z = Math.sqrt(Math.max(0, 1 - distance * distance));
        // Planets are lit from the left, where the star is
        const light = look === "BlackHole" ? 1 : body.isStar ? 0.72 + 0.28 * Math.sqrt(z)
          : 0.25 + 0.8 * Math.pow(limit((x * -0.6 + y * -0.1 + z * 0.79 + 0.5) / 1.5, 0, 1), 0.8);
        const colour = paint(x * leanX - y * leanY + offset, y * leanX + x * leanY, z, distance);
        for (let part = 0; part < 3; part++) pixels[i + part] = colour[part] * light * shade[part];
        pixels[i + 3] = alpha * 255;
      }
    }
    context.putImageData(image, 0, 0);
    return canvas;
  }

  // ---- Drawing
  function drawArc(c, x, y, radius, from, sweep) {
    c.beginPath();
    c.arc(x, y, radius, from * Math.PI / 180, (from - sweep) * Math.PI / 180, true);
    c.stroke();
  }

  function drawRings(c, item, front) {
    const { body, radius } = item;
    if (!body.rings.length) return;
    const outermost = Math.max(most(body.rings, x => x.outer), 1.01);
    const scale = size => radius * (1.12 + (OUTER_RING - 1.12) * limit((size - 1) / (outermost - 1), 0, 1));
    c.save();
    c.translate(item.x, item.y);
    c.rotate(-RING_LEAN);
    c.beginPath();
    c.rect(-radius * 3, front ? -0.3 : -radius, radius * 6, radius + 0.3);
    c.clip();
    c.scale(1, 0.17);
    c.globalAlpha = 0.84;
    for (const ring of body.rings) {
      const inner = scale(ring.inner), outer = scale(ring.outer);
      c.lineWidth = Math.max(outer - inner - radius * 0.03, radius * 0.05);
      c.strokeStyle = RINGS[ring.type];
      c.beginPath();
      c.arc(0, 0, (inner + outer) / 2, 0, Math.PI * 2);
      c.stroke();
    }
    c.restore();
  }

  function drawBelt(c, item) {
    // The same every time it is drawn
    let seed = Math.abs(item.body.id) + 1;
    const random = () => (seed = Math.imul(seed, 48271) % 2147483647 & 2147483647) / 2147483647;
    for (let i = 0; i < 150; i++) {
      const y = random() * 2 - 1, width = BELT_WIDTH * 0.75 * Math.pow(1 - Math.abs(y), 0.6);
      const x = (random() + random() - 1) * width, size = 0.4 + random() * random() * 1.8;
      c.fillStyle = ["#8c7c50", "#b8a878", "#d8d4c4", "#6c6450"][Math.floor(random() * 4) % 4];
      c.beginPath();
      c.ellipse(item.x + x, item.y + y * BELT_HEIGHT, size, size * 0.8, 0, 0, Math.PI * 2);
      c.fill();
    }
  }

  function drawBody(c, item, tint) {
    const { body, x, y, radius } = item;
    if (body.type === "Belt") return drawBelt(c, item);
    if (body.isStar && body.type !== "BlackHole") {
      const size = radius * STAR_GLOW, glow = getGlow(body).join(" "), fill = c.createRadialGradient(x, y, 0, x, y, size);
      fill.addColorStop(1 / STAR_GLOW, `rgb(${glow} / .59)`);
      fill.addColorStop(1, `rgb(${glow} / 0)`);
      c.fillStyle = fill;
      c.beginPath(); c.arc(x, y, size, 0, Math.PI * 2); c.fill();
    } else if (body.isPlanet) {
      if (hasAtmosphereRing(body)) {
        // Brighter towards the outside
        const ring = getAtmosphereRadius(body), fill = c.createRadialGradient(x, y, 0, x, y, ring);
        for (const [offset, opacity] of [[0.6, 0.45], [0.8, 0.65], [0.95, 0.93], [1, 0.9]]) fill.addColorStop(offset, `rgb(23 90 116 / ${opacity})`);
        c.fillStyle = fill;
        c.beginPath(); c.arc(x, y, ring, 0, Math.PI * 2); c.fill();
      }
      if (body.landable && !isGiant(body)) {
        c.strokeStyle = "#2fa4c6"; c.lineWidth = 1.2;
        drawArc(c, x, y, getLandableRadius(body), -43, 202);
      }
    }
    drawRings(c, item, false);
    const image = images.get(getImageKey(body, tint));
    if (image) {
      c.drawImage(image, x - radius, y - radius, radius * 2, radius * 2);
    } else {
      // Until its picture is ready
      c.fillStyle = body.isStar && body.type !== "BlackHole" ? `rgb(${getGlow(body).join(" ")})` : "#444";
      c.beginPath(); c.arc(x, y, radius, 0, Math.PI * 2); c.fill();
    }
    drawRings(c, item, true);
  }

  function drawSlot(c, item) {
    const { x, y, radius, build } = item;
    c.beginPath();
    c.arc(x, y, radius, 0, Math.PI * 2);
    if (!build) {
      c.strokeStyle = "#a0a0a0"; c.lineWidth = 0.8;
      c.setLineDash([1.9, 0.96]); c.stroke(); c.setLineDash([]);
      c.strokeStyle = "#d0d0d0";
      c.beginPath(); c.moveTo(x - 2.5, y); c.lineTo(x + 2.5, y); c.moveTo(x, y - 2.5); c.lineTo(x, y + 2.5); c.stroke();
      return;
    }
    const colour = STATUS_COLOURS[build.status];
    c.fillStyle = "#101010"; c.fill();
    c.strokeStyle = colour; c.lineWidth = build.status === "Building" ? 1.1 : build.status === "Built" ? 1 : 0.9;
    if (build.status === "Planned") c.setLineDash([2.2, 1.1]);
    c.stroke(); c.setLineDash([]);

    c.save();
    c.translate(x, y); c.scale(radius, radius);
    c.fillStyle = colour;
    c.beginPath();
    if (build.kind === "Starport") {
      [[-0.28, -0.5], [0.28, -0.5], [0.56, 0], [0.28, 0.5], [-0.28, 0.5], [-0.56, 0]].forEach(p => c.lineTo(...p));
      c.closePath();
      c.rect(-0.3, -0.11, 0.6, 0.22);
    } else if (build.kind === "Outpost") {
      c.rect(-0.4, -0.4, 0.8, 0.8);
    } else {
      [[0, -0.5], [0.5, 0], [0, 0.5], [-0.5, 0]].forEach(p => c.lineTo(...p));
    }
    c.fill("evenodd");
    c.restore();

    if (build.isPrimary) {
      const left = x + radius * 0.72, top = y - radius * 0.72 - 5.5;
      c.fillStyle = colour;
      c.fillRect(left, top, 0.8, 6);
      c.fillRect(left, top, 4.5, 2.8);
    }
  }

  function drawLabel(c, item, scene) {
    const label = scene.getLabelBox(item.radius), left = item.x + label.left, top = item.y + label.top;
    c.fillStyle = "rgb(16 16 16 / .91)"; c.strokeStyle = "#e0e0e0"; c.lineWidth = 0.8;
    c.fillRect(left, top, scene.labelWidth, LABEL_HEIGHT);
    c.strokeRect(left, top, scene.labelWidth, LABEL_HEIGHT);
    c.fillStyle = "#e0e0e0";
    // A small building
    c.fillRect(left + 3, top + LABEL_HEIGHT - 9.5, 3, 7);
    c.fillRect(left + 6.8, top + LABEL_HEIGHT - 7, 3, 4.5);
    c.font = "9px " + FONT; c.textAlign = "center"; c.textBaseline = "middle";
    c.fillText(getLabelText(item.body), left + (LABEL_ICON + scene.labelWidth - LABEL_MARGIN) / 2, top + LABEL_HEIGHT / 2 + 0.5);
  }

  const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

  /** Below and to the right is the one side lines don't go. */
  function placeNames(c, scene) {
    const taken = [];
    for (const { body, x, y, radius } of scene.items.filter(i => i.type === "Body" && i.body.name && i.body.type !== "Belt")) {
      const size = body.isStar ? 16 : 6.5, edge = (body.isStar ? radius : Math.max(radius + 4, getOuterRadius(body))) * 0.71;
      c.font = size + "px " + FONT;
      const name = { ...box(x + edge + 1.5, y + edge - 2, c.measureText(body.name).width, size * 1.33), size, text: body.name };
      for (let i = 0; i < 3 && taken.some(other => overlaps(name, other)); i++) { name.top += size * 1.33; name.bottom += size * 1.33; }
      taken.push(name);
    }
    return taken;
  }

  // ---- On the page
  function describe(body) {
    const type = body.type === "Star" && body.star ? "Class " + body.star.replace(/_/g, " ") + " star" : TYPES[body.type] ?? "Not scanned";
    const facts = [body.name && type, body.landable && "landable", body.atmosphere && "atmosphere", body.terraformable && "terraformable", body.geo && "geological", body.bio && "biological",
      body.locked && "tidally locked", body.rings.length && "rings"].filter(Boolean).join(", ");
    const lines = facts ? [facts] : [];
    if (hasLabel(body)) lines.push(body.surfaceSlots === 0 ? `${body.surfaceBuilds.length} on the surface`
      : `${body.surfaceBuilds.length} of ${body.surfaceSlots} surface slots used${body.isEstimate ? " (estimated)" : ""}`);
    if (body.orbitalSlots !== null || body.orbitalBuilds.length)
      lines.push(body.orbitalSlots === null ? `${body.orbitalBuilds.length} in orbit` : `${body.orbitalBuilds.length} of ${body.orbitalSlots} orbital slots used`);
    const builds = [...body.orbitalBuilds, ...body.surfaceBuilds].map(x => `${x.name} (${{ Planned: "planned", Building: "being built", Built: "built" }[x.status]})`);
    if (builds.length) lines.push(builds.join(", "));
    return { name: body.name || type, lines };
  }

  class View {
    /** @param onSelect Is given what to say about the body that was picked, or null. */
    constructor(canvas, onSelect) {
      this.canvas = canvas;
      this.context = canvas.getContext("2d");
      this.onSelect = onSelect;
      this.scene = null;
      this.pointers = new Map();
      new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
      addEventListener("resize", () => this.resize());
      canvas.addEventListener("pointerdown", e => this.press(e));
      canvas.addEventListener("pointermove", e => this.drag(e));
      for (const name of ["pointerup", "pointercancel"]) canvas.addEventListener(name, e => this.release(e));
      canvas.addEventListener("wheel", e => {
        // The page has to be able to scroll past the map
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        this.zoom(Math.exp(-limit(e.deltaY, -100, 100) * 0.003), e.offsetX, e.offsetY);
      }, { passive: false });
    }

    /** @returns False if there is nothing to draw. */
    show(bodies) {
      const c = this.context;
      this.selected = null;
      c.font = "9px " + FONT;
      const text = most(bodies.filter(hasLabel), x => c.measureText(getLabelText(x)).width);
      this.scene = createScene(bodies, Math.max(LABEL_WIDTH, Math.ceil(LABEL_ICON + Math.max(text, 0) + LABEL_MARGIN)));
      this.scene.tint = getTint(bodies);
      if (!this.scene) return false;

      this.names = placeNames(c, this.scene);
      this.bounds = { ...this.scene.bounds };
      for (const name of this.names) {
        this.bounds.right = Math.max(this.bounds.right, name.right);
        this.bounds.bottom = Math.max(this.bounds.bottom, name.bottom);
      }
      this.isFit = true;
      this.width = 0;
      this.resize();
      this.paint(this.scene);
      return true;
    }

    /** One picture at a time, as each takes a moment. */
    paint(scene) {
      const item = scene.items.find(x => x.type === "Body" && x.body.type !== "Belt" && !images.has(getImageKey(x.body, scene.tint)));
      if (!item || scene !== this.scene) return;
      images.set(getImageKey(item.body, scene.tint), createImage(item.body, scene.tint));
      this.draw();
      setTimeout(() => this.paint(scene));
    }

    resize() {
      const width = this.canvas.parentElement.clientWidth;
      if (!this.scene || !width || width === this.width && this.isFit && this.ratio === devicePixelRatio) return;
      this.width = width;
      const margin = Math.min(24, width / 40), { left, top, right, bottom } = this.bounds;
      const highest = Math.max(240, Math.min(620, innerHeight * 0.7));
      this.fitScale = Math.min((width - margin * 2) / (right - left), (highest - margin * 2) / (bottom - top), 2.5);
      this.height = Math.round(Math.max(180, (bottom - top) * this.fitScale + margin * 2));
      this.ratio = devicePixelRatio;
      this.canvas.width = Math.round(width * this.ratio);
      this.canvas.height = Math.round(this.height * this.ratio);
      this.canvas.style.height = this.height + "px";
      if (this.isFit) this.fit();
      else this.draw();
    }

    fit() {
      this.isFit = true;
      this.scale = this.fitScale;
      this.x = (this.width - (this.bounds.left + this.bounds.right) * this.scale) / 2;
      this.y = (this.height - (this.bounds.top + this.bounds.bottom) * this.scale) / 2;
      this.moved();
    }

    moved() {
      // Some of the map always stays in view
      const { left, top, right, bottom } = this.bounds, edge = 60;
      this.x = limit(this.x, edge - right * this.scale, this.width - edge - left * this.scale);
      this.y = limit(this.y, edge - bottom * this.scale, this.height - edge - top * this.scale);
      // Touch still scrolls the page until the map is zoomed in
      this.canvas.style.touchAction = this.isFit ? "pan-y" : "none";
      this.draw();
    }

    zoom(amount, x = this.width / 2, y = this.height / 2) {
      const scale = limit(this.scale * amount, this.fitScale, MAX_SCALE);
      if (scale <= this.fitScale) return this.fit();
      this.isFit = false;
      this.x = x - (x - this.x) * scale / this.scale;
      this.y = y - (y - this.y) * scale / this.scale;
      this.scale = scale;
      this.moved();
    }

    press(e) {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      this.canvas.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      this.wasDragged = this.pointers.size > 1;
      this.pressed = { x: e.offsetX, y: e.offsetY };
    }

    drag(e) {
      const last = this.pointers.get(e.pointerId);
      if (!last) {
        this.canvas.style.cursor = this.find(e.offsetX, e.offsetY) ? "pointer" : "grab";
        return;
      }
      const now = { x: e.offsetX, y: e.offsetY };
      if (this.pointers.size === 2) {
        const other = [...this.pointers].find(([id]) => id !== e.pointerId)[1];
        const before = Math.hypot(last.x - other.x, last.y - other.y), after = Math.hypot(now.x - other.x, now.y - other.y);
        this.pointers.set(e.pointerId, now);
        if (before > 0) this.zoom(after / before, (now.x + other.x) / 2, (now.y + other.y) / 2);
        return;
      }
      if (!this.wasDragged && Math.hypot(now.x - this.pressed.x, now.y - this.pressed.y) < 5) return;
      this.wasDragged = true;
      this.canvas.style.cursor = "grabbing";
      this.pointers.set(e.pointerId, now);
      if (this.isFit) return;
      this.x += now.x - last.x;
      this.y += now.y - last.y;
      this.moved();
    }

    release(e) {
      if (!this.pointers.delete(e.pointerId) || e.type === "pointercancel" || this.wasDragged) return;
      const body = this.find(e.offsetX, e.offsetY);
      this.selected = body;
      this.onSelect(body && describe(body));
      this.draw();
    }

    find(x, y) {
      if (!this.scene) return null;
      const [px, py] = [(x - this.x) / this.scale, (y - this.y) / this.scale], reach = 8 / this.scale;
      let found = null, closest = Infinity;
      for (const item of this.scene.items) {
        if (item.type === "Cross") continue;
        const isBelt = item.type === "Body" && item.body.type === "Belt";
        const distance = isBelt ? Math.max(Math.abs(px - item.x) - BELT_WIDTH, Math.abs(py - item.y) - BELT_HEIGHT) : Math.hypot(px - item.x, py - item.y) - item.radius;
        if (distance < closest && distance <= reach) { closest = distance; found = item.body; }
      }
      return found;
    }

    draw() {
      const c = this.context, { scene, ratio, scale } = this;
      c.setTransform(ratio, 0, 0, ratio, 0, 0);
      c.fillStyle = "#000";
      c.fillRect(0, 0, this.width, this.height);
      c.strokeStyle = "#1c1c1c"; c.lineWidth = 1;
      c.beginPath();
      for (let x = 30; x < this.width; x += 60) { c.moveTo(x, 0); c.lineTo(x, this.height); }
      for (let y = 30; y < this.height; y += 60) { c.moveTo(0, y); c.lineTo(this.width, y); }
      c.stroke();

      c.setTransform(ratio * scale, 0, 0, ratio * scale, this.x * ratio, this.y * ratio);
      c.strokeStyle = "#b4b4b4";
      c.beginPath();
      for (const line of scene.lines) { c.moveTo(line[0], line[1]); c.lineTo(line[2], line[3]); }
      for (const { x, y, radius: r } of scene.items.filter(i => i.type === "Cross")) { c.moveTo(x - r, y - r); c.lineTo(x + r, y + r); c.moveTo(x - r, y + r); c.lineTo(x + r, y - r); }
      c.stroke();
      for (const item of scene.items) {
        if (item.type === "Body") drawBody(c, item, this.scene.tint);
        else if (item.type === "OrbitalSlot") drawSlot(c, item);
      }
      for (const item of scene.items) if (item.type === "Body" && hasLabel(item.body)) drawLabel(c, item, scene);

      c.fillStyle = "#a8a8a8"; c.textAlign = "left"; c.textBaseline = "top";
      for (const name of this.names) { c.font = name.size + "px " + FONT; c.fillText(name.text, name.left, name.top); }

      const picked = this.selected && scene.items.find(x => x.type === "Body" && x.body === this.selected);
      if (picked) {
        const radius = picked.body.type === "Belt" ? BELT_HEIGHT : Math.max(picked.radius + 7, getOuterRadius(picked.body) + 3);
        c.strokeStyle = "#fff"; c.lineWidth = limit(radius * 0.08, 1.2, 4);
        for (const start of [-105, 15, 135]) drawArc(c, picked.x, picked.y, radius, start, 80);
      }
    }
  }

  return { read, createScene, getKind, View };
})();
