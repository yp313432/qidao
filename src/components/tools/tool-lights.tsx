import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";

import { TOOL_TABS, type ToolTab } from "@/lib/tool-sections";

export function ToolLights({ onOpen }: { onOpen: (id: ToolTab) => void }) {
  const [selection, setSelection] = useState<{ id: ToolTab; version: number; replay: boolean } | null>(null);
  const selected = TOOL_TABS.find((tool) => tool.id === selection?.id);

  function light(id: ToolTab, replay = false) {
    setSelection((previous) => ({ id, version: (previous?.version ?? 0) + 1, replay }));
  }

  return (
    <div className="solid-tool-lights">
      <PageHeader title="Tools" right={
        <button type="button" className="solid-tool-control" onClick={() => light(selection?.id ?? "http", true)}>
          <RotateCcw size={14} aria-hidden="true" />重播灯带
        </button>
      } />
      <div className="solid-tool-scroll">
        <div className="solid-tool-ceiling" role="group" aria-label="工具入口">
          <div className="solid-tool-ceiling-art" aria-hidden="true" />
          {TOOL_TABS.map((tool) => (
            <div data-star={tool.id} key={tool.id}>
              <button
                type="button"
                className="solid-tool-fixture"
                aria-pressed={selection?.id === tool.id}
                onClick={() => light(tool.id)}
              >
                {tool.label}
              </button>
              {selection?.id === tool.id && <div key={selection.version} className="solid-tool-glow" data-motion-replay={selection.replay ? "" : undefined} aria-hidden="true" />}
            </div>
          ))}
        </div>
      </div>
      {selected && (
        <div className="solid-tool-open">
          <button type="button" className="solid-tool-control" onClick={() => onOpen(selected.id)}>
            打开 {selected.label}
          </button>
        </div>
      )}
    </div>
  );
}
