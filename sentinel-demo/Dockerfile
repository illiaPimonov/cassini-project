# syntax=docker/dockerfile:1
# One-shot Sentinel-2 snow change demo. Build contexts (see docker-compose.yml):
#   .          this directory (sentinel_demo package)
#   client     cassini-client checkout (unchanged upstream decoder used by the collector)
#   collector  ../collector (the same collector package as the collector service)
#   analyzer   external acoustic analyzer checkout (only its features module, hash-checked)
#   contracts  ../contracts (the mock_v2 fixture)
FROM python:3.12-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 CASSINI_CLIENT_DIR=/app/client SENSOR_ANALYSIS_DIR=/app/analyzer
COPY --from=client requirements.txt client/requirements.txt
RUN pip install --no-cache-dir -r client/requirements.txt
# The rasterio wheel bundles GDAL but links against the system libexpat.
RUN apt-get update && apt-get install -y --no-install-recommends libexpat1 && rm -rf /var/lib/apt/lists/*
COPY requirements.txt sentinel-requirements.txt
RUN pip install --no-cache-dir -r sentinel-requirements.txt && python -c "import rasterio, shapely, numpy"
COPY --from=client *.py *.json client/
COPY --from=collector cassini_collector cassini_collector
COPY --from=analyzer src/*/processing/features.py analyzer/src/external/processing/features.py
RUN python -m cassini_collector.analysis --check
COPY --from=contracts fixtures/mock_v2.json contracts/fixtures/mock_v2.json
COPY sentinel_demo sentinel_demo
ENV SENTINEL_DATA_DIR=/data/sentinel2 SENTINEL_FIXTURE=/app/contracts/fixtures/mock_v2.json
RUN useradd --uid 10001 demo
USER demo
ENTRYPOINT ["python", "-m", "sentinel_demo"]
CMD ["run"]
