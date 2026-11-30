import { createFileRoute } from "@tanstack/react-router";
import { MePage } from "@/components/views/me-sections";

export const Route = createFileRoute("/_app/space")({
  component: () => (
    <MePage
      tab="space"
      title="外观"
      subtitle="材质、气泡、字体与背景"
    />
  ),
});
