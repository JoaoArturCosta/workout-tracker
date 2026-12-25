import { onlineManager } from "@tanstack/react-query";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { deleteOfflineDb } from "@/lib/offline-workouts/db";
import { complete, DEVICE_A, serverWorkout } from "@/lib/offline-workouts/fixtures";
import { acknowledge, adoptServer, beginAttempt, enqueue } from "@/lib/offline-workouts/store";
import { leaveDeletedAccount } from "@/lib/session-client";
import { refuse, renderWithApi, type Handlers } from "@/test/api";
import { Marked, Portuguese, untranslatedText } from "@/test/locale";
import DeleteAccountPage from "./delete-account";

const auth = vi.hoisted(() => ({ session: {} as object }));
vi.mock("@/lib/session-client", () => ({
  signIn: vi.fn(),
  leaveDeletedAccount: vi.fn(async () => {}),
  useSession: () => auth.session,
}));

/** A workout on this device with a change that waits to be sent. */
const leaveUnsent = async (n: number, userId = "me") => {
  const id = `dddddddd-0000-4000-8000-00000000000${n}`;
  await adoptServer(serverWorkout({ id, userId }));
  await enqueue(id, DEVICE_A, complete(1));
  return id;
};

beforeEach(async () => {
  await deleteOfflineDb();
  vi.clearAllMocks();
  auth.session = { status: "authenticated", data: { user: { id: "me", name: "Vera" } } };
});

const ok = { "account.delete": () => ({ ok: true }) };
const ask = async (handlers: Handlers = ok) => {
  const user = userEvent.setup();
  const view = renderWithApi(<DeleteAccountPage />, handlers);
  await user.click(screen.getByRole("button", { name: "Delete my account" }));
  const confirm = await screen.findByRole("button", { name: "Delete account" });
  const field = screen.getByLabelText("Type DELETE to confirm");
  return { ...view, user, confirm, field };
};

describe("the page", () => {
  it.each([
    ["what a coach wrote, without saying everything", /what your coach wrote about you in the app's coaching records/i],
    ["that a coach's own text stays", /a label or a template title of their own/],
    ["that a backup keeps a copy", /backups of the database, for as long as the hosting provider keeps them/],
    ["that a device that signed out before keeps the workouts", /stored workouts on a device where you signed out before/],
    ["when the other devices do it", /do the same the next time you open the app there/],
    ["that the id of the account stays", /random number of your account/],
  ])("says %s", (_, sentence) => {
    renderWithApi(<DeleteAccountPage />, {});
    expect(screen.getByText(sentence)).toBeVisible();
    expect(document.body).not.toHaveTextContent(/everything your coach/i);
  });

  it("asks someone who is signed out to sign in", () => {
    auth.session = { status: "unauthenticated", reason: "signed-out", data: null };
    renderWithApi(<DeleteAccountPage />, {});
    expect(screen.getByText("Sign in to delete your account.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Delete my account" })).toBeNull();
  });
});

describe("deleting", () => {
  it("needs the word, and then leaves", async () => {
    const { user, confirm, field, request } = await ask();
    expect(confirm).toBeDisabled();
    await user.type(field, "delet{Enter}");
    expect(confirm).toBeDisabled();
    expect(request).not.toHaveBeenCalled();
    // A phone's keyboard adds a space and starts with a capital.
    await user.type(field, "e ");
    expect(confirm).toBeEnabled();
    await user.click(confirm);
    await waitFor(() => expect(leaveDeletedAccount).toHaveBeenCalledOnce());
    expect(request.mock.calls).toEqual([["account.delete", undefined]]);
    // Until the page goes away, nothing can be pressed twice.
    expect(screen.getByRole("button", { name: "Deleting…" })).toBeDisabled();
  });

  it.each([
    [1, "1 workout on this device has changes that were never sent. They are deleted too."],
    [2, "2 workouts on this device have changes that were never sent. They are deleted too."],
  ])("says that %i of this person's workouts were never sent", async (count, sentence) => {
    for (let n = 1; n <= count; n += 1) await leaveUnsent(n);
    await leaveUnsent(8, "someone else");
    await ask();
    expect(await screen.findByText(sentence)).toBeVisible();
  });

  it("says it in Portuguese too", async () => {
    await leaveUnsent(1);
    renderWithApi(<DeleteAccountPage />, ok, { wrapper: Portuguese });
    await userEvent.click(screen.getByRole("button", { name: "Apagar a minha conta" }));
    expect(
      await screen.findByText(
        "1 treino neste dispositivo tem alterações que nunca foram enviadas. Também são apagadas."
      )
    ).toBeVisible();
  });

  it("says nothing of it when everything was sent", async () => {
    await acknowledge((await beginAttempt(await leaveUnsent(1), "me"))!, 1);
    await ask();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.queryByText(/never sent\. They/)).toBeNull();
  });

  it("deletes nothing when the question is closed, and forgets the word", async () => {
    const { user, field, request } = await ask();
    await user.type(field, "DELETE");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(request).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Delete my account" }));
    expect(await screen.findByLabelText("Type DELETE to confirm")).toHaveValue("");
  });

  it.each([
    ["a coach with clients", () => refuse(409, "COACH_HAS_CLIENTS"), "This account has clients, or former clients who still have an account, so you cannot delete it yourself. Ask whoever runs the app to remove it."],
    ["a busy server", () => refuse(503, "WRITE_BUSY"), /nothing was changed/],
    ["no connection", () => { throw new Error("down"); }, /Can't reach the server/],
  ])("stays and says why with %s", async (_, answer, sentence) => {
    const { user, confirm, field } = await ask({ "account.delete": answer });
    await user.type(field, "DELETE");
    await user.click(confirm);
    // Once: in the question, and not as a toast too.
    expect(await screen.findByText(sentence)).toHaveAttribute("role", "alert");
    expect(leaveDeletedAccount).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Delete account" })).toBeEnabled();
  });

  it("fails at once without a connection, and never runs later", async () => {
    let online = false;
    onlineManager.setOnline(false);
    try {
      const answer = () => {
        if (!online) throw new Error("down");
        return { ok: true };
      };
      const { user, confirm, field, request } = await ask({ "account.delete": answer });
      await user.type(field, "DELETE");
      await user.click(confirm);
      expect(await screen.findByText(/Can't reach the server/)).toBeVisible();
      online = true;
      await act(async () => onlineManager.setOnline(true));
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(request).toHaveBeenCalledOnce();
      expect(leaveDeletedAccount).not.toHaveBeenCalled();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it("asks for the Portuguese word in Portuguese", async () => {
    const user = userEvent.setup();
    const { request } = renderWithApi(<DeleteAccountPage />, ok, { wrapper: Portuguese });
    await user.click(screen.getByRole("button", { name: "Apagar a minha conta" }));
    const field = await screen.findByLabelText("Escreve APAGAR para confirmar");
    await user.type(field, "DELETE");
    expect(screen.getByRole("button", { name: "Apagar conta" })).toBeDisabled();
    await user.clear(field);
    await user.type(field, "apagar{Enter}");
    await waitFor(() => expect(request).toHaveBeenCalledOnce());
  });
});

it("has no text outside the messages", async () => {
  await leaveUnsent(1);
  const user = userEvent.setup();
  renderWithApi(
    <DeleteAccountPage />,
    { "account.delete": () => refuse(409, "COACH_HAS_CLIENTS") },
    { wrapper: Marked }
  );
  await user.click(screen.getByRole("button", { name: "⟦Delete my account⟧" }));
  await screen.findByText(/never sent\. They/);
  expect(untranslatedText()).toEqual([]);
});
