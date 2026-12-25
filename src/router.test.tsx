import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  createRootRoute,
  createRoute,
  lazyRouteComponent,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CheckinDrafts, useCheckinDrafts } from "@/components/checkins/drafts";

const { tree, loadProgress } = vi.hoisted(() => ({
  tree: {} as { routeTree: unknown },
  loadProgress: vi.fn(),
}));
vi.mock("./routeTree.gen", () => tree);

function Typing() {
  const drafts = useCheckinDrafts();
  const day = "2027-02-03";
  const set = (value?: string) =>
    drafts.typeDay(day, day, () => (value === undefined ? {} : { steps: value }));
  const setWeek = (value?: string) =>
    drafts.typeWeek("the relationship", day, null, () => (value === undefined ? {} : { summary: value }));
  return (
    <>
      <button onClick={() => set("9000")}>type a day</button>
      <button onClick={() => set()}>clear the day</button>
      <button onClick={() => setWeek("Boa semana")}>type a week</button>
      <button onClick={() => setWeek()}>clear the week</button>
      <Outlet />
    </>
  );
}

const user = userEvent.setup();
const press = (name: string) => user.click(screen.getByRole("button", { name }));

describe("the router", () => {
  const reloads = vi.fn();
  let markAppReplaced: typeof import("@/lib/app-update").markAppReplaced;

  beforeEach(() => {
    reloads.mockReset();
    loadProgress.mockReset().mockResolvedValue({ default: () => <p>Progress</p> });
    vi.spyOn(window.location, "assign").mockImplementation((url) => reloads(String(url)));
    window.history.replaceState(null, "", "/");
  });
  afterEach(() => vi.restoreAllMocks());

  const start = async () => {
    const root = createRootRoute({
      component: () => <CheckinDrafts><Typing /></CheckinDrafts>,
    });
    const page = (path: string, text: string) =>
      createRoute({ getParentRoute: () => root, path, component: () => <p>{text}</p> });
    tree.routeTree = root.addChildren([
      page("/", "Home"),
      page("/check-in", "Check-in"),
      page("/coach/clients/$clientId/weeks/$weekStart", "Review"),
      createRoute({
        getParentRoute: () => root,
        path: "/progress",
        component: lazyRouteComponent(loadProgress),
      }),
    ]);
    ({ markAppReplaced } = await import("@/lib/app-update"));
    const { getRouter } = await import("./router");
    const router = getRouter();
    render(<RouterProvider router={router} />);
    await screen.findByText("Home");
    return (to: string) => act(() => router.navigate({ to }));
  };

  it("loads a new version at the next page, but not while a check-in is not saved", async () => {
    const go = await start();
    await go("/check-in");
    expect(reloads).not.toHaveBeenCalled();
    markAppReplaced();
    for (const form of ["day", "week"]) {
      await press(`type a ${form}`);
      await go("/");
      await go("/check-in");
      expect(reloads).not.toHaveBeenCalled();
      await press(`clear the ${form}`);
    }
    await go("/");
    expect(reloads).toHaveBeenCalledExactlyOnceWith("/");
  });

  it.each([
    ["the check-in", "/check-in"],
    ["the review of a week", "/coach/clients/c-ines/weeks/2027-01-25"],
  ])("loads the other pages with %s, because a new version removes them", async (_, path) => {
    const go = await start();
    expect(loadProgress).not.toHaveBeenCalled();
    await go(path);
    await waitFor(() => expect(loadProgress).toHaveBeenCalledOnce());
  });
});
