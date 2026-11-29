// Google 雲端硬碟同步：共用設定與 Cookie 工具（只在伺服器端使用）。
export const CLIENT_ID = '102775915860-4fbj2sssifttkfsjpjqpo3roseh2ntcl.apps.googleusercontent.com';
export const REDIRECT_URI = 'https://zenvocab-tau.vercel.app/api/drive/callback';
// drive.appdata：只能存取 App 自己的隱藏資料夾，看不到使用者其他檔案。
export const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
export const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const COOKIE = 'zv_drive_rt';

export function parseCookies(header) {
  const out = {};
  (header || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

// HttpOnly 讓前端 JavaScript 讀不到；Path 限制只在 /api/drive 才會送出。
export function cookie(name, value, maxAge) {
  return `${name}=${encodeURIComponent(value)}; Path=/api/drive; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}
