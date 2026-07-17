# BMKG Proxy — untuk PLN Predictive Care

Proxy kecil yang menarik data resmi BMKG **di sisi server** (bukan langsung
dari browser), lalu meneruskannya ke aplikasi dashboard Anda. Ini
menyelesaikan tiga masalah sekaligus:

1. **CORS** — `data.bmkg.go.id` dan `api.bmkg.go.id` tidak selalu mengizinkan
   fetch langsung dari domain/file statis lain. Karena proxy ini yang
   memanggil BMKG (server-ke-server), CORS BMKG tidak berlaku; proxy sendiri
   yang mengatur header CORS ke domain aplikasi Anda.
2. **Caching** — respons BMKG disimpan sebentar (gempa 3 menit, cuaca 10
   menit) supaya tidak membebani server BMKG saat banyak pengguna membuka
   dashboard bersamaan, dan respons ke browser jadi jauh lebih cepat.
3. **Penjadwalan** — opsional, proxy bisa "warm up" cache di background
   secara berkala walau belum ada request masuk, jadi data selalu siap.

Ada dua cara pakai, pilih salah satu:

- **`server.js`** — server Node/Express biasa, cocok untuk VPS, Railway,
  Render, Fly.io, dll (jalan terus 24 jam, warm-up background aktif penuh).
- **`api/gempa.js` + `api/cuaca.js`** — serverless function untuk Vercel
  (tidak perlu server nyala terus, caching pakai Edge Cache Vercel).

---

## 1. Endpoint yang disediakan

| Endpoint | Proxy ke | Cache |
|---|---|---|
| `GET /api/gempa` | `data.bmkg.go.id/DataMKG/TEWS/gempaterkini.json` | 3 menit |
| `GET /api/cuaca?adm4=KODE` | `api.bmkg.go.id/publik/prakiraan-cuaca?adm4=KODE` | 10 menit |
| `GET /health` | — (status proxy) | — |

`KODE` adalah kode wilayah adm4 (level desa/kelurahan), format
`xx.xx.xx.xxxx`. Cara mencarinya: buka https://kodewilayah.id, cari
Kabupaten Situbondo (35.12) atau Bondowoso (35.11), turun ke kecamatan
tujuan, salin kode desa/kelurahan ibukota kecamatan tsb.

---

## 2A. Deploy sebagai server Node/Express (Railway / Render / VPS)

```bash
cd bmkg-proxy
npm install
cp .env.example .env
# edit .env: isi ALLOWED_ORIGIN dengan domain tempat dashboard Anda di-host
npm start
```

Server jalan di `http://localhost:3000` (atau `$PORT`). Cek:

```bash
curl http://localhost:3000/health
curl http://localhost:3000/api/gempa
curl "http://localhost:3000/api/cuaca?adm4=35.12.10.1001"
```

### Deploy ke Railway (contoh tercepat)
1. Push folder `bmkg-proxy/` ini ke repo GitHub.
2. Buat project baru di https://railway.app → "Deploy from GitHub repo".
3. Set environment variable `ALLOWED_ORIGIN` = domain dashboard Anda.
4. Railway otomatis `npm install` + `npm start` dan kasih Anda URL publik,
   misalnya `https://bmkg-proxy-production.up.railway.app`.

Render, Fly.io, atau VPS biasa (pakai `pm2 start server.js`) caranya mirip.

---

## 2B. Deploy sebagai serverless function (Vercel)

```bash
cd bmkg-proxy
npx vercel
```

Set environment variable `ALLOWED_ORIGIN` di dashboard Vercel project Anda.
Setelah deploy Anda dapat URL seperti
`https://bmkg-proxy.vercel.app/api/gempa` dan
`https://bmkg-proxy.vercel.app/api/cuaca?adm4=...`.

---

## 3. Menghubungkan ke dashboard PLN Predictive Care

Di file `pln-predictive-care-live-bmkg.html`, sudah saya ubah bagian
`syncGempaBMKG()` dan `syncWeatherBMKG()` supaya memanggil proxy ini,
bukan BMKG langsung. Anda tinggal isi satu variabel di bagian atas
script:

```js
const PROXY_BASE = 'https://bmkg-proxy-production.up.railway.app'; // ganti dengan URL proxy Anda
```

Kalau `PROXY_BASE` dikosongkan (`''`), aplikasi akan fallback mencoba fetch
langsung ke BMKG seperti versi asli (kemungkinan besar tetap kena CORS di
browser), lalu fallback lagi ke mode simulasi kalau gagal — jadi aplikasi
tidak pernah rusak, hanya turun ke mode simulasi.

Jangan lupa isi juga `KEC_ADM4` di file yang sama dengan kode wilayah
kecamatan yang ingin ditarik datanya secara live (lihat komentar di
sekitar baris tsb pada HTML).

---

## 4. Catatan keamanan & operasional

- Set `ALLOWED_ORIGIN` ke domain spesifik di production — jangan biarkan
  `*` kalau proxy ini publik, supaya tidak disalahgunakan pihak lain
  sebagai proxy gratis ke BMKG.
- Cache in-memory (`server.js`) akan kosong lagi tiap kali server
  restart/redeploy — ini normal, cache akan terisi lagi otomatis pada
  request/warm-up berikutnya.
- Kalau traffic dashboard Anda besar, pertimbangkan cache eksternal
  (Redis) supaya cache tetap konsisten walau proxy di-scale ke beberapa
  instance — untuk skala 2 kabupaten seperti sekarang, cache in-memory
  sudah cukup.
