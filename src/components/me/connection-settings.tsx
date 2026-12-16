import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { KRow } from "@/components/ui-kit";
import { UpstreamDiagnostics } from "./upstream-diagnostics";
import { UpstreamNetworkSettings } from "./upstream-network-settings";
import { UpstreamSettingsSheet } from "./upstream-settings-sheet";

export function ConnectionSettings() {
  const [openChan, setOpenChan] = useState<"network" | "diagnostics" | "">("");
  return (
    <>
      <KRow
        title="网络环境"
        trailing={<ChevronRight className="k-chev" aria-hidden="true" />}
        onClick={() => setOpenChan("network")}
      />
      <KRow
        title="中转站质量检测"
        trailing={<ChevronRight className="k-chev" aria-hidden="true" />}
        onClick={() => setOpenChan("diagnostics")}
      />
      {openChan === "diagnostics" && <UpstreamDiagnostics onClose={() => setOpenChan("")} />}
      {openChan === "network" && (
        <UpstreamSettingsSheet title="网络环境" onClose={() => setOpenChan("")}>
          <UpstreamNetworkSettings />
        </UpstreamSettingsSheet>
      )}
    </>
  );
}
