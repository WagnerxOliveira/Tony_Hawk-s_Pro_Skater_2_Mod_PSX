'use strict';

/**
 * Vercel Serverless Function: /api/cloud-rom
 *
 * Reads the private environment variable `THPS2_CLOUD_ROM_URL` configured strictly inside
 * the owner's Vercel project settings (NEVER committed to GitHub!).
 *
 * - If configured on Vercel: returns `{ available: true, romUrl, fileName }` so opening
 *   https://thps2-psx-mod.vercel.app/ immediately activates 1-click cloud boot (Stream -> OPFS).
 * - If not configured (e.g. a clean fork): returns `{ available: false, romUrl: "" }` cleanly (HTTP 200).
 */
module.exports = function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
    return;
  }

  const romUrl = String(process.env.THPS2_CLOUD_ROM_URL || '').trim();
  const biosUrl = String(process.env.THPS2_CLOUD_BIOS_URL || '').trim();

  let fileName = 'THPS2_MOD.chd';
  if (romUrl) {
    try {
      const u = new URL(romUrl);
      const base = decodeURIComponent(u.pathname.split('/').pop() || '');
      if (base) fileName = base;
    } catch (_) {}
  }

  const payload = JSON.stringify({
    available: Boolean(romUrl),
    romUrl,
    biosUrl,
    fileName,
    label: 'THPS2 Mod v2.0 (SLUS-01066 · 494,75 MiB · Google Drive + Cloudflare Worker)',
  });

  res.statusCode = 200;
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  res.end(payload);
};
