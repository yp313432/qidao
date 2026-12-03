import { createFileRoute } from "@tanstack/react-router";
import { TOOL_TABS, type ToolTab } from "@/lib/tool-sections";
import { ToolsView } from "@/components/views/tools-view";

export const Route = createFileRoute("/_app/tools/")({
  validateSearch: (search: Record<string, unknown>): { section?: ToolTab } => {
    const section = TOOL_TABS.find((tool) => tool.id === search.section)?.id;
    return section ? { section } : {};
  },
  component: ToolsRoute,
});

function ToolsRoute() {
  return <ToolsView section={Route.useSearch().section} />;
}
