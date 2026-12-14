import { voiceHoldCancels, voiceHoldSends } from "@/lib/voice-hold";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Mic,
  Paperclip,
  Plus,
  Search,
  Smile,
  Square,
  X,
} from "lucide-react";
import { FileButton } from "@/components/shared/file-button";
import { attachmentStatus, filesToAttachments, stickerFromFile } from "@/lib/attachments";
import { stripWhiteBackground } from "@/lib/white-removal";
import { getModel, isOwnApi, MODELS, QUOTA_LIMIT } from "@/lib/models";
import { chatGptPlanCatalogPatch, chatModelSelection, getChatGptPlan } from "@/lib/chatgpt-plan";
import { CHAT_STYLE_DEFAULTS, chatStyleValue, supportsChatRefraction } from "@/lib/chat-style";
import { DEFAULT_STICKER_GROUP, guessGroupFromName, stickerGroupList, type Sticker } from "@/lib/stickers";
import { recordSupported, startRecording, type Recorder } from "@/lib/record";
import { transcribe } from "@/lib/voice-service";
import { resolveAiName } from "@/lib/branding";
import { resetLabel } from "@/lib/greeting";
import type { Attachment } from "@/lib/types";
import { useDismissOutside } from "@/lib/ux";
import { cn, uid } from "@/lib/utils";
import { useApp } from "@/lib/store";
import { isSolid, materialOf } from "@/lib/material";

type Props = {
  onSend: (text: string, attachments?: Attachment[]) => void;
  disabled?: boolean;
  streaming?: boolean;
  queuedCount?: number;
  onStop?: () => void;
  storyId?: string;
  storyWindowId?: string;
  roleName?: string;
  /**
   * 正在**修改**的那一条的正文（null = 没在改）。
   *
   * 用户 m01893："把改字也挪到长按弹层里，太累赘了……对话框只留一个，
   * 不要加对话框，打完字点下面对话框的发送就行" ——
   * 所以改消息**不再开第二个输入框**：把正文填进这一个，发送 = 保存并重答。
   */
  editingText?: string | null;
  onCancelEdit?: () => void;
};

const STICKER_BATCH_SIZE = 30;

function StickerGrid({ stickers, renderSticker, children }: {
  stickers: Sticker[];
  renderSticker: (sticker: Sticker, index: number) => ReactNode;
  children: ReactNode;
}) {
  const [visibleCount, setVisibleCount] = useState(STICKER_BATCH_SIZE);
  return (
    <div className="sticker-grid" onScroll={(event) => {
      const grid = event.currentTarget;
      if (visibleCount < stickers.length && grid.scrollHeight - grid.scrollTop - grid.clientHeight < 160) {
        setVisibleCount(visibleCount + STICKER_BATCH_SIZE);
      }
    }}>
      {stickers.slice(0, visibleCount).map(renderSticker)}
      {children}
    </div>
  );
}

export function Composer({ onSend, disabled, streaming, queuedCount = 0, onStop, editingText, onCancelEdit, storyId, storyWindowId, roleName }: Props) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const [hasText, setHasText] = useState(false);
  const draftKey = storyWindowId ? `composer:window:${storyWindowId}` : storyId ? `composer:story:${storyId}` : "composer";
  const textRef = useRef("");
  const draftTimer = useRef<number | undefined>(undefined);
  const resizeFrame = useRef(0);

  const syncText = useCallback((text: string) => {
    // 输入法直接维护 textarea，只在发送按钮的可用状态变化时重绘工具栏。
    const nonempty = Boolean(text.trim());
    if (nonempty !== Boolean(textRef.current.trim())) setHasText(nonempty);
    textRef.current = text;
    if (globalThis.CSS?.supports("field-sizing", "content") || resizeFrame.current) return;
    resizeFrame.current = requestAnimationFrame(() => {
      resizeFrame.current = 0;
      const input = ta.current;
      if (!input) return;
      input.style.height = "auto";
      input.style.height = `${input.scrollHeight}px`;
    });
  }, []);

  const replaceText = useCallback((text: string) => {
    const input = ta.current;
    if (!input) return;
    input.value = text;
    syncText(input.value);
  }, [syncText]);

  const saveDraft = useCallback(() => {
    window.clearTimeout(draftTimer.current);
    draftTimer.current = undefined;
    const app = useApp.getState();
    if ((app.chatDrafts[draftKey] ?? "") !== textRef.current) {
      app.setChatDraft(draftKey, textRef.current);
    }
  }, [draftKey]);

  const queueDraft = useCallback(() => {
    window.clearTimeout(draftTimer.current);
    draftTimer.current = window.setTimeout(saveDraft, 250);
  }, [saveDraft]);

  useEffect(() => {
    replaceText(useApp.getState().chatDrafts[draftKey] ?? "");
    return () => {
      if (draftTimer.current !== undefined) saveDraft();
      cancelAnimationFrame(resizeFrame.current);
      resizeFrame.current = 0;
    };
  }, [draftKey, replaceText, saveDraft]);

  const [modelOpen, setModelOpen] = useState(false);
  /** 第二层：具体模型列表（第一层点「模型」才展开） */
  const [modelPickOpen, setModelPickOpen] = useState(false);
  useBodyScrollLock(modelPickOpen);
  /** 模型弹层里的搜索词（模型多的时候按名字过滤，不用在长列表里翻） */
  const [modelPickQuery, setModelPickQuery] = useState("");
  /** 第二层：三档推理力度（第一层点「推理等级」才展开） */
  const [reasonOpen, setReasonOpen] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);
  const [stickerOpen, setStickerOpen] = useState(false);
  const [pending, setPending] = useState<Attachment[]>([]);
  const [readingFiles, setReadingFiles] = useState(false);
  const fileConversationId = useApp((state) => state.activeId);
  const fileTarget = useRef(fileConversationId);
  fileTarget.current = fileConversationId;
  useEffect(() => setPending([]), [fileConversationId]);
  /** 录音中：非空表示正在录，值是已录毫秒 */
  const [recMs, setRecMs] = useState<number | null>(null);
  /** 录音音量（0~1），画按住说话时的波形 */
  const [recLevel, setRecLevel] = useState(0);
  const holdRef = useRef<{ id: number; y: number; target: HTMLElement; recorder: Recorder | null } | null>(null);
  const cancelBand = useRef<HTMLDivElement>(null);
  const [recCancel, setRecCancel] = useState(false);
  const [recErr, setRecErr] = useState("");
  const mountedRef = useRef(false);
  const navigate = useNavigate();
  const model = useApp((s) => s.model);
  const settings = useApp((s) => s.settings);
  const selection = chatModelSelection(settings);
  const hasPlanCatalog = Boolean(settings.chatGptPlanModels?.length);
  /* 纸世界 Step3 补：纯色材质下弹层全面纸化（用户 m00405），液态走自己的分支 */
  const solidPaper = isSolid(settings);
  /** 液态弹层（模型选择）：白膜 + 磨砂，见 glass.css 第 12 条 */
  const liquid = materialOf(settings) === "liquid";
  const patch = useApp((s) => s.patchSettings);
  const setModel = useApp((s) => s.setModel);
  const aiName = useApp((s) => resolveAiName(s.settings.aiName));
  const customStickers = useApp((s) => s.stickerLib);
  const stickerGroups = useApp((s) => s.stickerGroups);
  /** 表情面板当前分组（"全部" = 不分组的整库） */
  const [stickerTab, setStickerTab] = useState<string>("全部");
  /** 长按进来后的"管理态"：这时点一张 = 删掉它 */
  const [stickerManage, setStickerManage] = useState(false);
  /*
    管理态的**多选**（用户 m07859："欧克，补吧，不然不方便"）：
    长按进去以后，点一张是"勾上"，不再是原来的"点一张删一张"。
    攒一批再统一移到某组 / 新建组 / 删除 —— 这样从相册导入的一堆
    没名字的图（IMG_2041…）可以一次性整理完，不用改文件名重导。
  */
  const [stickerPick, setStickerPick] = useState<string[]>([]);
  const [stickerGroupMenu, setStickerGroupMenu] = useState(false);
  const [stickerNewGroup, setStickerNewGroup] = useState(false);
  const [stickerNewGroupName, setStickerNewGroupName] = useState("");
  /*
    长按抬起时浏览器还会补一个 click —— 如果不吞掉，刚被长按选中的那张
    会立刻被 toggle 成"取消选中"（真机上表现为"长按之后一张都没选上"）。
  */
  const longPressedRef = useRef(false);
  /** 刚导入的一批（停「全部」时导入的）—— 导完问一句"归到哪组"（用户 m07934 第 2 条） */
  const [stickerFresh, setStickerFresh] = useState<string[]>([]);
  /** 长按某个分组页签 → 改名 / 删组（用户 m07934 第 3 条） */
  const [stickerTabMenu, setStickerTabMenu] = useState<string | null>(null);
  const [stickerRename, setStickerRename] = useState<string | null>(null);
  const [stickerRenameText, setStickerRenameText] = useState("");
  /*
    「今天 N 次 · 输入/输出 · 缓存命中率」那条**已删除**（用户要求：
    "到时候直接上设置里看，这地方就不留了"）。
    所以这里不再订阅 requestLog —— 完整用量在「我的 → 模型与用量」。
  */
  /** 自己带 key = 花自己的钱 → 只统计；走服务端 → 才有窗口额度 */
  const ownApi = selection.plan || isOwnApi(settings);
  const quota = useApp((s) => s.quota);
  const resetAt = useApp((s) => s.quotaResetAt());
  const usedPct = Math.min(100, Math.round((quota.used / QUOTA_LIMIT) * 100));
  const showQuota = !ownApi && usedPct >= 70;

  /**
   * 点长按卡片里的「修改」→ 把那条的正文填进**这一个**输入框（用户 m01893）。
   *
   * 只认"**新一次**修改"：`editingText` 从 null 变成某条正文时填一次；
   * 之后用户自己敲字、或点「取消」，都不会被这里覆盖回去（拿上一次的值挡一道）。
   */
  const editingRef = useRef<string | null>(null);
  useEffect(() => {
    if (editingText == null) {
      editingRef.current = null;
      return;
    }
    if (editingRef.current === editingText) return;
    editingRef.current = editingText;
    replaceText(editingText);
    queueDraft();
    requestAnimationFrame(() => {
      const el = ta.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }, [editingText, replaceText, queueDraft]);

  function submit() {
    const t = textRef.current.trim();
    if ((!t && pending.length === 0) || disabled || readingFiles) return;
    const atts = pending;
    replaceText("");
    saveDraft();
    setPending([]);
    // 底部导航现在是**常驻**的（"打字时收下去"那个机制整个删了），
    // 所以这里不需要再操心导航的显隐。
    onSend(t, atts.length ? atts : undefined);
    ta.current?.focus({ preventScroll: true });
  }

  async function pickFiles(files: File[]) {
    setPlusOpen(false);
    if (readingFiles) return;
    const target = fileTarget.current;
    setReadingFiles(true);
    try {
      const list = await filesToAttachments(files.slice(0, Math.max(0, 8 - pending.length)));
      if (list.length && target === fileTarget.current) setPending((p) => [...p, ...list].slice(0, 8));
    } finally { setReadingFiles(false); }
  }

  /**
   * 把选中的图片**收进表情库**（跟"发图"那条路分开）：
   *   · 动图/透明格式**不重画**（canvas 会把 GIF 动画吃掉，表情包就废一半）
   *   · 自动**去白底** —— 照片/白底截图变成真正透明的表情（用户要的"表情包格式"）
   */
  async function addStickers(files: File[]) {
    /*
      用户 m07934 第 2 条：「不能直接导入分好的组，要先传到未分组，再长按编辑移动到
      其他组里，很麻烦」。所以：
        · 正停在某个**具体分组**里导入 → 直接进那组（最省事，符合直觉）
        · 停在「全部」→ 按文件名猜（猜不出就「未分组」），导完弹一条"这 N 张归到哪"，
          点一下就整体挪过去，不点就当没分组
    */
    const pinned = stickerTab !== "全部" ? stickerTab : "";
    const fresh: string[] = [];
    for (const f of files) {
      if (!f.type.startsWith("image/")) continue;
      let url = await stickerFromFile(f);
      if (useApp.getState().settings.stickerRemoveWhite !== false) {
        const transparent = await stripWhiteBackground(url);
        if (transparent) url = transparent;
      }
      useApp.getState().addSticker(url, pinned || guessGroupFromName(f.name));
      /* addSticker 是插在最前面，所以刚进来的那张是 [0] */
      const lib = useApp.getState().stickerLib;
      if (lib[0]) fresh.push(lib[0].id);
    }
    if (pinned) {
      setStickerTab(pinned);
      return;
    }
    if (fresh.length > 0) {
      setStickerTab("全部");
      setStickerFresh(fresh);
    }
  }

  /** 把这批刚导入的挪到某组（`setStickerFresh([])` = 就这样，不分组） */
  function assignFresh(group: string) {
    for (const id of stickerFresh) useApp.getState().moveSticker(id, group);
    setStickerFresh([]);
  }

  function sendSticker(dataUrl: string) {
    if (disabled) return;
    setStickerOpen(false);
    const att: Attachment = {
      id: uid("att"),
      kind: "sticker",
      name: "表情",
      mime: "image/png",
      size: 0,
      dataUrl,
    };
    onSend("", [att]);
  }

  /* ---------------- 语音消息 ---------------- */

  async function startVoiceRec(hold: NonNullable<typeof holdRef.current>) {
    try {
      const rec = await startRecording(
        (ms) => { if (holdRef.current === hold) setRecMs(ms); },
        { maxMs: 60_000, onLevel: (r) => { if (holdRef.current === hold) setRecLevel(r); } },
      );
      // The user may release before Android finishes opening the microphone.
      if (holdRef.current !== hold) {
        rec.cancel();
        return;
      }
      hold.recorder = rec;
    } catch (err) {
      if (holdRef.current !== hold) return;
      finishVoiceHold(hold.id, true);
      const name = (err as { name?: string }).name;
      setRecErr(name === "NotAllowedError" || name === "SecurityError"
        ? "请在系统设置里允许麦克风权限。"
        : name === "NotFoundError" ? "没找到麦克风设备。"
        : `录音起不来：${(err as Error).message || name || "未知原因"}`);
    }
  }

  function micDown(e: React.PointerEvent<HTMLElement>) {
    if (disabled || streaming || holdRef.current || !e.isPrimary || e.button !== 0) return;
    if (!recordSupported()) {
      setRecErr("当前页面无法使用麦克风。");
      return;
    }
    e.preventDefault();
    const target = e.currentTarget;
    // Keep receiving move/up when the finger leaves the tiny microphone button.
    target.setPointerCapture(e.pointerId);
    const hold = { id: e.pointerId, y: e.clientY, target, recorder: null };
    holdRef.current = hold;
    setRecErr("");
    setRecLevel(0);
    setRecCancel(false);
    setRecMs(0);
    void startVoiceRec(hold);
  }

  function slideCancels(y: number, origin: number) {
    return voiceHoldCancels(origin, y, cancelBand.current?.getBoundingClientRect().bottom);
  }

  function micMove(e: React.PointerEvent) {
    const hold = holdRef.current;
    if (hold?.id === e.pointerId) setRecCancel(slideCancels(e.clientY, hold.y));
  }

  function micUp(e: React.PointerEvent) {
    const hold = holdRef.current;
    if (hold?.id === e.pointerId) finishVoiceHold(e.pointerId, slideCancels(e.clientY, hold.y));
  }

  function finishVoiceHold(id: number, cancel: boolean) {
    const hold = holdRef.current;
    if (hold?.id !== id) return;
    holdRef.current = null;
    if (hold.target.hasPointerCapture(id)) hold.target.releasePointerCapture(id);
    setRecMs(null);
    setRecLevel(0);
    setRecCancel(false);
    const rec = hold.recorder;
    if (!rec) return; // A recorder still waiting for permission will cancel on arrival.
    if (!voiceHoldSends(rec.startedAt, Date.now(), cancel, true)) {
      rec.cancel();
      return;
    }
    void sendVoiceRec(rec, fileTarget.current);
  }

  async function sendVoiceRec(rec: Recorder, target: typeof fileTarget.current) {
    const relevant = () => mountedRef.current && fileTarget.current === target;
    try {
      const att = await rec.stop();
      if (!relevant()) return;
      if (!att) { setRecErr("没录到声音，再试一次？"); return; }
      // Transcription failure doesn't block sending the original audio.
      if (att.dataUrl) {
        try {
          const blob = await (await fetch(att.dataUrl)).blob();
          if (!relevant()) return;
          const result = await transcribe(blob);
          if (result.ok) att.text = result.text;
        } catch { /* keep an audio-only attachment */ }
      }
      if (relevant()) onSend("", [att]);
    } catch (e) {
      if (relevant()) setRecErr(e instanceof Error ? e.message : "录音保存失败");
    }
  }

  useEffect(() => {
    mountedRef.current = true;
    const onHidden = () => {
      const hold = holdRef.current;
      if (document.hidden && hold) finishVoiceHold(hold.id, true);
    };
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      mountedRef.current = false;
      const hold = holdRef.current;
      holdRef.current = null;
      hold?.recorder?.cancel();
    };
  }, []);
  useEffect(() => {
    const hold = holdRef.current;
    if (hold) finishVoiceHold(hold.id, true);
  }, [fileConversationId]);

  // 点弹层外面就收起（不用等抬手，手机上更顺手）
  const cardRef = useRef<HTMLDivElement>(null);
  const closeAll = useCallback(() => {
    setPlusOpen(false);
    setModelOpen(false);
    setModelPickOpen(false);
    setReasonOpen(false);
    setStickerOpen(false);
  }, []);
  /**
   * ⚠️ 这里**不含** `modelPickOpen`：模型弹层已经不是挂在输入条上的下拉了，
   * 而是 portal 到 body 的居中模态（遮罩自己负责"点外面关闭"）。
   * 若还把它算进来，点弹层里任何一行都会被当成"点了对话框外面"而先关掉列表。
   */
  useDismissOutside(cardRef, closeAll, plusOpen || modelOpen || reasonOpen || stickerOpen);

  /*
    键盘一弹起来也收浮层（用户 m04469 第 2 条）。
    光靠 textarea 的 onFocus 不够：输入框已经是焦点时，键盘还可能从别处收起再弹起，
    而此时浮层正压在上面。`visualViewport` 的高度变化就是"键盘出现/消失"的信号。
  */
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    /*
      键盘动画期间 resize 会连发很多次（安卓 200–300ms 一帧一次），
      原来每次 resize 都同步跑 closeAll（五个 setState）→ 每帧一次 React 提交。
      合并成「停稳后 120ms 收一次」：浮层本来就是被键盘挡住才收，晚 120ms 看不出来。
    */
    let timer = 0;
    let lastHeight = vv.height;
    const onViewportResize = () => {
      const height = vv.height;
      if (height === lastHeight) return;
      const opening = height < lastHeight;
      lastHeight = height;
      window.clearTimeout(timer);
      if (opening) timer = window.setTimeout(closeAll, 120);
    };
    vv.addEventListener("resize", onViewportResize);
    return () => {
      window.clearTimeout(timer);
      vv.removeEventListener("resize", onViewportResize);
    };
  }, [closeAll]);

  // 模型弹层的 Esc 关闭（模态层该有的手感）
  useEffect(() => {
    if (!modelPickOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setModelPickOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modelPickOpen]);

  useEffect(() => {
    if (!selection.plan || !modelPickOpen || hasPlanCatalog) return;
    let mounted = true;
    void (async () => {
      try {
        const { models } = await getChatGptPlan().models();
        if (mounted && models.length) {
          patch(chatGptPlanCatalogPatch(models, useApp.getState().settings.chatGptPlanModel ?? ""));
        }
      } catch {
        // A saved model stays usable when a fresh catalog can't be fetched.
      }
    })();
    return () => { mounted = false; };
  }, [selection.plan, modelPickOpen, hasPlanCatalog, patch]);

  const hasContent = hasText || pending.length > 0;
  const showStop = streaming && (disabled || !hasContent);
  const composerStyle = settings.chatStyle?.composer;
  const sharesComposerGlass = stickerOpen && liquid && (
    (chatStyleValue(composerStyle, "blur") ?? CHAT_STYLE_DEFAULTS.liquid.composer.blur) > 0 ||
    (Boolean(chatStyleValue(composerStyle, "refraction")) && supportsChatRefraction())
  );
  const q = modelPickQuery.trim().toLowerCase();
  const modelPickShown = q
    ? selection.models.filter(({ id, label }) => id.toLowerCase().includes(q) || label.toLowerCase().includes(q))
    : selection.models;

  return (
    <div className="px-1 pb-composer">
      <div ref={cardRef} className="k-chat-composer">
        {/*
          「{aiName} 现在知道」那行**已经挪到顶部栏**了（chat-view 的 header）。
          用户："不要放在对话框占地方，这样显得界面更宽阔一点"。

          「今天 N 次 · 输入/输出 · 缓存命中率」那一条**整个删掉**了。
          用户："这个也去掉吧，到时候直接上设置里看，这地方就不留了"。
          那些数字在「我的 → 模型与用量」里本来就有完整版，这里没必要重复占地方。
        */}
        {/* 走内置服务端：这里才真的会拦（花的是服务端那把 key）—— 打字时也先藏起来 */}
        {showQuota && (
          <div className="mb-1 flex items-center justify-between gap-3 rounded-2xl bg-chip px-3 py-2.5">
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-fg">本窗口已用 {usedPct}%</p>
              <p className="text-[12px] text-muted" suppressHydrationWarning>
                {resetAt <= Date.now() ? "窗口已过，下次发送重新计数" : resetLabel(resetAt)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate({ to: "/me" })}
              className="shrink-0 rounded-full bg-elevated px-3.5 py-1.5 text-[13px] font-medium text-fg shadow-sm"
            >
              详情
            </button>
          </div>
        )}
        {recMs !== null && (
          <div ref={cancelBand} role="status" className={cn(
            "pointer-events-none mx-auto mb-2 w-full rounded-2xl border px-4 py-2 text-center text-xs",
            recCancel ? "border-warn/60 bg-warn/15 font-semibold text-warn" : "border-line bg-chip text-muted",
          )}>
            {recCancel ? "松开取消 · 下滑可继续" : "↑ 滑到这里取消"}
          </div>
        )}
        {recMs !== null && (
          <div
            className={cn(
              "mb-1.5 flex items-center gap-2.5 rounded-2xl border px-3 py-2.5",
              recCancel ? "border-warn/60 bg-warn/15" : "border-line bg-chip",
            )}
          >
            <span
              className={cn(
                "size-2.5 shrink-0 animate-pulse rounded-full",
                recCancel ? "bg-warn" : "bg-accent",
              )}
            />
            <span className="flex h-6 min-w-0 flex-1 items-end gap-[2px]">
              {Array.from({ length: 22 }).map((_, i) => {
                // 中段高、两端低，像真的波形；再用音量调制
                const bell = 1 - Math.abs(i - 10.5) / 12;
                const h = 4 + Math.round((bell * 0.55 + recLevel * 0.9) * 16);
                return (
                  <span
                    key={i}
                    className={cn(
                      "w-[3px] shrink-0 rounded-full transition-[height] duration-100",
                      recCancel ? "bg-warn/70" : "bg-accent/80",
                    )}
                    style={{ height: `${Math.max(4, Math.min(24, h))}px` }}
                  />
                );
              })}
            </span>
            <span className="shrink-0 text-[12px] tabular-nums text-fg">
              {Math.floor(recMs / 1000)}"
            </span>
            <span className="shrink-0 text-[11px] text-muted">
              {recCancel ? "松开取消" : "松开发送 · 上滑取消"}
            </span>
          </div>
        )}
        {recErr && (
          <p className="mb-1.5 rounded-2xl bg-warn/10 px-3 py-2 text-[11px] leading-4 text-warn">
            {recErr}
          </p>
        )}
        {readingFiles && <p role="status" className="px-2 pb-1.5 text-xs text-muted">正在读取附件…</p>}
        {pending.length > 0 && (
          <div className="mb-1.5 flex flex-wrap gap-2 px-1">
            {pending.map((a) => (
              <span
                key={a.id}
                className="relative flex items-center gap-2 rounded-2xl border border-line bg-chip px-2 py-1.5"
              >
                {a.dataUrl ? (
                  <img src={a.dataUrl} alt={a.name} className="size-10 rounded-xl object-cover" />
                ) : (
                  <Paperclip className="size-4 text-muted" />
                )}
                <span className="max-w-28 truncate text-[11px]">{a.name}</span>
                <span className="text-[10px] text-subtle">
                  {attachmentStatus(a)}
                </span>
                <button
                  type="button"
                  aria-label={`移除 ${a.name}`}
                  onClick={() => setPending((p) => p.filter((x) => x.id !== a.id))}
                  className="text-muted"
                >
                  <X className="size-3.5" />
                </button>
              </span>
            ))}
          </div>
        )}

        {/*
          表情面板（用户 m07420："跟微信一样，在对话框加一个表情键，点开就是表情包，
          点击就发"）。

          ⚠️ 面板只可能从输入框**上方**展开：下面是常驻的底部导航，没有它的位置。
          所以这里是"输入框上方升起的一块面板"，不是微信那种压住输入法的高度。
        */}
        {stickerOpen && (
          <div className="sticker-sheet mb-1.5" data-shares-composer-glass={sharesComposerGlass || undefined}>
            <div className="flex items-center gap-1.5 px-1 pb-1.5">
              <div className="sticker-tabs min-w-0 flex-1">
                {["全部", ...stickerGroupList(customStickers, stickerGroups)].map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => {
                      /* 长按抬手还会补一个 click —— 别把刚打开菜单的组又切过去 */
                      if (longPressedRef.current) {
                        longPressedRef.current = false;
                        return;
                      }
                      setStickerTab(g);
                      setStickerTabMenu(null);
                    }}
                    onPointerDown={(e) => {
                      if (g === "全部") return;
                      const sx = e.clientX;
                      const sy = e.clientY;
                      const cancel = () => {
                        window.clearTimeout(timer);
                        window.removeEventListener("pointermove", onMove);
                        window.removeEventListener("pointerup", cancel);
                        window.removeEventListener("pointercancel", cancel);
                      };
                      const onMove = (ev: PointerEvent) => {
                        if (Math.abs(ev.clientX - sx) > 8 || Math.abs(ev.clientY - sy) > 8)
                          cancel();
                      };
                      const timer = window.setTimeout(() => {
                        longPressedRef.current = true;
                        setStickerTabMenu(g);
                        cancel();
                      }, 500);
                      window.addEventListener("pointermove", onMove);
                      window.addEventListener("pointerup", cancel, { once: true });
                      window.addEventListener("pointercancel", cancel, { once: true });
                    }}
                    className={cn("sticker-tab", stickerTab === g && "sticker-tab-on")}
                  >
                    {g}
                    <span className="ml-1 text-[9px] opacity-60">
                      {g === "全部"
                        ? customStickers.length
                        : customStickers.filter((x) => (x.group || DEFAULT_STICKER_GROUP) === g)
                            .length}
                    </span>
                  </button>
                ))}
              </div>
              <FileButton
                ariaLabel="导入表情"
                accept="image/*"
                multiple
                className="sticker-import shrink-0"
                onPick={(files) => void addStickers(files)}
              >
                ＋ 导入
              </FileButton>
              <button
                type="button"
                aria-label="收起表情"
                onClick={() => {
                  setStickerOpen(false);
                  setStickerManage(false);
                }}
                className="flex size-7 shrink-0 items-center justify-center rounded-full bg-chip text-muted"
              >
                <X className="size-3.5" />
              </button>
            </div>

            {/* 刚导入的这批归到哪组（用户 m07934 第 2 条）*/}
            {stickerFresh.length > 0 && (
              <div className="sticker-fresh">
                <span className="sticker-fresh-label">这 {stickerFresh.length} 张归到</span>
                {Array.from(
                  new Set([
                    DEFAULT_STICKER_GROUP,
                    ...stickerGroupList(customStickers, stickerGroups).filter((g) => g !== "全部"),
                  ]),
                ).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => assignFresh(g)}
                    className="sticker-group-item"
                  >
                    {g}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setStickerFresh([])}
                  className="sticker-group-item sticker-skip"
                >
                  就这样
                </button>
              </div>
            )}

            {/* 长按分组页签 → 改名 / 删组（用户 m07934 第 3 条）*/}
            {stickerTabMenu && (
              <div className="sticker-tabmenu">
                <span className="sticker-tabmenu-name">{stickerTabMenu}</span>
                <button
                  type="button"
                  className="sticker-op"
                  onClick={() => {
                    setStickerRename(stickerTabMenu);
                    setStickerRenameText(stickerTabMenu);
                    setStickerTabMenu(null);
                  }}
                >
                  改名
                </button>
                <button
                  type="button"
                  className="sticker-op sticker-op-del"
                  onClick={() => {
                    useApp.getState().removeStickerGroup(stickerTabMenu);
                    if (stickerTab === stickerTabMenu) setStickerTab("全部");
                    setStickerTabMenu(null);
                  }}
                >
                  删组
                </button>
                <button
                  type="button"
                  className="sticker-op"
                  onClick={() => setStickerTabMenu(null)}
                >
                  取消
                </button>
              </div>
            )}

            {stickerRename && (
              <div className="sticker-tabmenu">
                <input
                  value={stickerRenameText}
                  onChange={(e) => setStickerRenameText(e.target.value)}
                  aria-label="新组名"
                  className="sticker-rename-input"
                  placeholder="新组名"
                />
                <button
                  type="button"
                  className="sticker-op sticker-op-done"
                  onClick={() => {
                    const g = stickerRenameText.trim();
                    if (g && g !== stickerRename) {
                      useApp.getState().renameStickerGroup(stickerRename, g);
                      if (stickerTab === stickerRename) setStickerTab(g);
                    }
                    setStickerRename(null);
                    setStickerRenameText("");
                  }}
                >
                  确定
                </button>
                <button
                  type="button"
                  className="sticker-op"
                  onClick={() => {
                    setStickerRename(null);
                    setStickerRenameText("");
                  }}
                >
                  取消
                </button>
              </div>
            )}

            <StickerGrid
              key={stickerTab}
              stickers={stickerTab === "全部" ? customStickers
                : customStickers.filter((sticker) => (sticker.group || DEFAULT_STICKER_GROUP) === stickerTab)}
              renderSticker={(s, index) => {
                const picked = stickerPick.includes(s.id);
                return (
                  <button
                    key={s.id}
                    type="button"
                    aria-label={
                      stickerManage ? (picked ? "取消选中" : "选中这张") : "发送这张表情"
                    }
                    onClick={() => {
                      if (stickerManage) {
                        if (longPressedRef.current) {
                          longPressedRef.current = false;
                          return;
                        }
                        setStickerPick((p) =>
                          p.includes(s.id) ? p.filter((x) => x !== s.id) : [...p, s.id],
                        );
                        return;
                      }
                      sendSticker(s.url);
                    }}
                    onPointerDown={(e) => {
                      if (stickerManage) return;
                      /*
                          用户 m07934 第 1 条：「长按编辑改成和气泡一样的，滑动时不触发，
                          只有固定按的时候触发」。所以按下记坐标，**手指一动就取消**；
                          按住不动到 420ms 才进管理态（比原来的 550ms 好按）。
                        */
                      const sx = e.clientX;
                      const sy = e.clientY;
                      const cancel = () => {
                        window.clearTimeout(timer);
                        window.removeEventListener("pointermove", onMove);
                        window.removeEventListener("pointerup", cancel);
                        window.removeEventListener("pointercancel", cancel);
                      };
                      const onMove = (ev: PointerEvent) => {
                        if (Math.abs(ev.clientX - sx) > 8 || Math.abs(ev.clientY - sy) > 8) {
                          cancel();
                        }
                      };
                      const timer = window.setTimeout(() => {
                        longPressedRef.current = true;
                        setStickerManage(true);
                        setStickerPick([s.id]);
                        cancel();
                      }, 420);
                      window.addEventListener("pointermove", onMove);
                      window.addEventListener("pointerup", cancel, { once: true });
                      window.addEventListener("pointercancel", cancel, { once: true });
                    }}
                    className={cn(
                      "sticker-cell",
                      stickerManage && "sticker-manage",
                      picked && "sticker-cell-on",
                    )}
                  >
                    <img src={s.url} alt="" loading={index < 10 ? "eager" : "lazy"}
                      decoding="async" className="size-full object-contain" />
                    {picked && <span className="sticker-tick">✓</span>}
                  </button>
                );
              }}
            >
              {customStickers.length === 0 && (
                <p className="col-span-5 px-2 py-6 text-center text-[11px] leading-5 text-muted">
                  还没有表情包。点右上「＋ 导入」选几张图；
                  <br />
                  文件名里带中文的（比如「无语_气死了.gif」）会自动分到「无语」那组。
                </p>
              )}
            </StickerGrid>

            {/*
              「移到分组」的组名选择（管理态下点「移到分组」才出现）
            */}
            {stickerManage && stickerGroupMenu && (
              <div className="sticker-groups">
                {[DEFAULT_STICKER_GROUP, ...stickerGroupList(customStickers, stickerGroups)]
                  .filter((g, i, a) => a.indexOf(g) === i)
                  .map((g) => (
                    <button
                      key={g}
                      type="button"
                      className="sticker-group-item"
                      onClick={() => {
                        for (const id of stickerPick) useApp.getState().moveSticker(id, g);
                        setStickerPick([]);
                        setStickerGroupMenu(false);
                        setStickerManage(false);
                      }}
                    >
                      {g}
                      <span className="ml-1 text-[9px] opacity-60">
                        {
                          customStickers.filter((x) => (x.group || DEFAULT_STICKER_GROUP) === g)
                            .length
                        }
                      </span>
                    </button>
                  ))}
              </div>
            )}

            {/*
              「新建分组」：输入名字，选中的这些图直接归进去
            */}
            {stickerManage && stickerNewGroup && (
              <div className="sticker-newgroup">
                <input
                  value={stickerNewGroupName}
                  onChange={(e) => setStickerNewGroupName(e.target.value)}
                  placeholder="分组名，比如 猫"
                  className="min-w-0 flex-1 bg-transparent text-[12px] outline-none"
                  autoFocus
                />
                <button
                  type="button"
                  className="shrink-0 rounded-full bg-ink px-3 py-1 text-[11px] text-ink-fg"
                  onClick={() => {
                    const g = stickerNewGroupName.trim();
                    if (!g) return;
                    useApp.getState().addStickerGroup(g);
                    for (const id of stickerPick) useApp.getState().moveSticker(id, g);
                    setStickerNewGroupName("");
                    setStickerNewGroup(false);
                    setStickerPick([]);
                    setStickerManage(false);
                  }}
                >
                  确定
                </button>
                <button
                  type="button"
                  className="shrink-0 text-[11px] text-muted"
                  onClick={() => {
                    setStickerNewGroup(false);
                    setStickerNewGroupName("");
                  }}
                >
                  取消
                </button>
              </div>
            )}

            {stickerManage ? (
              <div className="sticker-ops">
                <span className="shrink-0 text-[10.5px] text-subtle">
                  已选 {stickerPick.length} 张
                </span>
                <button
                  type="button"
                  className="sticker-op"
                  disabled={stickerPick.length === 0}
                  onClick={() => {
                    setStickerGroupMenu((v) => !v);
                    setStickerNewGroup(false);
                  }}
                >
                  移到分组
                </button>
                <button
                  type="button"
                  className="sticker-op"
                  disabled={stickerPick.length === 0}
                  onClick={() => {
                    setStickerNewGroup(true);
                    setStickerGroupMenu(false);
                  }}
                >
                  新建分组
                </button>
                <button
                  type="button"
                  className="sticker-op sticker-op-del"
                  disabled={stickerPick.length === 0}
                  onClick={() => {
                    for (const id of stickerPick) useApp.getState().removeSticker(id);
                    setStickerPick([]);
                  }}
                >
                  删除
                </button>
                <button
                  type="button"
                  className="sticker-op sticker-op-done"
                  onClick={() => {
                    setStickerManage(false);
                    setStickerPick([]);
                    setStickerGroupMenu(false);
                    setStickerNewGroup(false);
                  }}
                >
                  完成
                </button>
              </div>
            ) : (
              <p className="flex items-center justify-between px-1 pt-1 text-[10px] text-subtle">
                <span>导进来的图会按文件名自动分组</span>
                <span>点一下直接发 · 长按管理</span>
              </p>
            )}
          </div>
        )}

        {/*
          「正在修改」的那条提示（用户 m01893）：整页**只有这一个输入框**，
          所以这里只说明"发送 = 保存并重答"，再加一个「取消」。
        */}
        {editingText != null && (
          <div className="mb-1.5 flex items-center justify-between gap-2 rounded-2xl border border-line bg-chip px-2.5 py-1.5">
            <span className="truncate text-[11px] text-muted">
              正在修改这一条 · 发送就是「保存并重答」
            </span>
            <button
              type="button"
              className="shrink-0 rounded-full border border-line px-2 py-0.5 text-[11px] text-muted"
              onClick={() => {
                replaceText("");
                saveDraft();
                onCancelEdit?.();
              }}
            >
              取消
            </button>
          </div>
        )}

        <textarea
          ref={ta}
          /* 用户 m04807 / m04808："就是把输入框拉长，就是让它的长度变长一些，高度还是保持不变，
             还是两行。一行是打字，一行是按键。" + "稍微拉长一点点就行了。"
             → 不动高度（保持一行字 + 一行按键），只把整条往两侧放一点点：
             外层 dock 的左右内缩 8→3、这层的 px-1.5→px-1，卡片比原来长 14px。 */
          rows={1}
          aria-label="消息输入框"
          enterKeyHint="enter"
          disabled={disabled}
          /*
            一碰输入框就把上面那些浮层（＋附件面板 / 模型与推理等级卡 / 表情包）收掉。
            用户 m04469 第 2 条："我点开加号选图片，然后又点对话框要打字，
            但这个卡片只能点一下空白处才消失" —— 点输入框的意图是打字，
            浮层留在原地只会把输入框顶出可视区。
          */
          onFocus={closeAll}
          onInput={(event) => {
            syncText(event.currentTarget.value);
            queueDraft();
          }}
          /*
            ⚠️ 这里原来挂了一对 onFocus/onBlur 去收放底部导航（keyboardUp）。
            整个机制**已删除** —— 用户说了不止一次：
              "我点开键盘之后导航栏没有了，中间空了一块，
               退出键盘之后要点一下界面才出现导航栏，
               能不能直接就让导航栏不消失"
            真相是：收下去换来的那块地方**本来就是空的**，什么也没省。
            现在导航栏常驻，键盘开开关关都不受影响。
          */
          onPaste={(e) => {
            const files = Array.from(e.clipboardData?.files ?? []);
            if (files.length) {
              e.preventDefault();
              void pickFiles(files);
            }
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder={roleName ? `对${roleName}说…` : `和${aiName}聊聊…`}
          className="min-h-9 w-full resize-none bg-transparent px-3 py-2 text-[16px] text-fg outline-none placeholder:text-subtle"
        />
        {queuedCount > 0 && <p className="px-3 text-[11px] text-subtle" role="status">已收下 {queuedCount} 条，合并后自动处理</p>}
        <div className="flex items-center gap-1.5 px-1 pb-1">
          <div className="relative">
            <button
              type="button"
              aria-label="添加"
              onClick={() => {
                setPlusOpen((v) => !v);
                setModelOpen(false);
                setStickerOpen(false);
              }}
              className="k-add-action k-add-action--composer"
            >
              <Plus className="size-5" strokeWidth={1.75} />
            </button>
            {plusOpen && (
              <div
                className={cn(
                  "glass-menu absolute bottom-13 left-0 z-20 w-44 overflow-hidden rounded-2xl border border-line py-1",
                  solidPaper && "paper-card",
                )}
              >
                <FileButton
                  ariaLabel="选择图片"
                  accept="image/*"
                  multiple
                  className="w-full justify-start px-3 py-2.5 text-sm"
                  onPick={(files) => void pickFiles(files)}
                >
                  图片
                </FileButton>
                <FileButton
                  ariaLabel="选择文件"
                  multiple
                  className="w-full justify-start px-3 py-2.5 text-sm"
                  onPick={(files) => void pickFiles(files)}
                >
                  文件
                </FileButton>
                {/*
                  用户 m07644："这个加号里塞了这么多没用的，把录音、表情、附加说明、
                  插件和 MCP、已保存文档都删了" —— 所以这里只剩图片和文件两件，
                  别再加回去（录音在右边的语音键、表情在自己的键、文档在工具区）。
                */}
              </div>
            )}
          </div>
          <div className="relative min-w-0 flex-1">
            {/*
              用户 m07473（原话）：
                "对话框高度长度都不变，里面有四个组件，一个加号，一个模型，
                 强度和他合并，还有一个表情包按键和一个语音，所有的位置都不变"

              所以这里**只占一格**：原来"模型"和"推理"两颗胶囊合成一颗，
              分成上下两行（上行模型名、下行推理档），空出来的那一格给表情键。
              点这颗胶囊才弹出第一层菜单（模型 / 推理等级），再点才是具体选项。

              ⚠️ 别把它拆回两颗、也别挪到输入框上方 —— 位置必须还是原来那格。
            */}
            <button
              type="button"
              onClick={() => {
                setModelOpen((v) => !v);
                setReasonOpen(false);
                setPlusOpen(false);
                setStickerOpen(false);
              }}
              aria-label={selection.plan ? "ChatGPT 计划模型" : "模型与推理等级"}
              className="k-chat-ctl flex h-8 w-full flex-col items-start justify-center gap-px rounded-2xl px-2.5 text-left"
            >
              <span className="flex w-full items-center gap-1">
                <span className="truncate font-mono text-[10.5px] leading-none text-fg">
                  {selection.label || "未选模型"}
                </span>
                <ChevronDown className="ml-auto size-3 shrink-0 text-muted" />
              </span>
              <span className="truncate text-[9px] leading-none text-muted">
                {selection.plan ? "ChatGPT 计划" : `推理 · ${getModel(model).label}`}
              </span>
            </button>

            {/*
              第一层（用户 m07473 的"三级弹层"）：只列两件事 ——
              模型 / 推理等级，各自右侧一个 ›。点哪一项才展开第二层。
            */}
            {modelOpen && (
              <div
                className={cn(
                  "glass-menu absolute bottom-13 left-0 z-20 w-full overflow-hidden rounded-2xl border border-line py-1",
                  solidPaper && "paper-card",
                )}
              >
                <button
                  type="button"
                  onClick={() => {
                    setModelOpen(false);
                    setModelPickOpen(true);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-left"
                >
                  <span className="w-14 shrink-0 text-[12px] text-muted">模型</span>
                  <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]">
                    {selection.label || "未选模型"}
                  </span>
                  <ChevronRight className="size-3.5 shrink-0 text-muted" />
                </button>
                {!selection.plan && <button
                  type="button"
                  onClick={() => {
                    setModelOpen(false);
                    setReasonOpen(true);
                  }}
                  className="flex w-full items-center gap-2 border-t border-line px-3 py-2.5 text-left"
                >
                  <span className="w-14 shrink-0 text-[12px] text-muted">推理等级</span>
                  <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">
                    {getModel(model).label}
                  </span>
                  <ChevronRight className="size-3.5 shrink-0 text-muted" />
                </button>}
              </div>
            )}

            {/*
              第二层：模型列表 —— **从中间弹出的居中模态弹层**（用户："模型很多时列表铺满
              页面、滑不动、屏幕外的选不到"；明确否决了底部弹层）。所以：
                · 遮罩 + 居中卡片，列表自己滚（卡片限高 70vh）
                · 顶上搜索框按名字过滤，不用在几十个名字里翻
                · 当前模型整行反色（.data-pill）+ 打勾
                · 点一行就用它并关掉
              ⚠️ 必须 portal 到 body：输入条那一层带 backdrop-filter，
              祖先一旦有 filter/transform，position: fixed 会退化成"相对祖先定位"。
            */}
            {modelPickOpen &&
              createPortal(
                <div
                  className="fixed inset-0 z-[120] flex items-center justify-center px-4"
                  role="dialog"
                  aria-modal="true"
                  aria-label="选择模型"
                >
                  <button
                    type="button"
                    aria-label="关闭"
                    onClick={() => setModelPickOpen(false)}
                    className={cn("absolute inset-0", liquid ? "lq-dialog-scrim" : "bg-black/45")}
                  />
                  <div
                    className={cn(
                      "aster-pop relative flex max-h-[70vh] w-full max-w-sm flex-col overflow-hidden rounded-3xl border border-line shadow-[0_20px_60px_rgba(30,20,12,.35)]",
                      solidPaper && "paper-card",
                      liquid && "lq-dialog",
                    )}
                    data-contrast=""
                  >
                    <div className="flex items-start justify-between gap-2 px-4 pb-2 pt-3.5">
                      <div className="min-w-0">
                        <p className="text-[14px] font-semibold text-fg">用哪个模型</p>
                        <p className="mt-0.5 text-[11px] text-muted">
                          {selection.plan ? "ChatGPT 计划 · " : ""}{selection.models.length} 个可选
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-label="关闭"
                        onClick={() => setModelPickOpen(false)}
                        className="flex size-7 shrink-0 items-center justify-center rounded-full bg-chip text-muted"
                      >
                        <X className="size-4" />
                      </button>
                    </div>

                    <div className="px-4 pb-2">
                      <div
                        className="flex h-9 items-center gap-1.5 rounded-xl border border-line px-2.5"
                        data-opt=""
                      >
                        <Search className="size-3.5 shrink-0 text-muted" />
                        <input
                          value={modelPickQuery}
                          onChange={(e) => setModelPickQuery(e.target.value)}
                          placeholder="搜索模型名…"
                          aria-label="搜索模型"
                          className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-fg outline-none placeholder:text-subtle"
                        />
                        {modelPickQuery.trim() && (
                          <button
                            type="button"
                            aria-label="清空搜索"
                            onClick={() => setModelPickQuery("")}
                            className="shrink-0 text-muted"
                          >
                            <X className="size-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* min-h-0 + flex-1 + overflow-y-auto：搜索框和底部说明固定，只有列表滚 */}
                    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-1">
                      {selection.models.length === 0 ? (
                        <div className="px-2 py-2.5">
                          <p className="text-[12px] leading-5 text-muted">
                            还没配模型 —— 要先告诉 Yisle 用哪家、用哪个模型。
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              setModelPickOpen(false);
                              void navigate({ to: "/me" });
                            }}
                            className="mt-2 rounded-full bg-chip px-3 py-1.5 text-[12px] font-medium"
                          >
                            {selection.plan ? "去「我的 → ChatGPT 计划」设置" : "去「我的 → 自定义上游」配"}
                          </button>
                        </div>
                      ) : modelPickShown.length === 0 ? (
                        <p className="py-6 text-center text-[12px] text-subtle">
                          没有匹配「{modelPickQuery.trim()}」的模型
                        </p>
                      ) : (
                        modelPickShown.map(({ id, label }) => {
                          const active = id === selection.model;
                          return (
                            <button
                              key={id}
                              type="button"
                              onClick={() => {
                                patch(selection.plan ? { chatGptPlanModel: id } : { upstreamModel: id });
                                setModelPickOpen(false);
                                setModelPickQuery("");
                              }}
                              className={cn(
                                "flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2.5 text-left transition-colors",
                                active ? "data-pill" : "text-fg active:bg-chip",
                              )}
                            >
                              <span className="truncate font-mono text-[12.5px]">{label}</span>
                              {active && <Check className="size-3.5 shrink-0" />}
                            </button>
                          );
                        })
                      )}
                    </div>

                    <p className="border-t border-line px-4 py-2 text-[10.5px] leading-4 text-muted">
                      {selection.plan ? "来自你已连接的 ChatGPT 账号。" : "这里列的是你上游真实可用的模型名（在「我的 → 自定义上游」里拉取或手填）。"}
                    </p>
                  </div>
                </div>,
                document.body,
              )}

            {/* 第二层：推理等级 */}
            {reasonOpen && !selection.plan && (
              <div
                className={cn(
                  "glass-menu absolute bottom-13 left-0 z-20 w-full overflow-hidden rounded-2xl border border-line py-1",
                  solidPaper && "paper-card",
                )}
              >
                {MODELS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setModel(m.id);
                      setReasonOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left",
                      m.id === model ? "data-pill" : "text-fg active:bg-chip",
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block text-[13px] font-medium">{m.label}</span>
                      <span className="mt-0.5 block text-[11px] text-subtle">{m.subtitle}</span>
                    </span>
                    {m.id === model && <Check className="size-3.5 shrink-0" />}
                  </button>
                ))}
                <p className="border-t border-line px-3 py-2 text-[11px] leading-4 text-muted">
                  决定想多深、以及单次最大输出。跟上面那个模型名是两件事。
                </p>
              </div>
            )}
          </div>
          {/* 第四格左边这一格：表情（用户 m07473："一个表情包按键"） */}
          <button
            type="button"
            aria-label="表情"
            onClick={() => {
              setStickerOpen((v) => !v);
              setPlusOpen(false);
              setModelOpen(false);
              setReasonOpen(false);
            }}
            data-active={stickerOpen || undefined}
            className="k-chat-ctl flex size-8 shrink-0 items-center justify-center rounded-full text-accent"
          >
            <Smile className="size-5" strokeWidth={1.7} />
          </button>
          <button
            type="button"
            aria-label={recMs !== null ? "松开发送语音" : "按住说话"}
            disabled={disabled}
            onPointerDown={micDown}
            onPointerMove={micMove}
            onPointerUp={micUp}
            onPointerCancel={(e) => finishVoiceHold(e.pointerId, true)}
            onLostPointerCapture={(e) => finishVoiceHold(e.pointerId, true)}
            onContextMenu={(e) => e.preventDefault()}
            data-active={recMs !== null || undefined}
            className="k-chat-ctl flex size-8 shrink-0 touch-none select-none items-center justify-center rounded-full text-ink"
            style={{ WebkitTouchCallout: "none" }}
          >
            {recMs !== null ? (
              <Square className="size-4 fill-current" />
            ) : (
              <Mic className="size-5" strokeWidth={1.9} />
            )}
          </button>
          <button
            type="button"
            aria-label={showStop ? "停止回复" : "发送"}
            onMouseDown={(e) => e.preventDefault()}
            disabled={!streaming && (disabled || readingFiles || !hasContent)}
            onClick={() => { if (showStop) onStop?.(); else submit(); }}
            className="flex size-8 items-center justify-center rounded-full bg-ink text-ink-fg disabled:opacity-50"
          >
            {showStop ? (
              <span className="size-3.5 rounded-sm bg-ink-fg" />
            ) : (
              <ArrowUp className="size-5" strokeWidth={2.2} />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

