"""
Hardware-Free MQTT Sensor Simulator for the IoT Air Quality Dashboard.
Publishes realistic diurnal PM2.5, PM10, Gas Index, Temperature, and Humidity
readings to broker.hivemq.com every 5 seconds.

Usage:
    pip install -r requirements.txt
    python simulator.py
    python simulator.py --node-id my-unique-node --spike-prob 0.15
    python simulator.py --count 40            # stop after 40 messages (good for Colab)
    python simulator.py --websockets          # use wss on port 8884 if TCP 1883 is blocked

IMPORTANT: the node id must match the "Node ID" box in the dashboard,
because the topic is airquality/<node-id>/data.
"""

import argparse
import json
import math
import random
import signal
import sys
import time
from datetime import datetime

import paho.mqtt.client as mqtt

# 2024 US EPA AQI breakpoints (same tables as dashboard/app.js)
PM25_BREAKPOINTS = [
    (0.0, 9.0, 0, 50),
    (9.1, 35.4, 51, 100),
    (35.5, 55.4, 101, 150),
    (55.5, 125.4, 151, 200),
    (125.5, 225.4, 201, 300),
    (225.5, 325.4, 301, 500),
]

PM10_BREAKPOINTS = [
    (0, 54, 0, 50),
    (55, 154, 51, 100),
    (155, 254, 101, 150),
    (255, 354, 151, 200),
    (355, 424, 201, 300),
    (425, 604, 301, 500),
]


def calc_sub_index(conc: float, breakpoints: list) -> int:
    """Linearly interpolate one pollutant's AQI sub-index."""
    if conc < 0:
        return 0
    for c_low, c_high, i_low, i_high in breakpoints:
        if conc <= c_high:
            conc = max(conc, c_low)
            return round(((conc - c_low) / (c_high - c_low)) * (i_high - i_low) + i_low)
    return 500


def calculate_overall_aqi(pm25: float, pm10: float) -> int:
    """Overall AQI is the higher of the PM2.5 and PM10 sub-indices."""
    pm25_trunc = math.floor(pm25 * 10 + 1e-9) / 10.0
    pm10_trunc = math.floor(pm10)
    return max(
        calc_sub_index(pm25_trunc, PM25_BREAKPOINTS),
        calc_sub_index(pm10_trunc, PM10_BREAKPOINTS),
    )


def get_aqi_category(aqi: int) -> str:
    """Return the EPA category name for an AQI value."""
    if aqi <= 50:
        return "Good"
    if aqi <= 100:
        return "Moderate"
    if aqi <= 150:
        return "Unhealthy for Sensitive Groups"
    if aqi <= 200:
        return "Unhealthy"
    if aqi <= 300:
        return "Very Unhealthy"
    return "Hazardous"


def generate_reading(node_id: str, step: int, spike_prob: float) -> dict:
    """Build one synthetic reading: smooth urban wave plus occasional pollution spike."""
    wave = math.sin(step * 0.15)
    is_spike = random.random() < spike_prob

    if is_spike:
        pm25 = round(random.uniform(105.0, 165.0), 1)
        gas = round(random.uniform(255.0, 340.0), 1)
    else:
        pm25 = round(max(6.0, 36.0 + 18.0 * wave + random.gauss(0, 4.0)), 1)
        gas = round(max(60.0, 130.0 + 30.0 * math.cos(step * 0.1) + random.gauss(0, 8.0)), 1)

    pm10 = round(pm25 * random.uniform(1.45, 1.85), 1)
    temp = round(28.0 + 3.5 * math.sin(step * 0.05) + random.uniform(-0.3, 0.3), 1)
    hum = round(max(25.0, min(90.0, 60.0 - 8.0 * math.sin(step * 0.05) + random.uniform(-1.0, 1.0))), 1)

    # Approximate raw ADC equivalent (0-4095), for reference only
    gas_raw = int(min(4095, max(200, 750 + gas * 3.2)))
    aqi = calculate_overall_aqi(pm25, pm10)

    return {
        "node_id": node_id,
        "temp": temp,
        "hum": hum,
        "gas": gas,
        "gas_raw": gas_raw,
        "pm25": pm25,
        "pm10": pm10,
        "aqi": aqi,
        "category": get_aqi_category(aqi),
        "ts": int(time.time()),
    }


def make_client(client_id: str, use_websockets: bool):
    """Create an MQTT client that works with both paho-mqtt 1.x and 2.x."""
    transport = "websockets" if use_websockets else "tcp"
    try:
        return mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=client_id, transport=transport)
    except AttributeError:
        return mqtt.Client(client_id=client_id, transport=transport)


def main():
    parser = argparse.ArgumentParser(description="MQTT Air Quality Sensor Simulator")
    parser.add_argument("--broker", default="broker.hivemq.com", help="MQTT broker hostname")
    parser.add_argument("--port", type=int, default=None, help="Broker port (default 1883, or 8884 with --websockets)")
    parser.add_argument("--node-id", default="ncap-del-01", help="Node ID; must match the dashboard Node ID")
    parser.add_argument("--interval", type=float, default=5.0, help="Publish interval in seconds")
    parser.add_argument("--spike-prob", type=float, default=0.10, help="Probability of a pollution spike (0.0 - 1.0)")
    parser.add_argument("--count", type=int, default=0, help="Stop after this many messages (0 = run forever)")
    parser.add_argument("--websockets", action="store_true", help="Use secure WebSockets (port 8884) instead of TCP")
    args = parser.parse_args()

    port = args.port or (8884 if args.websockets else 1883)
    topic = f"airquality/{args.node_id}/data"
    client_id = f"sim-{args.node_id}-{random.randint(1000, 9999)}"

    client = make_client(client_id, args.websockets)
    if args.websockets:
        client.tls_set()
        client.ws_set_options(path="/mqtt")
    client.reconnect_delay_set(min_delay=1, max_delay=30)

    def handle_exit(_sig, _frame):
        print("\n[Simulator] Stopping and disconnecting...")
        client.loop_stop()
        client.disconnect()
        sys.exit(0)

    signal.signal(signal.SIGINT, handle_exit)
    signal.signal(signal.SIGTERM, handle_exit)

    print(f"[Simulator] Connecting to {args.broker}:{port} as {client_id}...")
    try:
        client.connect(args.broker, port, keepalive=60)
    except OSError as err:
        print(f"[Simulator] Could not connect: {err}")
        print("[Simulator] Check your internet, or try again with --websockets")
        sys.exit(1)

    client.loop_start()
    print(f"[Simulator] Publishing every {args.interval}s to topic: {topic}")
    print(f"[Simulator] In the dashboard, set Node ID to: {args.node_id}")

    step = 0
    while args.count == 0 or step < args.count:
        payload = generate_reading(args.node_id, step, args.spike_prob)
        result = client.publish(topic, json.dumps(payload), qos=0)
        ts_str = datetime.now().strftime("%H:%M:%S")
        status = "OK" if result.rc == mqtt.MQTT_ERR_SUCCESS else f"ERR({result.rc})"
        print(
            f"[{ts_str}] [{status}] PM2.5={payload['pm25']} | PM10={payload['pm10']} | "
            f"Gas={payload['gas']} | AQI={payload['aqi']} ({payload['category']})"
        )
        step += 1
        time.sleep(args.interval)

    client.loop_stop()
    client.disconnect()
    print("[Simulator] Finished.")


if __name__ == "__main__":
    main()