import { vi } from "vitest";

/** Every read and write of this device's storage fails, until restored. */
export function breakStorage() {
  const { transaction } = IDBDatabase.prototype;
  return vi
    .spyOn(IDBDatabase.prototype, "transaction")
    .mockImplementation(function (this: IDBDatabase, stores, mode) {
      // fake-indexeddb also creates the database through here.
      if (mode !== "readwrite") return transaction.call(this, stores, mode);
      this.close();
      throw new DOMException("Disk full", "QuotaExceededError");
    });
}
