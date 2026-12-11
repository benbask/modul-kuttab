# modul-kuttab

Audiobook interaktif untuk satu buku: **Modul Kuttab**.

Halaman: https://benbask.github.io/modul-kuttab/

## Struktur

```
index.html          halaman pemutar
assets/style.css    tampilan
assets/app.js       logika pemutar
assets/audio/       berkas audio per bab
assets/img/         cover
data/book.json      daftar bab (manifest)
```

## Cara mengisi

1. Taruh audio di `assets/audio/` (mis. `bab-01.mp3`).
2. Isi `data/book.json`:

```json
{
  "title": "Modul Kuttab",
  "author": "Nama Penulis",
  "cover": "assets/img/cover.jpg",
  "source": "buku.pdf",
  "chapters": [
    { "title": "Bab 1", "file": "assets/audio/bab-01.mp3" }
  ]
}
```

3. Commit dan push ke `main`. GitHub Pages memperbarui otomatis.
