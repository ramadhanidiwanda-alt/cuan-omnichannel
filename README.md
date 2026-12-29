# cuan-omnichannel

**Satu dasbor untuk pesanan dan stok di Shopee, TikTok Shop, dan Scalev. Open source, dijalankan di server Anda sendiri.**

[![Lisensi: MIT](https://img.shields.io/badge/lisensi-MIT-blue.svg)](./LICENSE)
[![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-339933.svg)](https://nodejs.org)

**Bahasa Indonesia** · [English summary](#english-summary) · [Coba demo](#coba-dalam-satu-perintah) · [Sambungkan toko asli](#menyambungkan-toko-asli) · [Sponsor](#sponsor)

![Beranda: omzet, pesanan yang harus dikirim, dan uang yang belum cair untuk semua toko](./docs/images/beranda.png)

## Yang bisa dilakukan

- **Semua toko dalam satu layar** di Beranda dan Laporan, atau pilih satu toko saja.
- **Pesanan per toko**, diurutkan dari tenggat kirim terdekat, dengan pengaturan pengiriman dan label.
- **Satu stok master** untuk semua toko, dengan stok cadangan supaya risiko menjual melebihi stok berkurang.
- **Pemetaan SKU**: varian dengan SKU yang sama disarankan, Anda yang menyetujui.
- **Kirim stok dan harga ke toko** lewat antrean yang mencatat hasil setiap perubahan.
- **Chat pembeli** dibaca dan dibalas dari satu halaman (TikTok Shop).
- **Afiliasi**: omzet, komisi, kreator, dan produk dari pesanan yang datang lewat afiliasi.
- **Laporan bergrafik** untuk omzet, biaya, perkiraan laba, stok, dan ketepatan kirim, dengan tanggal yang bisa Anda atur sendiri.
- **Mode uji** menyala sejak awal: tidak ada yang berubah di toko sebelum Anda mengizinkannya.

| | Shopee | TikTok Shop | Scalev |
|---|:---:|:---:|:---:|
| Pesanan dan produk | ✅ | ✅ | ✅ |
| Ubah harga | ✅ | ✅ | ✅ |
| Ubah stok | ✅ | ✅ | – |
| Pengiriman dan label | ✅ | ✅ | – |
| Chat pembeli | – | ✅ | – |
| Pesanan afiliasi | ✅ | ✅ | – |

## Tampilan

Semua gambar memakai data contoh dari mode demo.

| Pesanan | Stok |
|---|---|
| ![Daftar pesanan satu toko dengan tenggat dan cara kirim](./docs/images/pesanan.png) | ![Stok master dibandingkan dengan stok di tiap toko](./docs/images/stok.png) |
| **Laporan** | **Produk** |
| ![Ringkasan omzet dengan grafik per hari dan penyebab naik turunnya](./docs/images/laporan.png) | ![Produk toko dan pasangannya ke SKU stok](./docs/images/produk.png) |

## Coba dalam satu perintah

```sh
docker compose up
```

Lalu buka <http://127.0.0.1:3000>. Mode demo memakai toko fiktif dan tidak memanggil jaringan apa pun. Tanpa akun, kunci API, atau kata sandi.

Tanpa Docker (butuh Node.js 24):

```sh
npm ci
npm run build
npm run demo
```

Di Windows PowerShell, ganti baris terakhir dengan:

```powershell
$env:DEMO='1'; node dist/src/main.js
```

## Menyambungkan toko asli

Aplikasi ini terhubung ke toko lewat **API [Cuan Insight](https://cuaninsight.com)**, jadi Anda tidak perlu mengurus integrasi tiap marketplace sendiri. Kode di repo ini gratis; **API-nya butuh paket Cuan Insight berbayar, mulai Starter**. API untuk toko masih dibuka bertahap. Kalau muncul `PUBLIC_API_NOT_AVAILABLE`, API belum dibuka untuk organisasi Anda.

1. Masuk atau daftar di [app.cuaninsight.com](https://app.cuaninsight.com), lalu sambungkan toko Anda.
2. Klik nama Anda, pilih **API Keys**, lalu **Buat API Key**. Pilih toko yang boleh dipakai. Untuk mengirim stok dan harga, aktifkan juga izin tulisnya. Lihat [panduan API](https://docs.cuaninsight.com/api/mulai/).
3. Salin `.env.example` menjadi `.env` (berkas ini jangan di-commit), lalu isi:
   - `DEMO=0`
   - `CUAN_API_KEY` — kunci dari langkah 2.
   - `APP_PASSWORD` — wajib, minimal 12 karakter. Server menolak mulai tanpanya.
   - `PUBLIC_URL` — opsional. Alamat https publik server ini, untuk webhook. Tanpa ini, pesanan hanya dimuat berkala.
4. Jalankan `docker compose up -d`, lalu masuk dengan kata sandi tadi. Toko, pesanan, dan produk dimuat sendiri. Toko yang baru disambungkan di Cuan Insight muncul setelah **Muat ulang daftar toko** di halaman **Toko**.

Kalau halaman tidak terbuka, lihat sebabnya dengan `docker compose logs`; misalnya `APP_PASSWORD` belum diisi. Data demo disimpan di berkas terpisah (`demo.db`), jadi tidak tercampur dengan data toko asli (`omnichannel.db`).

Pesanan yang sudah ada sebelum tersambung dicatat sebagai *awal* dan **tidak** mengubah stok, juga pesanan lama yang baru muncul kemudian. Isi stok master sesuai jumlah barang setelah toko tersambung.

## Pindah dari aplikasi lain

Kalau sebelumnya memakai omnichannel lain (misalnya Jubelio, BigSeller, Ginee, atau Desty), SKU, stok, harga modal, dan pasangan produk bisa dibawa lewat file **.xlsx** atau **.csv**. Buka **Stok → Impor file**. Kolomnya Anda cocokkan sendiri, jadi susunan file apa pun bisa dipakai asalkan ada judul kolomnya.

1. Sambungkan semua toko di sini dulu, dan biarkan **Kirim perubahan ke toko** mati.
2. Ekspor file dari aplikasi lama, lalu impor di **SKU dan stok**. Pilih kolom stok *tersedia* (sudah dikurangi pesanan yang belum dikirim), bukan stok fisik. Periksa juga waktu ekspornya, terutama kalau file sempat disimpan ulang: pesanan sebelum waktu itu dianggap sudah mengurangi stok di file, pesanan sesudahnya mengurangi stok di sini. Pesanan yang belum dibayar juga dianggap sudah terhitung di sana.
3. SKU toko yang sama dengan SKU stok disarankan otomatis di halaman **Stok**. Kalau SKU-nya berbeda, impor file pasangannya di **Pasangan produk**. Pasangkan dulu, baru koreksi angka stok kalau perlu: pesanan yang menunggu baru dihitung saat dipasangkan.
4. Matikan sinkron stok di aplikasi lama, baru nyalakan **Kirim perubahan ke toko**. Dua aplikasi yang sama-sama mengirim stok akan saling menimpa.

Pesanan yang dibuat sesudah toko tersambung terus diikuti: kalau dibatalkan sesudah ekspor, stoknya kembali. Pesanan dari sebelum toko tersambung tidak pernah mengubah stok, jadi kalau dibatalkan, tambahkan barangnya sendiri di halaman **Stok**. Begitu juga perubahan jumlah pada pesanan lama yang terjadi sebelum produknya dipasangkan.

SKU yang sudah ada tidak diubah stoknya; hanya harga modal yang masih kosong yang diisi. Di sini hanya ada satu angka stok per SKU: stok per gudang yang ada di baris terpisah bisa dijumlahkan saat impor, sedangkan yang ada di kolom terpisah perlu dijumlahkan dulu di Excel. SKU paket (bundling) dan riwayat pesanan dari aplikasi lama tidak ikut dipindahkan. File `.xls` lama perlu disimpan ulang sebagai `.xlsx`.

## Cara stok mengalir

- **Stok master** adalah angka milik Anda. Setiap SKU punya stok dan *buffer*. Yang dikirim ke toko = stok − buffer (minimal 0).
- **Pemetaan SKU**: aplikasi menyarankan varian toko yang teks SKU-nya sama. Saran tidak berlaku sebelum Anda setujui di halaman **Stok**. Dari halaman **Produk**, varian juga bisa dipasangkan ke SKU pilihan Anda atau dibuatkan SKU baru.
- **Pesanan baru** (dari webhook, atau dari pemuatan berkala) mengurangi stok master **sekali per varian**; bila jumlahnya berubah, hanya selisihnya yang dihitung. **Pembatalan** mengembalikannya **sekali**. Pesanan Scalev baru mengurangi stok setelah dikonfirmasi; barang yang kembali (RTS) Anda hitung sendiri. Pengulangan atau urutan event yang terbalik tidak mengubah angka dua kali; keadaan terbaru dari API yang menentukan.
- **Antrean kirim**: setiap perubahan mendapat `Idempotency-Key` yang sama untuk semua ulangan otomatis. **Coba lagi** memakai nomor baru, karena API mengulang jawaban nomor lama. Pengiriman yang belum pasti harus diperiksa dulu sebelum pesanan itu bisa diatur lagi. Perubahan yang belum terkirim digantikan perubahan yang lebih baru untuk target yang sama.
- **Kirim perubahan ke toko** *mati* secara bawaan (mode uji): perubahan hanya dicatat, tidak dikirim. Nyalakan di halaman **Sinkronisasi**.
- Toko tanpa kemampuan `stock` (contoh: Scalev) ditampilkan dengan tulisan **Tidak bisa diubah dari sini**, tidak pernah sebagai "tersinkron".

Keadaan perubahan di halaman **Sinkronisasi**: *Menunggu*, *Sedang dikirim*, *Terkirim*, *Gagal* (boleh dicoba lagi), *Belum pasti* (**jangan dikirim ulang otomatis**; tekan **Periksa di toko** untuk membaca ulang produk), *Diganti yang lebih baru*.

## Cadangan database

Dengan toko asli, aplikasi menyimpan cadangan sekali sehari di folder `backups` di samping database, dan menyimpan 14 yang terbaru. Setiap cadangan diperiksa dulu sebelum disimpan. Kalau gagal, sebabnya muncul di **Sinkronisasi → Catatan aktivitas** dan dicoba lagi tiap jam. Data demo tidak dicadangkan.

Cadangan ini ada di disk yang sama dengan databasenya. Salin juga ke tempat lain secara berkala. Isinya data toko Anda, jadi simpan di tempat yang hanya bisa Anda buka:

```sh
docker compose cp omnichannel:/data/backups ./cadangan
```

Untuk memulihkan (ganti tanggalnya):

```sh
docker compose stop omnichannel
docker compose run --rm omnichannel node dist/src/restore.js omnichannel-2026-12-24.db
docker compose up -d
```

Tanpa Docker: hentikan aplikasi, lalu `npm run restore -- omnichannel-2026-12-24.db`. Database sebelumnya tetap disimpan di folder yang sama. Sesudah pemulihan, **Kirim perubahan ke toko** mati. Periksa stoknya dulu, karena perubahan stok manual sesudah tanggal cadangan tidak ikut kembali, lalu nyalakan lagi.

## Laporan

Menu **Laporan** menampilkan ringkasan usaha, penjualan, keuangan, stok, dan operasional, per toko atau untuk **Semua toko**. Pilih 7, 30, atau 90 hari, bulan ini, bulan lalu, atau isi sendiri tanggal awal dan akhirnya (paling lama 366 hari). Angkanya dibandingkan dengan periode sebelumnya yang sama panjang.

Data Shopee tidak digabung dengan platform lain, sesuai ketentuan Shopee. Di **Semua toko**, Shopee dan platform lain masing-masing punya bagian dan total sendiri; toko di luar Shopee dijumlahkan. Kalau hanya satu sisi yang tersambung, semuanya jadi satu total. Di laporan stok, jumlah stoknya tetap satu, tetapi angka terjual dan perkiraan habis dihitung terpisah untuk Shopee dan untuk platform lain. Setiap grafik bisa dilihat sebagai tabel.

- **Omzet** = harga barang × jumlah, dari pesanan yang dibuat pada periode itu, tanpa pesanan batal dan belum dibayar. Untuk Scalev, pesanan draf, belum dikonfirmasi, dan kembali ke pengirim (RTS) juga tidak dihitung. Hari dihitung dalam WIB.
- **Riwayat 90 hari** dimuat bertahap setelah toko tersambung, tanpa mengubah stok. Selama belum selesai, halaman laporan menyebutkannya.
- **Laba** butuh modal per SKU, yang Anda isi di **Laporan → Biaya** bersama biaya lain seperti iklan dan kemasan.
- **Biaya platform, pencairan, dan retur** diambil dari toko yang menyediakannya lewat API (kemampuan `finance` dan `returns`). Untuk toko lain, isi persentase biaya; labanya ditandai sebagai perkiraan. Voucher yang Anda tanggung dihitung dari uang bersih yang dilaporkan platform.
- **Ketepatan kirim** diukur sejak versi ini berjalan, karena waktu perubahan status sebelumnya tidak diketahui.

## Chat dan afiliasi

- **Chat** dibaca langsung dari toko setiap kali halamannya dibuka dan tidak disimpan. API tidak memberi nama pembeli, jadi percakapan dibedakan dari empat angka terakhir nomornya.
- **Perlu dibalas**: menu Chat dan pilihan toko menampilkan jumlah percakapan yang terakhir ditulis pembeli. Angkanya dihitung dari halaman pertama daftar percakapan, paling sering sekali dalam dua menit per toko, dan sekali lagi setelah ada balasan terkirim. Tanda `+` berarti masih ada percakapan lebih lama yang tidak dihitung; `?` berarti belum bisa dibaca.
- **Info di percakapan**: kalau pembeli mengirim kartu pesanan atau produk, status, resi, dan stok yang bisa dijual tampil di atas percakapannya, selama pesanan atau produk itu sudah dimuat di sini.
- **Balasan siap pakai** hanya mengisi kotak balasan; tidak ada yang terkirim sendiri. Daftarnya bisa diubah dari halaman Chat.
- **Balasan chat** lewat antrean yang sama dengan perubahan lain. Teksnya disimpan hanya selama balasan itu belum terkirim atau belum pasti, lalu dihapus. Satu percakapan hanya boleh punya satu balasan yang belum pasti. Balasan yang belum terkirim 30 menit setelah ditulis tidak dikirim lagi, karena mungkin sudah tidak sesuai dengan percakapannya; teks balasan yang gagal dihapus setelah sehari. Cadangan harian yang dibuat selama itu bisa memuat teksnya.
- **Afiliasi** memuat pesanan 90 hari ke belakang, lalu diperbarui berkala. Komisi ditandai perkiraan sampai platform menyelesaikannya. Shopee selalu dihitung sendiri.
- Keduanya butuh izin `chat`, `chat_reply`, atau `affiliate` pada toko dan kunci API. Kalau belum ada, sambungkan ulang tokonya di Cuan Insight dan periksa akses kunci API-nya. Untuk Shopee, akun afiliasi disambungkan tersendiri.

## Batasan

- **Laporan** tidak memuat data pembeli, jadi tidak ada pelanggan berulang atau wilayah: API tidak mengirimkannya.

- **Overselling dikurangi, tidak dihapus.** Penjualan di toko yang terjadi sebelum stok baru sampai, atau saat toko mengurangi stok sendiri, tetap bisa melebihi stok.
- **Scalev**: stok tidak bisa diubah lewat API. Untuk Scalev hanya ada pesanan, produk dan harga: tidak ada pengiriman dan label. Pesanan Scalev diambil lewat pencocokan berkala.
- Pesanan yang tidak punya waktu pembaruan (`updatedAt` null) tidak bisa dikejar secara berkala; API perlu memberi waktu pembaruan.
- Pesanan yang tidak bisa dibaca dari toko dilewati supaya pesanan lain tetap masuk, ditampilkan di **Beranda**, **Pesanan**, dan **Toko**, lalu dicoba lagi otomatis. Stok ikut disesuaikan begitu pesanan itu terbaca, jadi jangan mengubah stok sendiri karenanya. Setelah 30 hari tanpa kabar baru dari toko, pesanan itu tidak dicoba lagi dan dicatat di aktivitas.
- Pesanan yang masuk sebelum SKU dipetakan dihitung saat pemetaan dikonfirmasi, kecuali pesanan yang sudah terhitung di stok awal SKU: dari sebelum waktu ekspor (stok impor), atau dari toko yang sama sebelum stoknya dibaca (**Buat SKU & pasangkan** di halaman **Produk**, selama angka stok dari toko tidak diganti).
- Kalau stok awal SKU diambil dari toko atau file, perubahan isi pesanan lama (barang ditambah, dikurangi, atau diganti jumlahnya) di sekitar waktu stok itu dibaca bisa tidak terhitung tepat, karena jumlah pada saat itu tidak selalu diketahui. Periksa stoknya kalau isi pesanan sering diubah.
- Ini **starter**, bukan layanan terkelola: tidak ada HA atau pemantauan.

## Keamanan

- Kunci API hanya dipakai di server. Tidak pernah dikirim ke browser atau ditulis ke log.
- Sesi: cookie `HttpOnly`, `SameSite=Strict`, `Secure` bila `PUBLIC_URL` https. Sesi di memori; restart berarti keluar.
- Semua perubahan memakai token CSRF. Percobaan masuk dibatasi (5 gagal dalam 15 menit → terkunci 15 menit per alamat).
- Header Content-Security-Policy membatasi skrip dan gaya ke server ini sendiri.
- Webhook: tanda tangan HMAC-SHA256 atas `timestamp.body` mentah, dibandingkan dengan `timingSafeEqual`; timestamp selisih maksimal 5 menit; event dengan id yang sama diabaikan.
- **Label** berisi data pembeli. Label dialirkan langsung ke unduhan dan **tidak disimpan** di server.
- Server hanya mendengarkan di `127.0.0.1` (ubah dengan `HOST` bila memang perlu), begitu juga port Docker. Untuk akses dari luar, taruh reverse proxy dengan TLS di depannya.
- Rincian: [SECURITY.md](./SECURITY.md).

## Pengembangan

Setiap push ke `main` dan setiap PR diperiksa otomatis: pemindaian secret, typecheck, tes, build, dan build image Docker. Lihat `.github/workflows/check.yml`.

```sh
npm ci
npm run typecheck     # TypeScript dengan opsi ketat, server dan tampilan
npm test              # tes server (node:test)
npm run build         # server ke dist/src, tampilan ke dist/web
npm run demo          # server dengan data contoh di port 3000
npm run dev:web       # tampilan dengan muat ulang otomatis, dijalankan di samping server
```

Struktur: `src/cuan` (API dan demo), `src/domain` (stok, antrean, sinkron, webhook), `src/web` (HTTP, JSON untuk tampilan, keamanan), `web/` (tampilan React), `test/`. Untuk agen AI yang mengubah proyek ini, lihat [AGENTS.md](./AGENTS.md) (dibaca juga oleh Claude Code lewat `CLAUDE.md`).

## Berkontribusi

Laporan masalah, perbaikan, dan dokumentasi diterima dengan senang hati. Mulai dari [CONTRIBUTING.md](./CONTRIBUTING.md). Untuk masalah keamanan, ikuti [SECURITY.md](./SECURITY.md) dan jangan membuka issue publik.

## Sponsor

Proyek ini dibuat dan dirawat oleh tim Cuan Insight, dengan dukungan Satupod.

<table>
  <tr>
    <td align="center" width="50%">
      <a href="https://cuaninsight.com">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="./docs/images/sponsor/cuan-insight-putih.svg">
          <img src="./docs/images/sponsor/cuan-insight.svg" alt="Cuan Insight" height="72">
        </picture>
      </a>
      <br>Hubungkan akun iklan, marketplace, dan toko online ke AI dan API.
    </td>
    <td align="center" width="50%">
      <a href="https://satupod.com">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="./docs/images/sponsor/satupod-putih.svg">
          <img src="./docs/images/sponsor/satupod.svg" alt="Satupod" height="72">
        </picture>
      </a>
      <br>Server (VPS), aplikasi siap pakai, dan API AI dalam satu akun.
    </td>
  </tr>
</table>

## Lisensi

Tampilannya memakai [React](https://react.dev) dan komponen [shadcn/ui](https://ui.shadcn.com) (MIT). Kode komponennya ada di `web/src/components/ui`, jadi bebas diubah. Server tidak punya dependensi saat berjalan. Lisensi pustaka tampilan ikut terpasang di `dist/web/assets/third-party-licenses.md`; huruf Geist berlisensi OFL-1.1.

[MIT](./LICENSE). Hak cipta 2026 PT Bersama Cuan Digital. Anda boleh memakai, mengubah, dan menjualnya, asalkan pemberitahuan hak cipta tetap disertakan. Lisensi ini untuk kodenya; nama dan logo Cuan Insight dan Satupod tetap milik pemiliknya.

Proyek ini tidak berafiliasi dengan, dan tidak didukung oleh, Shopee, TikTok, atau Scalev. Nama platform hanya dipakai sebagai label teks; tidak ada logo.

---

## English summary

**What it is.** A self-hosted starter dashboard for one seller. It reaches shops only through the public Cuan Insight API. It keeps a master stock with safety buffers, maps SKUs to shop variants (suggested by equal SKU text, confirmed by the seller), records orders per shop (webhook plus periodic catch-up that finds missed orders by itself), lowers master stock once per ordered variant (only the difference when the quantity changes) and restores it on cancellation, pushes stock and prices through a persistent outbox with stable idempotency keys, and handles shipping options and labels (streamed, never stored).

**Demo in one command:** `docker compose up`, then open http://127.0.0.1:3000. No key, no password, fictional data.

**Real shops:** the code is free, but the Cuan Insight API needs a paid plan (Starter or above) and is being opened to customers in stages. Create a key at [app.cuaninsight.com](https://app.cuaninsight.com), then copy `.env.example` to `.env`, set `DEMO=0`, `CUAN_API_KEY`, `APP_PASSWORD` (≥ 12 characters, required), optionally `PUBLIC_URL` for webhooks.

**How stock flows:** master quantity minus buffer is pushed to each mapped variant of a shop that has the `stock` capability. Dry-run is on by default. Unknown outcomes are never re-sent automatically; they are checked by reading the product again.

**Limits:** overselling is reduced, not eliminated. Scalev stock cannot be changed through the API. A starter, not a managed service.

**Security:** API key stays server-side; signed webhooks; CSRF; login throttling; CSP; no label storage.

**UI:** React and shadcn/ui in `web/`, built into static files. The server has no runtime dependencies.

**Sponsors:** built and maintained by the [Cuan Insight](https://cuaninsight.com) team, with support from [Satupod](https://satupod.com).

**Licence:** MIT, © 2026 PT Bersama Cuan Digital. The licence covers the code, not the Cuan Insight and Satupod names and logos. Not endorsed by Shopee, TikTok or Scalev.
