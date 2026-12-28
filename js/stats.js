// Counts page views with GoatCounter (https://www.goatcounter.com), which uses no cookies.
// Shared plans and builds are in the part of the link after the #, and that is never sent.
// The code is the first part of the dashboard address, as in CODE.goatcounter.com
(function () {
  const code = 'warmedxmints';
  if (!code || location.hostname !== 'odelitetracker.github.io' || navigator.webdriver) return;
  const data = new URLSearchParams({
    p: location.pathname.replace(/index\.html$/, ''),
    t: document.title,
    r: document.referrer,
    s: screen.width,
    rnd: Math.random().toString(36).slice(2, 7)
  });
  try { navigator.sendBeacon('https://' + code + '.goatcounter.com/count?' + data); } catch (e) { }
})();
