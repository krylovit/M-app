// ===== видак =====
// ===== ВИДАК =====
const VIDEO_URL = API_URL + '/api/video/file';
let videoFiles = [];
let videoTree = null;
let videoPath = [];
let vcrVideo = null;
let vcrCurrentFile = null;
let vcrDirFiles = [];
let vcrSaveTimer = 0;
let vcrOsdTimer = null;
let vcrAudioCtx = null;
let vcrGain = null;
let vcrVolPct = parseInt(localStorage.getItem('vcr_vol') || '100', 10) || 100;
let vcrTracks = [];
let vcrTrackIdx = 0;
let vcrTrackOffset = 0;
let vcrSubs = [];
let vcrSubIdx = -1;
let vcrFileDur = 0; // настоящая длительность файла (frag-stream врёт про duration)
let vcrFsIdleTimer = null;

const vcrCollator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });

function videoSortNode(node) {
    node.files.sort((a, b) => vcrCollator.compare(a.name, b.name));
    Object.values(node.dirs).forEach(videoSortNode);
}

function videoBuildTree(files) {
    const root = { dirs: {}, files: [] };
    files.forEach(f => {
        const parts = f.path.split('/');
        let node = root;
        for (let i = 0; i < parts.length - 1; i++) {
            node = node.dirs[parts[i]] = node.dirs[parts[i]] || { dirs: {}, files: [] };
        }
        const nm = parts[parts.length - 1].replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
        node.files.push({ name: nm || parts[parts.length - 1], path: f.path });
    });
    videoSortNode(root);
    return root;
}

function videoNodeAt(path) {
    let node = videoTree;
    for (const p of path) node = node && node.dirs[p];
    return node;
}

function videoCountFiles(node) {
    let n = node.files.length;
    for (const d in node.dirs) n += videoCountFiles(node.dirs[d]);
    return n;
}

function vcrWatchedSet() {
    try { return new Set(JSON.parse(localStorage.getItem('vcr_watched') || '[]')); }
    catch (e) { return new Set(); }
}
function vcrMarkWatched(path) {
    const s = vcrWatchedSet();
    s.add(path);
    try { localStorage.setItem('vcr_watched', JSON.stringify([...s])); } catch (e) {}
}
function vcrGetPos(path) { return parseFloat(localStorage.getItem('vcr_pos_' + path) || '0') || 0; }
function vcrSetPos(path, t) { try { localStorage.setItem('vcr_pos_' + path, String(Math.floor(t))); } catch (e) {} }
function vcrClearPos(path) { try { localStorage.removeItem('vcr_pos_' + path); } catch (e) {} }

function vcrFmtTime(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    const mm = String(m).padStart(2, '0'), ss = String(s).padStart(2, '0');
    return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

async function showVideo() {
    currentView = 'video';
    setBackBtnVisible(true);
    if (!videoTree) {
        render(`<div class="dos-terminal">C:\\ВИДАК&gt; читаю каталог<span class="dos-cursor"></span></div>`);
        try {
            const r = await fetch(`${API_URL}/api/video/list`, { headers: HEADERS });
            const d = await r.json();
            if (d.success) {
                videoFiles = d.files || [];
                videoTree = videoBuildTree(videoFiles);
            }
        } catch (e) { /* fallthrough */ }
        if (!videoTree) {
            render(`<div class="dos-terminal">C:\\ВИДАК&gt; нет связи с сервером</div>`);
            return;
        }
    }
    renderVideoDir();
}

function vcrPlural(n, f) {
    const m = Math.abs(n) % 100, d = m % 10;
    if (m > 10 && m < 20) return n + ' ' + f[2];
    if (d > 1 && d < 5) return n + ' ' + f[1];
    return n + ' ' + (d === 1 ? f[0] : f[2]);
}

function vcrFmtSize(b) {
    if (!b) return '';
    const g = b / 1073741824;
    return g >= 1 ? g.toFixed(1) + 'G' : Math.round(b / 1048576) + 'M';
}

function vcrPosterUrl(path) {
    return `${API_URL}/api/video/poster/${path.split('/').map(encodeURIComponent).join('/')}`;
}

function renderVideoDir() {
    const node = videoNodeAt(videoPath);
    const watched = vcrWatchedSet();
    const pathStr = 'C:\\ВИДАК' + (videoPath.length ? '\\' + videoPath.join('\\') : '') + '&gt;';
    let upRow = '';
    if (videoPath.length) {
        upRow = `<div class="vid-row vid-dir" data-up="1"><span class="vid-ico">📁</span> ..</div>`;
    }
    let cards = '';
    if (node) {
        Object.keys(node.dirs).sort(vcrCollator.compare).forEach(d => {
            const sub = node.dirs[d];
            const seasons = Object.keys(sub.dirs).length;
            const cnt = videoCountFiles(sub);
            const meta = seasons
                ? `${vcrPlural(seasons, ['сезон', 'сезона', 'сезонов'])} · ${vcrPlural(cnt, ['серия', 'серии', 'серий'])}`
                : vcrPlural(cnt, ['файл', 'файла', 'файлов']);
            const full = videoPath.concat(d).join('/');
            cards += `
            <div class="vid-card" data-dir="${escapeHtml(d)}">
                <div class="vid-cover">
                    <span class="vid-fb">📁</span>
                    <img src="${vcrPosterUrl(full)}" loading="lazy" onerror="this.style.display='none'" alt="">
                    <div class="vid-scan"></div>
                </div>
                <div class="vid-meta"><div class="vid-name">${escapeHtml(d)}</div><div class="vid-sub">${meta}</div></div>
            </div>`;
        });
        node.files.forEach(f => {
            const w = watched.has(f.path) ? '<span class="vid-watched">✓</span>' : '';
            const pos = vcrGetPos(f.path);
            const resume = pos > 10 ? `<span class="vid-dim">[${vcrFmtTime(pos)}]</span>` : '';
            const ext = f.path.split('.').pop().toUpperCase();
            const size = (videoFiles.find(v => v.path === f.path) || {}).size;
            cards += `
            <div class="vid-card" data-path="${escapeHtml(f.path)}">
                <div class="vid-cover">
                    <span class="vid-fb">📼</span>
                    <img src="${vcrPosterUrl(f.path)}" loading="lazy" onerror="this.style.display='none'" alt="">
                    <div class="vid-scan"></div>
                </div>
                <div class="vid-meta">
                    <div class="vid-name">${escapeHtml(f.name)} ${w}${resume}</div>
                    <div class="vid-sub">${ext}${size ? ' · ' + vcrFmtSize(size) : ''}</div>
                </div>
            </div>`;
        });
    }
    const body = (!upRow && !cards)
        ? '<div class="vid-empty">КАТАЛОГ ПУСТ — КИНИ КАССЕТЫ В ПАПКУ</div>'
        : `${upRow}<div class="vid-grid">${cards}</div>`;
    render(`
        <div class="vid-browser">
            <div class="vid-path">${pathStr}<span class="dos-cursor"></span></div>
            ${body}
        </div>
    `);
    document.querySelectorAll('.vid-dir[data-up]').forEach(el =>
        el.addEventListener('click', () => { videoPath.pop(); renderVideoDir(); }));
    document.querySelectorAll('.vid-card[data-dir]').forEach(el =>
        el.addEventListener('click', () => { videoPath.push(el.getAttribute('data-dir')); renderVideoDir(); }));
    document.querySelectorAll('.vid-card[data-path]').forEach(el =>
        el.addEventListener('click', () => {
            const n = videoNodeAt(videoPath);
            vcrDirFiles = n ? n.files : [];
            showVideoPlayer(el.getAttribute('data-path'));
        }));
}

function vcrFileUrl(path) {
    return `${VIDEO_URL}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

function vcrStreamUrl(path, a, ss) {
    const enc = path.split('/').map(encodeURIComponent).join('/');
    return `${API_URL}/api/video/stream/${enc}?a=${a}&ss=${Math.max(0, Math.floor(ss))}`;
}

function vcrSubUrl(path, i, ss) {
    const enc = path.split('/').map(encodeURIComponent).join('/');
    return `${API_URL}/api/video/subs/${enc}?s=${i}&ss=${Math.max(0, Math.floor(ss))}`;
}

function vcrApplySub() {
    const tr = document.getElementById('vcrSub');
    if (!tr || !vcrVideo || !vcrCurrentFile) return;
    if (vcrSubIdx < 0 || vcrSubIdx >= vcrSubs.length) { tr.removeAttribute('src'); tr.track.mode = 'hidden'; return; }
    tr.src = vcrSubUrl(vcrCurrentFile.path, vcrSubIdx, vcrTrackOffset);
    tr.track.mode = 'showing';
}

function vcrSwitchSub() {
    if (!vcrSubs.length || !vcrVideo) return;
    vcrSubIdx = vcrSubIdx + 1 >= vcrSubs.length ? -1 : vcrSubIdx + 1;
    vcrApplySub();
    if (vcrSubIdx < 0) vcrOsd('CC OFF');
    else { const s = vcrSubs[vcrSubIdx]; vcrOsd(`CC ${(s.lang || 'und').toUpperCase()}${s.title ? ' ' + s.title : ''}`); }
}

function vcrAbsTime() { return vcrVideo ? vcrTrackOffset + (vcrVideo.currentTime || 0) : 0; }
// frag-MP4 стрима отдаёт кривой duration (кусок/Infinity/растёт) — берём
// кэшированную длительность файла, иначе бар уезжает в конец при живом фильме
function vcrAbsDur() {
    if (vcrFileDur) return vcrFileDur;
    const d = vcrVideo && vcrVideo.duration;
    return (d && isFinite(d)) ? vcrTrackOffset + d : vcrTrackOffset;
}

// iOS/Safari: нативное переключение дорожек mp4 без stream-эндпоинта
// (stream chunked без Range — WebKit роняет media). Возвращает AudioTrackList или null.
function vcrNativeAudio() {
    const at = vcrVideo && vcrVideo.audioTracks;
    return (at && at.length > 1) ? at : null;
}

function vcrSeekAbs(t) {
    if (!vcrVideo) return;
    if (vcrNativeAudio()) {
        // /file держит Range — нативный seek по любой позиции
        vcrVideo.currentTime = Math.max(0, Math.min(t, vcrVideo.duration || t));
        return;
    }
    const rel = t - vcrTrackOffset;
    const s = vcrVideo.seekable;
    const inRange = s.length && rel >= s.start(0) && rel <= s.end(s.length - 1);
    if (vcrTrackOffset === 0 || (rel >= 0 && inRange)) {
        vcrVideo.currentTime = Math.max(0, rel);
        return;
    }
    vcrTrackOffset = Math.max(0, t);
    vcrVideo.src = vcrStreamUrl(vcrCurrentFile.path, vcrTrackIdx, vcrTrackOffset);
    vcrVideo.play().catch(() => {});
    vcrApplySub();
    vcrOsd('BUFFERING…'); vcrTracking();
}

async function vcrLoadTracks(path, file) {
    vcrTracks = []; vcrTrackIdx = 0; vcrTrackOffset = 0; vcrSubs = []; vcrSubIdx = -1;
    try {
        const enc = path.split('/').map(encodeURIComponent).join('/');
        const r = await fetch(`${API_URL}/api/video/tracks/${enc}`, { headers: HEADERS });
        const d = await r.json();
        if (!d.success || vcrCurrentFile !== file) return;
        if (d.tracks && d.tracks.length > 1) {
            vcrTracks = d.tracks;
            const btn = document.getElementById('vcrAud');
            if (btn) btn.style.display = '';
        }
        if (d.subs && d.subs.length) {
            vcrSubs = d.subs;
            const cb = document.getElementById('vcrCc');
            if (cb) cb.style.display = '';
        }
    } catch (e) { /* no tracks api */ }
}

function vcrSwitchTrack() {
    if (vcrTracks.length < 2 || !vcrVideo || !vcrCurrentFile) return;
    vcrTrackIdx = (vcrTrackIdx + 1) % vcrTracks.length;
    const at = vcrNativeAudio();
    if (at) {
        // нативный путь (iOS/Safari): переключаем дорожку в том же src,
        // позиция и буфер сохраняются, stream-эндпоинт не нужен
        for (let i = 0; i < at.length; i++) at[i].enabled = (i === vcrTrackIdx);
    } else {
        const pos = vcrAbsTime();
        vcrTrackOffset = pos;
        vcrVideo.src = vcrStreamUrl(vcrCurrentFile.path, vcrTrackIdx, pos);
        vcrVideo.play().catch(() => {});
        vcrApplySub();
    }
    const tr = vcrTracks[vcrTrackIdx];
    vcrOsd(`AUDIO ${vcrTrackIdx + 1}/${vcrTracks.length} ${(tr.lang || 'und').toUpperCase()}${tr.title ? ' ' + tr.title : ''}`);
    vcrTracking();
}

function vcrOsd(text) {
    const osd = document.getElementById('vcrOsd');
    if (!osd) return;
    osd.textContent = text;
    osd.classList.add('show');
    clearTimeout(vcrOsdTimer);
    vcrOsdTimer = setTimeout(() => osd.classList.remove('show'), 900);
}

function vcrTracking() {
    const t = document.getElementById('vcrTracking');
    if (!t) return;
    t.classList.remove('on');
    void t.offsetWidth;
    t.classList.add('on');
}

// в фулскрине дека — автоскрывающийся оверлей: активность будит её на 3с,
// на паузе не прячем (иначе не снять с паузы)
function vcrIsFs() {
    const r = document.querySelector('.vcr');
    return !!(document.fullscreenElement || document.webkitFullscreenElement
        || (r && r.classList.contains('vcr-pseudo-fs')));
}
function vcrFsWake() {
    const r = document.querySelector('.vcr');
    if (!r || !vcrIsFs()) return;
    r.classList.remove('vcr-idle');
    clearTimeout(vcrFsIdleTimer);
    vcrFsIdleTimer = setTimeout(() => {
        if (vcrIsFs() && vcrVideo && !vcrVideo.paused) r.classList.add('vcr-idle');
    }, 3000);
}
function vcrFsSleep() {
    const r = document.querySelector('.vcr');
    if (!r) return;
    clearTimeout(vcrFsIdleTimer);
    r.classList.add('vcr-idle');
}
// Telegram WebView всегда обрезан шапкой мини-аппа — выйти за неё через CSS
// нельзя. tg.requestFullscreen (Bot API 8.0+) прячет шапку и разворачивает
// сам WebView на весь экран — поверх него работает наш pseudo-fs оверлей.
function vcrTgFs(on) {
    try {
        const t = window.Telegram && window.Telegram.WebApp;
        if (!t || !t.isVersionAtLeast || !t.isVersionAtLeast('8.0')) return;
        if (on && t.requestFullscreen) t.requestFullscreen();
        if (!on && t.exitFullscreen) t.exitFullscreen();
    } catch (e) {}
}
try {
    const _tg = window.Telegram && window.Telegram.WebApp;
    if (_tg && _tg.onEvent) _tg.onEvent('fullscreenChanged', () => {
        if (!_tg.isFullscreen) vcrFsExitPseudo();
    });
} catch (e) {}
// #content имеет backdrop-filter → он становится containing block'ом для
// position:fixed потомков и pseudo-fs фиксится от #content, а не от viewport.
// Поэтому плеер выносится в body на время CSS-фулскрина.
function vcrFsEnterPseudo() {
    const r = document.querySelector('.vcr');
    if (!r) return;
    if (r.parentElement !== document.body) document.body.appendChild(r);
    r.classList.add('vcr-pseudo-fs');
    vcrTgFs(true);
    vcrFsWake();
}
function vcrFsExitPseudo() {
    const r = document.querySelector('.vcr');
    if (!r || !r.classList.contains('vcr-pseudo-fs')) return;
    r.classList.remove('vcr-pseudo-fs');
    vcrTgFs(false);
    const c = document.getElementById('content');
    if (c && r.parentElement !== c) c.appendChild(r);
}
function vcrOnFsChange() {
    const r = document.querySelector('.vcr');
    if (document.fullscreenElement || document.webkitFullscreenElement) {
        vcrFsExitPseudo(); // реальный fs приоритетнее CSS-имитации
        vcrFsWake();
        return;
    }
    clearTimeout(vcrFsIdleTimer);
    if (r) r.classList.remove('vcr-idle');
}
function vcrOnKey(e) {
    if (e.key !== 'Escape') return;
    vcrFsExitPseudo();
}

function vcrUpdateDisplay() {
    if (!vcrVideo) return;
    const mode = document.getElementById('vcrMode');
    const time = document.getElementById('vcrTime');
    const fill = document.getElementById('vcrFill');
    const btn = document.getElementById('vcrPlay');
    const playing = !vcrVideo.paused && !vcrVideo.ended;
    if (mode) mode.textContent = vcrVideo.ended ? 'STOP ■' : (playing ? 'PLAY ▶' : 'PAUSE ❚❚');
    if (time) time.textContent = `${vcrFmtTime(vcrAbsTime())} / ${vcrFmtTime(vcrAbsDur())}`;
    if (fill && vcrAbsDur()) fill.style.width = (vcrAbsTime() / vcrAbsDur() * 100) + '%';
    if (btn) { btn.textContent = playing ? '⏸' : '▶'; btn.classList.toggle('lit', playing); }
}

function showVideoPlayer(path) {
    if (vcrVideo) stopVideo();
    vcrTracks = []; vcrTrackIdx = 0; vcrTrackOffset = 0; vcrFileDur = 0;
    currentView = 'videoplayer';
    setBackBtnVisible(true);
    const file = videoFiles.find(f => f.path === path) || { path, name: path.split('/').pop().replace(/\.[^.]+$/, '') };
    vcrCurrentFile = file;
    const saved = vcrGetPos(path);
    if (radioAudio && radioPlaying) { radioAudio.pause(); radioPlaying = false; }
    render(`
        <div class="vcr">
            <div class="vcr-screen" id="vcrScreen">
                <video id="vcrVideo" playsinline webkit-playsinline crossorigin="anonymous" preload="auto" src="${vcrFileUrl(path)}"><track id="vcrSub" kind="subtitles" srclang="ru" label="CC"></video>
                <div class="vcr-tracking" id="vcrTracking"></div>
                <div class="vcr-osd" id="vcrOsd"></div>
            </div>
            <div class="vcr-deck">
                <div class="vcr-display">
                    <span class="vcr-mode" id="vcrMode">PLAY ▶</span>
                    <span class="vcr-time" id="vcrTime">00:00 / 00:00</span>
                </div>
                <div class="vcr-title" id="vcrTitle">${escapeHtml(file.name)}</div>
                <div class="vcr-progress" id="vcrProgress"><div class="vcr-progress-fill" id="vcrFill"></div></div>
                <div class="vcr-controls">
                    <button class="deck-btn" id="vcrPrev" title="Пред.">⏮</button>
                    <button class="deck-btn" id="vcrRew" title="-10 сек">⏪</button>
                    <button class="deck-btn lit" id="vcrPlay">⏸</button>
                    <button class="deck-btn" id="vcrFfwd" title="+10 сек">⏩</button>
                    <button class="deck-btn" id="vcrNext" title="След.">⏭</button>
                    <button class="deck-btn" id="vcrAud" title="Дорожка" style="display:none">🔀</button>
                    <button class="deck-btn" id="vcrCc" title="Субтитры" style="display:none">CC</button>
                    <button class="deck-btn" id="vcrFs" title="Fullscreen">⛶</button>
                </div>
                <div class="vcr-vol">
                    <span class="vcr-vol-ico">🔊</span>
                    <input type="range" id="vcrVol" class="vcr-vol-slider" min="0" max="300" value="${vcrVolPct}">
                    <span class="vcr-vol-pct" id="vcrVolPct">${vcrVolPct}%</span>
                </div>
            </div>
        </div>
    `);

    vcrVideo = document.getElementById('vcrVideo');
    const screen = document.getElementById('vcrScreen');

    vcrVideo.addEventListener('loadedmetadata', () => {
        // честная длительность — только с прямого файла (offset=0); у frag-стрима она кривая
        if (vcrTrackOffset === 0 && vcrVideo.duration && isFinite(vcrVideo.duration)) {
            vcrFileDur = vcrVideo.duration;
        }
        if (vcrTrackOffset === 0 && saved > 10 && saved < vcrAbsDur() - 10) {
            vcrVideo.currentTime = saved;
            vcrOsd(`RESUME ${vcrFmtTime(saved)}`);
        }
        vcrUpdateDisplay();
    });
    vcrVideo.addEventListener('play', () => { vcrApplyVolume(); vcrUpdateDisplay(); vcrFsWake(); });
    vcrVideo.addEventListener('pause', () => { vcrUpdateDisplay(); vcrFsWake(); });
    vcrVideo.addEventListener('seeking', vcrTracking);
    vcrVideo.addEventListener('timeupdate', () => {
        vcrUpdateDisplay();
        const now = Date.now();
        if (now - vcrSaveTimer > 4000 && vcrAbsDur()) {
            vcrSaveTimer = now;
            vcrSetPos(path, vcrAbsTime());
        }
    });
    vcrVideo.addEventListener('ended', () => {
        vcrMarkWatched(path);
        vcrClearPos(path);
        const idx = vcrDirFiles.findIndex(f => f.path === path);
        if (idx >= 0 && idx + 1 < vcrDirFiles.length) {
            vcrOsd('NEXT TAPE');
            showVideoPlayer(vcrDirFiles[idx + 1].path);
        } else {
            vcrUpdateDisplay();
        }
    });
    vcrVideo.addEventListener('error', () => {
        const t = document.getElementById('vcrTitle');
        if (t) t.textContent = '⚠ НЕ ЧИТАЕТСЯ — НУЖНА КОНВЕРТАЦИЯ В MP4';
    });
    vcrVideo.play().catch(e => console.warn('vcr play failed', e));

    screen.addEventListener('click', (e) => {
        if (e.target.closest('.vcr-osd')) return;
        if (vcrIsFs()) {
            // в фулскрине тап дёргает оверлей, пауза — только по кнопке
            const r = document.querySelector('.vcr');
            if (r.classList.contains('vcr-idle')) vcrFsWake(); else vcrFsSleep();
            return;
        }
        if (vcrVideo.paused) { vcrVideo.play().catch(() => {}); vcrOsd('PLAY ▶'); }
        else { vcrVideo.pause(); vcrOsd('PAUSE ❚❚'); }
    });

    document.getElementById('vcrPlay').addEventListener('click', () => {
        if (vcrVideo.paused) vcrVideo.play().catch(() => {}); else vcrVideo.pause();
    });
    document.getElementById('vcrRew').addEventListener('click', () => {
        vcrSeekAbs(vcrAbsTime() - 10);
        vcrOsd('◀◀ -10');
    });
    document.getElementById('vcrFfwd').addEventListener('click', () => {
        vcrSeekAbs(vcrAbsTime() + 10);
        vcrOsd('+10 ▶▶');
    });
    document.getElementById('vcrPrev').addEventListener('click', () => {
        const idx = vcrDirFiles.findIndex(f => f.path === path);
        if (idx > 0) showVideoPlayer(vcrDirFiles[idx - 1].path);
    });
    document.getElementById('vcrNext').addEventListener('click', () => {
        const idx = vcrDirFiles.findIndex(f => f.path === path);
        if (idx >= 0 && idx + 1 < vcrDirFiles.length) showVideoPlayer(vcrDirFiles[idx + 1].path);
    });
    document.getElementById('vcrFs').addEventListener('click', async () => {
        const vcrRoot = document.querySelector('.vcr');
        if (document.fullscreenElement || document.webkitFullscreenElement) {
            (document.exitFullscreen || document.webkitExitFullscreen).call(document);
            return;
        }
        if (vcrRoot.classList.contains('vcr-pseudo-fs')) { vcrFsExitPseudo(); return; }
        // нативный iOS-фулскрин на video не используем: прячет деку и сбрасывает
        // дорожки/сабы. requestFullscreen на iPhone может вернуть промис, который
        // никогда не резолвится — поэтому НЕ await'им, а проверяем результат по
        // таймауту и падаем в pseudo-fs
        try {
            if (vcrRoot.requestFullscreen) vcrRoot.requestFullscreen().catch(() => {});
        } catch (e) { /* WebView отклонил — CSS-фулскрин */ }
        setTimeout(() => {
            if (document.fullscreenElement || document.webkitFullscreenElement) vcrFsWake();
            else vcrFsEnterPseudo();
        }, 400);
    });
    const volSlider = document.getElementById('vcrVol');
    if (volSlider) {
        volSlider.addEventListener('input', () => {
            vcrVolPct = parseInt(volSlider.value, 10);
            vcrApplyVolume();
            const pct = document.getElementById('vcrVolPct');
            if (pct) pct.textContent = vcrVolPct + '%';
            vcrOsd('VOL ' + vcrVolPct + '%');
            try { localStorage.setItem('vcr_vol', String(vcrVolPct)); } catch (e) {}
        });
    }
    document.getElementById('vcrAud').addEventListener('click', vcrSwitchTrack);
    document.getElementById('vcrCc').addEventListener('click', vcrSwitchSub);
    document.getElementById('vcrProgress').addEventListener('click', (e) => {
        if (!vcrVideo.duration) return;
        const r = e.currentTarget.getBoundingClientRect();
        vcrSeekAbs(vcrAbsDur() * Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)));
        vcrTracking();
    });
    const vcrRootEl = document.querySelector('.vcr');
    vcrRootEl.addEventListener('mousemove', vcrFsWake);
    vcrRootEl.addEventListener('touchstart', vcrFsWake, { passive: true });
    document.addEventListener('fullscreenchange', vcrOnFsChange);
    document.addEventListener('webkitfullscreenchange', vcrOnFsChange);
    document.addEventListener('keydown', vcrOnKey);

    vcrLoadTracks(path, vcrCurrentFile);
}

function vcrEnsureAudio() {
    if (!vcrVideo || vcrGain) return true;
    try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return false;
        vcrAudioCtx = vcrAudioCtx || new AC();
        if (vcrAudioCtx.state === 'suspended') vcrAudioCtx.resume().catch(() => {});
        const src = vcrAudioCtx.createMediaElementSource(vcrVideo);
        vcrGain = vcrAudioCtx.createGain();
        src.connect(vcrGain).connect(vcrAudioCtx.destination);
        return true;
    } catch (e) { return false; }
}

function vcrApplyVolume() {
    if (!vcrVideo) return;
    const g = Math.max(0, vcrVolPct / 100);
    if (vcrGain) { vcrVideo.volume = 1; vcrGain.gain.value = g; return; }
    if (vcrVolPct <= 100) { vcrVideo.volume = g; return; }
    if (vcrEnsureAudio()) { vcrVideo.volume = 1; vcrGain.gain.value = g; }
    else vcrVideo.volume = 1;
}

function stopVideo() {
    if (vcrVideo) {
        if (vcrCurrentFile && vcrAbsDur() && !vcrVideo.ended) {
            if (vcrAbsTime() > vcrAbsDur() * 0.95) {
                vcrMarkWatched(vcrCurrentFile.path);
                vcrClearPos(vcrCurrentFile.path);
            } else {
                vcrSetPos(vcrCurrentFile.path, vcrAbsTime());
            }
        }
        vcrVideo.pause();
        vcrVideo.removeAttribute('src');
        vcrVideo.load();
        vcrVideo = null;
        vcrGain = null;
    }
}

