/**
 * BMKG Proxy — untuk aplikasi PLN Predictive Care
 * -------------------------------------------------
 * Menarik data resmi BMKG di sisi server (bukan browser) supaya:
 *  1. Tidak kena blokir CORS (BMKG memang tidak set header CORS untuk
 *     dipanggil langsung dari file statis / domain lain).
 *  2. Bisa di-cache, jadi tidak membebani server BMKG dan responsnya
 *     jauh lebih cepat untuk banyak pengguna yang buka dashboard
 *     bersamaan.
 *  3. Bisa dijadwalkan (background refresh) supaya data yang disajikan
 *     ke browser selalu "hangat" tanpa menunggu request pertama.
 *
 * Endpoint yang disediakan:
 *   GET /api/gempa
 *     -> proxy ke https://data.bmkg.go.id/DataMKG/TEWS/gempaterkini.json
 *     -> cache 3 menit (sama dengan interval refresh di front-end)
 *
 *   GET /api/cuaca?adm4=KODE
 *     -> proxy ke https://api.bmkg.go.id/publik/prakiraan-cuaca?adm4=KODE
 *     -> cache 10 menit per kode wilayah
 *     -> KODE wajib format xx.xx.xx.xxxx (kode wilayah level desa/kelurahan)
 *
 *   GET /health
 *     -> cek status server + isi cache, untuk monitoring
 */

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const NodeCache = require('node-cache');

const app = express();
const PORT = process.env.PORT || 3000;

// TTL cache (detik). Selaras dengan interval polling di front-end asli:
// gempa tiap 3 menit, cuaca tiap 10 menit.
const GEMPA_TTL_SEC = 3 * 60;
const CUACA_TTL_SEC = 10 * 60;

const cache = new NodeCache({ stdTTL: CUACA_TTL_SEC, checkperiod: 60 });

const ADM4_REGEX = /^\d{2}\.\d{2}\.\d{2}\.\d{4}$/;

// --- CORS: hanya izinkan domain yang didaftarkan lewat ALLOWED_ORIGIN ---
const allowedOrigins = (process.env.ALLOWED_ORIGIN || '*')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: allowedOrigins.includes('*') ? '*' : allowedOrigins,
  })
);

/**
 * Ambil JSON dari URL BMKG dengan timeout, lempar error kalau gagal.
 */
async function fetchBmkgJSON(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        // Sebagian endpoint publik BMKG lebih ramah kalau ada User-Agent jelas
        'User-Agent': 'PLN-Predictive-Care-Proxy/1.0 (+internal monitoring)',
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      throw new Error(`BMKG upstream HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * GET /api/gempa
 */
app.get('/api/gempa', async (req, res) => {
  const cacheKey = 'gempa-terkini';
  const cached = cache.get(cacheKey);
  if (cached) {
    res.set('Cache-Control', 'public, max-age=60');
    return res.json({ ...cached, _meta: { cache: 'hit', source: 'bmkg-proxy' } });
  }

  try {
    const data = await fetchBmkgJSON('https://data.bmkg.go.id/DataMKG/TEWS/gempaterkini.json');
    cache.set(cacheKey, data, GEMPA_TTL_SEC);
    res.set('Cache-Control', 'public, max-age=60');
    res.json({ ...data, _meta: { cache: 'miss', source: 'bmkg-proxy' } });
  } catch (err) {
    console.error('[api/gempa] gagal ambil data BMKG:', err.message);
    // Kalau masih ada cache lama (walau sudah lewat TTL karena node-cache
    // sudah membuang), kita tidak punya stale data di sini — jadi kirim 502
    // dan biarkan front-end fallback ke mode simulasi seperti semula.
    res.status(502).json({
      error: 'Gagal mengambil data gempa dari BMKG',
      detail: err.message,
    });
  }
});

/**
 * GET /api/cuaca?adm4=35.12.10.1001
 */
app.get('/api/cuaca', async (req, res) => {
  const adm4 = String(req.query.adm4 || '').trim();

  if (!ADM4_REGEX.test(adm4)) {
    return res.status(400).json({
      error: 'Parameter "adm4" wajib diisi dengan format xx.xx.xx.xxxx',
      contoh: '35.12.10.1001',
    });
  }

  const cacheKey = `cuaca-${adm4}`;
  const cached = cache.get(cacheKey);
  if (cached) {
    res.set('Cache-Control', 'public, max-age=120');
    return res.json({ ...cached, _meta: { cache: 'hit', source: 'bmkg-proxy', adm4 } });
  }

  try {
    const data = await fetchBmkgJSON(
      `https://api.bmkg.go.id/publik/prakiraan-cuaca?adm4=${encodeURIComponent(adm4)}`
    );
    cache.set(cacheKey, data, CUACA_TTL_SEC);
    res.set('Cache-Control', 'public, max-age=120');
    res.json({ ...data, _meta: { cache: 'miss', source: 'bmkg-proxy', adm4 } });
  } catch (err) {
    console.error(`[api/cuaca] gagal ambil data BMKG untuk adm4=${adm4}:`, err.message);
    res.status(502).json({
      error: 'Gagal mengambil data cuaca dari BMKG',
      detail: err.message,
      adm4,
    });
  }
});

/**
 * GET /health — untuk monitoring / uptime check
 */
app.get('/health', (req, res) => {
  res.json({
    ok: true,
    uptimeSeconds: Math.round(process.uptime()),
    cacheKeys: cache.keys(),
    allowedOrigins,
  });
});

app.listen(PORT, () => {
  console.log(`BMKG proxy berjalan di port ${PORT}`);
});

/* ------------------------------------------------------------------
 * WARM-UP BACKGROUND (opsional)
 * Kalau WARM_ADM4 diisi di .env, proxy ini akan secara proaktif
 * memanggil BMKG tiap 10 menit untuk kode-kode tsb, jadi cache selalu
 * siap sebelum ada request dari browser (mengurangi "cold" request
 * pertama yang harus menunggu BMKG).
 * ------------------------------------------------------------------ */
const warmAdm4 = (process.env.WARM_ADM4 || '')
  .split(',')
  .map((s) => s.trim())
  .filter((s) => ADM4_REGEX.test(s));

async function warmUpCuaca() {
  for (const adm4 of warmAdm4) {
    try {
      const data = await fetchBmkgJSON(
        `https://api.bmkg.go.id/publik/prakiraan-cuaca?adm4=${encodeURIComponent(adm4)}`
      );
      cache.set(`cuaca-${adm4}`, data, CUACA_TTL_SEC);
      console.log(`[warm-up] cuaca ${adm4} berhasil di-refresh`);
    } catch (err) {
      console.warn(`[warm-up] cuaca ${adm4} gagal:`, err.message);
    }
  }
}

async function warmUpGempa() {
  try {
    const data = await fetchBmkgJSON('https://data.bmkg.go.id/DataMKG/TEWS/gempaterkini.json');
    cache.set('gempa-terkini', data, GEMPA_TTL_SEC);
    console.log('[warm-up] gempa terkini berhasil di-refresh');
  } catch (err) {
    console.warn('[warm-up] gempa terkini gagal:', err.message);
  }
}

if (warmAdm4.length > 0) {
  warmUpCuaca();
  setInterval(warmUpCuaca, CUACA_TTL_SEC * 1000);
}
warmUpGempa();
setInterval(warmUpGempa, GEMPA_TTL_SEC * 1000);
