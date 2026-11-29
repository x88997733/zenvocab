import crypto from 'node:crypto';
import { CLIENT_ID, REDIRECT_URI, SCOPE, cookie } from '../../lib/drive.js';

// 導向 Google 登入。access_type=offline 才會拿到長期有效的 refresh token。
export default function handler(req, res) {
  const state = crypto.randomBytes(16).toString('hex');
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    scope: SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  res.setHeader('Set-Cookie', cookie('zv_drive_state', state, 600));
  res.writeHead(302, { Location: `https://accounts.google.com/o/oauth2/v2/auth?${params}` });
  res.end();
}
