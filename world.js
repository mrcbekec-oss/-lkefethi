// Vercel Serverless Function — ortak dünya (Vercel Storage / Upstash Redis)
// Her fetih "bölge:ülke" olarak ortak bir listeye eklenir; oyuncular birkaç saniyede bir yeni kayıtları çeker.
const U = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const K = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

async function pipe(cmds) {
  const r = await fetch(U + '/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + K, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds),
  });
  if (!r.ok) throw new Error('redis ' + r.status);
  return (await r.json()).map((x) => x.result);
}
const int = (v, m) => Math.max(0, Math.min(m, Math.floor(Number(v) || 0)));

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!U || !K) return res.status(503).json({ error: 'Depolama bağlı değil' });
  try {
    const q = req.query || {};
    // Dünyayı sıfırlamak için: Vercel'de ADMIN_KEY ortam değişkeni tanımla, sonra /api/world?reset=1&key=ADMIN_KEY aç
    if (q.reset && process.env.ADMIN_KEY && q.key === process.env.ADMIN_KEY) {
      await pipe([['DEL', 'bb:log'], ['DEL', 'bb:players']]);
      return res.status(200).json({ reset: true });
    }
    const b = req.method === 'POST' ? (typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {}) : {};
    const since = int(b.since ?? q.since, 1e7);
    const cmds = [];
    const me = b.me;
    let country = -1;
    if (me && /^p[a-z0-9]{6,12}$/.test(me.id || '')) {
      country = int(me.country, 21);
      const rec = {
        id: me.id,
        name: String(me.name || 'Komutan').replace(/[<>&"]/g, '').slice(0, 16) || 'Komutan',
        country,
        pct: int(me.pct, 1000),
        prov: int(me.prov, 9999),
        power: int(me.power, 99999999),
        t: Date.now(),
      };
      cmds.push(['HSET', 'bb:players', rec.id, JSON.stringify(rec)]);
      if (Array.isArray(b.ops)) {
        for (const o of b.ops.slice(0, 60)) cmds.push(['RPUSH', 'bb:log', int(o[0], 20000) + ':' + country]);
      }
    }
    const li = cmds.length;
    cmds.push(['LRANGE', 'bb:log', since, since + 4999]);
    const needPl = !!(me || b.pl || req.method === 'GET');
    if (needPl) cmds.push(['HGETALL', 'bb:players']);
    const out = await pipe(cmds);
    const log = out[li] || [];
    let pl, n = 0;
    if (needPl) {
      const flat = out[out.length - 1] || [];
      pl = [];
      for (let i = 1; i < flat.length; i += 2) { try { pl.push(JSON.parse(flat[i])); } catch (e) {} }
      pl.sort((a, c) => c.pct - a.pct);
      n = pl.filter((p) => p.t > Date.now() - 60000).length;
      pl = pl.slice(0, 30);
    }
    res.status(200).json({ log, pl, n });
  } catch (e) {
    res.status(500).json({ error: 'sunucu hatası' });
  }
};
