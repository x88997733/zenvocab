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

// ---- 通用 appDataFolder 檔案（書櫃同步用）----
// 列出 App 隱藏資料夾裡所有檔案：[{ id, name, size, modifiedTime }]
export async function listAppFiles() {
  const out = [];
  let pageToken = '';
  do {
    const q = new URLSearchParams({
      spaces: 'appDataFolder',
      fields: 'nextPageToken,files(id,name,size,modifiedTime)',
      pageSize: '1000',
    });
    if (pageToken) q.set('pageToken', pageToken);
    const j = await (await gf(`${API}/files?${q}`)).json();
    out.push(...(j.files || []));
    pageToken = j.nextPageToken || '';
  } while (pageToken);
  return out;
}

export async function downloadAppFile(id) {
  return gf(`${API}/files/${id}?alt=media`);
}

export async function deleteAppFile(id) {
  await gf(`${API}/files/${id}`, { method: 'DELETE' });
}

// 上傳或覆寫 appDataFolder 檔案（Blob / 字串皆可）。
// 小檔案走 multipart，大檔案（電子書原檔）走 resumable 分段上傳。
export async function uploadAppFile(existingId, name, body, mimeType = 'application/octet-stream') {
  const blob = body instanceof Blob ? body : new Blob([body], { type: mimeType });
  if (blob.size <= 4 * 1024 * 1024) {
    if (existingId) {
      await gf(`${UPLOAD}/files/${existingId}?uploadType=media`, {
        method: 'PATCH',
        headers: { 'content-type': mimeType },
        body: blob,
      });
      return existingId;
    }
    const b = 'zv' + Date.now() + Math.random().toString(36).slice(2);
    const meta = JSON.stringify({ name, parents: ['appDataFolder'] });
    const head = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${b}\r\nContent-Type: ${mimeType}\r\n\r\n`;
    const multi = new Blob([head, blob, `\r\n--${b}--`]);
    const r = await gf(`${UPLOAD}/files?uploadType=multipart&fields=id`, {
      method: 'POST',
      headers: { 'content-type': `multipart/related; boundary=${b}` },
      body: multi,
    });
    return (await r.json()).id;
  }
  // resumable：先開 session，再分段 PUT
  const t = await getAccess();
  const start = await fetch(
    existingId ? `${UPLOAD}/files/${existingId}?uploadType=resumable` : `${UPLOAD}/files?uploadType=resumable&fields=id`,
    {
      method: existingId ? 'PATCH' : 'POST',
      headers: {
        Authorization: `Bearer ${t}`,
        'content-type': 'application/json; charset=UTF-8',
        'x-upload-content-type': mimeType,
        'x-upload-content-length': String(blob.size),
      },
      body: JSON.stringify(existingId ? {} : { name, parents: ['appDataFolder'] }),
    },
  );
  if (start.status === 401) { token = null; throw reauthError(); }
  if (!start.ok) throw new Error(`Drive ${start.status}`);
  const session = start.headers.get('location');
  if (!session) throw new Error('Drive 上傳 session 建立失敗');
  const CHUNK = 4 * 1024 * 1024;
  let offset = 0;
  let fileId = existingId;
  while (offset < blob.size) {
    const end = Math.min(offset + CHUNK, blob.size);
    const r = await fetch(session, {
      method: 'PUT',
      headers: { 'content-range': `bytes ${offset}-${end - 1}/${blob.size}` },
      body: blob.slice(offset, end),
    });
    if (r.status === 308) {
      const range = r.headers.get('range'); // bytes=0-<已收到>
      offset = range ? Number(range.split('-')[1]) + 1 : end;
      continue;
    }
    if (!r.ok) throw new Error(`Drive ${r.status}`);
    const j = await r.json().catch(() => ({}));
    fileId = j.id || fileId;
    offset = end;
  }
  return fileId;
}
