/**
 * Vercel Serverless Function — GET /api/gempa
 * Alternatif tanpa server Express, kalau Anda deploy ke Vercel.
 * Caching di sini memakai header Cache-Control + Vercel Edge Cache,
 * karena instance serverless bisa "dingin" kapan saja sehingga cache
 * in-memory (seperti di server.js) tidak bisa diandalkan 100%.
 */
export default async function handler(req, res) {
  const allowedOrigin = process.env.ALLOWED_ORIGIN || '*';
  res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  try {
    const upstream = await fetch('https://data.bmkg.go.id/DataMKG/TEWS/gempaterkini.json', {
      headers: { 'User-Agent': 'PLN-Predictive-Care-Proxy/1.0' },
    });
    if (!upstream.ok) throw new Error(`BMKG upstream HTTP ${upstream.status}`);
    const data = await upstream.json();

    // s-maxage = cache di Vercel Edge selama 180 detik (3 menit),
    // stale-while-revalidate = tetap sajikan versi lama sambil refresh
    // di background, jadi pengguna tidak pernah menunggu BMKG langsung.
    res.setHeader('Cache-Control', 's-maxage=180, stale-while-revalidate=60');
    return res.status(200).json({ ...data, _meta: { source: 'bmkg-proxy-vercel' } });
  } catch (err) {
    return res.status(502).json({ error: 'Gagal mengambil data gempa dari BMKG', detail: err.message });
  }
}
