import { createFileRoute } from "@tanstack/react-router";
import { MePage } from "@/components/views/me-sections";

export const Route = createFileRoute("/_app/about")({
  component: () => (
    <MePage tab="about" title="设置入口" />
  ),
});
