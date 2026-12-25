import { Client } from "pg";

import { assertTestDatabaseUrl } from "./db";

/** An empty database on the test server, so that a test can give it any history. */
export function scratchDatabase(name: string) {
  const onServer = async (...statements: string[]) => {
    assertTestDatabaseUrl();
    const client = new Client({ connectionString: process.env.TEST_DATABASE_URL });
    await client.connect();
    try {
      for (const statement of statements) await client.query(statement);
    } finally {
      await client.end();
    }
  };
  const drop = `drop database if exists ${name} with (force)`;
  return {
    /** Makes it again if it is there, and answers its address. */
    create: async () => {
      await onServer(drop, `create database ${name}`);
      const address = new URL(process.env.TEST_DATABASE_URL!);
      address.pathname = name;
      return address.href;
    },
    drop: () => onServer(drop),
    onServer,
  };
}
