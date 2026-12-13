import { createFileRoute } from "@tanstack/react-router";
import { MemoryUniversePluginView } from "@/components/play/plugins/memory-universe";

export const Route = createFileRoute("/_app/play/plugins/memory")({
  component: MemoryUniversePluginView,
});
