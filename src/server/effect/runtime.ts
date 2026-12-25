import { ManagedRuntime } from "effect";

import { db, type Database } from "@/lib/db";
import { Db } from "./db";

/** The services every procedure may use. */
export type AppServices = Db;

export const makeAppRuntime = (database: Database) =>
  ManagedRuntime.make(Db.layer(database));

export type AppRuntime = ReturnType<typeof makeAppRuntime>;

/**
 * The one runtime of the server. It owns no resource, the pool included, so
 * nothing disposes it.
 */
export const appRuntime = makeAppRuntime(db);
