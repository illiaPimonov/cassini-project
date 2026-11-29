import { render, screen, within } from "@testing-library/react";
import { ScenePreviews } from "./ScenePreviews";
import type { ZoneProvenanceInfo } from "@/lib/types";

const simulated: ZoneProvenanceInfo = {
  scenario: "crimea-demo",
  source: "earth-search",
  sceneIds: ["S2C_T36TWQ_20250922T083737_L2A", "S2C_T36TWQ_20250922T083737_L2A_SIMULATED"],
  dates: ["2025-09-22T08:48:04.355000Z", "2025-09-22T08:48:04.355000Z"],
  synthetic: true,
  sourceSceneId: "S2C_T36TWQ_20250922T083737_L2A",
  attribution: "Contains modified Copernicus Sentinel data 2025",
  previews: { before: "/demo/sentinel2/crimea-01/before.png", after: "/demo/sentinel2/crimea-01/after.png" },
};

describe("ScenePreviews", () => {
  it("shows the before and after images with the scene, the simulation label and the attribution", () => {
    render(<ScenePreviews provenance={simulated} />);

    const section = screen.getByRole("region", { name: "Before and after" });
    const before = within(section).getByRole("img", { name: /^Before/ });
    const after = within(section).getByRole("img", { name: /^After/ });
    expect(before).toHaveAttribute("src", "/demo/sentinel2/crimea-01/before.png");
    expect(after).toHaveAttribute("src", "/demo/sentinel2/crimea-01/after.png");
    expect(before).toHaveAccessibleName("Before: Copernicus Sentinel-2 S2C_T36TWQ_20250922T083737_L2A, 2025-09-22");
    expect(after).toHaveAccessibleName("After: simulated change on the same frame");
    expect(section).toHaveTextContent("Simulated change on Copernicus Sentinel-2 imagery");
    expect(within(section).getByTestId("preview-attribution")).toHaveTextContent("Contains modified Copernicus Sentinel data 2025");
  });

  it("renders nothing without previews", () => {
    const { container } = render(<ScenePreviews provenance={{ ...simulated, previews: undefined }} />);

    expect(container).toBeEmptyDOMElement();
  });
});
