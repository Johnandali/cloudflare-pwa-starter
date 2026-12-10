import { APP_VERSION } from "/version.js";
import { classifyApiResult, isLocalPreview, signInUrl } from "/session.js";

const APP_TITLE = "App Name";
const TABS = [
  ["home", "Home", "Home"],
  ["notes", "Notes", "Notes"],
  ["items", "Items", "Items"],
  ["log", "Log", "Log"],
  ["prefs", "Prefs", "Prefs"],
  ["about", "About", "About"],
];
const LOCAL_NOTES_KEY = "app-name-local-notes";

const state = {
  tab: "home",
  units: localStorage.getItem("app-name-units") || "ft-lbs",
  email: "",
  // "loading" | "ok" | "expired" | "offline" | "local" | "error"
  // "local" (phone-only notes) is only possible on localhost when Access is not
  // configured. Production never falls back to local or demo data.
  session: "loading",
  notes: loadLocalNotes(),
  title: "",
  body: "",
  error: "",
  flash: "",
  installPrompt: null,
  installBannerDismissed: sessionStorage.getItem("app-name-install-dismissed") === "1",
};

const app = document.getElementById("app");

function loadLocalNotes() {
  try {
    const raw = JSON.parse(localStorage.getItem(LOCAL_NOTES_KEY) || "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function saveLocalNotes() {
  localStorage.setItem(LOCAL_NOTES_KEY, JSON.stringify(state.notes));
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isStandaloneMode() {
  return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
}

function isIosSafari() {
  const ua = window.navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function unitsToggle() {
  return `<div class="segmented" role="group" aria-label="Units">
    <button type="button" data-units="ft-lbs" aria-pressed="${state.units === "ft-lbs"}">ft-lbs</button>
    <button type="button" data-units="joules" aria-pressed="${state.units === "joules"}">Joules</button>
  </div>`;
}

function installBannerHtml() {
  if (isStandaloneMode() || state.installBannerDismissed) return "";
  if (!state.installPrompt && !isIosSafari()) return "";
  const ios = isIosSafari() && !state.installPrompt;
  return `<aside class="install-banner" role="region" aria-label="Install app">
    <div class="install-banner-copy">
      <img class="install-banner-icon" src="/icon-192.png" alt="" width="36" height="36" />
      <div>
        <strong>Install ${escapeHtml(APP_TITLE)}</strong>
        <p>${ios ? "On iPhone, tap Share, then Add to Home Screen." : "Add it to your home screen or desktop."}</p>
      </div>
    </div>
    <div class="install-banner-actions">
      ${state.installPrompt ? '<button class="primary-btn" type="button" data-install>Install</button>' : ""}
      <button class="secondary-btn" type="button" data-dismiss-install>Not now</button>
    </div>
  </aside>`;
}

function header() {
  return `
    <header class="topbar">
      <div class="brand">
        <img src="/icon-192.png" alt="" width="42" height="42" />
        <div class="brand-text">
          <div class="brand-name">${escapeHtml(APP_TITLE)}</div>
          <div class="brand-sub">Starter PWA</div>
        </div>
      </div>
      <div class="top-actions">
        ${unitsToggle()}
      </div>
    </header>
    ${installBannerHtml()}
    <div class="tabs-wrap">
      <nav class="tabs" aria-label="Sections">
        ${TABS.map(([id, label, short]) => `<button type="button" data-tab="${id}" aria-label="${escapeHtml(label)}" aria-current="${state.tab === id ? "page" : "false"}"><span class="tab-label-full">${escapeHtml(label)}</span><span class="tab-label-short">${escapeHtml(short)}</span></button>`).join("")}
      </nav>
    </div>`;
}

function signedIn() {
  return state.session === "ok";
}

// No Sign out button on purpose: /cdn-cgi/access/logout ends the Access session
// for every app on the team domain.
function sessionCardHtml() {
  return `<section class="page">
    <article class="card session-card" role="alert">
      <h2>Session expired, tap to sign in</h2>
      <p>Your Cloudflare sign-in ran out. Nothing was lost. Sign in again with the email code to keep going.</p>
      <div class="form-actions">
        <button class="primary-btn" type="button" data-signin>Sign in</button>
      </div>
    </article>
  </section>`;
}

function connectionNoticeHtml() {
  if (state.session === "offline") {
    return `<div class="notice danger" role="status">Offline. Changes can't be saved until you're back online.</div>`;
  }
  if (state.session === "error") {
    return `<div class="notice danger" role="status">The server had a problem loading your data. Try again in a moment.</div>`;
  }
  if (state.session === "local") {
    return `<div class="notice" role="status">Local preview: Access is not configured, so notes stay in this browser.</div>`;
  }
  return "";
}

function flashHtml() {
  if (state.error) return `<div class="notice danger">${escapeHtml(state.error)}</div>`;
  if (state.flash) return `<div class="notice ok">${escapeHtml(state.flash)}</div>`;
  return "";
}

function renderHome() {
  const sample = state.units === "joules" ? "1,356 J" : "1,000 ft-lbs";
  return `<section class="page">
    <div class="hero">
      <div>
        <div class="eyebrow">Overview</div>
        <h1>Ready for a new app</h1>
        <p>This starter is a shared shell for Cloudflare Workers PWAs: dark theme, phone-safe layout, install, and an update toast.</p>
      </div>
    </div>
    ${flashHtml()}
    <div class="grid grid-2">
      <article class="card">
        <h2>Sample reading</h2>
        <p>The units switch in the header is part of the layout test. Current unit: <strong>${escapeHtml(state.units)}</strong> (${escapeHtml(sample)}).</p>
      </article>
      <article class="card">
        <h2>What to change</h2>
        <p>Rename the app in <code>wrangler.jsonc</code>, both manifests, and this title. Add your tabs and screens. Bump the service worker cache name on every release.</p>
      </article>
    </div>
  </section>`;
}

function renderNotes() {
  const items = state.notes
    .map(
      (note) => `<li class="note-item card">
        <div>
          <h3>${escapeHtml(note.title)}</h3>
          <p>${escapeHtml(note.body || "No details")}</p>
        </div>
        <button class="danger-btn" type="button" data-delete-note="${escapeHtml(note.id)}">Remove</button>
      </li>`
    )
    .join("");
  return `<section class="page">
    <div class="hero">
      <div>
        <div class="eyebrow">Notes</div>
        <h1>Keep a short list</h1>
        <p>Notes are stored per signed-in email in D1. Only a localhost preview without Access keeps them in the browser.</p>
      </div>
    </div>
    ${flashHtml()}
    <form class="card" data-note-form>
      <div class="row">
        <div class="field">
          <label for="note-title">Title</label>
          <input id="note-title" name="title" maxlength="80" required value="${escapeHtml(state.title)}" />
        </div>
        <div class="field">
          <label for="note-tag">Tag</label>
          <input id="note-tag" name="tag" maxlength="32" placeholder="optional" />
        </div>
      </div>
      <div class="field">
        <label for="note-body">Details</label>
        <textarea id="note-body" name="body" maxlength="2000">${escapeHtml(state.body)}</textarea>
      </div>
      <div class="form-actions">
        <button class="primary-btn" type="submit">Save note</button>
      </div>
    </form>
    <ul class="note-list">${items || '<li class="empty">No notes yet.</li>'}</ul>
  </section>`;
}

function renderItems() {
  return `<section class="page">
    <div class="hero"><div><div class="eyebrow">Items</div><h1>Placeholder list</h1><p>Replace this tab with the first real screen of the new app.</p></div></div>
    <div class="grid grid-2">
      <article class="card"><h2>First item</h2><p>Short cards, not wide tables, on phones.</p></article>
      <article class="card"><h2>Second item</h2><p>Every card uses min-width: 0 so a long word cannot shove the page sideways.</p></article>
    </div>
  </section>`;
}

function renderLog() {
  return `<section class="page">
    <div class="hero"><div><div class="eyebrow">Log</div><h1>Activity</h1><p>A simple three-up stats row that collapses to one column under 380px.</p></div></div>
    <div class="card">
      <dl class="stat-row">
        <div class="stat"><dt>Entries</dt><dd>${state.notes.length}</dd></div>
        <div class="stat"><dt>Units</dt><dd>${escapeHtml(state.units)}</dd></div>
        <div class="stat"><dt>Version</dt><dd>${escapeHtml(APP_VERSION.commit)}</dd></div>
      </dl>
    </div>
  </section>`;
}

function renderPrefs() {
  return `<section class="page">
    <div class="hero"><div><div class="eyebrow">Prefs</div><h1>Settings</h1><p>Sample form rows. Under 380px each field stacks in a single column, and inputs never force a horizontal scroll.</p></div></div>
    ${flashHtml()}
    <form class="card" data-prefs-form>
      <div class="row">
        <div class="field">
          <label for="display-name">Display name</label>
          <input id="display-name" name="name" maxlength="80" placeholder="Your name" />
        </div>
        <div class="field">
          <label for="display-email">Email</label>
          <input id="display-email" name="email" type="email" placeholder="you@example.com" value="${escapeHtml(state.email)}" />
        </div>
      </div>
      <div class="form-actions">
        <button class="primary-btn" type="submit">Save prefs</button>
      </div>
    </form>
  </section>`;
}

function renderAbout() {
  return `<section class="page">
    <div class="hero"><div><div class="eyebrow">About</div><h1>${escapeHtml(APP_TITLE)}</h1><p>Built from the pwa-starter template. When a new version is ready, a "New version ready" bar with an Update button appears at the top of the screen. Closing and reopening the installed app also picks it up.</p></div></div>
    <article class="card">
      <h2>Version</h2>
      <p>${escapeHtml(APP_VERSION.commit)} · ${escapeHtml(APP_VERSION.date)}</p>
    </article>
  </section>`;
}

const pages = {
  home: renderHome,
  notes: renderNotes,
  items: renderItems,
  log: renderLog,
  prefs: renderPrefs,
  about: renderAbout,
};

function render() {
  const body =
    state.session === "expired" ? sessionCardHtml() : connectionNoticeHtml() + (pages[state.tab] || renderHome)();
  app.innerHTML = `${header()}${body}<footer class="app-footer">${escapeHtml(APP_VERSION.commit)} · ${escapeHtml(APP_VERSION.date)}</footer>`;
}

class ApiError extends Error {
  constructor(message, kind, status = 0, code = "") {
    super(message);
    this.kind = kind;
    this.status = status;
    this.code = code;
  }
}

async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(path, {
      credentials: "same-origin",
      cache: "no-store",
      ...options,
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    });
  } catch (error) {
    // An Access 302 to cloudflareaccess.com makes fetch throw ("Failed to fetch").
    const kind = classifyApiResult({ error, online: navigator.onLine });
    throw new ApiError(kind === "offline" ? "You are offline." : "Session expired, tap to sign in.", kind);
  }
  const kind = classifyApiResult({ response, online: navigator.onLine });
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (kind === "ok") return data;
  throw new ApiError(data?.error || `Request failed (${response.status})`, kind, response.status, data?.code || "");
}

// Expired or offline switches the whole app state; other errors are shown inline.
function handleApiError(err) {
  if (err instanceof ApiError && (err.kind === "expired" || err.kind === "offline")) {
    if (state.session !== "local") state.session = err.kind;
    return;
  }
  state.error = err.message || "Something went wrong.";
}

async function refreshSession() {
  try {
    const me = await api("/api/me");
    state.session = "ok";
    state.email = me?.email || "";
    const payload = await api("/api/notes");
    if (Array.isArray(payload?.notes)) state.notes = payload.notes;
  } catch (err) {
    if (
      err instanceof ApiError &&
      isLocalPreview({ hostname: location.hostname, status: err.status, code: err.code })
    ) {
      state.session = "local";
      state.notes = loadLocalNotes();
      return;
    }
    if (err instanceof ApiError && (err.kind === "expired" || err.kind === "offline")) {
      state.session = err.kind;
    } else if (state.session !== "ok") {
      state.session = "error";
    } else {
      state.error = err.message;
    }
  }
}

function addLocalNote(title, body) {
  state.notes = [
    { id: crypto.randomUUID(), title, body, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
    ...state.notes,
  ];
  saveLocalNotes();
}

app.addEventListener("click", async (event) => {
  const tab = event.target.closest("[data-tab]");
  if (tab) {
    state.tab = tab.getAttribute("data-tab");
    state.error = "";
    state.flash = "";
    render();
    return;
  }
  const units = event.target.closest("[data-units]");
  if (units) {
    state.units = units.getAttribute("data-units");
    localStorage.setItem("app-name-units", state.units);
    render();
    return;
  }
  if (event.target.closest("[data-install]") && state.installPrompt) {
    state.installPrompt.prompt();
    await state.installPrompt.userChoice;
    state.installPrompt = null;
    render();
    return;
  }
  if (event.target.closest("[data-dismiss-install]")) {
    state.installBannerDismissed = true;
    sessionStorage.setItem("app-name-install-dismissed", "1");
    render();
    return;
  }
  if (event.target.closest("[data-signin]")) {
    // Full top-level navigation to the protected root. Access 302s it to the login page.
    // The service worker never intercepts ?signin= navigations.
    window.location.href = signInUrl();
    return;
  }
  const del = event.target.closest("[data-delete-note]");
  if (del) {
    const id = del.getAttribute("data-delete-note");
    if (signedIn()) {
      try {
        await api(`/api/notes/${encodeURIComponent(id)}`, { method: "DELETE" });
        state.notes = state.notes.filter((note) => note.id !== id);
        state.flash = "Note removed.";
      } catch (err) {
        handleApiError(err);
      }
    } else if (state.session === "local") {
      state.notes = state.notes.filter((note) => note.id !== id);
      saveLocalNotes();
    }
    render();
  }
});

app.addEventListener("submit", async (event) => {
  const noteForm = event.target.closest("[data-note-form]");
  if (noteForm) {
    event.preventDefault();
    const data = new FormData(noteForm);
    const title = String(data.get("title") || "").trim();
    const body = String(data.get("body") || "").trim();
    if (!title) return;
    state.title = "";
    state.body = "";
    if (signedIn()) {
      try {
        const payload = await api("/api/notes", { method: "POST", body: JSON.stringify({ title, body }) });
        if (payload?.note) state.notes = [payload.note, ...state.notes];
        state.flash = "Note saved.";
      } catch (err) {
        state.title = title;
        state.body = body;
        handleApiError(err);
      }
    } else if (state.session === "local") {
      addLocalNote(title, body);
      state.flash = "Note saved in this browser (local preview).";
    } else {
      state.title = title;
      state.body = body;
      state.error = "Not saved. Reconnect or sign in, then try again.";
    }
    render();
    return;
  }
  const prefsForm = event.target.closest("[data-prefs-form]");
  if (prefsForm) {
    event.preventDefault();
    state.flash = "Prefs stay on this phone in the starter template.";
    render();
  }
});

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  state.installPrompt = event;
  render();
});
window.addEventListener("appinstalled", () => {
  state.installPrompt = null;
  render();
});

// Update banner: a compact bar fixed to the top of the screen so it follows scroll.
// Shown only when a new service worker is installed and waiting behind a controller
// (never on first install). styles.css pushes the page down while it is visible.
function showUpdateBanner() {
  if (document.getElementById("update-banner")) return;
  const el = document.createElement("div");
  el.id = "update-banner";
  el.className = "update-banner";
  el.setAttribute("role", "status");
  el.innerHTML = `<span>New version ready</span><button type="button" class="primary-btn" data-apply-update>Update</button>`;
  el.querySelector("[data-apply-update]").addEventListener("click", applyUpdate);
  document.body.appendChild(el);
  document.documentElement.classList.add("has-update-banner");
}

// Update = SKIP_WAITING, then reload exactly once on controllerchange. If the swap never
// reports (no waiting worker, or the event is missed) a short fallback reloads once anyway.
let updateReloading = false;
function reloadOnce() {
  if (updateReloading) return;
  updateReloading = true;
  window.location.reload();
}

async function applyUpdate() {
  const button = document.querySelector("#update-banner [data-apply-update]");
  if (button) button.disabled = true;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg?.waiting) {
      reg.waiting.postMessage({ type: "SKIP_WAITING" });
      setTimeout(reloadOnce, 1500);
      return;
    }
  } catch {
    // Fall through to a plain reload.
  }
  reloadOnce();
}

function watchForWaitingWorker(reg) {
  if (!reg) return;
  const announce = (sw) => {
    if (!sw) return;
    const ready = () => {
      if (sw.state === "installed" && navigator.serviceWorker.controller) showUpdateBanner();
    };
    ready();
    sw.addEventListener("statechange", ready);
  };
  announce(reg.waiting);
  announce(reg.installing);
  reg.addEventListener("updatefound", () => announce(reg.installing));
}

async function checkForAppUpdate() {
  if (!("serviceWorker" in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return;
    watchForWaitingWorker(reg);
    await reg.update();
    if (reg.waiting && navigator.serviceWorker.controller) showUpdateBanner();
  } catch {
    // Ignore update checks when offline or Access blocks the worker.
  }
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("/sw.js")
      .then((reg) => {
        watchForWaitingWorker(reg);
        checkForAppUpdate();
      })
      .catch(() => {});
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") checkForAppUpdate();
  });
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (document.getElementById("update-banner")) reloadOnce();
  });
}

function stripSignInParam() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("signin")) return;
  url.searchParams.delete("signin");
  history.replaceState(history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

async function init() {
  stripSignInParam();
  await refreshSession();
  render();
}

init();
