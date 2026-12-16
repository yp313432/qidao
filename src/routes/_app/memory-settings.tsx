import { createFileRoute } from "@tanstack/react-router";
import { MemoryView } from "@/components/views/memory-view";

export const Route = createFileRoute("/_app/memory-settings")({
  component: () => <MemoryView page="recall" />,
});
