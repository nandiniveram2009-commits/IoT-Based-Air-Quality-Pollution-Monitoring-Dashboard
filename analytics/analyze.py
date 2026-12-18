"""
Offline Air Quality CSV Analytics Script.
Equivalent to ThingSpeak MATLAB trend analysis: calculates daily PM2.5 / PM10
averages, US EPA AQI category counts, and generates a summary matplotlib chart.

Usage (works from any folder):
    pip install pandas matplotlib
    python analyze.py                      # uses sample_data.csv next to this script
    python analyze.py my_export.csv        # CSV exported from the dashboard
    python analyze.py my_export.csv --tz UTC
"""

import argparse
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")  # save the PNG without needing a display (works on servers, Colab, phones)
import matplotlib.pyplot as plt
import pandas as pd

CATEGORY_ORDER = [
    "Good",
    "Moderate",
    "Unhealthy for Sensitive Groups",
    "Unhealthy",
    "Very Unhealthy",
    "Hazardous",
]

CATEGORY_COLORS = {
    "Good": "#22c55e",
    "Moderate": "#eab308",
    "Unhealthy for Sensitive Groups": "#f97316",
    "Unhealthy": "#ef4444",
    "Very Unhealthy": "#a855f7",
    "Hazardous": "#be123c",
}

REQUIRED_COLUMNS = ["timestamp_iso", "pm25", "pm10", "aqi"]


def classify_aqi(aqi: float) -> str:
    """Return the US EPA category name for an AQI value."""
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


def load_data(csv_path: Path, tz: str) -> pd.DataFrame:
    """Read and validate the CSV, then add a local-time 'date' column for daily grouping."""
    if not csv_path.exists():
        print(f"[Analytics] File not found: {csv_path}")
        sys.exit(1)

    df = pd.read_csv(csv_path)
    missing = [c for c in REQUIRED_COLUMNS if c not in df.columns]
    if missing:
        print(f"[Analytics] CSV is missing required columns: {', '.join(missing)}")
        sys.exit(1)

    try:
        stamps = pd.to_datetime(df["timestamp_iso"], utc=True, format="ISO8601")
    except (ValueError, TypeError):
        stamps = pd.to_datetime(df["timestamp_iso"], utc=True)

    df["timestamp_iso"] = stamps
    df = df.dropna(subset=["timestamp_iso", "pm25", "pm10", "aqi"]).sort_values("timestamp_iso")
    if df.empty:
        print("[Analytics] CSV has no usable rows.")
        sys.exit(1)

    df["date"] = df["timestamp_iso"].dt.tz_convert(tz).dt.date
    if "category" not in df.columns:
        df["category"] = df["aqi"].apply(classify_aqi)
    return df


def analyze_csv(csv_path: Path, out_dir: Path, tz: str) -> None:
    """Print daily statistics and category counts, then save a two-panel chart."""
    df = load_data(csv_path, tz)

    # 1. Daily summary statistics
    daily = (
        df.groupby("date")
        .agg(
            readings=("aqi", "count"),
            avg_pm25=("pm25", "mean"),
            max_pm25=("pm25", "max"),
            avg_pm10=("pm10", "mean"),
            avg_aqi=("aqi", "mean"),
            max_aqi=("aqi", "max"),
        )
        .round(2)
    )

    # 2. AQI Category counts
    cat_counts = df["category"].value_counts().reindex(CATEGORY_ORDER, fill_value=0)

    print(f"\n================ DAILY AIR QUALITY SUMMARY ({tz}) ================")
    print(daily.to_string())
    print("\n================ AQI CATEGORY DISTRIBUTION ================")
    for cat, count in cat_counts.items():
        print(f"  {cat:<32} : {count}")

    # 3. Generate 2-panel visualization
    out_dir.mkdir(parents=True, exist_ok=True)
    fig, axes = plt.subplots(1, 2, figsize=(13, 5))
    fig.suptitle("Air Quality Historical Analytics Summary", fontsize=14, fontweight="bold")

    # Left: Daily average PM2.5 & PM10
    dates_str = [str(d) for d in daily.index]
    x = range(len(dates_str))
    axes[0].bar([i - 0.18 for i in x], daily["avg_pm25"], width=0.36, label="Daily Avg PM2.5", color="#0284c7")
    axes[0].bar([i + 0.18 for i in x], daily["avg_pm10"], width=0.36, label="Daily Avg PM10", color="#9333ea")
    axes[0].axhline(100, color="#ef4444", linestyle="--", linewidth=1.2, label="PM2.5 Alert (100)")
    axes[0].set_xticks(list(x))
    axes[0].set_xticklabels(dates_str, rotation=20, ha="right")
    axes[0].set_ylabel("Concentration (µg/m³)")
    axes[0].set_title("Daily Average Particulate Matter")
    axes[0].legend()
    axes[0].grid(axis="y", alpha=0.3)

    # Right: AQI category breakdown
    colors = [CATEGORY_COLORS[c] for c in cat_counts.index]
    axes[1].barh(cat_counts.index, cat_counts.values, color=colors)
    axes[1].invert_yaxis()
    axes[1].set_xlabel("Number of Readings")
    axes[1].set_title("US EPA AQI Category Counts")
    axes[1].grid(axis="x", alpha=0.3)

    plt.tight_layout()
    chart_path = out_dir / "aqi_summary_chart.png"
    plt.savefig(chart_path, dpi=150)
    print(f"\n[Analytics] Saved summary chart to: {chart_path}\n")


def main():
    default_csv = Path(__file__).resolve().parent / "sample_data.csv"
    parser = argparse.ArgumentParser(description="Analyze exported air quality CSV logs.")
    parser.add_argument("csv_file", nargs="?", default=str(default_csv), help="Path to CSV log file")
    parser.add_argument("--out-dir", default="output", help="Directory to save generated plots")
    parser.add_argument("--tz", default="Asia/Kolkata", help="Time zone used to group readings into days")
    args = parser.parse_args()

    analyze_csv(Path(args.csv_file), Path(args.out_dir), args.tz)


if __name__ == "__main__":
    main()