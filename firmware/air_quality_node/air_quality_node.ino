/*
 * IoT-Based Air Quality & Pollution Monitoring Node (ESP32)
 * Sensors: MQ-135 (GPIO 34), DHT22 (GPIO 4), Nova SDS011 (UART2 GPIO 16/17)
 * Indicators: RGB LED (GPIO 25/26/27) + Active Buzzer (GPIO 32)
 * Transport: MQTT (HiveMQ) + Optional ThingSpeak HTTP POST
 *
 * Setup: Copy config.h.example -> config.h and update Wi-Fi / API credentials.
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <PubSubClient.h>
#include <math.h>
#include "DHT.h"
#include "config.h"

DHT dht(DHT_PIN, DHT_TYPE);
WiFiClient espClient;
PubSubClient mqttClient(espClient);

// Latest validated sensor states
float latestPM25 = 0.0f;
float latestPM10 = 0.0f;
bool  pmReady    = false;

float latestTemp = 25.0f;
float latestHum  = 50.0f;
bool  dhtReady   = false;

// Non-blocking timers
unsigned long lastPublishMs       = 0;
unsigned long lastThingSpeakMs    = 0;
unsigned long lastMqttReconnectMs = 0;
unsigned long lastWifiAttemptMs   = 0;

// ---------------- US EPA AQI Breakpoints (2024 Standard) ----------------
struct AQIBreakpoint {
  float cLo;
  float cHi;
  int   iLo;
  int   iHi;
};

const AQIBreakpoint PM25_BP[] = {
  {0.0f,   9.0f,   0,   50},
  {9.1f,   35.4f,  51,  100},
  {35.5f,  55.4f,  101, 150},
  {55.5f,  125.4f, 151, 200},
  {125.5f, 225.4f, 201, 300},
  {225.5f, 325.4f, 301, 500}
};

const AQIBreakpoint PM10_BP[] = {
  {0.0f,   54.0f,  0,   50},
  {55.0f,  154.0f, 51,  100},
  {155.0f, 254.0f, 101, 150},
  {255.0f, 354.0f, 151, 200},
  {355.0f, 424.0f, 201, 300},
  {425.0f, 604.0f, 301, 500}
};

int calcSubIndex(float conc, const AQIBreakpoint* bp, int len) {
  for (int i = 0; i < len; i++) {
    if (conc <= bp[i].cHi) {
      float clamped = (conc < bp[i].cLo) ? bp[i].cLo : conc;
      float val = ((float)(bp[i].iHi - bp[i].iLo) / (bp[i].cHi - bp[i].cLo))
                  * (clamped - bp[i].cLo) + bp[i].iLo;
      return (int)lroundf(val);
    }
  }
  return 500;
}

int calculateEPA_AQI(float pm25, float pm10) {
  // EPA standard truncates PM2.5 to 1 decimal place and PM10 to integer
  float pm25Trunc = floorf(pm25 * 10.0f) / 10.0f;
  float pm10Trunc = floorf(pm10);

  int subPM25 = calcSubIndex(pm25Trunc, PM25_BP, 6);
  int subPM10 = calcSubIndex(pm10Trunc, PM10_BP, 6);
  return (subPM25 > subPM10) ? subPM25 : subPM10;
}

const char* getAQICategory(int aqi) {
  if (aqi <= 50)  return "Good";
  if (aqi <= 100) return "Moderate";
  if (aqi <= 150) return "Unhealthy for Sensitive Groups";
  if (aqi <= 200) return "Unhealthy";
  if (aqi <= 300) return "Very Unhealthy";
  return "Hazardous";
}

// ---------------- Local RGB LED & Buzzer Helpers ----------------
void setRGB(bool r, bool g, bool b) {
  if (!USE_ALERT_HW) return;
  digitalWrite(LED_R_PIN, r ? HIGH : LOW);
  digitalWrite(LED_G_PIN, g ? HIGH : LOW);
  digitalWrite(LED_B_PIN, b ? HIGH : LOW);
}

void updateLocalIndicators(int aqi, float pm25, float gasPpm) {
  if (!USE_ALERT_HW) return;

  if (aqi > 150 || pm25 > 100.0f || gasPpm > 250.0f) {
    // Poor / Unhealthy -> Red LED + short audible beep
    setRGB(true, false, false);
    digitalWrite(BUZZER_PIN, HIGH);
    delay(120);
    digitalWrite(BUZZER_PIN, LOW);
  } else if (aqi > 50) {
    // Moderate / Sensitive -> Yellow (Red + Green)
    setRGB(true, true, false);
    digitalWrite(BUZZER_PIN, LOW);
  } else {
    // Good -> Green LED
    setRGB(false, true, false);
    digitalWrite(BUZZER_PIN, LOW);
  }
}

// ---------------- MQ-135 Sensor Reading (Rs / R0 Formula) ----------------
void readMQ135(int &rawAdc, float &rsKohm, float &ppm) {
  // Average 20 ADC samples to reduce ESP32 ADC quantization noise
  long sum = 0;
  const int samples = 20;
  for (int i = 0; i < samples; i++) {
    sum += analogRead(MQ135_PIN);
    delay(2);
  }
  rawAdc = (int)(sum / samples);

  // Convert 12-bit ADC (0..4095) to pin voltage, then undo divider scaling
  float vGpio = rawAdc * (3.3f / 4095.0f);
  float vOut  = vGpio * MQ135_DIVIDER_RATIO;

  // Guard against rail saturation (prevents division by zero)
  if (vOut < 0.05f) vOut = 0.05f;
  if (vOut > MQ135_VCC - 0.05f) vOut = MQ135_VCC - 0.05f;

  // Sensor resistance Rs = RL * (Vcc - Vout) / Vout
  rsKohm = MQ135_RL_KOHM * ((MQ135_VCC - vOut) / vOut);

  // Power-law gas conversion: ppm = a * (Rs / R0)^b
  float ratio = rsKohm / MQ135_R0_KOHM;
  ppm = MQ135_PARA_A * powf(ratio, MQ135_PARA_B);
  if (ppm < 0.0f)    ppm = 0.0f;
  if (ppm > 5000.0f) ppm = 5000.0f;
}

// ---------------- SDS011 UART Frame Parser ----------------
// Frame: [0xAA][0xC0][PM25_L][PM25_H][PM10_L][PM10_H][ID1][ID2][Checksum][0xAB]
void drainSDS011() {
  while (Serial2.available() >= 10) {
    if (Serial2.peek() != 0xAA) {
      Serial2.read(); // Re-align stream to header byte 0xAA
      continue;
    }

    uint8_t buf[10];
    Serial2.readBytes(buf, 10);

    // Validate command byte (0xC0), tail byte (0xAB), and 8-bit checksum
    if (buf[1] == 0xC0 && buf[9] == 0xAB) {
      uint8_t checksum = (buf[2] + buf[3] + buf[4] + buf[5] + buf[6] + buf[7]) & 0xFF;
      if (checksum == buf[8]) {
        float raw25 = (buf[2] + buf[3] * 256.0f) / 10.0f;
        float raw10 = (buf[4] + buf[5] * 256.0f) / 10.0f;

        latestPM25 = fmaxf(0.0f, raw25 * PM25_SLOPE + PM25_OFFSET);
        latestPM10 = fmaxf(0.0f, raw10 * PM10_SLOPE + PM10_OFFSET);
        pmReady = true;
      }
    }
  }
}

// ---------------- Non-Blocking Wi-Fi & MQTT Reconnect ----------------
void handleWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;

  unsigned long now = millis();
  if (now - lastWifiAttemptMs >= 10000UL) {
    lastWifiAttemptMs = now;
    Serial.println("[WiFi] Reconnecting...");
    setRGB(false, false, true); // Blue indicates connecting
    WiFi.disconnect();
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  }
}

void handleMQTT() {
  if (WiFi.status() != WL_CONNECTED) return;

  if (mqttClient.connected()) {
    mqttClient.loop();
    return;
  }

  unsigned long now = millis();
  if (now - lastMqttReconnectMs >= 5000UL) {
    lastMqttReconnectMs = now;
    String clientId = String(NODE_ID) + "-" + String((uint32_t)(ESP.getEfuseMac() & 0xFFFF), HEX);
    Serial.printf("[MQTT] Connecting as %s...\n", clientId.c_str());

    if (mqttClient.connect(clientId.c_str(), MQTT_STATUS_TOPIC, 1, true, "offline")) {
      Serial.println("[MQTT] Connected.");
      mqttClient.publish(MQTT_STATUS_TOPIC, "online", true);
    } else {
      Serial.printf("[MQTT] Connect failed, rc=%d\n", mqttClient.state());
    }
  }
}

// ---------------- Optional ThingSpeak HTTP POST ----------------
void postToThingSpeak(float pm25, float pm10, float gasPpm, float temp, float hum) {
  if (!THINGSPEAK_ENABLED || WiFi.status() != WL_CONNECTED) return;

  HTTPClient http;
  http.begin(THINGSPEAK_URL);
  http.addHeader("Content-Type", "application/json");

  char body[256];
  snprintf(
    body, sizeof(body),
    "{\"api_key\":\"%s\",\"field1\":%.1f,\"field2\":%.1f,\"field3\":%.1f,\"field4\":%.1f,\"field5\":%.1f}",
    THINGSPEAK_API_KEY, pm25, pm10, gasPpm, temp, hum
  );

  int code = http.POST(body);
  Serial.printf("[ThingSpeak] HTTP %d\n", code);
  http.end();
}

// ---------------- Setup & Main Loop ----------------
void setup() {
  Serial.begin(115200);
  Serial2.begin(9600, SERIAL_8N1, SDS_RX_PIN, SDS_TX_PIN);
  pinMode(MQ135_PIN, INPUT);

  if (USE_ALERT_HW) {
    pinMode(LED_R_PIN, OUTPUT);
    pinMode(LED_G_PIN, OUTPUT);
    pinMode(LED_B_PIN, OUTPUT);
    pinMode(BUZZER_PIN, OUTPUT);
    digitalWrite(BUZZER_PIN, LOW);
    setRGB(false, false, true);
  }

  dht.begin();

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  mqttClient.setServer(MQTT_BROKER, MQTT_PORT);
  mqttClient.setBufferSize(512);

  Serial.println("[Boot] Air Quality Node initialized.");
}

void loop() {
  handleWiFi();
  handleMQTT();
  drainSDS011(); // Continuously sync UART stream

  unsigned long now = millis();
  if (now - lastPublishMs >= PUBLISH_INTERVAL_MS) {
    lastPublishMs = now;

    // 1. Read DHT22 (guard against NaN)
    float t = dht.readTemperature();
    float h = dht.readHumidity();
    if (!isnan(t) && !isnan(h)) {
      latestTemp = t + TEMP_OFFSET;
      latestHum  = constrain(h + HUM_OFFSET, 0.0f, 100.0f);
      dhtReady   = true;
    } else {
      Serial.println("[DHT22] Read returned NaN; using previous valid reading.");
    }

    // 2. Read MQ-135
    int   gasRaw = 0;
    float rsKohm = 0.0f;
    float gasPpm = 0.0f;
    readMQ135(gasRaw, rsKohm, gasPpm);

    // 3. Compute US EPA AQI
    int aqi = calculateEPA_AQI(latestPM25, latestPM10);
    const char* category = getAQICategory(aqi);

    // 4. Update local RGB LED + buzzer
    updateLocalIndicators(aqi, latestPM25, gasPpm);

    // 5. Build JSON telemetry payload
    char payload[320];
    snprintf(
      payload, sizeof(payload),
      "{\"node_id\":\"%s\",\"pm25\":%.1f,\"pm10\":%.1f,\"gas\":%.1f,\"gas_raw\":%d,\"temp\":%.1f,\"hum\":%.1f,\"aqi\":%d,\"category\":\"%s\"}",
      NODE_ID,
      pmReady ? latestPM25 : 0.0f,
      pmReady ? latestPM10 : 0.0f,
      gasPpm,
      gasRaw,
      dhtReady ? latestTemp : 0.0f,
      dhtReady ? latestHum  : 0.0f,
      aqi,
      category
    );

    Serial.printf("[MQ135 Rs=%.2f kOhm] %s\n", rsKohm, payload);

    // 6. Publish over MQTT
    if (mqttClient.connected()) {
      bool ok = mqttClient.publish(MQTT_TOPIC, payload);
      if (!ok) Serial.println("[MQTT] Publish failed.");
    }

    // 7. Rate-limited ThingSpeak HTTP upload
    if (THINGSPEAK_ENABLED && (now - lastThingSpeakMs >= THINGSPEAK_INTERVAL_MS)) {
      lastThingSpeakMs = now;
      postToThingSpeak(latestPM25, latestPM10, gasPpm, latestTemp, latestHum);
    }
  }
}