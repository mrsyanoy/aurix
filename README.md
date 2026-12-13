# AURIX · Isyarat M15 berpusat

## Cara Live berfungsi

- Worker Cloudflare mengira isyarat daripada lilin yang telah ditutup. Admin dan pengguna membaca rekod yang sama melalui `POST /signals` selepas pengesahan akses. Dashboard aktif menyemak kemas kini setiap 15 saat. Harga semasa pada skrin boleh berubah tanpa mengubah entry, zon, SL atau TP yang telah diterbitkan.
- Sumber rujukan ialah siri PAXGUSDT Binance yang diselaraskan dengan harga XAU daripada Gold-API. Pelarasan dikekalkan sepanjang isyarat aktif. Keputusan menunjukkan prestasi isyarat menggunakan harga rujukan. Ia tidak mengesahkan pelaksanaan atau untung rugi di broker.
- Satu isyarat boleh aktif pada satu masa. Worker menyemak penutupan M15 dan tidak menerbitkan dagangan lampau jika terlepas semakan. Rekod bermula kosong. Hanya mod Demo memuatkan 15 contoh.
- Lilin satu minit yang ditutup menentukan sentuhan pertama TP1 (+30 pip) atau SL (−60 pip). TP2 dan TP3 ialah aras rujukan. Jika urutan tidak diketahui atau sentuhan mungkin berlaku sebelum penerbitan, keputusan ditanda `ambiguous` dan diasingkan. Pengiraan tempoh menggunakan tarikh keputusan MYT. Win rate ialah bilangan kemenangan dibahagi jumlah keputusan muktamad.
- Penutupan semula pelayar, tetapan demo dan muat semula halaman tidak menulis sejarah. Jika data hilang atau terlalu lama, Live berhenti memaparkan isyarat sehingga data pelayan pulih.
- Kalendar ekonomi mengambil keluaran AS daripada Financial Modeling Prep. Tetapkan `FMP_API_KEY` sebagai rahsia pada Cloudflare Worker (`npx wrangler secret put FMP_API_KEY`) untuk mengaktifkannya. Jika tiada kunci atau penyedia gagal, Aurix menyatakan data tidak tersedia dan tidak menggantikan angka dengan contoh rekaan. Kalendar acara bukan analisis artikel atau skor sentimen.
- Pola candlestick M15 ditunjukkan sebagai faktor konteks sahaja buat masa ini; ia tidak menambah skor dan tidak mengubah signal sehingga prestasinya dapat dibandingkan dengan rekod sebenar.
- Aliran deploy membenamkan commit sebagai versi. Selepas aplikasi mengesan Worker baharu, ia memaparkan toast kemas kini; jika notifikasi pelayar telah dibenarkan, Service Worker menghantar notifikasi kemas kini.

## Ujian tempatan

Gunakan Node.js 24 atau lebih baharu. Jalankan `npm ci`, `npm run typecheck`, `npm test`, `npm run build:worker` dan `npm run build`.
Untuk ujian UI sahaja, `node tests/preview.mjs` membuka pelayan pada `127.0.0.1:5189` dengan SQLite dalam memori dan data rekaan. Gunakan `GOLD-TEST-ONLY` atau `local-test-admin` pada pelayan ujian itu sahaja. Jangan gunakan kunci sebenar dalam pratonton.

## Urutan penerbitan

1. Pastikan akaun Cloudflare memiliki Worker `flat-art-7e0c`. Semak versi aktif dan simpan tetapan sedia ada. Kekalkan binding KV `ACCESS_KEYS`, rahsia `ADMIN_KEY` dan asal laman yang dibenarkan. Jangan simpan nilai rahsia dalam repositori.
2. Sediakan D1 untuk rekod Aurix, jalankan `worker/schema.sql` pada pangkalan data tersebut dan pautkannya melalui binding `SIGNALS`. Skrip boleh dijalankan semula tanpa mengosongkan sejarah.
3. Terbitkan modul hasil `npm run build:worker` di `.cloudflare/aurix-worker.mjs` kepada Worker yang sama. Tetapkan Cron Trigger `* * * * *`. Semak `/health` sehingga `signalsReady`, `kvBound` dan `adminConfigured` benar. Jika data belum tersedia, semak log Worker dan capaian penyedia harga.
4. Selepas pengesahan Worker, terbitkan frontend ke GitHub Pages melalui aliran kerja `deploy.yml`. Sahkan halaman Live dan Rekod pada dua peranan. Jangan campurkan sejarah simulasi ke D1.

## Pasang Aplikasi di Telefon & Aktifkan Push
- **Android (Chrome / Brave)**: Buka pautan GitHub Pages anda -> menu `⋮` -> **Install app / Add to Home screen**.
- **iPhone (Safari)**: Buka pautan GitHub Pages anda -> ikon **Share** -> **Add to Home Screen** -> buka aplikasi dari skrin utama.
- Tekan **Alerts** di bahagian atas aplikasi -> tekan **Aktifkan Push (Enable Push)** -> tekan **Uji Push**.

## Web Push pilihan melalui GitHub Actions
1. Jana pasangan kunci VAPID percuma (sekali sahaja di terminal PC):
   ```bash
   npx web-push generate-vapid-keys
   ```
2. Buka aplikasi XAU Confluence Desk di telefon (dan/atau PC), tekan **Alerts**, tampal **VAPID Public Key** anda, tekan **Daftar Peranti (Subscribe Device)**, kemudian tekan **Salin JSON**.
3. Di repositori GitHub anda, pergi ke **Settings -> Secrets and variables -> Actions -> New repository secret** dan tambah rahsia berikut:
   - `VAPID_PUBLIC_KEY` -> Public Key daripada langkah 1
   - `VAPID_PRIVATE_KEY` -> Private Key daripada langkah 1
   - `AURIX_MONITOR_KEY` ialah kunci pengguna berasingan untuk peranti monitor. Guna kunci aktif khusus, bukan kunci admin atau pelanggan.
   - `WEB_PUSH_SUBSCRIPTION` -> JSON yang disalin pada langkah 2 (boleh letak array `[subTelefon, subLaptop]` jika mahu hantar ke beberapa peranti serentak)
4. Pergi ke tab **Actions -> XAU 24/7 Native Web Push Monitor -> Run workflow** untuk menguji notifikasi terus ke telefon anda.
