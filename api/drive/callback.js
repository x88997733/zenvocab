import { CLIENT_ID, REDIRECT_URI, TOKEN_URL, COOKIE, cookie, parseCookies } from '../../lib/drive.js';

function go(res, location, setCookies) {
  res.setHeader('Set-Cookie', setCookies);
  res.writeHead(302, { Location: location });
  res.end();
}

export default async function handler(req, res) {
  const { code, state, error } = req.query || {};
  const saved = parseCookies(req.headers.cookie).zv_drive_state;
  const clearState = cookie('zv_drive_state', '', 0);
  if (error || !code || !state || !saved || state !== saved) return go(res, '/?drive=error', [clearState]);

  const r = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: String(code),
      client_id: CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
      redirect_uri: REDIRECT_URI,
      grant_type: 'authorization_code',
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.refresh_token) return go(res, '/?drive=error', [clearState]);
  go(res, '/?drive=ok', [clearState, cookie(COOKIE, j.refresh_token, 31536000)]);
}
