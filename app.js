/* Vokabeltrainer – statische PWA, alle Daten bleiben lokal im Browser. */
(() => {
"use strict";

// ---------- Konstanten ----------
const STORE_KEY = "vokabeltrainer.v1";
const LEVELS = {
  gs3: "Grundschule Bayern – 3. Klasse",
  gym5: "Gymnasium Bayern – 5. Klasse (Green Line 1)",
};
const BOX_DAYS = [0, 1, 3, 7, 14, 30]; // Index = Fach (1..5), Wartezeit nach richtiger Antwort
const ROUND_SIZE = 20;
const MODELS = {
  "claude-haiku-5-5": "Claude Haiku 5.5 – günstig, empfohlen",
  "claude-sonnet-5-5": "Claude Sonnet 5.5 – genauer bei schwierigen Seiten",
  "claude-opus-5-5": "Claude Opus 5.5 – am genauesten, teurer",
};
const API_URL = "https://api.anthropic.com/v1/messages";
const API_VERSION = "2026-10-21";
const DAY = 24 * 3600 * 1000;

// ---------- Speicher ----------
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

function defaultState() {
  const lists = (window.SAMPLE_LISTS || []).map(l => ({
    id: uid(), level: l.level, unit: l.unit, sample: true,
    words: l.words.map(([en, de]) => ({ id: uid(), en, de })),
  }));
  return {
    version: 1,
    profiles: [],
    activeProfile: null,
    lists,
    progress: {},
    settings: { apiKey: "", model: "claude-haiku-5-5", speechRate: 0.9, autoSpeak: true },
  };
}
function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return defaultState();
    const s = JSON.parse(raw);
    const d = defaultState();
    s.settings = Object.assign(d.settings, s.settings || {});
    s.progress = s.progress || {};
    s.lists = s.lists || [];
    s.profiles = s.profiles || [];
    return s;
  } catch (e) {
    console.error(e);
    return defaultState();
  }
}
let S = load();
function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); }
  catch (e) { toast("Speichern fehlgeschlagen: " + e.message); }
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

// ---------- Hilfen ----------
const $app = document.getElementById("app");
const $title = document.getElementById("title");
const $back = document.getElementById("btnBack");
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function h(html) { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content; }
function toast(msg, ms = 2600) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.classList.add("show");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), ms);
}
function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function profile() { return S.profiles.find(p => p.id === S.activeProfile) || null; }
function listsFor(level) { return S.lists.filter(l => l.level === level); }
function prog(pid, wid) {
  const P = (S.progress[pid] ||= {});
  return P[wid] || { box: 0, due: 0, right: 0, wrong: 0 };
}
function setProg(pid, wid, p) { (S.progress[pid] ||= {})[wid] = p; }
function isDue(p, now = Date.now()) { return p.box === 0 || p.due <= now; }

// ---------- Sprachausgabe ----------
let enVoice = null;
function pickVoice() {
  if (!("speechSynthesis" in window)) return;
  const vs = speechSynthesis.getVoices();
  enVoice = vs.find(v => /en[-_]GB/i.test(v.lang)) || vs.find(v => /^en/i.test(v.lang)) || null;
}
if ("speechSynthesis" in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
function speak(text) {
  if (!("speechSynthesis" in window) || !text) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.replace(/\(.*?\)/g, "").replace(/\s*\/\s*/g, ", "));
  u.lang = enVoice ? enVoice.lang : "en-GB";
  if (enVoice) u.voice = enVoice;
  u.rate = Number(S.settings.speechRate) || 0.9;
  speechSynthesis.speak(u);
}

// ---------- Antwortprüfung ----------
function norm(s) {
  return String(s).toLowerCase()
    .replace(/\(.*?\)/g, " ")
    .replace(/[’`´]/g, "'")
    .replace(/[.!?¡¿"„“”]/g, "")
    .replace(/\s+/g, " ").trim();
}
function stripArticle(s, lang) {
  if (lang === "de") return s.replace(/^(der|die|das|ein|eine|einen)\s+/, "");
  return s.replace(/^(to|the|a|an)\s+/, "");
}
function variants(answer, lang) {
  const parts = String(answer).replace(/\(.*?\)/g, " ").split(/[,;\/]| oder | or /).map(norm).filter(Boolean);
  const out = new Set();
  parts.forEach(p => { out.add(p); out.add(stripArticle(p, lang)); });
  out.add(norm(answer));
  return [...out];
}
function lev(a, b) {
  const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
// Ergebnis: "ok" | "typo" | "wrong"
function check(input, answer, lang) {
  const given = norm(input); if (!given) return "wrong";
  const givenAlt = stripArticle(given, lang);
  const vs = variants(answer, lang);
  if (vs.includes(given) || vs.includes(givenAlt)) return "ok";
  // Bei Nomen im Deutschen: Artikel muss nicht stimmen, aber Wort
  for (const v of vs) {
    const tol = v.length >= 8 ? 2 : v.length >= 5 ? 1 : 0;
    if (tol && (lev(given, v) <= tol || lev(givenAlt, v) <= tol)) return "typo";
  }
  return "wrong";
}


// Eigener Dialog statt confirm()/prompt() (sieht in installierten Apps besser aus)
function uiDialog(msg, { ok = "OK", cancel = "Abbrechen", input = null, danger = false } = {}) {
  return new Promise(resolve => {
    const wrap = document.createElement("div");
    wrap.className = "modal";
    wrap.innerHTML = `<div class="dialog card stack" role="dialog" aria-modal="true">
      <p style="margin:0;white-space:pre-line">${esc(msg)}</p>
      ${input !== null ? `<input type="text" id="askIn" value="${esc(input)}">` : ""}
      <div class="row"><button class="ghost grow" data-r="0">${esc(cancel)}</button>
      <button class="grow ${danger ? "danger" : ""}" data-r="1">${esc(ok)}</button></div></div>`;
    document.body.appendChild(wrap);
    const inp = wrap.querySelector("#askIn");
    (inp || wrap.querySelector('[data-r="1"]')).focus();
    const done = r => { wrap.remove(); resolve(r ? (inp ? inp.value : true) : (inp ? null : false)); };
    wrap.querySelectorAll("button").forEach(b => b.addEventListener("click", () => done(b.dataset.r === "1")));
    if (inp) inp.addEventListener("keydown", e => { if (e.key === "Enter") done(true); });
    wrap.addEventListener("click", e => { if (e.target === wrap) done(false); });
  });
}

// ---------- Navigation ----------
let backHandler = null;
function setHeader(title, onBack) {
  $title.textContent = title;
  backHandler = onBack || null;
  $back.hidden = !onBack;
}
$back.addEventListener("click", () => backHandler && backHandler());
document.getElementById("btnSettings").addEventListener("click", () => viewSettings());
function render(frag) { $app.innerHTML = ""; $app.appendChild(frag); window.scrollTo(0, 0); }

// ---------- Ansicht: Profile ----------
function viewProfiles() {
  setHeader("Vokabeltrainer");
  const tiles = S.profiles.map(p => `
    <div class="profile-tile" data-id="${p.id}">
      <div class="avatar" style="background:${esc(p.color || "#2f6fde")}">${esc(p.name.slice(0, 1).toUpperCase())}</div>
      <div class="grow"><strong>${esc(p.name)}</strong><div class="muted">${esc(LEVELS[p.level])}</div></div>
      <span class="badge ${dueCount(p) ? "due" : ""}">${dueCount(p)} fällig</span>
    </div>`).join("");
  render(h(`
    <div class="card">
      <h2>Wer lernt heute?</h2>
      ${tiles || `<p class="muted">Lege zuerst ein Profil an, zum Beispiel für jedes Kind eins.</p>`}
    </div>
    <div class="card stack">
      <h2>Neues Profil</h2>
      <div><label for="pName">Name</label><input id="pName" type="text" maxlength="30" placeholder="z. B. Lena"></div>
      <div><label for="pLevel">Niveau</label>
        <select id="pLevel">${Object.entries(LEVELS).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join("")}</select></div>
      <button id="pAdd" class="block">Profil anlegen</button>
    </div>`));
  $app.querySelectorAll(".profile-tile").forEach(el => el.addEventListener("click", () => {
    S.activeProfile = el.dataset.id; save(); viewHome();
  }));
  $app.querySelector("#pAdd").addEventListener("click", () => {
    const name = $app.querySelector("#pName").value.trim();
    if (!name) return toast("Bitte einen Namen eingeben.");
    const colors = ["#2f6fde", "#1f9d55", "#c2410c", "#7c3aed", "#db2777", "#0891b2"];
    const p = { id: uid(), name, level: $app.querySelector("#pLevel").value, color: colors[S.profiles.length % colors.length] };
    S.profiles.push(p); S.activeProfile = p.id; save(); viewHome();
  });
}
function dueCount(p, listIds) {
  const now = Date.now(); let n = 0;
  listsFor(p.level).forEach(l => {
    if (listIds && !listIds.includes(l.id)) return;
    l.words.forEach(w => { if (isDue(prog(p.id, w.id), now)) n++; });
  });
  return n;
}

// ---------- Ansicht: Startseite eines Profils ----------
let selectedUnits = null; // Set von Listen-IDs
function viewHome() {
  const p = profile(); if (!p) return viewProfiles();
  setHeader(p.name, () => { S.activeProfile = null; save(); viewProfiles(); });
  const lists = listsFor(p.level);
  if (!selectedUnits || ![...selectedUnits].every(id => lists.some(l => l.id === id))) {
    selectedUnits = new Set(p.lastUnits && p.lastUnits.filter(id => lists.some(l => l.id === id)).length
      ? p.lastUnits.filter(id => lists.some(l => l.id === id)) : lists.map(l => l.id));
  }
  // Fächer-Statistik
  const boxCount = [0, 0, 0, 0, 0, 0];
  lists.forEach(l => l.words.forEach(w => boxCount[prog(p.id, w.id).box]++));
  const units = lists.map(l => {
    const total = l.words.length;
    const known = l.words.filter(w => prog(p.id, w.id).box >= 4).length;
    const due = l.words.filter(w => isDue(prog(p.id, w.id))).length;
    return `<li>
      <input type="checkbox" data-id="${l.id}" ${selectedUnits.has(l.id) ? "checked" : ""} aria-label="${esc(l.unit)} auswählen">
      <div class="grow"><strong>${esc(l.unit)}</strong>
        <div class="row muted"><span>${total} Wörter</span>${due ? `<span class="badge due">${due} fällig</span>` : ""}</div>
        <div class="bar" title="${known} von ${total} sicher gelernt"><div style="width:${total ? Math.round(known / total * 100) : 0}%"></div></div>
      </div></li>`;
  }).join("");

  render(h(`
    <div class="card">
      <h2>Karteikasten</h2>
      <div class="boxes">
        <div class="b"><strong>${boxCount[0]}</strong>neu</div>
        ${[1, 2, 3, 4, 5].map(i => `<div class="b"><strong>${boxCount[i]}</strong>Fach ${i}</div>`).join("")}
      </div>
    </div>
    <div class="card">
      <div class="row"><h2 class="grow" style="margin:0">Units</h2>
        <button class="small ghost" id="selAll">alle</button><button class="small ghost" id="selNone">keine</button></div>
      ${lists.length ? `<ul class="list" id="unitList">${units}</ul>` :
        `<p class="muted">Für dieses Niveau sind noch keine Vokabeln da. Scanne eine Vokabelseite aus dem Buch ein oder importiere eine Datei.</p>`}
      <div class="row" style="margin-top:10px">
        <button class="secondary grow" id="btnScan">📷 Vokabeln einscannen</button>
        <button class="ghost grow" id="btnManage">✏️ Vokabeln bearbeiten</button>
      </div>
    </div>
    <div class="card">
      <h2>Üben</h2>
      <div class="seg" id="segScope" style="margin-bottom:12px">
        <button data-v="due" class="on">Fällige (<span id="nDue">0</span>)</button>
        <button data-v="all">Alle Wörter</button>
      </div>
      <div class="seg" id="segDir" style="margin-bottom:12px">
        <button data-v="de-en" class="${(p.dir || "de-en") === "de-en" ? "on" : ""}">Deutsch → Englisch</button>
        <button data-v="en-de" class="${p.dir === "en-de" ? "on" : ""}">Englisch → Deutsch</button>
      </div>
      <div class="grid2">
        <button class="mode-btn" data-mode="cards"><span class="ico">🃏</span>Karteikarten</button>
        <button class="mode-btn" data-mode="type"><span class="ico">⌨️</span>Eintippen</button>
        <button class="mode-btn" data-mode="mc"><span class="ico">✅</span>Multiple Choice</button>
        <button class="mode-btn" data-mode="listen"><span class="ico">🔊</span>Hören &amp; schreiben</button>
      </div>
    </div>`));

  let scope = "due";
  const updateDue = () => { $app.querySelector("#nDue").textContent = dueCount(p, [...selectedUnits]); };
  updateDue();
  const persistSel = () => { p.lastUnits = [...selectedUnits]; save(); updateDue(); };
  $app.querySelectorAll("#unitList input").forEach(cb => cb.addEventListener("change", () => {
    cb.checked ? selectedUnits.add(cb.dataset.id) : selectedUnits.delete(cb.dataset.id); persistSel();
  }));
  $app.querySelector("#selAll").addEventListener("click", () => { selectedUnits = new Set(lists.map(l => l.id)); persistSel(); viewHome(); });
  $app.querySelector("#selNone").addEventListener("click", () => { selectedUnits = new Set(); persistSel(); viewHome(); });
  segment("#segScope", v => scope = v);
  segment("#segDir", v => { p.dir = v; save(); });
  $app.querySelector("#btnScan").addEventListener("click", () => viewScan());
  $app.querySelector("#btnManage").addEventListener("click", () => viewManage());
  $app.querySelectorAll(".mode-btn").forEach(b => b.addEventListener("click", () => {
    startQuiz(b.dataset.mode, scope, p.dir || "de-en");
  }));
}
function segment(sel, onChange) {
  const el = $app.querySelector(sel);
  el.querySelectorAll("button").forEach(b => b.addEventListener("click", () => {
    el.querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b));
    onChange(b.dataset.v);
  }));
}

// ---------- Quiz ----------
let Q = null;
function startQuiz(mode, scope, dir) {
  const p = profile();
  const lists = listsFor(p.level).filter(l => selectedUnits.has(l.id));
  let pool = [];
  lists.forEach(l => l.words.forEach(w => pool.push({ ...w, unit: l.unit })));
  if (!pool.length) return toast("Bitte mindestens eine Unit mit Wörtern auswählen.");
  const now = Date.now();
  let items = scope === "due" ? pool.filter(w => isDue(prog(p.id, w.id), now)) : pool;
  if (!items.length) return toast("Super, gerade ist nichts fällig! Wähle „Alle Wörter“, um trotzdem zu üben.", 3500);
  // Niedrige Fächer zuerst, dann zufällig
  items = shuffle(items).sort((a, b) => prog(p.id, a.id).box - prog(p.id, b.id).box).slice(0, ROUND_SIZE);
  items = shuffle(items);
  Q = { mode, dir, items, i: 0, right: 0, wrong: [], pool, scope };
  quizStep();
}
function quizHeader() {
  return `<div class="quiz-top"><span class="muted">${Q.i + 1} / ${Q.items.length}</span>
    <span class="muted">✔ ${Q.right} &nbsp; ✘ ${Q.wrong.length}</span></div>
    <div class="bar" style="margin-bottom:14px"><div style="width:${Math.round(Q.i / Q.items.length * 100)}%;background:var(--primary)"></div></div>`;
}
function answerWord(w, ok) {
  const p = profile();
  const pr = { ...prog(p.id, w.id) };
  if (ok) {
    pr.box = Math.min(5, Math.max(1, pr.box) + 1); // neu oder Fach n -> Fach n+1
    pr.right++;
  } else {
    pr.box = 1; pr.wrong++;
  }
  pr.due = Date.now() + BOX_DAYS[pr.box] * DAY - 3600 * 1000; // eine Stunde Puffer
  pr.last = Date.now();
  setProg(p.id, w.id, pr); save();
  if (ok) Q.right++; else Q.wrong.push(w);
}
function quizNext() { Q.i++; Q.i >= Q.items.length ? quizEnd() : quizStep(); }
function quizStep() {
  const w = Q.items[Q.i];
  const fromEn = Q.dir === "en-de";
  const ask = fromEn ? w.en : w.de, ans = fromEn ? w.de : w.en;
  const ansLang = fromEn ? "de" : "en";
  const titles = { cards: "Karteikarten", type: "Eintippen", mc: "Multiple Choice", listen: "Hören & schreiben" };
  setHeader(titles[Q.mode], async () => { if (Q.i === 0 || await uiDialog("Runde abbrechen? Bisherige Antworten bleiben gespeichert.", { ok: "Abbrechen", cancel: "Weiter üben" })) viewHome(); });

  if (Q.mode === "cards") {
    render(h(`${quizHeader()}
      <div class="flashcard" id="fc"><div class="inner">
        <div class="face front"><div class="lang">${fromEn ? "Englisch" : "Deutsch"}</div>${esc(ask)}</div>
        <div class="face back"><div class="lang">${fromEn ? "Deutsch" : "Englisch"}</div>${esc(ans)}</div>
      </div></div>
      <p class="muted" style="text-align:center" id="hint">Tippe auf die Karte zum Umdrehen.</p>
      <div class="row" style="justify-content:center"><button class="speak" id="sp" title="Vorlesen" ${fromEn ? "" : "hidden"}>🔊 Vorlesen</button></div>
      <div class="grid2" id="rate" hidden style="margin-top:10px">
        <button class="danger" id="no">✘ Wusste ich nicht</button>
        <button class="ok" id="yes">✔ Gewusst</button>
      </div>`));
    const fc = $app.querySelector("#fc");
    if (fromEn && S.settings.autoSpeak) speak(w.en);
    fc.addEventListener("click", () => {
      fc.classList.toggle("flipped");
      $app.querySelector("#rate").hidden = false; $app.querySelector("#hint").hidden = true;
      $app.querySelector("#sp").hidden = false;
      if (!fromEn && fc.classList.contains("flipped") && S.settings.autoSpeak) speak(w.en);
    });
    $app.querySelector("#sp").addEventListener("click", e => { e.stopPropagation(); speak(w.en); });
    $app.querySelector("#yes").addEventListener("click", () => { answerWord(w, true); quizNext(); });
    $app.querySelector("#no").addEventListener("click", () => { answerWord(w, false); quizNext(); });
    return;
  }

  if (Q.mode === "mc") {
    const others = shuffle(Q.pool.filter(x => x.id !== w.id && norm(fromEn ? x.de : x.en) !== norm(ans)));
    const seen = new Set([norm(ans)]); const opts = [ans];
    for (const o of others) { const t = fromEn ? o.de : o.en; if (!seen.has(norm(t))) { seen.add(norm(t)); opts.push(t); } if (opts.length === 4) break; }
    const choices = shuffle(opts);
    render(h(`${quizHeader()}
      <div class="card">
        <div class="prompt-lang">${fromEn ? "Englisch" : "Deutsch"}</div>
        <div class="prompt-word">${esc(ask)}</div>
        ${fromEn ? `<div class="row" style="justify-content:center"><button class="speak" id="sp">🔊</button></div>` : ""}
        <div class="choices">${choices.map((c, k) => `<button data-k="${k}">${esc(c)}</button>`).join("")}</div>
        <div id="fb"></div>
      </div>`));
    if (fromEn) { $app.querySelector("#sp").addEventListener("click", () => speak(w.en)); if (S.settings.autoSpeak) speak(w.en); }
    let done = false;
    $app.querySelectorAll(".choices button").forEach(b => b.addEventListener("click", () => {
      if (done) return; done = true;
      const ok = choices[+b.dataset.k] === ans;
      $app.querySelectorAll(".choices button").forEach(x => { if (choices[+x.dataset.k] === ans) x.classList.add("right"); });
      if (!ok) b.classList.add("wrong");
      answerWord(w, ok);
      if (!fromEn) speak(w.en);
      showContinue(ok ? "ok" : "bad", ok ? "Richtig!" : `Richtig wäre: ${ans}`);
    }));
    return;
  }

  // type + listen
  const listen = Q.mode === "listen";
  const target = listen ? w.en : ans, targetLang = listen ? "en" : ansLang;
  render(h(`${quizHeader()}
    <div class="card">
      ${listen ? `<div class="prompt-lang">Hör genau hin und schreib das englische Wort</div>
        <div class="row" style="justify-content:center;margin:14px 0"><button id="sp" style="font-size:1.4rem">🔊 Abspielen</button></div>
        <p class="muted" style="text-align:center">Tipp: ${esc(w.de)}</p>`
      : `<div class="prompt-lang">${fromEn ? "Englisch" : "Deutsch"}</div>
        <div class="prompt-word">${esc(ask)}</div>
        ${fromEn ? `<div class="row" style="justify-content:center"><button class="speak" id="sp">🔊</button></div>` : ""}`}
      <form id="f" autocomplete="off" style="margin-top:12px">
        <label for="inp">${targetLang === "en" ? "Auf Englisch" : "Auf Deutsch"}</label>
        <input id="inp" type="text" autocapitalize="off" autocorrect="off" spellcheck="false" lang="${targetLang}">
        <div class="row" style="margin-top:10px">
          <button type="button" class="ghost" id="skip">Weiß ich nicht</button>
          <button type="submit" class="grow">Prüfen</button>
        </div>
      </form>
      <div id="fb"></div>
    </div>`));
  const inp = $app.querySelector("#inp"); inp.focus();
  const sp = $app.querySelector("#sp");
  if (sp) sp.addEventListener("click", () => { speak(w.en); inp.focus(); });
  if ((listen || fromEn) && S.settings.autoSpeak) setTimeout(() => speak(w.en), 250);
  let done = false;
  const finish = (res) => {
    if (done) return; done = true;
    inp.disabled = true; $app.querySelector("#f").querySelectorAll("button").forEach(b => b.disabled = true);
    const ok = res !== "wrong";
    answerWord(w, ok);
    if (!fromEn || listen) speak(w.en);
    if (res === "ok") showContinue("ok", "Richtig!" + (norm(inp.value) !== norm(target) ? ` (${target})` : ""));
    else if (res === "typo") showContinue("warn", `Fast richtig, achte auf die Schreibweise: ${target}`);
    else showContinue("bad", `Richtig wäre: ${target}`);
  };
  $app.querySelector("#f").addEventListener("submit", e => { e.preventDefault(); if (!inp.value.trim()) return; finish(check(inp.value, target, targetLang)); });
  $app.querySelector("#skip").addEventListener("click", () => finish("wrong"));
}
function showContinue(kind, text) {
  const fb = $app.querySelector("#fb");
  fb.innerHTML = `<div class="feedback ${kind}">${esc(text)}</div><button class="block" id="next" style="margin-top:10px">Weiter ›</button>`;
  const nb = fb.querySelector("#next"); nb.focus();
  nb.addEventListener("click", quizNext);
}
function quizEnd() {
  const total = Q.items.length, pct = Math.round(Q.right / total * 100);
  const emoji = pct === 100 ? "🏆" : pct >= 80 ? "🌟" : pct >= 50 ? "👍" : "💪";
  setHeader("Ergebnis", () => viewHome());
  render(h(`
    <div class="card" style="text-align:center">
      <div class="result-big">${emoji}</div>
      <h2>${Q.right} von ${total} richtig (${pct} %)</h2>
      <p class="muted">${pct === 100 ? "Perfekt!" : pct >= 80 ? "Sehr gut!" : pct >= 50 ? "Gut gemacht, weiter so!" : "Übung macht den Meister!"}</p>
    </div>
    ${Q.wrong.length ? `<div class="card"><h2>Diese Wörter üben wir nochmal</h2><ul class="list">
      ${Q.wrong.map(w => `<li><div class="grow"><strong>${esc(w.en)}</strong> – ${esc(w.de)}</div><button class="speak" data-en="${esc(w.en)}">🔊</button></li>`).join("")}
    </ul></div>` : ""}
    <div class="row">
      ${Q.wrong.length ? `<button class="grow" id="again">Fehler wiederholen</button>` : ""}
      <button class="secondary grow" id="home">Zur Übersicht</button>
    </div>`));
  $app.querySelectorAll(".speak[data-en]").forEach(b => b.addEventListener("click", () => speak(b.dataset.en)));
  $app.querySelector("#home").addEventListener("click", viewHome);
  const again = $app.querySelector("#again");
  if (again) again.addEventListener("click", () => {
    Q = { ...Q, items: shuffle(Q.wrong), i: 0, right: 0, wrong: [] }; quizStep();
  });
}

// ---------- Vokabeln verwalten ----------
function viewManage() {
  const p = profile();
  setHeader("Vokabeln bearbeiten", viewHome);
  const lists = listsFor(p.level);
  render(h(`
    <div class="card">
      <h2>${esc(LEVELS[p.level])}</h2>
      <p class="muted">Diese Listen gelten für alle Profile mit diesem Niveau. Der Lernstand ist pro Profil getrennt.</p>
      <ul class="list">${lists.map(l => `<li class="clickable" data-id="${l.id}"><div class="grow"><strong>${esc(l.unit)}</strong>
        <div class="muted">${l.words.length} Wörter${l.sample ? " · Beispiel" : ""}</div></div><span>›</span></li>`).join("") || `<li class="muted">Noch keine Units.</li>`}</ul>
    </div>
    <div class="row">
      <button class="grow" id="newUnit">＋ Neue Unit</button>
      <button class="secondary grow" id="scan">📷 Einscannen</button>
    </div>`));
  $app.querySelectorAll("li[data-id]").forEach(li => li.addEventListener("click", () => viewEditList(li.dataset.id)));
  $app.querySelector("#scan").addEventListener("click", () => viewScan(viewManage));
  $app.querySelector("#newUnit").addEventListener("click", async () => {
    const name = await uiDialog("Name der neuen Unit (z. B. „Unit 1 – Welcome“):", { ok: "Anlegen", input: "" });
    if (!name || !name.trim()) return;
    const l = { id: uid(), level: p.level, unit: name.trim(), words: [] };
    S.lists.push(l); save(); viewEditList(l.id);
  });
}
function viewEditList(id) {
  const l = S.lists.find(x => x.id === id); if (!l) return viewManage();
  setHeader(l.unit, viewManage);
  const rows = l.words.map(w => ({ ...w }));
  render(h(`
    <div class="card stack">
      <div><label for="uName">Name der Unit</label><input id="uName" type="text" value="${esc(l.unit)}"></div>
      <div id="tbl"></div>
      <button class="ghost block" id="add">＋ Wort hinzufügen</button>
    </div>
    <div class="row">
      <button class="grow" id="saveL">Speichern</button>
      <button class="danger" id="del">Unit löschen</button>
    </div>`));
  const tbl = $app.querySelector("#tbl");
  const draw = () => { tbl.innerHTML = ""; tbl.appendChild(wordTable(rows)); };
  draw();
  $app.querySelector("#add").addEventListener("click", () => { rows.push({ id: uid(), en: "", de: "" }); draw(); tbl.querySelector("tr:last-child input").focus(); });
  $app.querySelector("#saveL").addEventListener("click", () => {
    l.unit = $app.querySelector("#uName").value.trim() || l.unit;
    l.words = rows.filter(r => r.en.trim() && r.de.trim()).map(r => ({ id: r.id, en: r.en.trim(), de: r.de.trim() }));
    delete l.sample;
    save(); toast("Gespeichert."); viewManage();
  });
  $app.querySelector("#del").addEventListener("click", async () => {
    if (!await uiDialog(`Unit „${l.unit}“ mit ${l.words.length} Wörtern löschen?`, { ok: "Löschen", danger: true })) return;
    S.lists = S.lists.filter(x => x.id !== l.id); save(); viewManage();
  });
}
// Editierbare Tabelle, ändert das übergebene Array direkt
function wordTable(rows) {
  const frag = h(`<table class="review-table"><thead><tr><th class="muted" style="text-align:left">Englisch</th><th class="muted" style="text-align:left">Deutsch</th><th></th></tr></thead><tbody></tbody></table>`);
  const tb = frag.querySelector("tbody");
  rows.forEach((r, i) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td><input type="text" lang="en" value="${esc(r.en)}" data-f="en"></td>
      <td><input type="text" lang="de" value="${esc(r.de)}" data-f="de"></td>
      <td class="del"><button class="small ghost" title="Zeile löschen">✕</button></td>`;
    tr.querySelectorAll("input").forEach(inp => inp.addEventListener("input", () => { r[inp.dataset.f] = inp.value; }));
    tr.querySelector("button").addEventListener("click", () => { rows.splice(rows.indexOf(r), 1); tr.remove(); });
    tb.appendChild(tr);
  });
  return frag;
}

// ---------- Scanner ----------
const SCAN_SYSTEM = `Du digitalisierst Englisch-Vokabeln aus Fotos von Schulbuchseiten oder handgeschriebenen Vokabelheften für ein deutsches Schulkind.
Lies alle Vokabeleinträge auf den Bildern und gib sie als Paare Englisch–Deutsch zurück.
Regeln:
- Nur echte Vokabeleinträge, keine Überschriften, Seitenzahlen, Übungsanweisungen oder Lautschrift.
- Bei dreispaltigen Vokabellisten (Wort | Beispielsatz/Lautschrift | Deutsch) nur das englische Stichwort und die deutsche Bedeutung übernehmen.
- Schreibweise exakt wie im Bild, inklusive "to" bei Verben und Artikel im Deutschen, wenn vorhanden.
- Mehrere deutsche Bedeutungen mit " / " trennen. Unregelmäßige Formen in Klammern hinter dem englischen Wort lassen, z. B. "to go (went, gone)".
- Wenn eine Unit- oder Kapitelbezeichnung sichtbar ist, gib sie als unit an, sonst leerer String.
Antworte ausschließlich mit JSON in genau dieser Form, ohne weiteren Text:
{"unit": "...", "words": [{"en": "...", "de": "..."}]}`;

let scanState = null;
function viewScan(back) {
  const p = profile();
  back = back || viewHome;
  setHeader("Vokabeln einscannen", back);
  if (!S.settings.apiKey) {
    render(h(`<div class="card stack">
      <h2>API-Schlüssel fehlt</h2>
      <p>Für den Scanner braucht die App einen Claude-API-Schlüssel. Er wird nur auf diesem Gerät gespeichert.</p>
      <button class="block" id="go">Zu den Einstellungen</button></div>`));
    $app.querySelector("#go").addEventListener("click", () => viewSettings(() => viewScan(back)));
    return;
  }
  scanState = { images: [], back };
  render(h(`
    <div class="card stack">
      <h2>1. Seite fotografieren</h2>
      <p class="muted">Fotografiere die Vokabelseite möglichst gerade und hell. Du kannst mehrere Seiten auf einmal hinzufügen (bis zu 5).</p>
      <div class="row">
        <label class="btn grow" style="margin:0" for="cam">📷 Foto aufnehmen</label>
        <label class="btn secondary grow" style="margin:0;background:transparent;color:var(--primary);border:2px solid var(--primary)" for="pick">🖼️ Bild wählen</label>
      </div>
      <input id="cam" type="file" accept="image/*" capture="environment" hidden>
      <input id="pick" type="file" accept="image/*" multiple hidden>
      <div class="thumbs" id="thumbs"></div>
    </div>
    <div class="card stack">
      <h2>2. Erkennen lassen</h2>
      <p class="muted">Modell: ${esc(MODELS[S.settings.model] || S.settings.model)}</p>
      <button class="block" id="run" disabled>Vokabeln erkennen</button>
      <div id="status"></div>
    </div>`));
  const onFiles = async (files) => {
    for (const f of files) {
      if (scanState.images.length >= 5) { toast("Maximal 5 Bilder pro Durchgang."); break; }
      try { scanState.images.push(await downscale(f)); }
      catch (e) { toast("Bild konnte nicht gelesen werden: " + e.message); }
    }
    drawThumbs();
  };
  $app.querySelector("#cam").addEventListener("change", e => { onFiles([...e.target.files]); e.target.value = ""; });
  $app.querySelector("#pick").addEventListener("change", e => { onFiles([...e.target.files]); e.target.value = ""; });
  $app.querySelector("#run").addEventListener("click", runScan);
}
function drawThumbs() {
  const t = $app.querySelector("#thumbs"); if (!t) return;
  t.innerHTML = scanState.images.map((im, i) => `<div class="t"><img src="${im.dataUrl}" alt="Seite ${i + 1}"><button data-i="${i}" aria-label="Entfernen">✕</button></div>`).join("");
  t.querySelectorAll("button").forEach(b => b.addEventListener("click", () => { scanState.images.splice(+b.dataset.i, 1); drawThumbs(); }));
  $app.querySelector("#run").disabled = !scanState.images.length;
}
// Bild verkleinern (spart Kosten, längste Kante max. 1800 px) und als JPEG kodieren
function downscale(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const max = 1800;
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      const dataUrl = c.toDataURL("image/jpeg", 0.85);
      resolve({ dataUrl, b64: dataUrl.split(",")[1] });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("unbekanntes Format")); };
    img.src = url;
  });
}
async function callClaude(content, maxTokens = 8000) {
  const res = await fetch(API_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": S.settings.apiKey,
      "anthropic-version": API_VERSION,
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify({
      model: S.settings.model,
      max_tokens: maxTokens,
      system: SCAN_SYSTEM,
      messages: [{ role: "user", content }],
    }),
  });
  let data = null;
  try { data = await res.json(); } catch (_) {}
  if (!res.ok) {
    const msg = data && data.error && data.error.message || res.statusText;
    if (res.status === 401) throw new Error("Der API-Schlüssel wurde abgelehnt. Bitte in den Einstellungen prüfen.");
    if (res.status === 429) throw new Error("Zu viele Anfragen. Bitte kurz warten und nochmal versuchen.");
    if (/credit|balance/i.test(msg)) throw new Error("Das API-Guthaben ist aufgebraucht oder noch nicht verfügbar. Bitte in der Claude-Konsole prüfen.");
    throw new Error(`API-Fehler ${res.status}: ${msg}`);
  }
  if (data.stop_reason === "refusal") throw new Error("Die Anfrage wurde abgelehnt. Bitte ein anderes Foto versuchen.");
  const text = (data.content || []).filter(b => b.type === "text").map(b => b.text).join("");
  return { text, data };
}
function parseWords(text) {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("Die Antwort enthielt keine Vokabelliste.");
  const obj = JSON.parse(m[0]);
  const words = (obj.words || []).map(w => ({ id: uid(), en: String(w.en || "").trim(), de: String(w.de || "").trim() }))
    .filter(w => w.en || w.de);
  return { unit: String(obj.unit || "").trim(), words };
}
async function runScan() {
  const st = $app.querySelector("#status"), btn = $app.querySelector("#run");
  btn.disabled = true;
  st.innerHTML = `<div class="spinner"></div><p class="muted" style="text-align:center">Vokabeln werden erkannt … das dauert meist 10–40 Sekunden.</p>`;
  try {
    const content = scanState.images.map(im => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: im.b64 } }));
    content.push({ type: "text", text: "Bitte extrahiere die Vokabeln von diesen Seiten." });
    const { text, data } = await callClaude(content);
    if (data.stop_reason === "max_tokens") toast("Hinweis: Die Liste war sehr lang und wurde evtl. abgeschnitten. Lieber weniger Seiten pro Durchgang.", 5000);
    const r = parseWords(text);
    if (!r.words.length) throw new Error("Auf den Bildern wurden keine Vokabeln gefunden.");
    viewReview(r);
  } catch (e) {
    console.error(e);
    st.innerHTML = `<div class="feedback bad">${esc(e.message === "Failed to fetch" ? "Keine Verbindung zur Claude-API. Bitte Internetverbindung prüfen." : e.message)}</div>`;
    btn.disabled = false;
  }
}
function viewReview(r) {
  const p = profile();
  const back = scanState.back;
  setHeader("Erkannte Vokabeln prüfen", async () => { if (await uiDialog("Erkannte Vokabeln verwerfen?", { ok: "Verwerfen", danger: true })) viewScan(back); });
  const lists = listsFor(p.level);
  const rows = r.words;
  const match = r.unit && lists.find(l => norm(l.unit) === norm(r.unit));
  render(h(`
    <div class="card stack">
      <h2>3. Prüfen und korrigieren</h2>
      <p class="muted">${rows.length} Einträge erkannt. Bitte kurz kontrollieren, falsche Zeilen korrigieren oder löschen.</p>
      <div id="tbl"></div>
      <button class="ghost block" id="add">＋ Zeile hinzufügen</button>
    </div>
    <div class="card stack">
      <h2>4. Unit zuordnen</h2>
      <div><label for="target">Speichern in</label>
        <select id="target"><option value="__new">Neue Unit anlegen …</option>
          ${lists.map(l => `<option value="${l.id}" ${match && match.id === l.id ? "selected" : ""}>${esc(l.unit)} (${l.words.length} Wörter)</option>`).join("")}
        </select></div>
      <div id="newWrap"><label for="newName">Name der neuen Unit</label><input id="newName" type="text" value="${esc(r.unit)}" placeholder="z. B. Unit 1 – Hello"></div>
      <button class="block ok" id="save">Vokabeln speichern</button>
    </div>`));
  const tbl = $app.querySelector("#tbl");
  const draw = () => { tbl.innerHTML = ""; tbl.appendChild(wordTable(rows)); };
  draw();
  const sel = $app.querySelector("#target"), nw = $app.querySelector("#newWrap");
  const upd = () => nw.hidden = sel.value !== "__new"; upd();
  sel.addEventListener("change", upd);
  $app.querySelector("#add").addEventListener("click", () => { rows.push({ id: uid(), en: "", de: "" }); draw(); });
  $app.querySelector("#save").addEventListener("click", () => {
    const clean = rows.filter(w => w.en.trim() && w.de.trim()).map(w => ({ id: w.id, en: w.en.trim(), de: w.de.trim() }));
    if (!clean.length) return toast("Keine vollständigen Zeilen zum Speichern.");
    let l;
    if (sel.value === "__new") {
      const name = $app.querySelector("#newName").value.trim();
      if (!name) return toast("Bitte einen Namen für die Unit eingeben.");
      l = { id: uid(), level: p.level, unit: name, words: [] }; S.lists.push(l);
    } else l = S.lists.find(x => x.id === sel.value);
    const have = new Set(l.words.map(w => norm(w.en)));
    let added = 0;
    clean.forEach(w => { if (!have.has(norm(w.en))) { l.words.push(w); have.add(norm(w.en)); added++; } });
    if (selectedUnits) selectedUnits.add(l.id);
    save();
    toast(`${added} Wörter in „${l.unit}“ gespeichert${clean.length - added ? `, ${clean.length - added} doppelte übersprungen` : ""}.`, 4000);
    viewHome();
  });
}

// ---------- Einstellungen ----------
function viewSettings(back) {
  const p = profile();
  back = back || (p ? viewHome : viewProfiles);
  setHeader("Einstellungen", back);
  const st = S.settings;
  render(h(`
    <div class="card stack">
      <h2>Scanner (Claude-API)</h2>
      <div><label for="key">API-Schlüssel</label>
        <input id="key" type="password" autocomplete="off" placeholder="sk-ant-…" value="${esc(st.apiKey)}"></div>
      <p class="muted">Der Schlüssel wird nur in diesem Browser auf diesem Gerät gespeichert und ausschließlich an api.anthropic.com gesendet. Er ist nicht im Export enthalten.</p>
      <div><label for="model">Modell</label>
        <select id="model">${Object.entries(MODELS).map(([k, v]) => `<option value="${k}" ${st.model === k ? "selected" : ""}>${esc(v)}</option>`).join("")}</select></div>
      <div class="row"><button class="grow" id="saveKey">Speichern</button><button class="secondary grow" id="test">Verbindung testen</button></div>
      <div id="testRes"></div>
    </div>
    <div class="card stack">
      <h2>Aussprache</h2>
      <div><label for="rate">Sprechtempo: <span id="rateV">${st.speechRate}</span></label>
        <input id="rate" type="range" min="0.5" max="1.3" step="0.1" value="${st.speechRate}" style="width:100%"></div>
      <label style="display:flex;gap:8px;align-items:center;font-weight:500"><input id="auto" type="checkbox" ${st.autoSpeak ? "checked" : ""} style="width:22px;height:22px"> Englische Wörter automatisch vorlesen</label>
      <button class="ghost" id="hear">🔊 Probe hören</button>
      <p class="muted">Stimme: ${enVoice ? esc(enVoice.name + " (" + enVoice.lang + ")") : "Standardstimme des Geräts"}</p>
    </div>
    <div class="card stack">
      <h2>Sicherung</h2>
      <p class="muted">Exportiert alle Vokabeln, Profile und den Lernstand als Datei, z. B. zum Ablegen auf der My Cloud oder zum Übertragen auf ein anderes Gerät.</p>
      <div class="row">
        <button class="grow" id="exp">⬇️ Exportieren</button>
        <label class="btn secondary grow" for="imp" style="margin:0;background:transparent;color:var(--primary);border:2px solid var(--primary)">⬆️ Importieren</label>
        <input id="imp" type="file" accept=".json,application/json" hidden>
      </div>
      <button class="ghost" id="expList">Nur Vokabellisten exportieren (ohne Lernstand)</button>
    </div>
    ${p ? `<div class="card stack">
      <h2>Profil „${esc(p.name)}“</h2>
      <div><label for="lvl">Niveau</label><select id="lvl">${Object.entries(LEVELS).map(([k, v]) => `<option value="${k}" ${p.level === k ? "selected" : ""}>${esc(v)}</option>`).join("")}</select></div>
      <div class="row">
        <button class="ghost grow" id="resetP">Lernstand zurücksetzen</button>
        <button class="danger grow" id="delP">Profil löschen</button>
      </div>
    </div>` : ""}
    <p class="muted" style="text-align:center">Vokabeltrainer · Daten bleiben auf diesem Gerät</p>`));

  const keyIn = $app.querySelector("#key"), modelIn = $app.querySelector("#model");
  const storeKey = () => { st.apiKey = keyIn.value.trim(); st.model = modelIn.value; save(); };
  $app.querySelector("#saveKey").addEventListener("click", () => { storeKey(); toast("Gespeichert."); });
  $app.querySelector("#test").addEventListener("click", async () => {
    storeKey();
    const out = $app.querySelector("#testRes");
    if (!st.apiKey) { out.innerHTML = `<div class="feedback bad">Bitte zuerst einen Schlüssel eintragen.</div>`; return; }
    out.innerHTML = `<div class="spinner"></div>`;
    try {
      await callClaude([{ type: "text", text: 'Test: Antworte mit {"unit":"","words":[{"en":"dog","de":"der Hund"}]}' }], 200);
      out.innerHTML = `<div class="feedback ok">Verbindung klappt. Der Scanner ist einsatzbereit.</div>`;
    } catch (e) {
      out.innerHTML = `<div class="feedback bad">${esc(e.message === "Failed to fetch" ? "Keine Verbindung zur Claude-API." : e.message)}</div>`;
    }
  });
  const rate = $app.querySelector("#rate");
  rate.addEventListener("input", () => { st.speechRate = +rate.value; $app.querySelector("#rateV").textContent = rate.value; save(); });
  $app.querySelector("#auto").addEventListener("change", e => { st.autoSpeak = e.target.checked; save(); });
  $app.querySelector("#hear").addEventListener("click", () => speak("Hello! How are you today?"));
  $app.querySelector("#exp").addEventListener("click", () => {
    const data = { ...S, settings: { ...S.settings, apiKey: "" }, exportedAt: new Date().toISOString(), app: "vokabeltrainer" };
    download(`vokabeltrainer-sicherung-${new Date().toISOString().slice(0, 10)}.json`, data);
  });
  $app.querySelector("#expList").addEventListener("click", () => {
    download(`vokabeln-${new Date().toISOString().slice(0, 10)}.json`, { app: "vokabeltrainer", lists: S.lists });
  });
  $app.querySelector("#imp").addEventListener("change", async e => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    try { await importData(JSON.parse(await f.text())); }
    catch (err) { toast("Import fehlgeschlagen: " + err.message, 4000); }
  });
  if (p) {
    $app.querySelector("#lvl").addEventListener("change", e => { p.level = e.target.value; selectedUnits = null; save(); toast("Niveau geändert."); });
    $app.querySelector("#resetP").addEventListener("click", async () => {
      if (!await uiDialog(`Lernstand von ${p.name} wirklich zurücksetzen?`, { ok: "Zurücksetzen", danger: true })) return;
      S.progress[p.id] = {}; save(); toast("Lernstand zurückgesetzt.");
    });
    $app.querySelector("#delP").addEventListener("click", async () => {
      if (!await uiDialog(`Profil ${p.name} mit Lernstand löschen?`, { ok: "Löschen", danger: true })) return;
      S.profiles = S.profiles.filter(x => x.id !== p.id); delete S.progress[p.id]; S.activeProfile = null; save(); viewProfiles();
    });
  }
}
function download(name, obj) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
async function importData(d) {
  if (!d || !Array.isArray(d.lists)) throw new Error("Keine gültige Vokabeltrainer-Datei.");
  const full = Array.isArray(d.profiles);
  if (full && await uiDialog("Vollständige Sicherung gefunden. Soll alles ersetzt werden (Profile, Vokabeln, Lernstand) oder sollen nur die Vokabeln ergänzt werden?", { ok: "Alles ersetzen", cancel: "Nur Vokabeln ergänzen" })) {
    const key = S.settings.apiKey;
    S = { ...defaultState(), ...d, settings: { ...defaultState().settings, ...(d.settings || {}), apiKey: key } };
    delete S.exportedAt; delete S.app;
    save(); selectedUnits = null; toast("Sicherung wiederhergestellt."); viewProfiles(); return;
  }
  let nL = 0, nW = 0;
  d.lists.forEach(l => {
    if (!l || !Array.isArray(l.words) || !LEVELS[l.level]) return;
    let t = S.lists.find(x => x.id === l.id) || S.lists.find(x => x.level === l.level && norm(x.unit) === norm(l.unit));
    if (!t) { t = { id: l.id || uid(), level: l.level, unit: String(l.unit || "Import"), words: [] }; S.lists.push(t); nL++; }
    const have = new Set(t.words.map(w => norm(w.en)));
    l.words.forEach(w => {
      if (!w || !w.en || !w.de || have.has(norm(w.en))) return;
      t.words.push({ id: w.id || uid(), en: String(w.en), de: String(w.de) }); have.add(norm(w.en)); nW++;
    });
  });
  save(); toast(`${nW} Wörter importiert (${nL} neue Units).`, 3500);
}

// ---------- Start ----------
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("sw.js").catch(e => console.warn("SW", e));
}
window.__vt = { check, norm, get state() { return S; } }; // für Tests
profile() ? viewHome() : viewProfiles();
})();
