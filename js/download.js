// Points the download buttons at the newest installer, using the same file the app checks for updates.
// If it can't be read, the buttons keep their link to the releases page.
(async function () {
  try {
    const reply = await fetch('https://raw.githubusercontent.com/WarmedxMints/ODUpdates/main/ODEliteTrackerUpdate.json');
    if (!reply.ok) return;
    const latest = await reply.json();
    const start = 'https://github.com/WarmedxMints/ODEliteTracker/releases/download/';
    if (typeof latest.FileUrl !== 'string' || !latest.FileUrl.startsWith(start)) return;
    document.querySelectorAll('[data-download]').forEach(function (a) { a.href = latest.FileUrl; });
    if (typeof latest.Version === 'string') {
      document.querySelectorAll('[data-version]').forEach(function (s) { s.textContent = ', version ' + latest.Version; });
    }
  } catch (e) { }
})();
