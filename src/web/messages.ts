import type { OutboxStatus } from '../domain/outbox.ts';

/** Plain explanation for an error code. The raw code is shown only as a small reference. */
export function describeError(code: string | null): string {
  switch (code) {
    case null: return 'Tidak ada keterangan.';
    case 'API_KEY_MISSING': return 'Kunci API belum diatur di server.';
    case 'RATE_LIMITED': return 'Terlalu sering meminta ke Cuan Insight. Coba lagi beberapa menit lagi.';
    case 'NETWORK': return 'Tidak bisa menghubungi Cuan Insight. Coba lagi nanti.';
    case 'INTERRUPTED': return 'Proses berhenti sebelum selesai.';
    case 'UNCERTAIN': return 'Jawaban dari Cuan Insight tidak terbaca.';
    case 'TOO_MANY_PAGES': return 'Data terlalu banyak untuk dibaca sekaligus.';
    case 'EXECUTION_OUTCOME_UNKNOWN': return 'Hasil di toko belum pasti.';
    case 'SHOP_NOT_FOUND': return 'Toko tidak ditemukan di akun Cuan Insight.';
    case 'ACCESS_DENIED': return 'Kunci API atau tokonya belum punya izin untuk data ini. Periksa akses kunci dan sambungan toko di Cuan Insight.';
    case 'WRITE_NOT_ENABLED': return 'Kunci API ini belum punya izin menulis.';
    case 'NOT_SUPPORTED_BY_PLATFORM': return 'Toko tidak mendukung perubahan ini lewat API.';
    case 'LABEL_NOT_CREATED': return 'Label belum dibuat di toko. Tekan "Buat label" dulu.';
    case 'STATE_NOT_ALLOWED': return 'Toko tidak mengizinkan perubahan ini pada keadaan sekarang. Muat ulang datanya dulu.';
    case 'PROVIDER_ERROR': return 'Toko menolak atau tidak menjawab permintaan ini.';
    case 'PACKAGE_REQUIRED': return 'Paket Cuan Insight berbayar belum aktif.';
    case 'WEBHOOK_LIMIT_REACHED': return 'Batas webhook di akun sudah penuh.';
    default: return `Cuan Insight menjawab gagal (kode ${code}).`;
  }
}

/** Says what happened to one write, for the message shown right after the seller's click. */
export function describeOutcome(status: OutboxStatus | 'recorded', done: string): string {
  switch (status) {
    case 'sent': return done;
    case 'recorded': return 'Dicatat, belum dikirim ke toko (mode uji). Untuk mengirim, nyalakan Kirim perubahan ke toko di Sinkronisasi.';
    case 'pending': return 'Belum terkirim. Dicoba lagi otomatis.';
    case 'sending': return 'Sedang dikirim ke toko.';
    case 'failed': return 'Toko menolak perubahan ini. Lihat Sinkronisasi.';
    case 'unknown': return 'Hasilnya belum pasti. Periksa di Sinkronisasi sebelum mengulang.';
    case 'superseded': return 'Tidak dikirim, karena sudah diganti atau terlalu lama menunggu.';
  }
}
