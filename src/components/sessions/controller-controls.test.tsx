import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Marked, render, untranslatedText } from "@/test/locale";
import { ControllerControls } from "./controller-controls";

const devices = [
  { deviceId: "device-1", label: "Mac · Chrome", lastSeenAt: new Date() },
  { deviceId: "device-2", label: "iPhone · Safari", lastSeenAt: new Date(Date.now() - 5 * 60_000) },
];
const props = {
  deviceId: "device-1",
  devices,
  controllerDeviceId: "device-2",
  controllerEpoch: 1,
  acknowledgedRevision: 4,
  pendingOperationCount: 0,
  onHandoff: vi.fn(),
  onReplaceLostDevice: vi.fn(),
};

describe("ControllerControls", () => {
  it("keeps device status hidden until the disclosure is opened", async () => {
    const user = userEvent.setup();

    render(<ControllerControls {...props} controllerState="ReadOnly" />);

    expect(screen.getByRole("button", { name: /device control/i })).toBeInTheDocument();
    expect(screen.queryByText("ReadOnly")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /device control/i }));

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("ReadOnly")).toBeInTheDocument();
    expect(screen.getByText("Controlled by iPhone · Safari")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Replace lost device" })).toBeInTheDocument();
  });

  it("hands off to one of the athlete's other devices", async () => {
    const user = userEvent.setup();

    const onHandoff = vi.fn();
    render(<ControllerControls {...props} onHandoff={onHandoff} controllerState="Controlling" />);
    await user.click(screen.getByRole("button", { name: /device control/i }));

    expect(screen.getByText("Opened 5 min ago")).toBeInTheDocument();
    expect(screen.queryByText("Mac · Chrome")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Hand off to iPhone · Safari" }));
    expect(onHandoff).toHaveBeenCalledWith("device-2");
  });

  it("explains how to add a device when there is no other one", () => {
    render(<ControllerControls {...props} devices={devices.slice(0, 1)} controllerState="Controlling" open />);
    expect(screen.getByText(/Open this workout on the other device/)).toBeInTheDocument();
  });

  it("says when the devices can't be loaded", () => {
    render(<ControllerControls {...props} devicesError="offline" controllerState="Controlling" open />);
    expect(screen.getByRole("alert")).toHaveTextContent("You are offline. Connect to hand off.");
    expect(screen.queryByRole("button", { name: /Hand off to/ })).not.toBeInTheDocument();
  });

  it("supports a controlled dialog without a visible trigger", () => {
    render(<ControllerControls {...props} controllerState="ReadOnly" open onOpenChange={vi.fn()} hideTrigger />);

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("ReadOnly")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /device control/i })).not.toBeInTheDocument();
  });
});

it.each([
  ["controlling", { controllerState: "Controlling" as const }],
  ["alone", { controllerState: "Controlling" as const, devices: devices.slice(0, 1) }],
  ["looking", { controllerState: "Controlling" as const, devices: undefined }],
  ["read-only", { controllerState: "ReadOnly" as const }],
])("has no text outside the messages when %s", (_name, state) => {
  const ages = [0, 5, 3 * 60].map((minutes, index) => ({
    deviceId: `other-${index}`,
    label: "Mac",
    lastSeenAt: new Date(Date.now() - minutes * 60_000),
  }));
  render(<ControllerControls {...props} devices={[...devices, ...ages]} {...state} open />, { wrapper: Marked });
  expect(untranslatedText(["iPhone · Safari", "Mac"])).toEqual([]);
});
