import { phoneActionPackages } from "@/lib/screen-result";
import { hasScreenControl, phonePageReceipt, requestActionApproval, screenControl } from "@/lib/screen-control";
import { KButton } from "@/components/ui-kit";
import { redactError } from "@/lib/chat-errors";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { permissionDef } from "@/lib/permissions";
import type { PendingAction, PermissionMode } from "@/lib/types";
import { runAction } from "@/lib/actions";
import { runGuarded } from "@/lib/gate-run";
import { useApp } from "@/lib/store";
import { resolveAiName } from "@/lib/branding";
import { isNativeApp } from "@/lib/platform";
import { materialOf } from "@/lib/material";
import { useDismissable } from "@/lib/dismiss-stack";
import { cn } from "@/lib/utils";

const phoneApprovals = new Map<string, ReturnType<typeof requestActionApproval>>();

function startPhoneApproval(request: PendingAction) {
  const { action, id, title, permission } = request;
  if (action.kind !== "device.readPage" && action.kind !== "device.operate") return undefined;
  const existing = phoneApprovals.get(id);
  if (existing) return existing;

  const readPage = action.kind === "device.readPage";
  const targetPackage = readPage ? phoneActionPackages.get(action) : undefined;
  if (readPage && action.app && !targetPackage) return undefined;
  const operation = action.kind === "device.operate" ? {
    app: action.app, operation: action.operation, target: action.target, text: action.text,
  } : undefined;
  const def = permission ? permissionDef(permission) : undefined;
  const reply = requestActionApproval({
    requestId: id, title, readPage, targetPackage, operation,
    details: def?.hint ?? "", allowRemember: def?.risk !== "L3",
  });
  phoneApprovals.set(id, reply);
  return reply;
}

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
  const assistantName = useApp((s) => resolveAiName(s.settings.aiName));
  useEffect(() => {
    if (!hydrated || !hasScreenControl()) return;
    void screenControl.setControl(
      appControlAllowed ? { assistantName } : { enabled: false, assistantName },
    ).catch(() => {});
  }, [hydrated, appControlAllowed, assistantName]);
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

  const requiresApproval = Boolean(current && mode !== "deny" && (critical || mode === "ask"));
  const approvalId = current && requiresApproval && hasScreenControl() ? current.id : undefined;
  const [nativeUnavailable, setNativeUnavailable] = useState<string>();
  const nativeApproval = approvalId !== undefined && nativeUnavailable !== approvalId;
  const settledId = useRef<string | undefined>(undefined);

  const settle = useCallback(async (
    request: PendingAction, allow: boolean, remember: boolean, message?: string, automatic = false,
  ) => {
    const state = useApp.getState();
    if (settledId.current === request.id || !state.pendingActions.some((item) => item.id === request.id)) return;
    settledId.current = request.id;
    const keep = remember && (!request.permission || permissionDef(request.permission)?.risk !== "L3");
    if (!allow) {
      state.resolveAction(request.id, false, keep, message ?? "你拒绝了这次请求");
      return;
    }
    if (message !== undefined) {
      state.resolveAction(request.id, true, keep, message);
      return;
    }
    const result = await runGuarded(() => runAction(request.action, {
      navigate: (path) => void navigate({ to: path as unknown as "/" }),
      origin: request.origin,
    }));
    const prefix = automatic && result.ok
      ? request.permission ? "按你的授权直接执行：" : "这个动作不用授权，直接执行："
      : "";
    useApp.getState().resolveAction(request.id, true, keep, prefix + result.message);
  }, [navigate]);

  const terminalCommand = typeof terminalArgs?.command === "string" ? redactError(terminalArgs.command, 16000) : "";
  const terminalCwd = typeof terminalArgs?.cwd === "string" ? terminalArgs.cwd : "Termux HOME";
  const details = [
    def?.hint,
    terminalCommand && `将在 Termux 执行以下命令\n${terminalCommand}\n工作目录 ${terminalCwd}`,
    critical && "这类操作需要逐次确认。",
  ].filter(Boolean).join("\n\n");

  useEffect(() => {
    if (!current) return;
    if (mode === "deny") {
      void settle(current, false, false, "你之前把这项设为「拒绝」");
    } else if (!requiresApproval) {
      void settle(current, true, false, undefined, true);
    }
  }, [current, mode, requiresApproval, settle]);

  useEffect(() => {
    // Hand off phone approvals when the tool enqueues them, without waiting for a render.
    function sync(state: ReturnType<typeof useApp.getState>) {
      const request = state.pendingActions[0];
      const ask = request?.permission &&
        (state.settings.permissions[request.permission] ?? "ask") === "ask";
      const phone = request?.action.kind === "device.readPage" || request?.action.kind === "device.operate";
      const id = ask && phone && hasScreenControl() ? request.id : undefined;
      for (const queued of phoneApprovals.keys()) {
        if (queued === id) continue;
        phoneApprovals.delete(queued);
        void screenControl.cancelActionApproval({ requestId: queued }).catch(() => {});
      }
      if (id) startPhoneApproval(request);
    }
    const off = useApp.subscribe(sync);
    sync(useApp.getState());
    return () => {
      off();
      for (const id of phoneApprovals.keys()) {
        void screenControl.cancelActionApproval({ requestId: id }).catch(() => {});
      }
      phoneApprovals.clear();
    };
  }, []);

  useEffect(() => {
    if (!current || !nativeApproval) return;
    let live = true;
    const readPage = current.action.kind === "device.readPage";
    const targetPackage = readPage ? phoneActionPackages.get(current.action) : undefined;
    if (current.action.kind === "device.readPage" && current.action.app && !targetPackage) {
      void settle(current, true, false, "未执行：未确认要读取的目标应用。");
      return;
    }
    const phoneRequest = startPhoneApproval(current);
    void (phoneRequest ?? requestActionApproval({
      requestId: current.id,
      title: current.title,
      details,
      readPage,
      targetPackage,
      allowRemember: !critical,
    })).then((reply) => {
      if (!live) return;
      if (reply.unavailable) {
        setNativeUnavailable(current.id);
        return;
      }
      if (reply.denied) return settle(current, false, Boolean(reply.remember), reply.message);
      if (!reply.ok) return settle(current, true, false, `未执行：${reply.message}`);
      return settle(current, true, Boolean(reply.remember), readPage ? phonePageReceipt(reply) : reply.performed ? reply.message : undefined);
    });
    return () => {
      live = false;
      if (!phoneRequest) void screenControl.cancelActionApproval({ requestId: current.id }).catch(() => {});
    };
  }, [current, nativeApproval, critical, details, settle]);

  const liquid = useApp((s) => materialOf(s.settings) === "liquid");
  const cardOpen = requiresApproval && !nativeApproval;
  const notifiedId = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!current || !cardOpen || !isNativeApp()) return;
    const alertInBackground = () => {
      if (!document.hidden || notifiedId.current === current.id ||
          !useApp.getState().pendingActions.some((item) => item.id === current.id)) return;
      notifiedId.current = current.id;
      void import("@/lib/notify").then(({ localNotify }) => localNotify(
        "Yisle 有一项操作待确认", "回到 Yisle 查看。", { headsUp: true, requestPermission: false },
      ));
    };
    alertInBackground();
    document.addEventListener("visibilitychange", alertInBackground);
    return () => document.removeEventListener("visibilitychange", alertInBackground);
  }, [current, cardOpen]);
  useDismissable(cardOpen, () => { if (current) void settle(current, false, false); });

  if (!current || !cardOpen) return null;
  const approve = (remember: boolean) => void settle(current, true, remember);
  const deny = (remember: boolean) => void settle(current, false, remember);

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
        {terminalCommand && <div className="k-note" data-testid="termux-command-preview">
          <p>将在 Termux 执行以下命令：</p><pre className="k-long max-h-48 overflow-y-auto whitespace-pre-wrap break-words">{terminalCommand}</pre>
          <p>工作目录：{terminalCwd}</p>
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

