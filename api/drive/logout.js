import { COOKIE, cookie } from '../../lib/drive.js';

export default function handler(req, res) {
  res.setHeader('Set-Cookie', cookie(COOKIE, '', 0));
  res.status(200).json({ ok: true });
}
