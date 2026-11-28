import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ZoneFilters } from "./ZoneFilters";

describe("ZoneFilters", () => {
  it("reports status and sort changes", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(<ZoneFilters status="" sort="newest" onChange={onChange} />);

    await user.selectOptions(screen.getByLabelText("Status"), "confirmed");
    expect(onChange).toHaveBeenLastCalledWith({ status: "confirmed", sort: "newest" });

    rerender(<ZoneFilters status="confirmed" sort="newest" onChange={onChange} />);
    await user.selectOptions(screen.getByLabelText("Sort"), "oldest");
    expect(onChange).toHaveBeenLastCalledWith({ status: "confirmed", sort: "oldest" });
  });

  it("offers all statuses and both sort orders", () => {
    render(<ZoneFilters status="" sort="newest" onChange={vi.fn()} />);

    const statuses = Array.from((screen.getByLabelText("Status") as HTMLSelectElement).options).map((o) => o.value);
    expect(statuses).toEqual(["", "pending", "confirmed", "rejected", "inconclusive"]);
    const sorts = Array.from((screen.getByLabelText("Sort") as HTMLSelectElement).options).map((o) => o.value);
    expect(sorts).toEqual(["newest", "oldest"]);
  });
});
