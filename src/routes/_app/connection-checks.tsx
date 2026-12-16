import { createFileRoute } from "@tanstack/react-router";
import { MePage } from "@/components/me/me-page";

export const Route = createFileRoute("/_app/connection-checks")({
  component: () => <MePage tab="connection" title="环境和检测" />,
});
