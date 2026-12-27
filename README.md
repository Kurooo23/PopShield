# PopShield

![Version](https://img.shields.io/badge/version-1.0.0-B91C1C)
![Manifest](https://img.shields.io/badge/manifest-v3-2563EB)
![Platform](https://img.shields.io/badge/browser-Chromium%20%7C%20Firefox%20%7C%20Safari-16A34A)
![License](https://img.shields.io/badge/license-MIT-0EA5E9)

**Versi Saat Ini:** `v1.0.0`

**PopShield** adalah ekstensi browser Manifest V3 lintas platform untuk memblokir pop-up tab, redirect iklan (`window.open`, klik bayangan / clickjacking, pop-under), overlay modal, dan pengunci scroll halaman secara otomatis di desktop maupun perangkat mobile.

> Sebelumnya dikenal sebagai *TutupPaksa*. Folder ikon di `icons/` masih menggunakan ikon geometris placeholder yang dapat diganti sesuai kebutuhan.

## Fitur Utama

- **Blokir Tab & Redirect Pop-up**: mengintersep `window.open`, `HTMLAnchorElement.prototype.click` tersembunyi, `form.submit` lintas origin, navigasi redirect iklan, lapisan klik transparan (clickjacking), serta menutup tab pop-up baru yang tidak berasal dari klik tautan pengguna.
- **Hapus Overlay & Buka Scroll**: mendeteksi dan menghapus modal pop-up, backdrop layar penuh, banner anti-adblock/newsletter/consent yang muncul tiba-tiba, serta memulihkan scroll (`overflow: hidden` / `inert`).
- **Kunci Tab Tunggal (Ketat)**: mode opsional untuk memblokir seluruh tab baru liar dari situs tertentu atau mengalihkannya tetap di tab yang sama.
- **Izinkan Pop-up Login & Bayar**: tetap membolehkan jendela autentikasi dan checkout (Google, Microsoft, Apple, GitHub, Auth0, Stripe, PayPal, Midtrans, Xendit).
- **Pilih & Hapus Pop-up Manual (Zapper)**: ketuk atau klik langsung elemen pop-up membandel untuk menghapus dan menyimpannya per domain.
- **Pengecualian & Riwayat**: daftar whitelist per situs, izin sementara 15 detik, dukungan tema terang/gelap, dan catatan aktivitas blokir lokal.

## Versi & Riwayat Perubahan

| Versi | Tanggal | Ringkasan |
| --- | --- | --- |
| **v1.0.0** | 2026-12-27 | Rilis perdana dengan nama baru **PopShield** (sebelumnya TutupPaksa), pemblokiran tab/redirect/overlay/scroll-lock, mode tab tunggal, element zapper, dan build paket Chromium & Firefox. |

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
├── icons/                 # Ikon ekstensi (16, 32, 48, 128 px)
├── popup/                 # Antarmuka popup (HTML, CSS, JS)
├── src/
│   ├── background.js      # Service worker / event page & evaluasi tab baru
│   ├── content.js         # Pembersih overlay, scroll unlock, dan mode Zapper
│   └── inject-main.js     # Intersepsi MAIN-world (window.open, redirect, dll.)
├── scripts/
│   └── build.py           # Skrip validasi manifest & build ZIP/XPI
└── tests/
    └── e2e_verify.mjs     # Pengujian end-to-end dengan headless Chromium/Edge
```

## Menjalankan Pengujian

```bash
node tests/e2e_verify.mjs
```

## Lisensi

Proyek ini dirilis di bawah lisensi [MIT](LICENSE).
