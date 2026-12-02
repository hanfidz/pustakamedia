import {
  createInitialPattern,
  createRandomHarmonyPattern,
  getTrackLabels,
  previewPattern,
  renderPatternToWav
} from './soundtrack-studio.js';

const state = {
  user: null,
  items: [],
  activeType: 'all',
  activeCategory: '',
  search: '',
  currentDetailItem: null,
  playlist: [],
  currentTrackIndex: -1,
  studioPattern: createInitialPattern(),
  studioPreviewHandle: null
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatTime(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatBytes(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function showToast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), 3200);
}

async function api(url, opts = {}) {
  const res = await fetch(url, { credentials: 'same-origin', ...opts });
  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  const data = isJson ? await res.json() : null;
  if (!res.ok) {
    throw new Error(data?.error || `Ralat HTTP ${res.status}`);
  }
  return data;
}

// --- MODAL HELPERS ---
function openModal(id) {
  $('#modalBackdrop').classList.remove('hidden');
  $(`#${id}`).classList.remove('hidden');
}

function closeModal(id) {
  $(`#${id}`)?.classList.add('hidden');
  const anyOpen = $$('.modal').some((m) => !m.classList.contains('hidden'));
  if (!anyOpen) $('#modalBackdrop').classList.add('hidden');
  if (id === 'adminModal' && state.studioPreviewHandle) {
    state.studioPreviewHandle.stop();
    state.studioPreviewHandle = null;
  }
}

function closeAllModals() {
  $$('.modal').forEach((m) => m.classList.add('hidden'));
  $('#modalBackdrop').classList.add('hidden');
  if (state.studioPreviewHandle) {
    state.studioPreviewHandle.stop();
    state.studioPreviewHandle = null;
  }
}

// --- AUTH UI ---
async function refreshMe() {
  try {
    const data = await api('/api/auth/me');
    state.user = data.user;
  } catch {
    state.user = null;
  }
  renderAuthHeader();
}

function renderAuthHeader() {
  const wrap = $('#authActions');
  const quickAdminBtn = $('#btnQuickAdmin');
  if (!state.user) {
    quickAdminBtn.classList.add('hidden');
    wrap.innerHTML = `
      <button class="btn btn-ghost" id="btnOpenLogin">Log Masuk</button>
      <button class="btn btn-primary" id="btnOpenRegister">Daftar Akaun</button>
    `;
    $('#btnOpenLogin').onclick = () => openAuthModal('login');
    $('#btnOpenRegister').onclick = () => openAuthModal('register');
    return;
  }

  const isSuper = state.user.role === 'superadmin';
  quickAdminBtn.classList.toggle('hidden', !isSuper);

  const avatarHtml = state.user.avatar_url
    ? `<img src="${esc(state.user.avatar_url)}" class="avatar-sm" alt="" />`
    : `<span class="avatar-sm">${esc(state.user.display_name.slice(0, 1).toUpperCase())}</span>`;

  wrap.innerHTML = `
    <button class="user-pill" id="btnMyProfile" title="Profil Saya">
      ${avatarHtml}
      <span>${esc(state.user.display_name)}</span>
      ${isSuper ? '<span class="badge badge-amber">Superadmin</span>' : ''}
    </button>
    <button class="btn btn-ghost btn-sm" id="btnLogout">Keluar</button>
  `;

  $('#btnMyProfile').onclick = () => openProfileModal(null);
  $('#btnLogout').onclick = async () => {
    await api('/api/auth/logout', { method: 'POST' });
    state.user = null;
    renderAuthHeader();
    await loadItems();
    showToast('Anda telah log keluar.');
  };
}

function openAuthModal(tab = 'login') {
  $$('[data-auth-tab]').forEach((b) => b.classList.toggle('active', b.dataset.authTab === tab));
  $('#loginForm').classList.toggle('hidden', tab !== 'login');
  $('#registerForm').classList.toggle('hidden', tab !== 'register');
  $('#loginError').classList.add('hidden');
  $('#registerError').classList.add('hidden');
  openModal('authModal');
}

// --- LIBRARY ITEMS ---
async function loadItems() {
  const params = new URLSearchParams();
  if (state.activeType && state.activeType !== 'all') params.set('type', state.activeType);
  if (state.activeCategory) params.set('category', state.activeCategory);
  if (state.search.trim()) params.set('search', state.search.trim());

  const data = await api(`/api/items?${params.toString()}`);
  state.items = data.items || [];
  state.playlist = state.items.filter((i) => i.type === 'soundtrack');

  renderCategoryFilter();
  renderStatsFromItems();
  renderGrid();
}

function renderStatsFromItems() {
  if (state.activeType === 'all' && !state.search && !state.activeCategory) {
    $('#statImages').textContent = state.items.filter((i) => i.type === 'image').length;
    $('#statTracks').textContent = state.items.filter((i) => i.type === 'soundtrack').length;
    $('#statPdfs').textContent = state.items.filter((i) => i.type === 'pdf').length;
  }
}

function renderCategoryFilter() {
  const select = $('#categoryFilter');
  const current = select.value;
  const cats = Array.from(new Set(state.items.map((i) => i.category).filter(Boolean))).sort();
  select.innerHTML = `<option value="">Semua Kategori</option>` +
    cats.map((c) => `<option value="${esc(c)}" ${c === current ? 'selected' : ''}>${esc(c)}</option>`).join('');
}

function typeLabel(type) {
  if (type === 'image') return 'Galeri Gambar';
  if (type === 'soundtrack') return 'Soundtrack';
  if (type === 'pdf') return 'Buku PDF';
  return type;
}

function renderGrid() {
  const grid = $('#libraryGrid');
  const empty = $('#emptyState');
  if (!state.items.length) {
    grid.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  const isSuper = state.user?.role === 'superadmin';

  grid.innerHTML = state.items.map((item) => {
    let coverHtml = '';
    if (item.type === 'image') {
      coverHtml = `<img src="${esc(item.file_url)}" alt="${esc(item.title)}" loading="lazy" />`;
    } else if (item.type === 'soundtrack') {
      coverHtml = item.cover_url
        ? `<img src="${esc(item.cover_url)}" alt="${esc(item.title)}" loading="lazy" />`
        : `<div class="audio-cover-art">
             <span style="font-size:2rem;margin-bottom:auto;">🎵</span>
             <strong>${esc(item.title)}</strong>
           </div>`;
      coverHtml += `<div class="card-play-overlay"><button class="play-fab" data-play-id="${esc(item.id)}" title="Mainkan Soundtrack">▶</button></div>`;
    } else {
      coverHtml = item.cover_url
        ? `<img src="${esc(item.cover_url)}" alt="${esc(item.title)}" loading="lazy" />`
        : `<div class="pdf-cover-art">
             <span class="doc-icon">📖</span>
             <strong>${esc(item.title)}</strong>
           </div>`;
    }

    const subText = item.artist_or_author
      ? `${esc(item.artist_or_author)} · ${esc(item.category)}`
      : esc(item.category);

    return `
      <article class="card" data-item-id="${esc(item.id)}">
        <div class="card-cover" data-open-id="${esc(item.id)}">
          <span class="card-type-chip">${typeLabel(item.type)}</span>
          ${coverHtml}
        </div>
        <div class="card-body">
          <h3 class="card-title" data-open-id="${esc(item.id)}">${esc(item.title)}</h3>
          <p class="card-sub">${subText}</p>
          <p class="card-desc">${esc(item.description || 'Tiada penerangan.')}</p>
          <div class="card-footer">
            <div class="card-stats">
              <button class="btn-like ${item.liked_by_me ? 'liked' : ''}" data-like-id="${esc(item.id)}">
                <span>${item.liked_by_me ? '♥' : '♡'}</span>
                <span>${item.likes_count || 0}</span>
              </button>
              <button class="btn btn-ghost btn-sm" data-open-id="${esc(item.id)}">💬 ${item.comments_count || 0}</button>
            </div>
            <div style="display:flex;gap:4px;align-items:center;">
              ${isSuper ? `
                <button class="btn btn-ghost btn-sm" data-edit-id="${esc(item.id)}" title="Edit">✎</button>
                <button class="btn btn-danger btn-sm" data-delete-id="${esc(item.id)}" title="Padam">🗑</button>
              ` : `
                <button class="author-link" data-profile="${esc(item.author_username)}">@${esc(item.author_username)}</button>
              `}
            </div>
          </div>
        </div>
      </article>
    `;
  }).join('');
}

// --- LIKE & DETAIL MODAL ---
async function handleLike(itemId) {
  if (!state.user) {
    openAuthModal('login');
    showToast('Sila log masuk untuk menyukai kandungan.');
    return;
  }
  try {
    const res = await api(`/api/items/${itemId}/like`, { method: 'POST' });
    const target = state.items.find((i) => i.id === itemId);
    if (target) {
      target.liked_by_me = res.liked;
      target.likes_count = res.likes_count;
    }
    if (state.currentDetailItem?.id === itemId) {
      state.currentDetailItem.liked_by_me = res.liked;
      state.currentDetailItem.likes_count = res.likes_count;
      updateDetailLikeButton();
    }
    renderGrid();
  } catch (err) {
    showToast(err.message);
  }
}

function updateDetailLikeButton() {
  const item = state.currentDetailItem;
  if (!item) return;
  const btn = $('#detailLikeBtn');
  btn.classList.toggle('liked', Boolean(item.liked_by_me));
  btn.innerHTML = `${item.liked_by_me ? '♥' : '♡'} <span id="detailLikeCount">${item.likes_count || 0}</span> Suka`;
}

async function openDetailModal(itemId) {
  try {
    const data = await api(`/api/items/${itemId}`);
    const item = data.item;
    state.currentDetailItem = item;

    $('#detailTypeBadge').textContent = typeLabel(item.type);
    $('#detailTitle').textContent = item.title;
    $('#detailDesc').textContent = item.description || 'Tiada penerangan disediakan.';

    const authorAvatar = item.author_avatar_url
      ? `<img src="${esc(item.author_avatar_url)}" class="avatar-sm" alt="" />`
      : `<span class="avatar-sm">${esc((item.author_display_name || 'U').slice(0, 1).toUpperCase())}</span>`;

    $('#detailAuthorRow').innerHTML = `
      ${authorAvatar}
      <div>
        <button class="author-link" id="detailAuthorBtn">${esc(item.author_display_name)}</button>
        <div style="font-size:0.75rem;color:var(--muted);">@${esc(item.author_username)} · ${new Date(item.created_at).toLocaleDateString('ms-MY')}</div>
      </div>
    `;
    $('#detailAuthorBtn').onclick = () => {
      closeModal('detailModal');
      openProfileModal(item.author_username);
    };

    const metaBits = [
      `Kategori: ${item.category}`,
      item.artist_or_author ? `Karya: ${item.artist_or_author}` : null,
      item.file_size ? `Saiz: ${formatBytes(Number(item.file_size))}` : null,
      item.duration_seconds ? `Tempoh: ${formatTime(item.duration_seconds)}` : null,
      item.page_count ? `Halaman: ${item.page_count}` : null
    ].filter(Boolean);
    $('#detailMeta').innerHTML = metaBits.map((m) => `<span>• ${esc(m)}</span>`).join('');

    $('#detailTags').innerHTML = (item.tags || []).map((t) => `<span class="badge">#${esc(t)}</span>`).join('');

    const mediaBox = $('#detailMedia');
    if (item.type === 'image') {
      mediaBox.innerHTML = `<img src="${esc(item.file_url)}" alt="${esc(item.title)}" />`;
    } else if (item.type === 'soundtrack') {
      const cover = item.cover_url
        ? `<img src="${esc(item.cover_url)}" style="max-height:240px;border-radius:12px;margin-bottom:16px;" alt="" />`
        : `<div style="font-size:4rem;margin-bottom:12px;">🎧</div>`;
      mediaBox.innerHTML = `
        <div style="padding:28px;text-align:center;width:100%;">
          ${cover}
          <div style="margin-bottom:14px;font-weight:700;">${esc(item.title)}</div>
          <audio controls style="width:100%;" src="${esc(item.file_url)}"></audio>
          <div style="margin-top:12px;">
            <button class="btn btn-amber btn-sm" id="detailPlayGlobalBtn">Main di Pemain Utama</button>
          </div>
        </div>
      `;
      $('#detailPlayGlobalBtn').onclick = () => playTrackById(item.id);
    } else {
      mediaBox.innerHTML = `<iframe src="${esc(item.file_url)}" title="${esc(item.title)}"></iframe>`;
    }

    const dlBtn = $('#detailDownloadBtn');
    dlBtn.href = item.file_url;
    dlBtn.download = item.file_name || 'fail';

    const isSuper = state.user?.role === 'superadmin';
    $('#detailAdminEditBtn').classList.toggle('hidden', !isSuper);
    $('#detailAdminDeleteBtn').classList.toggle('hidden', !isSuper);
    $('#detailAdminEditBtn').onclick = () => {
      closeModal('detailModal');
      openEditModal(item);
    };
    $('#detailAdminDeleteBtn').onclick = async () => {
      await handleDeleteItem(item.id);
      closeModal('detailModal');
    };

    updateDetailLikeButton();
    $('#detailLikeBtn').onclick = () => handleLike(item.id);

    const loggedIn = Boolean(state.user);
    $('#commentForm').classList.toggle('hidden', !loggedIn);
    $('#commentLoginHint').classList.toggle('hidden', loggedIn);
    renderComments(data.comments || []);
    openModal('detailModal');
  } catch (err) {
    showToast(err.message);
  }
}

function renderComments(comments) {
  $('#detailCommentsCount').textContent = comments.length;
  const list = $('#commentsList');
  if (!comments.length) {
    list.innerHTML = `<li class="hint-box">Belum ada komen. Jadilah yang pertama!</li>`;
    return;
  }
  list.innerHTML = comments.map((cm) => {
    const canDelete = state.user && (state.user.role === 'superadmin' || state.user.id === cm.user_id);
    return `
      <li class="comment-item">
        <div class="comment-head">
          <div>
            <button class="author-link" data-comment-profile="${esc(cm.username)}">${esc(cm.display_name)}</button>
            ${cm.role === 'superadmin' ? '<span class="badge badge-amber">Superadmin</span>' : ''}
            <span style="color:var(--muted);">· ${new Date(cm.created_at).toLocaleString('ms-MY')}</span>
          </div>
          ${canDelete ? `<button class="btn btn-danger btn-sm" data-del-comment="${esc(cm.id)}">Padam</button>` : ''}
        </div>
        <p class="comment-body">${esc(cm.body)}</p>
      </li>
    `;
  }).join('');

  list.querySelectorAll('[data-comment-profile]').forEach((btn) => {
    btn.onclick = () => {
      closeModal('detailModal');
      openProfileModal(btn.dataset.commentProfile);
    };
  });

  list.querySelectorAll('[data-del-comment]').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api(`/api/comments/${btn.dataset.delComment}`, { method: 'DELETE' });
        await openDetailModal(state.currentDetailItem.id);
        await loadItems();
        showToast('Komen dipadam.');
      } catch (err) {
        showToast(err.message);
      }
    };
  });
}

// --- PROFILE MODAL ---
async function openProfileModal(username = null) {
  try {
    const isSelf = !username || (state.user && username.toLowerCase() === state.user.username.toLowerCase());
    const data = isSelf
      ? await api('/api/profile')
      : await api(`/api/users/${encodeURIComponent(username)}`);

    const u = data.user;
    $('#profileModalTitle').textContent = isSelf ? 'Profil Saya' : `Profil @${u.username}`;

    const avatarHtml = u.avatar_url
      ? `<img src="${esc(u.avatar_url)}" class="avatar-lg" alt="" />`
      : `<div class="avatar-lg">${esc(u.display_name.slice(0, 1).toUpperCase())}</div>`;

    const editSection = isSelf ? `
      <form id="editProfileForm" class="stack-form" style="background:var(--surface-2);padding:16px;border-radius:14px;border:1px solid var(--border);margin-bottom:18px;">
        <h3 style="margin:0;">Kemaskini Profil</h3>
        <label>Nama Paparan
          <input type="text" name="displayName" value="${esc(u.display_name)}" required maxlength="60" />
        </label>
        <label>Bio
          <textarea name="bio" rows="2" maxlength="400" placeholder="Ceritakan minat anda...">${esc(u.bio || '')}</textarea>
        </label>
        <label>Gambar Profil (Avatar ke R2)
          <input type="file" name="avatar" accept="image/*" />
        </label>
        <button type="submit" class="btn btn-primary btn-sm" style="align-self:flex-start;">Simpan Profil</button>
      </form>
    ` : '';

    const likedHtml = data.likedItems.length
      ? data.likedItems.map((it) => `
          <div class="manage-row">
            <div>
              <strong>${esc(it.title)}</strong>
              <div style="font-size:0.78rem;color:var(--muted);">${typeLabel(it.type)} · ${esc(it.category)}</div>
            </div>
            <button class="btn btn-ghost btn-sm" data-prof-open="${esc(it.id)}">Buka</button>
          </div>
        `).join('')
      : `<p class="hint-box">Tiada kandungan disukai lagi.</p>`;

    const commentsHtml = data.recentComments.length
      ? data.recentComments.map((c) => `
          <div class="comment-item">
            <div class="comment-head">
              <strong>Pada: ${esc(c.item_title)}</strong>
              <span style="color:var(--muted);">${new Date(c.created_at).toLocaleDateString('ms-MY')}</span>
            </div>
            <p class="comment-body">${esc(c.body)}</p>
          </div>
        `).join('')
      : `<p class="hint-box">Belum ada komen.</p>`;

    $('#profileContent').innerHTML = `
      <div class="profile-header">
        ${avatarHtml}
        <div>
          <div style="display:flex;align-items:center;gap:8px;">
            <h3 style="margin:0;font-size:1.3rem;">${esc(u.display_name)}</h3>
            <span class="badge ${u.role === 'superadmin' ? 'badge-amber' : 'badge-teal'}">${u.role === 'superadmin' ? 'Superadmin' : 'Ahli'}</span>
          </div>
          <div style="color:var(--muted);font-size:0.86rem;">@${esc(u.username)} ${u.email ? `· ${esc(u.email)}` : ''}</div>
          <p style="margin:8px 0 0;color:#dbe2ea;">${esc(u.bio || 'Tiada bio.')}</p>
        </div>
      </div>
      ${editSection}
      <div class="detail-layout">
        <div>
          <h3 style="margin-top:0;">Kandungan Disukai (${data.likedItems.length})</h3>
          <div class="manage-list">${likedHtml}</div>
        </div>
        <div>
          <h3 style="margin-top:0;">Komen Terkini (${data.recentComments.length})</h3>
          <div class="manage-list">${commentsHtml}</div>
        </div>
      </div>
    `;

    $('#profileContent').querySelectorAll('[data-prof-open]').forEach((btn) => {
      btn.onclick = () => {
        closeModal('profileModal');
        openDetailModal(btn.dataset.profOpen);
      };
    });

    const form = $('#editProfileForm');
    if (form) {
      form.onsubmit = async (e) => {
        e.preventDefault();
        try {
          const fd = new FormData(form);
          const res = await api('/api/profile', { method: 'PUT', body: fd });
          state.user = res.user;
          renderAuthHeader();
          showToast('Profil berjaya dikemaskini!');
          await openProfileModal(null);
        } catch (err) {
          showToast(err.message);
        }
      };
    }

    openModal('profileModal');
  } catch (err) {
    showToast(err.message);
  }
}

// --- SOUNDTRACK PLAYER ---
const audioEl = $('#audioElement');

function playTrackById(itemId) {
  const tracks = state.items.filter((i) => i.type === 'soundtrack');
  if (!tracks.length) return;
  state.playlist = tracks;
  const idx = tracks.findIndex((t) => t.id === itemId);
  state.currentTrackIndex = idx >= 0 ? idx : 0;
  startCurrentTrack();
}

function startCurrentTrack() {
  const track = state.playlist[state.currentTrackIndex];
  if (!track) return;
  $('#playerBar').classList.remove('hidden');
  $('#playerTitle').textContent = track.title;
  $('#playerArtist').textContent = track.artist_or_author || track.author_display_name || 'Soundtrack Pustaka';
  if (track.cover_url) {
    $('#playerCover').src = track.cover_url;
    $('#playerCover').classList.remove('hidden');
  } else {
    $('#playerCover').removeAttribute('src');
  }
  audioEl.src = track.file_url;
  audioEl.volume = Number($('#playerVolume').value || 0.85);
  audioEl.play().catch(() => {});
  $('#btnPlayPause').textContent = '⏸';
}

audioEl.addEventListener('timeupdate', () => {
  const dur = audioEl.duration || 0;
  const cur = audioEl.currentTime || 0;
  $('#playerCurrentTime').textContent = formatTime(cur);
  $('#playerDuration').textContent = formatTime(dur);
  $('#playerSeek').value = dur > 0 ? Math.round((cur / dur) * 100) : 0;
});

audioEl.addEventListener('ended', () => {
  if (state.playlist.length > 1) {
    state.currentTrackIndex = (state.currentTrackIndex + 1) % state.playlist.length;
    startCurrentTrack();
  } else {
    $('#btnPlayPause').textContent = '▶';
  }
});

$('#btnPlayPause').onclick = () => {
  if (!audioEl.src) return;
  if (audioEl.paused) {
    audioEl.play();
    $('#btnPlayPause').textContent = '⏸';
  } else {
    audioEl.pause();
    $('#btnPlayPause').textContent = '▶';
  }
};
$('#btnPrevTrack').onclick = () => {
  if (!state.playlist.length) return;
  state.currentTrackIndex = (state.currentTrackIndex - 1 + state.playlist.length) % state.playlist.length;
  startCurrentTrack();
};
$('#btnNextTrack').onclick = () => {
  if (!state.playlist.length) return;
  state.currentTrackIndex = (state.currentTrackIndex + 1) % state.playlist.length;
  startCurrentTrack();
};
$('#playerSeek').oninput = (e) => {
  if (audioEl.duration) audioEl.currentTime = (Number(e.target.value) / 100) * audioEl.duration;
};
$('#playerVolume').oninput = (e) => {
  audioEl.volume = Number(e.target.value);
};
$('#btnClosePlayer').onclick = () => {
  audioEl.pause();
  $('#playerBar').classList.add('hidden');
};

// --- SUPERADMIN PANEL & STUDIO ---
function switchAdminTab(tabName) {
  $$('[data-admin-tab]').forEach((b) => b.classList.toggle('active', b.dataset.adminTab === tabName));
  $('#adminTabUpload').classList.toggle('hidden', tabName !== 'upload');
  $('#adminTabStudio').classList.toggle('hidden', tabName !== 'studio');
  $('#adminTabManage').classList.toggle('hidden', tabName !== 'manage');
  $('#adminTabUsers').classList.toggle('hidden', tabName !== 'users');

  if (tabName === 'manage') renderAdminManageList();
  if (tabName === 'users') loadAdminStatsAndUsers();
  if (tabName === 'studio') renderSequencerGrid();
}

function renderSequencerGrid(activeCol = -1) {
  const labels = getTrackLabels();
  const grid = $('#sequencerGrid');
  grid.innerHTML = state.studioPattern.map((row, rIdx) => `
    <div class="seq-row">
      <span class="seq-label">${esc(labels[rIdx])}</span>
      ${row.map((val, cIdx) => `
        <button type="button"
          class="seq-step ${cIdx % 4 === 0 ? 'beat-start' : ''} ${val ? 'active' : ''} ${activeCol === cIdx ? 'playing' : ''}"
          data-row="${rIdx}" data-col="${cIdx}"
          aria-label="${esc(labels[rIdx])} langkah ${cIdx + 1}">
        </button>
      `).join('')}
    </div>
  `).join('');

  grid.querySelectorAll('.seq-step').forEach((btn) => {
    btn.onclick = () => {
      const r = Number(btn.dataset.row);
      const c = Number(btn.dataset.col);
      state.studioPattern[r][c] = state.studioPattern[r][c] ? 0 : 1;
      btn.classList.toggle('active', Boolean(state.studioPattern[r][c]));
    };
  });
}

function renderAdminManageList() {
  const list = $('#adminManageList');
  if (!state.items.length) {
    list.innerHTML = `<p class="hint-box">Tiada kandungan lagi.</p>`;
    return;
  }
  list.innerHTML = state.items.map((item) => `
    <div class="manage-row">
      <div>
        <strong>${esc(item.title)}</strong>
        <div style="font-size:0.78rem;color:var(--muted);">
          ${typeLabel(item.type)} · ${esc(item.category)} · ♥ ${item.likes_count || 0} · 💬 ${item.comments_count || 0}
        </div>
      </div>
      <div style="display:flex;gap:8px;">
        <button class="btn btn-ghost btn-sm" data-m-open="${esc(item.id)}">Lihat</button>
        <button class="btn btn-amber btn-sm" data-m-edit="${esc(item.id)}">Edit</button>
        <button class="btn btn-danger btn-sm" data-m-del="${esc(item.id)}">Padam</button>
      </div>
    </div>
  `).join('');

  list.querySelectorAll('[data-m-open]').forEach((b) => {
    b.onclick = () => { closeModal('adminModal'); openDetailModal(b.dataset.mOpen); };
  });
  list.querySelectorAll('[data-m-edit]').forEach((b) => {
    b.onclick = () => {
      const item = state.items.find((i) => i.id === b.dataset.mEdit);
      if (item) openEditModal(item);
    };
  });
  list.querySelectorAll('[data-m-del]').forEach((b) => {
    b.onclick = async () => {
      await handleDeleteItem(b.dataset.mDel);
      renderAdminManageList();
    };
  });
}

async function loadAdminStatsAndUsers() {
  try {
    const data = await api('/api/admin/stats');
    const s = data.stats;
    $('#adminStatsCards').innerHTML = `
      <div class="stat-card"><strong>${s.total_users}</strong><span>Pengguna</span></div>
      <div class="stat-card"><strong>${s.total_images}</strong><span>Gambar</span></div>
      <div class="stat-card"><strong>${s.total_soundtracks}</strong><span>Soundtrack</span></div>
      <div class="stat-card"><strong>${s.total_pdfs}</strong><span>Buku PDF</span></div>
      <div class="stat-card"><strong>${s.total_likes}</strong><span>Jumlah Suka</span></div>
      <div class="stat-card"><strong>${s.total_comments}</strong><span>Jumlah Komen</span></div>
    `;
    $('#adminUsersList').innerHTML = data.users.map((u) => `
      <div class="manage-row">
        <div>
          <strong>${esc(u.display_name)}</strong> <span class="badge ${u.role === 'superadmin' ? 'badge-amber' : ''}">${esc(u.role)}</span>
          <div style="font-size:0.78rem;color:var(--muted);">@${esc(u.username)} · ${esc(u.email)} · ♥ ${u.likes_count || 0} · 💬 ${u.comments_count || 0}</div>
        </div>
        ${u.id !== state.user.id ? `
          <button class="btn btn-ghost btn-sm" data-toggle-role="${esc(u.id)}" data-next-role="${u.role === 'superadmin' ? 'user' : 'superadmin'}">
            ${u.role === 'superadmin' ? 'Turun ke User' : 'Jadikan Superadmin'}
          </button>
        ` : '<span class="badge badge-teal">Anda</span>'}
      </div>
    `).join('');

    $('#adminUsersList').querySelectorAll('[data-toggle-role]').forEach((b) => {
      b.onclick = async () => {
        try {
          await api(`/api/admin/users/${b.dataset.toggleRole}/role`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ role: b.dataset.nextRole })
          });
          showToast('Peranan pengguna dikemaskini.');
          await loadAdminStatsAndUsers();
        } catch (err) {
          showToast(err.message);
        }
      };
    });
  } catch (err) {
    showToast(err.message);
  }
}

function openEditModal(item) {
  const f = $('#editItemForm');
  f.id.value = item.id;
  f.title.value = item.title || '';
  f.artistOrAuthor.value = item.artist_or_author || '';
  f.category.value = item.category || 'Umum';
  f.tags.value = (item.tags || []).join(', ');
  f.description.value = item.description || '';
  f.file.value = '';
  f.cover.value = '';
  $('#editError').classList.add('hidden');
  openModal('editItemModal');
}

async function handleDeleteItem(id) {
  if (!confirm('Adakah anda pasti mahu memadam kandungan ini daripada pangkalan data dan Cloudflare R2?')) {
    return;
  }
  try {
    await api(`/api/admin/items/${id}`, { method: 'DELETE' });
    showToast('Kandungan berjaya dipadam.');
    await loadItems();
  } catch (err) {
    showToast(err.message);
  }
}

// --- EVENT WIRING ---
function bindEvents() {
  $('#modalBackdrop').onclick = closeAllModals;
  $$('.modal-close').forEach((btn) => {
    btn.onclick = () => closeModal(btn.dataset.close);
  });

  $('#brandHome').onclick = (e) => {
    e.preventDefault();
    state.activeType = 'all';
    state.activeCategory = '';
    state.search = '';
    $('#searchInput').value = '';
    $$('#typeTabs .tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.type === 'all'));
    loadItems();
  };

  $$('#typeTabs .tab-btn').forEach((btn) => {
    btn.onclick = () => {
      state.activeType = btn.dataset.type;
      $$('#typeTabs .tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
      loadItems();
    };
  });

  let searchTimer;
  $('#searchInput').oninput = (e) => {
    state.search = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadItems, 250);
  };

  $('#categoryFilter').onchange = (e) => {
    state.activeCategory = e.target.value;
    loadItems();
  };

  // Grid delegation
  $('#libraryGrid').onclick = (e) => {
    const playBtn = e.target.closest('[data-play-id]');
    if (playBtn) {
      e.stopPropagation();
      playTrackById(playBtn.dataset.playId);
      return;
    }
    const likeBtn = e.target.closest('[data-like-id]');
    if (likeBtn) {
      e.stopPropagation();
      handleLike(likeBtn.dataset.likeId);
      return;
    }
    const editBtn = e.target.closest('[data-edit-id]');
    if (editBtn) {
      e.stopPropagation();
      const item = state.items.find((i) => i.id === editBtn.dataset.editId);
      if (item) openEditModal(item);
      return;
    }
    const delBtn = e.target.closest('[data-delete-id]');
    if (delBtn) {
      e.stopPropagation();
      handleDeleteItem(delBtn.dataset.deleteId);
      return;
    }
    const profBtn = e.target.closest('[data-profile]');
    if (profBtn) {
      e.stopPropagation();
      openProfileModal(profBtn.dataset.profile);
      return;
    }
    const openEl = e.target.closest('[data-open-id]');
    if (openEl) {
      openDetailModal(openEl.dataset.openId);
    }
  };

  // Auth tabs & forms
  $$('[data-auth-tab]').forEach((btn) => {
    btn.onclick = () => openAuthModal(btn.dataset.authTab);
  });

  $('#loginForm').onsubmit = async (e) => {
    e.preventDefault();
    const errEl = $('#loginError');
    errEl.classList.add('hidden');
    const fd = new FormData(e.target);
    try {
      const res = await api('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(fd))
      });
      state.user = res.user;
      renderAuthHeader();
      closeModal('authModal');
      await loadItems();
      showToast(`Selamat kembali, ${res.user.display_name}!`);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  };

  $('#registerForm').onsubmit = async (e) => {
    e.preventDefault();
    const errEl = $('#registerError');
    errEl.classList.add('hidden');
    const fd = new FormData(e.target);
    try {
      const res = await api('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(fd))
      });
      state.user = res.user;
      renderAuthHeader();
      closeModal('authModal');
      await loadItems();
      showToast(`Akaun berjaya didaftarkan! Selamat datang, ${res.user.display_name}.`);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  };

  // Comment submit
  $('#commentForm').onsubmit = async (e) => {
    e.preventDefault();
    if (!state.currentDetailItem) return;
    const text = $('#commentInput').value.trim();
    if (!text) return;
    try {
      await api(`/api/items/${state.currentDetailItem.id}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: text })
      });
      $('#commentInput').value = '';
      await openDetailModal(state.currentDetailItem.id);
      await loadItems();
    } catch (err) {
      showToast(err.message);
    }
  };

  // Superadmin button & tabs
  $('#btnQuickAdmin').onclick = () => {
    switchAdminTab('upload');
    openModal('adminModal');
  };
  $$('[data-admin-tab]').forEach((btn) => {
    btn.onclick = () => switchAdminTab(btn.dataset.adminTab);
  });

  // Upload type toggle
  $('#uploadTypeSelect').onchange = (e) => {
    const t = e.target.value;
    $('#uploadCoverWrap').classList.toggle('hidden', t === 'image');
    $('#uploadPagesWrap').classList.toggle('hidden', t !== 'pdf');
    $('#uploadDurationWrap').classList.toggle('hidden', t !== 'soundtrack');
    const fileInput = $('#uploadMainFile');
    if (t === 'image') fileInput.accept = 'image/*';
    else if (t === 'soundtrack') fileInput.accept = 'audio/*';
    else fileInput.accept = 'application/pdf';
  };
  $('#uploadTypeSelect').dispatchEvent(new Event('change'));

  // Detect audio duration automatically when selecting soundtrack file
  $('#uploadMainFile').onchange = (e) => {
    const file = e.target.files?.[0];
    if (file && $('#uploadTypeSelect').value === 'soundtrack') {
      const url = URL.createObjectURL(file);
      const audio = new Audio(url);
      audio.onloadedmetadata = () => {
        if (Number.isFinite(audio.duration)) {
          $('#uploadDurationInput').value = Math.round(audio.duration);
        }
        URL.revokeObjectURL(url);
      };
    }
  };

  $('#uploadItemForm').onsubmit = async (e) => {
    e.preventDefault();
    const errEl = $('#uploadError');
    errEl.classList.add('hidden');
    try {
      const fd = new FormData(e.target);
      await api('/api/admin/items', { method: 'POST', body: fd });
      e.target.reset();
      $('#uploadTypeSelect').dispatchEvent(new Event('change'));
      closeModal('adminModal');
      await loadItems();
      showToast('Kandungan berjaya dimuat naik ke R2 & Neon!');
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  };

  $('#editItemForm').onsubmit = async (e) => {
    e.preventDefault();
    const errEl = $('#editError');
    errEl.classList.add('hidden');
    const f = e.target;
    const fd = new FormData(f);
    if (!f.file.files.length) fd.delete('file');
    if (!f.cover.files.length) fd.delete('cover');
    try {
      await api(`/api/admin/items/${f.id.value}`, { method: 'PUT', body: fd });
      closeModal('editItemModal');
      await loadItems();
      if (!$('#adminModal').classList.contains('hidden')) renderAdminManageList();
      showToast('Perubahan disimpan.');
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  };

  // Soundtrack Studio Controls
  $('#studioBpm').oninput = (e) => {
    $('#studioBpmLabel').textContent = e.target.value;
  };
  $('#btnStudioPreset').onclick = () => {
    state.studioPattern = createRandomHarmonyPattern();
    renderSequencerGrid();
  };
  $('#btnStudioClear').onclick = () => {
    state.studioPattern = Array.from({ length: 6 }, () => Array(16).fill(0));
    renderSequencerGrid();
  };
  $('#btnStudioPreview').onclick = () => {
    if (state.studioPreviewHandle) {
      state.studioPreviewHandle.stop();
      state.studioPreviewHandle = null;
      $('#btnStudioPreview').textContent = '▶ Pratonton Audio';
      return;
    }
    $('#btnStudioPreview').textContent = '⏹ Henti Pratonton';
    state.studioPreviewHandle = previewPattern({
      pattern: state.studioPattern,
      bpm: Number($('#studioBpm').value),
      scaleName: $('#studioScale').value,
      onStep: (col) => renderSequencerGrid(col),
      onEnd: () => {
        state.studioPreviewHandle = null;
        $('#btnStudioPreview').textContent = '▶ Pratonton Audio';
      }
    });
  };

  $('#btnStudioPublish').onclick = async () => {
    const errEl = $('#studioError');
    errEl.classList.add('hidden');
    const title = $('#studioTitle').value.trim();
    if (!title) {
      errEl.textContent = 'Sila masukkan tajuk soundtrack.';
      errEl.classList.remove('hidden');
      return;
    }
    const btn = $('#btnStudioPublish');
    btn.disabled = true;
    btn.textContent = 'Menjana WAV & Memuat Naik...';
    try {
      const bpm = Number($('#studioBpm').value);
      const scaleName = $('#studioScale').value;
      const loops = Number($('#studioLoops').value);
      const { blob, durationSeconds } = await renderPatternToWav({
        pattern: state.studioPattern,
        bpm,
        loops,
        scaleName
      });

      const fd = new FormData();
      fd.set('type', 'soundtrack');
      fd.set('title', title);
      fd.set('artistOrAuthor', $('#studioArtist').value.trim() || state.user?.display_name || 'Studio Pustaka');
      fd.set('category', scaleName.toUpperCase());
      fd.set('tags', `studio,${scaleName},${bpm}bpm`);
      fd.set('description', $('#studioDesc').value.trim());
      fd.set('durationSeconds', String(durationSeconds));
      fd.set('metadata', JSON.stringify({ bpm, scaleName, loops, source: 'soundtrack-studio' }));
      fd.set('file', new File([blob], `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.wav`, { type: 'audio/wav' }));

      const coverFile = $('#studioCoverFile').files?.[0];
      if (coverFile) fd.set('cover', coverFile);

      await api('/api/admin/items', { method: 'POST', body: fd });
      closeModal('adminModal');
      await loadItems();
      showToast('Soundtrack ciptaan anda telah diterbitkan ke R2!');
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Jana WAV & Terbit ke R2';
    }
  };
}

async function init() {
  bindEvents();
  await refreshMe();
  await loadItems();
}

init();
