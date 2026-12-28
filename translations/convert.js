"use strict";
// Turns a translator's spreadsheet into a language file for the app, or moves their work into the newest spreadsheet.
// That is all done here. Nothing is sent anywhere until the Send button is used, and then only that spreadsheet.
// Does the same as the script that puts the spreadsheets into the app, so what is tried is what goes in.
(function () {
  const CODES = { "German": "de", "French": "fr", "Spanish": "es", "Brazilian Portuguese": "pt-BR", "Russian": "ru" };
  const MAX_SIZE = 20 * 1024 * 1024, MAX_PROBLEMS = 100;
  const SEND_TO = "https://api.warmedxmints.co.uk/v1/translations", MAX_SENT = 2 * 1024 * 1024;
  const ENDING = /( ?:|\.\.\.|\?)$/;
  const $ = id => document.getElementById(id);

  class Problem extends Error { }

  // ---- The spreadsheet, which is a zip of XML files
  async function unzip(file) {
    const bytes = new Uint8Array(await file.arrayBuffer()), view = new DataView(bytes.buffer), files = new Map();
    let end = bytes.length - 22;
    while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Problem("That isn’t an Excel file. Save it as .xlsx, then try again.");
    let at = view.getUint32(end + 16, true);
    for (let i = view.getUint16(end + 10, true); i > 0; i--) {
      const method = view.getUint16(at + 10, true), size = view.getUint32(at + 20, true), start = view.getUint32(at + 42, true);
      const nameLength = view.getUint16(at + 28, true);
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
      const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
      files.set(name, { method, data: bytes.subarray(from, from + size) });
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }
    return files;
  }

  async function readXml(files, name) {
    const file = files.get(name);
    if (!file) throw new Problem("Part of that spreadsheet is missing. Save it again as .xlsx, then try again.");
    let blob = new Blob([file.data]);
    if (file.method === 8) blob = await new Response(blob.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob();
    const xml = new DOMParser().parseFromString(await blob.text(), "application/xml");
    if (xml.getElementsByTagName("parsererror").length) throw new Problem("That spreadsheet can’t be read. Save it again as .xlsx, then try again.");
    return xml;
  }

  const all = (from, name) => [...from.getElementsByTagNameNS("*", name)];
  // Text can be in parts, each with its own style. Pronunciation notes are left out
  const getText = from => [...from.children].filter(x => x.localName === "t" || x.localName === "r")
    .map(x => x.localName === "t" ? x.textContent : all(x, "t").map(t => t.textContent).join("")).join("");

  const getColumn = cell => [...cell.getAttribute("r").match(/^[A-Z]+/)[0]].reduce((column, x) => column * 26 + x.charCodeAt(0) - 64, 0) - 1;

  // Every sheet by name, with the name and XML of its file, and its rows of text
  async function readBook(file) {
    const files = await unzip(file), sheets = new Map();
    const shared = files.has("xl/sharedStrings.xml") ? all(await readXml(files, "xl/sharedStrings.xml"), "si").map(getText) : [];
    const places = new Map(all(await readXml(files, "xl/_rels/workbook.xml.rels"), "Relationship").map(x => [x.getAttribute("Id"), x.getAttribute("Target")]));
    for (const sheet of all(await readXml(files, "xl/workbook.xml"), "sheet")) {
      const id = [...sheet.attributes].find(x => x.localName === "id" && x.namespaceURI)?.value, place = places.get(id) ?? "";
      const path = place.startsWith("/") ? place.slice(1) : "xl/" + place, xml = await readXml(files, path);
      sheets.set(sheet.getAttribute("name"), { path, xml, rows: all(xml, "row").map(row => {
        const values = [];
        for (const cell of all(row, "c")) {
          const type = cell.getAttribute("t"), value = all(cell, "v")[0]?.textContent ?? "", inline = all(cell, "is")[0];
          const text = type === "s" ? shared[+value] : type === "inlineStr" ? (inline ? getText(inline) : "") : value;
          values[getColumn(cell)] = (text ?? "").replace(/\r\n/g, "\n").trim();
        }
        return Array.from(values, x => x ?? "");
      }) });
    }
    return { files, sheets };
  }

  const readSheets = async file => new Map([...(await readBook(file)).sheets].map(([name, x]) => [name, x.rows.filter(row => row.length)]));

  function getChecksum(bytes) {
    let sum = -1;
    for (const x of bytes) {
      sum ^= x;
      for (let i = 0; i < 8; i++) sum = sum >>> 1 ^ (sum & 1 ? 0xedb88320 : 0);
    }
    return ~sum >>> 0;
  }

  // Not compressed, as it is only a megabyte or two and opens the same
  function zip(files) {
    const parts = [], entries = [];
    let at = 0, entriesSize = 0;
    for (const [name, data] of files) {
      const nameBytes = new TextEncoder().encode(name), sum = getChecksum(data);
      const start = new DataView(new ArrayBuffer(30)), entry = new DataView(new ArrayBuffer(46));
      start.setUint32(0, 0x04034b50, true);
      entry.setUint32(0, 0x02014b50, true);
      entry.setUint16(4, 20, true);
      for (const [view, from] of [[start, 4], [entry, 6]]) {
        view.setUint16(from, 20, true);
        view.setUint16(from + 2, 0x0800, true);
        view.setUint16(from + 8, 0x0021, true);
        view.setUint32(from + 10, sum, true);
        view.setUint32(from + 14, data.length, true);
        view.setUint32(from + 18, data.length, true);
        view.setUint16(from + 22, nameBytes.length, true);
      }
      entry.setUint32(42, at, true);
      parts.push(start.buffer, nameBytes, data);
      entries.push(entry.buffer, nameBytes);
      at += 30 + nameBytes.length + data.length;
      entriesSize += 46 + nameBytes.length;
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.size, true);
    end.setUint16(10, files.size, true);
    end.setUint32(12, entriesSize, true);
    end.setUint32(16, at, true);
    return new Blob([...parts, ...entries, end.buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  }

  // ---- What was translated
  // Texts that differ only by capitals or a colon have one row between them
  const normalise = text => (text.startsWith("_") ? text.slice(1) : text).replace(/\s+/g, " ").trim().toLowerCase().replace(ENDING, "").trim();
  const getValues = text => [...new Set([...text.matchAll(/\{(\d+)/g)].map(x => x[1]))].sort().join();
  const countBars = text => text.split("|").length;

  function getAnswers(sheets) {
    const answers = new Map();
    // Key terms go last, as they are what the translator decided on
    const names = [...sheets.keys()].sort((a, b) => (a === "Key terms") - (b === "Key terms"));
    for (const [head, ...rows] of names.map(x => sheets.get(x)).filter(x => x.length)) {
      const column = ["Your correction", "Your translation"].map(x => head.indexOf(x)).find(x => x >= 0) ?? -1, english = head.indexOf("English");
      if (column < 0 || english < 0) continue;
      for (const row of rows) if (row[column] && row[english]) answers.set(normalise(row[english]), { english: row[english], text: row[column] });
    }
    return answers;
  }

  function fit(english, answer) {
    if (english === answer.english) return answer.text;
    const text = answer.text.replace(ENDING, "") + (english.match(ENDING)?.[0] ?? "");
    const isCapitals = x => x === x.toUpperCase() && x !== x.toLowerCase();
    return isCapitals(english) && !isCapitals(answer.english) && !text.includes("{") ? text.toUpperCase() : text;
  }

  function isWrong(english, text) {
    if (text.includes("|") && !english.includes("|")) return text.split("|").some(x => getValues(x) !== getValues(english));
    return getValues(text) !== getValues(english) || countBars(text) !== countBars(english);
  }

  async function readSpreadsheet(file) {
    if (file.size > MAX_SIZE) throw new Problem("That file is too big to be one of these spreadsheets.");
    const sheets = await readSheets(file), main = sheets.get("All texts")?.[0] ?? [], name = main[main.indexOf("English") + 1];
    const code = CODES[name], isNew = !code && main.includes("Your translation");
    if (!code && !isNew) throw new Problem("That isn’t one of the spreadsheets from this page, or its headings have been changed.");
    return { sheets, code, isNew, filename: `ODEliteTracker-${isNew ? "New language" : name}.xlsx`.replaceAll(" ", "-") };
  }

  async function convert(file) {
    let { sheets, code, isNew } = await readSpreadsheet(file);
    const label = Object.keys(CODES).find(x => CODES[x] === code) ?? "New language";
    const answers = getAnswers(sheets);
    if (!answers.size) throw new Problem("Nothing is filled in yet. Write in the yellow column of the spreadsheet, save it, then choose it again.");

    const reply = await fetch((isNew ? "new-language" : code) + ".json");
    if (!reply.ok) throw new Problem("The language file couldn’t be downloaded. Try again in a minute.");
    const language = await reply.json();
    if (isNew) {
      const [name, newCode, author] = (sheets.get("About") ?? []).slice(1).map(x => x[1] ?? "");
      if (!name || !/^[A-Za-z]{2,3}([-_][A-Za-z0-9]{2,8})*$/.test(newCode ?? "")) throw new Problem("Fill in your language and its short code, such as it or zh-CN, on the About sheet. Then save it and choose it again.");
      code = newCode;
      Object.assign(language, { code, name, author: author ?? "" });
    }

    const used = new Set(), wrong = new Set();
    let changed = 0, filled = 0;
    for (const [english, old] of Object.entries(language.texts)) {
      const key = normalise(english), answer = answers.get(key);
      if (answer) {
        used.add(key);
        const text = fit(english, answer);
        if (isWrong(english, text)) wrong.add(answer.english);
        else if (text !== old) { language.texts[english] = text; changed++; }
      }
      if (language.texts[english]) filled++;
    }
    const lost = [...answers].filter(([key]) => !used.has(key)).map(([, x]) => x.english);
    return { code, label, language, changed, filled, total: Object.keys(language.texts).length, isNew, wrong: [...wrong], lost };
  }

  // ---- The newest spreadsheet, with what was written in an older one
  const WRITTEN = ["Your correction", "Your translation", "Your answer", "Comment"], NEW = "New";

  async function update(file) {
    const { sheets, filename } = await readSpreadsheet(file);
    const reply = await fetch(filename, { cache: "no-cache" });
    if (!reply.ok) throw new Problem("The newest spreadsheet couldn’t be downloaded. Try again in a minute.");
    const { files, sheets: newest } = await readBook(await reply.blob());
    const sharedPath = "xl/sharedStrings.xml", shared = await readXml(files, sharedPath), changed = new Map([[sharedPath, shared]]);
    let count = all(shared, "si").length, added = 0, moved = 0;
    const make = (xml, name, text = "") => {
      const made = xml.createElementNS(xml.documentElement.namespaceURI, name);
      made.textContent = text;
      return made;
    };
    const write = (xml, cell, text) => {
      const line = make(shared, "t", text), item = make(shared, "si");
      line.setAttribute("xml:space", "preserve");
      item.append(line);
      shared.documentElement.append(item);
      cell.setAttribute("t", "s");
      cell.replaceChildren(make(xml, "v", String(count++)));
    };

    const lost = [];
    for (const [name, { path, xml, rows: [newHead, ...newRows] }] of newest) {
      const key = ["English", "Question"].find(x => newHead?.includes(x));
      if (!key || !sheets.has(name)) continue;
      const exact = new Map(), similar = new Map();
      // Some spreadsheets had what was new on a sheet of its own as well
      for (const [head, ...rows] of (name === "All texts" ? ["New texts", name] : [name]).map(x => sheets.get(x)).filter(x => x?.[0]?.includes(key))) {
        for (const row of rows) {
          const english = row[head.indexOf(key)] ?? "", entry = exact.get(english) ?? { english, written: new Map(), used: false };
          for (const x of WRITTEN) {
            const text = row[head.indexOf(x)];
            if (text && !(x === "Comment" && text === NEW)) entry.written.set(x, text);
          }
          exact.set(english, entry);
          similar.set(normalise(english), entry);
        }
      }
      changed.set(path, xml);
      const xmlRows = all(xml, "row").slice(1);
      newRows.forEach((row, i) => {
        const english = row[newHead.indexOf(key)], entry = exact.get(english) ?? similar.get(normalise(english));
        const cells = new Map(all(xmlRows[i], "c").map(x => [getColumn(x), x]));
        // So that they can be found with the filter
        if (!entry && name === "All texts") added++;
        for (const [column, text] of entry?.written ?? (name === "All texts" ? [["Comment", NEW]] : [])) {
          const cell = cells.get(newHead.indexOf(column));
          if (cell) write(xml, cell, text);
        }
        if (entry && !entry.used) {
          entry.used = true;
          if (entry.written.size) moved++;
        }
      });
      for (const x of exact.values()) if (!x.used && x.written.size) lost.push(`${x.english} → ${[...x.written.values()].join(", ")}`);
    }
    // These are optional, and would now be wrong
    for (const x of ["count", "uniqueCount"]) shared.documentElement.removeAttribute(x);

    const output = new Map();
    for (const name of files.keys()) output.set(name, new TextEncoder().encode(new XMLSerializer().serializeToString(changed.get(name) ?? await readXml(files, name))));
    return { file: zip(output), filename, added, moved, lost };
  }

  // ---- The page
  const count = (number, one, many) => `${number} ${number === 1 ? one : many}`;

  // One place to choose a spreadsheet, with the link to save what is made from it and what there is to say about it
  function connect(input, link, result, list, make) {
    let address = null, reading = 0;

    function show(text, problems = []) {
      $(result).textContent = text;
      $(list).replaceChildren(...problems.slice(0, MAX_PROBLEMS).map(x => {
        const item = document.createElement("li");
        item.textContent = x;
        return item;
      }));
    }

    $(input).addEventListener("change", async () => {
      const file = $(input).files[0], id = ++reading;
      // So that the same file can be chosen again after changing it
      $(input).value = "";
      if (!file) return;
      $(link).hidden = true;
      if (address) URL.revokeObjectURL(address);
      address = null;
      show("Reading " + file.name);
      try {
        if (typeof DecompressionStream === "undefined") throw new Problem("This browser is too old. Try again in an up to date one.");
        const made = await make(file);
        if (id !== reading) return;
        address = URL.createObjectURL(made.blob);
        $(link).href = address;
        $(link).download = made.filename;
        $(link).hidden = false;
        show(made.text + (made.problems.length ? ` ${count(made.problems.length, "needs", "need")} another look:` : ""), made.problems);
      } catch (e) {
        if (id !== reading) return;
        if (!(e instanceof Problem)) console.error(e);
        show(e instanceof Problem ? e.message : "That spreadsheet can’t be read. Save it again as .xlsx, then try again.");
      }
    });
  }

  connect("sheet", "save", "result", "problems", async file => {
    const made = await convert(file);
    return {
      blob: new Blob([JSON.stringify(made.language, null, 2)], { type: "application/json" }),
      filename: made.code + ".json",
      text: `${file.name} is ready. ` + describe(made),
      problems: [
        ...made.wrong.map(x => "Left as it was, as the numbers in curly brackets or the | aren’t the same as in the English: " + x),
        ...made.lost.map(x => "Not used, as the app doesn’t have this English text. Was it changed? " + x),
      ],
    };
  });

  const describe = made => made.isNew ? `${made.filled} of ${made.total} texts are translated.` : `${count(made.changed, "text is", "texts are")} different from what the app has now.`;

  // ---- Sending it in
  let ready = null, choosing = 0;

  $("finished").addEventListener("change", async () => {
    const file = $("finished").files[0], id = ++choosing;
    $("finished").value = "";
    if (!file) return;
    ready = null;
    $("details").hidden = true;
    $("sent").textContent = "Reading " + file.name;
    try {
      if (typeof DecompressionStream === "undefined") throw new Problem("This browser is too old. Try again in an up to date one.");
      if (file.size > MAX_SENT) throw new Problem("That file is too big to send from here. You can send it on GitHub instead.");
      const made = await convert(file);
      if (id !== choosing) return;
      ready = { file, label: made.label };
      $("details").hidden = false;
      $("send").disabled = false;
      const wrong = made.wrong.length ? ` ${count(made.wrong.length, "has", "have")} something wrong with the curly brackets or the |, and can’t be used like that. You can see which by choosing it above first.` : "";
      $("sent").textContent = `${file.name} (${made.label}) can be sent. ${describe(made)}${wrong}`;
    } catch (e) {
      if (id !== choosing) return;
      if (!(e instanceof Problem)) console.error(e);
      $("sent").textContent = e instanceof Problem ? e.message : "That spreadsheet can’t be read. Save it again as .xlsx, then try again.";
    }
  });

  $("send").addEventListener("click", async () => {
    if (!ready) return;
    const { file, label } = ready, id = choosing, form = new FormData();
    form.append("language", label);
    form.append("name", $("sender").value);
    form.append("note", $("note").value);
    form.append("file", file, "translation.xlsx");
    $("send").disabled = true;
    $("sent").textContent = "Sending " + file.name;
    let text = "It couldn’t be sent just now. Try again later, or send it on GitHub.", isSent = false;
    try {
      const reply = await fetch(SEND_TO, { method: "POST", body: form, credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(60000) });
      isSent = reply.ok;
      if (isSent) text = "Sent. Thank you for helping!";
      else if (reply.status === 429) text = "Too many have been sent for now. Try again later, or send it on GitHub.";
      else if (reply.status === 400 || reply.status === 413) text = "It wasn’t accepted, as it doesn’t look like one of these spreadsheets. Save it again as .xlsx, or send it on GitHub.";
    } catch { }
    // Another was chosen meanwhile
    if (id !== choosing) return;
    $("sent").textContent = text;
    $("send").disabled = false;
    if (isSent) {
      ready = null;
      $("details").hidden = true;
      $("note").value = "";
    }
  });

  connect("old", "update", "moved", "left", async file => {
    const made = await update(file);
    return {
      blob: made.file,
      filename: made.filename,
      text: (made.moved || made.lost.length ? `The newest spreadsheet is ready, with your work on ${count(made.moved, "text", "texts")} in it. `
          : "Nothing is filled in on that one, so this is the newest spreadsheet as it is. ")
        + (made.added ? `${count(made.added, "text has", "texts have")} been added since yours.` : "Nothing has been added since yours."),
      problems: made.lost.map(x => "Not moved, as the app doesn’t have this English text now: " + x),
    };
  });
})();
