// ==========================================
// Pip-Buck SERVER v8
// Фаза 1: Безопасность, валидация, rate limiting
// Фаза 3: Storage layer, логирование, без дублирования
// ==========================================

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');

const storage = require('./storage');
const RateLimiter = require('./rateLimiter');
const log = require('./logger');
const V = require('./validation');

// ===== КОНФИГ =====

const CONFIG_PATH = path.join(__dirname, 'config', 'settings.json');
let config = { port: 3000, maxPlayers: 5, gmPassword: 'admin' };
try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    config = { ...config, ...raw };
} catch (e) {
    log.warn('CONFIG', 'Не удалось прочитать config/settings.json, используются значения по умолчанию');
}

const PORT = process.env.PORT || config.port || 3000;
const GM_PASSWORD = process.env.GM_PASSWORD || config.gmPassword || 'admin';

// ===== ИНИЦИАЛИЗАЦИЯ =====

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const rateLimiter = new RateLimiter();

app.use(express.static(path.join(__dirname, 'public')));
app.get('/admin', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

storage.ensureDataFiles();

let radioHistory = storage.loadRadio();
let dmHistory    = storage.loadDM();
let playersState = storage.loadPlayers();
let gmMapMarkers = storage.loadMarkers();

// ===== АВТОРИЗАЦИЯ (Фаза 1.2) =====

function requireGM(socket) {
    if (socket.data.role !== 'gm') {
        log.warn('AUTH', `Отклонено: не-GM сокет ${socket.id} попытался выполнить GM-действие`);
        return false;
    }
    return true;
}

function requirePlayer(socket, playerId) {
    if (socket.data.role !== 'player') return false;
    if (socket.data.playerId !== playerId) {
        log.warn('AUTH', `Отклонено: игрок ${socket.data.playerId} попытался изменить ${playerId}`);
        return false;
    }
    return true;
}

// ===== ЕДИНАЯ ФУНКЦИЯ ОБНОВЛЕНИЯ STATE (Фаза 3.2) =====

function updatePlayerState(playerId, newState) {
    if (!playersState[playerId]) return false;
    if (!playersState[playerId].state) playersState[playerId].state = {};

    for (const moduleName in newState) {
        playersState[playerId].state[moduleName] = {
            ...(playersState[playerId].state[moduleName] || {}),
            ...newState[moduleName],
        };
    }

    storage.savePlayers(playersState);

    io.to(playerId).emit('server_event', {
        type: 'state_update',
        target: playerId,
        payload: playersState[playerId].state,
    });

    io.emit('gm_update_players', playersState);
    return true;
}

// ===== УНИКАЛЬНОСТЬ СЕССИИ (Фаза 1.6) =====

function getActiveSocketsInRoom(roomId) {
    const room = io.sockets.adapter.rooms.get(roomId);
    return room ? room.size : 0;
}

// ===== SOCKET =====

io.on('connection', (socket) => {

    // ── RATE LIMIT MIDDLEWARE ──
    function rateCheck(event) {
        if (!rateLimiter.check(socket.id, event)) {
            log.debug('RATE', `Заблокировано: ${event} от ${socket.id}`);
            return false;
        }
        return true;
    }

    // ===== LOGIN ИГРОКА =====

    socket.on('player_login', (data) => {
        if (!rateCheck('player_login')) return;

        const username = V.validateUsername(data?.username);
        if (!username) {
            socket.emit('login_error', 'Введите корректное имя.');
            return;
        }

        const playerId = V.usernameToPlayerId(username);
        if (!playerId) {
            socket.emit('login_error', 'Некорректное имя.');
            return;
        }

        // Лимит игроков
        if (!playersState[playerId]) {
            const currentCount = Object.keys(playersState).length;
            if (currentCount >= config.maxPlayers) {
                socket.emit('login_error', 'Достигнут лимит жителей Стойла.');
                return;
            }
        }

        // Уникальность сессии: отключить старый сокет из комнаты
        const existingSockets = io.sockets.adapter.rooms.get(playerId);
        if (existingSockets && existingSockets.size > 0) {
            for (const sid of existingSockets) {
                const oldSocket = io.sockets.sockets.get(sid);
                if (oldSocket && oldSocket.id !== socket.id) {
                    oldSocket.leave(playerId);
                    oldSocket.emit('login_error', 'Выполнен вход с другого устройства.');
                    oldSocket.data.role = null;
                    oldSocket.data.playerId = null;
                    log.info('AUTH', `Старая сессия ${sid} вытеснена для ${playerId}`);
                }
            }
        }

        // Создать или обновить игрока
        if (playersState[playerId]) {
            playersState[playerId].username = username;
        } else {
            playersState[playerId] = { id: playerId, username: username, state: {} };
            log.info('AUTH', `Новый игрок: ${username} (${playerId})`);
        }

        storage.savePlayers(playersState);

        // Авторизация сокета
        socket.data.role = 'player';
        socket.data.playerId = playerId;
        socket.join(playerId);

        socket.emit('login_success', {
            id: playerId,
            username: username,
            state: playersState[playerId].state,
        });

        socket.emit('radio_history', radioHistory);
        socket.emit('dm_history', dmHistory[playerId] || []);
        socket.emit('map_init', { gmMarkers: gmMapMarkers });

        io.emit('gm_update_players', playersState);
        log.info('AUTH', `Игрок вошёл: ${username} (${playerId})`);
    });

    // ===== LOGIN GM =====

    socket.on('gm_login', (pass) => {
        if (pass === GM_PASSWORD) {
            socket.data.role = 'gm';
            socket.emit('gm_login_success', { players: playersState });
            socket.emit('radio_history', radioHistory);
            socket.emit('gm_dm_history', dmHistory);
            socket.emit('map_init', { gmMarkers: gmMapMarkers });
            log.info('AUTH', `GM авторизован: ${socket.id}`);
        } else {
            socket.emit('login_error', 'ОШИБКА: ОТКАЗАНО В ДОСТУПЕ');
            log.warn('AUTH', `Неудачная попытка входа GM: ${socket.id}`);
        }
    });

    // ===== ЗАПРОС ДАННЫХ КАРТЫ =====

    socket.on('map_request_init', () => {
        socket.emit('map_init', { gmMarkers: gmMapMarkers });
    });

    // ===== МЕТКИ GM НА КАРТЕ =====

    socket.on('gm_add_map_marker', (markerData) => {
        if (!requireGM(socket)) return;
        if (!rateCheck('gm_add_map_marker')) return;

        const validated = V.validateMarkerData(markerData, playersState);
        if (!validated) return;

        const marker = {
            id: 'gm_' + Date.now(),
            type: validated.type,
            nx: validated.nx,
            ny: validated.ny,
            label: validated.label,
            color: validated.color,
            linkedQuest: validated.linkedQuest,
            linkedPlayers: validated.linkedPlayers,
        };

        gmMapMarkers.push(marker);
        storage.saveMarkers(gmMapMarkers);
        io.emit('map_gm_marker_add', marker);

        for (const pid of validated.linkedPlayers) {
            io.to(pid).emit('server_event', {
                type: 'quest_marker_added',
                payload: { markerId: marker.id, questText: marker.linkedQuest },
            });
        }

        log.info('GM', `Метка добавлена: ${marker.type} "${marker.label}"`, { id: marker.id });
    });

    socket.on('gm_remove_map_marker', (markerId) => {
        if (!requireGM(socket)) return;
        if (!V.isValidMarkerId(markerId)) return;

        gmMapMarkers = gmMapMarkers.filter(m => m.id !== markerId);
        storage.saveMarkers(gmMapMarkers);
        io.emit('map_gm_marker_remove', markerId);
        log.info('GM', `Метка удалена: ${markerId}`);
    });

    socket.on('gm_clear_map_markers', () => {
        if (!requireGM(socket)) return;

        gmMapMarkers = [];
        storage.saveMarkers(gmMapMarkers);
        io.emit('map_gm_markers_all', gmMapMarkers);
        log.info('GM', 'Все метки карты очищены');
    });

    // ===== ОБНОВЛЕНИЕ STATE (единая логика) =====

    socket.on('gm_update_player', (data) => {
        if (!requireGM(socket)) return;
        if (!rateCheck('gm_update_player')) return;

        const validated = V.validateStateUpdate(data, playersState);
        if (!validated) return;

        updatePlayerState(validated.playerId, validated.newState);
        log.info('GM', `State обновлён для ${validated.playerId}`);
    });

    socket.on('player_update_state', (data) => {
        if (!rateCheck('player_update_state')) return;

        const validated = V.validateStateUpdate(data, playersState);
        if (!validated) return;

        // Фаза 1.2: игрок может обновлять только свой state
        if (!requirePlayer(socket, validated.playerId)) return;

        updatePlayerState(validated.playerId, validated.newState);
    });

    // ===== ЛИЧНЫЕ СООБЩЕНИЯ =====

    socket.on('send_dm', (data) => {
        if (!requireGM(socket)) return;
        if (!rateCheck('send_dm')) return;

        const validated = V.validateDMData(data);
        if (!validated) return;
        if (!playersState[validated.targetId]) return;

        const messageData = {
            npcName: validated.npcName,
            message: validated.message,
            timestamp: new Date().toLocaleTimeString('ru-RU'),
        };

        if (!dmHistory[validated.targetId]) dmHistory[validated.targetId] = [];
        dmHistory[validated.targetId].push(messageData);
        storage.rotateDM(dmHistory, validated.targetId);
        storage.saveDM(dmHistory);

        io.to(validated.targetId).emit('receive_dm', messageData);
        io.emit('gm_update_dm', {
            playerId: validated.targetId,
            history: dmHistory[validated.targetId],
        });
    });

    socket.on('player_reply', (data) => {
        if (!rateCheck('player_reply')) return;

        const validated = V.validatePlayerReply(data);
        if (!validated) return;
        if (!requirePlayer(socket, validated.playerId)) return;
        if (!playersState[validated.playerId]) return;

        const messageData = {
            npcName: validated.targetNpc,
            message: validated.message,
            timestamp: new Date().toLocaleTimeString('ru-RU'),
            fromPlayer: true,
        };

        if (!dmHistory[validated.playerId]) dmHistory[validated.playerId] = [];
        dmHistory[validated.playerId].push(messageData);
        storage.rotateDM(dmHistory, validated.playerId);
        storage.saveDM(dmHistory);

        io.to(validated.playerId).emit('receive_dm', messageData);
        io.emit('gm_update_dm', {
            playerId: validated.playerId,
            history: dmHistory[validated.playerId],
        });
    });

    // ===== УДАЛЕНИЕ ЛС (GM) =====

    socket.on('gm_delete_dm', (data) => {
        if (!requireGM(socket)) return;

        const playerId = V.isNonEmptyString(data?.playerId, 100);
        const index = V.isNumber(data?.index, 0, 10000);
        if (!playerId || index === null) return;
        if (!dmHistory[playerId]) return;
        if (index >= dmHistory[playerId].length) return;

        dmHistory[playerId].splice(index, 1);
        storage.saveDM(dmHistory);

        io.to(playerId).emit('dm_history', dmHistory[playerId]);
        io.emit('gm_update_dm', {
            playerId: playerId,
            history: dmHistory[playerId],
        });

        log.info('GM', `ЛС удалено: игрок ${playerId}, индекс ${index}`);
    });

    // ===== УДАЛЕНИЕ ИГРОКА (GM) =====

    socket.on('gm_delete_player', (playerId) => {
        if (!requireGM(socket)) return;

        const id = V.isNonEmptyString(playerId, 100);
        if (!id || !playersState[id]) return;

        delete playersState[id];
        if (dmHistory[id]) {
            delete dmHistory[id];
            storage.saveDM(dmHistory);
        }

        storage.savePlayers(playersState);
        io.emit('gm_update_players', playersState);
        log.info('GM', `Игрок удалён: ${id}`);
    });

    // ===== РАДИО =====

    socket.on('send_radio', (data) => {
        if (!rateCheck('send_radio')) return;

        const validated = V.validateRadioData(data);
        if (!validated) return;

        const radioMessage = {
            sender: validated.sender,
            message: validated.message,
            timestamp: new Date().toLocaleTimeString('ru-RU'),
        };

        radioHistory.push(radioMessage);
        storage.rotateRadio(radioHistory);
        storage.saveRadio(radioHistory);

        io.emit('receive_radio', radioMessage);
    });

    socket.on('clear_radio_history', () => {
        if (!requireGM(socket)) return;

        radioHistory = [];
        storage.saveRadio(radioHistory);
        io.emit('radio_history', radioHistory);
        log.info('GM', 'История радио очищена');
    });

    // ===== МАРКЕРЫ (legacy) =====

    socket.on('add_marker', (markerData) => {
        io.emit('new_marker', markerData);
    });

    // ===== DISCONNECT =====

    socket.on('disconnect', () => {
        rateLimiter.remove(socket.id);
        if (socket.data.role === 'player') {
            log.info('AUTH', `Игрок отключён: ${socket.data.playerId}`);
        } else if (socket.data.role === 'gm') {
            log.info('AUTH', `GM отключён: ${socket.id}`);
        }
    });
});

// ===== GRACEFUL SHUTDOWN (Фаза 1.5) =====

async function shutdown(signal) {
    log.info('SERVER', `Получен ${signal}, завершение...`);
    try {
        await storage.flushAll();
        log.info('SERVER', 'Данные сохранены');
    } catch (e) {
        log.error('SERVER', 'Ошибка при сохранении данных', e.message);
    }
    server.close(() => {
        log.info('SERVER', 'Сервер остановлен');
        process.exit(0);
    });
    // Принудительное завершение через 5 сек
    setTimeout(() => process.exit(1), 5000);
}

process.on('SIGINT',  () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// ===== ЗАПУСК =====

server.listen(PORT, () => {
    log.info('SERVER', '=========================================');
    log.info('SERVER', `Stable-Tec Server / Pip-Buck v8 запущен`);
    log.info('SERVER', `Адрес: http://localhost:${PORT}`);
    log.info('SERVER', `Макс. игроков: ${config.maxPlayers}`);
    log.info('SERVER', '=========================================');
});
