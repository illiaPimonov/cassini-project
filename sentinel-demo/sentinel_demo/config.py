"""Fixed settings of the Krkonose snow change demo."""
import uuid

SCENARIO = "krkonose-snow-demo"
ALGORITHM_VERSION = 1

# Civil demonstration area on the Krkonose ridge (Snezka / Lucni bouda), WGS84 west, south, east, north.
AOI_BBOX = (15.68, 50.71, 15.78, 50.76)
CRS = "EPSG:32633"
RESOLUTION_M = 20
MIN_AREA_M2 = 20_000  # 50 pixels at 20 m

STAC_URL = "https://earth-search.aws.element84.com/v1"
STAC_COLLECTION = "sentinel-2-c1-l2a"
# Pinned pair (tile 33UWS): snow on 2025-03-22, mostly melted on 2025-04-27; both nearly cloud free.
DEFAULT_BEFORE = "S2A_T33UWS_20250322T100138_L2A"
DEFAULT_AFTER = "S2B_T33UWS_20250427T101242_L2A"
# STAC asset key -> file name; reflectance scale/offset come from each asset's raster:bands.
BANDS = {"green": "green.tif", "swir16": "swir16.tif", "scl": "scl.tif"}

# The zone found on the imagery is an incident; acoustic sensors are dispatched to it (scenario text only).
INCIDENT_PREFIX = "Incident"
NOTE = ("Training scenario. Snow cover change detected on Copernicus Sentinel-2 imagery; "
        "acoustic sensors dispatched to the zone.")
HYPOTHESIS_REAL = "Snow cover change detected on Copernicus Sentinel-2 imagery"
HYPOTHESIS_SIMULATED = "Simulated change on Copernicus Sentinel-2 imagery"

# Namespace of the deterministic UUIDv5 ids of this demo.
NAMESPACE = uuid.UUID("6f1c2a52-3b0e-5d7c-9a41-0c5e8d2f7b13")
