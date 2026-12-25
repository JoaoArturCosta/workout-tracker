import { beforeEach, describe, expect, it } from "vitest";

import { deleteOfflineDb, getDeviceId, transact } from "./db";

describe("offline workout storage", () => {
  beforeEach(async () => {
    await deleteOfflineDb();
  });

  it("creates one stable device ID, even when asked twice at once", async () => {
    const [first, second] = await Promise.all([getDeviceId(), getDeviceId()]);
    expect(second).toBe(first);
    await expect(getDeviceId()).resolves.toBe(first);
  });

  it("saves nothing when a step fails", async () => {
    const id = await getDeviceId();
    await expect(
      transact(["device"], async (tx) => {
        await tx.objectStore("device").delete("device");
        throw new Error("stop");
      })
    ).rejects.toThrow("stop");
    await expect(getDeviceId()).resolves.toBe(id);
  });

  it("opens a new connection after the browser closed the old one", async () => {
    const id = await getDeviceId();
    await transact(["device"], async (tx) => tx.db.close());
    await expect(getDeviceId()).resolves.toBe(id);
  });

  it("deletes even when a late read opens the database again", async () => {
    await getDeviceId();
    const deleting = deleteOfflineDb();
    const late = getDeviceId();
    await deleting;
    await expect(late).resolves.toEqual(expect.any(String));
  });
});
