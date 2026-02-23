(function() {
    const tabList = document.getElementById('nav-tabs');
    const tabId = 'tab-home';

    if (tabList && !document.getElementById(tabId)) {
        const tab = document.createElement('div');
        tab.className = 'tab';
        tab.id = tabId;
        tab.innerText = 'ГЛАВНАЯ';
        tab.onclick = () => window.switchTab('home');
        tabList.insertBefore(tab, tabList.firstChild);
    }

    window.modules = window.modules || {};
    window.modules['home'] = {
        render: function(container, state) {
            const s = (state && state.home) ? state.home : {};
            const quests = s.quests || [];
            const radioPreview = s.radio || null;

            const dmLogs = window.dmLog || [];
            const lastDMs = dmLogs.slice(-3);
            const msgPreviewHTML = lastDMs.length > 0
                ? lastDMs.map(m => {
                    const who = m.fromPlayer ? 'ВЫ' : (m.npcName || '???');
                    return `<div class="home-dm-preview">
                        <span class="home-dm-preview__meta">[${m.timestamp}] ${who}:</span><br>${m.message}
                    </div>`;
                }).join('')
                : null;

            const currentTime = document.getElementById('clock')?.innerText || '--:--:--';
            const gmMarkers = (window.mapState && window.mapState.gmMarkers) ? window.mapState.gmMarkers : [];

            const QUEST_MARKER_ICONS = {
                quest_normal:    { sym: '◈', color: '#4af626' },
                quest_important: { sym: '◆', color: '#ffd700' },
                quest_critical:  { sym: '⬟', color: '#ff3333' },
                triangle_down:   { sym: '▼', color: '#ff6b35' },
                star:            { sym: '★', color: '#ffd700' },
            };

            const questsHTML = quests.length > 0
                ? quests.map((q, idx) => {
                    const linkedMarker = gmMarkers.find(m => m.linkedQuest === q);
                    const markerInfo = linkedMarker ? (QUEST_MARKER_ICONS[linkedMarker.type] || { sym: '▼', color: '#ff6b35' }) : null;

                    const markerBtn = markerInfo
                        ? `<button onclick="window.focusMapMarker('${linkedMarker.id}')"
                                title="Открыть на карте" class="quest-map-btn"
                                style="color:${markerInfo.color};border-color:${markerInfo.color};">
                                ${markerInfo.sym}</button>`
                        : '';

                    return `
                        <li class="quest-item">
                            <span class="quest-marker">▸</span>
                            <span class="quest-text">${q}</span>
                            ${markerBtn}
                            <button onclick="window.removePlayerQuest(${idx})" class="quest-btn" title="Завершить задачу">✓</button>
                        </li>
                    `;
                }).join('')
                : `<li class="quest-empty">Ожидание директив Смотрителя...</li>`;

            container.innerHTML = `
                <div class="home-root">
                    <div class="home-topbar">
                        <div><span class="status-dot"></span>ПОДКЛЮЧЕНО К СЕТИ СТОЙЛА</div>
                        <div>ВРЕМЯ: ${currentTime}</div>
                    </div>

                    <div class="home-quests">
                        <div class="panel__header">Активные задачи</div>
                        <ul class="quest-list">${questsHTML}</ul>
                    </div>

                    <div class="home-emblem">
                        <div class="emblem-ring">
                            <svg class="emblem-svg" viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg">
                                <path d="M 100,48 L 106.9,83.4 L 136.7,63.3 L 116.6,93.1 L 152,100 L 116.6,106.9 L 136.7,136.7 L 106.9,116.6 L 100,152 L 93.1,116.6 L 63.3,136.7 L 83.4,106.9 L 48,100 L 83.4,93.1 L 63.3,63.3 L 93.1,83.4 Z" fill="var(--pip-green)" opacity="0.95"/>
                                <path d="M 67,25 L 69,35 L 79,37 L 69,39 L 67,49 L 65,39 L 55,37 L 65,35 Z" fill="var(--pip-green)" opacity="0.70"/>
                                <path d="M 133,25 L 135,35 L 145,37 L 135,39 L 133,49 L 131,39 L 121,37 L 131,35 Z" fill="var(--pip-green)" opacity="0.70"/>
                                <path d="M 30,88 L 32,98 L 42,100 L 32,102 L 30,112 L 28,102 L 18,100 L 28,98 Z" fill="var(--pip-green)" opacity="0.70"/>
                                <path d="M 170,88 L 172,98 L 182,100 L 172,102 L 170,112 L 168,102 L 158,100 L 168,98 Z" fill="var(--pip-green)" opacity="0.70"/>
                                <path d="M 67,151 L 69,161 L 79,163 L 69,165 L 67,175 L 65,165 L 55,163 L 65,161 Z" fill="var(--pip-green)" opacity="0.70"/>
                                <path d="M 133,151 L 135,161 L 145,163 L 135,165 L 133,175 L 131,165 L 121,163 L 131,161 Z" fill="var(--pip-green)" opacity="0.70"/>
                            </svg>
                        </div>
                        <div class="emblem-caption">Stable-Tec&nbsp;&nbsp;OS</div>
                    </div>

                    <div class="home-feeds">
                        <div class="feed-block">
                            <div class="panel__header">Радиоприём</div>
                            <div class="feed-content">${radioPreview || '<span class="feed-empty">нет сигнала</span>'}</div>
                        </div>
                        <div class="feed-block">
                            <div class="panel__header">Личные сообщения</div>
                            <div class="feed-content">${msgPreviewHTML || '<span class="feed-empty">входящих нет</span>'}</div>
                        </div>
                    </div>

                    <div class="home-achievements">
                        <div class="achv-label">Достижения</div>
                        <div class="achv-slot">———</div>
                        <div class="achv-slot">———</div>
                        <div class="achv-slot">———</div>
                        <div class="achv-slot">———</div>
                        <div class="achv-slot">———</div>
                    </div>
                </div>
            `;
        }
    };
})();
