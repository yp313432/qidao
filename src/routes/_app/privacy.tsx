import { createFileRoute } from "@tanstack/react-router";
import { MePage } from "@/components/views/me-sections";

export const Route = createFileRoute("/_app/privacy")({
  component: () => (
    <MePage
      tab="privacy"
      title="隐私与数据"
      subtitle="定位、备份与本地存储"
    />
  ),
});
