import { useEffect, useState } from "react";
import { backgroundAutonomy, backgroundAutonomyAvailable } from "@/lib/background-autonomy-bridge";
import { useCloudAutonomy } from "@/lib/cloud-autonomy";
import { CloudAutonomySetting } from "./cloud-autonomy-setting";
import { Row } from "./me-widgets";

export function BackgroundAutonomySetting() {
  const [available, setAvailable] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  const cloudEnabled = useCloudAutonomy((s) => s.connection?.enabled === true);

  useEffect(() => {
    if (!backgroundAutonomyAvailable()) return;
    let mounted = true;
    setAvailable(true);
    void backgroundAutonomy.status().then((status) => {
      if (mounted) setEnabled(status.enabled);
    }).catch(() => {
      if (mounted) setError("读取后台活动状态失败。");
    }).finally(() => {
      if (mounted) setPending(false);
    });
    return () => { mounted = false; };
  }, [cloudEnabled]);

  if (!available) return null;

  async function change(value: boolean) {
    setPending(true);
    setError("");
    try {
      await backgroundAutonomy.setEnabled({ enabled: value });
      setEnabled(value);
    } catch {
      setError(value ? "没能启用后台活动，请重试。" : "没能保存关闭状态，请重试。");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Row label="后台自主活动" hint={cloudEnabled ? "当前由云端执行。" : "切到后台后，约每两小时尝试一次。App 被系统停止时会跳过。"}
        checked={enabled && !cloudEnabled} onChange={(value) => void change(value)} disabled={pending || cloudEnabled} />
      {error && <p role="status" className="k-hint">{error}</p>}
      <CloudAutonomySetting />
    </>
  );
}
