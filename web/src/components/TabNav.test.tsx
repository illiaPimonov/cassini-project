import { render, screen } from "@testing-library/react";
import { TabNav } from "./TabNav";

let pathname = "/";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

describe("TabNav", () => {
  it("has the Map and Incidents tabs", () => {
    render(<TabNav />);

    expect(screen.getByRole("link", { name: "Map" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Incidents" })).toHaveAttribute("href", "/incidents");
    expect(screen.queryByRole("link", { name: "Events" })).not.toBeInTheDocument();
  });

  it("marks Incidents as current on an incident page", () => {
    pathname = "/incidents/e1";
    render(<TabNav />);

    expect(screen.getByRole("link", { name: "Incidents" })).toHaveAttribute("aria-current", "page");
  });
});
