import { createFileRoute } from "@tanstack/react-router";
import { MePage } from "@/components/views/me-sections";

export const Route = createFileRoute("/_app/notify")({
  component: () => <MePage tab="active" title="主动与通知" />,
});
