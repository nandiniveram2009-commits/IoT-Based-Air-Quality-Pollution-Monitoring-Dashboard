# IoT-Based Air Quality & Pollution Monitoring Dashboard

A complete, end-to-end IoT environmental monitoring platform that measures **PM2.5**, **PM10**, **CO₂-equivalent gas index (MQ-135)**, **temperature**, and **humidity** in real time using an **ESP32**, streams telemetry over **MQTT (HiveMQ)**, displays live charts and alerts on a **zero-build web dashboard (GitHub Pages ready)**, supports **Node-RED** automation (Email / Telegram / Twilio alerts), logs long-term trends to **ThingSpeak**, and includes a **Python simulator** and **CSV analytics suite**.

Designed for smart-city pilots, campus monitoring, and public health awareness aligned with initiatives like **India's National Clean Air Programme (NCAP)**.

---
## iot-air-quality-dashboard/
├── README.md
├── LICENSE
├── .gitignore
├── docs/
│   ├── architecture.md
│   ├── wiring.md
│   ├── sensor-principles.md
│   └── calibration.md
├── firmware/
│   └── air_quality_node/
│       ├── air_quality_node.ino
│       └── config.h.example
├── dashboard/
│   ├── index.html
│   ├── style.css
│   └── app.js
├── simulator/
│   ├── simulator.py
│   └── requirements.txt
├── node-red/
│   └── flow.json
├── analytics/
│   ├── analyze.py
│   └── sample_data.csv
└── .github/workflows/
    └── pages.yml
## Key Features

- **Real-Time Edge Sensing (ESP32):**
  - Checksum-verified 10-byte UART parser for the **SDS011** laser PM2.5/PM10 sensor.
  - $R_s / R_0$ logarithmic conversion for **MQ-135** gas concentration with calibration constants.
  - **DHT22** ambient temperature and humidity sensing with `NaN` protection.
  - Local **RGB LED + Buzzer** indicators driven by US EPA AQI categories.
  - Non-blocking Wi-Fi / MQTT reconnection (`PubSubClient`) + rate-limited **ThingSpeak** HTTP logging.
- **Zero-Build Live Web Dashboard (`dashboard/`):**
  - Connects directly over secure WebSockets (`wss://broker.hivemq.com:8884/mqtt`) using **MQTT.js** and **Chart.js**.
  - Dark, mobile-responsive UI with live connection status badge and last-update timestamp.
  - US EPA AQI hero card with color-coded category and actionable health advice.
  - Live 60-reading trend chart + persistent 24-hour trend chart stored in `localStorage`.
  - Visual + Web Audio **alert banner** when `PM2.5 > 100 µg/m³` or `gas > 250`, plus an alert history table.
  - One-click **CSV export** and built-in **Demo Mode** (no hardware or broker required).
- **Hardware-Free Python Simulator (`simulator/`):**
  - Publishes realistic diurnal pollution data (including rush-hour spikes) over MQTT so you can test the entire stack immediately.
- **Node-RED Automation (`node-red/flow.json`):**
  - Importable flow with gauges, trend charts, alert threshold evaluation, Telegram Bot integration, and Email notifications.
- **Offline Data Analytics (`analytics/`):**
  - Python + Matplotlib script to compute daily PM2.5/PM10 averages, US EPA AQI category distributions, and publication-ready trend plots.

---

## Architecture
MQ-135 + SDS011 + DHT22] ──▶ [ESP32 (Wi-Fi)] ──(MQTT / TLS WS)──▶ [HiveMQ Broker]
│ │
▼ (HTTP every 20s) ├──▶ [Web Dashboard (GitHub Pages)]
[ThingSpeak Cloud] └──▶ [Node-RED] ──▶ [Telegram / Email / SMS]


---

## Hardware Bill of Materials (BOM)

| Component | Model / Value | Purpose |
| :--- | :--- | :--- |
| Microcontroller | **ESP32 DevKit v1** (Wi-Fi) | Sensor acquisition, AQI calculation, MQTT & HTTP publishing |
| Particulate Sensor | **Nova SDS011** | Laser scattering PM2.5 and PM10 measurement (UART 9600 bps) |
| Gas Sensor | **MQ-135** | Wide-spectrum air quality / VOC / $\text{CO}_2$-equivalent gas index |
| Temp & Humidity | **DHT22 (AM2302)** | Ambient temperature (°C) and relative humidity (%) |
| Resistors | $10\text{ k}\Omega$ (×2), $20\text{ k}\Omega$ (×1), $220\ \Omega$ (×3) | DHT22 pull-up, MQ-135 5V→3.3V divider, RGB LED current limiting |
| Indicators *(Optional)* | Common-cathode RGB LED + 3.3V Active Buzzer | Local visual and audible AQI alerts |
| Enclosure *(Outdoor)* | IP65 polycarbonate box + stainless insect mesh | Weatherproofing (see [`docs/calibration.md`](docs/calibration.md)) |

---

## Wiring Summary

| Component | Pin | ESP32 Pin | Notes |
| :--- | :--- | :--- | :--- |
| **MQ-135** | `VCC` / `GND` | `VIN` (5V) / `GND` | Heater requires 5V |
| **MQ-135** | `AO` | `GPIO 34` (ADC1) | Use $10\text{ k}\Omega / 20\text{ k}\Omega$ voltage divider to cap at 3.3V |
| **DHT22** | `VCC` / `GND` | `3V3` / `GND` | Safe 3.3V operation |
| **DHT22** | `DATA` | `GPIO 4` | $10\text{ k}\Omega$ pull-up resistor to `3V3` |
| **SDS011** | `5V` / `GND` | `VIN` (5V) / `GND` | Internal fan & laser require 5V |
| **SDS011** | `TXD` / `RXD` | `GPIO 16` (`RX2`) / `GPIO 17` (`TX2`) | 3.3V TTL UART crossover |
| **RGB LED** | `R` / `G` / `B` | `GPIO 25` / `26` / `27` | Via $220\ \Omega$ resistors; cathode to `GND` |
| **Buzzer** | `+` / `-` | `GPIO 32` / `GND` | Active 3.3V buzzer |



---

## Run Without Hardware (2-Minute Quick Start)

You can test the full live dashboard right now without buying an ESP32:

### Option 1: Browser-Only Demo Mode
1. Open `dashboard/index.html` directly in your browser (or visit your deployed GitHub Pages URL).
2. Click **"Demo Mode"** in the top control bar to stream realistic simulated readings and test threshold alerts.

### Option 2: Real MQTT Stream via Python Simulator
1. Install Python dependencies:
   ```bash
   cd simulator
   pip install -r requirements.txt

## Authors

* **GitHub:** [nandiniverma2009](https://github.com)
* **LinkedIn:** [NandiniVerma](https://linkedin.com)
