"""Fixed settings of the Sentinel-2 change demo."""
import uuid

ALGORITHM_VERSION = 1
MIN_AREA_M2 = 20_000  # 50 pixels at 20 m

STAC_URL = "https://earth-search.aws.element84.com/v1"
STAC_COLLECTION = "sentinel-2-c1-l2a"

# Scenarios of earlier demo versions; `reset` removes their zones and incidents too.
LEGACY_SCENARIOS = ("krkonose-snow-demo",)

# The zone found on the imagery is an incident; acoustic sensors are dispatched to it (scenario text only).
INCIDENT_PREFIX = "Incident"
KIND_NAMES = {"snow": "Snow cover", "water": "Water surface", "vegetation": "Vegetation"}
NOTE_TEMPLATE = ("Training scenario. {what} change detected on Copernicus Sentinel-2 imagery; "
                 "acoustic sensors dispatched to the zone.")
HYPOTHESIS_REAL = "{what} change detected on Copernicus Sentinel-2 imagery"
HYPOTHESIS_SIMULATED = "Simulated change on Copernicus Sentinel-2 imagery"

# Namespace of the deterministic UUIDv5 ids of this demo.
NAMESPACE = uuid.UUID("6f1c2a52-3b0e-5d7c-9a41-0c5e8d2f7b13")
