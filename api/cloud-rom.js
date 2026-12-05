'use strict';

const ROM_MANIFEST = (() => {
  try {
    // eslint-disable-next-line global-require
    return require('./rom_manifest.json');
  } catch (_) {
    return null;
  }
})();

/**
 * Vercel Serverless Function: /api/cloud-rom
 *
 * Reads the private environment variable `THPS2_CLOUD_ROM_URL` configured strictly inside
 * the owner's Vercel project settings (NEVER committed to GitHub!).
 *
 * - Validates strictly that configured URLs use HTTPS (rejects malformed or non-HTTPS values).
 * - Enforces OWASP security headers and blocks cross-site browser fetches via Fetch Metadata.
 * - If configured on Vercel: returns `{ available: true, romUrl, fileName }` so opening
 *   https://thps2-psx-mod.vercel.app/ immediately activates 1-click cloud boot (Stream -> OPFS).
 * - If not configured (e.g. a clean fork): returns `{ available: false, romUrl: "" }` cleanly (HTTP 200).
 */
function parseStrictHttpsUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001F\u007F]/.test(s)) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:') return null;
    if (!u.hostname) return null;
    return u;
  } catch (_) {
    return null;
  }
}

module.exports = function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET, HEAD');
    res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
    return;
  }

  const secFetchSite = String((req.headers && req.headers['sec-fetch-site']) || '').toLowerCase().trim();
  if (secFetchSite === 'cross-site') {
    res.statusCode = 403;
    res.end(JSON.stringify({ ok: false, error: 'Cross-site requests are not allowed' }));
    return;
  }

  const romParsed = parseStrictHttpsUrl(process.env.THPS2_CLOUD_ROM_URL);
  const biosParsed = parseStrictHttpsUrl(process.env.THPS2_CLOUD_BIOS_URL);
  const romUrl = romParsed ? romParsed.href : '';
  const biosUrl = biosParsed ? biosParsed.href : '';

  let fileName = 'THPS2_MOD.chd';
  if (romParsed) {
    try {
      const base = decodeURIComponent(romParsed.pathname.split('/').pop() || '');
      if (base && !/[\\/:*?"<>|]/.test(base)) fileName = base;
    } catch (_) {}
  }

  const expectedBytes = Number(ROM_MANIFEST?.expectedBytes || 0);
  const romVersion = String(ROM_MANIFEST?.romVersion || 'v2.2');
  const chdSha256 = String(ROM_MANIFEST?.chdSha256 || '');
  const chdSha1 = String(ROM_MANIFEST?.chdSha1 || '');
  const chdDataSha1 = String(ROM_MANIFEST?.chdDataSha1 || '');
  const sectors = Number(ROM_MANIFEST?.sectors || 0);
  const updatedAt = String(ROM_MANIFEST?.updatedAt || '');
  const label = String(
    ROM_MANIFEST?.label ||
    'THPS2 Mod (SLUS-01066 · 21 Skatistas · 39 Fases · 3 Campanhas THPS1/2/3 + Crash 3 · Google Drive + Cloudflare Worker)'
  );

  const payload = JSON.stringify({
    available: Boolean(romUrl),
    romUrl,
    biosUrl,
    fileName,
    expectedBytes,
    chdSha256,
    chdSha1,
    chdDataSha1,
    sectors,
    romVersion,
    updatedAt,
    label,
  });

  res.statusCode = 200;
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  res.end(payload);
};
