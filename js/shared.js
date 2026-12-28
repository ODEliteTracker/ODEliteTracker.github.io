"use strict";
// Short links have #s= and an ID, and the rest is on our server. Long ones have all of it after the #
const LINKS = "https://api.warmedxmints.co.uk/v1/links/";
const SHORT = /^s=([A-Za-z0-9]{8})$/;

// What is after the # in the long link for the same thing. Null and a reason if it can't be had
async function getShared(kind, hash) {
  if (!hash.startsWith("s=")) return { data: hash };
  const id = SHORT.exec(hash)?.[1];
  if (!id) return { title: "Part of the link is missing", text: "There should be 8 letters and numbers after the s=. Copy all of it, then try again." };
  try {
    const answer = await fetch(LINKS + kind + "/" + id, { credentials: "omit", signal: AbortSignal.timeout(15000) });
    if (answer.ok) return { data: (await answer.text()).trim(), id };
    if (answer.status === 404) return { title: "There is nothing with that link", text: "Part of it may have changed. Copy all of it, then try again." };
  } catch { /* The same as below */ }
  return { title: "The server can't be reached", text: "Short links need our server, which isn't answering. Try again in a few minutes, or ask for the long link or the share code." };
}
