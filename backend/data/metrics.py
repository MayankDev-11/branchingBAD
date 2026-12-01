"""What each metric is, where it comes from, and how to show it to a person."""

from dataclasses import dataclass
from typing import Callable


def hours_minutes(minutes: float) -> str:
    h, m = divmod(int(round(minutes)), 60)
    return f"{h}h {m}m"


def hours_minutes_long(minutes: float) -> str:
    h, m = divmod(int(round(minutes)), 60)
    return f"{h} hours {m} minutes"


def clock_after_noon(minutes_after_noon: float) -> str:
    """Lights-out is stored as minutes after 12:00 noon, so 690 = 11:30 PM and 750 = 12:30 AM."""
    total = (12 * 60 + int(round(minutes_after_noon))) % (24 * 60)
    h, m = divmod(total, 60)
    suffix = "AM" if h < 12 else "PM"
    return f"{(h % 12) or 12}:{m:02d} {suffix}"


@dataclass(frozen=True)
class Metric:
    key: str
    prefix: str
    title: str
    unit: str
    device: str
    source_id: str
    source_file: str
    raw_type: str
    normalization: str
    binary: bool
    display: Callable[[float], str]   # record modal: "5 hours 15 minutes"
    label: Callable[[float], str]     # evidence row: "5h 15m sleep"


METRICS: dict[str, Metric] = {
    m.key: m
    for m in [
        Metric(
            "sleep_min", "sl", "Sleep", "minutes", "iPhone 15 Pro", "src_a1", "apple_health_export.xml",
            "HKCategoryTypeIdentifierSleepAnalysis", "HKCategoryValueSleepAnalysisAsleep -> minutes", False,
            hours_minutes_long, lambda v: f"{hours_minutes(v)} sleep",
        ),
        Metric(
            "steps", "st", "Steps", "steps", "iPhone 15 Pro", "src_a1", "apple_health_export.xml",
            "HKQuantityTypeIdentifierStepCount", "HKQuantityTypeIdentifierStepCount -> daily sum", False,
            lambda v: f"{int(v):,} steps", lambda v: f"{int(v):,} steps",
        ),
        Metric(
            "water_ml", "wt", "Water", "ml", "Manual entry", "src_c3", "manual_checkins.sqlite",
            "hydration_log", "hydration_log_ml -> canonical ml", False,
            lambda v: f"{int(v):,} ml water", lambda v: f"{int(v):,} ml water",
        ),
        Metric(
            "headache", "hd", "Headache", "event", "Manual entry", "src_b2", "manual_checkins.sqlite",
            "symptom_checkin", "symptom_checkin -> binary_flag", True,
            lambda v: "Headache reported" if v else "No headache",
            lambda v: "Headache reported" if v else "No headache",
        ),
        Metric(
            "screen_late_min", "sc", "Late screen time", "minutes", "iPhone 15 Pro", "src_d4", "screen_time_export.csv",
            "screen_time_after_22", "Screen Time after 22:00 -> minutes", False,
            lambda v: f"{int(v)} minutes of screen after 10 PM", lambda v: f"{int(v)} min screen after 10 PM",
        ),
        Metric(
            "caffeine_pm", "cf", "Caffeine after 4 PM", "flag", "Manual entry", "src_c3", "manual_checkins.sqlite",
            "caffeine_log", "caffeine_log after 16:00 -> binary_flag", True,
            lambda v: "Caffeine after 4 PM" if v else "No caffeine after 4 PM",
            lambda v: "Caffeine after 4 PM" if v else "No caffeine after 4 PM",
        ),
        Metric(
            "lights_out", "lo", "Lights out", "minutes after 12:00", "iPhone 15 Pro", "src_a1", "apple_health_export.xml",
            "HKCategoryValueSleepAnalysisInBed", "InBed start -> minutes after 12:00", False,
            lambda v: f"Lights out at {clock_after_noon(v)}", lambda v: f"Lights out {clock_after_noon(v)}",
        ),
        Metric(
            "mood", "md", "Mood", "score 1-5", "Manual entry", "src_c3", "manual_checkins.sqlite",
            "mood_checkin", "mood_checkin -> 1..5", False,
            lambda v: f"Mood {int(v)} of 5", lambda v: f"Mood {int(v)}/5",
        ),
        Metric(
            "afternoon_energy", "en", "Afternoon energy", "score 1-5", "Demo check-in", "src_demo_energy",
            "demo_afternoon_energy.json", "afternoon_energy_checkin", "Synthetic 3 PM check-in -> 1..5", False,
            lambda v: f"Afternoon energy {v:g} of 5", lambda v: f"Afternoon energy {v:g}/5",
        ),
        Metric(
            "active_energy_kcal", "ae", "Active energy", "kcal", "Apple Watch", "src_a1", "export.xml",
            "HKQuantityTypeIdentifierActiveEnergyBurned", "ActiveEnergyBurned -> daily sum (kcal)", False,
            lambda v: f"{int(round(v)):,} kcal active", lambda v: f"{int(round(v)):,} kcal active",
        ),
        Metric(
            "basal_energy_kcal", "be", "Resting energy", "kcal", "Apple Watch", "src_a1", "export.xml",
            "HKQuantityTypeIdentifierBasalEnergyBurned", "BasalEnergyBurned -> daily sum (kcal)", False,
            lambda v: f"{int(round(v)):,} kcal resting", lambda v: f"{int(round(v)):,} kcal resting",
        ),
        Metric(
            "distance_km", "ds", "Walking + running distance", "km", "iPhone", "src_a1", "export.xml",
            "HKQuantityTypeIdentifierDistanceWalkingRunning", "DistanceWalkingRunning -> daily sum (km)", False,
            lambda v: f"{v:.2f} km", lambda v: f"{v:.1f} km",
        ),
        Metric(
            "exercise_min", "ex", "Exercise time", "minutes", "Apple Watch", "src_a1", "export.xml",
            "HKQuantityTypeIdentifierAppleExerciseTime", "AppleExerciseTime -> daily sum (min)", False,
            lambda v: f"{int(round(v))} min exercise", lambda v: f"{int(round(v))} min exercise",
        ),
        Metric(
            "stand_min", "sm", "Stand time", "minutes", "Apple Watch", "src_a1", "export.xml",
            "HKQuantityTypeIdentifierAppleStandTime", "AppleStandTime -> daily sum (min)", False,
            lambda v: f"{int(round(v))} min standing", lambda v: f"{int(round(v))} min standing",
        ),
        Metric(
            "flights_climbed", "fl", "Flights climbed", "flights", "iPhone", "src_a1", "export.xml",
            "HKQuantityTypeIdentifierFlightsClimbed", "FlightsClimbed -> daily sum", False,
            lambda v: f"{int(round(v))} flights climbed", lambda v: f"{int(round(v))} flights",
        ),
        Metric(
            "heart_rate_bpm", "hr", "Heart rate", "bpm", "Apple Watch", "src_a1", "export.xml",
            "HKQuantityTypeIdentifierHeartRate", "HeartRate -> daily average (bpm)", False,
            lambda v: f"{int(round(v))} bpm average heart rate", lambda v: f"{int(round(v))} bpm HR",
        ),
        Metric(
            "resting_hr_bpm", "rh", "Resting heart rate", "bpm", "Apple Watch", "src_a1", "export.xml",
            "HKQuantityTypeIdentifierRestingHeartRate", "RestingHeartRate -> daily average (bpm)", False,
            lambda v: f"{int(round(v))} bpm resting heart rate", lambda v: f"{int(round(v))} bpm RHR",
        ),
        Metric(
            "hrv_ms", "hv", "Heart rate variability (HRV)", "ms", "Apple Watch", "src_a1", "export.xml",
            "HKQuantityTypeIdentifierHeartRateVariabilitySDNN", "HRV SDNN -> daily average (ms)", False,
            lambda v: f"{v:.1f} ms HRV (SDNN)", lambda v: f"{v:.0f} ms HRV",
        ),
        Metric(
            "audio_db", "au", "Environmental audio", "dB", "Apple Watch", "src_a1", "export.xml",
            "HKQuantityTypeIdentifierEnvironmentalAudioExposure", "EnvironmentalAudioExposure -> daily average (dB)", False,
            lambda v: f"{v:.1f} dB ambient sound", lambda v: f"{v:.0f} dB audio",
        ),
        Metric(
            "vo2_max", "vo", "Cardio fitness (VO2 Max)", "mL/min·kg", "Apple Watch", "src_a1", "export.xml",
            "HKQuantityTypeIdentifierVO2Max", "VO2Max -> daily average (mL/min·kg)", False,
            lambda v: f"{v:.1f} mL/min·kg VO2 Max", lambda v: f"{v:.1f} VO2 Max",
        ),
        Metric(
            "body_mass_kg", "bm", "Body weight", "kg", "Health", "src_a1", "export.xml",
            "HKQuantityTypeIdentifierBodyMass", "BodyMass -> daily average (kg)", False,
            lambda v: f"{v:.1f} kg", lambda v: f"{v:.1f} kg",
        ),
    ]
}

# Metrics drawn on the homepage trunk. Change events for other metrics stay in the
# database (the AI tools and branch claims use them) but are not drawn on the trunk.
TRUNK_METRICS = ("sleep_min", "steps", "water_ml", "resting_hr_bpm", "hrv_ms", "active_energy_kcal", "exercise_min")
DETECT_METRICS = ("sleep_min", "steps", "water_ml", "screen_late_min", "resting_hr_bpm", "hrv_ms", "active_energy_kcal", "exercise_min")


def num(value: float) -> int | float:
    """Return whole numbers as int so JSON matches the contract (315, not 315.0)."""
    return int(value) if float(value).is_integer() else float(value)


def change_label(metric: str, delta: float) -> str:
    m = METRICS[metric]
    direction = "down" if delta < 0 else "up"
    size = abs(int(round(delta)))
    unit = {"minutes": "min", "ml": "ml", "steps": "steps"}.get(m.unit, m.unit)
    return f"{m.title} {direction} {size:,} {unit}"
