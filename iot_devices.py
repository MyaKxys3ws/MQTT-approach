"""
IoT Device Simulator + MQTT integration для курсовой работы.
Симулирует реальные устройства умного дома и управляет ими через MQTT.
"""

import json
import random
import threading
import time
from datetime import datetime
from typing import Optional, Tuple

# Попытка подключить paho-mqtt; если не установлен — работаем без него
try:
    import paho.mqtt.client as mqtt
    MQTT_AVAILABLE = True
except ImportError:
    MQTT_AVAILABLE = False

# ─── Публичный MQTT-брокер (не требует установки своего) ───────────────────
MQTT_BROKER   = "broker.hivemq.com"
MQTT_PORT     = 1883
MQTT_BASE     = "tsok/iot/v1"          # базовый топик
MQTT_CONNECTED = False
_mqtt_client   = None
_mqtt_lock     = threading.Lock()

# ─── Хранилище устройств (в памяти) ────────────────────────────────────────
DEVICES = {
    "lamp-living": {
        "id": "lamp-living",
        "name": "Лампа / гостиная",
        "type": "lamp",
        "icon": "💡",
        "room": "Гостиная",
        "state": "off",
        "brightness": 80,
        "color": "#FFD580",
        "online": True,
        "last_seen": None,
    },
    "lamp-bedroom": {
        "id": "lamp-bedroom",
        "name": "Лампа / спальня",
        "type": "lamp",
        "icon": "💡",
        "room": "Спальня",
        "state": "off",
        "brightness": 40,
        "color": "#FF9966",
        "online": True,
        "last_seen": None,
    },
    "thermo-hall": {
        "id": "thermo-hall",
        "name": "Термостат / прихожая",
        "type": "thermostat",
        "icon": "🌡️",
        "room": "Прихожая",
        "state": "off",
        "temperature": 22.0,
        "target_temp": 22.0,
        "humidity": 48.0,
        "online": True,
        "last_seen": None,
    },
    "lock-front": {
        "id": "lock-front",
        "name": "Замок / входная дверь",
        "type": "lock",
        "icon": "🔒",
        "room": "Прихожая",
        "state": "locked",
        "online": True,
        "last_seen": None,
    },
    "camera-yard": {
        "id": "camera-yard",
        "name": "Камера / двор",
        "type": "camera",
        "icon": "📷",
        "room": "Улица",
        "state": "on",
        "motion_detected": False,
        "recording": False,
        "online": True,
        "last_seen": None,
    },
    "sensor-smoke": {
        "id": "sensor-smoke",
        "name": "Датчик дыма / кухня",
        "type": "sensor",
        "icon": "🔥",
        "room": "Кухня",
        "state": "ok",
        "alarm": False,
        "battery": 87,
        "online": True,
        "last_seen": None,
    },
}

# ─── MQTT helpers ───────────────────────────────────────────────────────────

def _topic(device_id: str, suffix: str) -> str:
    return f"{MQTT_BASE}/{device_id}/{suffix}"


def _on_connect(client, userdata, flags, rc):
    global MQTT_CONNECTED
    if rc == 0:
        MQTT_CONNECTED = True
        # Подписываемся на все команды
        client.subscribe(f"{MQTT_BASE}/+/command")
    else:
        MQTT_CONNECTED = False


def _on_disconnect(client, userdata, rc):
    global MQTT_CONNECTED
    MQTT_CONNECTED = False


def _on_message(client, userdata, msg):
    """Обрабатываем входящие MQTT-команды от внешних клиентов."""
    try:
        parts = msg.topic.split("/")
        if len(parts) < 4 or parts[-1] != "command":
            return
        device_id = parts[-2]
        payload = json.loads(msg.payload.decode())
        apply_command(device_id, payload)
    except Exception:
        pass


def get_mqtt_client():
    global _mqtt_client, MQTT_CONNECTED
    if not MQTT_AVAILABLE:
        return None
    with _mqtt_lock:
        if _mqtt_client is None:
            client = mqtt.Client(client_id=f"tsok-server-{int(time.time())}")
            client.on_connect    = _on_connect
            client.on_disconnect = _on_disconnect
            client.on_message    = _on_message
            try:
                client.connect_async(MQTT_BROKER, MQTT_PORT, keepalive=60)
                client.loop_start()
                _mqtt_client = client
                # Ждём подключения max 3 сек
                for _ in range(30):
                    if MQTT_CONNECTED:
                        break
                    time.sleep(0.1)
            except Exception:
                _mqtt_client = None
    return _mqtt_client


def publish_state(device_id: str):
    """Публикуем текущее состояние устройства в MQTT."""
    client = get_mqtt_client()
    if client and MQTT_CONNECTED and device_id in DEVICES:
        device = DEVICES[device_id]
        topic  = _topic(device_id, "state")
        client.publish(topic, json.dumps(device), retain=True)


# ─── Симуляция сенсоров ─────────────────────────────────────────────────────

def _simulate_sensors():
    """Фоновый поток: периодически обновляет показания сенсоров."""
    while True:
        try:
            # Термостат — небольшие колебания
            thermo = DEVICES.get("thermo-hall")
            if thermo and thermo["online"]:
                thermo["temperature"] = round(
                    thermo["temperature"] + random.uniform(-0.3, 0.3), 1
                )
                thermo["humidity"] = round(
                    max(30, min(75, thermo["humidity"] + random.uniform(-1, 1))), 1
                )
                thermo["last_seen"] = datetime.utcnow().isoformat()
                publish_state("thermo-hall")

            # Камера — случайное движение
            cam = DEVICES.get("camera-yard")
            if cam and cam["online"] and cam["state"] == "on":
                cam["motion_detected"] = random.random() < 0.05  # 5% шанс
                cam["last_seen"] = datetime.utcnow().isoformat()
                publish_state("camera-yard")

            # Датчик дыма — очень редкий ложный аларм (0.5%)
            smoke = DEVICES.get("sensor-smoke")
            if smoke and smoke["online"]:
                smoke["battery"] = max(0, smoke["battery"] - 0.001)
                smoke["last_seen"] = datetime.utcnow().isoformat()
                publish_state("sensor-smoke")

        except Exception:
            pass
        time.sleep(5)


# Запускаем симуляцию в фоне
_sim_thread = threading.Thread(target=_simulate_sensors, daemon=True)
_sim_thread.start()


# ─── Основные API-функции ───────────────────────────────────────────────────

def get_all_devices() -> list:
    result = []
    for dev in DEVICES.values():
        d = dict(dev)
        if d["last_seen"] is None:
            d["last_seen"] = datetime.utcnow().isoformat()
        result.append(d)
    return result


def get_device(device_id: str) -> Optional[dict]:
    return DEVICES.get(device_id)


def apply_command(device_id: str, command: dict) -> Tuple[dict, str]:
    """
    Применяем команду к устройству.
    Возвращает (updated_device, mqtt_topic) или бросает ValueError.
    """
    device = DEVICES.get(device_id)
    if device is None:
        raise ValueError(f"Устройство '{device_id}' не найдено.")
    if not device["online"]:
        raise ValueError(f"Устройство '{device['name']}' офлайн.")

    dtype = device["type"]
    action = command.get("action", "").lower()

    if dtype == "lamp":
        if action == "on":
            device["state"] = "on"
        elif action == "off":
            device["state"] = "off"
        elif action == "toggle":
            device["state"] = "off" if device["state"] == "on" else "on"
        elif action == "set_brightness":
            val = int(command.get("value", device["brightness"]))
            device["brightness"] = max(1, min(100, val))
        elif action == "set_color":
            device["color"] = str(command.get("value", device["color"]))
        else:
            raise ValueError(f"Неизвестная команда для лампы: '{action}'")

    elif dtype == "thermostat":
        if action == "on":
            device["state"] = "on"
        elif action == "off":
            device["state"] = "off"
        elif action == "set_temp":
            val = float(command.get("value", device["target_temp"]))
            device["target_temp"] = max(10, min(35, round(val, 1)))
        else:
            raise ValueError(f"Неизвестная команда для термостата: '{action}'")

    elif dtype == "lock":
        if action == "lock":
            device["state"] = "locked"
        elif action == "unlock":
            device["state"] = "unlocked"
        elif action == "toggle":
            device["state"] = "unlocked" if device["state"] == "locked" else "locked"
        else:
            raise ValueError(f"Неизвестная команда для замка: '{action}'")

    elif dtype == "camera":
        if action == "on":
            device["state"] = "on"
        elif action == "off":
            device["state"] = "off"
        elif action == "start_recording":
            device["recording"] = True
        elif action == "stop_recording":
            device["recording"] = False
        else:
            raise ValueError(f"Неизвестная команда для камеры: '{action}'")

    elif dtype == "sensor":
        if action == "reset_alarm":
            device["alarm"] = False
            device["state"] = "ok"
        else:
            raise ValueError(f"Датчик не поддерживает команду: '{action}'")

    else:
        raise ValueError(f"Неизвестный тип устройства: '{dtype}'")

    device["last_seen"] = datetime.utcnow().isoformat()

    # Публикуем новое состояние в MQTT
    topic = _topic(device_id, "state")
    publish_state(device_id)

    # Дополнительно публикуем событие команды
    client = get_mqtt_client()
    if client and MQTT_CONNECTED:
        event_payload = {
            "device_id": device_id,
            "action": action,
            "timestamp": device["last_seen"],
        }
        client.publish(_topic(device_id, "event"), json.dumps(event_payload))

    return dict(device), topic


def toggle_device_online(device_id: str, online: bool) -> dict:
    device = DEVICES.get(device_id)
    if device is None:
        raise ValueError(f"Устройство '{device_id}' не найдено.")
    device["online"] = online
    device["last_seen"] = datetime.utcnow().isoformat()
    publish_state(device_id)
    return dict(device)


def get_mqtt_status() -> dict:
    return {
        "broker": MQTT_BROKER,
        "port": MQTT_PORT,
        "base_topic": MQTT_BASE,
        "connected": MQTT_CONNECTED,
        "library_available": MQTT_AVAILABLE,
    }
