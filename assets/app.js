/* ============================================================
   Modul Kuttab & Madrasah — audiobook interaktif
   Suara: rekaman MP3 narator (Gemini). Teks disorot per kalimat.
   ============================================================ */
(() => {
  "use strict";

  const $ = (s) => document.querySelector(s);
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };

  const ui = {
    home: $("#view-home"), reader: $("#view-reader"),
    heroAuthor: $("#heroAuthor"), heroStats: $("#heroStats"),
    homeList: $("#homeList"), resumeBtn: $("#resumeBtn"),
    rTitle: $("#rTitle"), rTitleBtn: $("#rTitleBtn"), rMeta: $("#rMeta"), rText: $("#rText"),
    rPrev: $("#rPrev"), rNext: $("#rNext"),
    player: $("#player"), pTitle: $("#pTitle"), pStatus: $("#pStatus"), pBar: $("#pBar"),
    pRem: $("#pRem"),
    cPlay: $("#cPlay"), cPrev: $("#cPrev"), cNext: $("#cNext"),
    cChPrev: $("#cChPrev"), cChNext: $("#cChNext"),
    pProg: $("#pProg"),
    cRate: $("#cRate"),
    drawer: $("#drawer"), drawerList: $("#drawerList"),
    toast: $("#toast"),
  };

  const state = {
    book: null,
    chapters: [],
    cache: new Map(),
    audioMap: {},
    id: null,
    items: [],
    spans: [],
    times: [],
    ayahAt: new Map(),
    autoDone: new Set(),
    idx: 0,
    rate: Number(localStorage.getItem("mk:rate")) || 1,
    playing: false,
    paused: false,
    loadingId: null,
    suppressHash: false,
    pendingPlay: false,
    mode: "none",
    audio: null,
    audioId: null,
    audioSec: 0,
    intro: null,
    titleAudio: null,
  };

  /* ---------------- util ---------------- */
  const fmtMinutes = (m) => {
    const h = Math.floor(m / 60), r = m % 60;
    if (!h) return `${r} menit`;
    return r ? `${h} jam ${r} menit` : `${h} jam`;
  };
  const num = (n) => n.toLocaleString("id-ID");

  let toastTimer;
  function toast(msg, ms = 2600) {
    ui.toast.textContent = msg;
    ui.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ui.toast.classList.remove("show"), ms);
  }

  /* ---------------- kalimat ---------------- */
  // Pemecah kalimat sadar konteks buku: rujukan [HR. …] utuh, singkatan tidak
  // memutus kalimat, penanda daftar ("1.", "b.") menempel ke kalimat sesudahnya.
  const ABBR = new Set(
    "hr qs hal hlm w ms m h no dll dsb vol ed jil cet terj tt yth saw swt ra rh bin binti ibn abd abdullah dr prof drs hj ny ust ustadz phd".split(" ")
  );

  function splitSentences(text) {
    const s = String(text);
    const out = [];
    let start = 0;
    let depth = 0;
    let i = 0;
    const push = (a, b) => {
      const t = s.slice(a, b).trim();
      if (t) out.push(t);
    };
    while (i < s.length) {
      const c = s[i];
      if (c === "[" || c === "(") depth++;
      else if (c === "]" || c === ")") depth = Math.max(0, depth - 1);
      if (!".!?…".includes(c)) { i++; continue; }

      let j = i;
      while (j < s.length && ".!?…".includes(s[j])) j++;
      let k = j;
      while (k < s.length && /["”’)\]']/.test(s[k])) k++;
      const atEnd = k >= s.length;
      const spaced = !atEnd && /\s/.test(s[k]);
      const nextPos = atEnd ? k : k + (s.slice(k).match(/^\s+/)?.[0].length || 0);
      const nextChar = atEnd ? "" : s[nextPos];

      const punctuation = s.slice(i, j);
      const hard = punctuation.includes("!") || punctuation.includes("?") || punctuation.includes("…");
      const before = s.slice(start, i);
      const rawLast = (before.match(/([^\s]+)$/) || [])[0] || "";
      const last = rawLast.replace(/[[(“"'‘]/g, "").replace(/[^\p{L}\p{N}.\-]/gu, "");
      const lowered = last.replace(/\./g, "").toLowerCase();
      const isAbbr = ABBR.has(lowered) || /^\d{1,2}$/.test(lowered) || /^[a-zA-Z]$/.test(lowered);

      const canSplit =
        spaced &&
        depth === 0 &&
        (hard || !isAbbr) &&
        (atEnd ||
          /[\p{Lu}\p{N}“"‘'(\[]/u.test(nextChar) ||
          /^(?:\d{1,2}|[a-zA-Z])\.\s+[\p{Lu}]/u.test(s.slice(nextPos)));

      if (!canSplit) { i = k; continue; }
      push(start, k);
      start = k;
      i = k;
    }
    if (start < s.length) push(start, s.length);

    // pecah kalimat yang kepanjangan agar sorotan tetap rapat
    const capped = [];
    for (const s2 of out) {
      if (s2.length <= 420) { capped.push(s2); continue; }
      let rest = s2;
      while (rest.length > 420) {
        let cut = rest.lastIndexOf("; ", 420);
        if (cut < 200) cut = rest.lastIndexOf(", ", 420);
        if (cut < 200) cut = rest.lastIndexOf(" ", 420);
        if (cut < 120) cut = 420;
        capped.push(rest.slice(0, cut + 1).trim());
        rest = rest.slice(cut + 1);
      }
      if (rest.trim()) capped.push(rest.trim());
    }
    return capped;
  }

  // simbol ﷺ tidak tersedia di banyak font web → tampilkan sebagai SAW
  const display = (t) =>
    t.replace(/\s*ﷺ\s*/g, " SAW ")
      .replace(/\s+([,.;:!?])/g, "$1")
      .replace(/\s{2,}/g, " ")
      .trim();

  /* ---------------- data ---------------- */
  async function boot() {
    try {
      const res = await fetch("data/book.json", { cache: "no-cache" });
      if (!res.ok) throw new Error(res.status);
      const book = await res.json();
      state.book = book;
      state.chapters = book.chapters;
      try {
        const a = await fetch("data/audio.json", { cache: "no-cache" });
        if (a.ok) state.audioMap = await a.json();
      } catch {}
      paintHome();
      route();
    } catch (e) {
      ui.homeList.innerHTML = `<p class="lede">Gagal memuat data buku (${e.message}).</p>`;
    }
  }

  function paintHome() {
    const b = state.book;
    ui.heroAuthor.textContent = b.author + ", " + b.publisher + ", " + b.year;
    ui.heroStats.textContent =
      `${state.chapters.length} bab, ${num(b.totalWords)} kata, sekitar ${fmtMinutes(b.totalMinutes)} dibacakan`;

    const last = LS.get("mk:last", null);
    if (last && last.id) {
      const ch = state.chapters.find((c) => c.id === last.id);
      if (ch) {
        ui.resumeBtn.hidden = false;
        ui.resumeBtn.textContent = `Lanjutkan: ${display(ch.title)}`;
        ui.resumeBtn.onclick = () => go(ch.id, true);
      }
    }

    const groups = [
      ["Kuttab", state.chapters.filter((c) => c.part === "Kuttab")],
      ["Madrasah", state.chapters.filter((c) => c.part === "Madrasah")],
    ];
    ui.homeList.innerHTML = "";
    for (const [name, list] of groups) {
      if (!list.length) continue;
      const sec = document.createElement("section");
      const head = document.createElement("div");
      head.className = "part-title";
      head.innerHTML = `<h2>${name}</h2><span>${list.length} bab, ${fmtMinutes(
        list.reduce((a, c) => a + c.minutes, 0)
      )}</span>`;
      const cards = document.createElement("div");
      cards.className = "cards";

      list.forEach((ch, i) => {
        const n = state.chapters.indexOf(ch) + 1;
        const card = document.createElement("button");
        card.className = "card";
        card.innerHTML = `
          <span class="card-num">${n}</span>
          <span class="card-body">
            <span class="card-title">${display(ch.title)}</span>
            <span class="card-sub">Halaman ${ch.page}, ${num(ch.words)} kata, sekitar ${ch.minutes} menit${
              state.audioMap[ch.id] ? "" : `<span class="card-off">Belum bersuara</span>`
            }</span>
          </span>`;
        card.onclick = () => go(ch.id, true);
        cards.append(card);
      });

      sec.append(head, cards);
      ui.homeList.append(sec);
    }

    // drawer
    ui.drawerList.innerHTML = "";
    for (const [name, list] of groups) {
      if (!list.length) continue;
      const label = document.createElement("div");
      label.className = "dl-part";
      label.textContent = name;
      ui.drawerList.append(label);
      list.forEach((ch) => {
        const b = document.createElement("button");
        b.className = "dl-item";
        b.dataset.id = ch.id;
        b.innerHTML = `<span>${display(ch.title)}</span>${state.audioMap[ch.id] ? "" : "<small>belum</small>"}`;
        b.onclick = () => { closeDrawer(); go(ch.id, true); };
        ui.drawerList.append(b);
      });
    }
  }

  /* ---------------- router ---------------- */
  function go(id, play) {
    state.pendingPlay = !!play;
    const target = "#/" + id;
    if (location.hash === target) { route(); return; }
    location.hash = target;
  }

  function route() {
    const id = (location.hash || "").replace(/^#\/?/, "");
    if (!id) {
      stop();
      ui.reader.hidden = true;
      ui.home.hidden = false;
      ui.player.hidden = true;
      document.title = "Modul Kuttab & Madrasah — Audiobook Interaktif";
      return;
    }
    showChapter(id);
  }

  async function showChapter(id) {
    if (!state.chapters.some((c) => c.id === id)) { location.hash = "#/"; return; }
    stop();
    const play = state.pendingPlay;
    state.pendingPlay = false;

    let data = state.cache.get(id);
    if (!data) {
      state.loadingId = id;
      try {
        const res = await fetch(`data/chapters/${id}.json`, { cache: "no-cache" });
        if (!res.ok) throw new Error(res.status);
        data = await res.json();
        state.cache.set(id, data);
      } catch (e) {
        toast("Gagal memuat bab. Coba muat ulang.");
        return;
      } finally {
        if (state.loadingId === id) state.loadingId = null;
      }
    }

    state.id = id;
    const ch = state.chapters.find((c) => c.id === id);

    ui.home.hidden = true;
    ui.reader.hidden = false;
    ui.player.hidden = false;
    ui.rTitle.textContent = display(ch.title);
    const titleLabel = titleSrc()
      ? "Putar judul bab: " + display(ch.title) + ", lalu mulai kalimat pertama"
      : "Mulai dari kalimat pertama";
    ui.rTitleBtn?.setAttribute("aria-label", titleLabel);
    ui.rTitleBtn?.setAttribute("title", titleLabel);
    ui.rMeta.textContent = `Bab ${state.chapters.indexOf(ch) + 1}, ${ch.part}. Halaman ${ch.page}, ${num(ch.words)} kata, sekitar ${ch.minutes} menit.`;
    ui.pTitle.textContent = display(ch.title);
    ui.pStatus.textContent = "siap";
    document.title = display(ch.title) + " — Modul Kuttab";
    drawerActive(id);
    updateChapterNav();
    window.scrollTo({ top: 0, behavior: "auto" });

    buildText(data);
    const info = state.audioMap[id];
    state.mode = info ? "mp3" : "none";
    state.audioSec = info ? info.t : 0;
    computeTimes();
    if (state.mode === "mp3") {
      // timing per kalimat hasil alignment (jeda napas) bila tersedia
      try {
        const r = await fetch(`assets/audio/chapters/${id}.times.json?b=${info.b || 0}`, { cache: "no-cache" });
        if (r.ok) {
          const j = await r.json();
          if (Array.isArray(j.times) && j.times.length === state.items.length) {
            state.times = j.times;
            if (j.dur) state.audioSec = j.dur;
          }
        }
      } catch {}
    }
    const saved = LS.get("mk:pos:" + id, null);
    const fresh = !saved || ((saved.idx ?? 0) === 0 && !Number(saved.t));
    select(Math.min(saved?.idx ?? 0, Math.max(0, state.items.length - 1)), false);
    if (state.mode === "mp3") {
      const a = ensureAudio();
      const src = `assets/audio/chapters/${id}.mp3?b=${info.b || 0}`;
      if (!a.src.endsWith(src)) a.src = src;
      state.audioId = id;
      a.playbackRate = state.rate;
      const t = Number(saved?.t);
      a.currentTime = t > 0 && t < state.audioSec - 2 ? t : (state.times[state.idx] || 0);
    }
    updateBar();

    if (play) {
      // mulai dari awal → judul bab dulu, baru kalimat pertama
      if (fresh && !playIntro(() => speak(0))) speak(state.idx);
    }
    if (location.hash !== "#/" + id) {
      state.suppressHash = true;
      location.hash = "#/" + id;
    }
  }

  function buildText(data) {
    stopAyah();
    ui.rText.innerHTML = "";
    state.items = [];
    state.spans = [];

    // blok teks Arab (Qur'an/hadits) tidak ikut dihitung sebagai kalimat,
    // jadi timing MP3 dan sorotan tetap pada teks Indonesia.
    const ayahs = Array.isArray(data.arabic) ? data.arabic.filter((a) => a && a.anchor && a.text) : [];
    const used = new Set();
    state.ayahAt = new Map();
    state.autoDone = new Set();

    const figures = Array.isArray(data.figures)
      ? data.figures.filter((f) => f && Array.isArray(f.items) && f.items.length)
      : [];

    data.paragraphs.forEach((para, pi) => {
      figures.filter((f) => f.before === pi).forEach((f) => ui.rText.append(flowFigure(f)));
      const p = document.createElement("p");
      const blocks = [];
      const ss = splitSentences(para);
      const paraStart = state.items.length;
      ss.forEach((s, j) => {
        const i = state.items.length;
        // satu kalimat bisa memuat beberapa rujukan berbeda — petakan semuanya.
        // blok ber-anchor sama tapi ref sama pula = ayat yang sama di tempat lain,
        // dipasangkan satu per kemunculan; ref berbeda (satu bracket dua surah)
        // ikut bersama di kemunculan yang sama.
        const claimed = new Set();
        ayahs.forEach((a, k) => {
          if (used.has(k) || !s.includes(a.anchor)) return;
          const key = a.anchor + "\u0000" + a.ref;
          if (claimed.has(key)) return;
          claimed.add(key);
          used.add(k);
          blocks.push({ a, at: i });
        });
        state.items.push({ text: s, paraStart });
        const span = document.createElement("span");
        span.className = "s";
        span.textContent = display(s) + " ";
        span.dataset.i = String(i);
        span.onclick = () => {
          if (state.mode === "mp3") speak(i);
          else { select(i, false); belumBersuara(); }
        };
        state.spans.push(span);
        p.append(span);
      });
      if (p.childNodes.length) {
        for (const { a, at } of blocks) {
          const fig = ayahBlock(a);
          ui.rText.append(fig);
          // tilawah otomatis: diputar SEBELUM arti ayatnya. Kalau rujukan berupa
          // kalimat sendiri di ujung paragraf (mayoritas), majukan ke awal kutipan
          // arti di paragraf itu supaya Arabic dulu, baru artinya.
          if (a.kind !== "hadis" && Array.isArray(a.audio) && a.audio.length && fig._lines) {
            const target = pureRujukan(ss[at - paraStart])
              ? paraStart + artiOffset(ss, at - paraStart)
              : at;
            if (target !== at) state.items[at].ayahTarget = target;
            if (!state.ayahAt.has(target)) state.ayahAt.set(target, []);
            state.ayahAt.get(target).push({ a, fig, lines: fig._lines, btn: fig._btn });
          }
        }
        ui.rText.append(p);
      }
    });

    if (!state.items.length) {
      const note = document.createElement("p");
      note.className = "gloss";
      note.textContent = "Bab ini berupa tabel/gambar pada buku asli, sehingga tidak bisa dibacakan.";
      ui.rText.append(note);
    }
  }

  const ICO_PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.6v12.8L19 12z" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>';
  const ICO_PAUSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8.2" y="6" width="2.8" height="12" rx="1.4" fill="currentColor"/><rect x="13" y="6" width="2.8" height="12" rx="1.4" fill="currentColor"/></svg>';
  function ayahIcon(btn, playing) {
    btn.innerHTML = playing ? ICO_PAUSE : ICO_PLAY;
    btn.setAttribute("aria-label", playing ? "Jeda tilawah ayat" : "Putar tilawah ayat");
  }

  function flowFigure(f) {
    const fig = document.createElement("figure");
    fig.className = "flow";
    fig.setAttribute("role", "img");
    fig.setAttribute("aria-label", "Skema alur: " + f.items.join(", lalu "));
    f.items.forEach((label, i) => {
      if (i) {
        const arrow = document.createElement("span");
        arrow.className = "flow-arrow";
        arrow.setAttribute("aria-hidden", "true");
        arrow.innerHTML = '<svg viewBox="0 0 28 12"><path d="M1 6h24M20.5 1.5 27 6l-6.5 4.5"/></svg>';
        fig.append(arrow);
      }
      const node = document.createElement("span");
      node.className = "flow-node";
      node.textContent = label;
      fig.append(node);
    });
    return fig;
  }

  function ayahBlock(a) {
    const fig = document.createElement("figure");
    fig.className = "ayah" + (a.kind === "hadis" ? " hadis" : "");
    fig.dir = "rtl";
    fig.lang = "ar";

    const head = document.createElement("div");
    head.className = "ayah-head";

    const cap = document.createElement("figcaption");
    cap.textContent = a.ref || "";
    if (a.src) cap.title = a.src;
    head.append(cap);

    const body = document.createElement("div");
    body.className = "ayah-body";

    const lines = [];
    const list = Array.isArray(a.ayahs) && a.ayahs.length ? a.ayahs : [{ k: "", t: a.text || "" }];
    for (const ay of list) {
      const p = document.createElement("p");
      p.className = "ayah-line";
      p.textContent = ay.t;
      if (ay.k) {
        const n = document.createElement("span");
        n.className = "ayah-num";
        n.dir = "ltr";
        n.textContent = ay.k.split(":")[1];
        p.append(n);
      }
      lines.push(p);
      body.append(p);
    }

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ayah-play";
    ayahIcon(btn, false);
    btn.title = "Putar tilawah";
    btn.setAttribute("aria-label", "Putar tilawah ayat");
    btn.onclick = () => playAyahs(a.audio, btn, lines);
    if (Array.isArray(a.audio) && a.audio.length) head.append(btn);

    fig.append(head, body);
    fig._btn = Array.isArray(a.audio) && a.audio.length ? btn : null;
    fig._lines = lines;
    return fig;
  }

  /* ---------------- tilawah per ayat (quran.com) ---------------- */
  const ayahAudio = document.createElement("audio");
  ayahAudio.preload = "none";
  let ayahJob = null;

  function stopAyah() {
    if (!ayahJob) return;
    ayahAudio.onended = null;
    ayahAudio.pause();
    ayahAudio.removeAttribute("src");
    ayahJob.btn.classList.remove("on");
    ayahIcon(ayahJob.btn, false);
    for (const p of ayahJob.lines) p.classList.remove("on");
    ayahJob = null;
  }

  function playAyahs(files, btn, lines) {
    if (ayahJob && ayahJob.btn === btn) { stopAyah(); return; }
    if (autoJob) { autoSession++; stopAutoAyah(); }
    stopAyah();
    if (state.playing) pause();

    const job = { files, i: 0, btn, lines };
    ayahJob = job;
    btn.classList.add("on");
    ayahIcon(btn, true);

    const step = () => {
      if (ayahJob !== job) return;
      if (job.i >= job.files.length) { stopAyah(); return; }
      for (const [k, p] of job.lines.entries()) p.classList.toggle("on", k === job.i);
      ayahAudio.src = job.files[job.i++];
      ayahAudio.play().catch(() => { stopAyah(); toast("Audio ayat gagal dimuat."); });
    };

    ayahAudio.onended = step;
    step();
  }

  /* ---------------- tilawah otomatis saat narasi melewati ayat ---------------- */
  // Narasi (MP3/TTS) dijeda begitu kalimat yang memuat rujukan ayat selesai,
  // lalu klip tilawah diputar berurutan, setelah itu narasi lanjut sendiri.
  const autoAudio = document.createElement("audio");
  autoAudio.preload = "auto";
  let autoJob = null;

  /* iPhone/Safari menolak play() yang dipicu event handler (bukan ketukan
     langsung), sehingga tilawah otomatis tidak berbunyi di ponsel.
     "Blessing": pada ketukan pertama kedua elemen ini diputar senyap sesaat
     supaya setelahnya boleh diputar otomatis oleh aplikasi. */
  const SILENCE = "data:audio/mpeg;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjYzLjE2LjEwMAAAAAAAAAAAAAAA//OExAAAAAAAAAAAAEluZm8AAAAPAAAACwAABOAAOzs7Ozs7Ozs7Tk5OTk5OTk5OYmJiYmJiYmJidnZ2dnZ2dnZ2iYmJiYmJiYmJnZ2dnZ2dnZ2dsbGxsbGxsbGxxMTExMTExMTE2NjY2NjY2NjY7Ozs7Ozs7Ozs////////////AAAAAExhdmM2My4yNAAAAAAAAAAAAAAAAALzwAAAAAAAAATg9CmXdAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA//NExAAAAANIAAAAAExBTUU0LjBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTQu//NExFMAAANIAAAAADBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTQu//NExKYAAANIAAAAADBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTQu//NExKwAAANIAAAAADBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTQu//NExKwAAANIAAAAADBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTQu//NExKwAAANIAAAAADBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTQu//NExKwAAANIAAAAADBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTQu//NExKwAAANIAAAAADBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTQu//NExKwAAANIAAAAADBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTQu//NExKwAAANIAAAAADBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTQu//NExKwAAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//NExKwAAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV";
  let mediaBlessed = false;
  function blessMedia() {
    if (mediaBlessed) return;
    mediaBlessed = true;
    for (const el of [ayahAudio, autoAudio]) {
      try {
        const vol = el.volume;
        el.volume = 0;
        el.src = SILENCE;
        const p = el.play();
        const done = () => {
          if (el.src === SILENCE || el.currentSrc === SILENCE) {
            el.pause();
            el.removeAttribute("src");
          }
          el.volume = vol;
        };
        if (p && p.then) p.then(done, done);
      } catch {}
    }
  }
  document.addEventListener("pointerdown", blessMedia, true);
  document.addEventListener("keydown", blessMedia, true);
  let autoSession = 0;

  function stopAutoAyah() {
    const job = autoJob;
    if (!job) return;
    autoJob = null;
    autoAudio.onended = null;
    autoAudio.pause();
    autoAudio.removeAttribute("src");
    if (job.cur) {
      for (const p of job.cur.lines) p.classList.remove("on");
      if (job.cur.btn) {
        job.cur.btn.classList.remove("on");
        ayahIcon(job.cur.btn, false);
      }
    }
  }

  function cancelAutoAyah() {
    if (!autoJob) return false;
    autoSession++;
    stopAutoAyah();
    state.playing = false;
    state.paused = true;
    paintPlay(false);
    savePos();
    return true;
  }

  // sekali putar per kalimat; kalau pengguna mengulang dari awal, tidak diputar lagi
  function takeAyah(i) {
    const list = state.ayahAt.get(i);
    if (!list || !list.length || state.autoDone.has(i)) return null;
    state.autoDone.add(i);
    return list;
  }

  // kalimat yang isinya hanya tanda ayat, mis. "[QS. Al-Furqan: 74]"
  function pureRujukan(s) {
    return (s || "").replace(/\[[^\]]*\]/g, " ").trim() === "";
  }

  // awal kutipan arti di dalam paragraf (0 = awal paragraf)
  function artiOffset(ss, j) {
    if (j <= 0) return 0;
    if (/^[“"‘(]/.test(ss[0].trim())) return 0; // paragraf memang mulai dengan kutipan
    for (let k = 0; k < j; k++) if (ss[k].includes("“")) return k;
    return 0;
  }

  // klik pada tanda ayat → ikuti ke awal artinya supaya tilawah ikut diputar
  function resolveRujukan(i) {
    const it = state.items[i];
    if (!it || it.ayahTarget == null) return i;
    return state.autoDone.has(it.ayahTarget) ? i : it.ayahTarget;
  }

  function startAutoAyah(list, onDone) {
    stopAyah();
    stopAutoAyah();
    const job = { queue: [], i: 0, cur: null, onDone };
    for (const b of list) b.a.audio.forEach((src, k) => job.queue.push({ src, b, k }));
    if (!job.queue.length) { if (onDone) onDone(); return; }
    autoJob = job;

    const focus = (b) => {
      if (job.cur && job.cur !== b) {
        for (const p of job.cur.lines) p.classList.remove("on");
        if (job.cur.btn) {
          job.cur.btn.classList.remove("on");
          ayahIcon(job.cur.btn, false);
        }
      }
      job.cur = b;
      if (b.btn) {
        b.btn.classList.add("on");
        ayahIcon(b.btn, true);
      }
      const r = b.fig.getBoundingClientRect();
      if (r.top < 90 || r.bottom > window.innerHeight - 110) {
        b.fig.scrollIntoView({ block: "center", behavior: "smooth" });
      }
      ui.pStatus.textContent = "Tilawah " + (b.a.ref || "ayat");
      toast("Tilawah " + (b.a.ref || "ayat") + " — narasi dijeda", 2200);
    };

    const step = () => {
      if (autoJob !== job) return;
      if (job.i >= job.queue.length) {
        const done = job.onDone;
        stopAutoAyah();
        if (done) done();
        return;
      }
      const q = job.queue[job.i++];
      if (job.cur !== q.b) focus(q.b);
      q.b.lines.forEach((p, k) => p.classList.toggle("on", k === q.k));
      autoAudio.src = q.src;
      autoAudio.play().catch((err) => {
        if (err && err.name === "NotAllowedError") {
          // autoplay ditolak perangkat — jangan bakar antrean; minta ketukan
          cancelAutoAyah();
          toast("Ketuk layar sekali lagi untuk mengizinkan tilawah.", 3000);
          return;
        }
        toast("Audio ayat gagal dimuat.");
        step();
      });
    };

    state.playing = true;
    state.paused = false;
    paintPlay(true);
    autoAudio.onended = step;
    step();
  }

  /* estimasi waktu mulai tiap kalimat untuk mode MP3 (proporsi jumlah karakter) */
  function computeTimes() {
    const total = state.items.reduce((a, it) => a + it.text.length, 0) || 1;
    const scale = state.audioSec / total;
    let acc = 0;
    state.times = state.items.map((it) => {
      const t = acc * scale;
      acc += it.text.length;
      return t;
    });
  }

  let scrub = false;

  // geser rel waktu: lompat ke posisi audio, tanpa memutar ulang tilawah terlewati
  function seekTo(clientX) {
    const a = state.audio;
    const dur = state.audioSec || a?.duration || 0;
    if (!a || !dur) return;
    if (state.intro) {
      cancelIntro();
      state.playing = false;
      state.paused = true;
      paintPlay(false);
    }
    const r = ui.pProg.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    const t = ratio * dur;
    a.currentTime = t;
    let i = 0;
    for (let k = 0; k < state.times.length; k++) if (state.times[k] <= t + 0.05) i = k;
    if (i !== state.idx) {
      for (let k = state.idx; k < i; k++) if (state.ayahAt.has(k)) state.autoDone.add(k);
      select(i, false);
    }
    setBar(ratio * 100);
  }

  function bindSeek() {
    if (!ui.pProg) return;
    ui.pProg.addEventListener("pointerdown", (e) => {
      if (state.mode !== "mp3") return;
      e.preventDefault();
      scrub = true;
      try { ui.pProg.setPointerCapture?.(e.pointerId); } catch {}
      seekTo(e.clientX);
    });
    ui.pProg.addEventListener("pointermove", (e) => { if (scrub) seekTo(e.clientX); });
    const end = () => { scrub = false; };
    ui.pProg.addEventListener("pointerup", end);
    ui.pProg.addEventListener("pointercancel", end);
    ui.pProg.addEventListener("keydown", (e) => {
      if (state.mode !== "mp3" || !state.audio) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      const step = e.key === "ArrowRight" ? 10 : -10;
      const dur = state.audioSec || state.audio.duration || 0;
      state.audio.currentTime = Math.min(dur, Math.max(0, state.audio.currentTime + step));
    });
  }

  /* ---------------- intro judul bab ---------------- */
  // File judul terpisah: diputar sampai selesai, lalu lanjut ke kalimat pertama.
  function titleSrc() {
    const info = state.audioMap[state.id];
    return info && Number(info.j) > 0 ? `assets/audio/judul/${state.id}.mp3?b=${info.j}` : "";
  }

  function ensureTitleAudio() {
    if (state.titleAudio) return state.titleAudio;
    const a = new Audio();
    a.preload = "metadata";
    a.addEventListener("play", () => {
      if (!state.intro) return;
      state.playing = true;
      state.paused = false;
      paintPlay(true);
      updateBar();
    });
    a.addEventListener("pause", () => {
      if (!state.intro || a.ended) return;
      state.playing = false;
      state.paused = true;
      paintPlay(false);
    });
    a.addEventListener("ended", () => {
      const intro = state.intro;
      if (!intro || intro.audio !== a) return;
      state.intro = null;
      state.playing = false;
      paintPlay(false);
      if (intro.next) intro.next();
    });
    a.addEventListener("error", () => {
      const intro = state.intro;
      if (!intro || intro.audio !== a) return;
      state.intro = null;
      state.playing = false;
      paintPlay(false);
      if (intro.next) intro.next();
    });
    state.titleAudio = a;
    return a;
  }

  function cancelIntro() {
    const intro = state.intro;
    if (!intro) return;
    state.intro = null;
    try { intro.audio.pause(); } catch {}
  }

  // true = intro tersedia dan mulai diputar; false = tidak ada file judul
  function playIntro(next) {
    const src = titleSrc();
    if (!src) return false;
    const a = ensureTitleAudio();
    state.intro = { audio: a, next };
    if (!a.src.endsWith(src)) a.src = src;
    a.playbackRate = state.rate;
    try { a.currentTime = 0; } catch {}
    state.playing = true;
    state.paused = false;
    paintPlay(true);
    updateBar();
    a.play().catch(() => {
      if (!state.intro || state.intro.audio !== a) return;
      state.intro = null;
      state.playing = false;
      paintPlay(false);
      updateBar();
      toast("Ketuk tombol putar lagi untuk mengizinkan suara.");
    });
    return true;
  }

  function playFromStart() {
    if (!state.items.length) return;
    autoSession++;
    stopAutoAyah();
    stopAyah();
    cancelIntro();
    if (state.audio) {
      state.audio.pause();
      state.audio.currentTime = 0;
    }
    state.playing = false;
    state.paused = false;
    select(0, false);
    if (state.mode !== "mp3") { belumBersuara(); return; }
    if (!playIntro(() => speak(0))) speak(0);
  }

  function ensureAudio() {
    if (state.audio) return state.audio;
    const a = new Audio();
    a.preload = "metadata";
    a.addEventListener("play", () => {
      if (autoJob || state.intro) return;
      if (state.id) {
        state.playing = true;
        state.paused = false;
        paintPlay(true);
      }
    });
    a.addEventListener("pause", () => {
      if (autoJob || state.intro) return;
      if (state.id && !a.ended) {
        state.playing = false;
        state.paused = true;
        paintPlay(false);
        savePos();
      }
    });
    a.addEventListener("ended", () => {
      if (!state.id || autoJob) return;
      // ayat di kalimat-kalimat penutup tetap diputar sebelum bab ditutup
      const lists = [];
      for (let k = state.idx; k < state.items.length; k++) {
        const l = takeAyah(k);
        if (l) lists.push(...l);
      }
      if (lists.length) {
        const ch = state.id;
        startAutoAyah(lists, () => {
          if (state.id === ch) finishChapter();
        });
        return;
      }
      finishChapter();
    });
    a.addEventListener("error", () => {
      if (!state.id || state.mode !== "mp3" || !a.src) return;
      toast("Audio bab ini gagal dimuat — coba muat ulang halaman.");
      state.playing = false;
      paintPlay(false);
    });
    a.addEventListener("timeupdate", () => {
      if (state.mode !== "mp3" || !state.times.length || a.seeking || autoJob) return;
      const dur = state.audioSec || a.duration || 0;
      if (dur > 0) setBar((a.currentTime / dur) * 100);
      paintRem();
      if (scrub) return;
      const t = a.currentTime;
      let i = state.times.length - 1;
      while (i > 0 && state.times[i] > t + 0.15) i--;
      if (i === state.idx) return;

      // tilawah dulu, baru artinya: narasi dijeda SEBELUM arti dibacakan
      if (i > state.idx && !autoJob) {
        const l = takeAyah(i);
        if (l) {
          const ch = state.id;
          a.pause();
          startAutoAyah(l, () => {
            if (state.id !== ch || state.mode !== "mp3") return;
            select(i);
            a.currentTime = state.times[i] || 0;
            a.play().catch(() => {});
          });
          return;
        }
        // rujukan pada kalimat yang terlewati saat lompatan waktu
        const lists = [];
        for (let k = state.idx; k < i; k++) {
          const l2 = takeAyah(k);
          if (l2) lists.push(...l2);
        }
        if (lists.length) {
          const ch = state.id;
          a.pause();
          startAutoAyah(lists, () => {
            if (state.id !== ch || state.mode !== "mp3") return;
            select(i);
            a.currentTime = state.times[i] || 0;
            a.play().catch(() => {});
          });
          return;
        }
      }
      select(i);
    });
    state.audio = a;
    return a;
  }

  /* ---------------- pemutar ---------------- */
  function clearPaint() {
    state.spans.forEach((s) => s.classList.remove("on"));
  }

  function select(i, scroll = true) {
    if (!state.items.length) return;
    i = Math.max(0, Math.min(i, state.items.length - 1));
    state.idx = i;
    clearPaint();
    const span = state.spans[i];
    if (!span) return;
    span.classList.add("on");
    if (scroll) {
      const r = span.getBoundingClientRect();
      if (r.top < 90 || r.bottom > window.innerHeight - 110) {
        span.scrollIntoView({ block: "center", behavior: "smooth" });
      }
    }
    updateBar();
    savePos();
  }

  function updateBar() {
    const dur = state.audioSec || 0;
    const p = state.mode === "mp3" && dur > 0 && state.audio
      ? (state.audio.currentTime / dur) * 100
      : state.items.length ? ((state.idx + 1) / state.items.length) * 100 : 0;
    setBar(p);
    ui.pStatus.textContent = state.intro
      ? "judul bab"
      : !state.items.length
      ? "tanpa teks"
      : state.mode === "mp3"
        ? `MP3, kalimat ${state.idx + 1} dari ${state.items.length}`
        : `belum bersuara, kalimat ${state.idx + 1} dari ${state.items.length}`;
    paintRem();
  }

  function setBar(p) {
    const v = Math.min(100, Math.max(0, p));
    ui.pBar.style.width = v.toFixed(2) + "%";
    ui.pProg?.setAttribute("aria-valuenow", String(Math.round(v)));
  }

  function clock(sec) {
    const s = Math.max(0, Math.round(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
  }

  // sisa waktu di pemutar
  let remLast = -1;
  function paintRem() {
    if (!ui.pRem) return;
    if (state.mode !== "mp3" || !state.audioSec) {
      remLast = -1;
      ui.pRem.hidden = true;
      ui.pRem.textContent = "";
      return;
    }
    const left = Math.max(0, Math.round(state.audioSec - (state.audio?.currentTime || 0)));
    ui.pRem.hidden = false;
    if (left === remLast) return;
    remLast = left;
    ui.pRem.textContent = clock(left);
  }

  function savePos() {
    if (!state.id) return;
    const t = state.mode === "mp3" && state.audio && state.audioId === state.id
      ? Math.floor(state.audio.currentTime)
      : undefined;
    LS.set("mk:pos:" + state.id, { idx: state.idx, t, at: Date.now() });
    LS.set("mk:last", { id: state.id, idx: state.idx, at: Date.now() });
  }

  function speak(i) {
    if (!state.items.length) return;
    if (state.mode !== "mp3") { belumBersuara(); return; }
    cancelIntro();
    speakMp3(i);
  }

  // bab tanpa rekaman Sadaltager: teks tetap bisa dibaca, tanpa suara
  let belumWarned = "";
  function belumBersuara() {
    select(state.idx);
    if (belumWarned !== state.id) {
      belumWarned = state.id;
      toast("Bab ini belum bersuara — rekamannya sedang disiapkan.", 3000);
    }
  }

  function speakMp3(i) {
    const a = ensureAudio();
    if (!a.src) return;
    i = Math.max(0, Math.min(i, state.items.length - 1));
    i = resolveRujukan(i);
    select(i);
    a.playbackRate = state.rate;

    // tilawah dulu, baru artinya
    const list = takeAyah(i);
    if (list) {
      const ch = state.id;
      startAutoAyah(list, () => {
        if (state.id !== ch || state.mode !== "mp3") return;
        a.currentTime = state.times[i] || 0;
        a.play().catch(() => {});
      });
      return;
    }

    a.currentTime = state.times[i] || 0;
    a.play().catch(() => {
      toast("Ketuk tombol putar lagi untuk mengizinkan suara.");
    });
  }

  function stop() {
    autoSession++;
    stopAutoAyah();
    cancelIntro();
    if (state.audio) state.audio.pause();
    state.playing = false;
    state.paused = false;
    paintPlay(false);
    if (state.id) savePos();
  }

  function pause() {
    cancelAutoAyah();
    if (state.intro) state.intro.audio.pause();
    else if (state.audio) state.audio.pause();
    state.playing = false;
    state.paused = true;
    paintPlay(false);
    savePos();
  }

  function toggle() {
    if (autoJob) { cancelAutoAyah(); return; }
    if (state.intro) {
      const a = state.intro.audio;
      if (a.paused) a.play().catch(() => {
        toast("Ketuk tombol putar lagi untuk mengizinkan suara.");
      });
      else a.pause();
      return;
    }
    if (state.mode === "mp3") {
      const a = ensureAudio();
      if (!a.src) { speak(state.idx); return; }
      if (a.paused) {
        // berhenti tepat di kalimat rujukan yang belum diputar → tilawah dulu
        if (state.ayahAt.has(state.idx) && !state.autoDone.has(state.idx)) { speak(state.idx); return; }
        a.play().catch(() => {});
      }
      else a.pause();
      return;
    }
    belumBersuara();
  }

  function paintPlay(on) {
    ui.player.classList.toggle("playing", on);
    ui.cPlay.setAttribute("aria-label", on ? "Jeda" : "Putar");
  }

  function finishChapter() {
    state.playing = false;
    paintPlay(false);
    LS.set("mk:done:" + state.id, true);
    const n = state.chapters.findIndex((c) => c.id === state.id);
    const next = state.chapters[n + 1];
    if (next) {
      if (!state.audioMap[next.id]) {
        toast("Bab berikutnya belum bersuara — rekamannya sedang disiapkan.", 3500);
        ui.pStatus.textContent = "selesai";
        return;
      }
      toast("Lanjut: " + display(next.title));
      setTimeout(() => go(next.id, true), 700);
    } else {
      toast("Alhamdulillah, buku selesai dibacakan.");
      ui.pStatus.textContent = "selesai";
    }
  }

  function step(delta) {
    if (!state.items.length) return;
    const wasPlaying = state.playing;
    if (autoJob) { autoSession++; stopAutoAyah(); }
    if (state.intro) { cancelIntro(); state.playing = false; state.paused = false; paintPlay(false); }
    const target = Math.max(0, Math.min(state.idx + delta, state.items.length - 1));
    if (wasPlaying) {
      speak(target);
    } else {
      select(target);
      if (state.mode === "mp3" && state.audio?.src) state.audio.currentTime = state.times[target] || 0;
    }
  }

  function chapterStep(delta) {
    const n = state.chapters.findIndex((c) => c.id === state.id);
    const target = state.chapters[n + delta];
    if (!target) return;
    go(target.id, true);
  }

  /* tombol navigasi bab: nama bab tujuan + status aktif */
  function updateChapterNav() {
    const n = state.chapters.findIndex((c) => c.id === state.id);
    const prev = n > 0 ? state.chapters[n - 1] : null;
    const next = state.chapters[n + 1] || null;
    paintNav(ui.rPrev, prev, "Awal buku");
    paintNav(ui.rNext, next, "Akhir buku");
    if (ui.cChPrev) ui.cChPrev.disabled = !prev;
    if (ui.cChNext) ui.cChNext.disabled = !next;
  }

  function paintNav(btn, ch, empty) {
    if (!btn) return;
    const label = btn.querySelector(".nav-txt b");
    btn.disabled = !ch;
    if (label) label.textContent = ch ? display(ch.title) : empty;
    if (ch) btn.setAttribute("aria-label", btn.id === "rPrev" ? "Bab sebelumnya: " + display(ch.title) : "Bab berikutnya: " + display(ch.title));
    else btn.removeAttribute("aria-label");
  }

  /* ---------------- tema, ukuran huruf ---------------- */
  function applyTheme(t) {
    document.documentElement.dataset.theme = t;
    $("#themeBtn").setAttribute("aria-label", t === "light" ? "Pakai tema gelap" : "Pakai tema terang");
    document.querySelector('meta[name="theme-color"]').content = t === "light" ? "#f6f3ec" : "#0c0e11";
  }
  function cycleSize() {
    const sizes = ["18px", "19.5px", "21.5px"];
    const idx = Number(localStorage.getItem("mk:size") || 1);
    const next = (idx + 1) % sizes.length;
    localStorage.setItem("mk:size", String(next));
    document.documentElement.style.setProperty("--prose", sizes[next]);
  }

  function drawerActive(id) {
    ui.drawerList.querySelectorAll(".dl-item").forEach((b) => {
      const on = b.dataset.id === id;
      b.classList.toggle("active", on);
      if (on) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
  }
  function openDrawer() { ui.drawer.hidden = false; }
  function closeDrawer() { ui.drawer.hidden = true; }

  /* ---------------- event ---------------- */
  bindSeek();
  ui.cPlay.onclick = toggle;
  if (ui.rTitleBtn) ui.rTitleBtn.onclick = playFromStart;
  ui.cPrev.onclick = () => step(-1);
  ui.cNext.onclick = () => step(1);
  ui.cChPrev.onclick = () => chapterStep(-1);
  ui.cChNext.onclick = () => chapterStep(1);
  ui.rPrev.onclick = () => chapterStep(-1);
  ui.rNext.onclick = () => chapterStep(1);
  $("#startBtn").onclick = () => {
    const first = state.chapters.find((c) => state.audioMap[c.id]) || state.chapters[0];
    go(first.id, true);
  };
  $("#menuBtn").onclick = openDrawer;
  $("#drawerClose").onclick = closeDrawer;
  ui.drawer.onclick = (e) => { if (e.target === ui.drawer) closeDrawer(); };
  $("#themeBtn").onclick = () => {
    const t = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    localStorage.setItem("mk:theme", t);
    applyTheme(t);
  };
  $("#sizeBtn").onclick = cycleSize;

  ui.cRate.onchange = () => {
    state.rate = Number(ui.cRate.value);
    localStorage.setItem("mk:rate", String(state.rate));
    if (state.audio) state.audio.playbackRate = state.rate;
  };

  window.addEventListener("hashchange", () => {
    if (state.suppressHash) { state.suppressHash = false; return; }
    route();
  });

  document.addEventListener("keydown", (e) => {
    if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || "")) return;
    if (e.code === "Space") { e.preventDefault(); toggle(); }
    else if (e.key === "ArrowRight") { e.preventDefault(); step(1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); step(-1); }
    else if (e.key === "Escape") closeDrawer();
  });

  window.addEventListener("beforeunload", () => {
    if (state.audio) state.audio.pause();
    if (state.titleAudio) state.titleAudio.pause();
  });

  // terapkan preferensi
  applyTheme(localStorage.getItem("mk:theme") || "dark");
  {
    const sizes = ["18px", "19.5px", "21.5px"];
    const idx = Number(localStorage.getItem("mk:size") || 1);
    document.documentElement.style.setProperty("--prose", sizes[idx]);
  }
  ui.cRate.value = String(state.rate);

  boot();
})();
