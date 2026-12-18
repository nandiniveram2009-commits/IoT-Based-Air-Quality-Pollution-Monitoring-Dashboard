/*
 * IoT Air Quality Dashboard Logic
 * Connects to HiveMQ public broker over WebSockets (wss://broker.hivemq.com:8884/mqtt),
 * validates telemetry, computes 2024 US EPA AQI, renders Chart.js live & 24h charts,
 * persists history in localStorage, triggers throttled audio/banner alerts, and supports Demo Mode.
 */

// ============================================================
// CONFIG: Centralized constants, intervals, limits & AQI tables
// ============================================================
const CONFIG = {
  BROKER_WSS_URL: "wss://broker.hivemq.com:8884/mqtt",
  DEFAULT_NODE_ID: "ncap-del-01",
  STORAGE_KEY_24H: "aq_dashboard_24h_history_v1",
  STORAGE_KEY_ALERTS: "aq_dashboard_alerts_v1",
  MAX_LIVE_POINTS: 60,
  MAX_24H_POINTS: 1500,
  MAX_ALERT_LOG: 100,
  MS_24_HOURS: 24 * 60 * 60 * 1000,
  HISTORY_SAVE_INTERVAL_MS: 60 * 1000,
  ALERT_LOG_INTERVAL_MS: 60 * 1000,
  BEEP_COOLDOWN_MS: 4000,
  EMPTY_BOOT_DEMO_MS: 8000,
  DEMO_INTERVAL_MS: 3000,
  MQTT_RECONNECT_MS: 4000,
  MQTT_TIMEOUT_MS: 10000,

  // NOTE: GAS_ALERT_LIMIT expects a calibrated gas ppm/index value from the firmware,
  // NOT a raw 0-4095 ESP32 ADC reading.
  PM25_ALERT_LIMIT: 100,
  GAS_ALERT_LIMIT: 250,

  // Valid physical sensor bounds
  RANGES: {
    pm25: { min: 0, max: 1000 },
    pm10: { min: 0, max: 2000 },
    gas: { min: 0, max: 5000 },
    temp: { min: -40, max: 85 },
    hum: { min: 0, max: 100 }
  },

  // 2024 US EPA PM2.5 breakpoints (ug/m3)
  PM25_BREAKPOINTS: [
    { cLow: 0.0, cHigh: 9.0, iLow: 0, iHigh: 50 },
    { cLow: 9.1, cHigh: 35.4, iLow: 51, iHigh: 100 },
    { cLow: 35.5, cHigh: 55.4, iLow: 101, iHigh: 150 },
    { cLow: 55.5, cHigh: 125.4, iLow: 151, iHigh: 200 },
    { cLow: 125.5, cHigh: 225.4, iLow: 201, iHigh: 300 },
    { cLow: 225.5, cHigh: 325.4, iLow: 301, iHigh: 500 }
  ],

  // US EPA PM10 breakpoints (ug/m3)
  PM10_BREAKPOINTS: [
    { cLow: 0, cHigh: 54, iLow: 0, iHigh: 50 },
    { cLow: 55, cHigh: 154, iLow: 51, iHigh: 100 },
    { cLow: 155, cHigh: 254, iLow: 101, iHigh: 150 },
    { cLow: 255, cHigh: 354, iLow: 151, iHigh: 200 },
    { cLow: 355, cHigh: 424, iLow: 201, iHigh: 300 },
    { cLow: 425, cHigh: 604, iLow: 301, iHigh: 500 }
  ]
};

// ============================================================
// Application State
// ============================================================
let mqttClient = null;
let demoTimer = null;
let isDemoMode = false;
let soundEnabled = true;
let audioCtx = null;
let lastBeepAt = 0;
let lastHistorySavedAt = 0;
let lastAlertLoggedAt = 0;
let liveReadings = [];
let demoHistory = [];
let history24h = load24hHistory();
let alertLog = loadAlertLog();

// ============================================================
// DOM Elements
// ============================================================
const el = {
  nodeIdInput: document.getElementById("nodeIdInput"),
  connectBtn: document.getElementById("connectBtn"),
  demoBtn: document.getElementById("demoBtn"),
  soundBtn: document.getElementById("soundBtn"),
  exportCsvBtn: document.getElementById("exportCsvBtn"),
  clearHistoryBtn: document.getElementById("clearHistoryBtn"),
  connDot: document.getElementById("connDot"),
  connText: document.getElementById("connText"),
  topicDisplay: document.getElementById("topicDisplay"),
  lastUpdate: document.getElementById("lastUpdate"),
  storedCount: document.getElementById("storedCount"),
  alertBanner: document.getElementById("alertBanner"),
  alertMessage: document.getElementById("alertMessage"),
  dismissAlertBtn: document.getElementById("dismissAlertBtn"),
  aqiCard: document.getElementById("aqiCard"),
  aqiValue: document.getElementById("aqiValue"),
  aqiCategory: document.getElementById("aqiCategory"),
  aqiAdvice: document.getElementById("aqiAdvice"),
  aqiSource: document.getElementById("aqiSource"),
  valPm25: document.getElementById("valPm25"),
  valPm10: document.getElementById("valPm10"),
  valGas: document.getElementById("valGas"),
  valTemp: document.getElementById("valTemp"),
  valHum: document.getElementById("valHum"),
  barPm25: document.getElementById("barPm25"),
  barPm10: document.getElementById("barPm10"),
  barGas: document.getElementById("barGas"),
  barTemp: document.getElementById("barTemp"),
  barHum: document.getElementById("barHum"),
  alertCount: document.getElementById("alertCount"),
  alertLogBody: document.getElementById("alertLogBody")
};

// ============================================================
// Chart.js Initialization
// ============================================================
const commonChartOptions = {
  responsive: true,
  maintainAspectRatio: false,
  interaction: { mode: "index", intersect: false },
  plugins: {
    legend: { labels: { color: "#cbd5e1", boxWidth: 12 } }
  },
  scales: {
    x: { ticks: { color: "#94a3b8", maxTicksLimit: 8 }, grid: { color: "rgba(148,163,184,0.1)" } },
    y: { ticks: { color: "#94a3b8" }, grid: { color: "rgba(148,163,184,0.1)" }, beginAtZero: true }
  }
};

const liveChart = new Chart(document.getElementById("liveChart"), {
  type: "line",
  data: {
    labels: [],
    datasets: [
      { label: "PM2.5 (µg/m³)", data: [], borderColor: "#38bdf8", backgroundColor: "rgba(56,189,248,0.12)", tension: 0.3, fill: true },
      { label: "PM10 (µg/m³)", data: [], borderColor: "#a855f7", tension: 0.3 },
      { label: "Gas Index", data: [], borderColor: "#f97316", tension: 0.3 }
    ]
  },
  options: commonChartOptions
});

const trendChart = new Chart(document.getElementById("trendChart"), {
  type: "line",
  data: {
    labels: [],
    datasets: [
      { label: "AQI (24h)", data: [], borderColor: "#22c55e", backgroundColor: "rgba(34,197,94,0.12)", tension: 0.25, fill: true },
      { label: "PM2.5 (24h)", data: [], borderColor: "#eab308", tension: 0.25 }
    ]
  },
  options: commonChartOptions
});

// ============================================================
// Security, Validation & Formatting Helpers
// ============================================================

// Escape special HTML characters to prevent XSS when inserting MQTT strings into innerHTML.
function escapeHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  }[ch]));
}

// Parse a finite number from a sensor field while rejecting null, booleans, and empty strings.
function parseFiniteField(value) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") {
    return NaN;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : NaN;
}

// Validate incoming MQTT or demo sensor fields against physical bounds; return normalized object or null.
function validateReading(rawPayload) {
  if (!rawPayload || typeof rawPayload !== "object") {
    console.warn("Ignored malformed payload: expected JSON object.");
    return null;
  }

  const pm25 = parseFiniteField(rawPayload.pm25);
  const pm10 = parseFiniteField(rawPayload.pm10);
  const gas = parseFiniteField(rawPayload.gas);
  const temp = parseFiniteField(rawPayload.temp);
  const hum = parseFiniteField(rawPayload.hum);

  const checks = [
    ["pm25", pm25, CONFIG.RANGES.pm25],
    ["pm10", pm10, CONFIG.RANGES.pm10],
    ["gas", gas, CONFIG.RANGES.gas],
    ["temp", temp, CONFIG.RANGES.temp],
    ["hum", hum, CONFIG.RANGES.hum]
  ];

  for (const [name, val, range] of checks) {
    if (!Number.isFinite(val) || val < range.min || val > range.max) {
      console.warn(`Ignored reading due to invalid ${name}:`, rawPayload[name]);
      return null;
    }
  }

  const fallbackNode = el.nodeIdInput.value.trim() || CONFIG.DEFAULT_NODE_ID;
  const nodeId = typeof rawPayload.node_id === "string" && rawPayload.node_id.trim()
    ? rawPayload.node_id.trim()
    : fallbackNode;

  return { node_id: nodeId, pm25, pm10, gas, temp, hum };
}

// Format a millisecond timestamp as local HH:MM:SS.
function formatTime(tsMs) {
  return new Date(tsMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

// ============================================================
// AQI Calculation Helpers
// ============================================================

// Linearly interpolate an individual pollutant sub-index from EPA breakpoints.
function calcSubIndex(conc, breakpoints) {
  if (conc < 0) return 0;
  for (const bp of breakpoints) {
    if (conc <= bp.cHigh) {
      const clamped = Math.max(conc, bp.cLow);
      return Math.round(((clamped - bp.cLow) / (bp.cHigh - bp.cLow)) * (bp.iHigh - bp.iLow) + bp.iLow);
    }
  }
  return 500;
}

// Compute overall US EPA AQI as the maximum of PM2.5 and PM10 sub-indices.
function calculateAQI(pm25, pm10) {
  const pm25Trunc = Math.floor(pm25 * 10 + 1e-9) / 10;
  const pm10Trunc = Math.floor(pm10);
  const aqi25 = calcSubIndex(pm25Trunc, CONFIG.PM25_BREAKPOINTS);
  const aqi10 = calcSubIndex(pm10Trunc, CONFIG.PM10_BREAKPOINTS);
  const overall = Math.max(aqi25, aqi10);
  const dominant = aqi25 >= aqi10 ? "PM2.5" : "PM10";
  return { aqi: overall, dominant };
}

// Return category label, display color, and health advice for a given AQI value.
function getAqiMetadata(aqi) {
  if (aqi <= 50) {
    return {
      category: "Good",
      color: "#22c55e",
      advice: "Air quality is satisfactory, and air pollution poses little or no risk."
    };
  }
  if (aqi <= 100) {
    return {
      category: "Moderate",
      color: "#eab308",
      advice: "Acceptable quality. Unusually sensitive individuals should limit prolonged outdoor exertion."
    };
  }
  if (aqi <= 150) {
    return {
      category: "Unhealthy for Sensitive Groups",
      color: "#f97316",
      advice: "Children, elderly, and people with respiratory conditions should reduce outdoor activity."
    };
  }
  if (aqi <= 200) {
    return {
      category: "Unhealthy",
      color: "#ef4444",
      advice: "Everyone may begin to experience health effects; avoid prolonged outdoor exertion."
    };
  }
  if (aqi <= 300) {
    return {
      category: "Very Unhealthy",
      color: "#a855f7",
      advice: "Health alert: everyone should avoid outdoor physical activity and keep windows closed."
    };
  }
  return {
    category: "Hazardous",
    color: "#be123c",
    advice: "Emergency conditions: remain indoors with air purification if available."
  };
}

// ============================================================
// LocalStorage Persistence Helpers
// ============================================================

// Load cached 24-hour readings from localStorage, pruning entries older than 24 hours.
function load24hHistory() {
  try {
    const raw = JSON.parse(localStorage.getItem(CONFIG.STORAGE_KEY_24H) || "[]");
    if (!Array.isArray(raw)) return [];
    const cutoff = Date.now() - CONFIG.MS_24_HOURS;
    return raw.filter((item) => item && Number.isFinite(item.tsMs) && item.tsMs >= cutoff);
  } catch (err) {
    console.warn("Unable to read 24h history from localStorage:", err);
    return [];
  }
}

// Persist 24-hour history safely to localStorage, capped at MAX_24H_POINTS.
function save24hHistory() {
  const cutoff = Date.now() - CONFIG.MS_24_HOURS;
  history24h = history24h.filter((item) => item.tsMs >= cutoff);
  if (history24h.length > CONFIG.MAX_24H_POINTS) {
    history24h = history24h.slice(history24h.length - CONFIG.MAX_24H_POINTS);
  }
  try {
    localStorage.setItem(CONFIG.STORAGE_KEY_24H, JSON.stringify(history24h));
  } catch (err) {
    console.warn("Unable to save 24h history to localStorage:", err);
  }
  el.storedCount.textContent = history24h.length;
}

// Load saved alert log entries from localStorage.
function loadAlertLog() {
  try {
    const raw = JSON.parse(localStorage.getItem(CONFIG.STORAGE_KEY_ALERTS) || "[]");
    return Array.isArray(raw) ? raw : [];
  } catch (err) {
    console.warn("Unable to read alert log from localStorage:", err);
    return [];
  }
}

// Persist alert log entries safely to localStorage.
function saveAlertLog() {
  if (alertLog.length > CONFIG.MAX_ALERT_LOG) {
    alertLog = alertLog.slice(0, CONFIG.MAX_ALERT_LOG);
  }
  try {
    localStorage.setItem(CONFIG.STORAGE_KEY_ALERTS, JSON.stringify(alertLog));
  } catch (err) {
    console.warn("Unable to save alert log to localStorage:", err);
  }
}

// ============================================================
// Shared Web Audio Alert Helper
// ============================================================

// Lazily initialize and resume the single shared AudioContext on user gesture.
function resumeSharedAudio() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!audioCtx) {
      audioCtx = new AudioCtx();
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
  } catch {
    // Ignore if Web Audio API is unavailable
  }
}

// Play a short alert beep using the shared AudioContext, throttled to once every 4 seconds.
function playAlertBeep() {
  if (!soundEnabled) return;
  const now = Date.now();
  if (now - lastBeepAt < CONFIG.BEEP_COOLDOWN_MS) return;

  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!audioCtx) {
      audioCtx = new AudioCtx();
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    if (audioCtx.state !== "running") return;

    lastBeepAt = now;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, audioCtx.currentTime);
    gain.gain.setValueAtTime(0.12, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.35);
  } catch {
    // Ignore if browser blocks audio playback
  }
}

// ============================================================
// UI & Chart Rendering Subroutines
// ============================================================

// Update the width and color of a metric card progress bar.
function setProgress(barEl, value, maxVal, color) {
  const pct = Math.min(100, Math.max(0, (value / maxVal) * 100));
  barEl.style.width = `${pct.toFixed(1)}%`;
  if (color) barEl.style.background = color;
}

// Render the alert history table with escaped dynamic values.
function renderAlertTable() {
  el.alertCount.textContent = `${alertLog.length} alert${alertLog.length === 1 ? "" : "s"}`;
  if (alertLog.length === 0) {
    el.alertLogBody.innerHTML = '<tr class="empty-row"><td colspan="6">No pollution alerts triggered yet.</td></tr>';
    return;
  }

  el.alertLogBody.innerHTML = alertLog
    .map((a) => `
      <tr>
        <td>${escapeHtml(new Date(a.tsMs).toLocaleString())}</td>
        <td><code>${escapeHtml(a.node_id)}</code></td>
        <td>${escapeHtml(Number(a.pm25).toFixed(1))}</td>
        <td>${escapeHtml(Number(a.gas).toFixed(1))}</td>
        <td><strong>${escapeHtml(a.aqi)}</strong></td>
        <td>${escapeHtml(a.reason)} (${escapeHtml(a.category || "High")})</td>
      </tr>`)
    .join("");
}

// Redraw the 24-hour trend chart using in-memory demo data in Demo Mode (never saved to localStorage) or stored 24h history.
function refresh24hChart() {
  const source = isDemoMode ? demoHistory : history24h;
  const step = Math.max(1, Math.floor(source.length / 120));
  const sampled = source.filter((_, idx) => idx % step === 0);
  trendChart.data.labels = sampled.map((p) =>
    new Date(p.tsMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  );
  trendChart.data.datasets[0].data = sampled.map((p) => p.aqi);
  trendChart.data.datasets[1].data = sampled.map((p) => p.pm25);
  trendChart.update("none");
}

// Update the AQI hero card value, color, category, dominant pollutant, and health advice.
function updateAqiCard(aqi, dominant, meta) {
  el.aqiValue.textContent = aqi;
  el.aqiValue.style.color = meta.color;
  el.aqiCategory.textContent = meta.category;
  el.aqiCategory.style.color = meta.color;
  el.aqiAdvice.textContent = meta.advice;
  el.aqiSource.textContent = `Dominant: ${dominant}`;
  el.aqiCard.style.borderLeftColor = meta.color;
}

// Update all five live sensor cards and their progress bars.
function updateMetricCards(record) {
  el.valPm25.textContent = record.pm25.toFixed(1);
  el.valPm10.textContent = record.pm10.toFixed(1);
  el.valGas.textContent = record.gas.toFixed(1);
  el.valTemp.textContent = record.temp.toFixed(1);
  el.valHum.textContent = record.hum.toFixed(1);

  setProgress(el.barPm25, record.pm25, 250, record.pm25 > CONFIG.PM25_ALERT_LIMIT ? "#ef4444" : "#38bdf8");
  setProgress(el.barPm10, record.pm10, 400, "#a855f7");
  setProgress(el.barGas, record.gas, 500, record.gas > CONFIG.GAS_ALERT_LIMIT ? "#ef4444" : "#f97316");
  setProgress(el.barTemp, record.temp, 50, "#eab308");
  setProgress(el.barHum, record.hum, 100, "#22c55e");

  el.lastUpdate.textContent = formatTime(record.tsMs);
}

// Append a validated reading to the 60-point live chart and redraw.
function updateCharts(record) {
  liveReadings.push(record);
  if (liveReadings.length > CONFIG.MAX_LIVE_POINTS) {
    liveReadings.shift();
  }

  liveChart.data.labels = liveReadings.map((r) => formatTime(r.tsMs));
  liveChart.data.datasets[0].data = liveReadings.map((r) => r.pm25);
  liveChart.data.datasets[1].data = liveReadings.map((r) => r.pm10);
  liveChart.data.datasets[2].data = liveReadings.map((r) => r.gas);
  liveChart.update("none");
}

// Persist non-demo readings to 24h history at most once every 60 seconds; keep demo readings in memory only.
function saveHistory(record) {
  if (record.node_id === "demo-browser" || record.node_id === "demo") {
    demoHistory.push(record);
    if (demoHistory.length > 120) demoHistory.shift();
    refresh24hChart();
    return;
  }
  if (record.tsMs - lastHistorySavedAt < CONFIG.HISTORY_SAVE_INTERVAL_MS) {
    return;
  }
  lastHistorySavedAt = record.tsMs;
  history24h.push(record);
  save24hHistory();
  refresh24hChart();
}

// Show the alert banner on every threshold breach and throttle alert log rows to 1 per 60s.
function checkAlerts(record, meta) {
  const reasons = [];
  if (record.pm25 > CONFIG.PM25_ALERT_LIMIT) {
    reasons.push(`PM2.5=${record.pm25.toFixed(1)} > ${CONFIG.PM25_ALERT_LIMIT}`);
  }
  if (record.gas > CONFIG.GAS_ALERT_LIMIT) {
    reasons.push(`Gas=${record.gas.toFixed(1)} > ${CONFIG.GAS_ALERT_LIMIT}`);
  }
  if (reasons.length === 0) return;

  const reasonText = reasons.join(" & ");
  el.alertMessage.textContent =
    `Node ${record.node_id} reported unsafe levels (${reasonText}). AQI: ${record.aqi} (${meta.category}).`;
  el.alertBanner.classList.remove("hidden");
  playAlertBeep();

  if (record.tsMs - lastAlertLoggedAt >= CONFIG.ALERT_LOG_INTERVAL_MS) {
    lastAlertLoggedAt = record.tsMs;
    alertLog.unshift({
      tsMs: record.tsMs,
      node_id: record.node_id,
      pm25: record.pm25,
      gas: record.gas,
      aqi: record.aqi,
      category: meta.category,
      reason: reasonText
    });
    saveAlertLog();
    renderAlertTable();
  }
}

// Process a raw incoming telemetry reading through validation, UI updates, storage, and alerts.
function handleIncomingReading(rawPayload) {
  const valid = validateReading(rawPayload);
  if (!valid) return;

  const tsMs = Date.now();
  const { aqi, dominant } = calculateAQI(valid.pm25, valid.pm10);
  const meta = getAqiMetadata(aqi);
  const record = {
    tsMs,
    node_id: valid.node_id,
    pm25: valid.pm25,
    pm10: valid.pm10,
    gas: valid.gas,
    temp: valid.temp,
    hum: valid.hum,
    aqi,
    category: meta.category
  };

  updateAqiCard(aqi, dominant, meta);
  updateMetricCards(record);
  updateCharts(record);
  saveHistory(record);
  checkAlerts(record, meta);
}

// ============================================================
// MQTT over WebSockets Connection
// ============================================================

// Update the connection status indicator dot and text.
function updateConnStatus(state, message) {
  el.connDot.className = "dot dot-" + state;
  el.connText.textContent = message;
}

// Connect to the HiveMQ WebSocket broker and subscribe to the configured node topic.
function connectMQTT() {
  if (isDemoMode) return;

  const topic = "airquality/" + (el.nodeIdInput.value.trim() || CONFIG.DEFAULT_NODE_ID) + "/data";
  el.topicDisplay.textContent = topic;

  if (mqttClient) {
    mqttClient.end(true);
    mqttClient = null;
  }

  updateConnStatus("connecting", "Connecting to HiveMQ...");
  const clientId = "web-dash-" + Math.random().toString(16).slice(2, 10);

  mqttClient = mqtt.connect(CONFIG.BROKER_WSS_URL, {
    clientId,
    clean: true,
    reconnectPeriod: CONFIG.MQTT_RECONNECT_MS,
    connectTimeout: CONFIG.MQTT_TIMEOUT_MS
  });

  mqttClient.on("connect", () => {
    updateConnStatus("connected", "Connected (HiveMQ WSS)");
    mqttClient.subscribe(topic, (err) => {
      if (err) updateConnStatus("disconnected", "Subscription failed");
    });
  });

  mqttClient.on("message", (_topic, payloadBuffer) => {
    try {
      const data = JSON.parse(payloadBuffer.toString());
      handleIncomingReading(data);
    } catch (err) {
      console.warn("Invalid JSON payload received:", err);
    }
  });

  mqttClient.on("reconnect", () => updateConnStatus("connecting", "Reconnecting..."));
  mqttClient.on("offline", () => updateConnStatus("disconnected", "Broker offline"));
  mqttClient.on("error", () => updateConnStatus("disconnected", "Connection error"));
}

// ============================================================
// Built-in Demo Mode (No Hardware / Broker Needed)
// ============================================================
let demoPhase = 0;

// Generate one synthetic reading with sine/cosine waves and ~14% pollution spikes.
function generateDemoReading() {
  demoPhase += 0.25;
  const isSpike = Math.random() < 0.14;
  const pm25 = isSpike
    ? 110 + Math.random() * 55
    : Math.max(4, 28 + Math.sin(demoPhase) * 14 + (Math.random() - 0.5) * 8);
  const pm10 = pm25 * (1.55 + Math.random() * 0.25);
  const gas = isSpike
    ? 260 + Math.random() * 80
    : Math.max(40, 120 + Math.cos(demoPhase * 0.7) * 25 + (Math.random() - 0.5) * 16);
  const temp = 27.5 + Math.sin(demoPhase * 0.2) * 2.5 + (Math.random() - 0.5) * 0.6;
  const hum = Math.min(95, Math.max(20, 58 + Math.cos(demoPhase * 0.2) * 8 + (Math.random() - 0.5) * 2));

  return {
    node_id: "demo-browser",
    pm25: Number(pm25.toFixed(1)),
    pm10: Number(pm10.toFixed(1)),
    gas: Number(gas.toFixed(1)),
    temp: Number(temp.toFixed(1)),
    hum: Number(hum.toFixed(1))
  };
}

// Toggle local Demo Mode on or off, switching cleanly between simulated data and MQTT.
function toggleDemoMode() {
  isDemoMode = !isDemoMode;
  if (isDemoMode) {
    if (mqttClient) {
      mqttClient.end(true);
      mqttClient = null;
    }
    el.demoBtn.textContent = "Demo Mode: On";
    el.demoBtn.classList.add("active");
    el.topicDisplay.textContent = "local-browser-simulator";
    updateConnStatus("demo", "Demo Mode Active (Simulated Data)");
    handleIncomingReading(generateDemoReading());
    demoTimer = setInterval(() => handleIncomingReading(generateDemoReading()), CONFIG.DEMO_INTERVAL_MS);
  } else {
    clearInterval(demoTimer);
    demoTimer = null;
    el.demoBtn.textContent = "Demo Mode: Off";
    el.demoBtn.classList.remove("active");
    demoHistory = [];
    refresh24hChart();
    connectMQTT();
  }
}

// ============================================================
// CSV Export
// ============================================================

// Wrap a CSV cell in double quotes, double inner quotes, and guard against formula injection.
function csvSafe(value) {
  let str = String(value ?? "");
  if (/^[=+\-@]/.test(str)) {
    str = "'" + str;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

// Export 24h history (or live readings) as a downloadable CSV file.
function exportCSV() {
  const dataset = history24h.length > 0 ? history24h : liveReadings;
  if (dataset.length === 0) {
    alert("No readings recorded yet to export.");
    return;
  }

  const headers = ["timestamp_iso", "node_id", "pm25", "pm10", "gas", "temp", "hum", "aqi", "category"];
  const rows = dataset.map((r) => [
    new Date(r.tsMs).toISOString(),
    csvSafe(r.node_id),
    r.pm25,
    r.pm10,
    r.gas,
    r.temp,
    r.hum,
    r.aqi,
    csvSafe(r.category)
  ].join(","));

  const csvContent = [headers.join(","), ...rows].join("\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `air_quality_log_${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

// ============================================================
// Event Listeners & Boot
// ============================================================

// Reconnect to MQTT or exit Demo Mode when Connect is clicked.
el.connectBtn.addEventListener("click", () => {
  resumeSharedAudio();
  if (isDemoMode) toggleDemoMode();
  else connectMQTT();
});

// Toggle Demo Mode when the Demo button is clicked.
el.demoBtn.addEventListener("click", () => {
  resumeSharedAudio();
  toggleDemoMode();
});

// Toggle audible alert sound when the Sound button is clicked.
el.soundBtn.addEventListener("click", () => {
  resumeSharedAudio();
  soundEnabled = !soundEnabled;
  el.soundBtn.textContent = soundEnabled ? "Sound: On" : "Sound: Off";
});

// Download recorded telemetry as CSV when Export CSV is clicked.
el.exportCsvBtn.addEventListener("click", () => {
  resumeSharedAudio();
  exportCSV();
});

// Hide the alert banner when Acknowledge is clicked.
el.dismissAlertBtn.addEventListener("click", () => {
  resumeSharedAudio();
  el.alertBanner.classList.add("hidden");
});

// Clear stored 24h and demo histories when Clear 24h Cache is clicked.
el.clearHistoryBtn.addEventListener("click", () => {
  resumeSharedAudio();
  history24h = [];
  demoHistory = [];
  save24hHistory();
  refresh24hChart();
});

// Initialize cached views, connect to MQTT, and fall back to Demo Mode if idle after 8s.
el.storedCount.textContent = history24h.length;
refresh24hChart();
renderAlertTable();
connectMQTT();
setTimeout(() => { if (!liveReadings.length && !isDemoMode) toggleDemoMode(); }, CONFIG.EMPTY_BOOT_DEMO_MS);