import { COOKIE, parseCookies, cookie } from '../../lib/drive.js';

// 登出：向 Google 撤銷 refresh token，讓舊權杖失效，再清除 cookie。
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) {
    try {
      await fetch('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token }),
      });
    } catch {
      // 撤銷失敗不阻擋登出；cookie 仍會清除。
    }
  }
  res.setHeader('Set-Cookie', cookie(COOKIE, '', 0));
  res.status(200).json({ ok: true });
}
