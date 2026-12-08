/* Sakina (سكينة) — main app logic. Arabic-only, RTL, offline-first PWA. */
import { PrayerTimes, Coordinates, CalculationMethod, Qibla } from "./adhan/Adhan.js";

const APP_VERSION = "1.5.1";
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
/* a toast must never follow the user to another screen */
const hideToast = () => {
  const t = $("#toast");
  if (!t) return;
  clearTimeout(t._h);
  t.classList.remove("show");
};
const vibrate = (ms) => { try { navigator.vibrate && navigator.vibrate(ms); } catch {} };
const ornate = (s) => s.replace(/\{/g, "﴿").replace(/\}/g, "﴾");

/* ---------------- state ---------------- */
let AZKAR = null, QURAN = null;
const settings = Object.assign(
  { theme: "auto", fontSize: "medium", remMorning: "05:30", remEvening: "16:30", city: "30.0444,31.2357", cityName: "القاهرة، مصر", method: "Egyptian" },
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
  updateThemeBtn();
}
/* header quick toggle: light <-> dark (persisted; overrides "auto") */
const ICON_MOON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;
const ICON_SUN = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>`;
function updateThemeBtn() {
  const b = $("#btn-theme");
  if (!b) return;
  const dark = document.documentElement.dataset.theme === "dark";
  b.innerHTML = dark ? ICON_SUN : ICON_MOON;
  b.setAttribute("aria-label", dark ? "تبديل إلى السمة الفاتحة" : "تبديل إلى السمة الداكنة");
}
$("#btn-theme").addEventListener("click", () => {
  settings.theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  LS.set("settings", settings);
  $("#set-theme").value = settings.theme;
  applyTheme();
  toast(settings.theme === "dark" ? "السمة الداكنة" : "السمة الفاتحة");
});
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
  hideToast(); // never carry a toast onto another screen
  $$(".view").forEach((v) => v.classList.remove("active"));
  const el = $("#view-" + name);
  if (el) el.classList.add("active");
  $$("nav.bottom button").forEach((b) => b.classList.toggle("active", b.dataset.goto === name));
  /* v1.3.1: the mushaf is a full-screen reader — hide the sticky app
     header + bottom nav while it is open, and re-fit the page font to
     the full-screen size (it was calibrated once for the small sheet). */
  document.body.classList.toggle("mushaf-open", name === "mushaf");
  if (name === "mushaf") MUSHAF.fs = null;
  /* v1.3.2: the mushaf opens as a clean printed page — no controls
     visible until the user taps the page. */
  if (typeof hideMushafControls === "function") hideMushafControls();
  /* v1.5.0: leaving the mushaf stops the recitation (the player bar
     lives inside the mushaf view). */
  if (name !== "mushaf" && typeof stopMushafRecitation === "function") stopMushafRecitation();
  window.scrollTo({ top: 0 });
  currentView = name;
  if (push) { try { history.pushState({ view: name }, ""); } catch {} }
  if (name === "quran") { renderSurahList(); updateMushafResume(); }
  if (name === "mushaf") renderMushafPage(MUSHAF.current);
  if (name === "mushaf-stops") renderStops();
  if (name === "mushaf-khatmas") renderKhatmas();
  if (name === "prayer") renderPrayer();
  if (name === "favorites") renderFavorites();
  if (name === "tasbih") renderTasbih();
  if (name === "kunuz") renderKunuz();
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
/* Dua splash on open: shown ONCE ever (localStorage flag), then never again */
function hideDuaSplash() {
  const s = $("#dua-splash");
  if (s) s.classList.add("hidden");
  LS.set("splash:seen", true);
}
$("#dua-splash").addEventListener("click", hideDuaSplash);
if (LS.get("splash:seen", false)) hideDuaSplash();
else setTimeout(hideDuaSplash, 3500);
/* Guard entry so the first Back press fires popstate instead of exiting */
try { history.pushState({ view: "home" }, ""); } catch {}
document.addEventListener("click", (e) => {
  const g = e.target.closest("[data-goto]");
  if (g) {
    /* "الصلاة على النبي" tile: open the tasbih with salawat pre-selected */
    if (g.dataset.dhikr === "salawat") {
      T = getTasbih();
      T.dhikr = "اللَّهُمَّ صَلِّ عَلَى مُحَمَّدٍ";
      T.count = 0; T.cycles = 0;
      saveTasbih(T);
    }
    showView(g.dataset.goto); return;
  }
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
  logActivity(catId, p[catId].length);
}
/* 7-day activity log: { "YYYY-MM-DD": { morning: n, evening: n } } */
function logActivity(catId, doneCount) {
  const a = LS.get("activity", {});
  const d = todayKey();
  a[d] = a[d] || {};
  a[d][catId] = doneCount;
  const cutoff = new Date(Date.now() - 8 * 864e5).toISOString().slice(0, 10);
  for (const k of Object.keys(a)) if (k < cutoff) delete a[k];
  LS.set("activity", a);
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
  renderWeekStrip();
  renderPrayerHero();
}
function renderWeekStrip() {
  const wrap = $("#week-strip");
  if (!wrap) return;
  const a = LS.get("activity", {});
  const p = getProgress();
  const today = todayKey();
  /* seed today (display-only) from the current progress */
  const todayRec = Object.assign({}, a[today] || {});
  for (const id of ["morning", "evening"]) {
    const done = (p[id] || []).length;
    if (done && !todayRec[id]) todayRec[id] = done;
  }
  const totalM = catById("morning").items.length, totalE = catById("evening").items.length;
  const dayFmt = new Intl.DateTimeFormat("ar-EG", { weekday: "narrow" });
  let html = "";
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 864e5);
    const key = d.toISOString().slice(0, 10);
    const rec = i === 0 ? todayRec : (a[key] || {});
    const m = rec.morning || 0, e = rec.evening || 0;
    const cls = (n, tot) => n >= tot ? "done" : n > 0 ? "part" : "";
    html += `<div class="week-day${i === 0 ? " today" : ""}">
      <div class="d">${i === 0 ? "اليوم" : dayFmt.format(d)}</div>
      <div class="dots"><span class="dot ${cls(m, totalM)}" title="أذكار الصباح"></span><span class="dot ${cls(e, totalE)}" title="أذكار المساء"></span></div>
    </div>`;
  }
  wrap.innerHTML = html;
}
function renderPrayerHero() { updateNextPrayerUI(); }

/* Next prayer, done right: adhan.js nextPrayer() returns "none" after
   Isha, so we scan today's prayers and fall back to tomorrow's Fajr.
   v1.3.1: read the plain time properties (pt.fajr …) instead of
   timeForPrayer(), so a mismatch in that helper can never blank the card. */
const PRAYER_NAMES = { fajr: "الفجر", sunrise: "الشروق", dhuhr: "الظهر", asr: "العصر", maghrib: "المغرب", isha: "العشاء" };
const PRAYER_ORDER = ["fajr", "sunrise", "dhuhr", "asr", "maghrib", "isha"];
function getNextPrayer(now = new Date()) {
  const pt = computePrayerTimes(now);
  for (const key of PRAYER_ORDER) {
    const t = pt[key];
    if (t && t > now) return { key, time: t, tomorrow: false };
  }
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const pt2 = computePrayerTimes(tomorrow);
  return { key: "fajr", time: pt2.fajr, tomorrow: true };
}
function fmtCountdown(diff) {
  const h = Math.floor(diff / 36e5), m = Math.floor((diff % 36e5) / 6e4), s = Math.floor((diff % 6e4) / 1e3);
  return String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
}
/* v1.3.1: never fail silently onto "—". Fallback chain: primary
   computation → defaults (Cairo/Egyptian) → last-known value saved in
   localStorage. The old code swallowed the error and kept the dash. */
function updateNextPrayerUI() {
  let res = null;
  try { res = getNextPrayer(new Date()); }
  catch (err) {
    console.warn("next-prayer primary failed:", err);
    const keepCity = settings.city, keepMethod = settings.method;
    try {
      settings.city = "30.0444,31.2357"; settings.method = "Egyptian";
      res = getNextPrayer(new Date());
    } catch (err2) { console.warn("next-prayer fallback failed:", err2); }
    finally { settings.city = keepCity; settings.method = keepMethod; }
  }
  if (res && res.time) {
    try { LS.set("lastNextPrayer", { key: res.key, time: res.time.getTime(), tomorrow: res.tomorrow }); } catch {}
  } else {
    const last = LS.get("lastNextPrayer", null);
    if (last && last.time) {
      const t = new Date(last.time);
      if (t > new Date()) res = { key: last.key, time: t, tomorrow: !!last.tomorrow };
    }
  }
  if (!res || !res.time) return; // nothing trustworthy to show — keep previous text
  const now = new Date();
  const { key, time, tomorrow } = res;
  const diff = Math.max(0, time - now);
  const label = "الصلاة القادمة: " + PRAYER_NAMES[key] + (tomorrow ? " (غدًا)" : "");
  const inTxt = "متبقّي " + (diff >= 36e5 ? Math.floor(diff / 36e5) + " ساعة و " : "") + Math.floor((diff % 36e5) / 6e4) + " دقيقة";
  const hero = $("#hero-prayer");
  if (hero) hero.textContent = label + " " + fmtTime(time);
  const nm = $("#next-prayer-name");
  if (nm) nm.textContent = label;
  const cdEl = $("#next-prayer-countdown");
  if (cdEl) cdEl.textContent = fmtCountdown(diff);
  const inEl = $("#next-prayer-in");
  if (inEl) inEl.textContent = inTxt;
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
/* rotate the "ذكر الآن" card automatically while on Home */
setInterval(() => { if (currentView === "home") renderDhikrNow(); }, 45000);

/* home search box: jump to the categories search */
$("#home-search").addEventListener("focus", () => {
  showView("categories");
  const s = $("#search-input");
  if (s) s.focus();
});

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

/* ---------------- kunuz (كنوز — أحاديث صحيحة في فضل الذكر) ---------------- */
let KUNUZ = null;
async function loadKunuz() {
  if (!KUNUZ) KUNUZ = await (await fetch("./js/data/kunuz.json")).json();
  return KUNUZ;
}
function renderKunuz() {
  loadKunuz().then(() => {
    const wrap = $("#kunuz-list");
    wrap.innerHTML = "";
    for (const k of KUNUZ.items) {
      const d = document.createElement("div");
      d.className = "kunuz-card";
      d.innerHTML = `<div class="dhikr-text">${ornate(k.text)}</div>
        ${k.ref ? `<div class="dhikr-ref">${k.ref}</div>` : ""}
        <div class="dhikr-meta" style="justify-content:center">
          <button class="btn ghost small" data-share-kunuz>مشاركة</button>
        </div>`;
      d.querySelector("[data-share-kunuz]").addEventListener("click", () =>
        shareDhikr({ title: "كنوز" }, { text: k.text }));
      wrap.appendChild(d);
    }
  }).catch(() => {
    $("#kunuz-list").innerHTML = `<div class="empty">تعذر تحميل الكنوز — تحقق من الاتصال.</div>`;
  });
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
const METHOD_NAMES = {
  Egyptian: "الطريقة المصرية",
  MuslimWorldLeague: "رابطة العالم الإسلامي",
  UmmAlQura: "أم القرى",
  Kuwait: "الكويت",
  NorthAmerica: "أمريكا الشمالية",
};
function getCoords() {
  const [lat, lon] = settings.city.split(",").map(Number);
  return { lat, lon };
}
function computePrayerTimes(date = new Date()) {
  const { lat, lon } = getCoords();
  const fn = CalculationMethod[settings.method || "Egyptian"] || CalculationMethod.Egyptian;
  return new PrayerTimes(new Coordinates(lat, lon), date, fn());
}
function renderPrayer() {
  try {
    const pt = computePrayerTimes();
    const { key: nextKey } = getNextPrayer();
    const names = [["الفجر", "fajr"], ["الشروق", "sunrise"], ["الظهر", "dhuhr"], ["العصر", "asr"], ["المغرب", "maghrib"], ["العشاء", "isha"]];
    $("#prayer-city").textContent = "المواقيت حسب: " + settings.cityName + " — " + (METHOD_NAMES[settings.method || "Egyptian"] || "الطريقة المصرية");
    const box = $("#prayer-times"); box.innerHTML = "";
    for (const [ar, key] of names) {
      const row = document.createElement("div");
      row.className = "prayer-row" + (key === nextKey ? " next" : "");
      row.innerHTML = `<b>${ar}</b><span>${fmtTime(pt[key])}</span>`;
      box.appendChild(row);
    }
    const { lat, lon } = getCoords();
    const dir = Math.round(Qibla(new Coordinates(lat, lon)));
    $("#qibla-center").textContent = dir + "°";
    const dist = haversineKm(lat, lon, 21.4225, 39.8262);
    $("#qibla-info").textContent = `اتجاه القبلة ${dir}° من الشمال — المسافة إلى مكة ${Math.round(dist)} كم`;
    window.__qiblaDir = dir;
    updateNextPrayerUI();
  } catch (err) { $("#prayer-times").innerHTML = `<div class="empty">تعذر حساب المواقيت — تحقق من إعدادات الموقع.</div>`; }
}
function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371, dLa = (lat2 - lat1) * Math.PI / 180, dLo = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLa / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
/* live next-prayer countdown, refreshed every second (rolls over to
   tomorrow's Fajr after Isha — see getNextPrayer) */
setInterval(updateNextPrayerUI, 1000);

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
        b.addEventListener("click", () => openMushafForAyah(h.s, h.a));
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
/* city + calculation method: one source of truth, kept in sync between
   the prayer screen and the settings screen */
function setCity(value, name) {
  settings.city = value;
  settings.cityName = name;
  LS.set("settings", settings);
  $("#loc-label").textContent = name;
  syncPrayerControls();
  renderPrayer(); renderHome();
}
function syncPrayerControls() {
  for (const id of ["#prayer-city-select", "#set-city"]) {
    const sel = $(id);
    if (!sel) continue;
    const has = [...sel.options].some((o) => o.value === settings.city);
    sel.value = has ? settings.city : "custom";
  }
  const ms = $("#prayer-method-select");
  if (ms) ms.value = settings.method || "Egyptian";
}
$("#prayer-city-select").addEventListener("change", (e) => {
  if (e.target.value === "custom") { $("#btn-loc").click(); return; }
  setCity(e.target.value, e.target.selectedOptions[0].textContent);
});
$("#prayer-method-select").addEventListener("change", (e) => {
  settings.method = e.target.value;
  LS.set("settings", settings);
  renderPrayer(); renderHome();
});
$("#set-city").addEventListener("change", (e) => {
  if (e.target.value === "custom") { $("#btn-loc").click(); return; }
  setCity(e.target.value, e.target.selectedOptions[0].textContent);
});
$("#btn-check-update").addEventListener("click", () => checkForUpdate(true));
$("#btn-reset-data").addEventListener("click", () => {
  if (!confirm("سيتم مسح المفضلة والتسبيح والتقدم المحفوظ وعلامات التوقف والختمات. متابعة؟")) return;
  ["favorites", "tasbih", "progress", "activity", "quran-bookmark", "settings", "mushaf:stops", "mushaf:khatmas", "mushaf:lastPage", "mushaf:visited", "mushaf:theme", "splash:seen"].forEach((k) => localStorage.removeItem("sakina:" + k));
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
    /* v1.3.1: show the RUNNING code's version (not just the latest on
       the server) — if the phone still runs old code, the user can see
       it here instead of wondering why a fix "didn't work". */
    if (latest) $("#app-version").textContent = "الإصدار " + APP_VERSION + (latest !== APP_VERSION ? " — الأحدث " + latest : "");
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
      /* v1.3.1: if a new worker is already waiting, activate it now —
         the old code only reloaded when the worker installed during
         this same update() call, so a waiting worker could sit idle
         while the phone kept running old code. */
      if (reg.waiting) reg.waiting.postMessage({ type: "SKIP_WAITING" });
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
/* v1.3.1: re-check whenever the app comes back to the foreground, so a
   release published while the app sat open still reaches the phone. */
document.addEventListener("visibilitychange", () => { if (!document.hidden) checkForUpdate(false); });

/* ---------------- printed mushaf (v1.2.0) ----------------
   Pages follow the printed Madani mushaf exactly: layout JSONs from
   zonetecde/mushaf-layout, glyphs from the QCF V4 COLRv1 color font
   (tajweed colors, one font file per page; OT-SVG fallback for
   Firefox). Quran text is rendered verbatim from the dataset's qpcV2
   glyphs — never edited, reordered or truncated.
   Fixed-size layout: ONE global font-size, calibrated to the widest
   line of all 604 pages (index.maxLineW) and to the sheet height, so
   the page container never changes size between pages. Short pages
   leave empty space below, like the printed mushaf. A runtime safety
   net re-measures after render and shrinks the font if a line or the
   sheet ever overflows.
   v1.3.2: TRUE fullscreen printed page — no topbar, no nav buttons,
   no frame; the sheet fills 100dvh and the font is calibrated per
   page (v1.3.1), then the line-height is STRETCHED (up to 3.0em) so
   the lines spread across the full screen height, like the rival app.
   A tap on the page shows a floating control bar (back / jump / stop
   / page color); it hides itself after 4s. The navigation hint toast
   is deleted entirely — it used to cover the middle of the page.
   v1.3.3: the v1.3.2 stretch NEVER RAN — mushafFitHeight measured the
   content height with scrollHeight, which never drops below
   clientHeight, so availH/contentH was always 1 and --mlh stayed at
   2.0em; on Samer's phone the 15 lines sat in the top ~55% with the
   bottom empty (measured on his screenshot: pitch 63px vs the rival's
   91px). The fit now measures the real content height (first child's
   top to last child's bottom) and stretches up to 4.0em — verified by
   font-metric math (the index `w` equals the widest line's true
   advance sum in the QCF font) and by simulation: page 5 on his phone
   fills 99% at fs 20.2px / lh 2.67 (pitch 53.9px, rival: ~52px). The
   safety net also no longer shrinks the font by a forced 3% on 1px
   rounding noise.
   v1.3.5: Samer asked for a BIGGER font and for the swipe to feel like
   flipping an Arabic book. The font is now ~18% BIGGER than the QCF
   width-fit max (MUSHAF_BOOST) and the lines are squeezed horizontally
   by a UNIFORM scaleX (--msx) on #mushaf-lines, so every line still
   fills the width exactly and the glyph shapes stay consistent; the
   tajweed colors and the QCF font are untouched. The fit correction is
   squeeze-aware: it compares the SQUEEZED (visual) width, never the
   raw scrollWidth, or it would shrink the font straight back to the
   width-fit. Swipe is REVERSED: swipe right (finger left→right) = next
   page, swipe left = previous page — like lifting the left page of an
   Arabic book. Edge taps already matched that mapping (left edge =
   next, right edge = previous) and are unchanged.
   v1.3.6: the v1.3.5 container squeeze BROKE the page on Samer's phone
   (page 5: a centered narrower column with empty margins on BOTH
   sides, and the ends of lines clipped). Two causes in one mechanism:
   (1) `.mushaf-line { overflow: hidden }` clipped each line's text at
   the box edge BEFORE the transform — at the boosted font the widest
   line is ~18% wider than the box, so its left end (the RTL overflow
   side) was cut off; (2) the container scaleX(0.847) about center then
   shrank EVERYTHING — including lines justification had already
   stretched to fill the box — to 85% of the width, centered. The
   squeeze is now PER LINE (mushafFitWidth): each line's own scaleX
   from its measured scrollWidth, origin at the RIGHT edge (the RTL
   anchor), so every line spans the full width exactly and nothing is
   clipped. The v1.3.5 swipe direction (right = next page) is
   unchanged. */
const MUSHAF_PAGE_URL = (n) => `https://raw.githubusercontent.com/zonetecde/mushaf-layout/refs/heads/main/mushaf/page-${String(n).padStart(3, "0")}.json`;
const MUSHAF_PAGE_URL_FALLBACK = (n) => `https://cdn.jsdelivr.net/gh/zonetecde/mushaf-layout@main/mushaf/page-${String(n).padStart(3, "0")}.json`;
const MUSHAF_FONT_URL = (n, svg) => svg
  ? `https://verses.quran.foundation/fonts/quran/hafs/v4/ot-svg/light/woff2/p${n}.woff2`
  : `https://verses.quran.foundation/fonts/quran/hafs/v4/colrv1/woff2/p${n}.woff2`;
const MUSHAF_UTHMANI_URL = "https://verses.quran.foundation/fonts/quran/hafs/uthmanic_hafs/UthmanicHafs1Ver18.woff2";
const MUSHAF_BASMALA = "بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ";
const MUSHAF_LH = 2; // MINIMUM line-height (em) — QCF V4 ink spans ~2em; do not go lower. v1.3.3 stretches it up to 4.0em (see mushafFitHeight) so the page fills the screen height; the widest pages need ~3.4em on a tall phone.
const MUSHAF_MAX_LH = 4.0;
const MUSHAF_BOOST = 1.18; // v1.3.5: font boost over the QCF width-fit max — the user asked for bigger glyphs and accepts the squeeze (per line since v1.3.6, see mushafFitWidth). ~23-24px on his phone instead of ~20px.
const MUSHAF_MIN_SX = 0.8; // v1.3.5: never squeeze the lines narrower than this (never distort the letters more than ~20%).
const MUSHAF_MAX_BOOST = 1.25; // v1.3.5: hard cap on the font vs the width-fit, even when a page has slack.
const MUSHAF = {
  index: null, indexPromise: null,
  pages: {}, fonts: {}, current: LS.get("mushaf:lastPage", 1),
  fs: null, // font-size in px, calibrated per page (see mushafCalibrateFs)
  fsW: null, // the true QCF width-fit font for this page (no boost)
  uthmaniLoaded: false, uthmaniPromise: null,
};

async function loadMushafIndex() {
  if (MUSHAF.index) return MUSHAF.index;
  if (!MUSHAF.indexPromise) {
    MUSHAF.indexPromise = fetch("./js/data/mushaf-index.json").then((r) => {
      if (!r.ok) throw new Error("index " + r.status);
      return r.json();
    }).then((d) => { MUSHAF.index = d; return d; });
  }
  return MUSHAF.indexPromise;
}
async function loadMushafPageData(n) {
  if (MUSHAF.pages[n]) return MUSHAF.pages[n];
  let res = null;
  try { res = await fetch(MUSHAF_PAGE_URL(n)); } catch { res = null; }
  if (!res || !res.ok) {
    try { res = await fetch(MUSHAF_PAGE_URL_FALLBACK(n)); } catch { res = null; }
  }
  if (!res || !res.ok) throw new Error("page " + n + " unavailable");
  const data = await res.json();
  MUSHAF.pages[n] = data;
  return data;
}
const isFirefox = () => /firefox/i.test(navigator.userAgent || "");
async function loadMushafFont(n) {
  if (MUSHAF.fonts[n]) return MUSHAF.fonts[n];
  const fam = "QCF-P" + n;
  const p = (async () => {
    const tries = isFirefox() ? [true, false] : [false, true];
    for (const svg of tries) {
      try {
        const ff = new FontFace(fam, `url(${MUSHAF_FONT_URL(n, svg)})`, { display: "swap" });
        await ff.load();
        document.fonts.add(ff);
        return fam;
      } catch { /* try the other format */ }
    }
    throw new Error("font " + n + " unavailable");
  })();
  MUSHAF.fonts[n] = p;
  return p;
}
async function loadUthmaniFont() {
  if (MUSHAF.uthmaniLoaded) return;
  if (!MUSHAF.uthmaniPromise) {
    MUSHAF.uthmaniPromise = (async () => {
      try {
        const ff = new FontFace("UthmanicHafs", `url(${MUSHAF_UTHMANI_URL})`, { display: "swap" });
        await ff.load();
        document.fonts.add(ff);
        MUSHAF.uthmaniLoaded = true;
      } catch { /* fallback spans fall back to Amiri */ }
    })();
  }
  return MUSHAF.uthmaniPromise;
}
/* ayah -> mushaf page (binary search over the index ranges) */
function mushafPageOfAyah(s, a) {
  const idx = MUSHAF.index && MUSHAF.index.index;
  if (!idx) return null;
  const t = s * 1000 + a;
  let lo = 0, hi = idx.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const e = idx[mid];
    const f = e.f[0] * 1000 + e.f[1], l = e.l[0] * 1000 + e.l[1];
    if (t < f) hi = mid - 1;
    else if (t > l) lo = mid + 1;
    else return e.p;
  }
  return null;
}
/* one font-size per page: width-fit vs THIS page's own widest line
   (idx `w`), and height-fit vs 15 lines in the sheet.
   v1.3.1: width-fit against this page's own widest line (idx `w`),
   not the single widest line of all 604 pages — the global max made
   the font ~40% smaller than the page needs, so the page looked small
   and never filled the screen. The shrink safety net still guards
   pages with longer lines.
   v1.3.2: recalibrated on EVERY page render (attempt 0), not once per
   session, so each page is as large as its own lines allow.
   v1.3.5: the font is MUSHAF_BOOST (~18%) BIGGER than the width-fit
   and the lines were squeezed back to the width by a UNIFORM scaleX
   (--msx) on #mushaf-lines.
   v1.3.6: the v1.3.5 container squeeze BROKE the page (Samer's
   screenshot, page 5: a centered narrower column with empty margins
   on both sides, and the ends of lines clipped). `.mushaf-line {
   overflow: hidden }` clipped each line's text at the box edge before
   the transform, and the container scaleX(0.847) about center then
   shrank every line — including ones justification had already
   stretched to fill the box — to 85% of the width, centered. The
   squeeze is now PER LINE (mushafFitWidth): each line gets its own
   scaleX from its measured scrollWidth, origin at the RIGHT edge (the
   RTL anchor), so every line spans the full width exactly and nothing
   is ever clipped. The squeeze is horizontal only: diacritics keep
   their vertical positions and their relative positions to their base
   letters, so nothing collides; the floor (MUSHAF_MIN_SX) caps the
   distortion at ~20%. */
function applyMushafFont() {
  const linesEl = $("#mushaf-lines");
  linesEl.style.setProperty("--mfs", MUSHAF.fs + "px");
}
/* the horizontal squeeze for ONE line: 1 when the line already fits
   (a justified line fills the box by itself, so its scrollWidth ==
   clientWidth), smaller when its natural width overflows the box.
   Floored at MUSHAF_MIN_SX — below that the font itself must shrink
   (see the correction pass in renderMushafPage). */
function mushafLineSx(el, clientW) {
  return Math.max(MUSHAF_MIN_SX, Math.min(1, clientW / Math.max(1, el.scrollWidth)));
}
/* v1.3.6: shrink each overflowing line back into the box with its own
   scaleX, origin at the RIGHT edge (the RTL anchor — the text starts
   at the right and overflows to the left, so scaling about the right
   edge pulls the left end in exactly to the box edge). Lines that fit
   get no transform. Runs AFTER the just/short classification, because
   justification changes scrollWidth (a justified line reports
   scrollWidth == clientWidth and needs no squeeze). Idempotent:
   transforms never change scrollWidth, so re-running it is a no-op.
   The lines must NOT have overflow:hidden (see the CSS) — it would
   clip the text before the scale can pull it back in. */
function mushafFitWidth() {
  const linesEl = $("#mushaf-lines");
  const clientW = linesEl.clientWidth;
  if (!clientW) return;
  $$(".mushaf-line", linesEl).forEach((el) => {
    const sx = mushafLineSx(el, clientW);
    if (sx < 0.999) {
      el.style.transform = `scaleX(${sx.toFixed(3)})`;
      el.style.transformOrigin = "right center";
    } else {
      el.style.transform = "";
      el.style.transformOrigin = "";
    }
  });
}
function mushafCalibrateFs() {
  const linesEl = $("#mushaf-lines");
  const sheet = $("#mushaf-sheet");
  const idx = MUSHAF.index;
  const textW = Math.max(120, linesEl.clientWidth);
  const entry = (idx.index && idx.index[MUSHAF.current - 1]) || null;
  const pageW = (entry && entry.w) || idx.maxLineW;
  const fsW = (textW * idx.upem) / pageW;
  const headH = $(".mushaf-head").offsetHeight || 30;
  const footH = $(".mushaf-foot").offsetHeight || 50;
  const availH = Math.max(120, sheet.clientHeight - headH - footH - 18);
  const fsH = availH / (15 * MUSHAF_LH);
  MUSHAF.fsW = fsW;
  MUSHAF.fs = Math.max(9, Math.min(fsW * MUSHAF_BOOST, fsH));
  applyMushafFont();
  return MUSHAF.fs;
}
/* v1.3.3: stretch the line-height so the rendered lines spread across
   the full sheet height (the rival app's printed page fills the whole
   screen). The content height is measured from the first child's top
   to the last child's bottom — NEVER from scrollHeight: scrollHeight
   never drops below clientHeight, so the v1.3.2 ratio
   availH/scrollHeight was always 1 and the stretch never happened
   (Samer's screenshot: 15 lines in the top ~55%, bottom empty).
   Fixed-height children (surah head, basmala) are subtracted so the
   stretch applies only to the verse lines. Target is 99% of the
   available height so the safety net below never fights the fit.
   Short pages clamp at MUSHAF_MAX_LH and keep some empty space at the
   bottom, like the printed mushaf. */
function mushafFitHeight() {
  const linesEl = $("#mushaf-lines");
  const lines = $$(".mushaf-line", linesEl);
  if (!lines.length || !MUSHAF.fs) return;
  const availH = linesEl.clientHeight;
  if (!availH) return;
  const first = linesEl.firstElementChild, last = linesEl.lastElementChild;
  if (!first || !last) return;
  const contentH = last.getBoundingClientRect().bottom - first.getBoundingClientRect().top;
  if (!contentH) return;
  const cur = parseFloat(getComputedStyle(linesEl).getPropertyValue("--mlh")) || MUSHAF_LH;
  const fixedH = Math.max(0, contentH - lines.length * MUSHAF.fs * cur);
  const target = (availH * 0.99 - fixedH) / (lines.length * MUSHAF.fs);
  const lh = Math.max(MUSHAF_LH, Math.min(MUSHAF_MAX_LH, target));
  linesEl.style.setProperty("--mlh", lh.toFixed(2));
}
async function renderMushafPage(n, attempt = 0) {
  n = Math.max(1, Math.min(604, n | 0));
  /* v1.5.0: a REAL page change stops the recitation — a resize re-render
     of the same page does not (the audio is independent of the render). */
  if (typeof stopMushafRecitation === "function" && MUSHAF.current !== n) stopMushafRecitation();
  const linesEl = $("#mushaf-lines");
  const sheet = $("#mushaf-sheet");
  MUSHAF.current = n;
  linesEl.innerHTML = `<div class="mushaf-loading">جارٍ تحميل الصفحة ${n.toLocaleString("ar-EG")}…</div>`;
  $("#mushaf-page-no").textContent = "—";
  $("#mushaf-head-surah").textContent = "—";
  $("#mushaf-head-juz").textContent = "—";
  try {
    const [idx, data] = await Promise.all([loadMushafIndex(), loadMushafPageData(n)]);
    await loadMushafFont(n);
    const entry = idx.index[n - 1];
    const fb = (idx.fb && idx.fb[String(n)]) || [];
    const fbSet = new Set(fb.map(([ln, wi]) => ln + ":" + wi));
    if (fb.length) await loadUthmaniFont();
    await loadQuran();
    const surahNames = [...new Set(entry.s.map((sn) => QURAN.surahs[sn - 1].name))];
    $("#mushaf-head-surah").textContent = surahNames.length === 1 ? "سورة " + surahNames[0] : "سور: " + surahNames.join("، ");
    const hizb = entry.q ? Math.ceil(entry.q / 4) : null;
    $("#mushaf-head-juz").textContent = "الجزء " + entry.j.toLocaleString("ar-EG") + (hizb ? "، ربع الحزب " + hizb.toLocaleString("ar-EG") : "");
    const fam = "QCF-P" + n;
    let html = "";
    data.lines.forEach((line, li) => {
      if (line.type === "surah-header") {
        // the surah that starts here: the next line with a verse range
        let sn = entry.s[0];
        for (let k = li + 1; k < data.lines.length; k++) {
          const vr = data.lines[k].verseRange;
          if (vr) { sn = parseInt(vr.split(":")[0], 10); break; }
        }
        const name = QURAN.surahs[sn - 1] ? QURAN.surahs[sn - 1].name : "";
        html += `<div class="mushaf-surah-head">سورة ${name}</div>`;
      } else if (line.type === "basmala") {
        html += `<div class="mushaf-basmala">${MUSHAF_BASMALA}</div>`;
      } else {
        const words = line.words || [];
        const parts = words.map((w, wi) => {
          const g = w.qpcV2 || "";
          return fbSet.has(line.line + ":" + wi) ? `<span class="fb">${w.word || g}</span>` : g;
        });
        html += `<div class="mushaf-line" style="font-family:'${fam}'">${parts.join(" ")}</div>`;
      }
    });
    linesEl.innerHTML = html;
    /* v1.3.2: calibrate the font for THIS page on every render, then
       stretch the line-height so the page fills the screen height. */
    if (attempt === 0) mushafCalibrateFs();
    else applyMushafFont(); // re-apply --mfs (the element keeps its style, but be explicit)
    mushafFitHeight();
    // justify long lines, center short ones (measured without justification)
    $$(".mushaf-line", linesEl).forEach((el) => {
      el.classList.add(el.scrollWidth >= el.clientWidth * 0.72 ? "just" : "short");
    });
    // v1.3.6: per-line horizontal squeeze — every line spans the full
    // width exactly, nothing clipped (see mushafFitWidth).
    mushafFitWidth();
    // v1.3.4: two-sided fit correction. Measured on Samer's phone the
    // font ran ~12% BELOW its own width-fit (the widest line spanned
    // only ~81% of the screen while the rival's spans ~91%): the old
    // net could only ever SHRINK the font, so any shrink — e.g. from a
    // transient vertical overflow, which then shrank the font instead
    // of the line-height — was permanent and the glyphs stayed small.
    // Now the net measures the real rendered widths and corrects BOTH
    // ways: grow the font when the widest line is narrower than the
    // sheet, shrink it when a line overflows. A vertical overflow is
    // fixed by tightening the line-height (the stretch variable),
    // never by shrinking the font — except as a last resort when --mlh
    // is already at its 2.0 minimum. Max 4 correction passes.
    // v1.3.6: the correction is PER-LINE-SQUEEZE-AWARE. The font is
    // deliberately ~18% bigger than the width-fit and each overflowing
    // line is squeezed by its OWN scaleX (see mushafFitWidth), so the
    // raw scrollWidth of the widest line is ~18% WIDER than the sheet
    // — comparing it directly against clientW would shrink the font
    // straight back to the width-fit. Compare the SQUEEZED (visual)
    // width instead: visualW = scrollWidth * that line's own scale.
    requestAnimationFrame(() => {
      if (MUSHAF.current !== n) return; // user already flipped to another page
      if (attempt >= 4) return;
      const lines = $$(".mushaf-line", linesEl);
      if (!lines.length || !MUSHAF.fs) return;
      const clientW = linesEl.clientWidth;
      if (!clientW) return;
      const visualW = Math.max(...lines.map((el) => el.scrollWidth * mushafLineSx(el, clientW)));
      const vOverflow = sheet.scrollHeight > sheet.clientHeight + 2 ||
        linesEl.scrollHeight > linesEl.clientHeight + 2;
      if (visualW > clientW + 2) {
        // a line still overflows even at the floor squeeze (0.8) — the
        // index `w` under-measured it (e.g. an UthmanicHafs fallback
        // span): shrink the font as a last resort.
        MUSHAF.fs = Math.max(9, MUSHAF.fs * 0.98);
        renderMushafPage(n, attempt + 1);
      } else if (vOverflow) {
        // too tall: tighten the line-height, not the font
        const curLh = parseFloat(getComputedStyle(linesEl).getPropertyValue("--mlh")) || MUSHAF_LH;
        if (curLh > MUSHAF_LH + 0.05) {
          const ratio = Math.max(
            linesEl.clientHeight / Math.max(1, linesEl.scrollHeight),
            sheet.clientHeight / Math.max(1, sheet.scrollHeight));
          linesEl.style.setProperty("--mlh", Math.max(MUSHAF_LH, curLh * ratio).toFixed(2));
        } else {
          MUSHAF.fs = Math.max(9, MUSHAF.fs * 0.98);
          renderMushafPage(n, attempt + 1);
        }
      } else if (visualW < clientW * 0.97) {
        // slack: no line overflows — the widest line is narrower than
        // the index predicted. Grow the font (glyphs bigger), capped at
        // 1.25x the width-fit. (There is no container squeeze to relax
        // anymore — per-line scales are recomputed fresh on every
        // render, so slack can only mean "grow the font".)
        const grow = Math.min(1.1, clientW / Math.max(1, visualW));
        if (MUSHAF.fs * grow <= (MUSHAF.fsW || MUSHAF.fs) * MUSHAF_MAX_BOOST) {
          MUSHAF.fs = MUSHAF.fs * grow;
          renderMushafPage(n, attempt + 1);
        }
      }
    });
    $("#mushaf-page-no").textContent = n.toLocaleString("ar-EG");
    updateMushafStopBtn();
    LS.set("mushaf:lastPage", n);
    updateMushafResume();
  } catch (err) {
    linesEl.innerHTML = `<div class="mushaf-error">تعذّر تحميل الصفحة ${n.toLocaleString("ar-EG")}<br>تحقق من الاتصال — الصفحات تُحفظ على جهازك بعد أول عرض لها.<br><button class="btn gold sm" id="mushaf-retry">إعادة المحاولة</button></div>`;
    const rb = $("#mushaf-retry");
    if (rb) rb.addEventListener("click", () => renderMushafPage(n));
  }
}
function openMushaf(page) {
  LS.set("mushaf:visited", true);
  MUSHAF.current = page || LS.get("mushaf:lastPage", 1) || 1;
  showView("mushaf");
  /* v1.3.2: NO hint toast — the old toast covered the middle of the
     page on every first open. The page opens clean; a tap shows the
     controls, and swiping turns pages. */
}
async function openMushafForAyah(s, a) {
  try {
    await loadMushafIndex();
    const p = mushafPageOfAyah(s, a);
    if (p) { openMushaf(p); return; }
  } catch {}
  openSurah(s, a); // fallback: the surah reader
}
/* v1.3.2: floating control bar — shown by a tap on the page, hides
   itself after 4s, and hides on every page flip. The stop button shows
   a filled state when the current page already has a stop (the old
   ribbon on the page is gone — the page stays pure print). */
let mushafControlsTimer = null;
function showMushafControls() {
  const bar = $("#mushaf-controls");
  if (!bar) return;
  bar.classList.add("show");
  clearTimeout(mushafControlsTimer);
  // v1.5.1: never auto-hide while the jump panel is open — the 4s timer
  // used to close the panel mid-typing, so "الانتقال" looked broken
  // (same bug the tafsir sheet already had fixed in v1.4.0).
  const p = $("#mushaf-jump-panel");
  if (p && !p.classList.contains("hidden")) return;
  mushafControlsTimer = setTimeout(hideMushafControls, 4000);
}
function hideMushafControls() {
  const bar = $("#mushaf-controls");
  if (bar) bar.classList.remove("show");
  const p = $("#mushaf-jump-panel");
  if (p) p.classList.add("hidden");
  closeMushafTafsir(); // v1.4.0: a page flip / view change also closes the tafsir sheet
  clearTimeout(mushafControlsTimer);
}
function toggleMushafControls() {
  const bar = $("#mushaf-controls");
  if (!bar) return;
  if (bar.classList.contains("show")) hideMushafControls();
  else showMushafControls();
}
function updateMushafStopBtn() {
  const b = $("#mushaf-add-stop");
  if (!b) return;
  b.classList.toggle("active", getStops().some((st) => st.page === MUSHAF.current));
}
/* swipe (Arabic book: swipe RIGHT = next page, swipe LEFT = previous)
   + edge tap zones + tap-to-show controls.
   v1.3.1: the old handlers lived on the small sheet only, so a swipe
   landing on the empty area around it did nothing — the main reason
   swipe "didn't work" on the phone. Now the gestures live on the whole
   mushaf view, with pointer (mouse-drag) support, a non-passive
   touchmove that claims horizontal swipes, and looser tolerances.
   v1.3.2: a tap in the middle of the page toggles the floating control
   bar instead of doing nothing; edge taps still turn pages.
   v1.3.5: swipe REVERSED to feel like flipping an Arabic book: the
   finger lifts the left page and pulls it to the right, so a rightward
   swipe (dx > 0) turns to the NEXT page and a leftward swipe turns to
   the PREVIOUS page. The edge taps already matched that mapping —
   left edge = next (the next page sits on the left in an Arabic book),
   right edge = previous — so they are UNCHANGED; swipe and taps now
   agree with each other. */
function mushafFlip(dir) {
  const now = Date.now();
  if (now - (mushafFlip._last || 0) < 500) return; // one flip per gesture
  mushafFlip._last = now;
  hideMushafControls(); // the new page opens clean, like the printed mushaf
  renderMushafPage(MUSHAF.current + dir);
}
(function initMushafGestures() {
  const view = $("#view-mushaf");
  const sheet = $("#mushaf-sheet");
  let sx = 0, sy = 0, tracking = false, claimed = false;
  const interactive = (t) => t && t.closest && t.closest("button, input, select, textarea, .mushaf-jump-panel, .mushaf-tafsir-panel, .mushaf-controls, .mushaf-player");
  view.addEventListener("touchstart", (e) => {
    if (interactive(e.target)) { tracking = false; return; }
    const t = e.changedTouches[0];
    sx = t.clientX; sy = t.clientY; tracking = true; claimed = false;
  }, { passive: true });
  view.addEventListener("touchmove", (e) => {
    if (!tracking) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - sx, dy = t.clientY - sy;
    if (!claimed && Math.abs(dx) > 24 && Math.abs(dx) > Math.abs(dy)) { claimed = true; }
    if (claimed) e.preventDefault(); // claim the horizontal swipe: no scroll/selection
  }, { passive: false });
  view.addEventListener("touchend", (e) => {
    if (!tracking) return;
    tracking = false;
    const t = e.changedTouches[0];
    const dx = t.clientX - sx, dy = t.clientY - sy;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
      mushafFlip(dx > 0 ? 1 : -1); // v1.3.5: swipe RIGHT = next page (Arabic book), swipe LEFT = previous
    }
  }, { passive: true });
  /* mouse drag (desktop): same gesture, no text selection */
  let mx = 0, my = 0, mDown = false;
  sheet.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || interactive(e.target)) return;
    mx = e.clientX; my = e.clientY; mDown = true;
  });
  sheet.addEventListener("pointerup", (e) => {
    if (!mDown) return;
    mDown = false;
    const dx = e.clientX - mx, dy = e.clientY - my;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) mushafFlip(dx > 0 ? 1 : -1); // v1.3.5: drag RIGHT = next page
  });
  sheet.addEventListener("pointercancel", () => { mDown = false; });
  view.addEventListener("click", (e) => {
    if (Date.now() - (mushafFlip._last || 0) < 500) return; // ignore the synthetic click after a swipe
    if (e.target.closest(".mushaf-jump-panel, .mushaf-tafsir-panel, .mushaf-controls, .mushaf-player, button, input, select")) return;
    const r = sheet.getBoundingClientRect();
    const x = e.clientX - r.left;
    if (x < 0 || x > r.width) return; // outside the page — not a tap on it
    if (x < r.width * 0.2) mushafFlip(1);       // left edge = next (the next page sits on the left in an Arabic book; unchanged in v1.3.5 — already matched the reversed swipe)
    else if (x > r.width * 0.8) mushafFlip(-1);  // right edge = previous
    else toggleMushafControls(); // middle tap = show/hide the control bar
  });
})();
$("#mushaf-back").addEventListener("click", () => showView("quran"));
/* page-color cycle (paper → sepia → dark), kept in sync with the chips
   in the jump panel through applyMushafTheme() */
$("#mushaf-theme-cycle").addEventListener("click", () => {
  const order = ["paper", "sepia", "dark"];
  const cur = LS.get("mushaf:theme", "paper");
  LS.set("mushaf:theme", order[(order.indexOf(cur) + 1) % order.length]);
  applyMushafTheme();
  showMushafControls(); // keep the bar visible, restart the auto-hide timer
});
/* mushaf paper theme (light paper / sepia / dark) — persisted */
function applyMushafTheme() {
  const t = LS.get("mushaf:theme", "paper");
  document.documentElement.dataset.mushaf = t;
  $$("#mushaf-theme-pick .chip").forEach((b) => b.classList.toggle("active", b.dataset.mt === t));
}
$$("#mushaf-theme-pick .chip").forEach((b) => b.addEventListener("click", () => {
  LS.set("mushaf:theme", b.dataset.mt);
  applyMushafTheme();
}));
$("#mushaf-title-btn").addEventListener("click", () => {
  const p = $("#mushaf-jump-panel");
  closeMushafTafsir(); // v1.4.0: jump panel and tafsir sheet are mutually exclusive
  p.classList.toggle("hidden");
  if (!p.classList.contains("hidden")) {
    populateMushafJump();
    showMushafControls(); // keeps the bar visible; the timer is suppressed while the panel is open (see showMushafControls)
    clearTimeout(mushafControlsTimer); // v1.5.1: stay open while typing — no 4s auto-hide (same fix as the tafsir sheet)
    const pg = $("#mushaf-jump-page");
    if (pg) { pg.focus(); pg.select(); }
  } else {
    showMushafControls(); // panel closed: re-arm the 4s auto-hide
  }
});
/* v1.4.0: Tafsir al-Muyassar for the current mushaf page.
   Data: js/data/tafsir-muyassar.json — trimmed from
   api.alquran.cloud/v1/quran/ar.muyassar to a bare [surah][ayah]
   array of tafsir strings (114 surahs, 6236 ayahs, ~2.4 MB).
   Lazy-loaded on first open (NOT in the SW precache); the SW
   runtime-caches it cache-first after that, so it works offline
   after the first use. Text is used verbatim, never paraphrased. */
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let TAFSIR = null, TAFSIR_PROMISE = null;
async function loadTafsir() {
  if (TAFSIR) return TAFSIR;
  if (!TAFSIR_PROMISE) {
    TAFSIR_PROMISE = (async () => {
      const res = await fetch("./js/data/tafsir-muyassar.json");
      if (!res.ok) throw new Error("tafsir unavailable");
      TAFSIR = await res.json();
      return TAFSIR;
    })().catch((e) => { TAFSIR_PROMISE = null; throw e; });
  }
  return TAFSIR_PROMISE;
}
/* Ayahs on the current page: expand the index entry's first/last ayah,
   unioned with the verseRanges of the loaded page lines (the same set
   in practice — the entry is built from those ranges). */
function mushafPageAyahs() {
  const out = new Map();
  const add = (s, a) => { if (s >= 1 && s <= 114 && a >= 1) out.set(s + ":" + a, { s, a }); };
  const expand = (s1, a1, s2, a2) => {
    if (!QURAN) return;
    let s = s1, a = a1;
    for (let guard = 0; guard < 300 && (s < s2 || (s === s2 && a <= a2)); guard++) {
      add(s, a);
      a++;
      const len = QURAN.surahs[s - 1] ? QURAN.surahs[s - 1].ayahs.length : 0;
      if (a > len) { s++; a = 1; }
    }
  };
  const idx = MUSHAF.index && MUSHAF.index.index;
  const entry = idx && idx[MUSHAF.current - 1];
  if (entry && entry.f && entry.l) expand(entry.f[0], entry.f[1], entry.l[0], entry.l[1]);
  const data = MUSHAF.pages && MUSHAF.pages[MUSHAF.current];
  if (data && data.lines) {
    for (const ln of data.lines) {
      if (!ln.verseRange) continue;
      const m = String(ln.verseRange).match(/^(\d+):(\d+)(?:-(\d+):(\d+))?$/);
      if (!m) continue;
      const s1 = +m[1], a1 = +m[2], s2 = m[3] ? +m[3] : s1, a2 = m[4] ? +m[4] : a1;
      expand(s1, a1, s2, a2);
    }
  }
  return [...out.values()].sort((x, y) => (x.s - y.s) || (x.a - y.a));
}
function closeMushafTafsir() {
  const p = $("#mushaf-tafsir-panel");
  if (p) p.classList.add("hidden");
}
async function openMushafTafsir() {
  const panel = $("#mushaf-tafsir-panel");
  const body = $("#mushaf-tafsir-body");
  const title = $("#mushaf-tafsir-title");
  if (!panel || !body) return;
  clearTimeout(mushafControlsTimer); // stay open while reading — no 4s auto-hide
  $("#mushaf-jump-panel").classList.add("hidden");
  title.textContent = "تفسير الصفحة " + MUSHAF.current.toLocaleString("ar-EG");
  panel.classList.remove("hidden");
  body.innerHTML = `<div class="mushaf-tafsir-loading">جارٍ تحميل التفسير…</div>`;
  try {
    const [tafsir] = await Promise.all([loadTafsir(), loadQuran()]);
    const ayahs = mushafPageAyahs();
    if (!ayahs.length) throw new Error("no ayahs on page");
    body.innerHTML = ayahs.map(({ s, a }) => {
      const name = QURAN.surahs[s - 1] ? QURAN.surahs[s - 1].name : "";
      const txt = (tafsir[s - 1] && tafsir[s - 1][a - 1]) || "";
      return `<div class="tafsir-item"><h4>سورة ${escapeHtml(name)} — آية ${a.toLocaleString("ar-EG")}</h4><p>${escapeHtml(txt)}</p></div>`;
    }).join("");
  } catch (e) {
    body.innerHTML = `<div class="mushaf-tafsir-error">تعذّر تحميل التفسير.<br>التفسير يحتاج إلى إنترنت عند أول استخدام، وبعدها يعمل دون اتصال.<br><button class="btn gold sm" id="mushaf-tafsir-retry">إعادة المحاولة</button></div>`;
    const r = $("#mushaf-tafsir-retry");
    if (r) r.addEventListener("click", () => openMushafTafsir());
  }
}
$("#mushaf-tafsir-btn").addEventListener("click", () => {
  const panel = $("#mushaf-tafsir-panel");
  if (panel && !panel.classList.contains("hidden")) { closeMushafTafsir(); showMushafControls(); }
  else openMushafTafsir();
});
$("#mushaf-tafsir-close").addEventListener("click", () => { closeMushafTafsir(); showMushafControls(); });
/* v1.5.0: RECIT-START — ayah-by-ayah recitation (Mishary Alafasy) for
   the current mushaf page. Audio: cdn.islamic.network 128kbps, one MP3
   per GLOBAL ayah number (1–6236); fallbacks: EveryAyah
   Alafasy_128kbps (SSSAAA.mp3), then islamic.network 64kbps. One Audio
   element plays while the next ayah preloads in a second element, so
   playback is gapless. Played ayahs are runtime-cached by the SW (see
   sw.js) and work offline afterwards — never precached: the full Quran
   at 128kbps is 700+ MB. No per-word highlighting: mushaf words are
   bare glyphs, not spans. Playback stops on page flip, on leaving the
   mushaf view, or on stop — never autoplays on page open. */
const RECIT_URL_128 = (n) => `https://cdn.islamic.network/quran/audio/128/ar.alafasy/${n}.mp3`;
const RECIT_URL_64 = (n) => `https://cdn.islamic.network/quran/audio/64/ar.alafasy/${n}.mp3`;
const RECIT_URL_EVERYAYAH = (s, a) => `https://everyayah.com/data/Alafasy_128kbps/${String(s).padStart(3, "0")}${String(a).padStart(3, "0")}.mp3`;
const RECIT_LOAD_TIMEOUT = 15000; // ms per URL attempt
/* Global ayah number (1–6236) from surah/ayah, via the surah ayah
   counts in quran.json — no hardcoded table. */
let RECIT_PREFIX = null; // RECIT_PREFIX[s] = global number of surah s ayah 1, minus 1
function recitGlobalNumber(s, a) {
  if (!QURAN) return null;
  if (!RECIT_PREFIX) {
    RECIT_PREFIX = [0];
    for (let i = 0; i < QURAN.surahs.length; i++) RECIT_PREFIX.push(RECIT_PREFIX[i] + QURAN.surahs[i].ayahs.length);
  }
  if (s < 1 || s > 114 || a < 1 || a > QURAN.surahs[s - 1].ayahs.length) return null;
  return RECIT_PREFIX[s - 1] + a;
}
function recitUrls(s, a) {
  const n = recitGlobalNumber(s, a);
  if (n == null) return [];
  return [RECIT_URL_128(n), RECIT_URL_EVERYAYAH(s, a), RECIT_URL_64(n)];
}
/* Try the URLs in order; resolve with a loaded Audio element (first
   usable source), or null if every source fails. */
function recitLoadAudio(urls) {
  return new Promise((resolve) => {
    let i = 0, settled = false, timer = null, au = null;
    const cleanup = () => { if (timer) clearTimeout(timer); if (au) { au.oncanplay = au.onerror = null; } };
    const attempt = () => {
      if (settled) return;
      if (i >= urls.length) { settled = true; cleanup(); resolve(null); return; }
      au = new Audio();
      au.preload = "auto";
      au.src = urls[i++];
      timer = setTimeout(() => { try { au.pause(); } catch {} au.src = ""; attempt(); }, RECIT_LOAD_TIMEOUT);
      au.oncanplay = () => { if (settled) return; settled = true; cleanup(); resolve(au); };
      au.onerror = () => { clearTimeout(timer); attempt(); };
    };
    attempt();
  });
}
const RECIT = { active: false, paused: false, ayahs: [], idx: 0, cur: null, pre: null, preIdx: -1, page: 0 };
function recitLabel({ s, a }) {
  const name = QURAN && QURAN.surahs[s - 1] ? QURAN.surahs[s - 1].name : "";
  return "سورة " + name + " — آية " + a.toLocaleString("ar-EG");
}
function recitShowPlayer() { const p = $("#mushaf-recit-player"); if (p) p.classList.remove("hidden"); }
function recitHidePlayer() { const p = $("#mushaf-recit-player"); if (p) p.classList.add("hidden"); }
function recitUpdatePlayer() {
  const label = $("#mushaf-recit-label");
  const btn = $("#mushaf-recit-pause");
  if (label && RECIT.ayahs[RECIT.idx]) label.textContent = recitLabel(RECIT.ayahs[RECIT.idx]);
  if (btn) btn.textContent = RECIT.paused ? "استئناف" : "إيقاف مؤقت";
  const pillBtn = $("#mushaf-recit-btn");
  if (pillBtn) pillBtn.classList.toggle("active", RECIT.active);
}
function recitDropAudio(au) {
  if (!au) return;
  try { au.pause(); } catch {}
  au.src = "";
  au.onended = au.onerror = au.oncanplay = null;
}
async function recitPlayAt(i) {
  if (!RECIT.active || i >= RECIT.ayahs.length) { stopMushafRecitation(); return; }
  RECIT.idx = i;
  let au = null;
  if (RECIT.pre && RECIT.preIdx === i) { au = RECIT.pre; RECIT.pre = null; RECIT.preIdx = -1; }
  else {
    RECIT.preIdx = -1; // invalidate any pending preload for this ayah — it would be a duplicate
    au = await recitLoadAudio(recitUrls(RECIT.ayahs[i].s, RECIT.ayahs[i].a));
  }
  if (!RECIT.active || RECIT.idx !== i) { recitDropAudio(au); return; } // stopped / moved on while loading
  if (!au) { console.warn("recitation: all sources failed for", RECIT.ayahs[i]); recitPlayAt(i + 1); return; }
  recitDropAudio(RECIT.cur);
  RECIT.cur = au;
  RECIT.paused = false;
  recitUpdatePlayer();
  au.onended = () => recitPlayAt(RECIT.idx + 1);
  au.onerror = () => { console.warn("recitation: playback error, skipping", RECIT.ayahs[RECIT.idx]); recitPlayAt(RECIT.idx + 1); };
  try { await au.play(); } catch (e) {
    if (!RECIT.active || RECIT.cur !== au || RECIT.paused) return; // paused mid-play() — not a failure
    console.warn("recitation: play() rejected", e);
    recitPlayAt(RECIT.idx + 1);
    return;
  }
  recitPreload(i + 1);
}
function recitPreload(i) {
  if (!RECIT.active || i >= RECIT.ayahs.length) return;
  if (RECIT.pre) return; // one preload at a time
  RECIT.preIdx = i;
  recitLoadAudio(recitUrls(RECIT.ayahs[i].s, RECIT.ayahs[i].a)).then((au) => {
    if (!RECIT.active || RECIT.preIdx !== i) { recitDropAudio(au); return; }
    RECIT.pre = au; // ready for a gapless swap in recitPlayAt
  });
}
function pauseMushafRecitation() {
  if (!RECIT.active || !RECIT.cur) return;
  if (RECIT.paused) { RECIT.paused = false; RECIT.cur.play().catch(() => {}); }
  else { RECIT.paused = true; RECIT.cur.pause(); }
  recitUpdatePlayer();
}
function stopMushafRecitation() {
  if (!RECIT.active && !RECIT.cur && !RECIT.pre) return;
  RECIT.active = false; RECIT.paused = false; RECIT.ayahs = []; RECIT.idx = 0; RECIT.page = 0; RECIT.preIdx = -1;
  recitDropAudio(RECIT.cur); RECIT.cur = null;
  recitDropAudio(RECIT.pre); RECIT.pre = null;
  recitHidePlayer();
  recitUpdatePlayer(); // clears the pill button .active
}
async function startMushafRecitation() {
  await loadQuran();
  const ayahs = mushafPageAyahs();
  if (!ayahs.length) { toast("لا توجد آيات في هذه الصفحة"); return; }
  stopMushafRecitation();
  RECIT.active = true; RECIT.ayahs = ayahs; RECIT.idx = 0; RECIT.page = MUSHAF.current;
  closeMushafTafsir(); // the tafsir sheet and the player bar both sit at the bottom
  recitShowPlayer();
  recitUpdatePlayer();
  recitPlayAt(0);
}
$("#mushaf-recit-btn").addEventListener("click", () => {
  if (RECIT.active) stopMushafRecitation();
  else startMushafRecitation();
  showMushafControls(); // keep the pill visible, restart the 4s timer
});
$("#mushaf-recit-pause").addEventListener("click", () => pauseMushafRecitation());
$("#mushaf-recit-stop").addEventListener("click", () => stopMushafRecitation());
/* v1.5.0: RECIT-END */
$("#mushaf-add-stop").addEventListener("click", () => addMushafStop(MUSHAF.current));
let mushafJumpPopulated = false;
async function populateMushafJump() {
  const idx = await loadMushafIndex();
  await loadQuran();
  const ss = $("#mushaf-jump-surah");
  if (!mushafJumpPopulated) {
    for (const s of QURAN.surahs) {
      const o = document.createElement("option");
      o.value = idx.surahFirst[String(s.n)];
      o.textContent = s.n + " — " + s.name;
      ss.appendChild(o);
    }
    const js = $("#mushaf-jump-juz");
    for (let j = 1; j <= 30; j++) {
      const o = document.createElement("option");
      o.value = idx.juzFirst[String(j)];
      o.textContent = "الجزء " + j;
      js.appendChild(o);
    }
    mushafJumpPopulated = true;
  }
  $("#mushaf-jump-page").value = MUSHAF.current;
  ss.value = "";
  $("#mushaf-jump-juz").value = "";
}
$("#mushaf-jump-go").addEventListener("click", () => {
  const pg = parseInt($("#mushaf-jump-page").value, 10);
  const sv = parseInt($("#mushaf-jump-surah").value, 10);
  const jv = parseInt($("#mushaf-jump-juz").value, 10);
  const target = (!isNaN(pg) && pg >= 1 && pg <= 604) ? pg : (!isNaN(sv) ? sv : (!isNaN(jv) ? jv : null));
  if (!target) { toast("اكتب رقم صفحة أو اختر سورة أو جزءًا"); return; }
  $("#mushaf-jump-panel").classList.add("hidden");
  hideMushafControls();
  renderMushafPage(target);
});
/* resume banner (Quran screen card + home tile) — only when the user
   has actually opened a mushaf page in this app (sakina:mushaf:visited) */
function updateMushafResume() {
  const visited = LS.get("mushaf:visited", false);
  const last = visited ? LS.get("mushaf:lastPage", 0) : 0;
  const home = $("#mushaf-resume-home");
  if (home) home.textContent = last ? "أكمل من صفحة " + last.toLocaleString("ar-EG") : "٦٠٤ صفحة بألوان التجويد";
  const box = $("#mushaf-resume");
  if (!box) return;
  if (!last) { box.classList.add("hidden"); box.innerHTML = ""; return; }
  box.classList.remove("hidden");
  box.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px">
    <span style="font-size:14px">أكمل من حيث توقفت — صفحة <b>${last.toLocaleString("ar-EG")}</b></span>
    <button class="btn small gold" id="btn-mushaf-resume">متابعة</button></div>`;
  $("#btn-mushaf-resume").addEventListener("click", () => openMushaf(last));
}
$("#btn-open-mushaf").addEventListener("click", () => openMushaf());
$("#btn-open-stops").addEventListener("click", () => showView("mushaf-stops"));
$("#btn-open-khatmas").addEventListener("click", () => showView("mushaf-khatmas"));
$("#mushaf-btn-stops").addEventListener("click", () => { $("#mushaf-jump-panel").classList.add("hidden"); showView("mushaf-stops"); });
$("#mushaf-btn-khatmas").addEventListener("click", () => { $("#mushaf-jump-panel").classList.add("hidden"); showView("mushaf-khatmas"); });
/* re-calibrate the fixed font-size if the viewport changes size */
let mushafResizeT = null;
window.addEventListener("resize", () => {
  if (currentView !== "mushaf") return;
  clearTimeout(mushafResizeT);
  mushafResizeT = setTimeout(() => { MUSHAF.fs = null; renderMushafPage(MUSHAF.current); }, 250);
});

/* ---------------- mushaf stops (علامات توقف) ---------------- */
const getStops = () => LS.get("mushaf:stops", []);
const saveStops = (arr) => LS.set("mushaf:stops", arr);
function addMushafStop(page) {
  const stops = getStops();
  if (stops.some((st) => st.page === page)) { toast("هذه الصفحة محفوظة كعلامة توقف بالفعل"); return; }
  const answer = prompt("اسم العلامة (اختياري):", "صفحة " + page.toLocaleString("ar-EG"));
  if (answer === null) return; // cancelled
  const name = answer.trim() || ("صفحة " + page.toLocaleString("ar-EG"));
  stops.push({ id: Date.now(), page, name, at: todayKey() });
  stops.sort((a, b) => a.page - b.page);
  saveStops(stops);
  updateMushafStopBtn();
  toast("تمت إضافة علامة التوقف — " + name);
}
async function renderStops() {
  const stops = getStops();
  const wrap = $("#stops-list");
  if (!stops.length) {
    wrap.innerHTML = `<div class="empty">لا توجد علامات توقف بعد — افتح المصحف واضغط «علامة توقف» على أي صفحة</div>`;
    return;
  }
  await Promise.all([loadMushafIndex(), loadQuran()]);
  wrap.innerHTML = "";
  for (const st of stops) {
    const e = MUSHAF.index.index[st.page - 1];
    const surah = e ? QURAN.surahs[e.f[0] - 1].name : "";
    const row = document.createElement("div");
    row.className = "stop-row";
    row.innerHTML = `<div><b>${st.name}</b><span>صفحة ${st.page.toLocaleString("ar-EG")}${surah ? " • سورة " + surah : ""}${e ? " • الجزء " + e.j.toLocaleString("ar-EG") : ""}</span></div>
      <div style="display:flex;gap:6px">
        <button class="btn small gold" data-go="${st.page}">انتقال</button>
        <button class="btn small ghost" data-del="${st.id}">حذف</button>
      </div>`;
    row.querySelector("[data-go]").addEventListener("click", () => openMushaf(st.page));
    row.querySelector("[data-del]").addEventListener("click", () => {
      saveStops(getStops().filter((x) => x.id !== st.id));
      if (MUSHAF.current === st.page) updateMushafStopBtn();
      renderStops();
    });
    wrap.appendChild(row);
  }
}
$("#stops-add-current").addEventListener("click", () => addMushafStop(MUSHAF.current));
$("#stops-back").addEventListener("click", () => openMushaf());

/* ---------------- mushaf khatmas (ختمات) ---------------- */
const getKhatmas = () => LS.get("mushaf:khatmas", []);
const saveKhatmas = (arr) => LS.set("mushaf:khatmas", arr);
let khatmaDays = 30;
$$("#khatma-presets .chip").forEach((b) => b.addEventListener("click", () => {
  $$("#khatma-presets .chip").forEach((x) => x.classList.remove("active"));
  b.classList.add("active");
  khatmaDays = parseInt(b.dataset.days, 10);
  $("#khatma-custom-row").classList.toggle("hidden", khatmaDays !== 0);
}));
$("#khatma-create").addEventListener("click", () => {
  const start = Math.max(1, Math.min(604, parseInt($("#khatma-start").value, 10) || 1));
  const total = 604 - start + 1;
  let ppd;
  if (khatmaDays === 0) {
    ppd = Math.max(1, Math.min(604, parseInt($("#khatma-custom-ppd").value, 10) || 20));
  } else {
    ppd = Math.max(1, Math.ceil(total / khatmaDays));
  }
  const list = getKhatmas();
  const name = $("#khatma-name").value.trim() || ("ختمة " + (list.length + 1));
  list.push({ id: Date.now(), name, pagesPerDay: ppd, startPage: start, currentPage: start, startDate: todayKey(), createdAt: Date.now() });
  saveKhatmas(list);
  $("#khatma-name").value = "";
  toast("بدأت الختمة — ورد اليوم " + ppd.toLocaleString("ar-EG") + " صفحة");
  renderKhatmas();
});
function renderKhatmas() {
  const list = getKhatmas();
  const wrap = $("#khatma-list");
  if (!list.length) {
    wrap.innerHTML = `<div class="empty">لا توجد ختمات بعد — اختر مدة وابدأ ختمتك الأولى</div>`;
    return;
  }
  wrap.innerHTML = "";
  for (const k of list) {
    const total = 604 - k.startPage + 1;
    const done = Math.max(0, k.currentPage - k.startPage);
    const pct = Math.min(100, Math.round((done / total) * 100));
    const complete = k.currentPage > 604;
    const wEnd = Math.min(k.currentPage + k.pagesPerDay - 1, 604);
    const card = document.createElement("div");
    card.className = "khatma-card";
    card.innerHTML = `<h3>${k.name}</h3>
      <div class="k-meta">${k.pagesPerDay.toLocaleString("ar-EG")} صفحة في اليوم • من صفحة ${k.startPage.toLocaleString("ar-EG")} • بدأت ${k.startDate}</div>
      <div class="k-progress"><i style="width:${pct}%"></i></div>
      <div class="k-meta">${complete ? `<span class="khatma-done">مبارك! أكملت الختمة — تقبّل الله منك</span>` : `التقدم: <b>${pct}٪</b> • ورد اليوم: من صفحة <b>${k.currentPage.toLocaleString("ar-EG")}</b> إلى <b>${wEnd.toLocaleString("ar-EG")}</b>`}</div>
      <div class="btn-row" style="margin-top:8px">
        ${complete ? "" : `<button class="btn gold" data-done="${k.id}">أتممت ورد اليوم</button>`}
        <button class="btn ghost" data-go="${k.id}">${complete ? "قراءة من جديد" : "متابعة الورد"}</button>
        <button class="btn ghost" data-del="${k.id}">حذف</button>
      </div>`;
    const doneBtn = card.querySelector("[data-done]");
    if (doneBtn) doneBtn.addEventListener("click", () => {
      k.currentPage = Math.min(k.currentPage + k.pagesPerDay, 605);
      saveKhatmas(list);
      if (k.currentPage > 604) toast("مبارك! أكملت الختمة — تقبّل الله منك");
      else toast("تم — ورد الغد يبدأ من صفحة " + k.currentPage.toLocaleString("ar-EG"));
      renderKhatmas();
    });
    card.querySelector("[data-go]").addEventListener("click", () => openMushaf(complete ? k.startPage : Math.min(k.currentPage, 604)));
    card.querySelector("[data-del]").addEventListener("click", () => {
      if (!confirm("حذف هذه الختمة؟")) return;
      saveKhatmas(getKhatmas().filter((x) => x.id !== k.id));
      renderKhatmas();
    });
    wrap.appendChild(card);
  }
}
$("#khatma-back").addEventListener("click", () => openMushaf());

/* ---------------- init ---------------- */
async function init() {
  applyTheme(); applyFontSize(); applyMushafTheme(); syncPrayerControls();
  $("#set-theme").value = settings.theme;
  $("#set-rem-morning").value = settings.remMorning;
  $("#set-rem-evening").value = settings.remEvening;
  $("#loc-label").textContent = settings.cityName;
  $("#set-city").value = settings.city;
  renderNotifState();
  updateNextPrayerUI();
  try {
    await loadData();
    renderCategories();
    renderHome();
    renderDhikrNow();
    renderTasbih();
    updateMushafResume();
    checkForUpdate(false);
    setInterval(() => { applyTheme(); renderHome(); if (currentView === "prayer") renderPrayer(); }, 60000);
  } catch (err) {
    document.body.innerHTML = `<div style="padding:40px 20px;text-align:center;font-family:sans-serif">
      <h2>تعذر تحميل بيانات الأذكار</h2><p>تحقق من الاتصال وأعد فتح التطبيق.</p></div>`;
  }
}
init();
