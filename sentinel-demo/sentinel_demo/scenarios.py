"""Ten demo scenarios in Crimea: natural areas only (plateaus, lakes, lagoons, steppe, reserves).

Each case is one real, nearly cloud-free Sentinel-2 L2A frame (about 3 x 3 km) and a synthetic copy of it with a compact,
irregular patch of the case's kind. Points are approximate; the patch is placed on a suitable surface inside the window
(water on water, snow and vegetation on land).
"""
from __future__ import annotations

from dataclasses import dataclass

SCENARIO = "crimea-demo"
WINDOW_M = 3000
RESOLUTION_M = 20
PREVIEW_RESOLUTION_M = 10
PREVIEW_PX = 512
MIN_AREA_M2 = 20_000  # 50 pixels at 20 m

# Scene search windows per kind: snow is added to a snow-free autumn frame, water and vegetation need spring frames.
SEASONS = {
    "snow": ("2025-08-15T00:00:00Z", "2025-10-31T23:59:59Z"),
    "water": ("2025-04-01T00:00:00Z", "2025-06-15T23:59:59Z"),
    "vegetation": ("2025-04-20T00:00:00Z", "2025-06-10T23:59:59Z"),
}


@dataclass(frozen=True)
class Case:
    id: str
    kind: str          # snow | water | vegetation
    place: str
    lat: float
    lon: float
    observations: int  # synthetic acoustic packets of the incident
    seed: int          # patch shape, texture and sound packets


CRIMEA: tuple[Case, ...] = (
    Case("crimea-01", "snow", "Ai-Petri plateau", 44.470, 34.020, 2, 6001),
    Case("crimea-02", "snow", "Chatyr-Dag", 44.750, 34.300, 2, 6002),
    Case("crimea-03", "snow", "Karabi plateau", 44.870, 34.600, 3, 6003),
    Case("crimea-04", "water", "Lake Sasyk-Sivash", 45.180, 33.530, 2, 6004),
    Case("crimea-05", "water", "Sivash lagoon", 45.735, 34.750, 2, 6005),
    Case("crimea-06", "water", "Lake Aktash", 45.380, 35.830, 1, 6006),
    Case("crimea-07", "water", "Lake Koyash (Opuk)", 45.040, 36.190, 2, 6007),
    Case("crimea-08", "vegetation", "Tarkhankut steppe", 45.340, 32.580, 2, 6008),
    Case("crimea-09", "vegetation", "Kazantip reserve", 45.470, 35.850, 3, 6009),
    Case("crimea-10", "vegetation", "Bakhchysarai valley slopes", 44.720, 33.920, 1, 6010),
)

BY_ID = {c.id: c for c in CRIMEA}
