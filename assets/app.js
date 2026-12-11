// Pemutar audiobook: membaca data/book.json lalu memutar bab berurutan.
const $ = (id) => document.getElementById(id);
const audio = $("audio");

let book = null;
let chapters = [];
let index = 0;

const fmt = (s) => {
  if (!Number.isFinite(s)) return "0:00";
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, "0")}`;
};

function showEmpty() {
  $("player").hidden = true;
  $("chapters").hidden = true;
  $("empty").hidden = false;
}

function render() {
  $("player").hidden = false;
  $("empty").hidden = true;
  $("title").textContent = book.title || "Tanpa judul";
  $("author").textContent = book.author || "";
  const cover = $("cover");
  if (book.cover) {
    cover.src = book.cover;
    cover.hidden = false;
  } else {
    cover.hidden = true;
  }

  const list = $("list");
  list.innerHTML = "";
  chapters.forEach((c, i) => {
    const li = document.createElement("li");
    const name = document.createElement("b");
    name.textContent = c.title || `Bab ${i + 1}`;
    const dur = document.createElement("span");
    dur.textContent = c.duration ? fmt(c.duration) : "";
    li.append(name, dur);
    li.onclick = () => load(i, true);
    list.append(li);
  });
  $("chapters").hidden = chapters.length < 1;
}

function load(i, play) {
  if (!chapters.length) return;
  index = (i + chapters.length) % chapters.length;
  audio.src = chapters[index].file;
  audio.load();
  [...$("list").children].forEach((el, n) =>
    el.classList.toggle("active", n === index)
  );
  $("status").textContent = chapters[index].title || "";
  if (play) audio.play().catch(() => {});
}

function toggle() {
  if (!audio.src) return;
  if (audio.paused) audio.play().catch(() => {});
  else audio.pause();
}

audio.addEventListener("play", () => ($("play").textContent = "⏸"));
audio.addEventListener("pause", () => ($("play").textContent = "▶"));
audio.addEventListener("ended", () => {
  if (index < chapters.length - 1) load(index + 1, true);
});
audio.addEventListener("loadedmetadata", () => {
  $("dur").textContent = fmt(audio.duration);
  if (chapters[index] && !chapters[index].duration) {
    chapters[index].duration = audio.duration;
    const el = $("list").children[index];
    if (el) el.lastChild.textContent = fmt(audio.duration);
  }
});
audio.addEventListener("timeupdate", () => {
  $("cur").textContent = fmt(audio.currentTime);
  const p = audio.duration ? (audio.currentTime / audio.duration) * 1000 : 0;
  $("seek").value = String(p);
});
$("seek").addEventListener("input", (e) => {
  if (audio.duration) audio.currentTime = (e.target.value / 1000) * audio.duration;
});
$("play").onclick = toggle;
$("prev").onclick = () => load(index - 1, true);
$("next").onclick = () => load(index + 1, true);

fetch("data/book.json", { cache: "no-store" })
  .then((r) => (r.ok ? r.json() : null))
  .then((data) => {
    if (!data || !Array.isArray(data.chapters) || !data.chapters.length) {
      showEmpty();
      $("status").textContent = "kosong";
      return;
    }
    book = data;
    chapters = data.chapters;
    render();
    load(0, false);
  })
  .catch(showEmpty);
