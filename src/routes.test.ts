import { expect, it } from "vitest";

import tree from "./routeTree.gen.ts?raw";

const pages = import.meta.glob<{ Route: { options: Record<string, unknown> } }>(
  ["./routes/coach/**/*.tsx", "./routes/feedback.tsx"],
  { eager: true }
);

/** The document that the service worker keeps was made for another page. */
it("no page about coaching is rendered or read on the server, so it opens offline", () => {
  expect(Object.keys(pages)).toContain("./routes/coach/clients/index.tsx");
  for (const [file, { Route }] of Object.entries(pages)) {
    expect(Route.options, file).toMatchObject({ ssr: false });
    expect(Route.options, file).not.toHaveProperty("loader");
    expect(Route.options, file).not.toHaveProperty("beforeLoad");
  }
});

/** A layout without an outlet would show the list in place of every client. */
it("no page about coaching is a layout around another", () => {
  const routes = tree.match(/\.update\(\{\s+id: '\/(?:coach|feedback)[^}]*/g) ?? [];
  expect(routes).toHaveLength(Object.keys(pages).length);
  for (const route of routes) {
    expect(route).toContain("getParentRoute: () => rootRouteImport");
  }
});
