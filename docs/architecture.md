# System Architecture

## Overview

The system follows a four-layer IoT architecture—**Edge Sensing**, **MQTT Transport**, **Cloud Processing & Automation**, and **Presentation & Alerting**—designed for low latency, hardware-free simulation, and multi-node smart-city scalability.

```mermaid
flowchart LR
    subgraph Edge["1. Edge Sensing Node (ESP32)"]
        MQ["MQ-135 Gas Sensor<br/>(GPIO 34 / ADC1)"]
        SDS["SDS011 PM2.5 / PM10<br/>(GPIO 16/17 / UART2)"]
        DHT["DHT22 Temp & Humidity<br/>(GPIO 4)"]
        MCU["ESP32 MCU<br/>• Checksum Parser<br/>• Rs/R0 Gas Math<br/>• US EPA AQI Engine"]
        ALERT_HW["RGB LED + Buzzer<br/>(GPIO 25,26,27,32)"]

        MQ --> MCU
        SDS --> MCU
        DHT --> MCU
        MCU --> ALERT_HW
    end

    SIM["Python Simulator<br/>(simulator.py)"]

    subgraph Transport["2. Cloud Transport & Logging"]
        BROKER["HiveMQ MQTT Broker<br/>(broker.hivemq.com)<br/>Topic: airquality/&lt;node-id&gt;/data"]
        TS["ThingSpeak Cloud<br/>(HTTP JSON API every 20s)"]
    end

    subgraph Cloud["3. Automation & Visualization"]
        WEB["Live Web Dashboard<br/>(HTML/JS + MQTT.js WSS:8884<br/>+ Chart.js + LocalStorage)"]
        NR["Node-RED Engine<br/>(Gauges + Threshold Rules)"]
        NOTIFY["Alert Channels<br/>• Browser Banner + Audio<br/>• Telegram / Email / Twilio"]
    end

    MCU -->|"MQTT TCP :1883<br/>(Every 5s)"| BROKER
    MCU -->|"HTTPS POST"| TS
    SIM -->|"MQTT TCP :1883"| BROKER
    BROKER -->|"MQTT over WSS :8884"| WEB
    BROKER -->|"MQTT Subscribe"| NR
    WEB --> NOTIFY
    NR --> NOTIFY