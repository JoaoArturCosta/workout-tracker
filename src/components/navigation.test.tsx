import { screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { renderWithApi } from "@/test/api";
import { Navigation } from "./navigation";

const auth = vi.hoisted(() => ({ session: {} as Record<string, unknown> }));
vi.mock("@/lib/session-client", () => ({ signOut: vi.fn(), useSession: () => auth.session }));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));
const names = () => screen.getAllByRole("link").map(({ textContent }) => textContent);
const SOLO = ["Workout Tracker", "Templates", "Sessions", "Progress"];

beforeEach(() => {
  auth.session = { status: "authenticated", data: { user: { id: "me", name: "Rui" } } };
});

it("leads a coach to their clients", async () => {
  renderWithApi(<Navigation />, {
    "coaching.status": () => ({ coach: { displayName: "Rui" }, relationship: null }),
  });
  expect(await screen.findByRole("link", { name: "Clients" })).toHaveAttribute("href", "/coach");
  expect(names()).toEqual([...SOLO, "Clients"]);
});

it.each([
  ["trains alone", () => ({ coach: null, relationship: null })],
  ["could not be asked about", () => Promise.reject(new Error("down"))],
])("shows nothing new to someone who %s", async (_name, status) => {
  const { request } = renderWithApi(<Navigation />, { "coaching.status": status });
  await waitFor(() => expect(request).toHaveBeenCalledWith("coaching.status", undefined));
  await new Promise((done) => setTimeout(done, 20));
  expect(names()).toEqual(SOLO);
});

it("asks nothing while signed out", () => {
  auth.session = { status: "unauthenticated", reason: "signed-out", data: null };
  const { request } = renderWithApi(<Navigation />, {});
  expect(names()).toEqual(SOLO);
  expect(request).not.toHaveBeenCalled();
});
