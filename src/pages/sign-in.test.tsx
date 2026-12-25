import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/toast";
import { signIn } from "@/lib/session-client";
import { Marked, Portuguese, untranslatedText } from "@/test/locale";
import { renderWithRouter } from "@/test/router";
import SignInPage from "./sign-in";

const auth = vi.hoisted(() => ({ session: {} as { status: string } }));
vi.mock("@/lib/session-client", () => ({ signIn: vi.fn(), useSession: () => auth.session }));
beforeEach(() => {
  vi.clearAllMocks();
  auth.session = { status: "unauthenticated" };
});

it("says what to do, and starts again from Home", async () => {
  vi.mocked(signIn).mockResolvedValue(true);
  await renderWithRouter(<SignInPage />);
  expect(screen.getByText(/Open the invite link again/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Sign in with Google" }));
  expect(signIn).toHaveBeenCalledExactlyOnceWith("/");
});

it("says so when the sign-in could not start", async () => {
  vi.mocked(signIn).mockResolvedValue(false);
  await renderWithRouter(<><SignInPage /><Toaster /></>, { wrapper: Portuguese });
  await userEvent.click(screen.getByRole("button", { name: "Iniciar sessão com o Google" }));
  expect(await screen.findByText(/^Não foi possível iniciar sessão/)).toBeVisible();
});

it("leads into the app when signed in after all", async () => {
  auth.session = { status: "authenticated" };
  await renderWithRouter(<SignInPage />);
  expect(screen.getByRole("link", { name: "Open the app" })).toHaveAttribute("href", "/");
  expect(screen.queryByRole("button")).toBeNull();
});

it("has no text outside the messages", async () => {
  await renderWithRouter(<SignInPage />, { wrapper: Marked });
  expect(untranslatedText(["English", "Português"])).toEqual([]);
});
