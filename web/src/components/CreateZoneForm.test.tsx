import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CreateZoneForm } from "./CreateZoneForm";
import { ApiError, createZone } from "@/lib/api";
import { feature } from "@/test/fixtures";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  createZone: vi.fn(),
}));

const createMock = vi.mocked(createZone);
beforeEach(() => {
  createMock.mockReset();
});

async function fill(user: ReturnType<typeof userEvent.setup>) {
  await user.selectOptions(screen.getByLabelText("Kind"), "water");
  await user.clear(screen.getByLabelText("Observed at (UTC)"));
  await user.type(screen.getByLabelText("Observed at (UTC)"), "2026-03-01T10:30");
  await user.type(screen.getByLabelText("Hypothesis"), "Flooded meadow");
}

describe("CreateZoneForm", () => {
  it("shows the drawn rectangle and creates the zone with a UTC timestamp", async () => {
    const created = feature("new");
    createMock.mockResolvedValue(created);
    const onCreated = vi.fn();
    const user = userEvent.setup();
    render(<CreateZoneForm bbox={[30, 50, 31.5, 51]} onCreated={onCreated} onCancel={vi.fn()} />);

    expect(screen.getByText("W 30, S 50, E 31.5, N 51")).toBeInTheDocument();
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Create zone" }));

    expect(createMock).toHaveBeenCalledWith({
      bbox: [30, 50, 31.5, 51],
      kind: "water",
      observedAt: "2026-03-01T10:30:00Z",
      hypothesis: "Flooded meadow",
    });
    expect(onCreated).toHaveBeenCalledWith(created);
  });

  it("requires a hypothesis before sending", async () => {
    const user = userEvent.setup();
    render(<CreateZoneForm bbox={[30, 50, 31, 51]} onCreated={vi.fn()} onCancel={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Create zone" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Hypothesis is required.");
    expect(createMock).not.toHaveBeenCalled();
  });

  it("shows server errors", async () => {
    createMock.mockImplementation(() => Promise.reject(new ApiError(400, "bbox must have west < east and south < north.")));
    const onCreated = vi.fn();
    const user = userEvent.setup();
    render(<CreateZoneForm bbox={[30, 50, 31, 51]} onCreated={onCreated} onCancel={vi.fn()} />);

    await fill(user);
    await user.click(screen.getByRole("button", { name: "Create zone" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not save: bbox must have west < east and south < north.");
    expect(onCreated).not.toHaveBeenCalled();
  });

  it("can be cancelled", async () => {
    const onCancel = vi.fn();
    const user = userEvent.setup();
    render(<CreateZoneForm bbox={[30, 50, 31, 51]} onCreated={vi.fn()} onCancel={onCancel} />);

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onCancel).toHaveBeenCalled();
  });
});
