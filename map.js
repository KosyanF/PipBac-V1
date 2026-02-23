// ==========================================
// МОДУЛЬ КАРТЫ — Pip-Buck OS v6
// Использует MarkerRegistry (единый реестр маркеров)
// Touch-поддержка для мобильных
// ==========================================

(function () {
    'use strict';

    const MR = window.MarkerRegistry;

    // ── TAB ──
    const tabList = document.getElementById('nav-tabs');
    if (tabList && !document.getElementById('tab-map')) {
        const tab = document.createElement('div');
        tab.className = 'tab'; tab.id = 'tab-map'; tab.innerText = 'КАРТА';
        tab.onclick = () => window.switchTab('map');
        const radioTab = document.getElementById('tab-radio');
        if (radioTab && radioTab.nextSibling) tabList.insertBefore(tab, radioTab.nextSibling);
        else tabList.appendChild(tab);
    }

    window.modules = window.modules || {};

    // ── STATE ──
    let playerMarkers = JSON.parse(localStorage.getItem('pipboy_player_markers') || '[]');
    let selectedType = 'circle', focusedMarkerId = null;
    let offX = 0, offY = 0, scale = 1, deleteMode = false;
    let _wrap = null, _inner = null, _layer = null, _img = null;
    let _imgReady = false, _resizeTimer = null, _interactionInited = false;
    const _els = new Map();

    // ── SOCKET (once) ──
    if (!window._mapSocketInited) {
        window._mapSocketInited = true;
        const ms = () => AppState.get('mapState');
        socket.on('map_init',            d  => { AppState.merge('mapState', { gmMarkers: d.gmMarkers || [] }); sync(); });
        socket.on('map_gm_marker_add',   m  => { ms().gmMarkers.push(m); sync(); _refreshHome(); });
        socket.on('map_gm_marker_remove',id => { ms().gmMarkers = ms().gmMarkers.filter(m => m.id !== id); sync(); _refreshHome(); });
        socket.on('map_gm_markers_all',  a  => { AppState.merge('mapState', { gmMarkers: a }); sync(); _refreshHome(); });
    }

    function _refreshHome() {
        if (AppState.get('currentTab') === 'home') {
            const mods = AppState.get('modules');
            if (mods.home) mods.home.render(document.getElementById('module-content'), AppState.get('playerState'));
        }
    }

    // ── GEOMETRY ──
    function imgRect() {
        if (!_wrap || !_img) return { left: 0, top: 0, width: 1, height: 1 };
        const cW = _wrap.clientWidth, cH = _wrap.clientHeight;
        const a = (_imgReady && _img.naturalWidth) ? _img.naturalWidth / _img.naturalHeight : 16 / 9;
        let iW, iH;
        if (cW / cH > a) { iH = cH; iW = cH * a; } else { iW = cW; iH = cW / a; }
        return { left: (cW - iW) / 2, top: (cH - iH) / 2, width: iW, height: iH };
    }
    function n2s(nx, ny) { const r = imgRect(); return { sx: (r.left + nx * r.width) * scale + offX, sy: (r.top + ny * r.height) * scale + offY }; }
    function s2n(sx, sy) { const r = imgRect(); return { nx: ((sx - offX) / scale - r.left) / r.width, ny: ((sy - offY) / scale - r.top) / r.height }; }
    function minScale() { if (!_wrap) return 0.1; const r = imgRect(); return Math.min(_wrap.clientWidth / r.width, _wrap.clientHeight / r.height) * 0.9; }
    function applyTf() { if (_inner) _inner.style.transform = `translate(${offX}px,${offY}px) scale(${scale})`; posAll(); }

    // ── MARKERS ──
    function allMarkers() {
        return [
            ...playerMarkers.map(m => ({ ...m, source: 'player' })),
            ...((AppState.get('mapState') || {}).gmMarkers || []).map(m => ({ ...m, source: 'gm' })),
        ];
    }

    function createEl(m) {
        let el;
        if (m.source === 'gm') {
            el = MR.createGMMarkerElForPlayer(m);
        } else {
            el = MR.createPlayerMarkerEl(m, {
                onClick: (marker) => {
                    if (!deleteMode) return;
                    playerMarkers = playerMarkers.filter(pm => pm.id !== marker.id);
                    savePM(); removeEl(marker.id); updateDelBtn();
                }
            });
        }
        return el;
    }

    function removeEl(id) { const el = _els.get(id); if (el) { el.remove(); _els.delete(id); } }

    function sync() {
        if (!_layer) return;
        const all = allMarkers(), ids = new Set(all.map(m => m.id));
        for (const [id, el] of _els) { if (!ids.has(id)) { el.remove(); _els.delete(id); } }
        for (const m of all) {
            if (!_els.has(m.id)) {
                const el = createEl(m);
                _layer.appendChild(el);
                _els.set(m.id, el);
            }
        }
        posAll();
    }

    function posAll() {
        if (!_layer || !_wrap) return;
        for (const m of allMarkers()) {
            const el = _els.get(m.id); if (!el) continue;
            const { sx, sy } = n2s(m.nx, m.ny);
            el.style.left = sx + 'px'; el.style.top = sy + 'px';
        }
    }

    function savePM() { localStorage.setItem('pipboy_player_markers', JSON.stringify(playerMarkers)); }

    // ── UI BUTTONS ──
    function updateTypeBtns() {
        Object.keys(MR.PLAYER_MARKER_DEFS).forEach(k => {
            const btn = document.getElementById(`maptype-${k}`); if (!btn) return;
            btn.style.background = k === selectedType ? 'var(--pip-green)' : 'transparent';
            btn.style.color = k === selectedType ? '#051505' : 'var(--pip-green)';
        });
    }
    function updateDelBtn() {
        const btn = document.getElementById('map-delete-mode-btn'), toast = document.getElementById('map-delete-toast');
        if (btn) { btn.style.background = deleteMode ? '#ff3333' : 'transparent'; btn.style.color = deleteMode ? '#051505' : '#ff3333'; }
        if (toast) toast.style.display = deleteMode ? 'block' : 'none';
    }

    // ── PUBLIC API ──
    window.mapZoom = d => { scale = Math.max(minScale(), Math.min(20, scale + d)); applyTf(); };
    window.mapReset = () => { scale = 1; offX = 0; offY = 0; applyTf(); };
    window.mapSelectType = t => { selectedType = t; updateTypeBtns(); };
    window.mapToggleDeleteMode = () => { deleteMode = !deleteMode; updateDelBtn(); };
    window.focusMapMarker = id => { focusedMarkerId = id; window.switchTab('map'); };
    window.getQuestMarker = qt => ((AppState.get('mapState') || {}).gmMarkers || []).find(m => m.linkedQuest === qt) || null;

    // ── INTERACTION ──
    function initInteraction() {
        if (_interactionInited) return;
        _interactionInited = true;
        const w = _wrap;

        // Mouse
        let moved, dsx, dsy, dox, doy;
        w.addEventListener('mousedown', e => {
            if (e.button !== 0) return;
            moved = false; dsx = e.clientX; dsy = e.clientY; dox = offX; doy = offY;
            const mm = em => { const dx = em.clientX - dsx, dy = em.clientY - dsy; if (Math.abs(dx) > 5 || Math.abs(dy) > 5) { moved = true; offX = dox + dx; offY = doy + dy; applyTf(); } };
            const mu = eu => { document.removeEventListener('mousemove', mm); document.removeEventListener('mouseup', mu); if (!moved) doClick(eu.clientX, eu.clientY); };
            document.addEventListener('mousemove', mm); document.addEventListener('mouseup', mu);
        });
        w.addEventListener('wheel', e => {
            e.preventDefault();
            const r = w.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
            const d = e.deltaY < 0 ? 0.15 : -0.15, ns = Math.max(minScale(), Math.min(20, scale + d)), rat = ns / scale;
            offX = mx - rat * (mx - offX); offY = my - rat * (my - offY); scale = ns; applyTf();
        }, { passive: false });

        // Touch
        let tD = 0, tS = 1, tsx = 0, tsy = 0, tox = 0, toy = 0, tM = false;
        w.addEventListener('touchstart', e => {
            if (e.touches.length === 2) {
                const dx = e.touches[0].clientX - e.touches[1].clientX, dy = e.touches[0].clientY - e.touches[1].clientY;
                tD = Math.sqrt(dx * dx + dy * dy); tS = scale;
            } else if (e.touches.length === 1) { tM = false; tsx = e.touches[0].clientX; tsy = e.touches[0].clientY; tox = offX; toy = offY; }
        }, { passive: true });
        w.addEventListener('touchmove', e => {
            e.preventDefault();
            if (e.touches.length === 2) {
                const dx = e.touches[0].clientX - e.touches[1].clientX, dy = e.touches[0].clientY - e.touches[1].clientY;
                scale = Math.max(minScale(), Math.min(20, tS * Math.sqrt(dx * dx + dy * dy) / tD)); applyTf();
            } else if (e.touches.length === 1) {
                const dx = e.touches[0].clientX - tsx, dy = e.touches[0].clientY - tsy;
                if (Math.abs(dx) > 5 || Math.abs(dy) > 5) tM = true;
                offX = tox + dx; offY = toy + dy; applyTf();
            }
        }, { passive: false });
        w.addEventListener('touchend', e => { if (!tM && e.changedTouches.length === 1) doClick(e.changedTouches[0].clientX, e.changedTouches[0].clientY); }, { passive: true });

        new ResizeObserver(() => { clearTimeout(_resizeTimer); _resizeTimer = setTimeout(posAll, 80); }).observe(w);
    }

    function doClick(cx, cy) {
        if (deleteMode) return;
        const rect = _wrap.getBoundingClientRect();
        const { nx, ny } = s2n(cx - rect.left, cy - rect.top);
        if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return;
        const labelInput = document.getElementById('map-label-input');
        const label = labelInput ? labelInput.value.trim() : '';
        const m = { id: 'pm_' + Date.now(), type: selectedType, nx, ny, label, source: 'player' };
        playerMarkers.push({ id: m.id, type: m.type, nx, ny, label }); savePM();
        if (labelInput) labelInput.value = '';
        const el = createEl(m); _layer.appendChild(el); _els.set(m.id, el);
        const { sx, sy } = n2s(nx, ny); el.style.left = sx + 'px'; el.style.top = sy + 'px';
    }

    // ── BUILD DOM ──
    function buildDOM(container) {
        const wrap = document.createElement('div'); wrap.id = 'map-wrap';
        const btns = Object.entries(MR.PLAYER_MARKER_DEFS).map(([k, v]) =>
            `<button id="maptype-${k}" onclick="window.mapSelectType('${k}')" class="btn--compact"
                style="background:${selectedType === k ? 'var(--pip-green)' : 'transparent'};color:${selectedType === k ? '#051505' : 'var(--pip-green)'};">
                ${v.label}</button>`
        ).join('');
        wrap.innerHTML = `
            <div id="map-toolbar"><span class="toolbar-label">Метка:</span>${btns}
                <input id="map-label-input" type="text" placeholder="Подпись" maxlength="30">
                <button id="map-delete-mode-btn" onclick="window.mapToggleDeleteMode()">✕ УДАЛИТЬ</button></div>
            <div id="map-canvas-wrap"><div id="map-canvas-inner">
                <img id="map-img" src="/map.webp" crossorigin="anonymous" alt="Карта" draggable="false">
                <div class="scanline-map"></div></div>
            <div id="map-markers-overlay"></div>
            <div id="map-zoom-controls"><button onclick="window.mapZoom(0.25)">+</button><button onclick="window.mapZoom(-0.25)">−</button><button onclick="window.mapReset()" class="btn-zoom-reset">↺</button></div>
            <div id="map-hint">ЛКМ/тап — метка | зажать — перемещение | колесо/pinch — зум</div>
            <div id="map-delete-toast">РЕЖИМ УДАЛЕНИЯ: нажмите на свою метку</div></div>`;
        container.appendChild(wrap);
        _wrap = wrap.querySelector('#map-canvas-wrap'); _inner = wrap.querySelector('#map-canvas-inner');
        _layer = wrap.querySelector('#map-markers-overlay'); _img = wrap.querySelector('#map-img');
        _imgReady = _img.complete && !!_img.naturalWidth;
        if (!_imgReady) _img.addEventListener('load', () => { _imgReady = true; posAll(); }, { once: true });
    }

    // ── RENDER ──
    window.modules['map'] = {
        render(container) {
            socket.emit('map_request_init');
            const ex = document.getElementById('map-wrap');
            if (ex) { container.innerHTML = ''; container.appendChild(ex); }
            else { container.innerHTML = ''; buildDOM(container); }
            applyTf(); initInteraction(); sync(); updateDelBtn(); updateTypeBtns();
            if (focusedMarkerId) {
                const all = [...playerMarkers, ...((AppState.get('mapState') || {}).gmMarkers || [])];
                const t = all.find(m => m.id === focusedMarkerId);
                if (t && _wrap) {
                    scale = 2.5; const r = imgRect();
                    offX = _wrap.clientWidth / 2 - (r.left + t.nx * r.width) * scale;
                    offY = _wrap.clientHeight / 2 - (r.top + t.ny * r.height) * scale;
                    applyTf();
                }
                focusedMarkerId = null;
            }
        }
    };
    socket.emit('map_request_init');
})();
