### `docs/wiring.md`

```markdown
# Hardware Wiring & Pinout Guide

## Pin Mapping Table

| Component | Sensor Pin | ESP32 Pin | Operating Voltage | Wiring Notes |
| :--- | :--- | :--- | :--- | :--- |
| **MQ-135** | `VCC` | `VIN` (5V) | 5V DC (~150 mA) | Internal heating coil requires 5V. |
| **MQ-135** | `GND` | `GND` | Common Ground | — |
| **MQ-135** | `AO` | `GPIO 34` (ADC1) | **Max 3.3V** | Use a $10\text{ k}\Omega / 20\text{ k}\Omega$ voltage divider to protect the 3.3V ESP32 GPIO. |
| **MQ-135** | `DO` | *Unconnected* | — | Thresholding is handled in software. |
| **DHT22** | `VCC` (+) | `3V3` | 3.3V DC (~2 mA) | Powering from `3V3` keeps `DATA` natively at 3.3V logic. |
| **DHT22** | `DATA` | `GPIO 4` | 3.3V Digital | Connect a $10\text{ k}\Omega$ pull-up resistor between `GPIO 4` and `3V3`. |
| **DHT22** | `GND` (-) | `GND` | Common Ground | — |
| **SDS011** | `5V` | `VIN` (5V) | 5V DC (~80 mA) | Powers internal suction fan and laser diode. |
| **SDS011** | `GND` | `GND` | Common Ground | — |
| **SDS011** | `TXD` | `GPIO 16` (`RX2`) | 3.3V TTL UART | Sensor Transmit $\rightarrow$ ESP32 Receive. |
| **SDS011** | `RXD` | `GPIO 17` (`TX2`) | 3.3V TTL UART | Sensor Receive $\leftarrow$ ESP32 Transmit. |
| **RGB LED** | `R / G / B` | `GPIO 25 / 26 / 27` | 3.3V Digital | Place a $220\ \Omega$ current-limiting resistor on each anode; cathode to `GND`. |
| **Buzzer** | `+ / -` | `GPIO 32 / GND` | 3.3V Active | Use a 3.3V active buzzer (or drive a 5V buzzer via an NPN transistor). |

---

## ASCII Wiring Schematic

```text
                           +-----------------------+
                           |     ESP32 DevKit      |
                           |                       |
   [MQ-135]                |                       |
   VCC ------------------->| VIN (5V)              |
   GND ------------------->| GND                   |
   AO  ---[ 10 kΩ ]---+--->| GPIO 34 (ADC1_CH6)    |
                      |    |                       |
                   [20 kΩ] |                       |
                      |    |                       |
                     GND   |                       |
                           |                       |
   [DHT22]                 |                       |
   VCC ---------------+--->| 3V3                   |
                      |    |                       |
                   [10 kΩ] |                       |
                      |    |                       |
   DATA --------------+--->| GPIO 4                |
   GND ------------------->| GND                   |
                           |                       |
   [SDS011 PM Sensor]      |                       |
   5V -------------------->| VIN (5V)              |
   GND ------------------->| GND                   |
   TXD ------------------->| GPIO 16 (UART2 RX)    |
   RXD <-------------------| GPIO 17 (UART2 TX)    |
                           |                       |
   [Local AQI Indicators]  |                       |
   RGB (R) <--[220 Ω]------| GPIO 25               |
   RGB (G) <--[220 Ω]------| GPIO 26               |
   RGB (B) <--[220 Ω]------| GPIO 27               |
   Buzzer (+) <------------| GPIO 32               |
                           +-----------------------+