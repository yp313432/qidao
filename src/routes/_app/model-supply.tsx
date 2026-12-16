import { createFileRoute } from "@tanstack/react-router";
import { MePage } from "@/components/me/me-page";

export const Route = createFileRoute("/_app/model-supply")({
  component: () => <MePage tab="supply" title="模型供应" />,
});
