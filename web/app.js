const state = {
  tab: "now",
  onboardStep: 0,
  lang: localStorage.getItem("handline.lang") || "en",
  library: JSON.parse(localStorage.getItem("handline.library") || "[]"),
  current: null,
  playing: false,
  position: 0,
  currentLine: -1,
  timer: null,
  startedAt: 0,
  searchOpen: false,
};

const $ = (id) => document.getElementById(id);
const work = $("work");

function saveLibrary() {
  localStorage.setItem("handline.library", JSON.stringify(state.library));
}

function showOnboarding() {
  $("onboarding").hidden = false;
  $("app").hidden = true;
  renderOnboarding();
}

function finishOnboarding() {
  localStorage.setItem("handline.onboarded", "1");
  $("onboarding").hidden = true;
  $("app").hidden = false;
  openSample("sample-lamp");
}

const onboard = [
  {
    title: "Human translations only",
    copy: "If a lyric library has a translation a person wrote, Handline shows it. If not, the original stays.",
    choices: [],
    next: "Choose a language",
  },
  {
    title: "Translation language",
    copy: "Handline prefers a human translation in this language. It will not machine-translate to fill a gap.",
    choices: [
      { id: "en", label: "English" },
      { id: "zh", label: "Chinese" },
      { id: "ja", label: "Japanese" },
      { id: "ko", label: "Korean" },
    ],
    next: "See a sample song",
  },
];

function renderOnboarding() {
  const step = onboard[state.onboardStep];
  $("ob-title").textContent = step.title;
  $("ob-copy").textContent = step.copy;
  $("ob-next").textContent = step.next;
  const box = $("ob-choices");
  box.innerHTML = "";
  step.choices.forEach((c) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "choice" + (state.lang === c.id ? " is-on" : "");
    b.textContent = c.label;
    b.onclick = () => {
      state.lang = c.id;
      localStorage.setItem("handline.lang", c.id);
      renderOnboarding();
    };
    box.appendChild(b);
  });
  $("ob-dots").innerHTML = onboard.map((_, i) => `<span class="${i === state.onboardStep ? "is-on" : ""}"></span>`).join("");
}

$("ob-next").onclick = () => {
  if (state.onboardStep < onboard.length - 1) {
    state.onboardStep += 1;
    renderOnboarding();
  } else finishOnboarding();
};
$("ob-skip").onclick = finishOnboarding;

document.querySelectorAll(".tab").forEach((btn) => {
  btn.onclick = () => setTab(btn.dataset.tab);
});

$("search-toggle").onclick = () => {
  state.searchOpen = !state.searchOpen;
  $("search-slide").hidden = !state.searchOpen;
  if (state.searchOpen) $("search-input").focus();
};

$("search-slide").onsubmit = (e) => {
  e.preventDefault();
  const q = $("search-input").value.trim();
  if (!q) return;
  setTab("search");
  runSearch(q);
};

function setTab(tab) {
  state.tab = tab;
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("is-on", b.dataset.tab === tab));
  const titles = { now: "Lyrics", search: "Search", library: "Library", settings: "Settings", privacy: "Privacy", terms: "Terms" };
  $("page-title").textContent = titles[tab] || "Handline";
  if (tab !== "search") {
    state.searchOpen = false;
    $("search-slide").hidden = true;
  }
  if (tab === "now") renderNow();
  if (tab === "search") renderSearch();
  if (tab === "library") renderLibrary();
  if (tab === "settings") renderSettings();
  if (tab === "privacy") renderLegal("privacy");
  if (tab === "terms") renderLegal("terms");
}

function skeleton() {
  work.innerHTML = `<div aria-busy="true" aria-label="Loading lyrics">
    <span class="skel title"></span>
    <div class="skel-stack">
      <span class="skel line" style="width:88%"></span>
      <span class="skel line" style="width:62%"></span>
      <span class="skel line" style="width:80%"></span>
      <span class="skel line" style="width:54%"></span>
      <span class="skel line" style="width:74%"></span>
    </div>
  </div>`;
}

function empty(title, copy, action, onClick) {
  work.innerHTML = `<div class="empty">
    <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 7h16M4 12h10M4 17h6"/></svg>
    <h2>${title}</h2>
    <p>${copy}</p>
    <button class="btn btn-main" type="button" id="empty-act">${action}</button>
  </div>`;
  $("empty-act").onclick = onClick;
}

function errorBox(retry) {
  work.innerHTML = `<div class="error"><p>Lyrics could not be loaded. Try the search again.</p>
    <button class="btn btn-main" type="button" id="retry">Try again</button></div>`;
  $("retry").onclick = retry;
}

async function api(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error("bad");
  return res.json();
}

async function openSample(id) {
  skeleton();
  try {
    const song = await api(`/api/lyrics?source=sample&id=${encodeURIComponent(id)}`);
    setCurrent(song);
    setTab("now");
  } catch {
    errorBox(() => openSample(id));
  }
}

async function openHit(hit) {
  skeleton();
  try {
    const params = new URLSearchParams({
      source: hit.source,
      id: hit.id,
      title: hit.title,
      artist: hit.artist,
      album: hit.album || "",
    });
    if (hit.duration_secs) params.set("duration", String(hit.duration_secs));
    let song;
    if (hit.source === "itunes") {
      song = await api(`/api/lyrics?title=${encodeURIComponent(hit.title)}&artist=${encodeURIComponent(hit.artist)}&duration=${hit.duration_secs || ""}`);
    } else {
      song = await api(`/api/lyrics?${params}`);
    }
    if (hit.cover_url) song.cover_url = hit.cover_url;
    setCurrent(song);
    remember(song);
    setTab("now");
  } catch {
    errorBox(() => openHit(hit));
  }
}

function remember(song) {
  const item = {
    id: song.id, source: song.source, title: song.title, artist: song.artist,
    album: song.album, cover_url: song.cover_url, sample: song.sample,
  };
  state.library = [item, ...state.library.filter((x) => !(x.id === item.id && x.source === item.source))].slice(0, 40);
  saveLibrary();
}

function setCurrent(song) {
  stopClock();
  state.current = song;
  state.position = 0;
  state.playing = false;
}

function preferredTranslation(song) {
  if (song.translation_kind !== "human") return { show: false, note: "No human translation was found for this song." };
  if (song.translation_language && song.translation_language !== state.lang && song.translation_language !== "und") {
    return {
      show: true,
      note: `Human translation found in ${langName(song.translation_language)}, not ${langName(state.lang)}.`,
    };
  }
  return { show: true, note: song.translator || "Human translation" };
}

function langName(code) {
  return ({ en: "English", zh: "Chinese", ja: "Japanese", ko: "Korean", und: "another language" })[code] || code;
}

function renderNow() {
  const song = state.current;
  if (!song) {
    empty("No song open", "Search for a song, or play a sample with a human translation.", "Search for a song", () => setTab("search"));
    return;
  }
  const pref = preferredTranslation(song);
  const cover = song.cover_url
    ? `<img class="cover" src="${song.cover_url}" alt="">`
    : `<div class="cover fallback" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/></svg></div>`;
  const tag = song.sample
    ? `<span class="tag">Sample</span>`
    : song.translation_kind === "human"
      ? `<span class="tag dot">Human translation</span>`
      : `<span class="tag none dot">Original only</span>`;
  work.innerHTML = `
    <div class="song-head">${cover}<div><h2>${esc(song.title)}</h2><p>${esc(song.artist)}</p></div></div>
    <div class="meta-row">${tag}${song.sample ? "" : `<span class="tag">${esc(sourceName(song.source))}</span>`}</div>
    <div class="lines" id="lines"></div>
    <p class="credit">${esc(pref.note)}</p>
    <div class="player">
      <button class="btn btn-main" id="play" type="button">${state.playing ? "Pause" : "Play"}</button>
      <span class="time" id="tnow">0:00</span>
      <div class="bar" id="bar"><i id="barfill"></i></div>
      <span class="time" id="tend">${fmt(song.duration_secs || lastTime(song))}</span>
    </div>`;
  const lines = $("lines");
  song.lines.forEach((line, i) => {
    const el = document.createElement("div");
    el.className = "line";
    el.dataset.i = String(i);
    el.innerHTML = `<p class="orig">${esc(line.original)}</p>${pref.show && line.translation ? `<p class="tr">${esc(line.translation)}</p>` : ""}`;
    el.onclick = () => {
      if (line.time_ms != null) seek(line.time_ms / 1000);
    };
    lines.appendChild(el);
  });
  $("play").onclick = togglePlay;
  $("bar").onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const dur = song.duration_secs || lastTime(song);
    seek(((e.clientX - r.left) / r.width) * dur);
  };
  paintPlayhead();
}

function sourceName(s) {
  return ({ sample: "Sample", netease: "NetEase", qq: "QQ Music", kugou: "Kugou", lrclib: "LRCLIB", itunes: "Apple Music" })[s] || s;
}

function lastTime(song) {
  const t = [...song.lines].reverse().find((l) => l.time_ms != null);
  return t ? t.time_ms / 1000 + 4 : 30;
}

function fmt(secs) {
  const s = Math.max(0, Math.floor(secs || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function togglePlay() {
  if (!state.current) return;
  if (state.playing) stopClock();
  else startClock();
  const btn = $("play");
  if (btn) btn.textContent = state.playing ? "Pause" : "Play";
}

function startClock() {
  state.playing = true;
  state.startedAt = performance.now() - state.position * 1000;
  state.timer = requestAnimationFrame(loop);
}
function stopClock() {
  state.playing = false;
  if (state.timer) cancelAnimationFrame(state.timer);
  state.timer = null;
}
function seek(secs) {
  state.position = Math.max(0, secs);
  if (state.playing) state.startedAt = performance.now() - state.position * 1000;
  paintPlayhead();
}
function loop(now) {
  if (!state.playing) return;
  state.position = (now - state.startedAt) / 1000;
  const dur = state.current.duration_secs || lastTime(state.current);
  if (state.position >= dur) {
    state.position = dur;
    stopClock();
  }
  paintPlayhead();
  if (state.playing) state.timer = requestAnimationFrame(loop);
}
function paintPlayhead() {
  if (!state.current || !$("lines")) return;
  const ms = state.position * 1000;
  let current = -1;
  state.current.lines.forEach((line, i) => {
    if (line.time_ms != null && line.time_ms <= ms) current = i;
  });
  [...$("lines").children].forEach((el, i) => {
    el.classList.toggle("is-now", i === current);
    el.classList.toggle("is-past", i < current);
  });
  const nowEl = $("lines").children[current];
  if (nowEl && current !== state.currentLine) {
    nowEl.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
  state.currentLine = current;
  if ($("tnow")) $("tnow").textContent = fmt(state.position);
  const dur = state.current.duration_secs || lastTime(state.current);
  if ($("barfill")) $("barfill").style.width = `${Math.min(100, (state.position / dur) * 100)}%`;
  if ($("play")) $("play").textContent = state.playing ? "Pause" : "Play";
}

function renderSearch() {
  work.innerHTML = `<div class="empty"><h2>Find a song</h2><p>Search by title or artist. Handline checks lyric libraries for a human translation.</p></div>`;
  state.searchOpen = true;
  $("search-slide").hidden = false;
  $("search-input").focus();
}

async function runSearch(q) {
  skeleton();
  try {
    const hits = await api(`/api/search?q=${encodeURIComponent(q)}`);
    if (!hits.length) {
      empty("No matches", "Try the artist name with the song title.", "Search again", () => $("search-input").focus());
      return;
    }
    work.innerHTML = `<div class="rows" id="hits"></div>`;
    hits.forEach((hit) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "row";
      b.innerHTML = `<div><strong>${esc(hit.title)}</strong><span>${esc(hit.artist)}, ${esc(sourceName(hit.source))}</span></div>`;
      b.onclick = () => openHit(hit);
      $("hits").appendChild(b);
    });
  } catch {
    errorBox(() => runSearch(q));
  }
}

async function renderLibrary() {
  const samples = await api("/api/samples").catch(() => []);
  const rows = [
    ...samples.map((s) => ({ ...s, source: "sample" })),
    ...state.library.filter((x) => x.source !== "sample"),
  ];
  if (!rows.length) {
    empty("Library is empty", "Songs you open will land here.", "Search for a song", () => setTab("search"));
    return;
  }
  work.innerHTML = `<div class="rows" id="lib"></div>`;
  rows.forEach((hit) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "row";
    b.innerHTML = `<div><strong>${esc(hit.title)}</strong><span>${esc(hit.artist)}${hit.sample || hit.source === "sample" ? ", sample" : ""}</span></div>`;
    b.onclick = () => (hit.source === "sample" || hit.sample ? openSample(hit.id) : openHit(hit));
    $("lib").appendChild(b);
  });
}

function renderSettings() {
  work.innerHTML = `
    <div class="settings-block">
      <h2>Translation</h2>
      <div class="setting"><b>Language</b><span>${langName(state.lang)}</span></div>
      <div class="choices" id="lang-choices"></div>
    </div>
    <div class="settings-block">
      <h2>Sources</h2>
      <div class="setting"><b>Lyric libraries</b><span>NetEase, QQ, Kugou, LRCLIB</span></div>
      <div class="setting"><b>Machine translation</b><span>Off</span></div>
    </div>
    <div class="settings-block">
      <h2>About</h2>
      <button class="row" type="button" id="go-privacy"><div><strong>Privacy</strong></div></button>
      <button class="row" type="button" id="go-terms"><div><strong>Terms</strong></div></button>
    </div>`;
  const box = $("lang-choices");
  [["en", "English"], ["zh", "Chinese"], ["ja", "Japanese"], ["ko", "Korean"]].forEach(([id, label]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "choice" + (state.lang === id ? " is-on" : "");
    b.textContent = label;
    b.onclick = () => {
      state.lang = id;
      localStorage.setItem("handline.lang", id);
      renderSettings();
    };
    box.appendChild(b);
  });
  $("go-privacy").onclick = () => setTab("privacy");
  $("go-terms").onclick = () => setTab("terms");
}

function renderLegal(kind) {
  if (kind === "privacy") {
    work.innerHTML = `<article class="legal"><h2>Privacy</h2>
      <p>Handline looks up song titles and artist names on public lyric libraries so it can show lyrics on this device.</p>
      <p>Search history and the library stay in this browser. No account is required.</p>
      <p>Lyrics and translations belong to their rights holders. Handline does not send lyric text to a translation service.</p></article>`;
  } else {
    work.innerHTML = `<article class="legal"><h2>Terms</h2>
      <p>Handline is a personal lyrics reader. Use it to view lyrics you are allowed to view.</p>
      <p>Human translations come from the lyric libraries that publish them. Handline does not invent a translation when none is found.</p></article>`;
  }
}

function esc(s) {
  return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

if (localStorage.getItem("handline.onboarded")) {
  $("onboarding").hidden = true;
  $("app").hidden = false;
  renderLibrary().then(() => {
    if (!state.current) openSample("sample-lamp");
    else setTab("now");
  });
} else {
  showOnboarding();
}
