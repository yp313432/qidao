import * as Alert from "@radix-ui/react-alert-dialog";
import { KButton } from "@/components/ui-kit";
import { useDismissable } from "@/lib/dismiss-stack";
import { materialOf } from "@/lib/material";
import { useApp } from "@/lib/store";
import { cn } from "@/lib/utils";

export function AppConfirmDialog({ open, title, description, onClose, onConfirm }: {
  open: boolean; title: string; description: string; onClose: () => void; onConfirm: () => void;
}) {
  const liquid = useApp((state) => materialOf(state.settings) === "liquid");
  useDismissable(open, onClose);
  return <Alert.Root open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
    <Alert.Portal>
      <Alert.Overlay className={cn("fixed inset-0 z-[240]", liquid ? "lq-dialog-scrim" : "bg-black/35")} />
      <Alert.Content className={cn("fixed left-1/2 top-1/2 z-[241] w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-3xl border border-line p-5 text-fg shadow-xl", liquid ? "lq-dialog" : "bg-elevated")}>
        <Alert.Title className="text-base font-semibold">{title}</Alert.Title>
        <Alert.Description className="mt-2 text-sm text-muted">{description}</Alert.Description>
        <div className="mt-4 flex justify-end gap-2">
          <Alert.Cancel asChild><KButton>取消</KButton></Alert.Cancel>
          <Alert.Action asChild><KButton variant="primary" onClick={onConfirm}>确认删除</KButton></Alert.Action>
        </div>
      </Alert.Content>
    </Alert.Portal>
  </Alert.Root>;
}
