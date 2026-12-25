import { useMutation, useQueryClient } from "@tanstack/react-query";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { render } from "@/test/locale";
import { useCheckinDrafts } from "./checkins/drafts";
import { AccountScope } from "./providers";

const session = vi.hoisted(() => ({ userId: undefined as string | undefined }));
vi.mock("@/lib/session-client", () => ({
  SessionProvider: ({ children }: { children: React.ReactNode }) => children,
  useSession: () => ({
    data: session.userId ? { user: { id: session.userId } } : null,
  }),
}));

const stored = new Map<string, string>();
beforeEach(() => {
  session.userId = undefined;
  stored.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("AccountScope", () => {
  it("remembers the last account on any page, also after signing out", () => {
    const show = (userId?: string) => {
      session.userId = userId;
      return <AccountScope>page</AccountScope>;
    };
    const view = render(show("ana"));
    view.rerender(show("bea"));
    view.rerender(show());
    expect(stored.get("last-account")).toBe("bea");
  });

  it("starts over when the first known account is not the last one here", () => {
    // The session request of this tab failed while Ana was signed in.
    stored.set("last-account", "ana");
    let client: ReturnType<typeof useQueryClient> | undefined;
    const Probe = () => {
      client = useQueryClient();
      return null;
    };
    const view = render(<AccountScope><Probe /></AccountScope>);
    const first = client;
    // Another tab records Bea before this one hears of her.
    stored.set("last-account", "bea");
    session.userId = "bea";
    view.rerender(<AccountScope><Probe /></AccountScope>);
    expect(client).not.toBe(first);
  });

  it("starts with an empty cache only when another account signs in", () => {
    let client: ReturnType<typeof useQueryClient> | undefined;
    const Probe = () => {
      client = useQueryClient();
      return null;
    };
    const view = render(<AccountScope><Probe /></AccountScope>);
    const as = (userId: string | undefined) => {
      session.userId = userId;
      view.rerender(<AccountScope><Probe /></AccountScope>);
      return client;
    };
    const first = client;
    expect(as("ana")).toBe(first);
    expect(as(undefined)).toBe(first);
    expect(as("ana")).toBe(first);
    as(undefined);
    expect(as("bea")).not.toBe(first);
  });
});

it("gives what one person typed in a check-in to nobody else", async () => {
  const Probe = () => {
    const { days, typeDay } = useCheckinDrafts();
    return (
      <button onClick={() => typeDay("2027-02-03", "2027-02-03", () => ({ steps: "9000" }))}>
        {JSON.stringify(days)}
      </button>
    );
  };
  const as = (userId?: string) => {
    session.userId = userId;
    return <AccountScope><Probe /></AccountScope>;
  };
  const typed = '{"2027-02-03":{"steps":"9000"}}';
  const view = render(as("ana"));
  await userEvent.click(screen.getByRole("button"));
  expect(screen.getByRole("button")).toHaveTextContent(typed);
  // A lost connection looks like signing out, and loses nothing.
  view.rerender(as());
  expect(screen.getByRole("button")).toHaveTextContent(typed);
  view.rerender(as("bea"));
  expect(screen.getByRole("button")).toHaveTextContent("{}");
});

it("does not show the own words of an error that no mutation handles", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const Save = () => {
    const { mutate } = useMutation({
      mutationFn: async () => {
        throw new Error("insert into secret");
      },
    });
    return <button onClick={() => mutate()}>Save</button>;
  };
  render(<AccountScope><Save /></AccountScope>);
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Something went wrong. Please try again.")).toBeVisible();
  expect(screen.queryByText(/secret/)).toBeNull();
  logged.mockRestore();
});
