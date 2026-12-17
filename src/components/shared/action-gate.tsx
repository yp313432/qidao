import { confirmPhoneAction, hasScreenControl, phonePageReceipt, screenControl } from "@/lib/screen-control";
import { KButton } from "@/components/ui-kit";
import { redactError } from "@/lib/chat-errors";
import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { permissionDef } from "@/lib/permissions";
import type { PermissionMode } from "@/lib/types";
import { runAction } from "@/lib/actions";
import { runGuarded } from "@/lib/gate-run";
import { useApp } from "@/lib/store";
import { materialOf } from "@/lib/material";
import { useDismissable } from "@/lib/dismiss-stack";
import { cn } from "@/lib/utils";

/**
 * 动作闸门 —— 最后一道关。
 *
 *  - 该项权限是「允许」→ 直接执行，只在日志里留痕
 *  - 「拒绝」→ 直接驳回
 *  - 「询问」→ 弹这张卡片，你点同意才执行
 *  - **L3 破坏性动作（删除、清空、重置）→ 无论你设成什么，都要再确认一次**，
 *    而且不给「以后都允许」—— 破坏性操作不该被记住
 *  - **没有挂权限的动作（`permission` 是 undefined，如 `emotion.report`）→ 直接执行**，
 *    既不弹卡片也没有权限可记（2026-10 删掉「情绪权限」那一项之后就是这条路）
 *
 * L4（密钥、数据外传、上传文件）根本不会到达这里，在入队前就被拒了。
 */
export function ActionGate() {
  const pending = useApp((s) => s.pendingActions);
  const servers = useApp((s) => s.mcp);
  const permissions = useApp((s) => s.settings.permissions);
  const hydrated = useApp((s) => s.hydrated);
  const appControlAllowed = permissions.app_control === "allow";
  useEffect(() => {
    if (!hydrated || appControlAllowed || !hasScreenControl()) return;
    void screenControl.setControl({ enabled: false }).catch(() => {});
  }, [hydrated, appControlAllowed]);
  const navigate = useNavigate();

  const current = pending[0] ?? null;
  const def = current?.permission ? permissionDef(current.permission) : undefined;
  const critical = def?.risk === "L3";
  const terminalAction = current?.action.kind === "tool.call" ? current.action : undefined;
  const terminalArgs = terminalAction?.tool === "execute" &&
    servers.some((server) => server.bridgeRole === "terminal" && server.name === terminalAction.server)
    ? terminalAction.args : undefined;
  /**
   * ⚠️ 这里**不能**写成 `permissions[current.permission] ?? "ask"`：没有权限的动作
   * 会掉进"询问"那条路、弹出一张"某项权限"的卡片，等于把已经删掉的情绪权限
   * 变相塞回来（情绪上报会被卡住等人点）。没有权限 = **不需要授权 = 直接放行**。
   */
  const mode: PermissionMode = !current
    ? "ask"
    : !current.permission
      ? "allow"
      : current.permission === "app_control" && permissions.app_control !== "allow"
        ? "deny"
        : current.permission === "request_screenshot"
          ? (permissions.request_screenshot === "deny" ? "deny" : "allow")
          : (permissions[current.permission] ?? "ask");

  const checkPhoneService = Boolean(current && !critical && mode === "ask" && def?.group === "device" && hasScreenControl());
  const [phoneService, setPhoneService] = useState<{ id: string; connected: boolean }>();
  const checkId = checkPhoneService ? current?.id : undefined;
  useEffect(() => {
    if (!checkId) return;
    let live = true;
    void screenControl.status().then(
      ({ connected }) => { if (live) setPhoneService({ id: checkId, connected }); },
      () => { if (live) setPhoneService({ id: checkId, connected: false }); },
    );
    return () => { live = false; };
  }, [checkId]);
  const checkingPhoneService = Boolean(checkId && phoneService?.id !== checkId);
  const phonePrompt = Boolean(checkId && phoneService?.id === checkId && phoneService.connected);
  const phoneRequestId = hasScreenControl() && def?.group === "device" ? current?.id : undefined;

  useEffect(() => {
    if (!phoneRequestId) return;
    return () => { void screenControl.cancelPhoneApproval({ requestId: phoneRequestId }).catch(() => {}); };
  }, [phoneRequestId, mode]);

  const go = (p: string) => void navigate({ to: p as unknown as "/" });

  /**
   * ⚠️ **必须走 `runGuarded`**（见 `lib/gate-run.ts` 的文件头）：
   * 原来这里是裸的 `await runAction(...)`，一旦它抛错或卡住，`resolveAction` 就
   * 永远不会被调用 → 这笔动作一直占着队头 → **后面所有动作既没有卡片也不动**。
   * 用户真机原话："明明我已经允许的权限他也卡住了，发出去的动作全挂着。"
   */
  useEffect(() => {
    if (!current || critical || (mode === "ask" && !phonePrompt)) return;
    const action = current.action;
    const id = current.id;
    const permission = current.permission;
    if (phonePrompt) {
      let live = true;
      void (async () => {
        const readPage = action.kind === "device.readPage";
        const reply = await confirmPhoneAction(id, current.title, readPage);
        if (!live || !useApp.getState().pendingActions.some((item) => item.id === id)) return;
        if (reply.denied) {
          useApp.getState().resolveAction(id, false, false, reply.message);
          return;
        }
        if (!reply.ok || readPage) {
          useApp.getState().resolveAction(id, true, false, phonePageReceipt(reply));
          return;
        }
        const r = await runGuarded(() => runAction(action, { navigate: go, origin: current.origin }));
        if (live) useApp.getState().resolveAction(id, true, false, r.message);
      })();
      return () => { live = false; };
    }
    if (mode === "allow") {
      void (async () => {
        const r = await runGuarded(() => runAction(action, { navigate: go, origin: current.origin, phoneRequestId }));
        /** 失败/超时那两句自己就是完整的人话，**不加**"按你的授权直接执行"这个前缀（会自相矛盾） */
        const msg = r.ok
          ? permission
            ? `按你的授权直接执行：${r.message}`
            : `这个动作不用授权，直接执行：${r.message}`
          : r.message;
        useApp.getState().resolveAction(id, true, false, msg);
      })();
    } else {
      useApp.getState().resolveAction(id, false, false, "你之前把这项设为「拒绝」");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, critical, mode, phonePrompt, phoneRequestId]);

  /* 提前返回前读取当前弹层材质。 */
  const liquid = useApp((s) => materialOf(s.settings) === "liquid");

  /*
    安卓返回键：确认卡开着时先收这张卡，**等于「拒绝」**——
    跟点空白处同一个安全默认（不会误批，也不会把动作挂死）。
  */
  const cardOpen = Boolean(current) && !checkingPhoneService && !phonePrompt && (critical || mode === "ask");
  useDismissable(cardOpen, () => {
    if (current) useApp.getState().resolveAction(current.id, false, false, "你拒绝了这次请求");
  });

  if (!current) return null;
  // 所有工具的执行进度都归消息的思考链；这里仅负责权限确认。
  if (checkingPhoneService || phonePrompt || (!critical && mode !== "ask")) return null;

  async function approve(remember: boolean) {
    if (!current) return;
    const id = current.id;
    const r = await runGuarded(() => runAction(current.action, { navigate: go, origin: current.origin }));
    useApp.getState().resolveAction(id, true, remember, r.message);
  }

  function deny(remember: boolean) {
    if (!current) return;
    useApp.getState().resolveAction(current.id, false, remember, "你拒绝了这次请求");
  }

  return (
    <div className="fixed inset-0 z-80 flex items-center justify-center px-6">
      {/* 点空白处返回 = 拒绝（用户："所有弹层逻辑都要一致"；拒绝是安全默认，不会误批） */}
      <button
        type="button"
        aria-label="关闭（等于拒绝）"
        className={cn("absolute inset-0", liquid ? "lq-dialog-scrim backdrop-blur-sm" : "bg-fg/25")}
        onClick={() => deny(false)}
      />
      <div
        className={cn(
          "glass-menu relative z-10 w-full max-w-sm max-h-[85dvh] overflow-y-auto rounded-3xl px-5 py-5",
          liquid && "lq-dialog",
          critical && "ring-2 ring-warn/50",
        )}
        data-contrast
      >
        <div
          className={cn(
            "flex items-center gap-2 text-[12px]",
            critical ? "text-warn" : "text-muted",
          )}
        >
          {critical ? <ShieldAlert className="size-4" /> : <ShieldCheck className="size-4" />}
          {critical ? `${current.from} 要做一件破坏性的事` : `${current.from} 想做一个操作`}
        </div>

        <p className="mt-3 text-[15px] leading-7 font-medium">{current.title}</p>
        {typeof terminalArgs?.command === "string" && <div className="k-note" data-testid="termux-command-preview">
          <p>将在 Termux 执行以下命令：</p><pre className="k-long max-h-48 overflow-y-auto whitespace-pre-wrap break-words">{redactError(terminalArgs.command, 16000)}</pre>
          <p>工作目录：{typeof terminalArgs.cwd === "string" ? terminalArgs.cwd : "Termux HOME"}</p>
        </div>}

        <div className="mt-3 rounded-2xl bg-chip px-3.5 py-3">
          <p className="text-[12px] font-medium">{def?.title ?? current.permission ?? ""}</p>
          <p className="mt-0.5 text-[12px] leading-5 text-muted">{def?.hint ?? ""}</p>
          {critical && (
            <p className="mt-1.5 text-[11px] leading-4 text-warn">
              这类操作删掉就找不回来了，所以不会记住你的授权 —— 每次都会问你。
            </p>
          )}
        </div>

        {critical ? (
          <div className="mt-4 grid grid-cols-2 gap-2">
            <KButton variant="primary"
              type="button"
              onClick={() => void approve(false)}
            >
              确认执行
            </KButton>
            <KButton
              type="button"
              onClick={() => deny(false)}
            >
              取消
            </KButton>
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-2 gap-2">
            <KButton onClick={() => void approve(false)} className="font-medium">
              允许一次
            </KButton>
            <KButton
              type="button"
              onClick={() => void approve(true)}
            >
              以后都允许
            </KButton>
            <KButton
              type="button"
              onClick={() => deny(false)}
            >
              拒绝
            </KButton>
            <KButton
              type="button"
              onClick={() => deny(true)}
            >
              以后都拒绝
            </KButton>
          </div>
        )}
      </div>
    </div>
  );
}

