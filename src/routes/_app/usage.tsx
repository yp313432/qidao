import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_app/usage")({
  beforeLoad: () => {
    throw redirect({ to: "/memory", replace: true });
  },
});
