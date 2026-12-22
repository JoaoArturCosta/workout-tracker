import { useQueryClient } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { AccountScope } from "./providers";

const session = vi.hoisted(() => ({ userId: undefined as string | undefined }));
vi.mock("next-auth/react", () => ({
  SessionProvider: ({ children }: { children: React.ReactNode }) => children,
  useSession: () => ({
    data: session.userId ? { user: { id: session.userId } } : null,
  }),
}));

describe("AccountScope", () => {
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
