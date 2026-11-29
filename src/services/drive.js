// 前端的雲端硬碟讀寫。存取權杖只放在記憶體，需要時向 /api/drive/token 換新的。
const FILE = 'zenvocab.json';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
let token = null;
let expAt = 0;

const reauthError = () => Object.assign(new Error('reauth'), { code: 'reauth' });

async function getAccess() {
  if (token && Date.now() < expAt) return token;
  const r = await fetch('/api/drive/token', { cache: 'no-store' });
  if (!r.ok) throw reauthError();
  const j = await r.json();
  token = j.access_token;
  expAt = Date.now() + (j.expires_in - 60) * 1000;
  return token;
}

async function gf(url, opt = {}) {
  const t = await getAccess();
  const r = await fetch(url, { ...opt, headers: { Authorization: `Bearer ${t}`, ...(opt.headers || {}) } });
  if (r.status === 401) {
    token = null;
    throw reauthError();
  }
  if (!r.ok) throw new Error(`Drive ${r.status}`);
  return r;
}

export async function isSignedIn() {
  try {
    await getAccess();
    return true;
  } catch {
    return false;
  }
}

export function signIn() {
  window.location.href = '/api/drive/login';
}

export async function signOut() {
  token = null;
  expAt = 0;
  await fetch('/api/drive/logout', { method: 'POST' });
}

async function findFileId() {
  const q = encodeURIComponent(`name='${FILE}'`);
  const j = await (await gf(`${API}/files?spaces=appDataFolder&q=${q}&fields=files(id)`)).json();
  return j.files?.[0]?.id || null;
}

// 回傳 { id, data }；雲端還沒有檔案時 id 與 data 都是 null。
export async function pullRemote() {
  const id = await findFileId();
  if (!id) return { id: null, data: null };
  const data = await (await gf(`${API}/files/${id}?alt=media`)).json();
  return { id, data };
}

// 有 id 就覆寫，沒有就建立。回傳檔案 id。
export async function pushRemote(id, data) {
  const body = JSON.stringify(data);
  if (id) {
    await gf(`${UPLOAD}/files/${id}?uploadType=media`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body,
    });
    return id;
  }
  const b = 'zv' + Date.now();
  const meta = JSON.stringify({ name: FILE, parents: ['appDataFolder'] });
  const multi = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${b}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${b}--`;
  const r = await gf(`${UPLOAD}/files?uploadType=multipart&fields=id`, {
    method: 'POST',
    headers: { 'content-type': `multipart/related; boundary=${b}` },
    body: multi,
  });
  return (await r.json()).id;
}
