import type { ReactNode } from "react";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, type RenderOptions } from "@testing-library/react";

import { English, render } from "@/test/locale";

/** Render something that has links. */
export async function renderWithRouter(
  ui: ReactNode,
  { wrapper = English }: Pick<RenderOptions, "wrapper"> = {}
) {
  const router = createRouter({
    routeTree: createRootRoute({ component: () => ui }),
    history: createMemoryHistory(),
  });
  await act(() => router.load());
  return render(<RouterProvider router={router as never} />, { wrapper });
}
