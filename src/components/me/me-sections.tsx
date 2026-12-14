import type { VoiceGroup, VoiceOption } from "@/lib/voice-catalog";
import { MiniMaxVoiceSettings } from "./minimax-voice-settings";
import { foregroundResponseOn } from "@/lib/foreground-response-settings";
import { BackgroundAutonomySetting } from "./background-autonomy-setting";
import { MessageCapsuleSettings } from "./message-capsule-settings";
import { ModelUpstreamSettings } from "./model-upstream-settings";
import { usesChatGptPlan } from "@/lib/chatgpt-plan";
import { ChatMessageSettings } from "./chat-message-settings";
import { ChatDeliverySettings, ChatStickerSettings } from "./chat-delivery-settings";
import { summarizeUsage } from "@/lib/request-accounting";
import {
  MINIMAX_ASR_MODEL, MINIMAX_DEFAULT_VOICE, MINIMAX_TTS_MODELS, MINIMAX_VOICE_BASE, miniMaxModels,
} from "@/lib/minimax-voice";
import { listVoiceModels, voiceConfig, voiceProviderOf } from "@/lib/voice-service";
import { dsVoiceStatusHint, DS_SYSTEM_VOICES, DS_TTS_MODELS, designVoice } from "@/lib/dashscope";
import { createPortal } from "react-dom";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";
import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Check, ChevronRight, Search, X } from "lucide-react";
import { BackupSection } from "@/components/shared/backup-section";
import {
  localNotify,
  PERMISSION_LABEL,
  permissionStateAsync,
  requestPermission,
} from "@/lib/notify";
import { refreshPlaceAndWeather } from "@/lib/where-am-i";
import { IS_APP } from "@/lib/platform";
import { failedProbeResult, probeToolCalling, type ToolProbeResult } from "@/lib/tool-probe";
import { toolProtocolLabel } from "@/lib/tool-protocol";
import { speakTextAsync } from "@/lib/tts";
import { useApp } from "@/lib/store";
import { freeActivityOn } from "@/lib/wake-schedule";
import { cn } from "@/lib/utils";
import { resolveAiName } from "@/lib/branding";
import type { MeTab } from "./me-types";
import { STYLES } from "./me-options";
import { SpacePage } from "./space-page";
import { relShort } from "./me-format";
import { KButton, KOpt, KOpts, KSlider } from "@/components/ui-kit";
import { ProbeLine, Section, Group, Sub, Row } from "./me-widgets";
import { isSolid, materialOf } from "@/lib/material";

/**
 * 四个 tab 的区块 JSX（我的空间 / 模型与用量 / 数据 / 系统）。
 *
 * 四个 tab 共用**同一份状态与副作用**（都是 settings 里的字段），所以还是一个组件 —— 拆开就得把几十个状态用 props 传下去，更容易出错。
 * 想再拆，先把状态抽成一个 hook（见 design/ARCHITECTURE.md 的 D2 备注）。
 */
export function MeSections({ tab }: { tab: MeTab }) {
  const [geoBusy, setGeoBusy] = useState(false);
  const [geoMsg, setGeoMsg] = useState("");
  /**
   * 语音服务的提示（用户 m10539："这个安卓底层的弹窗没做适配"）。
   *
   * 原来成功/失败都走 `window.alert()` —— 在 WebView 里它会被渲染成**安卓系统原生对话框**
   * （白色卡片 + OK），跟这个 App 的玻璃质感完全不搭，还挡内容。
   * 改成页内一行提示：不遮挡、可复制、失败时长文案能躺着读完。
   */
  const [voiceMsg, setVoiceMsg] = useState("");
  const [voicePreviewMsg, setVoicePreviewMsg] = useState("");
  const [voicePreviewBusy, setVoicePreviewBusy] = useState(false);
  /** 浏览器里能选的音色（App 里由系统引擎决定，所以是空数组） */
  /**
   * 语音服务里"能被选"的模型（拉取后才有）。
   *
   * 用户 m10620："这个模型他自动就写上了，我也换不了" —— 一格纯文本输入框，
   * 手打一长串 `FunAudioLLM/CosyVoice2-0.5B` 在手机上很折磨。拉到清单后
   * 直接给一排可点的按钮，点一下就是换引擎。
   */
  const [voiceModels, setVoiceModels] = useState<string[]>([]);
  /**
   * **弹层选择器**（用户 m10646："拉取不要做成列出来的，改成弹层选择，就跟之前做的
   * 聊天页面的模型选择那种"）。`voicePick` 是正在挑哪一格。
   */
  const [voicePick, setVoicePick] = useState<null | "asr" | "tts" | "voice">(null);
  useBodyScrollLock(!!voicePick);
  /** 我的空间里哪一组是展开的（null = 全收起，一屏能看完） */
  const [voicePickQuery, setVoicePickQuery] = useState("");
  /** ElevenLabs 点「拉取音色」拉回来的 voice_id 清单 */
  const [elevenVoices, setElevenVoices] = useState<string[]>([]);
  const [voiceOptions, setVoiceOptions] = useState<VoiceOption[]>([]);
  const [discoveredAsr, setDiscoveredAsr] = useState<string[]>([]);
  /**
   * 百炼：拉回来的**自定义音色**（声音复刻 / 声音设计建的嗓子）。
   * 系统音色是固定的那几个，不在这里。
   */
  const [dsVoices, setDsVoices] = useState<string[]>([]);
  const [dsVoiceStatus, setDsVoiceStatus] = useState<Record<string, string>>({});
  /** 捏嗓子面板（用户 m10844："实际上我就想要自己捏得"） */
  const [designOpen, setDesignOpen] = useState(false);
  /** 百炼那一档的「转文字借别家」小面板 */
  const [asrOpen, setAsrOpen] = useState(false);
  const [designDesc, setDesignDesc] = useState("");
  const [designPreview, setDesignPreview] = useState("");
  const [designBusy, setDesignBusy] = useState(false);
  const [designMsg, setDesignMsg] = useState("");
  const [designUrl, setDesignUrl] = useState("");
  const settings = useApp((s) => s.settings);
  const chatGptActive = usesChatGptPlan(settings);
  /* 纸世界 Step3 补：纯色材质下弹层全面纸化（用户 m00405），液态走自己的分支 */
  const solidPaper = isSolid(settings);
  /** 语音服务商（按地址认，和 voice-service 里同一套规则） */
  const voiceProvider = voiceProviderOf(settings.voiceBaseUrl ?? "");
  const miniMax = voiceProvider === "minimax" ? miniMaxModels(
    settings.voiceAsrModel, settings.voiceTtsModel, settings.voiceTtsVoice,
  ) : null;
  const miniMaxField = (key: "voiceAsrModel" | "voiceTtsModel" | "voiceTtsVoice") =>
    miniMax?.[({ voiceAsrModel: "asrModel", voiceTtsModel: "ttsModel", voiceTtsVoice: "voice" } as const)[key]];
  /** "听"单独配的那家有没有密钥（没有就跟随主配置） */
  const asrKey = (settings.voiceAsrApiKey ?? "").trim();
  // （定时任务/闹钟的列表入口已经挪到「玩乐 → 小日子」，这一页不再订阅 tasks）
  /** 今天的真实用量（来自每条请求记录的 token），替代原来那个假的额度百分比 */
  const requestLog = useApp((s) => s.requestLog);
  const usageToday = (() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const today = requestLog.filter((r) =>
      r.at >= start.getTime() && (!chatGptActive || r.upstream === "ChatGPT 计划"),
    );
    return today.length ? summarizeUsage(today) : null;
  })();
  const hydrationDone = useApp((s) => s.hydrated);
  // 配额重置时间是按「现在」算的 —— 服务端和客户端算出来必然不同，
  // 所以等服务端渲染过去之后再显示，避免水合失败。
  const hydrated = hydrationDone;
  const patch = useApp((s) => s.patchSettings);
  /** 这一轮对话实际走哪条通道（跟聊天那边**共用同一个判断**，别在这里再写一套） */
  const channel = toolProtocolLabel(settings);
  /** 上次探测是什么时候 —— 只在 hydration 之后显示（时间在服务端和客户端算出来不一样） */
  const probeAtText =
    hydrated && settings.toolProbeAt
      ? new Date(settings.toolProbeAt).toLocaleString("zh-CN", {
          month: "numeric",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "";

  // 通知相关状态（都在 effect 里读，避免 SSR / 客户端不一致）
  const [perm, setPerm] = useState<NotificationPermission | "unsupported" | "loading">("loading");
  const [toast, setToast] = useState("");
  const [probeBusy, setProbeBusy] = useState(false);
  const [probeResult, setProbeResult] = useState<ToolProbeResult | null>(null);

  /**
   * 探测上游认不认原生 `tools`（function calling）。
   *
   * 三条最小请求都在 `lib/tool-probe` 里，它自己吞掉所有失败
   * （超时 / 非 JSON / HTML 错误页），这里再兜一层 —— 万一它抛出来，
   * 这一页就白了，而这是用户唯一能自测上游的地方。
   */
  async function runToolProbe() {
    setProbeBusy(true);
    setProbeResult(null);
    try {
      const result = await probeToolCalling({
        baseUrl: settings.customBaseUrl,
        apiKey: settings.customApiKey,
        model: settings.upstreamModel,
      });
      setProbeResult(result);
      /**
       * ⭐ 结果要**存进设置**，不只是显示出来。
       *
       * 为什么：聊天那侧每次发请求前都要判断"这把上游能不能发 tools"，
       * 而探测结果原来只活在设置页的 useState 里 —— 一刷新就没了，
       * 于是聊天永远只能走文本协议（P2 接不上）。存进设置之后，
       * `shouldUseNativeTools()` 才读得到（见 lib/use-chat）。
       */
      patch({ toolProbeOk: result.ok, toolProbeAt: Date.now() });
    } catch (err) {
      setProbeResult(failedProbeResult(`探测没跑起来：${(err as Error).message || "未知错误"}`));
    } finally {
      setProbeBusy(false);
    }
  }

  useEffect(() => {
    if (tab !== "active") return;
    const refresh = () => void permissionStateAsync().then(setPerm);
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [tab]);

  async function testNotify() {
    const p = await requestPermission();
    setPerm(p);
    if (p !== "granted") {
      setToast("请在" + (IS_APP ? "系统" : "浏览器") + "设置中允许通知。");
      return;
    }
    const ok = await localNotify("Yisle", "通知测试");
    setToast(ok ? "测试通知已发送。" : "发送失败，请检查通知权限。");
  }

  /* ── 我的空间 ── */


  /**
   * 外观页（原「我的空间」）。
   *
   * 这是第一页按「标准件 + 一页一骨架」重做的设置页 —— 用户对着样张
   * `design/appearance-page.html` 说"欧克，动手吧"，长相照那张图来。
   *
   * 三条规矩（后面 5 页照这个来）：
   *   1. **只换骨架，逻辑一个不动**：`patch(...)` 的字段名、默认值、
   *      取值范围全照旧 —— 换的是 DOM 和外形，不是设置本身；
   *   2. 长相一律走 `.k-*`（KFold / KOpt / KOpts / KSlider / KButton），
   *      这一页里不再出现颜色、字号、圆角的具体数值；
   *   3. 每个展开区底部最多留**一句**说明（`.k-hint`）。
   *
   * 为什么原来的样子"没条理"：纯色下 `--aster-line` 是 transparent、
   * `--aster-surface` 就是页面底色 —— 卡片等于没有边界，整页只剩一片灰字
   * 加一堆长句。所以第一步不是加装饰，是**把每张卡变回一张纸**。
   */
  const spaceSections = <SpacePage />;

  /* ── 模型与用量 ── */

  const usageSections = (
    <>
      <ModelUpstreamSettings />
      <Section title={chatGptActive ? "今天的 ChatGPT 用量" : "今天用掉的"}>
        <div className="flex flex-col gap-1 py-1">
          {usageToday ? (
            <>
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-[15px] font-medium">今天 {usageToday.count} 次请求</p>
                <p className="shrink-0 text-[12px] text-muted">
                  输入 {usageToday.known ? usageToday.prompt.toLocaleString() : "未返回"} · 输出{" "}
                  {usageToday.outputKnown ? usageToday.completion.toLocaleString() : "未返回"}
                </p>
              </div>
              <p className="mt-1.5 text-[12px] text-muted">
                {usageToday.hitRate === undefined ? "缓存命中率未返回" :
                  `缓存命中 ${usageToday.cached.toLocaleString()}（${Math.round(usageToday.hitRate)}%）`}
              </p>
            </>
          ) : (
            <p className="text-[13px] text-subtle">{chatGptActive ? "今天还没有 ChatGPT 请求。" : "今天还没发过消息。"}</p>
          )}
          <p className="mt-2 text-[12px] leading-5 text-muted">
            这里记录上游返回的用量。ChatGPT 计划剩余额度请在 ChatGPT 的「设置 → 用量」查看。
          </p>
        </div>
      </Section>

      {/*
        「当前模型」那一块**已删除**（用户要求）。
        原因：对话框里已经加了推理档位选择器（快答/均衡/深思），这里再放一套就是重复的
        —— 两处都能改，改哪儿都容易漏，而且用户根本不知道以哪个为准。
        现在**唯一入口在对话框**（输入框右边那个「均衡 ⌄」）。
        注意：`settings.defaultModel` 这个字段还留着（新会话会读它做默认），
              只是不再有界面去改它；对话框改变的是当前会话用的 model。
      */}

      <Section title="上下文与内存">
        <Link
          to="/memory"
          className="flex items-center justify-between gap-3 rounded-[var(--k-card-radius)] px-3.5 py-3"
        >
          <span className="min-w-0">
            <span className="block text-[13px] font-medium">预算 · 缓存 · 存储</span>
            <span className="mt-0.5 block text-[11px] text-muted">
              上下文 {settings.contextBudget} tokens · 保留最近 {settings.keepRecent} 条
            </span>
            <span className="mt-0.5 block text-[11px] text-subtle">
              缓存命中率、思考链保留、本地占用都在这一页
            </span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted" />
        </Link>
      </Section>

      {/* 工具调用探测：下一版要用原生 tools 干活，先得知道这把上游认不认 */}
      <Section title="工具调用（原生 tools）">
        <p className="mb-2 text-[12px] leading-5 text-muted">
          Yisle 用「原生工具调用」干活 —— 但这件事实在取决于上游：有的中转会把工具调用
          吞掉、变成一坨普通文字，有的直接报错（还有的只跟流式一起给）。点一下测出来，再决定怎么接。
          <br />
          用的就是上面那三格（地址 / 密钥 / 模型名），密钥只在本机这次请求里用。
        </p>
        {/* 现在到底走哪条通道 —— 不写清楚的话，用户永远不知道自己处在哪个状态 */}
        <div className="mb-2 flex flex-col gap-2">
          <p className="text-[12px] leading-5">
            现在走的是：
            <span className="font-medium">
              {channel.native ? "原生工具调用" : "正文里的动作块（保底那套）"}
            </span>
          </p>
          <p className="mt-1 text-[11px] leading-4 text-muted">
            {channel.text}
            {!channel.native && probeAtText ? `（上次测于 ${probeAtText}）` : ""}
          </p>
          <div className="mt-2 grid grid-cols-3 gap-1">
            {(
              [
                ["auto", "自动"],
                ["native", "原生"],
                ["text", "保底"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                data-opt={(settings.toolProtocol ?? "auto") === id ? undefined : ""}
                onClick={() => patch({ toolProtocol: id })}
                className={cn(
                  "rounded-full px-3 py-2 text-[12px] font-medium",
                  (settings.toolProtocol ?? "auto") === id && "data-pill",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          disabled={
            !settings.customBaseUrl.trim() ||
            !settings.customApiKey.trim() ||
            !settings.upstreamModel.trim() ||
            probeBusy
          }
          onClick={runToolProbe}
          data-opt=""
          className="h-11 w-full rounded-[var(--k-card-radius)] px-3.5 text-[13px] font-medium disabled:opacity-40"
        >
          {probeBusy ? "正在问上游，稍等…（最多 20 秒）" : "测一测这个上游支不支持工具调用"}
        </button>
        {probeResult && !probeBusy && (
          <div className="mt-2 flex flex-col gap-2">
            <ProbeLine label="认 tools 参数" pass={probeResult.nonStreamToolCall} />
            <ProbeLine label="流式下能识别到工具调用" pass={probeResult.streamToolCall} />
            <ProbeLine label="一次能返回多个工具调用" pass={probeResult.multiToolCall} />
            <p className="mt-1.5 text-[12px] text-muted">耗时 {probeResult.latencyMs} ms</p>
            <p
              className={cn(
                "mt-1.5 text-[12px] leading-5",
                probeResult.ok ? "text-muted" : "text-warn",
              )}
            >
              {probeResult.ok
                ? probeResult.error
                  ? `整体能用，但有一处要留意：${probeResult.error}`
                  : "整体能用 —— 可以按原生工具调用来做。"
                : (probeResult.error ?? "没测出结果，换个地址或模型再试试。")}
            </p>
            {probeResult.rawSnippet && (
              <details className="mt-2">
                <summary className="cursor-pointer text-[11px] text-subtle">看原始返回片段</summary>
                <pre className="mt-1.5 max-h-56 overflow-auto rounded-xl bg-elevated p-2 text-[11px] leading-4 whitespace-pre-wrap text-muted">
                  {probeResult.rawSnippet}
                </pre>
              </details>
            )}
          </div>
        )}
      </Section>
    </>
  );

  /* ── 数据（备份 / 恢复） ── */

  /**
   * 这一页**只有**备份恢复。
   *
   * 记忆库、世界书已经归到「AI 概览」那一层了（`/core` 的「往下看」四项），
   * 这里不再放一份 —— 同一个入口出现两次，用户会以为是两个不同的地方。
   */
  const dataSections = <BackupSection bare />;

  /* ── 系统 ── */

  <div className="sys-list">
    {/*
        「定时任务」那一段**已挪到「玩乐 → 小日子 → 定时任务」**
        （跟闹钟一起挪的，用户要求，理由是"这样看着分类更准一点"）。
        这一页不再重复。
      */}
  </div>;
  /**
   * 「系统」原页里的五块，抽成对象：现在它们分别属于新的五个二级页
   * （对话 / 主动与通知 / 语音 / 隐私与数据 / 关于与高级）。
   * 分派在文件最末尾，旧 tab 仍在，改完页面后可以整块删掉。
   */
  /**
   * 「系统」原页里的五块，现在分别是五个二级页的正文。
   *
   * 为什么拆成 `{ title, value, order, body }` 而不是整块 JSX：
   * 用户要求「对话 / 主动与通知 / 语音 点进去直接把里面的东西铺开」——
   * 整块 JSX 没法去掉外壳再复用内容，所以把标题和正文分开，壳由页面自己拼：
   * 对话页三个分类各一张卡，其他页把正文直接摆进一张卡。
   * 旧 tab `/system` 仍然把它们还原成可折叠的 Group，等旧页删掉一起走。
   */
  const sysGroups = {
    chat: {
      title: "聊天",
      value: "思考链 · 说话方式 · 表情包",
      order: 4,
      body: (
        <>
          <Sub title="思考链">
            {/* 只留「显示」—— 「保存思考链」已去掉：
            思考过程回复时你当场就能看到，再存一份纯占地方（用户明确要求删）。 */}
            <Row
              label="显示思考过程"
              checked={settings.showThinking}
              onChange={(v) => patch({ showThinking: v })}
            />
            {/*
          这两项原来在「我的空间 → 个性化」里（最大输出长度 + 回复风格），
          用户要求挪到思考链这边：
          "思考链的最大输出长度和模型回复风格放思考链那里，不要放在个性化那里"。
          它们本来就跟"思考多深 / 回答多长"是一回事，放这儿更贴。
        */}
            <p className="k-sect__title mt-4">最大输出长度</p>
            <KOpts cols={2}>
              {[
                { v: 0, label: "跟随档位" },
                { v: 8192, label: "8192" },
                { v: 16384, label: "16384" },
                { v: 32768, label: "32768" },
              ].map((o) => (
                <KOpt
                  key={o.v}
                  active={settings.maxTokens === o.v}
                  onClick={() => patch({ maxTokens: o.v })}
                >
                  {o.label}
                </KOpt>
              ))}
            </KOpts>

            <p className="k-sect__title mt-4">回复风格</p>
            <KOpts cols={4}>
              {STYLES.map((s) => (
                <KOpt
                  key={s.id}
                  active={settings.replyStyle === s.id}
                  onClick={() => patch({ replyStyle: s.id })}
                >
                  {s.label}
                </KOpt>
              ))}
            </KOpts>
          </Sub>

          {/* 引用：她引他 / 他引她，一个总开关（用户 m00490 的补开关） */}
          <Sub title="引用">
            <Row
              label="引用消息"
              checked={settings.quoteEnabled !== false}
              onChange={(v) => patch({ quoteEnabled: v })}
            />
          </Sub>

          {/* 分句、逐条发送节奏、合并等待和正文清理。 */}
          <ChatDeliverySettings />

          <ChatStickerSettings />
        </>
      ),
    },
    notify: {
      title: "主动与通知",
      value: "消息提醒与自主活动",
      order: 1,
      body: (
        <>
          <Sub title="消息提醒">
            <Row
              label="通知"
              hint="控制消息胶囊和系统通知。"
              checked={settings.notifications}
              onChange={(v) => {
                patch({ notifications: v });
                if (v) void requestPermission().then(setPerm);
              }}
            />
            {settings.notifications && (
              <div className="k-hstack">
                <p className="k-hint">系统权限 · {perm === "loading" ? "读取中…" : PERMISSION_LABEL[perm]}</p>
                <KButton onClick={() => void testNotify()}>测试通知</KButton>
              </div>
            )}
            {settings.notifications && toast && <p className="k-hint" role="status">{toast}</p>}
            {settings.notifications && <MessageCapsuleSettings />}
          </Sub>

          <Sub title="自主行为">
            <Row
              label="前台主动回应"
              hint="发布动态或保存日记后可回应，也可根据近期活动开口。"
              checked={foregroundResponseOn(settings)}
              onChange={(v) => patch({ foregroundResponseEnabled: v })}
            />
            <BackgroundAutonomySetting />
            <Row
              label="自由活动"
              hint="App 打开时，他可以逛花园、发动态或写信。"
              checked={freeActivityOn(settings)}
              onChange={(v) => patch({ freeActivityEnabled: v })}
            />
            <Row
              label="每日日记"
              hint="每天 20:30 后，尚未写日记时可补写。"
              checked={settings.diaryReminders}
              onChange={(v) => patch({ diaryReminders: v })}
            />
            <p className="k-hint">
              {IS_APP ? "定时任务到点发本地提醒，点开后执行。" : "定时任务在页面打开时执行。"}
            </p>
          </Sub>
        </>
      ),
    },
    weather: {
      title: "天气与定位",
      value: "自动定位 · 城市 · 单位",
      order: 3,
      body: (
        <>
          <Sub title="天气与定位">
            <Row
              label="让他知道你在哪、外面什么天气"
              checked={settings.geoEnabled}
              onChange={(v) => patch({ geoEnabled: v })}
            />

            {settings.geoEnabled && (
              <>
                {/* ── 手动指定地点：不依赖任何服务，永远可用 ── */}
                <p className="k-sect__title mt-4">你常待的地方</p>
                <input
                  value={settings.manualPlace}
                  onChange={(e) => patch({ manualPlace: e.target.value })}
                  placeholder="例如 北京市朝阳区"
                  aria-label="手动指定地点"
                  className="k-input"
                />

                {/* ── 和风天气：一次配好，定位（反查地名）和天气都能用 ── */}
                <p className="k-sect__title mt-4">和风天气</p>
                <input
                  value={settings.qweatherHost}
                  onChange={(e) => patch({ qweatherHost: e.target.value.trim() })}
                  placeholder="API Host · abcd1234.re.qweatherapi.com"
                  aria-label="和风 API Host"
                  className="k-input mb-2 font-mono"
                />
                <input
                  type="password"
                  value={settings.qweatherKey}
                  onChange={(e) => patch({ qweatherKey: e.target.value.trim() })}
                  placeholder="API Key"
                  aria-label="和风 API Key"
                  className="k-input font-mono"
                />

                {/* ── 现在在哪 / 什么天气 ── */}
                <div className="mt-3 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-3">
                    <span className="min-w-0 text-[12px] leading-5">
                      {settings.manualPlace.trim() ? (
                        <>
                          用手动地点：<span className="text-fg">{settings.manualPlace.trim()}</span>
                        </>
                      ) : settings.geoLabel ? (
                        <>
                          现在在<span className="text-fg">{settings.geoLabel}</span>
                          {/*
                        ⚠️ **来源必须写在脸上**（2026-11 用户原话："点刷新还是刷到了海南"）。
                        IP 猜的城市在国内移动网络下可能差几个省，不标明就会让人以为"定位坏了"，
                        而实际上"IP 猜的"和"系统定的"是两回事 —— 前者本来就不该当事实用。
                      */}
                          {settings.geoSource === "ip" ? (
                            <span className="text-warn">（按 IP 猜的，不可靠）</span>
                          ) : settings.geoSource === "system" ? (
                            <span className="text-subtle">（系统定的）</span>
                          ) : null}
                          {settings.geoAt ? ` · ${relShort(settings.geoAt)}` : ""}
                        </>
                      ) : (
                        "还没定位过"
                      )}
                      {settings.weatherText && (
                        <>
                          <br />
                          外面：<span className="text-fg">{settings.weatherText}</span>
                          {settings.weatherAt ? ` · ${relShort(settings.weatherAt)}` : ""}
                        </>
                      )}
                    </span>
                    <KButton
                      disabled={geoBusy}
                      onClick={() => {
                        /*
                      开关关着的时候**必须明说**，不能什么都不发生。
                      用户实测："天气也是填完之后也没有动静，能不能调用，
                      不清楚，也没有保存和错误提示" —— 就是这里的锅：
                      原来 refreshPlaceAndWeather 直接返回一个 ok:false，
                      而按钮那边对"没反应"没有任何提示，看起来就像坏了。
                    */
                        if (!settings.geoEnabled) {
                          setGeoMsg(
                            "上面那个开关是关着的 —— 先打开它，地点和天气才会去查。（关着的时候不会发任何请求）",
                          );
                          return;
                        }
                        if (!settings.manualPlace.trim() && !settings.qweatherKey.trim()) {
                          setGeoMsg(
                            "还没有可用的方式：要么在「你常待的地方」填一个（最简单、不用联网），要么填上和风天气的 Key 和 API Host 用自动定位。",
                          );
                          return;
                        }
                        setGeoBusy(true);
                        setGeoMsg("");
                        void refreshPlaceAndWeather(true).then((r) => {
                          setGeoBusy(false);
                          if (r.ok) {
                            setGeoMsg(
                              r.weather
                                ? `已更新：${r.label} · ${r.weather}`
                                : `已更新地点：${r.label}${r.note ? `（${r.note}）` : ""}`,
                            );
                          } else {
                            setGeoMsg(r.reason);
                          }
                        });
                      }}
                      className="shrink-0"
                    >
                      {geoBusy ? "刷新中…" : "刷新"}
                    </KButton>
                  </div>
                  {geoMsg && <p className="mt-2 text-[11px] leading-4 text-subtle">{geoMsg}</p>}
                </div>
              </>
            )}
          </Sub>
        </>
      ),
    },
    voice: {
      title: "语音",
      value: "服务商 · 模型 · 音色",
      order: 2,
      body: (
        <>
          <Sub title="回复方式">
            <Row
              label="朗读回复"
              checked={settings.voiceReplies}
              onChange={(v) => patch({ voiceReplies: v })}
            />
            {/* 用语音气泡回（用户 m00296：点开=他可以发；你发语音或直接让他发一条时才会用） */}
            <Row
              label="用语音气泡回复"
              hint="你发语音、或直接让他「发条语音」时，他才用语音回；关掉就只发文字。"
              checked={settings.voiceBubbleReply !== "off"}
              onChange={(v) => patch({ voiceBubbleReply: v ? "whenVoice" : "off" })}
            />
          </Sub>

          {/*
          语音服务：两家分开（用户 m10646 要求的分法）。
          ⚠️ 安卓系统 TTS 已删 —— "试听像手机自带的 YOYO"就是它顶着，
          删掉之后合成失败会直说，不再冒充。
        */}
          <Sub title="语音服务">
            <div className="k-tabs">
              {[
                { k: "openai" as const, label: "1 · OpenAI 兼容" },
                { k: "elevenlabs" as const, label: "2 · ElevenLabs" },
                { k: "minimax" as const, label: "3 · MiniMax" },
              ].map((tab) => (
                <button
                  key={tab.k}
                  type="button"
                  data-active={tab.k === voiceProvider ? "true" : undefined}
                  onClick={() => {
                    if (tab.k === voiceProvider) return;
                    const previous = {
                      voiceBaseUrl: settings.voiceBaseUrl,
                      voiceApiKey: settings.voiceApiKey,
                      voiceAsrModel: settings.voiceAsrModel,
                      voiceTtsModel: settings.voiceTtsModel,
                      voiceTtsVoice: settings.voiceTtsVoice,
                    };
                    const saved = settings.voiceProviderProfiles ?? {};
                    const next = saved[tab.k];
                    patch({
                      voiceProviderProfiles: { ...saved, [voiceProvider]: previous },
                      voiceBaseUrl: next?.voiceBaseUrl || (tab.k === "elevenlabs"
                        ? "https://api.elevenlabs.io/v1"
                        : tab.k === "minimax" ? MINIMAX_VOICE_BASE : "https://api.siliconflow.cn/v1"),
                      voiceApiKey: next?.voiceApiKey ?? "",
                      voiceAsrModel: next?.voiceAsrModel ?? (tab.k === "minimax"
                        ? MINIMAX_ASR_MODEL : tab.k === "elevenlabs" ? "scribe_v2" : ""),
                      voiceTtsModel: next?.voiceTtsModel ?? (tab.k === "minimax"
                        ? MINIMAX_TTS_MODELS[0] : tab.k === "elevenlabs" ? "eleven_multilingual_v2" : ""),
                      voiceTtsVoice: next?.voiceTtsVoice ?? (tab.k === "minimax" ? MINIMAX_DEFAULT_VOICE : ""),
                    });
                    setVoiceModels([]);
                    setElevenVoices([]);
                    setVoiceOptions([]);
                    setDiscoveredAsr([]);
                    setDsVoices([]);
                    setDsVoiceStatus({});
                    setDesignMsg("");
                    setVoiceMsg("");
                    setVoicePreviewMsg("");
                  }}
                  className="k-tab"
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {voiceProvider === "dashscope" && (
              <p className="mt-2 text-[11px] text-muted">正在使用原有百炼配置。切换到 MiniMax 不会删除旧配置，也不会沿用百炼密钥。</p>
            )}
            {[
              { k: "voiceBaseUrl" as const, label: "地址", ph: "https://api.siliconflow.cn/v1" },
              { k: "voiceApiKey" as const, label: "密钥", ph: "sk-…", secret: true },
            ].map((f) => (
              <div key={f.k} className="mt-2 block">
                <span className="mb-1 block text-[11px] text-muted">{f.label}</span>
                <input
                  type={f.secret ? "password" : "text"}
                  value={(settings[f.k] as string | undefined) ?? ""}
                  onChange={(e) => {
                    patch({ [f.k]: e.target.value } as Partial<typeof settings>);
                    setVoiceModels([]);
                    setElevenVoices([]);
                    setVoiceOptions([]);
                    setDiscoveredAsr([]);
                    setVoiceMsg("");
                  }}
                  placeholder={f.ph}
                  className="k-input"
                />
              </div>
            ))}

            {[
              { k: "voiceAsrModel" as const, label: "转文字", pick: "asr" as const },
              { k: "voiceTtsModel" as const, label: "合成", pick: "tts" as const },
              { k: "voiceTtsVoice" as const, label: "音色", pick: "voice" as const },
            ]
              /* 百炼只接"说"，不接"听"：它那套转文字是另一个接口，这里不硬凑 */
              .filter((f) => !(voiceProvider === "dashscope" && f.k === "voiceAsrModel"))
              .map((f) => {
                const raw = miniMaxField(f.k) ?? (settings[f.k] as string | undefined) ?? "";
                const cur = voiceProvider === "elevenlabs" && f.pick === "asr" && (!raw || raw === "scribe_v1")
                  ? "scribe_v2" : raw;
                const display = f.pick === "voice" ? voiceOptions.find(v => v.id === cur)?.name || cur : cur;
                return (
                  <div key={f.k} className="mt-2 block">
                    <span className="mb-1 block text-[11px] text-muted">{f.label}</span>
                    <button
                      type="button"
                      data-opt=""
                      onClick={() => {
                        setVoicePick(f.pick);
                        setVoicePickQuery("");
                      }}
                      className="flex h-10 w-full items-center gap-2 rounded-[var(--k-card-radius)] px-3 text-left text-[12px] text-fg"
                    >
                      <span className="flex-1 truncate font-mono text-[11px]">
                        {display || "（点这里选）"}
                      </span>
                      <ChevronRight className="size-3.5 shrink-0 text-subtle" />
                    </button>
                  </div>
                );
              })}

            <p className="mt-2 flex items-center gap-1.5 text-[11px] leading-4 text-subtle">
              {miniMax ? (
                <span>{settings.voiceApiKey?.trim() ? "已填密钥 · 点「试听一句」验证朗读" : "填写 MiniMax 密钥后可试听"}</span>
              ) : (
                <><span className="size-1.5 rounded-full bg-emerald-500" />
                  正在用 {(settings.voiceTtsModel ?? "").split("/").pop() || "—"} ·{" "}
                  {(settings.voiceTtsVoice ?? "").trim() || "—"}
                </>
              )}
              {(() => {
                /**
                 * 音色状态（用户 m11120 的「合成失败」最可能就是它）：
                 * 刚用声音设计造出来的嗓子先是 DEPLOYING，要等几分钟才能合成。
                 * 不在这儿说，用户只会以为是我写坏了。
                 */
                const hint = dsVoiceStatusHint(
                  dsVoiceStatus[(settings.voiceTtsVoice ?? "").trim()],
                );
                return hint ? <span className="text-accent"> · {hint}</span> : null;
              })()}
            </p>

            <button
              type="button"
              data-opt=""
              className="k-input mt-2"
              onClick={async () => {
                setVoiceMsg(voiceProvider === "openai" || voiceProvider === "elevenlabs" ? "正在拉取…" : "正在拉取音色…");
                const active = voiceConfig();
                const r = await listVoiceModels(active);
                const current = voiceConfig();
                if (active?.baseUrl !== current?.baseUrl || active?.apiKey !== current?.apiKey) return;
                if (!r.ok) {
                  setVoiceMsg(r.reason);
                  return;
                }
                setVoiceModels(r.models);
                setElevenVoices(r.voices);
                setVoiceOptions(r.voiceOptions ?? []);
                setDiscoveredAsr(r.asrModels ?? []);
                /**
                 * **百炼**：`models` 是它固定的几个合成模型，
                 * `voices` 是你在控制台 / App 里捏出来的自定义音色（绑在这个模型上的）。
                 */
                if (voiceProvider === "dashscope") {
                  setDsVoices(r.voices);
                  setDsVoiceStatus(r.voiceStatus ?? {});
                  setVoiceMsg(
                    r.voices.length > 0
                      ? `这个模型下有你建的 ${r.voices.length} 个音色：点上面「音色」那一格挑一个。\n（系统音色也在那格里，和自定义的一起列。）`
                      : "没拉到自定义音色：系统音色照样能用，想捏一个就点下面的「捏一个嗓子」。",
                  );
                  return;
                }
                if (voiceProvider === "elevenlabs" || voiceProvider === "minimax") {
                  const mine = r.voiceOptions?.filter(v => v.group === "我的音色").length ?? 0;
                  const official = r.voiceOptions?.filter(v => v.group === "官方音色").length ?? 0;
                  const summary = `官方 ${official} · 我的 ${mine}`
                    + (voiceProvider === "elevenlabs" ? ` · 拉到 ${r.models.length} 个合成模型` : "");
                  setVoiceMsg([summary, ...(r.warnings ?? [])].join("\n"));
                  return;
                }
                const pick = (re: RegExp) => r.models.find((m) => re.test(m)) ?? "";
                const asr = pick(/sensevoice|whisper|asr|transcri/i);
                const tts = pick(/cosyvoice|tts|vits|speech/i);
                patch({
                  ...(asr ? { voiceAsrModel: asr } : {}),
                  ...(tts ? { voiceTtsModel: tts } : {}),
                } as Partial<typeof settings>);
                setVoiceMsg(
                  `拉到 ${r.models.length} 个语音相关的模型（聊天、画图的已滤掉）：\n` +
                    [asr && `· 转文字 → ${asr}`, tts && `· 合成 → ${tts}`]
                      .filter(Boolean)
                      .join("\n") +
                    "\n\n点上面那几格可以换；长名字不用手打。",
                );
              }}
            >
              {voiceProvider === "elevenlabs" ? "拉取模型和音色" : voiceProvider === "openai" ? "拉取可用模型" : "拉取音色"}
            </button>

            {voiceMsg && (
              <p
                className="mt-2 whitespace-pre-wrap break-all py-1 text-[11.5px] leading-5 text-muted"
                onClick={() => setVoiceMsg("")}
              >
                {voiceMsg}
              </p>
            )}

            {miniMax && <MiniMaxVoiceSettings config={voiceConfig()} activeVoice={miniMax.voice}
              onUse={(voice) => patch({
                voiceAsrModel: miniMax.asrModel, voiceTtsModel: miniMax.ttsModel, voiceTtsVoice: voice,
              })} />}
            {voiceProvider === "dashscope" && (
              <div className="mt-3 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => setAsrOpen((v) => !v)}
                  className="flex w-full items-center gap-2 text-left"
                >
                  <span className="flex-1 text-[12px] font-medium text-fg">
                    转文字（听）· 借别家
                  </span>
                  <span
                    className={cn(
                      "shrink-0 text-[10.5px]",
                      asrKey ? "text-emerald-600" : "text-subtle",
                    )}
                  >
                    {asrKey ? "已接上" : "未配置"}
                  </span>
                  <ChevronRight
                    className={cn(
                      "size-3.5 shrink-0 text-subtle transition-transform",
                      asrOpen && "rotate-90",
                    )}
                  />
                </button>
                {asrOpen && (
                  <>
                    <div className="mt-2 space-y-2">
                      <input
                        value={settings.voiceAsrBaseUrl ?? ""}
                        onChange={(e) => patch({ voiceAsrBaseUrl: e.target.value })}
                        placeholder="地址，如 https://api.siliconflow.cn/v1"
                        className="h-9 w-full rounded-[var(--k-card-radius)] bg-surface px-3 text-[12px] outline-none"
                      />
                      <input
                        type="password"
                        value={settings.voiceAsrApiKey ?? ""}
                        onChange={(e) => patch({ voiceAsrApiKey: e.target.value })}
                        placeholder="这家的密钥（和上面那个可以不一样）"
                        className="h-9 w-full rounded-[var(--k-card-radius)] bg-surface px-3 text-[12px] outline-none"
                      />
                      <input
                        value={settings.voiceAsrModel ?? ""}
                        onChange={(e) => patch({ voiceAsrModel: e.target.value })}
                        placeholder="模型，如 FunAudioLLM/SenseVoiceSmall"
                        className="h-9 w-full rounded-[var(--k-card-radius)] bg-surface px-3 text-[12px] outline-none"
                      />
                    </div>
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          patch({
                            voiceAsrBaseUrl: "https://api.siliconflow.cn/v1",
                            voiceAsrModel: "FunAudioLLM/SenseVoiceSmall",
                          })
                        }
                        data-opt=""
                        className="h-8 flex-1 rounded-xl border border-line text-[11.5px]"
                      >
                        填硅基流动的推荐值
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          patch({ voiceAsrApiKey: "", voiceAsrBaseUrl: "", voiceAsrModel: "" })
                        }
                        data-opt=""
                        className="h-8 w-16 rounded-xl border border-line text-[11.5px]"
                      >
                        清空
                      </button>
                    </div>
                    {asrKey && (
                      <p className="mt-2 flex items-center gap-1.5 text-[10.5px] text-emerald-600">
                        <span className="size-1.5 rounded-full bg-emerald-500" />
                        正在用 {(settings.voiceAsrModel ?? "").split("/").pop() || "默认模型"} 听
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

            {voiceProvider === "dashscope" && (
              <div className="mt-3 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => setDesignOpen((v) => !v)}
                  className="flex w-full items-center gap-2 text-left text-[12px] font-medium text-fg"
                >
                  <span className="flex-1">捏一个嗓子</span>
                  <ChevronRight
                    className={cn(
                      "size-3.5 text-subtle transition-transform",
                      designOpen && "rotate-90",
                    )}
                  />
                </button>
                {designOpen && (
                  <>
                    <textarea
                      value={designDesc}
                      onChange={(e) => setDesignDesc(e.target.value)}
                      rows={3}
                      placeholder="比如：二十五六岁的女生，声音偏轻，说话不快，尾音带一点笑意，像在耳边说话。"
                      className="mt-2 w-full resize-none rounded-[var(--k-card-radius)] bg-surface px-3 py-2 text-[12px] outline-none"
                    />
                    <input
                      value={designPreview}
                      onChange={(e) => setDesignPreview(e.target.value)}
                      placeholder="试听用哪句话（留空用默认的一句）"
                      className="mt-2 h-9 w-full rounded-[var(--k-card-radius)] bg-surface px-3 text-[12px] outline-none"
                    />
                    <button
                      type="button"
                      disabled={designBusy}
                      onClick={async () => {
                        const cfg = voiceConfig();
                        if (!cfg) {
                          setDesignMsg("先在上面把密钥填上。");
                          return;
                        }
                        setDesignBusy(true);
                        setDesignMsg("正在造，十几秒；造好会自动换成它。");
                        const r = await designVoice(
                          {
                            baseUrl: cfg.baseUrl,
                            apiKey: cfg.apiKey,
                            model: cfg.ttsModel,
                            voice: cfg.voice,
                          },
                          {
                            description: designDesc,
                            previewText: designPreview || undefined,
                          },
                        );
                        setDesignBusy(false);
                        if (!r.ok) {
                          setDesignMsg(r.reason);
                          return;
                        }
                        setDesignUrl(r.previewUrl ?? "");
                        patch({ voiceTtsVoice: r.voiceId });
                        setDesignMsg(
                          `造好了：${r.voiceId}${r.status === "OK" ? "" : "（还在审核，可能要等一会儿才能用）"}\n已经切成它，先听一下；不满意就改描述再造一个。`,
                        );
                      }}
                      className="mt-2 h-9 w-full rounded-[var(--k-card-radius)] bg-fg text-[12px] font-medium text-bg disabled:opacity-50"
                    >
                      {designBusy ? "正在造…" : "造一个，先听听"}
                    </button>
                    {designMsg && (
                      <p
                        onClick={() => setDesignMsg("")}
                        className="mt-2 whitespace-pre-wrap break-all py-1 text-[11.5px] leading-5 text-muted"
                      >
                        {designMsg}
                      </p>
                    )}
                    {designUrl && (
                      <button
                        type="button"
                        onClick={() => void new Audio(designUrl).play()}
                        data-opt=""
                        className="k-input mt-2"
                      >
                        ▶ 再听一遍刚造的那个
                      </button>
                    )}
                  </>
                )}
              </div>
            )}

            {voiceProvider === "dashscope" && (
              <Row
                label="按情绪念"
                checked={settings.voiceEmotionTags !== false}
                onChange={(v) => patch({ voiceEmotionTags: v })}
              />
            )}
          </Sub>

          <Sub title="语速与音调">
            <KSlider
              label="语速"
              value={settings.voiceRate}
              min={0.5}
              max={2}
              step={0.05}
              unit="×"
              onChange={(v) => patch({ voiceRate: v })}
            />
            <KSlider
              label="音调"
              value={settings.voicePitch}
              min={0.5}
              max={1.8}
              step={0.05}
              unit=""
              onChange={(v) => patch({ voicePitch: v })}
            />
            <div className="mt-3">
              <KButton
                variant="dashed"
                disabled={voicePreviewBusy || (miniMax !== null && !settings.voiceApiKey?.trim())}
                onClick={async () => {
                  if (voicePreviewBusy) return;
                  setVoicePreviewBusy(true);
                  setVoicePreviewMsg("正在合成…");
                  try {
                    const r = await speakTextAsync("你好，我是" + resolveAiName(settings.aiName) + "。", {});
                    setVoicePreviewMsg(r.ok ? "朗读试听成功" : `没读出来：${r.reason}`);
                  } finally {
                    setVoicePreviewBusy(false);
                  }
                }}
              >
                试听一句
              </KButton>
              {voicePreviewMsg && <p role="status" className="mt-2 text-[11px] text-muted">{voicePreviewMsg}</p>}
            </div>
          </Sub>

          {/*
          **弹层选择器**（用户 m10646："改成弹层选择，就跟之前做的聊天页面的模型选择那种"）。
          一次只列一类（转文字 / 合成 / 音色），带搜索框；点一下就是换掉。
        */}
          {voicePick &&
            (() => {
              const isEL = voiceProvider === "elevenlabs";
              const isDS = voiceProvider === "dashscope";
              const isMM = voiceProvider === "minimax";
              const asrList = isMM ? [MINIMAX_ASR_MODEL] : isEL
                ? discoveredAsr
                : voiceModels.filter((m) => /asr|whisper|sensevoice|transcri|paraformer/i.test(m));
              /**
               * 百炼的合成模型是**固定的几个**（不靠 /models 接口发现）；
               * 音色 = 系统音色 + 你在它那儿建的（复刻/设计）。
               */
              const ttsList = isMM ? MINIMAX_TTS_MODELS : isDS
                ? [...DS_TTS_MODELS]
                : isEL
                  ? voiceModels
                  : voiceModels.filter((m) => /tts|cosyvoice|voice|speech|moss/i.test(m));
              const voiceList = isMM ? [...new Set([MINIMAX_DEFAULT_VOICE, ...elevenVoices])] : isDS
                ? [...DS_SYSTEM_VOICES.map((v) => v.id), ...dsVoices]
                : isEL
                  ? elevenVoices
                  : ["alex", "anna", "bella", "benjamin", "charles", "claire", "david", "diana"];
              const list =
                voicePick === "asr" ? asrList : voicePick === "tts" ? ttsList : voiceList;
              const field =
                voicePick === "asr"
                  ? "voiceAsrModel"
                  : voicePick === "tts"
                    ? "voiceTtsModel"
                    : "voiceTtsVoice";
              const cur = miniMaxField(field) ?? ((settings[field] as string | undefined) ?? "").trim();
              const title =
                voicePick === "asr"
                  ? "选转文字模型"
                  : voicePick === "tts"
                    ? "选合成模型"
                    : "选音色";
              const q = voicePickQuery.trim().toLowerCase();
              const grouped = voicePick === "voice" && (isEL || isMM);
              const optionById = new Map(voiceOptions.map(v => [v.id, v]));
              const shown = list.filter((m) => !q || m.toLowerCase().includes(q)
                || !!optionById.get(m)?.name?.toLowerCase().includes(q));
              const groups: { title: VoiceGroup | ""; items: string[] }[] = grouped
                ? (["我的音色", "官方音色", "社区与共享", "其他音色"] as const).map(title => ({
                    title,
                    items: shown.filter(id => (optionById.get(id)?.group ?? (isMM && id === MINIMAX_DEFAULT_VOICE
                      ? "官方音色" : "其他音色")) === title),
                  }))
                : [{ title: "", items: shown }];
              /**
               * ⚠️ 必须 portal 到 body：这一页的卡片带 backdrop-filter，
               * 祖先一旦有 filter/transform，position: fixed 就退化成"相对祖先"，
               * 弹层会被裁在卡片里看不见。
               */
              return createPortal(
                <div
                  className="fixed inset-0 z-[120] flex items-center justify-center px-4"
                  onClick={() => setVoicePick(null)}
                >
                  <div className="absolute inset-0 bg-black/45" />
                  <div
                    data-contrast=""
                    className={cn(
                      "aster-pop relative flex max-h-[70vh] w-full max-w-sm flex-col overflow-hidden rounded-[var(--k-card-radius)] border border-line px-4 pb-4 pt-3 shadow-[0_20px_60px_rgba(30,20,12,.35)]",
                      solidPaper && "paper-card",
                      materialOf(settings) === "liquid" && "lq-dialog",
                    )}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-[14px] font-semibold text-fg">{title}</p>
                      <button
                        type="button"
                        aria-label="关闭"
                        onClick={() => setVoicePick(null)}
                        data-opt=""
                        className="flex size-7 shrink-0 items-center justify-center rounded-full"
                      >
                        <X className="size-4" />
                      </button>
                    </div>
                    <p className="mt-0.5 text-[10.5px] leading-4 text-muted">
                      {grouped ? "可按名称或音色 ID 搜索"
                        : isMM ? "MiniMax 未提供语音模型清单接口，这里是本地预设"
                        : isEL && voicePick === "asr" && asrList.length === 0 ? "清单未返回转写模型；默认使用 Scribe v2"
                        : list.length === 0 ? "还没拉到清单，先点上面的拉取按钮"
                        : "只列当前服务返回的语音模型"}
                    </p>
                    <input
                      value={voicePickQuery}
                      onChange={(e) => setVoicePickQuery(e.target.value)}
                      placeholder="搜索…"
                      data-opt=""
                      className="k-input mt-2"
                    />
                    <div className="mt-1.5 min-h-0 flex-1 overflow-y-auto">
                      {shown.length === 0 && (
                        <p className="py-4 text-center text-[11.5px] text-subtle">
                          {list.length === 0 ? "清单是空的" : "没有匹配的"}
                        </p>
                      )}
                      {groups.filter(g => g.items.length > 0).map(g => (
                        <div key={g.title}>
                          {g.title && <p className="mt-2 text-[11px] font-semibold text-muted">{g.title} · {g.items.length}</p>}
                          {g.items.map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => {
                            patch(isMM ? {
                              voiceAsrModel: miniMax?.asrModel,
                              voiceTtsModel: miniMax?.ttsModel,
                              voiceTtsVoice: miniMax?.voice,
                              [field]: m,
                            } : { [field]: m });
                            setVoicePick(null);
                          }}
                          className="flex w-full items-center gap-2 border-b border-line/60 py-2.5 text-left last:border-b-0"
                        >
                          <span className="flex-1 truncate font-mono text-[11.5px] text-fg">
                            {grouped && optionById.get(m)?.name
                              ? <><span className="block truncate font-sans">{optionById.get(m)?.name}</span>
                                  <span className="block truncate text-[10px] text-muted">{m}</span></>
                              : m}
                          </span>
                          {(() => {
                            if (!isDS || voicePick !== "voice") return null;
                            const hint = dsVoiceStatusHint(dsVoiceStatus[m]);
                            return hint ? (
                              <span className="shrink-0 text-[10px] text-accent">{hint}</span>
                            ) : null;
                          })()}
                          {cur === m && (
                            <span className="text-[13px] font-bold text-accent">✓</span>
                          )}
                        </button>
                          ))}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>,
                document.body,
              );
            })()}
        </>
      ),
    },
    dev: {
      title: "开发与纠错",
      value: "环境自检",
      order: 5,
      body: (
        <>
          <Sub title="开发与纠错">
            {/* Section 里的子元素是直接堆叠的，多张卡片必须自己包一层间距，
            否则半透明圆角卡片贴在一起会看起来像「重合」。 */}
            <div className="space-y-2">
              {/* 入口卡 = 玻璃，不是选项胶囊：2026-11-01 用户 "环境自建改回白色" */}
              <Link
                to="/env"
                className="flex items-center justify-between gap-3 rounded-[var(--k-card-radius)] px-3.5 py-3"
              >
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium">环境自检</span>
                  <span className="mt-0.5 block text-[11px] text-muted">
                    麦克风 / 通知 / 摄像头 这台设备能不能用
                  </span>
                  <span className="mt-0.5 block text-[11px] text-subtle">
                    换地址、封装成 APP 之后再来看一次
                  </span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted" />
              </Link>
            </div>
          </Sub>
        </>
      ),
    },
  };

  /** 旧的 /system 页按原来的顺序把五块套回可折叠壳 */
  const SYS_ORDER = ["chat", "notify", "weather", "voice", "dev"] as const;

  const systemSections = (
    <div className="sys-list">
      {SYS_ORDER.map((k) => {
        const g = sysGroups[k];
        return (
          <Group key={k} title={g.title} value={g.value} order={g.order}>
            {g.body}
          </Group>
        );
      })}
    </div>
  );

  if (tab === "space") return <>{spaceSections}</>;

  /*
   * 新五个二级页：用户 m03042 说「对话 / 主动与通知 / 语音 点进去只有一条大类，
   * 直接把里面的东西铺开，分类铺开」—— 所以这里不再套那层要点的 `Group`：
   * 对话页是三个分类各一张卡（`Sub` 自己就是一张卡）；
   * 其余页把正文直接摆进一张卡，进页面就能看到，不用先点开。
   */
  if (tab === "chat") return <div className="k-list"><ChatMessageSettings />{sysGroups.chat.body}</div>;
  if (tab === "active") return <div className="k-list">{sysGroups.notify.body}</div>;
  if (tab === "voice") return <div className="k-list">{sysGroups.voice.body}</div>;
  if (tab === "privacy") {
    return (
      <div className="k-list">
        {sysGroups.weather.body}
        {dataSections}
      </div>
    );
  }
  if (tab === "about") {
    return (
      <div className="k-list">
        {usageSections}
        {sysGroups.dev.body}
      </div>
    );
  }
  /* 下面三行是旧分派：新页面接上之后整块删掉 */
  if (tab === "usage") return <>{usageSections}</>;
  if (tab === "data") return <>{dataSections}</>;
  return <>{systemSections}</>;
}

