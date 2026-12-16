import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { Section } from "./me-widgets";
import { UpstreamDiagnostics } from "./upstream-diagnostics";
import { UpstreamNetworkSettings } from "./upstream-network-settings";
import { UpstreamSettingsSheet } from "./upstream-settings-sheet";

export function ConnectionSettings() {
  const [openChan, setOpenChan] = useState<"network" | "diagnostics" | "">("");
  return (
    <>
      <Section title="网络">
        <button
          type="button"
          className="k-row flex w-full justify-between"
          onClick={() => setOpenChan("network")}
        >
          网络环境
          <ChevronRight className="size-4" />
        </button>
        <button
          type="button"
          className="k-row flex w-full justify-between"
          onClick={() => setOpenChan("diagnostics")}
        >
          中转站质量检测
          <ChevronRight className="size-4" />
        </button>
      </Section>
      {openChan === "diagnostics" && <UpstreamDiagnostics onClose={() => setOpenChan("")} />}
      {openChan === "network" && (
        <UpstreamSettingsSheet title="网络环境" onClose={() => setOpenChan("")}>
          <UpstreamNetworkSettings />
        </UpstreamSettingsSheet>
      )}
    </>
  );
}
