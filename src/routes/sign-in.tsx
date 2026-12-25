import { createFileRoute } from "@tanstack/react-router";

import SignInPage from "@/pages/sign-in";

export const Route = createFileRoute("/sign-in")({ ssr: false, component: SignInPage });
