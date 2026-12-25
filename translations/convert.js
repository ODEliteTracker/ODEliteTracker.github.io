"use strict";
// Turns a translator's spreadsheet into a language file for the app. It is all done here, and nothing is sent anywhere.
// Does the same as the script that puts the spreadsheets into the app, so what is tried is what goes in.
(function () {
  const CODES = { "German": "de", "French": "fr", "Spanish": "es", "Brazilian Portuguese": "pt-BR", "Russian": "ru" };
  const MAX_SIZE = 20 * 1024 * 1024, MAX_PROBLEMS = 100;
  const ENDING = /( ?:|\.\.\.|\?)$/;
  const $ = id => document.getElementById(id);
  let address = null, reading = 0;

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

  async function readSheets(file) {
    const files = await unzip(file), sheets = new Map();
    const shared = files.has("xl/sharedStrings.xml") ? all(await readXml(files, "xl/sharedStrings.xml"), "si").map(getText) : [];
    const places = new Map(all(await readXml(files, "xl/_rels/workbook.xml.rels"), "Relationship").map(x => [x.getAttribute("Id"), x.getAttribute("Target")]));
    for (const sheet of all(await readXml(files, "xl/workbook.xml"), "sheet")) {
      const id = [...sheet.attributes].find(x => x.localName === "id" && x.namespaceURI)?.value, place = places.get(id) ?? "";
      const xml = await readXml(files, place.startsWith("/") ? place.slice(1) : "xl/" + place);
      sheets.set(sheet.getAttribute("name"), all(xml, "row").map(row => {
        const values = [];
        for (const cell of all(row, "c")) {
          let column = 0;
          for (const letter of cell.getAttribute("r").match(/^[A-Z]+/)[0]) column = column * 26 + letter.charCodeAt(0) - 64;
          const type = cell.getAttribute("t"), value = all(cell, "v")[0]?.textContent ?? "", inline = all(cell, "is")[0];
          const text = type === "s" ? shared[+value] : type === "inlineStr" ? (inline ? getText(inline) : "") : value;
          values[column - 1] = (text ?? "").replace(/\r\n/g, "\n").trim();
        }
        return Array.from(values, x => x ?? "");
      }).filter(x => x.length));
    }
    return sheets;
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

  async function convert(file) {
    if (file.size > MAX_SIZE) throw new Problem("That file is too big to be one of these spreadsheets.");
    const sheets = await readSheets(file), main = sheets.get("All texts")?.[0] ?? [];
    let code = CODES[main[main.indexOf("English") + 1]];
    const isNew = !code && main.includes("Your translation");
    if (!code && !isNew) throw new Problem("That isn’t one of the spreadsheets from this page, or its headings have been changed.");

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
    return { code, language, changed, filled, total: Object.keys(language.texts).length, isNew, wrong: [...wrong], lost };
  }

  // ---- The page
  function show(text, problems = []) {
    $("result").textContent = text;
    $("problems").replaceChildren(...problems.slice(0, MAX_PROBLEMS).map(x => {
      const item = document.createElement("li");
      item.textContent = x;
      return item;
    }));
  }

  $("sheet").addEventListener("change", async () => {
    const file = $("sheet").files[0], id = ++reading;
    // So that the same file can be chosen again after changing it
    $("sheet").value = "";
    if (!file) return;
    $("save").hidden = true;
    if (address) URL.revokeObjectURL(address);
    address = null;
    show("Reading " + file.name);
    try {
      if (typeof DecompressionStream === "undefined") throw new Problem("This browser is too old. Try again in an up to date one.");
      const made = await convert(file);
      if (id !== reading) return;
      address = URL.createObjectURL(new Blob([JSON.stringify(made.language, null, 2)], { type: "application/json" }));
      $("save").href = address;
      $("save").download = made.code + ".json";
      $("save").hidden = false;
      const problems = [
        ...made.wrong.map(x => "Left as it was, as the numbers in curly brackets or the | aren’t the same as in the English: " + x),
        ...made.lost.map(x => "Not used, as the app doesn’t have this English text. Was it changed? " + x),
      ];
      const count = made.isNew ? `${made.filled} of ${made.total} texts are translated.` : `${made.changed} ${made.changed === 1 ? "text is" : "texts are"} different from what the app has now.`;
      show(`${file.name} is ready. ${count}` + (problems.length ? ` ${problems.length} ${problems.length === 1 ? "needs" : "need"} another look:` : ""), problems);
    } catch (e) {
      if (id !== reading) return;
      if (!(e instanceof Problem)) console.error(e);
      show(e instanceof Problem ? e.message : "That spreadsheet can’t be read. Save it again as .xlsx, then try again.");
    }
  });
})();
