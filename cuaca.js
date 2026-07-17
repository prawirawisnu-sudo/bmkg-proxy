/**
 * Vercel Serverless Function — GET /api/cuaca?adm4=xx.xx.xx.xxxx
 */
const ADM4_REGEX = /^\d{2}\.\d{2}\.\d{2}\.\d{4}$/;

export default async function handler(req, res) {
  const allowedOrigin = process.env.ALLOWED_ORIGIN || '*';
  res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const adm4 = String(req.query.adm4 || '').trim();
  if (!ADM4_REGEX.test(adm4)) {
    return res.status(400).json({
      error: 'Parameter "adm4" wajib diisi dengan format xx.xx.xx.xxxx',
      contoh: '35.12.10.1001',
    });
  }

  try {
    const upstream = await fetch(
      `https://api.bmkg.go.id/publik/prakiraan-cuaca?adm4=${encodeURIComponent(adm4)}`,
      { headers: { 'User-Agent': 'PLN-Predictive-Care-Proxy/1.0' } }
    );
    if (!upstream.ok) throw new Error(`BMKG upstream HTTP ${upstream.status}`);
    const data = await upstream.json();

    // Cuaca berubah lebih lambat -> cache lebih lama (10 menit di edge)
    res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=120');
    return res.status(200).json({ ...data, _meta: { source: 'bmkg-proxy-vercel', adm4 } });
  } catch (err) {
    return res.status(502).json({
      error: 'Gagal mengambil data cuaca dari BMKG',
      detail: err.message,
      adm4,
    });
  }
}
