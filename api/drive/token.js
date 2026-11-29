import { CLIENT_ID, TOKEN_URL, COOKIE, cookie, parseCookies } from '../../lib/drive.js';

// 用 Cookie 裡的 refresh token 換一組短期存取權杖給前端使用。
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const rt = parseCookies(req.headers.cookie)[COOKIE];
  if (!rt) return res.status(401).json({ error: 'not_signed_in' });

  const r = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
      refresh_token: rt,
      grant_type: 'refresh_token',
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) {
    if (j.error === 'invalid_grant') res.setHeader('Set-Cookie', cookie(COOKIE, '', 0));
    return res.status(401).json({ error: 'reauth' });
  }
  return res.status(200).json({ access_token: j.access_token, expires_in: j.expires_in || 3600 });
}
