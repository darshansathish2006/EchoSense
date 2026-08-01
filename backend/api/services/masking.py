"""Masking threshold analysis: the curve, and the reference level.

A minimum masking level (MML) measured at one frequency tells you how loud a
masker has to be to cover the tinnitus *there*. Measured across the audiometric
range it tells you something considerably more useful — **where** the percept is
easiest to cover, which is not always where the patient matched its pitch, and
how sharply the requirement rises away from that point.

Three things come out of the profile:

* **The curve** — threshold against frequency, which is what gets plotted.
* **The reference level** — the minimum of the curve, and the frequency it
  occurs at. This is the level a therapy masker has to reach to be effective at
  all, and it is the number the prescription is built around.
* **A shape classification** — how selective the masking is. A patient whose
  curve is flat can be masked by almost anything; one with a sharp minimum
  needs a narrow band placed accurately, and one who cannot be masked at any
  frequency should not be prescribed masking at all.

Nothing here invents a cut-point. The bands below are the conventional MML
sensation-level descriptors already used by `clinical.instruments` and the
therapy engine; this module applies them to a profile rather than a single
number.
"""

from __future__ import annotations

from typing import Any, Iterable, Mapping

# The audiometric set the masking module administers, in order. Frequencies are
# the standard clinical series — the same ones the audiogram uses, so a masking
# threshold and a hearing threshold at 4 kHz are directly comparable.
MASKING_FREQUENCIES: list[int] = [250, 500, 1000, 2000, 3000, 4000, 6000, 8000]

# Above this, a masker is loud enough to be a problem in its own right: it
# approaches the level at which sound-induced discomfort and further hearing
# damage become the greater risk. A threshold recorded above it is treated as
# "not maskable at a safe level" rather than as a usable number.
MAX_SAFE_MASKING_DB = 85.0

# How much the curve has to rise away from its minimum before the masking is
# called frequency-selective. One-third of an octave either side of a 10 dB
# minimum is the difference between "any broadband sound works" and "the band
# has to be placed on the percept".
SELECTIVITY_DB = 12.0


def _clean(raw: Mapping[str, Any] | None) -> dict[int, float]:
    """Coerce the stored map into {hz: db}, dropping anything unusable."""
    out: dict[int, float] = {}
    if not raw:
        return out
    for key, value in raw.items():
        try:
            hz = int(float(key))
            db = float(value)
        except (TypeError, ValueError):
            continue
        if hz <= 0 or not (-20.0 <= db <= 130.0):
            continue
        out[hz] = round(db, 1)
    return out


def curve(thresholds: Mapping[str, Any] | None, unmasked: Iterable[Any] = ()) -> list[dict[str, Any]]:
    """The plotted series: one point per tested frequency, in frequency order.

    Untested frequencies are omitted rather than interpolated. A masking curve
    with a fabricated point on it is a curve a clinician cannot reason about,
    and the honest rendering of "we did not test 6 kHz" is a gap in the line.

    Frequencies the patient could not mask are returned with `masked: False` and
    a null threshold, so the chart can mark them distinctly from untested ones.
    """
    values = _clean(thresholds)
    unmaskable = set()
    for item in unmasked or ():
        try:
            unmaskable.add(int(float(item)))
        except (TypeError, ValueError):
            continue

    points: list[dict[str, Any]] = []
    for hz in MASKING_FREQUENCIES:
        if hz in unmaskable:
            points.append({"hz": hz, "threshold_db": None, "masked": False, "tested": True})
        elif hz in values:
            db = values[hz]
            points.append(
                {
                    "hz": hz,
                    "threshold_db": db,
                    "masked": True,
                    "tested": True,
                    # Flagged rather than dropped: the measurement is real, it
                    # is the *dose* it implies that is unsafe.
                    "above_safe_level": db > MAX_SAFE_MASKING_DB,
                }
            )
        else:
            points.append({"hz": hz, "threshold_db": None, "masked": None, "tested": False})
    return points


def reference_level(
    thresholds: Mapping[str, Any] | None,
    unmasked: Iterable[Any] = (),
) -> dict[str, Any]:
    """The patient's estimated tinnitus matching level, from the masking profile.

    **Definition.** The reference level is the *minimum* of the masking curve —
    the quietest masker, at the frequency where it is quietest, that renders the
    tinnitus inaudible. That minimum is taken as the best available estimate of
    the percept's own effective level, because a masker only has to match it to
    cover it.

    Why the minimum and not the mean: a mean across eight frequencies is
    dominated by the frequencies furthest from the percept, where the threshold
    is high for reasons that have nothing to do with the tinnitus. The minimum
    is the one point on the curve that is actually about the percept.

    Ties go to the lower frequency. A flat curve genuinely has no single best
    frequency, and picking the lowest gives a stable, reproducible answer rather
    than one that changes with dictionary ordering — `selectivity` is what tells
    the reader the choice was arbitrary.
    """
    values = _clean(thresholds)
    unmaskable = set()
    for item in unmasked or ():
        try:
            unmaskable.add(int(float(item)))
        except (TypeError, ValueError):
            continue
    usable = {hz: db for hz, db in values.items() if hz not in unmaskable}

    if not usable:
        return {
            "reference_level_db": None,
            "reference_level_hz": None,
            "tested_count": len(values),
            "unmaskable_count": len(unmaskable),
            "maskable": False,
            "selectivity": "not_measured",
            "spread_db": None,
            "safe": None,
        }

    best_hz = min(sorted(usable), key=lambda hz: usable[hz])
    best_db = usable[best_hz]
    spread = round(max(usable.values()) - best_db, 1)

    # Broad: any sound covers it. Selective: the band has to be on the percept.
    if len(usable) < 3:
        selectivity = "insufficient"
    elif spread >= SELECTIVITY_DB:
        selectivity = "selective"
    else:
        selectivity = "broad"

    return {
        "reference_level_db": best_db,
        "reference_level_hz": best_hz,
        "tested_count": len(values),
        "unmaskable_count": len(unmaskable),
        "maskable": True,
        "selectivity": selectivity,
        "spread_db": spread,
        # False means an effective masker would have to run above the safe
        # ceiling — the therapy engine must not simply raise the level.
        "safe": best_db <= MAX_SAFE_MASKING_DB,
        "max_safe_db": MAX_SAFE_MASKING_DB,
    }


def interpretation_key(summary: Mapping[str, Any]) -> str:
    """Which explanation the client should render for this result.

    Returns a key, not prose — the sentence lives in the translation files, the
    clinical banding lives here. Same split as `clinical.instruments`.
    """
    if not summary.get("maskable"):
        return "unmaskable"
    if not summary.get("safe"):
        return "above_safe"
    db = summary.get("reference_level_db")
    if db is None:
        return "unmaskable"
    if db <= 25:
        return "easily_masked"
    if db <= 45:
        return "moderately_masked"
    return "hard_to_mask"


def analyse(
    thresholds: Mapping[str, Any] | None,
    unmasked: Iterable[Any] = (),
) -> dict[str, Any]:
    """Everything the report and the therapy engine need, in one call."""
    summary = reference_level(thresholds, unmasked)
    return {
        "frequencies": MASKING_FREQUENCIES,
        "curve": curve(thresholds, unmasked),
        **summary,
        "interpretation": interpretation_key(summary),
    }
