/* Sakina (سكينة) — main app logic. Arabic-only, RTL, offline-first PWA. */
import { PrayerTimes, Coordinates, CalculationMethod, Qibla } from "./adhan/Adhan.js";

const APP_VERSION = "1.1.4";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const LS = {
  get(k, d) { try { const v = localStorage.getItem("sakina:" + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("sakina:" + k, JSON.stringify(v)); } catch {} },
};
const todayKey = () => new Date().toISOString().slice(0, 10);
const stripTashkeel = (s) => s.replace(/[\u064B-\u0652\u0670]/g, "");
/* search normalization: strip all diacritics/quranic marks + tatweel, unify alef/yeh/teh-marbuta */
const normalizeSearch = (s) => stripTashkeel(s.replace(/و\u0670/g, "ا"))
  .replace(/[\u0640\u0653-\u065F\u06D6-\u06ED]/g, "")
  .replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
  .replace(/[﴿﴾{}]/g, "").replace(/\s+/g, " ").trim();
const fmtTime = (d) => d.toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit", hour12: true });
const toast = (msg, ms = 3500) => {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), ms);
};
const vibrate = (ms) => { try { navigator.vibrate && navigator.vibrate(ms); } catch {} };
const ornate = (s) => s.replace(/\{/g, "﴿").replace(/\}/g, "﴾");

/* ---------------- state ---------------- */
let AZKAR = null, QURAN = null;
const settings = Object.assign(
  { theme: "auto", fontSize: "medium", remMorning: "05:30", remEvening: "16:30", city: "30.0444,31.2357", cityName: "القاهرة، مصر" },
  LS.get("settings", {})
);
let favorites = new Set(LS.get("favorites", []));
let currentCat = null, listMode = false;

/* ---------------- data ---------------- */
async function loadData() {
  if (!AZKAR) AZKAR = await (await fetch("./js/data/azkar.json")).json();
  return AZKAR;
}
async function loadQuran() {
  if (!QURAN) QURAN = await (await fetch("./js/data/quran.json")).json();
  return QURAN;
}
const catById = (id) => AZKAR.categories.find((c) => c.id === id);
const itemById = (id) => {
  for (const c of AZKAR.categories) {
    const it = c.items.find((x) => x.id === id);
    if (it) return { cat: c, item: it };
  }
  return null;
};

/* ---------------- theme & font size ---------------- */
function applyTheme() {
  let t = settings.theme;
  if (t === "auto") {
    const h = new Date().getHours();
    t = h >= 5 && h < 11 ? "dawn" : h >= 11 && h < 17 ? "light" : h >= 17 && h < 21 ? "evening" : "dark";
  }
  document.documentElement.dataset.theme = t;
}
function applyFontSize() {
  document.documentElement.dataset.fs = settings.fontSize;
  $$("#set-fontsize .chip").forEach((b) => b.classList.toggle("active", b.dataset.fs === settings.fontSize));
}

/* ---------------- hijri date ---------------- */
function hijriDate() {
  try {
    return new Intl.DateTimeFormat("ar-SA-u-ca-islamic-umalqura", {
      weekday: "long", day: "numeric", month: "long", year: "numeric",
    }).format(new Date());
  } catch {
    try {
      return new Intl.DateTimeFormat("ar-SA-u-ca-islamic", {
        weekday: "long", day: "numeric", month: "long", year: "numeric",
      }).format(new Date());
    } catch { return ""; }
  }
}

/* ---------------- router ---------------- */
const NAV_VIEWS = ["home", "categories", "tasbih", "quran", "prayer"];
let currentView = "home";
function showView(name, push = true) {
  $$(".view").forEach((v) => v.classList.remove("active"));
  const el = $("#view-" + name);
  if (el) el.classList.add("active");
  $$("nav.bottom button").forEach((b) => b.classList.toggle("active", b.dataset.goto === name));
  window.scrollTo({ top: 0 });
  currentView = name;
  if (push) { try { history.pushState({ view: name }, ""); } catch {} }
  if (name === "quran") renderSurahList();
  if (name === "prayer") renderPrayer();
  if (name === "favorites") renderFavorites();
  if (name === "tasbih") renderTasbih();
  if (name === "home") renderHome();
}
/* Back button: return to the previous screen inside the app.
   On Home, show the dua + exit confirmation instead of leaving. */
let exitArmed = false;
function showExitDua() { $("#exit-dua").classList.remove("hidden"); }
function hideExitDua() { $("#exit-dua").classList.add("hidden"); }
window.addEventListener("popstate", (e) => {
  if (exitArmed) return; // user confirmed exit — let the browser leave
  const j = $("#journey");
  if (j && j.classList.contains("open")) { j.classList.remove("open"); J = null; renderHome(); }
  const v = e.state && e.state.view;
  if (v) { showView(v, false); return; }
  try { history.pushState({ view: currentView }, ""); } catch {}
  showExitDua();
});
$("#btn-exit-stay").addEventListener("click", hideExitDua);
$("#btn-exit-confirm").addEventListener("click", () => {
  exitArmed = true;
  hideExitDua();
  history.back();
});
/* Dua splash on open: auto-hide after a few seconds, or tap to continue */
function hideDuaSplash() { const s = $("#dua-splash"); if (s) s.classList.add("hidden"); }
$("#dua-splash").addEventListener("click", hideDuaSplash);
setTimeout(hideDuaSplash, 3500);
/* Guard entry so the first Back press fires popstate instead of exiting */
try { history.pushState({ view: "home" }, ""); } catch {}
document.addEventListener("click", (e) => {
  const g = e.target.closest("[data-goto]");
  if (g) { showView(g.dataset.goto); return; }
  const c = e.target.closest("[data-open-cat]");
  if (c) { openCategory(c.dataset.openCat); return; }
});
$("#btn-settings").addEventListener("click", () => showView("settings"));

/* ---------------- progress (wird) ---------------- */
function getProgress() {
  const p = LS.get("progress", {});
  if (p.date !== todayKey()) return { date: todayKey(), morning: [], evening: [] };
  return p;
}
function saveProgress(p) { LS.set("progress", p); }
function markItemDone(catId, itemId) {
  const p = getProgress();
  if (!p[catId]) p[catId] = [];
  if (!p[catId].includes(itemId)) p[catId].push(itemId);
  saveProgress(p);
}
function progressPct(catId) {
  const c = catById(catId); if (!c) return 0;
  const done = (getProgress()[catId] || []).length;
  return Math.round((done / c.items.length) * 100);
}

/* ---------------- home ---------------- */
function timeOfDay() {
  const h = new Date().getHours();
  if (h >= 5 && h < 12) return "morning";
  if (h >= 12 && h < 17) return "afternoon";
  if (h >= 17 && h < 21) return "evening";
  return "night";
}
function renderHome() {
  $("#hijri-date").textContent = hijriDate();
  const tod = timeOfDay();
  const hero = { morning: ["صباح الخير", "ابدأ يومك بذكر الله", "حان وقت أذكار الصباح"],
    afternoon: ["نهارك مبارك", "لا تنسَ وردك", "أذكار المساء تقترب"],
    evening: ["مساء الخير", "حصّن نفسك بأذكار المساء", "حان وقت أذكار المساء"],
    night: ["ليلة هادئة", "اختم يومك بذكر الله", "حان وقت أذكار النوم"] }[tod];
  $("#hero-kicker").textContent = hero[0];
  $("#hero-title").textContent = hero[1];
  $("#hero-sub").textContent = hero[2];
  for (const id of ["morning", "evening"]) {
    const pct = progressPct(id);
    const ring = $("#ring-" + id);
    const fg = $(".ring-fg", ring);
    fg.style.strokeDashoffset = String(163.3 * (1 - pct / 100));
    $("#ring-" + id + "-txt").textContent = pct + "%";
    const done = (getProgress()[id] || []).length, total = catById(id).items.length;
    $("#" + id + "-status").textContent = pct === 100 ? "اكتمل الورد — تقبّل الله" : done ? `أكملت ${done} من ${total} أذكار` : "لم تبدأ بعد";
    $(`.tile[data-open-cat="${id}"]`)?.classList.toggle("done", pct === 100);
  }
  const t = LS.get("tasbih", {});
  $("#tasbih-today-home").textContent = "تسبيح اليوم: " + (t.date === todayKey() ? (t.today || 0) : 0);
  renderPrayerHero();
}
function renderPrayerHero() {
  try {
    const pt = computePrayerTimes();
    if (!pt) { $("#hero-prayer").textContent = ""; return; }
    const next = pt.nextPrayer();
    const names = { fajr: "الفجر", sunrise: "الشروق", dhuhr: "الظهر", asr: "العصر", maghrib: "المغرب", isha: "العشاء" };
    $("#hero-prayer").textContent = "الصلاة القادمة: " + (names[next] || next) + " " + fmtTime(pt.timeForPrayer(next));
  } catch { $("#hero-prayer").textContent = ""; }
}

/* dhikr of the moment */
const NOW_POOL = ["morning-6", "morning-18", "morning-10", "evening-6", "morning-13", "evening-21"];
function renderDhikrNow() {
  const pick = NOW_POOL[Math.floor(Math.random() * NOW_POOL.length)];
  const found = itemById(pick);
  if (!found) return;
  $("#dhikr-now-text").textContent = ornate(found.item.text);
  $("#dhikr-now-note").textContent = found.item.ref || "";
}
$("#btn-dhikr-now-new").addEventListener("click", renderDhikrNow);

/* ---------------- categories & search ---------------- */
const GROUP_TITLES = { morning: "الصباح والمساء", evening: "الصباح والمساء", sleep: "الاستيقاظ والنوم", mosque: "الصلاة والمسجد", home: "البيت والطعام والسفر", food: "البيت والطعام والسفر", travel: "البيت والطعام والسفر", distress: "الهم والكرب والاستخارة", istikhara: "الهم والكرب والاستخارة", other: "أذكار متنوعة" };
function renderCategories() {
  const wrap = $("#cat-list"); wrap.innerHTML = "";
  const groups = {};
  for (const c of AZKAR.categories) {
    const g = GROUP_TITLES[c.group] || "أذكار متنوعة";
    (groups[g] = groups[g] || []).push(c);
  }
  const order = ["الصباح والمساء", "الاستيقاظ والنوم", "الصلاة والمسجد", "البيت والطعام والسفر", "الهم والكرب والاستخارة", "أذكار متنوعة"];
  for (const g of order) {
    if (!groups[g]) continue;
    const h = document.createElement("div");
    h.className = "section-title"; h.textContent = g;
    wrap.appendChild(h);
    for (const c of groups[g]) {
      const b = document.createElement("button");
      b.className = "cat-row";
      b.innerHTML = `<b>${c.title}</b><span class="n">${c.items.length} ذكر</span><span class="chev">‹</span>`;
      b.addEventListener("click", () => openCategory(c.id));
      wrap.appendChild(b);
    }
  }
}
$("#search-input").addEventListener("input", (e) => {
  const q = stripTashkeel(e.target.value.trim());
  const res = $("#search-results"), list = $("#cat-list");
  if (q.length < 2) { res.classList.add("hidden"); list.classList.remove("hidden"); return; }
  const hits = [];
  for (const c of AZKAR.categories)
    for (const it of c.items)
      if (stripTashkeel(it.text).includes(q) || c.title.includes(q)) hits.push({ cat: c, item: it });
  res.classList.remove("hidden"); list.classList.add("hidden");
  res.innerHTML = hits.length ? "" : `<div class="empty">لا توجد نتائج مطابقة</div>`;
  for (const { cat, item } of hits.slice(0, 30)) res.appendChild(dhikrCard(cat, item, true));
});

/* ---------------- category view (list + journey) ---------------- */
function openCategory(id) {
  currentCat = catById(id);
  if (!currentCat) { toast("هذا القسم غير متوفر حاليًا"); return; }
  listMode = false;
  $("#azkar-title").firstChild.textContent = currentCat.title + " ";
  $("#azkar-sub").textContent = currentCat.items.length + " ذكرًا — من حصن المسلم";
  $("#btn-list-mode").textContent = "عرض القائمة";
  showView("azkar");
  renderAzkarList();
}
function renderAzkarList() {
  const wrap = $("#azkar-list"); wrap.innerHTML = "";
  const p = getProgress();
  const doneSet = new Set(p[currentCat.id] || []);
  for (const it of currentCat.items) {
    wrap.appendChild(dhikrCard(currentCat, it, false, doneSet.has(it.id)));
  }
}
$("#btn-list-mode").addEventListener("click", () => {
  listMode = !listMode;
  $("#btn-list-mode").textContent = listMode ? "إخفاء القائمة" : "عرض القائمة";
  if (listMode) renderAzkarList(); else $("#azkar-list").innerHTML = "";
});
$("#btn-journey").addEventListener("click", () => { if (currentCat) startJourney(currentCat.id); });

function dhikrCard(cat, item, inSearch, isDone = false) {
  const d = document.createElement("div");
  d.className = "dhikr-card" + (isDone ? " done" : "");
  d.dataset.itemId = item.id;
  const fav = favorites.has(item.id);
  d.innerHTML = `
    <div class="dhikr-text">${ornate(item.text)}</div>
    ${item.ref ? `<div class="dhikr-ref">${item.ref}</div>` : ""}
    <div class="dhikr-meta">
      <button class="count-chip ${isDone ? "done" : ""}" data-count="${item.id}">${isDone ? "✓ تم" : "× " + item.count}</button>
      <div class="dhikr-actions">
        <button class="mini-btn ${fav ? "active" : ""}" data-fav="${item.id}" aria-label="مفضلة" title="مفضلة">
          <svg viewBox="0 0 24 24" fill="${fav ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>
        </button>
        <button class="mini-btn" data-share="${item.id}" aria-label="مشاركة نصًا" title="مشاركة نصًا">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg>
        </button>
        <button class="mini-btn" data-share-img="${item.id}" aria-label="مشاركة كصورة" title="مشاركة كصورة">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5-9 9"/></svg>
        </button>
      </div>
    </div>
    ${item.count > 1 ? `<div class="tap-hint">اضغط على العدّاد لتقليل العدد مع كل مرة</div>` : ""}`;
  const chip = $("[data-count]", d);
  let left = item.count;
  chip.addEventListener("click", () => {
    if (left <= 0) return;
    left--; vibrate(15);
    chip.textContent = left === 0 ? "✓ تم" : "× " + left;
    if (left === 0) { chip.classList.add("done"); d.classList.add("done"); markItemDone(cat.id, item.id); renderHome(); }
  });
  $("[data-fav]", d).addEventListener("click", (e) => {
    const id = e.currentTarget.dataset.fav;
    favorites.has(id) ? favorites.delete(id) : favorites.add(id);
    LS.set("favorites", [...favorites]);
    e.currentTarget.classList.toggle("active", favorites.has(id));
    e.currentTarget.querySelector("svg").setAttribute("fill", favorites.has(id) ? "currentColor" : "none");
    // removing the star while on the favorites screen drops the card at once
    if (currentView === "favorites" && !favorites.has(id)) renderFavorites();
  });
  $("[data-share]", d).addEventListener("click", () => shareDhikr(cat, item));
  $("[data-share-img]", d).addEventListener("click", () => shareDhikrImage(cat, item));
  return d;
}

/* ---------------- journey ---------------- */
let J = null;
function startJourney(catId) {
  const cat = catById(catId);
  J = { cat, idx: 0, left: cat.items[0].count, done: new Set(getProgress()[catId] || []) };
  $("#journey-title").textContent = cat.title;
  $("#journey-tap").style.display = "";
  $("#journey").classList.add("open");
  try { history.pushState({ view: currentView, journey: true }, ""); } catch {}
  renderJourney();
}
function renderJourney() {
  const it = J.cat.items[J.idx];
  $("#journey-count").textContent = (J.idx + 1) + " / " + J.cat.items.length;
  $("#journey-bar").style.width = ((J.idx / J.cat.items.length) * 100) + "%";
  $("#journey-text").innerHTML = ornate(it.text);
  $("#journey-ref").textContent = it.ref || "";
  $("#journey-left").textContent = J.left;
  $("#journey-tap-label").textContent = it.count > 1 ? "متبقّي " + J.left + " من " + it.count : "اضغط للمتابعة";
  $("#journey-prev").disabled = J.idx === 0;
}
function journeyAdvance() {
  const it = J.cat.items[J.idx];
  markItemDone(J.cat.id, it.id);
  J.done.add(it.id);
  if (J.idx + 1 >= J.cat.items.length) { finishJourney(); return; }
  J.idx++; J.left = J.cat.items[J.idx].count;
  renderJourney();
}
function finishJourney() {
  $("#journey-bar").style.width = "100%";
  $("#journey-text").innerHTML = "تقبّل الله منك<br>أكملت " + J.cat.title;
  $("#journey-ref").textContent = "اللهم أعِنّا على ذكرك وشكرك وحسن عبادتك";
  $("#journey-tap").style.display = "none";
  $("#journey-count").textContent = "مكتمل";
  toast("تقبّل الله — أكملت الورد");
  renderHome();
}
$("#journey-tap").addEventListener("click", () => {
  if (!J) return;
  vibrate(12);
  J.left--;
  if (J.left <= 0) { journeyAdvance(); return; }
  $("#journey-left").textContent = J.left;
});
$("#journey-next").addEventListener("click", () => { if (J && J.idx + 1 < J.cat.items.length) { J.idx++; J.left = J.cat.items[J.idx].count; renderJourney(); } });
$("#journey-prev").addEventListener("click", () => { if (J && J.idx > 0) { J.idx--; J.left = J.cat.items[J.idx].count; renderJourney(); } });
$("#journey-close").addEventListener("click", () => { $("#journey").classList.remove("open"); J = null; renderHome(); });

/* ---------------- favorites ---------------- */
function renderFavorites() {
  const wrap = $("#fav-list"); wrap.innerHTML = "";
  if (!favorites.size) { wrap.innerHTML = `<div class="empty">لا توجد أذكار محفوظة بعد — اضغط على النجمة بجانب أي ذكر لحفظه هنا.</div>`; return; }
  for (const id of favorites) {
    const f = itemById(id);
    if (f) wrap.appendChild(dhikrCard(f.cat, f.item, false));
  }
}

/* ---------------- tasbih ---------------- */
const TASBIH_DHIKRS = ["سُبْحَانَ اللهِ", "الْحَمْدُ لِلَّهِ", "اللهُ أَكْبَرُ", "لَا إِلَهَ إِلَّا اللهُ", "أَسْتَغْفِرُ اللهَ", "اللَّهُمَّ صَلِّ عَلَى مُحَمَّدٍ"];
function getTasbih() {
  const t = LS.get("tasbih", {});
  if (t.date !== todayKey()) return { date: todayKey(), today: 0, total: t.total || 0, streak: t.streak || 0, lastDate: t.lastDate || "", dhikr: t.dhikr || TASBIH_DHIKRS[0], target: t.target || 33, count: 0, cycles: 0 };
  return Object.assign({ count: 0, cycles: 0 }, t);
}
function saveTasbih(t) { LS.set("tasbih", t); }
let T = getTasbih();
function renderTasbih() {
  const box = $("#tasbih-dhikrs"); box.innerHTML = "";
  for (const d of TASBIH_DHIKRS) {
    const b = document.createElement("button");
    b.className = "chip" + (T.dhikr === d ? " active" : "");
    b.textContent = d;
    b.addEventListener("click", () => { T.dhikr = d; T.count = 0; T.cycles = 0; saveTasbih(T); renderTasbih(); });
    box.appendChild(b);
  }
  $("#tasbih-count").textContent = T.count;
  $("#tasbih-label").textContent = T.dhikr;
  $("#tasbih-cycle").textContent = "الدورة: " + T.cycles + " • الهدف: " + (T.target || "مفتوح");
  $$("#tasbih-targets .chip").forEach((c) => c.classList.toggle("active", Number(c.dataset.target) === T.target));
  $("#stat-today").textContent = T.today || 0;
  $("#stat-streak").textContent = (T.streak || 0) + " يوم";
  $("#stat-total").textContent = T.total || 0;
}
$("#tasbih-btn").addEventListener("click", () => {
  T = getTasbih();
  // streak: count a day once the user does tasbih that day
  if (T.lastDate !== todayKey()) {
    const y = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
    T.streak = T.lastDate === y ? (T.streak || 0) + 1 : 1;
    T.lastDate = todayKey();
  }
  T.count++; T.today = (T.today || 0) + 1; T.total = (T.total || 0) + 1;
  vibrate(12);
  if (T.target && T.count >= T.target) {
    T.cycles++; T.count = 0;
    vibrate([40, 40, 40]);
    toast("أكملت " + T.target + " — تقبّل الله");
  }
  saveTasbih(T); renderTasbih(); renderHome();
});
$$("#tasbih-targets .chip").forEach((c) => c.addEventListener("click", () => {
  T = getTasbih(); T.target = Number(c.dataset.target); T.count = 0; T.cycles = 0; saveTasbih(T); renderTasbih();
}));
$("#tasbih-reset").addEventListener("click", () => { T = getTasbih(); T.count = 0; T.cycles = 0; saveTasbih(T); renderTasbih(); });
$("#tasbih-reset-day").addEventListener("click", () => { T = getTasbih(); T.today = 0; T.count = 0; T.cycles = 0; saveTasbih(T); renderTasbih(); renderHome(); });

/* ---------------- share (image card + text) ---------------- */
function shareTextOf(item) {
  return ornate(item.text) + "\n\n— من تطبيق سكينة • حصن المسلم";
}
async function shareDhikr(cat, item) {
  const text = shareTextOf(item);
  if (navigator.share) {
    try { await navigator.share({ title: "سكينة — " + cat.title, text }); return; } catch {}
  }
  try { await navigator.clipboard.writeText(text); toast("تم نسخ الذكر — يمكنك لصقه في أي مكان"); }
  catch { toast("انسخ النص يدويًا"); }
}
async function shareDhikrImage(cat, item) {
  try {
    await document.fonts.load('26px Amiri');
    const W = 1080, H = 1080, c = document.createElement("canvas");
    c.width = W; c.height = H;
    const x = c.getContext("2d");
    const g = x.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#104237"); g.addColorStop(1, "#082a22");
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    x.strokeStyle = "#c9a227"; x.lineWidth = 6;
    x.strokeRect(36, 36, W - 72, H - 72);
    x.fillStyle = "#e9d9a6"; x.textAlign = "center";
    x.font = "700 52px Cairo, sans-serif"; x.fillText("سكينة", W / 2, 120);
    x.font = "400 30px Cairo, sans-serif"; x.fillText(cat.title, W / 2, 170);
    // wrap dhikr text
    x.font = "26px Amiri, serif"; x.fillStyle = "#faf6ee";
    const words = ornate(item.text).split(/\s+/);
    const lines = []; let line = "";
    for (const w of words) {
      const t = line ? line + " " + w : w;
      if (x.measureText(t).width > W - 160) { lines.push(line); line = w; } else line = t;
    }
    if (line) lines.push(line);
    const lh = 52, startY = Math.max(260, (H - lines.length * lh) / 2);
    lines.slice(0, 14).forEach((l, i) => x.fillText(l, W / 2, startY + i * lh));
    x.font = "400 28px Cairo, sans-serif"; x.fillStyle = "#c9a227";
    x.fillText("حصن المسلم", W / 2, H - 90);
    const blob = await new Promise((r) => c.toBlob(r, "image/png"));
    const file = new File([blob], "sakina-dhikr.png", { type: "image/png" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: "سكينة" });
    } else {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = "sakina-dhikr.png"; a.click();
      toast("تم تنزيل بطاقة الذكر كصورة");
    }
  } catch { shareDhikr(cat, item); }
}

/* ---------------- prayer times & qibla ---------------- */
function getCoords() {
  const [lat, lon] = settings.city.split(",").map(Number);
  return { lat, lon };
}
function computePrayerTimes(date = new Date()) {
  const { lat, lon } = getCoords();
  const params = CalculationMethod.Egyptian();
  return new PrayerTimes(new Coordinates(lat, lon), date, params);
}
function renderPrayer() {
  try {
    const pt = computePrayerTimes();
    const names = [["الفجر", "fajr"], ["الشروق", "sunrise"], ["الظهر", "dhuhr"], ["العصر", "asr"], ["المغرب", "maghrib"], ["العشاء", "isha"]];
    const next = pt.nextPrayer();
    $("#prayer-city").textContent = "المواقيت حسب: " + settings.cityName + " — الطريقة المصرية";
    $("#next-prayer-name").textContent = "الصلاة القادمة: " + (names.find((n) => n[1] === next)?.[0] || "");
    const box = $("#prayer-times"); box.innerHTML = "";
    for (const [ar, key] of names) {
      const row = document.createElement("div");
      row.className = "prayer-row" + (key === next ? " next" : "");
      row.innerHTML = `<b>${ar}</b><span>${fmtTime(pt[key])}</span>`;
      box.appendChild(row);
    }
    const { lat, lon } = getCoords();
    const dir = Math.round(Qibla(new Coordinates(lat, lon)));
    $("#qibla-center").textContent = dir + "°";
    const dist = haversineKm(lat, lon, 21.4225, 39.8262);
    $("#qibla-info").textContent = `اتجاه القبلة ${dir}° من الشمال — المسافة إلى مكة ${Math.round(dist)} كم`;
    window.__qiblaDir = dir;
  } catch (err) { $("#prayer-times").innerHTML = `<div class="empty">تعذر حساب المواقيت — تحقق من إعدادات الموقع.</div>`; }
}
function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371, dLa = (lat2 - lat1) * Math.PI / 180, dLo = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLa / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
setInterval(() => {
  try {
    const pt = computePrayerTimes();
    const next = pt.nextPrayer();
    const diff = pt.timeForPrayer(next) - new Date();
    if (diff < 0) return;
    const h = Math.floor(diff / 36e5), m = Math.floor((diff % 36e5) / 6e4), s = Math.floor((diff % 6e4) / 1e3);
    const el = $("#next-prayer-countdown");
    if (el) el.textContent = String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
    const el2 = $("#next-prayer-in");
    if (el2) el2.textContent = "متبقّي " + (h ? h + " ساعة و " : "") + m + " دقيقة";
  } catch {}
}, 1000);

let compassOn = false;
function enableCompass() {
  const handler = (e) => {
    let heading = null;
    if (typeof e.webkitCompassHeading === "number") heading = e.webkitCompassHeading;
    else if (e.alpha != null) heading = 360 - e.alpha;
    if (heading == null || window.__qiblaDir == null) return;
    const rel = (window.__qiblaDir - heading + 360) % 360;
    $("#qibla-needle").style.transform = `translate(-50%, -100%) rotate(${rel}deg)`;
  };
  if (typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function") {
    DeviceOrientationEvent.requestPermission().then((r) => {
      if (r === "granted") { window.addEventListener("deviceorientation", handler); compassOn = true; toast("تم تفعيل البوصلة"); }
      else toast("لم يُمنح إذن البوصلة — يظهر الاتجاه بالدرجات");
    }).catch(() => toast("البوصلة غير متاحة على هذا الجهاز"));
  } else {
    window.addEventListener("deviceorientationabsolute", handler);
    window.addEventListener("deviceorientation", handler);
    compassOn = true;
    toast("وجّه هاتفك — السهم يشير إلى القبلة");
  }
}
$("#btn-compass").addEventListener("click", enableCompass);
$("#btn-loc").addEventListener("click", () => {
  if (!navigator.geolocation) { toast("الموقع غير متاح على هذا المتصفح"); return; }
  navigator.geolocation.getCurrentPosition((pos) => {
    settings.city = pos.coords.latitude.toFixed(4) + "," + pos.coords.longitude.toFixed(4);
    settings.cityName = "موقعي الحالي";
    LS.set("settings", settings);
    $("#loc-label").textContent = settings.cityName;
    renderPrayer(); renderHome();
    toast("تم تحديد موقعك");
  }, () => toast("تعذر تحديد الموقع — تحقق من إذن الموقع"), { timeout: 10000 });
});

/* ---------------- Quran ---------------- */
let quranFilter = "";
let QURAN_INDEX = null;
function buildQuranIndex() {
  if (QURAN_INDEX) return;
  QURAN_INDEX = [];
  for (const s of QURAN.surahs) s.ayahs.forEach((t, i) => QURAN_INDEX.push({ s: s.n, name: s.name, a: i + 1, n: normalizeSearch(t), t }));
}
function renderSurahList() {
  loadQuran().then(() => {
    const wrap = $("#surah-list"); wrap.innerHTML = "";
    const bm = LS.get("quran-bookmark", null);
    const cont = $("#quran-continue");
    if (bm) {
      const s = QURAN.surahs[bm.surah - 1];
      cont.innerHTML = `<div class="card" style="margin-bottom:12px"><b>متابعة القراءة:</b> سورة ${s.name} — آية ${bm.ayah}
        <div class="btn-row"><button class="btn small" id="btn-continue">متابعة</button></div></div>`;
      $("#btn-continue").addEventListener("click", () => openSurah(bm.surah, bm.ayah));
    } else cont.innerHTML = "";
    const q = normalizeSearch(quranFilter);
    let surahCount = 0;
    for (const s of QURAN.surahs) {
      if (quranFilter && !stripTashkeel(s.name).includes(stripTashkeel(quranFilter)) && !String(s.n).includes(quranFilter)) continue;
      surahCount++;
      const b = document.createElement("button");
      b.className = "surah-row";
      b.innerHTML = `<span class="num">${s.n}</span><b>${s.name}</b><span>${s.type} • ${s.ayahs.length} آية</span>`;
      b.addEventListener("click", () => openSurah(s.n));
      wrap.appendChild(b);
    }
    /* word search inside the ayahs */
    let ayahHits = [];
    if (q.length >= 2 && !/^\d+$/.test(q)) {
      buildQuranIndex();
      ayahHits = QURAN_INDEX.filter((e) => e.n.includes(q)).slice(0, 30);
    }
    if (ayahHits.length) {
      const sub = document.createElement("div");
      sub.className = "q-sub";
      sub.textContent = "نتائج داخل الآيات" + (ayahHits.length === 30 ? " — أول 30 نتيجة" : "");
      wrap.appendChild(sub);
      for (const h of ayahHits) {
        const b = document.createElement("button");
        b.className = "ayah-hit";
        const full = ornate(h.t);
        const snippet = full.length > 140 ? full.slice(0, 140) + "…" : full;
        b.innerHTML = `<div class="hit-meta">سورة ${h.name} • آية ${h.a.toLocaleString("ar-EG")}</div><div class="hit-text">${snippet}</div>`;
        b.addEventListener("click", () => openSurah(h.s, h.a));
        wrap.appendChild(b);
      }
    }
    if (!surahCount && !ayahHits.length) wrap.innerHTML = `<div class="empty">لا توجد نتائج مطابقة — جرّب كلمة أخرى</div>`;
  });
}
$("#quran-search").addEventListener("input", (e) => { quranFilter = e.target.value.trim(); renderSurahList(); });
function openSurah(n, scrollAyah = 1) {
  loadQuran().then(() => {
    const s = QURAN.surahs[n - 1];
    $("#surah-title").firstChild.textContent = "سورة " + s.name + " ";
    $("#surah-meta").textContent = s.type + " • " + s.ayahs.length + " آية";
    $("#surah-head-name").textContent = "سورة " + s.name;
    $("#surah-basmala").style.display = (n === 1 || n === 9) ? "none" : "block";
    const box = $("#surah-ayahs"); box.innerHTML = "";
    s.ayahs.forEach((t, i) => {
      const span = document.createElement("span");
      span.innerHTML = ornate(t) + ` <span class="an">۝${(i + 1).toLocaleString("ar-EG")}</span> `;
      span.id = "ayah-" + (i + 1);
      box.appendChild(span);
    });
    $("#surah-prev").disabled = n <= 1;
    $("#surah-next").disabled = n >= 114;
    $("#surah-prev").onclick = () => openSurah(n - 1);
    $("#surah-next").onclick = () => openSurah(n + 1);
    $("#surah-bookmark").onclick = () => { LS.set("quran-bookmark", { surah: n, ayah: 1 }); toast("تم حفظ موضعك في سورة " + s.name); };
    showView("surah");
    if (scrollAyah > 1) setTimeout(() => {
      const el = document.getElementById("ayah-" + scrollAyah);
      if (el) { el.scrollIntoView({ block: "center" }); el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 2600); }
    }, 150);
  });
}
$("#surah-back").addEventListener("click", () => showView("quran"));

/* ---------------- reminders ---------------- */
function checkReminders() {
  if (Notification.permission !== "granted") return;
  const now = new Date();
  const hm = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
  const key = "rem:" + todayKey() + ":" + hm;
  const fired = LS.get("rem-fired", {});
  if (fired[key]) return;
  if (hm === settings.remMorning || hm === settings.remEvening) {
    const which = hm === settings.remMorning ? "الصباح" : "المساء";
    try { new Notification("سكينة", { body: "حان وقت أذكار " + which + " — افتح وردك", icon: "./icons/icon-192.png" }); } catch {}
    fired[key] = 1; LS.set("rem-fired", fired);
  }
}
setInterval(checkReminders, 30000);
function renderNotifState() {
  const p = ("Notification" in window) ? Notification.permission : "unsupported";
  $("#notif-state").textContent = p === "granted" ? "مفعّلة" : p === "denied" ? "مرفوضة من المتصفح — فعّلها من إعدادات الموقع" : "غير مفعّلة";
}
$("#btn-notif").addEventListener("click", async () => {
  if (!("Notification" in window)) { toast("الإشعارات غير مدعومة على هذا المتصفح"); return; }
  const r = await Notification.requestPermission();
  renderNotifState();
  toast(r === "granted" ? "تم تفعيل التذكير" : "لم يُمنح إذن الإشعارات");
});

/* ---------------- settings ---------------- */
$("#set-theme").addEventListener("change", (e) => { settings.theme = e.target.value; LS.set("settings", settings); applyTheme(); });
$$("#set-fontsize .chip").forEach((b) => b.addEventListener("click", () => {
  settings.fontSize = b.dataset.fs; LS.set("settings", settings); applyFontSize();
}));
$("#set-rem-morning").addEventListener("change", (e) => { settings.remMorning = e.target.value; LS.set("settings", settings); });
$("#set-rem-evening").addEventListener("change", (e) => { settings.remEvening = e.target.value; LS.set("settings", settings); });
$("#set-city").addEventListener("change", (e) => {
  if (e.target.value === "custom") { $("#btn-loc").click(); return; }
  settings.city = e.target.value;
  settings.cityName = e.target.selectedOptions[0].textContent;
  LS.set("settings", settings);
  $("#loc-label").textContent = settings.cityName;
  renderPrayer(); renderHome();
});
$("#btn-check-update").addEventListener("click", () => checkForUpdate(true));
$("#btn-reset-data").addEventListener("click", () => {
  if (!confirm("سيتم مسح المفضلة والتسبيح والتقدم المحفوظ. متابعة؟")) return;
  ["favorites", "tasbih", "progress", "quran-bookmark", "settings"].forEach((k) => localStorage.removeItem("sakina:" + k));
  location.reload();
});

/* ---------------- PWA: install, SW, auto-update ---------------- */
let deferredPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault(); deferredPrompt = e;
  $("#install-bar").classList.add("show");
});
$("#btn-install").addEventListener("click", async () => {
  if (!deferredPrompt) { toast("من قائمة المتصفح اختر «إضافة إلى الشاشة الرئيسية»"); return; }
  deferredPrompt.prompt();
  await deferredPrompt.userChoice;
  deferredPrompt = null;
  $("#install-bar").classList.remove("show");
});
$("#btn-install-close").addEventListener("click", () => $("#install-bar").classList.remove("show"));

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).then(() => {
    navigator.serviceWorker.addEventListener("controllerchange", () => location.reload());
  }).catch(() => {});
}
async function checkForUpdate(manual = false) {
  try {
    const res = await fetch("./version.json", { cache: "no-store" });
    const data = await res.json();
    const latest = data.version;
    if (latest) $("#app-version").textContent = "الإصدار " + latest;
    if (!latest || latest === APP_VERSION) {
      if (manual) toast("التطبيق محدَّث — الإصدار " + APP_VERSION);
      return;
    }
    // A newer release exists. Never mark it "done" before the new code
    // actually loads: compare against APP_VERSION (this code's version),
    // so a failed update is retried on the next launch instead of
    // leaving the phone stuck on the old cached shell.
    const tried = sessionStorage.getItem("update-tried");
    if (tried === latest) {
      if (manual) toast("التحديث الجديد سيصل خلال دقائق — أعد فتح التطبيق");
      return;
    }
    sessionStorage.setItem("update-tried", latest);
    toast("يتوفر تحديث جديد — جارٍ تحميل النسخة الجديدة…");
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg) {
      await reg.update();
      // The new worker (if any) activates and takes control; the
      // controllerchange listener above reloads the page with the new shell.
      // If no new worker was found yet (server cache), do NOT reload:
      // the next launch retries instead of looping on the old shell.
      if (!reg.installing && !reg.waiting && manual) {
        toast("التحديث الجديد سيصل خلال دقائق — أعد فتح التطبيق");
      }
    }
  } catch { if (manual) toast("تعذر التحقق من التحديث — تحقق من الاتصال"); }
}

/* ---------------- init ---------------- */
async function init() {
  applyTheme(); applyFontSize();
  $("#set-theme").value = settings.theme;
  $("#set-rem-morning").value = settings.remMorning;
  $("#set-rem-evening").value = settings.remEvening;
  $("#loc-label").textContent = settings.cityName;
  $("#set-city").value = settings.city;
  renderNotifState();
  try {
    await loadData();
    renderCategories();
    renderHome();
    renderDhikrNow();
    renderTasbih();
    checkForUpdate(false);
    setInterval(() => { applyTheme(); renderHome(); }, 60000);
  } catch (err) {
    document.body.innerHTML = `<div style="padding:40px 20px;text-align:center;font-family:sans-serif">
      <h2>تعذر تحميل بيانات الأذكار</h2><p>تحقق من الاتصال وأعد فتح التطبيق.</p></div>`;
  }
}
init();
