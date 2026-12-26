# Berkontribusi

Terima kasih sudah membantu. Laporan masalah, perbaikan, dan dokumentasi diterima. *English is welcome too.*

## Sebelum mulai

- **Perbaikan kecil:** langsung buka pull request.
- **Fitur baru:** buka issue dulu. Aplikasi ini hanya memakai API publik Cuan Insight, jadi fitur yang butuh endpoint baru perlu dibahas lebih dulu.
- **Masalah keamanan:** jangan buka issue; ikuti [SECURITY.md](./SECURITY.md).
- **Jangan** menaruh kunci API, data pembeli, label, atau data toko asli di issue, tes, gambar, atau commit. Pakai mode demo.

## Menyiapkan dan memeriksa

Butuh Node.js 24. Cara menjalankan demo ada di [README](./README.md#coba-dalam-satu-perintah).

```sh
npm ci
npm run typecheck
npm test
npm run build
```

Skrip `test` dan `demo` memakai sintaks shell Unix. Di Windows, pakai WSL.

## Aturan

- [AGENTS.md](./AGENTS.md) berisi aturan kerja untuk orang maupun agen AI. Baca sebelum mengubah stok, antrean kirim, sinkronisasi, atau webhook; perubahan di sana wajib disertai tes, termasuk untuk kasus gagal.
- Teks di aplikasi berbahasa Indonesia dengan kata-kata sederhana.
- Commit: `type(scope): subject`, huruf kecil, maksimal 72 karakter.

Dengan berkontribusi, Anda setuju hasil kerja Anda dirilis dengan [lisensi MIT](./LICENSE).
