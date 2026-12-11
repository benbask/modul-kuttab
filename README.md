# modul-kuttab

Audiobook interaktif untuk satu buku: **Modul Kuttab & Madrasah** (Budi Ashari, Lc. & M. Ilham Sembodo, S. Pd. — Pustaka Nabawiyyah, 2023).

🔗 https://benbask.github.io/modul-kuttab/

## Cara kerja

- Teks lengkap buku (38 bab) dibacakan dengan **TTS perangkat** (Web Speech API) — tanpa berkas audio, tanpa API key.
- Kalimat yang sedang dibaca **tersorot** dan halaman ikut menggulir. Ketuk kalimat mana pun untuk mulai dari situ.
- Posisi terakhir, kecepatan, pilihan suara, tema, dan ukuran huruf disimpan di perangkat.
- Bab otomatis berlanjut ke bab berikutnya setelah selesai.

## Struktur

```
index.html              halaman utama (beranda + pembaca)
assets/style.css        tampilan (tema gelap/terang, responsif)
assets/app.js           logika pembaca + TTS
data/book.json          daftar bab, jumlah kata, estimasi durasi
data/chapters/ch-XX.json  teks per bab (paragraf)
```

Format satu bab:

```json
{ "id": "ch-03", "part": "Kuttab", "title": "Kuttab", "page": 9,
  "paragraphs": ["…", "…"] }
```

## Membangun ulang data dari PDF

Data saat ini dihasilkan dari `Modul Kuttab & Madrasah.pdf` (300 halaman) dengan pdf.js:
teks per baris diekstrak, paragraf dideteksi dari jarak baris dan indentasi, baris Arab
dibuang (hanya teks Indonesia yang dibacakan), lalu dipotong per bab mengikuti Daftar Isi.

Perintah (butuh Node.js; skrip ada di folder kerja terpisah):

```
node extract.mjs "Modul Kuttab & Madrasah.pdf" pages2.json
node build2.mjs      # -> data/book.json + data/chapters/*.json
```

## Catatan

- Suara mengikuti perangkat. Di Windows/Edge tersedia "Microsoft Andika" (id-ID); di Android/iOS gunakan paket suara Indonesia bawaan.
- Bila perangkat belum punya suara Indonesia, pilih suara lain lewat menu **Suara** di pemutar.
- Buku ini karya berhak cipta; halaman ini publik, jadi pertimbangkan sendiri soal izin sebelum membagikan tautannya.
