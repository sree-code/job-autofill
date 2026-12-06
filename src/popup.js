const out = document.getElementById("out");
const say = (title, detail = "") => { out.replaceChildren(Object.assign(document.createElement("b"), { textContent: title }), Object.assign(document.createElement("span"), { textContent: detail })); };

document.getElementById("opts").onclick = () => chrome.runtime.openOptionsPage();
document.getElementById("jobs").onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL("src/jobs.html") });

document.getElementById("fill").onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const r = await chrome.tabs.sendMessage(tab.id, { type: "AUTOFILL" });
    if (r?.needsConsent) { say("Accept the beta terms first", "Open Edit profile and accept usage metrics to start."); return; }
    const n = r.filled.length, left = r.skipped.length;
    say(n ? `Filled ${n} field${n === 1 ? "" : "s"}` : "Nothing to fill here",
      left ? `${left} question${left === 1 ? "" : "s"} need${left === 1 ? "s" : ""} your answer. Review everything before you submit.` : "Review everything before you submit.");
  } catch {
    say("This page isn't ready", "Reload the page, then try again.");
  }
};

// Every tab with an application form, one after another (each is brought to
// the front while it fills). The popup closes as tabs switch; results come back
// as a note in this tab and here next time.
document.getElementById("fillAll").onclick = () => chrome.runtime.sendMessage({ type: "FILL_ALL" }, () => void chrome.runtime.lastError);
chrome.storage.local.get("fillAllLast", ({ fillAllLast: last }) => {
  if (!last?.results) return;
  const mins = Math.round((Date.now() - Date.parse(last.at)) / 60000);
  if (mins > 30) return;
  const need = last.results.reduce((a, r) => a + (r.need || 0), 0);
  say(`Filled ${last.results.length} application${last.results.length === 1 ? "" : "s"} ${mins ? `${mins} min ago` : "just now"}`,
    need ? `${need} question${need === 1 ? "" : "s"} still need you. Nothing was submitted.` : "Review each tab, then submit it yourself.");
});
