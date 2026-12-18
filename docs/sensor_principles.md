### `docs/sensor-principles.md`

```markdown
# Working Principles of the Sensors

Each sensor targets a distinct physical or chemical aspect of air pollution so the ESP32 can construct a comprehensive air quality profile.

---

## 1. MQ-135 Gas Sensor (Metal-Oxide Semiconductor)

- **Target Pollutants:** Ammonia ($\text{NH}_3$), Nitrogen Oxides ($\text{NO}_x$), Benzene, Alcohol, Smoke, and $\text{CO}_2$-equivalent VOCs.
- **Sensing Element:** Tin Dioxide ($\text{SnO}_2$) semiconductor layer heated to ~200–400 °C by an internal Ni-Cr coil.
- **Operating Mechanism:**
  1. In **clean air**, atmospheric oxygen adsorbs onto the heated $\text{SnO}_2$ surface, trapping free electrons and keeping internal resistance ($R_0$) high.
  2. When **polluting reducing gases** contact the surface, they react with the adsorbed oxygen and release electrons back into the conduction band.
  3. Consequently, the sensor's **internal resistance ($R_s$) drops**, which causes the **output voltage ($V_{\text{out}}$) across the module's load resistor ($R_L$) to rise**:
     $$V_{\text{out}} = V_{CC} \times \frac{R_L}{R_s + R_L}$$
- **Conversion to Approximate PPM:**
  Using $R_s = R_L \cdot \frac{V_{CC} - V_{\text{out}}}{V_{\text{out}}}$, the firmware applies the datasheet power-law curve:
  $$\text{Gas (ppm)} = a \cdot \left(\frac{R_s}{R_0}\right)^b$$
- **Limitations:** MQ-135 responds broadly to multiple gases (it is not a selective NDIR $\text{CO}_2$ sensor) and requires a 24–48 hour initial burn-in plus a 2-minute pre-heat on boot.

---

## 2. Nova SDS011 Particulate Sensor (Laser Mie Scattering)

- **Target Pollutants:** $\text{PM}_{2.5}$ ($\le 2.5\ \mu\text{m}$ fine respirable particles) and $\text{PM}_{10}$ ($\le 10\ \mu\text{m}$ coarse inhalable dust).
- **Operating Mechanism:**
  1. An integrated miniature fan draws ambient air at a controlled flow rate into an optical chamber.
  2. A 650 nm laser diode illuminates suspended particles passing through the chamber.
  3. A photodiode angled at 90° detects light scattered by individual particles:
     - **Pulse amplitude** indicates particle diameter ($2.5\ \mu\text{m}$ vs. $10\ \mu\text{m}$).
     - **Pulse frequency** indicates particle count.
  4. An internal microcontroller converts the optical signal into mass concentrations ($\mu\text{g/m}^3$) and streams a checksum-verified **10-byte UART frame** at `9600 bps`.
- **Frame Structure (`10 bytes`):**
  `[0xAA] [0xC0] [PM2.5 Low] [PM2.5 High] [PM10 Low] [PM10 High] [ID1] [ID2] [Checksum] [0xAB]`
  - $\text{PM}_{2.5} = (\text{byte}_2 + \text{byte}_3 \times 256) / 10.0$
  - $\text{PM}_{10} = (\text{byte}_4 + \text{byte}_5 \times 256) / 10.0$
- **Limitations:** When relative humidity exceeds 75–80% (monsoon/fog), particles absorb moisture and swell, causing optical sensors to overestimate $\text{PM}_{2.5}$.

---

## 3. DHT22 (Capacitive Humidity & NTC Thermistor)

- **Target Parameters:** Ambient Temperature ($-40$ to $+80\ ^\circ\text{C}$) and Relative Humidity ($0$ to $100\%\ \text{RH}$).
- **Operating Mechanism:**
  - **Humidity:** A hygroscopic polymer dielectric between two electrodes changes capacitance proportionally to atmospheric moisture.
  - **Temperature:** An internal Negative Temperature Coefficient (NTC) thermistor decreases resistance predictably as temperature rises.
  - An onboard 8-bit chip converts both analog signals using factory OTP calibration and sends a 40-bit digital packet over a single wire.
- **Role in Air Quality Profiling:** Temperature and humidity directly affect $\text{SnO}_2$ surface reaction rates in the MQ-135 and hygroscopic aerosol swelling in the SDS011, allowing downstream drift compensation.