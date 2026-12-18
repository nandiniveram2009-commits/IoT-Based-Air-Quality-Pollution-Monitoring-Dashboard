# Enclosure, Placement & Calibration Guide

## 1. Outdoor Enclosure Design (IP65 + Controlled Airflow)

Sealing air quality sensors inside an airtight box traps stagnant air and ESP32 waste heat, skewing readings. Use a **vented, downward-breathing IP65 polycarbonate enclosure**:

- **Downward-Facing Ports:** Drill intake and exhaust holes strictly on the **bottom face** using PG cable glands or louvered vents so rain cannot drip inside.
- **Insect Mesh (Not Cloth Filters):** Cover vents with **1–2 mm stainless-steel mesh** to block insects. **Never** place cloth, sponge, or HEPA filters over the SDS011 intake—filtering out dust destroys $\text{PM}_{2.5}/\text{PM}_{10}$ accuracy.
- **Short, Straight Intake Tube:** Connect the SDS011 nozzle to a bottom port using a short ($\le 8\text{ cm}$), straight silicone tube. Sharp bends trap heavy $\text{PM}_{10}$ particles.
- **Thermal Isolation:** Separate the warm ESP32/MQ-135 heater from the DHT22 with an internal foam/plastic baffle so self-heating (+3–6 °C) does not bias temperature/humidity.
- **Solar Shield:** Choose a light-grey/white UV-stabilized box and mount an overhanging aluminum/PVC sunshade 1–2 cm above the lid. Add a small silica-gel desiccant packet inside the upper electronics compartment.

---

## 2. Field Placement Guidelines

- **Mounting Height:** **1.5 m – 2.0 m** above ground level (human breathing zone; avoids kicked-up ground dust below 1 m).
- **Clearance:** Keep at least **1.5 m** away from walls, overhanging trees, AC outdoor units, diesel generators, and kitchen exhaust vents.
- **Orientation:** Point the intake away from prevailing monsoon wind direction.

---

## 3. MQ-135 Burn-In & $R_0$ Calibration

The MQ-135 outputs approximate concentration using the ratio $R_s / R_0$:

1. **Burn-In (First Use):** Power the MQ-135 at 5V continuously for **24–48 hours** to burn off manufacturing residues on the $\text{SnO}_2$ bead.
2. **Pre-Heat (Every Boot):** Allow **2–3 minutes** after powering on for the heater temperature to stabilize.
3. **Measure Clean-Air $R_0$:**
   - Place the node outdoors in clean, breezy air (away from vehicles, smoke, or solvents) for 20–30 minutes.
   - Read the Serial Monitor output for `MQ135 Rs` (sensor resistance in $\text{k}\Omega$ assuming $R_L = 10\text{ k}\Omega$).
   - Copy that steady clean-air `Rs` value into `MQ135_R0` inside `firmware/air_quality_node/config.h`.
   - With $R_s / R_0 = 1.0$ in clean air and constants $a = 110.47,\ b = -2.862$, clean air reads **~110 ppm (gas index)**, moderate VOC buildup reads **150–240**, and polluted/smoky air crosses **> 250** to trigger alerts cleanly.

---

## 4. Co-Location Calibration (SDS011 & DHT22)

1. Run your node side-by-side for **24–72 hours** alongside a calibrated reference monitor (or within 500 m of an official **CPCB CAAQMS** station via the *Sameer* app).
2. Export CSV readings from the Web Dashboard and compare hourly averages against the reference using linear regression ($y = m \cdot x + c$).
3. Update `PM25_SLOPE`, `PM25_OFFSET`, `PM10_SLOPE`, `PM10_OFFSET`, and `TEMP_OFFSET` in `config.h`.

---

## 5. Monthly Maintenance Checklist

- Brush or vacuum dust and cobwebs off the bottom stainless-steel insect mesh.
- Blow a gentle puff of dry compressed air across the SDS011 air channel (never insert swabs or liquids into the laser chamber).
- Inspect PG cable glands and replace saturated silica-gel packs.
- Re-verify MQ-135 clean-air $R_0$ every 6 months to compensate for long-term MOS sensor aging.