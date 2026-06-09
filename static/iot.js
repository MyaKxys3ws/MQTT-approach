/**
 * iot.js — IoT Dashboard logic
 * TSOK Boutique · Курсовая работа
 * Тема 56: API для управления IoT-устройствами через MQTT + FastAPI
 */

'use strict';

// ─── State ──────────────────────────────────────────────────────────────────
let devices    = [];
let logEntries = [];
let pollTimer  = null;

// ─── API helpers ────────────────────────────────────────────────────────────
async function apiFetch(path, options = {}) {
    const res = await fetch(path, {
        headers: { 'Content-Type': 'application/json' },
        ...options,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
}

async function sendCommand(deviceId, action, value = undefined) {
    const body = { action };
    if (value !== undefined) body.value = value;
    return apiFetch(`/api/iot/devices/${deviceId}/command`, {
        method:  'POST',
        body:    JSON.stringify(body),
    });
}

async function setOnline(deviceId, online) {
    return apiFetch(`/api/iot/devices/${deviceId}/online`, {
        method: 'POST',
        body:   JSON.stringify({ online }),
    });
}

// ─── MQTT status ─────────────────────────────────────────────────────────────
async function checkMqttStatus() {
    try {
        const data = await apiFetch('/api/iot/mqtt/status');
        const dot    = document.getElementById('mqttDot');
        const status = document.getElementById('mqttStatus');
        if (data.connected) {
            dot.className    = 'mqtt-badge__dot connected';
            status.textContent = `MQTT · ${data.broker} · connected`;
        } else if (!data.library_available) {
            dot.className    = 'mqtt-badge__dot error';
            status.textContent = 'MQTT · paho-mqtt не установлен';
        } else {
            dot.className    = 'mqtt-badge__dot error';
            status.textContent = `MQTT · ${data.broker} · reconnecting`;
        }
    } catch {
        const dot = document.getElementById('mqttDot');
        if (dot) dot.className = 'mqtt-badge__dot error';
    }
}

// ─── Log ─────────────────────────────────────────────────────────────────────
function addLog(msg, topic = '', type = '') {
    const now  = new Date();
    const time = now.toTimeString().slice(0, 8);
    logEntries.unshift({ time, msg, topic, type });
    if (logEntries.length > 60) logEntries.pop();
    renderLog();
}

function renderLog() {
    const list = document.getElementById('logList');
    if (!list) return;
    list.innerHTML = logEntries.map(e => `
        <div class="log-entry${e.type ? ' log-' + e.type : ''}">
            <span class="log-entry__time">${e.time}</span>
            <span class="log-entry__msg">${e.msg}</span>
            <span class="log-entry__topic">${e.topic}</span>
        </div>
    `).join('');
}

function clearLog() {
    logEntries = [];
    renderLog();
}

// ─── Stats bar ───────────────────────────────────────────────────────────────
function updateStats(devs) {
    const online = devs.filter(d => d.online).length;
    const active = devs.filter(d => d.state === 'on' || d.state === 'unlocked' || d.recording).length;
    document.getElementById('statTotal').textContent  = devs.length;
    document.getElementById('statOnline').textContent = online;
    document.getElementById('statActive').textContent = active;
}

// ─── Device card renderers ────────────────────────────────────────────────────
function mqttTopicChip(deviceId) {
    return `
        <div class="mqtt-topic-chip">
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07A19.5 19.5 0 013 12.93a19.79 19.79 0 01-3.07-8.67A2 2 0 011.92 2h3a2 2 0 012 1.72c.127.96.361 1.903.7 2.81a2 2 0 01-.45 2.11l-1.27 1.27a16 16 0 006 6l1.27-1.27a2 2 0 012.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0122 16.92z"/>
            </svg>
            tsok/iot/v1/${deviceId}/state
        </div>`;
}

function onlineBadge(device) {
    const dotCls = device.online ? 'is-online' : '';
    const label  = device.online ? 'online' : 'offline';
    return `
        <div class="device-card__online" title="Кликни чтобы симулировать обрыв/восстановление"
             onclick="toggleOnline('${device.id}', ${!device.online})">
            <div class="device-card__online-dot ${dotCls}"></div>
            ${label}
        </div>`;
}

function renderLampCard(d) {
    const isOn   = d.state === 'on';
    const cardCls = [
        'device-card',
        isOn    ? 'is-on'      : '',
        !d.online ? 'is-offline' : '',
    ].join(' ').trim();

    return `
    <div class="${cardCls}" id="card-${d.id}">
        <div class="card-spinner" id="spinner-${d.id}"><div class="spinner-ring"></div></div>
        <div class="device-card__accent"></div>
        <div class="device-card__top">
            <div class="device-card__icon-wrap">${d.icon}</div>
            <div class="device-card__meta">
                <div class="device-card__name">${d.name}</div>
                <div class="device-card__room">${d.room}</div>
            </div>
            ${onlineBadge(d)}
        </div>
        <div>
            <span class="device-card__state-badge">${isOn ? 'ВКЛ' : 'ВЫКЛ'}</span>
        </div>
        <div class="device-card__controls">
            <div class="toggle-row">
                <span class="toggle-label">Питание</span>
                <label class="toggle-switch">
                    <input type="checkbox" ${isOn ? 'checked' : ''} ${!d.online ? 'disabled' : ''}
                           onchange="cmd('${d.id}', this.checked ? 'on' : 'off')">
                    <div class="toggle-switch__track"></div>
                    <div class="toggle-switch__thumb"></div>
                </label>
            </div>
            <div class="slider-row">
                <div class="slider-row-header">
                    <span class="slider-lbl">Яркость</span>
                    <span class="slider-val" id="br-${d.id}">${d.brightness}%</span>
                </div>
                <input type="range" class="iot-range" min="1" max="100"
                       value="${d.brightness}" ${!d.online ? 'disabled' : ''}
                       oninput="document.getElementById('br-${d.id}').textContent=this.value+'%'"
                       onchange="cmd('${d.id}', 'set_brightness', +this.value)">
            </div>
            <div class="color-row">
                <span class="color-lbl">Цвет</span>
                <input type="color" class="iot-color" value="${d.color}" ${!d.online ? 'disabled' : ''}
                       onchange="cmd('${d.id}', 'set_color', this.value)">
            </div>
        </div>
        ${mqttTopicChip(d.id)}
    </div>`;
}

function renderThermoCard(d) {
    const isOn   = d.state === 'on';
    const cardCls = ['device-card', isOn ? 'is-on' : '', !d.online ? 'is-offline' : ''].join(' ').trim();
    return `
    <div class="${cardCls}" id="card-${d.id}">
        <div class="card-spinner" id="spinner-${d.id}"><div class="spinner-ring"></div></div>
        <div class="device-card__accent"></div>
        <div class="device-card__top">
            <div class="device-card__icon-wrap">${d.icon}</div>
            <div class="device-card__meta">
                <div class="device-card__name">${d.name}</div>
                <div class="device-card__room">${d.room}</div>
            </div>
            ${onlineBadge(d)}
        </div>
        <div class="sensor-values">
            <div class="sensor-val-item">
                <div class="sensor-val-item__num">${d.temperature}<span class="sensor-val-item__unit">°C</span></div>
                <div class="sensor-val-item__lbl">Текущая</div>
            </div>
            <div class="sensor-val-item">
                <div class="sensor-val-item__num" id="tval-${d.id}">${d.target_temp}<span class="sensor-val-item__unit">°C</span></div>
                <div class="sensor-val-item__lbl">Целевая</div>
            </div>
            <div class="sensor-val-item">
                <div class="sensor-val-item__num">${d.humidity}<span class="sensor-val-item__unit">%</span></div>
                <div class="sensor-val-item__lbl">Влажность</div>
            </div>
        </div>
        <div class="device-card__controls">
            <div class="toggle-row">
                <span class="toggle-label">Обогрев</span>
                <label class="toggle-switch">
                    <input type="checkbox" ${isOn ? 'checked' : ''} ${!d.online ? 'disabled' : ''}
                           onchange="cmd('${d.id}', this.checked ? 'on' : 'off')">
                    <div class="toggle-switch__track"></div>
                    <div class="toggle-switch__thumb"></div>
                </label>
            </div>
            <div class="slider-row">
                <div class="slider-row-header">
                    <span class="slider-lbl">Целевая температура</span>
                    <span class="slider-val" id="tv-${d.id}">${d.target_temp}°</span>
                </div>
                <input type="range" class="iot-range" min="10" max="35" step="0.5"
                       value="${d.target_temp}" ${!d.online ? 'disabled' : ''}
                       oninput="document.getElementById('tv-${d.id}').textContent=this.value+'°'"
                       onchange="cmd('${d.id}', 'set_temp', +this.value)">
            </div>
        </div>
        ${mqttTopicChip(d.id)}
    </div>`;
}

function renderLockCard(d) {
    const locked = d.state === 'locked';
    const stateCls = locked ? 'state-locked' : 'state-unlocked';
    const stateLabel = locked ? '🔒 ЗАКРЫТ' : '🔓 ОТКРЫТ';
    const cardCls = ['device-card', !d.online ? 'is-offline' : ''].join(' ').trim();
    return `
    <div class="${cardCls}" id="card-${d.id}">
        <div class="card-spinner" id="spinner-${d.id}"><div class="spinner-ring"></div></div>
        <div class="device-card__accent"></div>
        <div class="device-card__top">
            <div class="device-card__icon-wrap">${d.icon}</div>
            <div class="device-card__meta">
                <div class="device-card__name">${d.name}</div>
                <div class="device-card__room">${d.room}</div>
            </div>
            ${onlineBadge(d)}
        </div>
        <div>
            <span class="device-card__state-badge ${stateCls}">${stateLabel}</span>
        </div>
        <div class="device-card__controls">
            <div class="lock-btn-row">
                <button class="lock-btn ${locked ? 'active-lock' : ''}" ${!d.online ? 'disabled' : ''}
                        onclick="cmd('${d.id}', 'lock')">Закрыть</button>
                <button class="lock-btn ${!locked ? 'active-unlock' : ''}" ${!d.online ? 'disabled' : ''}
                        onclick="cmd('${d.id}', 'unlock')">Открыть</button>
            </div>
        </div>
        ${mqttTopicChip(d.id)}
    </div>`;
}

function renderCameraCard(d) {
    const isOn = d.state === 'on';
    const cardCls = ['device-card', isOn ? 'is-on' : '', !d.online ? 'is-offline' : ''].join(' ').trim();
    return `
    <div class="${cardCls}" id="card-${d.id}">
        <div class="card-spinner" id="spinner-${d.id}"><div class="spinner-ring"></div></div>
        <div class="device-card__accent"></div>
        <div class="device-card__top">
            <div class="device-card__icon-wrap">${d.icon}</div>
            <div class="device-card__meta">
                <div class="device-card__name">${d.name}</div>
                <div class="device-card__room">${d.room}</div>
            </div>
            ${onlineBadge(d)}
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
            <span class="device-card__state-badge">${isOn ? 'ВКЛ' : 'ВЫКЛ'}</span>
            ${d.motion_detected ? '<span class="device-card__state-badge" style="background:rgba(249,115,22,0.15);color:#f97316;">⚠ Движение</span>' : ''}
            ${d.recording ? '<span class="device-card__state-badge" style="background:rgba(239,68,68,0.15);color:#ef4444;animation:blink 1s infinite">● REC</span>' : ''}
        </div>
        <div class="device-card__controls">
            <div class="toggle-row">
                <span class="toggle-label">Камера</span>
                <label class="toggle-switch">
                    <input type="checkbox" ${isOn ? 'checked' : ''} ${!d.online ? 'disabled' : ''}
                           onchange="cmd('${d.id}', this.checked ? 'on' : 'off')">
                    <div class="toggle-switch__track"></div>
                    <div class="toggle-switch__thumb"></div>
                </label>
            </div>
            <div class="toggle-row">
                <span class="toggle-label">Запись</span>
                <label class="toggle-switch">
                    <input type="checkbox" ${d.recording ? 'checked' : ''} ${!d.online || !isOn ? 'disabled' : ''}
                           onchange="cmd('${d.id}', this.checked ? 'start_recording' : 'stop_recording')">
                    <div class="toggle-switch__track"></div>
                    <div class="toggle-switch__thumb"></div>
                </label>
            </div>
        </div>
        ${mqttTopicChip(d.id)}
    </div>`;
}

function renderSensorCard(d) {
    const alarm = d.alarm;
    const cardCls = ['device-card', alarm ? 'is-on' : '', !d.online ? 'is-offline' : ''].join(' ').trim();
    const stateCls = alarm ? 'state-alarm' : '';
    const stateLabel = alarm ? '🔥 ТРЕВОГА!' : '✓ норма';
    return `
    <div class="${cardCls}" id="card-${d.id}">
        <div class="card-spinner" id="spinner-${d.id}"><div class="spinner-ring"></div></div>
        <div class="device-card__accent" style="${alarm ? 'background:#f97316;opacity:1;' : ''}"></div>
        <div class="device-card__top">
            <div class="device-card__icon-wrap">${d.icon}</div>
            <div class="device-card__meta">
                <div class="device-card__name">${d.name}</div>
                <div class="device-card__room">${d.room}</div>
            </div>
            ${onlineBadge(d)}
        </div>
        <div class="sensor-values">
            <div class="sensor-val-item">
                <div class="sensor-val-item__num">${Math.round(d.battery)}<span class="sensor-val-item__unit">%</span></div>
                <div class="sensor-val-item__lbl">Батарея</div>
            </div>
            <div class="sensor-val-item">
                <span class="device-card__state-badge ${stateCls}">${stateLabel}</span>
            </div>
        </div>
        <div class="device-card__controls">
            <button class="lock-btn" style="${!alarm ? 'opacity:0.3;cursor:default;' : ''}"
                    ${!alarm || !d.online ? 'disabled' : ''}
                    onclick="cmd('${d.id}', 'reset_alarm')">
                Сбросить тревогу
            </button>
        </div>
        ${mqttTopicChip(d.id)}
    </div>`;
}

function renderDevice(d) {
    switch (d.type) {
        case 'lamp':       return renderLampCard(d);
        case 'thermostat': return renderThermoCard(d);
        case 'lock':       return renderLockCard(d);
        case 'camera':     return renderCameraCard(d);
        case 'sensor':     return renderSensorCard(d);
        default:           return '';
    }
}

// ─── Load & render all ────────────────────────────────────────────────────────
async function loadDevices() {
    try {
        devices = await apiFetch('/api/iot/devices');
        const grid = document.getElementById('devicesGrid');
        if (grid) grid.innerHTML = devices.map(renderDevice).join('');
        updateStats(devices);
        addLog(`Загружено ${devices.length} устройств`, '/api/iot/devices', 'info');
    } catch (e) {
        addLog(`Ошибка загрузки: ${e.message}`, '', 'error');
    }
}

// ─── Command handler ──────────────────────────────────────────────────────────
async function cmd(deviceId, action, value = undefined) {
    const spinner = document.getElementById(`spinner-${deviceId}`);
    if (spinner) spinner.classList.add('active');

    try {
        const result = await sendCommand(deviceId, action, value);
        const dev    = result.device;

        // Обновить устройство в массиве
        const idx = devices.findIndex(d => d.id === deviceId);
        if (idx !== -1) devices[idx] = dev;

        // Перерендерить только эту карточку
        const card = document.getElementById(`card-${deviceId}`);
        if (card) {
            const newHtml = renderDevice(dev);
            const tmp = document.createElement('div');
            tmp.innerHTML = newHtml;
            const newCard = tmp.firstElementChild;
            card.replaceWith(newCard);
        }

        updateStats(devices);

        const actionLabel = {
            on: 'включено', off: 'выключено', toggle: 'переключено',
            lock: 'закрыт', unlock: 'открыт',
            set_brightness: `яркость → ${value}%`,
            set_temp: `температура → ${value}°`,
            set_color: `цвет → ${value}`,
            start_recording: 'запись запущена',
            stop_recording:  'запись остановлена',
            reset_alarm:     'тревога сброшена',
        }[action] || action;

        addLog(`${dev.name}: ${actionLabel}`, result.mqtt_topic, 'ok');
    } catch (e) {
        addLog(`${deviceId}: ошибка — ${e.message}`, '', 'error');
        if (typeof showToast === 'function') showToast(e.message, 'error');
    } finally {
        // spinner уже заменён при replaceWith — ничего делать не надо
    }
}

// ─── Online toggle ────────────────────────────────────────────────────────────
async function toggleOnline(deviceId, online) {
    try {
        const result = await setOnline(deviceId, online);
        const dev    = result.device;
        const idx    = devices.findIndex(d => d.id === deviceId);
        if (idx !== -1) devices[idx] = dev;

        const card = document.getElementById(`card-${deviceId}`);
        if (card) {
            const tmp = document.createElement('div');
            tmp.innerHTML = renderDevice(dev);
            card.replaceWith(tmp.firstElementChild);
        }

        updateStats(devices);
        addLog(
            `${dev.name}: ${online ? 'подключено' : 'отключено (симуляция обрыва)'}`,
            `tsok/iot/v1/${deviceId}/state`,
            online ? 'ok' : 'error'
        );
    } catch (e) {
        addLog(`Ошибка: ${e.message}`, '', 'error');
    }
}

// ─── Auto-poll (сенсоры обновляются на сервере каждые 5 сек) ─────────────────
function startPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(async () => {
        try {
            const fresh = await apiFetch('/api/iot/devices');
            // Тихо обновляем только сенсорные карточки (термостат, камера)
            fresh.forEach(dev => {
                if (['thermostat', 'camera', 'sensor'].includes(dev.type)) {
                    const idx = devices.findIndex(d => d.id === dev.id);
                    if (idx !== -1) devices[idx] = dev;
                    const card = document.getElementById(`card-${dev.id}`);
                    if (card) {
                        const tmp = document.createElement('div');
                        tmp.innerHTML = renderDevice(dev);
                        card.replaceWith(tmp.firstElementChild);
                    }
                }
            });
            updateStats(fresh);
        } catch { /* тихо игнорируем */ }
    }, 6000);
}

// ─── Init ─────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
    addLog('IoT Dashboard инициализирован', '', 'info');
    loadDevices();
    checkMqttStatus();
    startPolling();

    // Обновляем статус MQTT каждые 15 сек
    setInterval(checkMqttStatus, 15000);
});
