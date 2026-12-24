import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ErrorBoundary } from "@/components/error-boundary";
import { Navigation, NavigationBar } from "@/components/navigation";
import { NotFound } from "@/components/not-found";
import { ReadStatus } from "@/components/read-status";
import { SignInRequired } from "@/components/sign-in-required";
import { ConfirmHost, useConfirm } from "@/components/ui/confirm";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { toast, Toaster } from "@/components/ui/toast";
import { Marked, render, untranslatedText } from "@/test/locale";
import { renderWithRouter } from "@/test/router";

const auth = vi.hoisted(() => ({
  session: {} as { status: string; reason?: string; data: null },
}));
vi.mock("@/lib/session-client", () => ({
  signIn: vi.fn(),
  signOut: vi.fn(),
  useSession: () => auth.session,
}));
beforeEach(() => {
  auth.session = { status: "unauthenticated", reason: "signed-out", data: null };
});

const marked = { wrapper: Marked };

describe("untranslatedText", () => {
  it("finds words outside the messages, also in labels", () => {
    render(<><p aria-label="Hidden">Loose Vera</p><NotFound /></>, marked);
    expect(untranslatedText(["Vera"])).toEqual(["Loose", "Hidden"]);
  });
});

describe("the shell has no text outside the messages", () => {
  it("in the navigation", async () => {
    await renderWithRouter(<Navigation />, marked);
    expect(screen.getByRole("link", { name: "⟦Sessions⟧" })).toBeInTheDocument();
    expect(untranslatedText(["Workout Tracker"])).toEqual([]);
  });

  it("on an unknown address", () => {
    render(<NotFound />, marked);
    expect(untranslatedText()).toEqual([]);
  });

  it("when a page fails, not even the message of the error", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const Broken = () => {
      throw new Error("Cannot read properties of undefined");
    };
    render(<ErrorBoundary><Broken /></ErrorBoundary>, marked);
    expect(screen.getByText("⟦Something went wrong⟧")).toBeVisible();
    expect(untranslatedText()).toEqual([]);
    vi.restoreAllMocks();
  });

  it.each(["signed-out", "unreachable"])("while %s", (reason) => {
    auth.session = { status: "unauthenticated", reason, data: null };
    render(<SignInRequired>{null}</SignInRequired>, marked);
    expect(untranslatedText()).toEqual([]);
  });

  it.each([
    ["offline", { fetchStatus: "paused", isError: false }],
    ["loading", { fetchStatus: "fetching", isError: false }],
    ["failed", { fetchStatus: "idle", isError: true }],
  ] as const)("for a read that is %s", (_, state) => {
    render(
      <ReadStatus what="templates" query={{ data: undefined, refetch: vi.fn(), ...state }} />,
      marked
    );
    expect(document.body).toHaveTextContent(/templates/);
    expect(untranslatedText()).toEqual([]);
  });

  it("in dialogs and toasts", async () => {
    render(
      <>
        <Toaster />
        <Dialog open><DialogContent><DialogTitle /></DialogContent></Dialog>
      </>,
      marked
    );
    toast.success("");
    expect(await screen.findByLabelText("⟦Close toast⟧")).toBeInTheDocument();
    expect(untranslatedText()).toEqual([]);
  });

  it("in a question", async () => {
    const Asker = () => {
      const confirm = useConfirm();
      return <button onClick={() => void confirm({ title: "", confirmLabel: "" })} />;
    };
    render(<><Asker /><ConfirmHost /></>, marked);
    await userEvent.click(screen.getByRole("button"));
    expect(await screen.findByText("⟦Cancel⟧")).toBeInTheDocument();
    expect(untranslatedText()).toEqual([]);
  });
});

it("says exactly what a read is missing", () => {
  const query = { data: undefined, isError: false, fetchStatus: "paused" as const, refetch: vi.fn() };
  render(<ReadStatus what="templates" query={query} />);
  expect(
    screen.getByText("You are offline. This device has no copy of your templates.")
  ).toBeVisible();
});

it("shows the bar without links or words before the language is known", async () => {
  // The server renders this one, without the messages.
  await renderWithRouter(<NavigationBar />, { wrapper: ({ children }) => children });
  expect(screen.getAllByRole("link")).toHaveLength(1);
  expect(untranslatedText(["Workout Tracker"])).toEqual([]);
});
