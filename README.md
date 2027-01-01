# PopShield

![Version](https://img.shields.io/badge/version-1.1.3-B91C1C)
![Manifest](https://img.shields.io/badge/manifest-v3-2563EB)
![Platform](https://img.shields.io/badge/browser-Chromium%20%7C%20Firefox%20%7C%20Safari-16A34A)
![License](https://img.shields.io/badge/license-MIT-0EA5E9)

**Versi Saat Ini:** `v1.1.3`

**PopShield** adalah ekstensi browser Manifest V3 lintas platform untuk memblokir iklan jaringan, pelacak, telemetri, iklan media/feed, pop-up tab, redirect iklan (`window.open`, klik bayangan / clickjacking, pop-under), overlay modal, dan pengunci scroll halaman secara otomatis di desktop maupun perangkat mobile.

## Fitur Utama

- **Blokir Iklan & Tracker (Jaringan)**: menggunakan MV3 `declarativeNetRequest` dengan ruleset **3.715 domain dasar** (berbasis daftar Peter Lowe serta kategori iklan, analitik, tracker, video ads, consent/CMP, afiliasi, A/B testing, cryptominer, dan telemetri OEM), **22 aturan *third-party scoped*** agar situs utama tetap normal, dan **9 aturan path** khusus (YouTube, Spotify, VK). Meraih skor **100% (482/482)** pada benchmark `superadblocktest.com`.
- **Blokir Iklan Media & Feed**: filter kosmetik generik & khusus (YouTube, Spotify Web, Reddit), deteksi postingan bersponsor berbasis label badge (X/Twitter, Facebook, Instagram, LinkedIn), serta scriptlet `media-shield.js` untuk membersihkan payload iklan YouTube (`ytInitialPlayerResponse`, `JSON.parse`, `Response.prototype.json`), menekan tombol *Skip Ad*, dan membisukan/melewati iklan video YouTube & audio Spotify Web.
- **Blokir Tab & Redirect Pop-up**: mengintersep `window.open`, `HTMLAnchorElement.prototype.click` tersembunyi, `form.submit` lintas origin, navigasi redirect iklan, lapisan klik transparan (clickjacking), serta menutup tab pop-up baru yang tidak berasal dari klik tautan pengguna.
- **Hapus Overlay & Buka Scroll**: mendeteksi dan menghapus modal pop-up, backdrop layar penuh, banner anti-adblock/newsletter/consent yang muncul tiba-tiba, serta memulihkan scroll (`overflow: hidden` / `inert`).
- **Kunci Tab Tunggal (Ketat)**: mode opsional untuk memblokir seluruh tab baru liar dari situs tertentu atau mengalihkannya tetap di tab yang sama.
- **Izinkan Pop-up Login & Bayar**: tetap membolehkan jendela autentikasi dan checkout (Google, Microsoft, Apple, GitHub, Auth0, Stripe, PayPal, Midtrans, Xendit).
- **Pilih & Hapus Pop-up Manual (Zapper)**: ketuk atau klik langsung elemen pop-up membandel untuk menghapus dan menyimpannya per domain.
- **Pengecualian & Riwayat**: daftar whitelist per situs, izin sementara 15 detik, dukungan tema terang/gelap, dan catatan aktivitas blokir lokal.

## Versi & Riwayat Perubahan

| Versi | Tanggal | Ringkasan |
| --- | --- | --- |
| **v1.1.3** | 2027-01-01 | Perbaikan false positive di YouTube Shorts & web app besar: menonaktifkan penghapusan overlay/clickjack generik dan scroll-unlock agresif pada platform utama (YouTube, Spotify, Reddit, X, Facebook, Instagram, LinkedIn, Google, GitHub, dll.), melindungi `ytd-popup-container`, `tp-yt-iron-overlay-backdrop`, `ytd-reel-player-overlay-renderer`, `#experiment-overlay`, menu & dialog *Share*/*Lihat selengkapnya*, serta berhenti memblokir klik tautan internal `about:blank` / `javascript:` / same-origin. |
| **v1.1.2** | 2026-12-30 | Mengatasi iklan YouTube yang masih muncul/tertahan pada tombol *Lewati*: stub lokal `src/stubs/ad_status.js` (`google_ad_status = 1`), netralisasi fetch `ad_break` (HTTP 200 `{}`), pruning array `get_watch` & wrapper `playerResponse`/`response`, deteksi `getAdState() === 1`, serta pemulihan otomatis satu kali `loadVideoById` bila tombol *Lewati* ditahan oleh cek `isTrusted`. |
| **v1.1.1** | 2026-12-30 | Perbaikan YouTube ad blocking: injeksi sinkron `world: "MAIN"` di `document_start`, dukungan XHR `/youtubei/v1/` pruning, deteksi tombol *Lewati*/*Skip* UI terbaru beserta klik penuh & overlay iklan statis, serta blokir path `google.com/pagead/` dan `google.co.id/pagead/`. |
| **v1.1.0** | 2026-12-30 | Menambahkan pemblokir jaringan MV3 (`declarativeNetRequest`, 3.715+ domain, skor 100% di `superadblocktest.com`), scriptlet `media-shield.js` untuk YouTube & Spotify Web, filter kosmetik & deteksi postingan bersponsor, serta toggle terpisah di popup. |
| **v1.0.1** | 2026-12-27 | Pembaruan ikon ekstensi ke desain vektor baru (`icon.svg` + PNG 16/32/48/128 px), penambahan lisensi MIT, dan perapihan README. |
| **v1.0.0** | 2026-12-27 | Rilis perdana **PopShield**, pemblokiran tab/redirect/overlay/scroll-lock, mode tab tunggal, element zapper, dan build paket Chromium & Firefox. |

## Build Paket Ekstensi

Jalankan skrip build terlebih dahulu bila ingin menghasilkan paket ZIP/XPI di folder `dist/`:

```bash
python scripts/build.py
```

Output build yang dihasilkan:
- `dist/popshield-chromium.zip`
- `dist/popshield-firefox.zip`
- `dist/popshield-firefox.xpi`

## Cara Memasang di Berbagai Browser

### 1. Desktop (Chrome, Edge, Brave, Opera, Vivaldi)
1. Buka halaman ekstensi browser (`chrome://extensions`, `edge://extensions`, atau `brave://extensions`).
2. Aktifkan **Developer mode** (Mode pengembang).
3. Klik **Load unpacked** dan pilih folder proyek ini (atau `dist/chromium`).

### 2. Desktop (Firefox)
- Untuk uji sementara: buka `about:debugging#/runtime/this-firefox`, klik **Load Temporary Add-on**, lalu pilih `dist/firefox/manifest.json`.
- Untuk instalasi file paket: gunakan `dist/popshield-firefox.xpi` (pada Firefox Developer Edition / Nightly dengan `xpinstall.signatures.required = false`, atau setelah ditandatangani lewat AMO).

### 3. HP Android (Kiwi Browser, Lemur Browser, Quetta, Edge Canary)
1. Buka menu **Extensions** di browser Chromium Android yang mendukung ekstensi.
2. Aktifkan **Developer mode**.
3. Pilih **+ (from .zip/.crx/.user.js)** lalu pilih file `dist/popshield-chromium.zip`.

### 4. HP Android (Firefox for Android)
1. Buka **Settings > About Firefox** dan ketuk logo Firefox 5 kali untuk membuka menu developer.
2. Gunakan **Install add-on from file** (atau `web-ext run` via USB debugging / AMO self-hosted XPI) dengan `dist/popshield-firefox.xpi`.

### 5. HP iPhone / iPad (Safari & Orion Browser)
- **Orion Browser (iOS)**: mendukung instalasi ekstensi langsung dari file ZIP (`dist/popshield-chromium.zip` atau `dist/popshield-firefox.zip`).
- **Safari (iOS/macOS)**: konversi folder `dist/chromium` menggunakan Apple Xcode:
  ```bash
  xcrun safari-web-extension-converter dist/chromium
  ```

## Struktur Proyek

```text
.
├── manifest.json          # Manifest V3 untuk Chromium
├── manifest.firefox.json  # Manifest V3 untuk Firefox
├── icons/                 # Ikon ekstensi (SVG + PNG 16, 32, 48, 128 px)
├── popup/                 # Antarmuka popup (HTML, CSS, JS)
├── rules/
│   └── network-rules.json # Ruleset MV3 declarativeNetRequest
├── src/
│   ├── background.js      # Service worker / event page, DNR sync & evaluasi tab baru
│   ├── content.js         # Pembersih overlay, scroll unlock, kosmetik, feed & Zapper
│   ├── inject-main.js     # Intersepsi MAIN-world (window.open, redirect, dll.)
│   └── media-shield.js    # Scriptlet khusus YouTube & Spotify Web
├── scripts/
│   ├── build.py           # Skrip validasi manifest & build ZIP/XPI
│   └── generate_rules.py  # Generator ruleset declarativeNetRequest
└── tests/
    └── e2e_verify.mjs     # Pengujian end-to-end dengan headless Chromium/Edge
```

## Menjalankan Pengujian

```bash
node tests/e2e_verify.mjs
```

## Lisensi

Proyek ini dirilis di bawah lisensi [MIT](LICENSE).
