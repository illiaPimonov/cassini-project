import { render, screen } from "@testing-library/react";
import { ZoneProvenance } from "./ZoneProvenance";
import type { ZoneProvenanceInfo } from "@/lib/types";

const real: ZoneProvenanceInfo = {
  scenario: "krkonose-snow-demo",
  source: "earth-search",
  sceneIds: ["S2A_T33UWS_20250322T100138_L2A", "S2B_T33UWS_20250427T101242_L2A"],
  dates: ["2025-03-22T10:06:47.602000Z", "2025-04-27T10:16:33.123000Z"],
  bbox: [15.68, 50.71, 15.78, 50.76],
  crs: "EPSG:32633",
  method: "snow: SCL=11 or NDSI>0.4",
  synthetic: false,
  algorithmVersion: 1,
  attribution: "Contains modified Copernicus Sentinel data 2025",
};

describe("ZoneProvenance", () => {
  it("shows source, scenes, dates, method and the Copernicus attribution", () => {
    render(<ZoneProvenance provenance={real} />);
    const section = screen.getByRole("region", { name: "Image provenance" });

    expect(section).toHaveTextContent("earth-search");
    expect(section).toHaveTextContent("S2A_T33UWS_20250322T100138_L2A");
    expect(section).toHaveTextContent("S2B_T33UWS_20250427T101242_L2A");
    expect(section).toHaveTextContent("2025-03-22");
    expect(section).toHaveTextContent("2025-04-27");
    expect(section).toHaveTextContent("EPSG:32633");
    expect(section).toHaveTextContent("NDSI>0.4");
    expect(screen.getByTestId("copernicus-attribution")).toHaveTextContent("Contains modified Copernicus Sentinel data 2025");
    expect(section).not.toHaveTextContent("Симулированное изменение");
  });

  it("labels a synthetic change as simulated", () => {
    render(<ZoneProvenance provenance={{ ...real, synthetic: true, source: "synthetic" }} />);

    expect(screen.getByTestId("simulation-note")).toHaveTextContent("Симулированное изменение на снимке Copernicus Sentinel-2");
  });

  it("falls back to the attribution with the year of the last scene", () => {
    render(<ZoneProvenance provenance={{ ...real, attribution: undefined }} />);

    expect(screen.getByTestId("copernicus-attribution")).toHaveTextContent("Contains modified Copernicus Sentinel data 2025");
  });
});
