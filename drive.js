// drive.js - Google Identity Services + Drive REST API Sync (aavin_pro_v2_db.json)
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
let tokenClient = null;
let driveAccessToken = sessionStorage.getItem('aavin_v2_gdrive_token') || null;
let driveFileId = localStorage.getItem('aavin_v2_gdrive_file_id') || null;

function initGoogleDriveClient() {
  const clientId = (DB.settings && DB.settings.googleClientId || '').trim();
  if (!clientId || typeof google === 'undefined' || !google.accounts || !google.accounts.oauth2) return;
  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: clientId,
    scope: DRIVE_SCOPE,
    callback: async (resp) => {
      if (resp.error) {
        alert('Google Auth Error: ' + resp.error);
        return;
      }
      driveAccessToken = resp.access_token;
      sessionStorage.setItem('aavin_v2_gdrive_token', driveAccessToken);
      updateSyncBadge('syncing');
      await syncWithGoogleDrive();
    }
  });
}

function triggerDriveAuthAndSync() {
  const clientId = (DB.settings && DB.settings.googleClientId || '').trim();
  if (!clientId) {
    alert('Please enter your Google OAuth Client ID in Settings first.');
    if (window.switchTab) window.switchTab('settings');
    return;
  }
  if (!tokenClient) initGoogleDriveClient();
  if (!tokenClient) {
    alert('Google Identity library is still loading. Check your internet connection and try again.');
    return;
  }
  if (driveAccessToken) {
    syncWithGoogleDrive();
  } else {
    tokenClient.requestAccessToken({ prompt: '' });
  }
}

async function findDriveDbFile() {
  if (driveFileId) return driveFileId;
  const q = encodeURIComponent(`name='${DRIVE_FILENAME}' and trashed=false`);
  const res = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime)`, {
    headers: { Authorization: 'Bearer ' + driveAccessToken }
  });
  if (res.status === 401) {
    driveAccessToken = null;
    sessionStorage.removeItem('aavin_v2_gdrive_token');
    throw new Error('Token expired. Tap Sync again.');
  }
  const data = await res.json();
  if (data.files && data.files.length > 0) {
    driveFileId = data.files[0].id;
    localStorage.setItem('aavin_v2_gdrive_file_id', driveFileId);
    return driveFileId;
  }
  return null;
}

async function downloadDriveDb(fileId) {
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
    headers: { Authorization: 'Bearer ' + driveAccessToken }
  });
  if (!res.ok) throw new Error('Failed to download Drive DB');
  return await res.json();
}

async function uploadDriveDb(fileId) {
  const metadata = { name: DRIVE_FILENAME, mimeType: 'application/json' };
  const boundary = '-------aavin_pro_v2_boundary';
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
    JSON.stringify(metadata) +
    `\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n` +
    JSON.stringify(DB) +
    `\r\n--${boundary}--`;

  const url = fileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=multipart`
    : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart`;

  const res = await fetch(url, {
    method: fileId ? 'PATCH' : 'POST',
    headers: {
      Authorization: 'Bearer ' + driveAccessToken,
      'Content-Type': `multipart/related; boundary=${boundary}`
    },
    body
  });
  if (!res.ok) throw new Error('Failed to upload Drive DB');
  const data = await res.json();
  if (data.id) {
    driveFileId = data.id;
    localStorage.setItem('aavin_v2_gdrive_file_id', driveFileId);
  }
}

async function syncWithGoogleDrive(forceDirection = 'auto') {
  if (!driveAccessToken) return triggerDriveAuthAndSync();
  updateSyncBadge('syncing');
  try {
    const fileId = await findDriveDbFile();
    if (!fileId) {
      await uploadDriveDb(null);
      updateSyncBadge('synced');
      if (window.renderAll) window.renderAll();
      return;
    }

    const remoteDb = await downloadDriveDb(fileId);
    const localTime = new Date(DB.updatedAt || 0).getTime();
    const remoteTime = new Date(remoteDb.updatedAt || 0).getTime();

    if (forceDirection === 'pull' || (forceDirection === 'auto' && remoteTime > localTime + 1500)) {
      DB = remoteDb;
      localStorage.setItem(DB_KEY, JSON.stringify(DB));
      updateSyncBadge('synced');
      if (window.renderAll) window.renderAll();
    } else {
      await uploadDriveDb(fileId);
      updateSyncBadge('synced');
    }
  } catch (err) {
    console.error(err);
    updateSyncBadge('error');
    alert('Sync notice: ' + err.message);
  }
}

function updateSyncBadge(state) {
  const el = document.getElementById('syncStatusBtn');
  if (!el) return;
  el.classList.remove('synced');
  if (state === 'syncing') el.textContent = '🔄 Syncing...';
  else if (state === 'synced') {
    el.classList.add('synced');
    el.textContent = '☁️ Synced';
  } else if (state === 'error') {
    el.textContent = '⚠️ Retry Sync';
  } else {
    el.textContent = '☁️ Sync Drive';
  }
}
