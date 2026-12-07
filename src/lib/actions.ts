import { saveToSystemAlarm } from "@/lib/system-alarm";
import { IS_APP } from "@/lib/platform";
import { toggleAmbience } from "@/lib/ambience";
import { resolveAiName } from "@/lib/branding";
import { buildEmotionReport } from "@/lib/emotion-lexicon";
import {
  basketGroups,
  DEFAULT_MOOD,
  findSpecies,
  JUNK_ITEMS,
  junkCounts,
  readCatches,
  recordOutcome,
  rollRound,
} from "@/lib/garden-catch";
import { buildHttpRequest, executeHttpRequest } from "@/lib/http-tools";
import { readSkillResource } from "./skills";
import { promptToolsFor } from "@/lib/prompt";
import { externalToolCatalog, searchExternalTools, visibleExternalSources } from "@/lib/tool-discovery";
import { WALK_PLACES, placeByZh } from "@/lib/garden-walk";
import { isKnownPath, knownPathExamples, normalizePath } from "@/lib/known-routes";
import { callTool } from "@/lib/mcp";
import { usePlayer } from "@/lib/player";
import { pickStickerByGroup, stickerGroupList } from "@/lib/stickers";
import { stickerAttachment } from "@/lib/assistant-cleanup";
import { useApp } from "@/lib/store";
import { dailyConversation } from "@/lib/story";
import { countdown } from "@/lib/days";
import { closeFact, conflictOf, guessKind, isLive } from "@/lib/memory";
import { cancelNative } from "@/lib/notify";
import { appendVestigium } from "@/lib/garden-trace";
import { runSenseAction } from "@/lib/sense";
import {
  addCalendarEvent,
  clipboardRead,
  clipboardWrite,
  listLaunchableApps,
  openApp,
  openMap,
  shareText,
} from "@/lib/native-device";
import { speakTextAsync } from "@/lib/tts";
import {
  feedFlower,
  filterFlowerByHint,
  FLOWER_SPECIES,
  giftFlower,
  findFlower,
  pickFlower,
  plantFlower,
  readBasket,
  waterFlower,
} from "@/lib/garden-flowers";
import { runWebAction } from "@/lib/web-actions";
import type { AppAction, FeatureId, McpOAuth, Memory, Moment, ScheduledTask, Settings } from "@/lib/types";

/**
 * 动作执行器 —— 所有 AI 请求的动作最终都在**前端**这里落地。
 *
 * 也就是说：模型只能「提议」，真正动手的是这个文件，
 * 而它只在用户批准（或该项权限已设为「允许」）之后才会被调用。
 */

/**
 * 每条动态他最多评论几条 —— **用户定的上限**（仿微信朋友圈，别在我的动态下刷屏）。
 * 超了就如实拒绝（`moment.comment` 那个 case 里），不静默丢掉。
 */
const MOMENT_AI_COMMENT_LIMIT = 3;

export type ActionContext = { navigate: (path: string) => void; notifyMomentPost?: boolean };

/** 播放器相关动作的公共前置检查。 */
function player() {
  const p = usePlayer.getState();
  if (p.tracks.length === 0) return { p, error: "音乐库是空的（先去「玩乐 → 本地音乐」加歌）" };
  if (!p.currentId) return { p, error: "还没有选中的曲目" };
  return { p, error: "" };
}

/** 真正干活的那个（下面 `runAction` 负责包一层记踪跡）。 */
async function runActionInner(action: AppAction, ctx: ActionContext): Promise<string> {
  /**
   * 模型偶尔会把字段漏写、写错名（比如给「写信」用了「动态」的 text 字段）。
   * 直接 .trim() 会当场抛错，把整条动作链弄崩 —— 所以统一从这里取值。
   */
  const str = (v: unknown): string => (typeof v === "string" ? v : "");

  /**
   * 按**内容片段**找一条。
   *
   * 模型不知道内部 id，所以改/删都用文字匹配；没给条件时取最近一条
   * （列表基本是新的在前）。找不到就返回 null —— 调用方必须如实说"没找到"。
   */
  const findByText = <T extends { id: string }>(
    list: T[],
    q: string,
    get: (x: T) => string,
    newestFirst = false,
  ): T | null => {
    if (list.length === 0) return null;
    const needle = q.trim().toLowerCase();
    if (!needle) return (newestFirst ? list[0] : list[list.length - 1]) ?? null;
    return list.find((x) => get(x).toLowerCase().includes(needle)) ?? null;
  };

  /** 读回动作里统一的日期写法（跟界面上一样：MM/DD HH:mm） */
  /**
 * 读类动作的"概括"（2026-10 用户拍板）：**不给全文，每条只给一句概括**。
 *
 * 用户原话："读的话就是能不能让他每条概括返回呢，做截断的话不就读一半没了吗" ——
 * 截断会把一句话拦腰砍断；概括是"取第一句 + 字数"，他要细节可以再用 query 精确读。
 */
function summarize(body: string, max = 60): string {
  const flat = String(body ?? "").replace(/\s+/g, " ").trim();
  if (!flat) return "（空的）";
  const firstSentence = flat.split(/(?<=[。！？!?])/)[0] ?? flat;
  const pick = firstSentence.length >= 12 ? firstSentence : flat;
  return pick.length > max ? `${pick.slice(0, max)}…` : pick;
}

const stamp = (t: number): string =>
    new Date(t).toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });

  /** 字符串 id → 稳定的正整数（原生通知/闹钟只认数字），跟 reminder-daemon 里那套一致 */
  const hashId = (s: string): number => {
    let h = 7;
    for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) % 2147483000;
    return h || 1;
  };

  /**
   * 找一条动态（评论 / 点赞共用这**一处**定位逻辑）。
   *
   * 给了 momentId 就按 id 找；没给 = **最新一条**（多半是他刚发的那条）。
   * ⚠️ 模型不知道 id，id 由「此刻的情况」里那份动态清单提供 ——
   * 找不到时如实说清，别默默换个目标（那种"装作做到了"用户最烦）。
   */
  const findMoment = (id: string): { moment: Moment } | { error: string } => {
    const list = useApp.getState().moments;
    if (list.length === 0) return { error: "朋友圈里还没有动态" };
    if (!id) return { moment: list[0]! };
    const hit = list.find((m) => m.id === id);
    if (!hit) {
      return { error: `没找到 id 是「${id}」的动态 —— 用「此刻的情况」里那份动态清单上的 id。` };
    }
    return { moment: hit };
  };

  /**
   * 他评论 / 点赞**我的**动态时弹一条系统通知（用户定的：不然我不知道他回了）。
   *
   * 只对"我发的"那条弹 —— 他自己动态下面自己玩，不值得打扰我。
   * 通知这条链路**一律不许影响动作本身**：网页版没授权、App 里被拒，
   * 都只是没弹出来，动态该落的库照落（所以 notifyMoment 自己吞掉所有异常）。
   */
  const notifyMoment = async (kind: "comment" | "like" | "post", text: string): Promise<void> => {
    const aiName = resolveAiName(useApp.getState().settings.aiName);
    const body =
      kind === "like"
        ? "给你的动态点了个赞"
        : kind === "post"
          ? `发了一条动态：${text.slice(0, 30)}`
          : `在你的动态下评论：${text.slice(0, 40)}`;
    try {
      const { localNotify } = await import("@/lib/notify");
      await localNotify(aiName, body);
    } catch {
      /* 通知没弹出来不该影响这条动作 */
    }
  };

  const st = useApp.getState();
  switch (action.kind) {
    case "navigate": {
      /**
       * 校验一次再跳（用户 m03612 第 4 条：跳错路径 = 一页空白 "Not Found"，
       * 见 `known-routes.ts` 顶部的说明）。
       */
      const target = normalizePath(action.path);
      if (!isKnownPath(target)) {
        return `没有「${action.path}」这个页面，我没跳。要带他去哪，先看页面地图里的路径（比如 ${knownPathExamples()}）。`;
      }
      ctx.navigate(target);
      return `已切换到 ${target}`;
    }

    case "media.play": {
      const { p, error } = player();
      if (error) return error;
      p.play();
      return "已开始播放";
    }
    case "media.pause": {
      const { p, error } = player();
      if (error) return error;
      p.pause();
      return "已暂停";
    }
    case "media.next": {
      const { p, error } = player();
      if (error) return error;
      p.step(1);
      return "已切到下一首";
    }
    case "media.prev": {
      const { p, error } = player();
      if (error) return error;
      p.step(-1);
      return "已切到上一首";
    }
    case "media.volume": {
      const { p, error } = player();
      if (error) return error;
      p.setVolume(action.value);
      return `音量已调到 ${Math.round(action.value * 100)}%`;
    }
    case "media.seek": {
      const { p, error } = player();
      if (error) return error;
      p.seek(action.seconds);
      return "已跳到指定位置";
    }
    case "media.playEmbed": {
      /**
       * 从用户已经加过的外链里挑一条开始播。
       *
       * 为什么只有这一步：外链是网易云/QQ/YouTube 自己的 iframe，
       * 同源限制下**碰不到它内部** —— 不能暂停、切歌、调音量。
       * 但"挑哪一条开始播"是我们能做的，之前连这个动作都没有，
       * 所以他说"外链音乐控制不了 / 是空的"（用户实测反馈）。
       */
      const q = str((action as { query?: unknown }).query).trim().toLowerCase();
      const list = useApp.getState().musicEmbeds;
      if (list.length === 0) {
        return "还没有加过外链音乐。让用户去「玩乐 → 加音乐」把链接粘进来，之后你就能选它了";
      }
      const hit =
        (q
          ? list.find((e) =>
              `${e.serviceLabel} ${e.kind} ${e.sourceUrl} ${e.embedUrl}`.toLowerCase().includes(q),
            )
          : undefined) ?? list[0]!;
      useApp.getState().setCurrentEmbed(hit.id);
      return `开始播外链：${hit.serviceLabel} · ${hit.kind}（注意：外链播放器内部我控制不了，只能选它/停它）`;
    }

    case "media.playTrack":
      return usePlayer.getState().playByQuery(action.query);

    case "appearance.theme":
      st.setTheme(action.theme);
      return `主题已切换为「${action.theme}」`;
    case "appearance.font":
      st.patchSettings({ font: action.font });
      return `正文字体已换成 ${action.font}`;
    case "appearance.textColor":
      st.patchSettings({ textTone: "custom", textColor: action.color });
      return `文字颜色已改为 ${action.color}`;

    case "ui.highlight":
      st.setUiEffect({ kind: "highlight", text: action.text });
      return `已高亮页面上的「${action.text}」`;
    case "ui.scroll":
      st.setUiEffect({ kind: "scroll", text: action.text });
      return `已滚动到「${action.text}」`;
    case "ui.panel": {
      if (action.panel === "lyrics") {
        const p = usePlayer.getState();
        // 没有歌就没有歌词可看 —— 不要假装打开了
        if (p.tracks.length === 0 || !p.currentId) return "音乐库是空的，没有歌词可以打开";
        ctx.navigate("/play/listen");
      }
      st.setPanel(action.panel);
      return action.panel === "lyrics" ? "已打开歌词面板" : "已打开对话列表";
    }
    case "ui.model":
      st.setModel(action.model);
      return `模型已切到 ${action.model}`;
    case "ui.style":
      st.patchSettings({ replyStyle: action.style });
      return `回复风格已改为 ${action.style}`;
    case "ui.toggle": {
      const map: Record<FeatureId, keyof Settings> = {
        thinking: "showThinking",
        saveThinking: "saveThinking",
        voice: "voiceReplies",
        quotaAlert: "quotaAlerts",
        notifications: "notifications",
        diaryReminder: "diaryReminders",
      };
      st.patchSettings({ [map[action.feature]]: action.on } as Partial<Settings>);
      return `「${action.feature}」已${action.on ? "打开" : "关闭"}`;
    }
    case "chat.rename": {
      const id = dailyConversation(st)?.id;
      if (!id) return "现在没有打开的对话，改不了名字";
      st.renameChat(id, action.title);
      return `对话已改名为「${action.title}」`;
    }
    case "chat.pin": {
      const id = dailyConversation(st)?.id;
      if (!id) return "现在没有打开的对话，置顶不了";
      st.pinChat(id);
      return "对话已置顶";
    }

    case "docs.write":
      if (!action.title.trim()) return "文档得有标题";
      st.saveDoc({ title: action.title.trim(), content: action.content, source: "chat" });
      return `文档「${action.title.trim()}」已保存`;
    case "docs.archive": {
      const conv = dailyConversation(st);
      if (!conv) return "现在没有打开的对话，没东西可归档";
      if (conv.messages.length === 0) return "这个对话还是空的";
      const body = conv.messages
        .map((m) => `${m.role === "user" ? "我" : "他"}：${m.content}`)
        .join("\n\n");
      st.saveDoc({
        title: action.title?.trim() || conv.title,
        content: body,
        source: "chat",
      });
      return `已把「${conv.title}」存成文档`;
    }
    case "learn.addCard": {
      if (!action.word.trim() || !action.meaning.trim()) return "生词和释义都得有";
      st.addCustomWord({
        word: action.word.trim(),
        phonetic: action.phonetic ?? "",
        pos: action.pos ?? "",
        meaning: action.meaning.trim(),
        example: action.example ?? "",
        exampleZh: action.exampleZh ?? "",
      });
      return `「${action.word.trim()}」已加进生词本`;
    }
    case "reminder.add": {
      const text = str(action.text).trim();
      if (!text) return "提醒内容不能空着";
      const date = str(action.date).trim() || undefined;
      if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return "日期格式不对，请用 YYYY-MM-DD";
      if (IS_APP && action.ring) {
        if (!action.time) return "要设手机闹钟，得有具体时间";
        const result = await saveToSystemAlarm(action.time, text, date);
        if (!result.ok) return `没能设置手机闹钟：${result.reason}`;
        st.addReminder({ text, time: action.time, ring: true, date, systemClock: true });
        return `已把设置请求发给手机时钟：${date ?? "每天"} ${action.time} · ${text}`;
      }
      st.addReminder({ text, time: action.time, ring: action.ring, date });
      const when = action.time ? `${date ?? "每天"} ${action.time}` : "App 开着时提醒";
      return `设好了：${when} · ${text}${action.ring ? "（App 内响铃）" : "（只弹通知）"}`;
    }
    case "memory.add": {
      const note = str(action.note).trim();
      if (!note) return "没什么可记的";
      // 他自己给的标签优先；没给就让同义词表补（老数据也走这条路）
      const tags = Array.isArray(action.tags)
        ? action.tags.map((t) => String(t).replace(/^#/, "").trim()).filter(Boolean).slice(0, 8)
        : undefined;
      const kind = guessKind(note);
      /* 写入前先跟旧记忆比一次（Mem0 那套 ADD / UPDATE / NOOP）——
       * 用户 m15129 的抱怨是"同一句『写论文』记了四条"。
       *   · 几乎一样（≥0.85）→ 只更新旧那条，不新增
       *   · 相关但说法变了（0.5~0.85）→ 旧那条关掉留历史，写新的（改口不擦除过去）
       */
      const live = st.memories.filter((m) => isLive(m));
      const found = conflictOf(live, note, kind);
      if (found && found.overlap >= 0.85) {
        st.updateMemory(found.candidate.id, {
          content: note,
          ...(tags?.length ? { tags } : {}),
          updatedAt: Date.now(),
        });
        return `记住了（这条本来就在，我更新了原来的那条，没重复记）`;
      }
      if (found) {
        st.updateMemory(found.candidate.id, closeFact(found.candidate));
        st.addMemoryItem(kind, note, { source: "对话", tags });
        return `记住了（旧说法留下当历史，以后算新的这条）`;
      }
      st.addMemoryItem(kind, note, { source: "对话", tags });
      return tags?.length ? `记住了（标签：${tags.slice(0, 4).join(" ")}）` : "记住了";
    }
    case "persona.set": {
      const patch: Partial<Settings> = {};
      if (action.name?.trim()) patch.aiName = action.name.trim();
      if (action.persona !== undefined) patch.persona = action.persona.slice(0, 400);
      if (Object.keys(patch).length === 0) return "没有要改的内容";
      st.patchSettings(patch);
      return "他自己的设定已更新";
    }

    /* ---------------- 花园：他自己下棋 / 他自己钓鱼 ----------------
     * 用户 m02156："ai 不能控制棋局，是程序在下，我要的是 ai 自己下"。
     * 所以这几个动作**只由他调**：页面不替他落子、不替他抛竿、不替他收线。
     * 动作执行完把一句"发生了什么"还给他（会作为 tool 结果/动作回执回到模型那边）。
     */
    case "garden.gomoku.play": {
      const r = st.chessAi(action.x - 1, action.y - 1);
      if (!r.ok) return r.why;
      if (r.result === "win") return "我赢了（你执白，连成五子）。这局结束。";
      if (r.result === "draw") return "棋盘满了，和棋。这局结束。";
      return "落子了，轮到你";
    }
    case "garden.gomoku.pass":
      st.chessPass();
      return "这一手没下（让手），轮到你";
    case "garden.gomoku.new":
      st.chessReset();
      return "棋收起来了，新的一局摆好";
    case "garden.fish.cast": {
      const pond = st.gardenPond;
      if (pond.phase === "waiting" || pond.phase === "bite") return "竿还支着，等这一竿收了再说";
      // 咬钩时间 8~25 秒：太短像抢、太长像死水（他收线的时机才有意义）
      const wait = 8_000 + Math.random() * 17_000;
      st.pondCast((action.spot ?? "").trim().slice(0, 20) || "岸边", wait);
      return `竿抛出去了（${(action.spot ?? "").trim() || "岸边"}），等水面动静`;
    }
    case "garden.tarot.draw": {
      /**
       * 摆一副塔罗：洗牌 + 抽牌走 `lib/tarot.ts`（78 张、不放回、逆位约 1/3），
       * 然后跳去三级页 —— 翻牌和解读在那一页里发生（他一边翻一边讲）。
       */
      const spread = action.spread === "one" ? "one" : "three";
      st.startTarot({ question: str(action.question), spread });
      const t = useApp.getState().gardenTarot;
      if (!t) return "牌没洗成（塔罗状态没建起来）";
      const lines = t.cards
        .map((d, i) => {
          const pos = t.spread === "three" ? ["过去", "现在", "未来"][i] ?? `第 ${i + 1} 张` : "此刻";
          return `${pos}：${d.card.zh}${d.reversed ? "（逆位）" : ""}`;
        })
        .join("；");
      ctx.navigate("/play/garden/tarot");
      return `牌洗好了，按顺序抽到 —— ${lines}。去塔罗那页一张张翻开吧。`;
    }

    /* ---------------- 花圃：他真去种 / 浇 / 施肥 / 剪 / 送 ----------------
     * 用户 m04036："动作你要有知道吧，就是 ai 真的能种，能浇水施肥"。
     * 所以这几个不是"嘴上说说"：动的是 `lib/garden-flowers` 里的地、背包和踪跡，
     * 回执把"现在长成什么样"告诉他，他下一句才有得说。
     */
    case "garden.flower.plant": {
      const sp = filterFlowerByHint(action.species);
      if (!sp) return `花圃里能种的是：${FLOWER_SPECIES.map((f) => `${f.zh}（${f.id}）`).join("、")}`;
      const r = plantFlower(sp.id);
      if (!r.ok) return r.why ?? "没种下去";
      return `${sp.zh}种下去了（种子 -1）。浇两次水或施一次肥就会开`;
    }
    case "garden.flower.water": {
      const sp = filterFlowerByHint(action.species);
      if (!sp) return "要浇哪一株？说花名就行";
      const r = waterFlower(sp.id);
      if (!r.ok) return r.why ?? "没浇成";
      return r.bloomed ? `${sp.zh}开了，就在花圃里` : `给${sp.zh}浇了水，还差一次照料`;
    }
    case "garden.flower.feed": {
      const sp = filterFlowerByHint(action.species);
      if (!sp) return "要给哪一株施肥？";
      const r = feedFlower(sp.id);
      if (!r.ok) return r.why ?? "没施成";
      return r.bloomed ? `${sp.zh}开了，就在花圃里` : `给${sp.zh}施了肥，还差一次照料`;
    }
    case "garden.flower.pick": {
      const sp = filterFlowerByHint(action.species);
      if (!sp) return "要剪哪一株？";
      const r = pickFlower(sp.id, str(action.note));
      if (!r.ok) return r.why ?? "没剪成";
      return `${sp.zh}剪下来了，收进背包（${readBasket().length} 枝）${r.item?.note ? `，你说的那句也一起存了` : ""}`;
    }
    case "garden.flower.gift": {
      const sp = filterFlowerByHint(action.species);
      if (!sp) return "要送哪一种花？";
      const r = giftFlower(sp.id, str(action.note));
      if (!r.ok) return r.why ?? "没送成";
      return `把一枝${sp.zh}放在她门口了，一打开 app 就会看见`;
    }

    case "garden.walk": {
      /**
       * 用户 m05335 定的方案 A："花园自由走动"——他可以在花园里走到某个地方，
       * 页面上的小人跟着走过去（位置存在 store 的 gardenWalk 里，换页面也记得）。
       *
       * 只接受落脚点（`WALK_PLACES`）：花丛、水面、栏杆这些地方没有落脚点，
       * 认不出来就回一句"没那儿"，别硬塞一个坐标进状态里。
       */
      const want = action.place?.trim() ?? "";
      const place = want ? placeByZh(want) : null;
      if (!place) {
        const list = WALK_PLACES.map((p) => p.zh).join(" / ");
        return `花园里能站的地方：${list}。你要去哪一处？`;
      }
      const from = st.gardenWalk;
      if (Math.hypot(from.x - place.x, from.y - place.y) < 1.2) return `我就在${place.zh}这儿站着`;
      st.walkTo({ x: place.x, y: place.y, place: place.zh });
      /* 人不在花园就跳过去（在花园里就只动小人，别把页面重挂一遍） */
      ctx.navigate("/play/garden");
      return `我走到${place.zh}了`;
    }
    case "garden.cesta.look": {
      /**
       * 用户 m04654 第 1 条："再给他加一个点竹篮的动作，让他知道竹篮里有什么"。
       * 竹篮 = 池塘带回来的东西（鱼按种类归组、另有一堆杂物）。只读，不改任何状态。
       */
      const groups = basketGroups();
      const junk = junkCounts();
      const fish = groups.reduce((n, g) => n + g.rows.length, 0);
      const trash = junk.reduce((n, j) => n + j.count, 0);
      if (fish + trash === 0) return "竹篮是空的 —— 今天还没钓上来东西";
      const kinds = groups
        .map((g) => `${g.species.zh}×${g.rows.length}`)
        .slice(0, 6)
        .join("、");
      const stuff = junk
        .map((j) => `${j.item.zh}×${j.count}`)
        .slice(0, 4)
        .join("、");
      const latest = readCatches()
        .slice(-1)
        .map((c) => {
          const sp = findSpecies(c.ref);
          const ji = JUNK_ITEMS.find((j) => j.id === c.ref);
          const who = c.kind === "fish" ? (sp?.zh ?? "鱼") : (ji?.zh ?? "东西");
          const when = new Date(c.at).toLocaleString("zh-CN", { hour12: false, month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
          return `${when} 钓到 ${who}`;
        })
        .join("");
      return `竹篮里：鱼 ${fish} 条（${kinds || "没有"}），别的东西 ${trash} 件（${stuff || "没有"}）${latest ? `；最后一次是${latest}` : ""}`;
    }
    case "garden.fish.reel": {
      const pond = st.gardenPond;
      if (pond.phase !== "waiting" && pond.phase !== "bite") return "现在没在钓，先抛一竿";
      if (pond.phase === "waiting") {
        // 收早了：水面还没动 → 空手（这就是"时机由他挑"的代价）
        st.pondSettle("empty");
        return "收早了，线上什么都没有，空手";
      }
      const outcome = rollRound();
      const mood = st.emotionEvents[0]?.primaryEmotion ?? DEFAULT_MOOD;
      recordOutcome(outcome, mood);
      if (outcome.kind === "fish") {
        st.pondSettle("caught");
        const how = outcome.firstTime ? "（第一次钓到这种）" : outcome.record ? "（破了之前的重量）" : "";
        return `钓上来一条${outcome.species.zh}，${outcome.weight}g、${outcome.length}cm${how}`;
      }
      if (outcome.kind === "junk") {
        st.pondSettle("caught");
        return `钓上来一样别的东西：${outcome.item.zh}`;
      }
      // none / nibble / escape 都算这一次没上来
      st.pondSettle(outcome.kind === "escape" ? "lost" : "empty");
      if (outcome.kind === "escape") return "有鱼咬实了，收线的时候跑了";
      return "水体一晃，什么都没挂上";
    }
    case "play.truth":
      /* 同上：`/play/truth` 不存在，真页面是 `/play/games/truth` */
      ctx.navigate("/play/games/truth");
      return "替你抽了一个问题";
    case "play.recordResult":
      st.recordGame(action.result);
      return `战绩记下了：${action.result}`;
    case "learn.openReading":
      ctx.navigate("/play/learn");
      st.setPanel("learn_reading", action.index);
      return "打开了一篇阅读材料";
    case "learn.removeCard": {
      const hit = st.customWords.find(
        (w) => w.word.toLowerCase() === action.word.trim().toLowerCase(),
      );
      if (!hit) return `生词本里没有「${action.word}」`;
      st.removeCustomWord(hit.id);
      return `已把「${action.word}」移出生词本`;
    }
    case "learn.speak":
    case "media.speak": {
      const text = action.text.trim();
      if (!text) return "没内容可读";
      // 统一走 lib/tts：它处理了「语音包没加载 / cancel 抢跑 / 卡在 paused」这些坑，
      // 并且失败时给得出原因（而不是让用户对着一个不响的按钮反复点）
      const r = await speakTextAsync(text, { rate: 1 });
      if (!r.ok) return `读不出来：${r.reason}`;
      return `开始朗读「${text.slice(0, 12)}」`;
    }
    case "diary.add":
      // 这个动作没有 mood 字段（他写日记时多半只看正文）—— 给个中性的「反思」。
      // by:"ai" = 这条是他写的（界面会挂「他写的」标签，用户要求"我要能看到他写的"）
      st.addDiary("reflect", action.body, "ai");
      return "日记已写入（会挂上「他写的」标记）";
    case "chat.new":
      st.newChat({ daily: true });
      return "已新建对话";

    /* ---------------- L3 破坏性：执行前一定被闸门拦下确认过 ---------------- */
    case "chat.delete": {
      const id = st.activeId;
      if (!id) return "现在没有打开的对话";
      const conv = st.conversations.find((c) => c.id === id);
      if (conv?.storyId) return "请在日常对话里删除日常会话";
      st.deleteChat(id);
      return `已删除对话「${conv?.title ?? id}」`;
    }
    case "docs.delete": {
      const title = action.title.trim();
      const hit = st.docs.find((d) => d.title === title);
      if (!hit) return `没找到标题为「${title}」的文档`;
      st.deleteDoc(hit.id);
      return `已删除文档「${hit.title}」`;
    }
    case "diary.deleteLast": {
      const last = st.diary[0];
      if (!last) return "还没有日记";
      st.deleteDiary(last.id);
      return "已删掉最近一条日记";
    }
    case "media.clear": {
      const p = usePlayer.getState();
      if (p.tracks.length === 0) return "音乐库本来就是空的";
      const n = p.tracks.length;
      for (const t of [...p.tracks]) await p.remove(t.id);
      return `已清空 ${n} 首音乐`;
    }
    case "data.reset": {
      if (typeof window === "undefined") return "只能在浏览器里做";
      /**
       * ⚠️ 这个动作以前**清不干净**（D7，2026-10 用户拍板要修）：
       * 它只删了 localStorage 那份小存档，IndexedDB 里真正的大档没动 →
       * 用户点了"清空"，重启之后数据又回来了。
       * 现在两套存储一起清（老档 + 新库 + 本地小键），并**逐项报告清了什么**。
       */
      const { wipeAll, describeWipe } = await import("@/lib/data/wipe");
      const report = await wipeAll();
      const p = usePlayer.getState();
      for (const t of [...p.tracks]) await p.remove(t.id);
      window.setTimeout(() => window.location.reload(), 1200);
      return `数据已清空（${describeWipe(report)}），马上重载`;
    }
    case "settings.setUpstream":
      // L4 在入队前就被拦掉了，正常永远走不到这里
      return "这类操作不会交给模型执行";

    case "moment.post": {
      const text = str(action.text).trim();
      if (!text) return "动态得有内容";
      // ⚠️ 2026-10：不再传 mood（心情标签退役）；新动态只留正文
      useApp.getState().addMoment(text, "ai");
      /** 用户定的通知规则："评论、点赞、发动态弹，其他不弹" */
      if (ctx.notifyMomentPost !== false) void notifyMoment("post", text);
      return `已发一条动态（${text.slice(0, 16)}${text.length > 16 ? "…" : ""}）`;
    }

    /**
     * ——— 仿微信朋友圈：他评论 / 点赞 ———
     *
     * 用户定的三件事都落在这两个 case 里：
     *   · 支持多轮（我评他 → 他再回我），但**每条动态他最多 3 条评论**封顶；
     *   · 他评论/点赞**我的**动态要**弹通知**（不然我不知道他回了）；
     *   · 不带 id 就作用在**最新一条**上（多半是刚发的那条）。
     */
    case "moment.comment": {
      const text = str(action.text).trim();
      if (!text) return "评论得有内容";
      const found = findMoment(str((action as { momentId?: unknown }).momentId).trim());
      if ("error" in found) return found.error;
      const { moment } = found;
      const said = (moment.comments ?? []).filter((c) => c.by === "ai").length;
      if (said >= MOMENT_AI_COMMENT_LIMIT) {
        return `这条动态我已经评过 ${MOMENT_AI_COMMENT_LIMIT} 条了（用户定的上限，别再刷屏）—— 想说就等他先回一句。`;
      }
      useApp.getState().addMomentComment(moment.id, "ai", text);
      if (moment.by === "me") void notifyMoment("comment", text);
      return `已经在${moment.by === "me" ? "他" : "我"}那条动态下面评论：「${text.slice(0, 20)}」`;
    }

    case "moment.like": {
      const found = findMoment(str((action as { momentId?: unknown }).momentId).trim());
      if ("error" in found) return found.error;
      const { moment } = found;
      /**
       * ⚠️ **只给用户发的动态点赞**（用户原话里的笑话："否则他会给自己点赞"）。
       * 他自己那条上面点不出意义来 —— 所以直接说清，别默默点。
       */
      if (moment.by !== "me") return "那是我自己发的动态，点赞没有意义 —— 要不我评论一句？";
      const liked = (moment.likes ?? []).some((l) => l.by === "ai");
      if (liked) {
        // 已经赞过就**原样保留**（不做"再点一次取消"），免得他隔一轮把赞撤了
        return "这条动态我已经点过赞了（没重复点）。";
      }
      useApp.getState().toggleMomentLike(moment.id, "ai");
      void notifyMoment("like", "");
      return `给他那条动态点了赞：「${moment.text.slice(0, 18)}」`;
    }

    case "date.add": {
      // 「2026-10-01」这种。不合法就退化成今天，别偷偷记错
      const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(str(action.at).trim());
      let at = Date.now();
      if (m) {
        const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        d.setHours(0, 0, 0, 0);
        if (!Number.isNaN(d.getTime())) at = d.getTime();
      }
      const yearly = action.yearly ?? true;
      useApp.getState().addDate(str(action.title), at, yearly, action.note);
      return `记住了：${str(action.title)}（${countdown(at, yearly).label}）`;
    }

    case "todo.add": {
      const text = str(action.text).trim();
      if (!text) return "待办得有内容";
      const id = useApp.getState().addTodo(text);
      if (!id) return "待办得有内容";
      return `记进待办了：${text.slice(0, 18)}`;
    }

    /* ---------------- 情绪（2026-10 起：自由词 + 10 组互斥） ----------------
     * 用户："做好适配，不然 AI 不知道怎么用新的情绪词。"
     *
     * 校验和归一化都在 `@/lib/emotion-lexicon` 的 `buildEmotionReport()`（纯函数，
     * 能脱离界面单跑）—— 这边只负责"入库 + 回一句话"：
     *   · **词表外的词一律无效**：主情绪不在表里 → 整笔退回，不入库（宁可让他重报）；
     *   · quote ≤ 40 字 / summary ≤ 20 字 / 依据 ≤ 2 条 → 超了**在那一层截断**；
     *   · 情绪改成自由词 + 10 组之后，不再需要「取一份词表」这个动作。
     *
     * ⚠️ 2026-10：这是**唯一**的情绪上报通道。旧的 `state.report`（那朵花的 11 个维度）
     * 已整条删掉 —— 用户原话："就是那 11 个就不用了。"
     */
    case "emotion.report": {
      if (useApp.getState().settings.emotionReporting === false) return "记录情绪失败：对话设置已关闭情绪上报。";
      const result = buildEmotionReport({
        primaryEmotion: action.primaryEmotion,
        secondaryEmotions: action.secondaryEmotions,
        intensity: action.intensity,
        confidence: action.confidence,
        dimensions: action.dimensions,
        suggestedMode: action.suggestedMode,
        group: action.group,
        evidence: action.evidence,
        memoryQuery: action.memoryQuery,
      });
      if (!result.ok) return result.message;
      useApp.getState().addEmotionEvent(result.record);
      return result.message;
    }


    /**
     * **发一张表情包**（用户 2026-11："他们自己就可以调用表情包"）。
     *
     * **按分组挑**（用户要的库那件事）：他说 `feel`（例如"无语"），
     * 客户端去**那个分组**里随机挑一张；对不上分组就全库随机，
     * 并把**现有分组**回给他 —— 他才知道下次该怎么点名（跟 sticker-mcp
     * "认不出就把目录还给它"一个思路，又不用把图库塞进提示词）。
     */
    case "sticker.send": {
      const store = useApp.getState();
      if (store.settings.aiStickers === false) return "发送表情失败：你在对话设置里关闭了 AI 主动发表情。";
      const feel = str((action as { feel?: unknown }).feel).trim();
      const usable = store.stickerLib.filter((s) => stickerAttachment(s.url, s.id));
      const picked = pickStickerByGroup(usable, feel, store.lastStickerUrl);
      if (!picked) {
        return "发送表情失败：表情库为空或图片地址已失效，请先导入可用图片。";
      }
      store.setReplySticker(picked.url);
      const groups = stickerGroupList(store.stickerLib, store.stickerGroups);
      if (feel && !picked.matched) {
        return `没有叫「${feel}」的分组，我随便挑了一张（${picked.group}）。现有分组：${groups.join("、")}。`;
      }
      return picked.matched
        ? `好，从「${picked.group}」那组挑了一张，会跟这句话一起发出去。`
        : "好，挑了一张表情，会跟这句话一起发出去。";
    }

    /**
     * **取一份表情分组清单**（只读）—— 他想"挑得准"时现问一次。
     * 跟情绪那节的思路一样：清单不常驻提示词（省 token），要用才取。
     */
    case "sticker.groups": {
      const store = useApp.getState();
      const groups = stickerGroupList(store.stickerLib, store.stickerGroups);
      if (groups.length === 0) return "表情库还是空的（用户在「工具 → 表情」里传图并分组之后才有）。";
      const lines = groups.map(
        (g) => `· ${g}（${store.stickerLib.filter((s) => (s.group || "未分组") === g).length} 张）`,
      );
      return `表情分组（发的时候把分组名写进 feel）：\n${lines.join("\n")}`;
    }

    /**
     * **只读的"列出来"**（2026-10 用户："你看看其他的有没有列出功能，检查一遍，都加上"）。
     * 一个动作覆盖九类：定时任务 / 日记 / 信 / 动态 / 提醒 / 待办 / 记忆 / 重要日子 / 会话。
     * ⚠️ 只读：不写、不改、不删任何数据。
     */
    case "view.list": {
      const what = str((action as { what?: unknown }).what).trim();
      const s = useApp.getState();
      const flat = (v: unknown, n = 36) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
      const when = (ms?: number) =>
        ms
          ? new Date(ms).toLocaleString("zh-CN", {
              month: "numeric",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })
          : "—";
      const head = (shown: number, total: number, label: string) =>
        `${label}（共 ${total} 条，下面是最新的 ${shown} 条）：`;
      const lines: string[] = [];
      if (what === "cron") {
        const list = [...s.tasks];
        if (list.length === 0) return "定时任务现在是空的。";
        for (const t of list.slice(0, 20)) {
          const o = t as { time?: string; at?: number; enabled?: boolean; prompt?: unknown };
          lines.push(`· ${o.time ?? when(o.at)} · ${o.enabled === false ? "（已停用）" : ""}${flat(o.prompt, 44)}`);
        }
        return head(lines.length, list.length, "定时任务") + "\n" + lines.join("\n");
      }
      if (what === "diary") {
        const list = [...s.diary].sort((a, b) => b.createdAt - a.createdAt);
        if (list.length === 0) return "日记还是空的。";
        for (const d of list.slice(0, 10)) {
          lines.push(`· ${when(d.createdAt)} · ${d.by === "ai" ? "他写的" : "我写的"}：${flat(d.body, 34)}`);
        }
        return head(lines.length, list.length, "日记") + "\n" + lines.join("\n");
      }
      if (what === "letter") {
        const list = [...s.letters].sort((a, b) => b.at - a.at);
        if (list.length === 0) return "信还是空的。";
        for (const l of list.slice(0, 10)) {
          lines.push(`· ${when(l.at)} · 《${flat(l.title, 20)}》${l.seen ? "" : "（还没拆）"}`);
        }
        return head(lines.length, list.length, "信") + "\n" + lines.join("\n");
      }
      if (what === "moment") {
        const list = [...s.moments].sort((a, b) => b.at - a.at);
        if (list.length === 0) return "动态还是空的。";
        for (const m of list.slice(0, 10)) {
          lines.push(
            `· ${when(m.at)} · ${m.by === "ai" ? "他" : "我"}：${flat(m.text, 30)}（${(m.comments ?? []).length} 评论 / ${(m.likes ?? []).length} 赞）`,
          );
        }
        return head(lines.length, list.length, "动态") + "\n" + lines.join("\n");
      }
      if (what === "todo") {
        const list = s.todos ?? [];
        if (list.length === 0) return "待办是空的。";
        for (const t of list.slice(0, 20)) lines.push(`· ${t.done ? "✅" : "⬜"} ${flat(t.text, 36)}`);
        return head(lines.length, list.length, "待办") + "\n" + lines.join("\n");
      }
      if (what === "reminder") {
        const list = s.reminders ?? [];
        if (list.length === 0) return "提醒是空的。";
        for (const r of list.slice(0, 20)) {
          const o = r as { time?: unknown; text?: unknown; note?: unknown };
          lines.push(`· ${flat(o.time, 6)} ${flat(o.text ?? o.note, 34)}`);
        }
        return head(lines.length, list.length, "提醒") + "\n" + lines.join("\n");
      }
      if (what === "memory") {
        const list = s.memories ?? [];
        if (list.length === 0) return "记忆还是空的。";
        for (const m of list.slice(0, 10)) {
          const o = m as { note?: unknown; text?: unknown; content?: unknown };
          lines.push(`· ${flat(o.note ?? o.text ?? o.content, 36)}`);
        }
        return head(lines.length, list.length, "记忆") + "\n" + lines.join("\n");
      }
      if (what === "date") {
        const list = s.dates ?? [];
        if (list.length === 0) return "重要日子还没记。";
        for (const d of list.slice(0, 10)) {
          const o = d as { title?: unknown; label?: unknown; name?: unknown; date?: unknown; at?: unknown };
          lines.push(`· ${flat(o.title ?? o.label ?? o.name, 18)} · ${flat(o.date ?? o.at, 16)}`);
        }
        return head(lines.length, list.length, "重要日子") + "\n" + lines.join("\n");
      }
      if (what === "chat") {
        const list = (s.conversations ?? []).filter((conversation) => !conversation.storyId && !conversation.incognito);
        if (list.length === 0) return "会话是空的。";
        for (const c of list.slice(0, 10)) {
          const o = c as { title?: unknown; name?: unknown; pinned?: unknown };
          lines.push(`· ${flat(o.title ?? o.name, 24)}${o.pinned ? "（置顶）" : ""}`);
        }
        return head(lines.length, list.length, "会话") + "\n" + lines.join("\n");
      }
      return `不认识的类别「${what}」。能填：cron / diary / letter / moment / reminder / todo / memory / date / chat。`;
    }

    case "cron.add": {
      const prompt = str((action as { prompt?: unknown }).prompt).trim();
      if (!prompt) return "定时任务得说清让他做什么";
      let at: number | undefined;
      if (action.at) {
        const t = Date.parse(str(action.at));
        if (!Number.isNaN(t)) at = t;
      }
      useApp.getState().addTask({
        prompt,
        time: action.time,
        at,
        notify: action.notify ?? true,
      });
      return action.time
        ? `设好了：每天 ${action.time}，他会主动跟你说一句`
        : at
          ? `设好了：${new Date(at).toLocaleString("zh-CN", { hour12: false })} 他会主动开口`
          : "定时任务设好了，去「我的 → 定时任务」能改时间";
    }

    case "letter.write": {
      /**
       * 模型偶尔会把正文写成 text / content / message（跟「发动态」混了字段名）—— 都兼容。
       * 2026-10 用户实测："第一次没写成功，第二次才成功" —— 那次是**正文一个都没给**
       * （`body` 空 → 直接返回"信得有内容"）。所以错误里把可用字段名说清楚，他下一轮就会补。
       */
      const asText = (v: unknown) => (typeof v === "string" ? v : "");
      const body = (
        str(action.body) ||
        asText((action as { text?: unknown }).text) ||
        asText((action as { content?: unknown }).content) ||
        asText((action as { message?: unknown }).message) ||
        asText((action as { note?: unknown }).note)
      ).trim();
      if (!body) {
        return '信没写成：**正文是空的**。正文要放在 body（或 text）里，例如 {"kind":"letter.write","title":"…","body":"…"}。';
      }
      /** 标题没给就**拿正文第一句**当标题（比固定叫"给你的信"像样） */
      const firstLine = body.split(/\n/)[0]?.trim() ?? "";
      const autoTitle = firstLine.length > 18 ? `${firstLine.slice(0, 18)}…` : firstLine;
      const title = str(action.title).trim() || autoTitle || "给你的信";
      useApp.getState().writeLetter(title, body);
      return `信写好了（「${title}」）—— 会自动弹给他拆（不管他当时在哪个页面）`;
    }

    case "cron.remove": {
      const q = str((action as { query?: unknown }).query).trim();
      if (!q) return "得说清删哪一条（给个内容片段）";
      const hit = findByText(useApp.getState().tasks, q, (t) => `${t.prompt} ${t.time ?? ""}`);
      if (!hit) return `没找到跟「${q}」对得上的定时任务`;
      useApp.getState().removeTask(hit.id);
      return `删掉了：${hit.time ? `每天 ${hit.time} · ` : ""}${hit.prompt.slice(0, 20)}`;
    }

    case "cron.update": {
      const q = str((action as { query?: unknown }).query).trim();
      if (!q) return "得说清改哪一条（给个内容片段）";
      const hit = findByText(useApp.getState().tasks, q, (t) => `${t.prompt} ${t.time ?? ""}`);
      if (!hit) return `没找到跟「${q}」对得上的定时任务`;
      const patch: Partial<ScheduledTask> = {};
      const newPrompt = str((action as { prompt?: unknown }).prompt).trim();
      if (newPrompt) patch.prompt = newPrompt;
      const time = str((action as { time?: unknown }).time).trim();
      if (/^\d{1,2}:\d{2}$/.test(time)) patch.time = time;
      if (action.at) {
        const t = Date.parse(str(action.at));
        if (!Number.isNaN(t)) patch.at = t;
      }
      if (typeof action.notify === "boolean") patch.notify = action.notify;
      if (Object.keys(patch).length === 0) return "没给要改的内容";
      useApp.getState().updateTask(hit.id, patch);
      return `改好了：${hit.time ? `每天 ${hit.time} · ` : ""}${hit.prompt.slice(0, 16)} → ${
        patch.time ? `每天 ${patch.time} · ` : ""
      }${(patch.prompt ?? hit.prompt).slice(0, 16)}`;
    }

    /* ---------------- 读回自己写过的东西 ----------------
     * 用户 m07934 第 7 条。他以前只有 add/update/remove/deleteLast，
     * 想改一句得凭记忆猜 query 填什么 —— 思考链里原话是
     * "没有读日记的工具……只有 diary.add/update/remove/deleteLast"。
     * 读回来的内容带**锁标记**，他一看就知道哪一段不能碰。
     */

    case "diary.read": {
      const rawLimit = Number((action as { limit?: unknown }).limit);
      const limit = Math.min(30, Math.max(1, Number.isFinite(rawLimit) ? Math.round(rawLimit) : 10));
      const q = str((action as { query?: unknown }).query).trim();
      let list = useApp.getState().diary.slice().sort((a, b) => b.createdAt - a.createdAt);
      if (q) list = list.filter((d) => d.body.toLowerCase().includes(q.toLowerCase()));
      if (list.length === 0) return q ? `没找到提到「${q}」的日记` : "现在一条日记都没有";
      const show = list.slice(0, limit);
      const lines = show.map(
        (d) =>
          `· ${stamp(d.createdAt)} ${d.by === "ai" ? "我写的" : "你写的"} · ${d.body.length} 字\n  ${summarize(d.body)}`,
      );
      return `共 ${list.length} 篇，这里是每篇的概括（要看某篇全文，就用 query 指那句具体的话再读）：
${lines.join("\n")}`;
    }

    case "moment.read": {
      const rawLimit = Number((action as { limit?: unknown }).limit);
      const limit = Math.min(30, Math.max(1, Number.isFinite(rawLimit) ? Math.round(rawLimit) : 10));
      const q = str((action as { query?: unknown }).query).trim();
      let list = useApp.getState().moments.slice().sort((a, b) => b.at - a.at);
      if (q) list = list.filter((m) => m.text.toLowerCase().includes(q.toLowerCase()));
      if (list.length === 0) return q ? `没找到提到「${q}」的动态` : "现在一条动态都没有";
      const show = list.slice(0, limit);
      const lines = show.map((m) => {
        const like = (m.likes ?? []).length;
        const cm = (m.comments ?? []).length;
        const extra = [like ? `${like} 赞` : "", cm ? `${cm} 条评论` : ""].filter(Boolean).join(" · ");
        return `· ${stamp(m.at)} ${m.by === "ai" ? "我发的" : "你发的"}${extra ? ` · ${extra}` : ""}\n  ${summarize(m.text)}`;
      });
      return `共 ${list.length} 条，这里是每条的概括（要看哪条的评论，就用 query 指那条再读）：
${lines.join("\n")}`;
    }

    case "letter.read": {
      const q = str((action as { query?: unknown }).query).trim();
      let list = useApp.getState().letters.slice().sort((a, b) => b.at - a.at);
      if (q) {
        const needle = q.toLowerCase();
        list = list.filter((l) => `${l.title} ${l.body}`.toLowerCase().includes(needle));
      }
      if (list.length === 0) return q ? `没找到提到「${q}」的信` : "现在一封信都没有";
      const show = list.slice(0, 15);
      const lines = show.map(
        (l) =>
          `· ${stamp(l.at)}「${l.title}」· ${l.body.length} 字${l.seen ? "" : "（还没拆开看）"}\n  ${summarize(l.body)}`,
      );
      return `共 ${list.length} 封，这里是每封的概括（要看哪封全文，就用 query 指那封的标题或里面那句）：
${lines.join("\n")}`;
    }

    case "diary.update": {
      const q = str((action as { query?: unknown }).query).trim();
      const body = str(action.body).trim();
      if (!q) return "得说清改哪一条（给个内容片段）";
      if (!body) return "得给新的正文";
      const hit = findByText(useApp.getState().diary, q, (d) => d.body);
      if (!hit) return `没找到跟「${q}」对得上的日记`;
      useApp.getState().patchDiary(hit.id, { body });
      return `日记改好了（原：${hit.body.slice(0, 14)}… → 新：${body.slice(0, 14)}…）`;
    }

    case "diary.remove": {
      const q = str((action as { query?: unknown }).query).trim();
      if (!q) return "得说清删哪一条（给个内容片段）";
      const hit = findByText(useApp.getState().diary, q, (d) => d.body);
      if (!hit) return `没找到跟「${q}」对得上的日记`;
      useApp.getState().deleteDiary(hit.id);
      return `删掉了那条日记：${hit.body.slice(0, 16)}…`;
    }

    case "letter.update": {
      const q = str((action as { query?: unknown }).query).trim();
      if (!q) return "得说清改哪一封（给个内容片段）";
      const hit = findByText(useApp.getState().letters, q, (l) => `${l.title} ${l.body}`);
      if (!hit) return `没找到跟「${q}」对得上的信`;
      const patch: { title?: string; body?: string } = {};
      const title = str(action.title).trim();
      const body = str(action.body).trim();
      if (title) patch.title = title;
      if (body) patch.body = body;
      if (Object.keys(patch).length === 0) return "没给要改的内容（title / body 至少给一个）";
      useApp.getState().patchLetter(hit.id, patch);
      return `信改好了（「${patch.title ?? hit.title}」）`;
    }

    /* ---------------- 改与删 ----------------
     * 用户："他没有删除修改权限……不然只能记，改不了。"
     * 模型不知道内部 id，所以统一用**内容片段**去匹配（匹配不到就如实说没找到）。
     */

    case "memory.update": {
      const q = str((action as { query?: unknown }).query).trim();
      const list = useApp.getState().memories.filter((m) => m.status === "active");
      const hit = findByText(list, q, (m) => `${m.content} ${m.tags.join(" ")}`);
      if (!hit) return `没找到跟「${q}」对得上的记忆`;
      const patch: Partial<Memory> = {};
      const note = str((action as { note?: unknown }).note).trim();
      if (note) patch.content = note;
      if (Array.isArray((action as { tags?: unknown }).tags)) {
        patch.tags = ((action as { tags: unknown[] }).tags)
          .map((t) => String(t).replace(/^#/, "").trim())
          .filter(Boolean)
          .slice(0, 12);
      }
      if (Object.keys(patch).length === 0) return "没给要改的内容";
      useApp.getState().updateMemory(hit.id, patch);
      return `改好了：「${hit.content.slice(0, 18)}」→「${(patch.content ?? hit.content).slice(0, 18)}」`;
    }

    case "memory.remove": {
      const q = str((action as { query?: unknown }).query).trim();
      const list = useApp.getState().memories.filter((m) => m.status === "active");
      const hit = findByText(list, q, (m) => `${m.content} ${m.tags.join(" ")}`);
      if (!hit) return `没找到跟「${q}」对得上的记忆`;
      useApp.getState().deleteMemory(hit.id);
      return `删掉了那条记忆：「${hit.content.slice(0, 22)}」`;
    }

    case "reminder.update": {
      const q = str((action as { query?: unknown }).query).trim();
      const list = useApp.getState().reminders.filter((r) => !r.done);
      const hit = findByText(list, q, (r) => `${r.text} ${r.time}`);
      if (!hit) return `没找到跟「${q}」对得上的闹钟`;
      if (hit.systemClock) return "这条闹钟由手机时钟管理，请到手机时钟里修改或关闭。";
      const patch: Partial<{ text: string; time: string; ring: boolean }> = {};
      const text = str((action as { text?: unknown }).text).trim();
      const time = str((action as { time?: unknown }).time).trim();
      if (text) patch.text = text;
      if (/^\d{1,2}:\d{2}$/.test(time)) patch.time = time;
      const ring = (action as { ring?: unknown }).ring;
      if (typeof ring === "boolean") patch.ring = ring;
      if (Object.keys(patch).length === 0) return "没给要改的内容";
      useApp.getState().patchReminder(hit.id, patch);
      return `改好了：${hit.time} ${hit.text} → ${patch.time ?? hit.time} ${patch.text ?? hit.text}${
        patch.ring === undefined ? "" : patch.ring ? "（响铃）" : "（只提醒）"
      }`;
    }

    case "reminder.remove": {
      const q = str((action as { query?: unknown }).query).trim();
      const list = useApp.getState().reminders;
      const hit = findByText(list, q, (r) => `${r.text} ${r.time}`);
      if (!hit) return `没找到跟「${q}」对得上的闹钟`;
      if (hit.systemClock) return "这条闹钟由手机时钟管理，请到手机时钟里修改或关闭。";
      useApp.getState().removeReminder(hit.id);
      // 系统定时里也要撤掉（否则手机时钟还会响）
      void cancelNative(hashId(hit.id));
      return `删掉了闹钟：${hit.time} ${hit.text}`;
    }

    case "reminder.done": {
      const q = str((action as { query?: unknown }).query).trim();
      const list = useApp.getState().reminders.filter((r) => !r.done);
      const hit = findByText(list, q, (r) => `${r.text} ${r.time}`);
      if (!hit) return `没找到跟「${q}」对得上的闹钟`;
      if (hit.systemClock) return "这条闹钟由手机时钟管理，请到手机时钟里修改或关闭。";
      useApp.getState().toggleReminder(hit.id);
      return `标记完成：${hit.text}`;
    }

    case "todo.done": {
      const q = str((action as { query?: unknown }).query).trim();
      const list = useApp.getState().todos.filter((t) => !t.done);
      const hit = findByText(list, q, (t) => t.text);
      if (!hit) return `没找到跟「${q}」对得上的待办`;
      useApp.getState().toggleTodo(hit.id);
      return `标记完成：${hit.text}`;
    }

    case "todo.remove": {
      const q = str((action as { query?: unknown }).query).trim();
      const list = useApp.getState().todos;
      const hit = findByText(list, q, (t) => t.text);
      if (!hit) return `没找到跟「${q}」对得上的待办`;
      useApp.getState().deleteTodo(hit.id);
      return `删掉了待办：${hit.text}`;
    }

    case "date.remove": {
      const q = str((action as { query?: unknown }).query).trim();
      const list = useApp.getState().dates;
      const hit = findByText(list, q, (d) => d.title);
      if (!hit) return `没找到跟「${q}」对得上的日子`;
      useApp.getState().deleteDate(hit.id);
      return `删掉了日子：${hit.title}`;
    }

    case "moment.remove": {
      const q = str((action as { query?: unknown }).query).trim();
      const list = useApp.getState().moments;
      const hit = findByText(list, q, (m) => m.text, true);
      if (!hit) return q ? `没找到跟「${q}」对得上的动态` : "还没有动态";
      useApp.getState().deleteMoment(hit.id);
      return `删掉了动态：「${hit.text.slice(0, 22)}」`;
    }

    case "letter.remove": {
      const q = str((action as { query?: unknown }).query).trim();
      const list = useApp.getState().letters;
      const hit = findByText(list, q, (l) => `${l.title} ${l.body}`, true);
      if (!hit) return q ? `没找到跟「${q}」对得上的信` : "还没有信";
      useApp.getState().deleteLetter(hit.id);
      return `删掉了信：「${hit.title}」`;
    }

    /* ---------------- 外部 MCP 工具 ----------------
     * 用户要的"真能调用"就落在这里：模型按**名字**提议，
     * 这里找到对应的服务器、真的发一次 JSON-RPC `tools/call`，
     * 把结果原样交回去（下一轮以"你刚才动手的结果"回灌给模型）。
     */
    case "tool.search": {
      const live = useApp.getState();
      const visible = visibleExternalSources(promptToolsFor(live.enabledTools(), live.httpTools, live.skills), live.skills ?? [], live.settings.permissions);
      return searchExternalTools(externalToolCatalog(visible.tools, visible.skills), { query: action.query, limit: action.limit, schemaPath: action.schemaPath, offset: action.offset });
    }
    case "tool.call": {
      const serverName = str(action.server).trim();
      const toolName = str(action.tool).trim();
      if (!toolName) return "没说是哪个工具，调不了。";

      const live = useApp.getState();
      if (serverName === "@skills") {
        if (toolName !== "read") return "Skill 只提供 read 读取工具";
        const result = readSkillResource(live.skills ?? [], action.args && typeof action.args === "object" ? action.args as Record<string, unknown> : {});
        return result.ok ? `读取 Skill 的结果：\n${result.text}` : `读取 Skill 失败：${result.text}`;
      }
      const usable = live.mcp.filter((m) => m.enabled);
      const server = serverName
        ? usable.find((m) => m.name.trim().toLowerCase() === serverName.toLowerCase())
        : usable.find((m) => m.tools.some((t) => t.name === toolName));

      if (!server) {
        return serverName
          ? `没找到叫「${serverName}」的 MCP 服务器（或者它被关掉了）`
          : `没有哪台启用的 MCP 服务器带「${toolName}」这个工具`;
      }
      if (!server.tools.some((t) => t.name === toolName)) {
        const have = server.tools.map((t) => t.name).join("、");
        return `「${server.name}」里没有叫「${toolName}」的工具。它有的是：${have || "（一个都没有——可能还没点过「测试连接」，或者对方要授权）"}`;
      }

      const args =
        action.args && typeof action.args === "object"
          ? (action.args as Record<string, unknown>)
          : {};

      const r = await callTool(server, toolName, args);

      // 调用过程中续期出来的令牌，写回记录（否则下一轮又要续一次）
      if (r.oauthPatch) {
        useApp.getState().patchMcp(server.id, {
          oauth: { ...(server.oauth ?? { clientId: "" }), ...r.oauthPatch } as McpOAuth,
        });
      }

      if (!r.ok) return `调用「${toolName}」失败：${r.text}`;
      return `调用「${toolName}」的结果：\n${r.text}`;
    }

    /* ---------------- 自己配的 HTTP 工具 ----------------
     * 跟 MCP 那条并列：模型按名字指定工具，这里用**跟手动「调用」同一份**
     * 请求构造（lib/http-tools.ts 的 buildHttpRequest）真发一次。
     */
    case "http.call": {
      const wanted = str(action.tool).trim();
      if (!wanted) return "没说是哪个 HTTP 工具，调不了。";

      const enabled = useApp.getState().httpTools.filter((t) => t.enabled);
      const hit =
        enabled.find((t) => t.name.trim().toLowerCase() === wanted.toLowerCase()) ??
        // 名字可以有细微出入（模型偶尔会加书名号/空格），退一步做包含匹配
        enabled.find((t) => t.name.trim().toLowerCase().includes(wanted.toLowerCase()));
      if (!hit) {
        const names = enabled.map((t) => t.name).join("、");
        return `没找到叫「${wanted}」的 HTTP 工具。现在有的是：${names || "（一个都没有，去「工具 → HTTP」加）"}`;
      }

      const args =
        action.args && typeof action.args === "object"
          ? (action.args as Record<string, unknown>)
          : {};
      const built = buildHttpRequest(hit, args);
      if (!built.ok) return `调用「${hit.name}」失败：${built.error}`;

      try {
        const res = await executeHttpRequest(built);
        const text = res.text.slice(0, 2000);
        const head = `${hit.method} ${built.url}`;
        if (!res.ok) {
          return `调用「${hit.name}」失败（HTTP ${res.status}）${built.note}\n${head}\n${text || "(空响应)"}`;
        }
        return `调用「${hit.name}」的结果${built.note}：\n${head}\n${text || "(空响应)"}`;
      } catch (err) {
        return `调用「${hit.name}」失败：${(err as Error).message || "网络错误"}（浏览器中请检查跨域设置；App 中请检查地址、权限或网络）`;
      }
    }

    case "ambience.play":
      return toggleAmbience(action.index ?? 0);

    /* ---------------- 联网：搜网页 / 读正文（2026-10 新增） ----------------
     * 手机里没有服务端，所以这条能力第一次真的落到**端上**：
     * 走 Capacitor 自带的 `CapacitorHttp`（原生发请求，绕开 WebView 跨域），
     * 抽正文跟服务端 `/api/read` 共用同一份 `htmlToText`。
     *
     * ⚠️ 这两个 case **必须**显式读 `action.query` / `action.url`：
     * `verify-action-registry.mjs` 会拿"代码真正读到的字段"跟 schema 对账
     * （逻辑全在 `lib/web-actions.ts`，字段读法留在这里）。
     */
    case "web.search":
      return await runWebAction({ kind: "web.search", query: action.query });
    case "web.fetch":
      return await runWebAction({ kind: "web.fetch", url: action.url });

    /* ---------------- 主动感知：他自己"看一眼现在的状态" ----------------
     * 用户的原话："他现在只能感知，没有办法接到回执……所有的都是被动接收的，
     * 而不是主动去用这些权限。" / "主动的感知就是知道目前的一个状态。"
     *
     * 这三件事**都不是**"每轮塞一段情况"（那一段在 prompt.ts 的 perceptionBlock，
     * 别动）：是他自己调一个动作去问一眼，结果当回执回到他眼前。
     * 判定与措辞在 `lib/sense-core.ts`（纯函数、验收脚本直接测它），
     * 读法（原生插件 / navigator / 定位那套）在 `lib/sense.ts`。
     *
     * ⚠️ 这六个 case **不许读 `action.*`**：它们零参数，而
     * `verify-action-registry.mjs` 会拿"代码真正读到的字段"跟 schema 对账，
     * 读一个没声明的字段就直接 FAIL。
     */
    case "sense.time":
      return await runSenseAction("sense.time");
    case "sense.device":
      return await runSenseAction("sense.device");
    case "sense.place":
      /**
       * ⚠️ 这里**要**读 `action.fresh`（`verify-action-registry.mjs` 会拿"代码真正读到的字段"
       * 跟 schema 对账）：用户说"刷新 / 现在 / 实时"时，AI 带 `fresh: true` 才会真的重查一次；
       * 不带就照旧走缓存（护住和风的免费额度）。
       */
      return await runSenseAction("sense.place", { fresh: action.fresh === true });
    case "sense.notifications":
      return await runSenseAction("sense.notifications");
    case "sense.foreground":
      return await runSenseAction("sense.foreground");
    case "sense.usage":
      /**
       * 屏幕使用时长（`verify-action-registry.mjs` 对账：这里**必须真的读** `action.days`，
       * 否则 schema 里那个字段就成了摆设）。1 = 今天、7 = 最近 7 天，别的值当今天。
       */
      return await runSenseAction("sense.usage", { days: action.days });
    case "sense.screen":
      return await runSenseAction("sense.screen");

    /* ── 动手：零权限（全靠系统 Intent，见 lib/native-device.ts） ── */
    case "device.listApps": {
      const apps = await listLaunchableApps();
      if (!apps.length) return "这台设备上看不到能打开的 App（网页版没有这个能力）";
      const labels = apps.slice(0, 80).map((a) => a.label);
      const more = apps.length > labels.length ? `（共 ${apps.length} 个，这里列前 ${labels.length} 个）` : "";
      return `能打开的有 ${apps.length} 个${more}：${labels.join("、")}`;
    }
    case "device.openApp": {
      const r = await openApp(action.app);
      if (r.ok) return `打开了「${r.label ?? action.app}」`;
      const near = r.candidates?.length ? `。相近的有：${r.candidates.join("、")}` : "";
      return `没找到「${action.app}」${r.reason ? `：${r.reason}` : ""}${near}`;
    }
    case "device.share": {
      const r = await shareText(action.text, action.title);
      if (!r.ok) return `没分享出去：${r.reason ?? "面板没打开"}`;
      if (r.via === "system" || r.via === "web-share") return "分享面板已经打开，你挑发给谁";
      return "分享面板打不开，已经复制到剪贴板了";
    }
    case "device.clipboardRead": {
      const text = await clipboardRead();
      if (!text) return "剪贴板是空的（或者系统不让读 —— 安卓 10 起只允许在前台读）";
      const clipped = text.length > 2000 ? `${text.slice(0, 2000)}…（共 ${text.length} 字）` : text;
      return `剪贴板里是：${clipped}`;
    }
    case "device.clipboardWrite": {
      const ok = await clipboardWrite(action.text);
      return ok ? `已经复制 ${action.text.length} 字到剪贴板` : "没能写进剪贴板";
    }
    case "device.openMap": {
      const r = await openMap({ query: action.place, lat: action.lat, lng: action.lng });
      if (!r.ok) return `没能打开地图：${r.reason ?? "缺地点"}`;
      return `地图已打开${action.place ? `：${action.place}` : ""}`;
    }
    case "device.addCalendar": {
      const r = await addCalendarEvent({
        title: action.title,
        begin: action.begin,
        end: action.end,
        location: action.location,
        notes: action.notes,
      });
      if (!r.ok) return `没能打开日历：${r.reason ?? "未知原因"}`;
      return `日历里已经填好「${action.title}」，你按保存才真的写进去`;
    }

    case "media.import": {
      const url = action.url.trim();
      if (!/^https?:\/\//i.test(url)) return "需要一个 http(s) 开头的地址";
      try {
        const res = await fetch(url);
        if (!res.ok) return `下载失败（HTTP ${res.status}）`;
        const blob = await res.blob();
        const raw = action.name?.trim() || url.split("/").pop()?.split("?")[0] || "导入的音乐";
        const name = /\.[a-z0-9]{2,5}$/i.test(raw) ? raw : `${raw}.mp3`;
        const file = new File([blob], name, { type: blob.type || "audio/mpeg" });
        await usePlayer.getState().addFiles([file]);
        return `已导入「${name.replace(/\.[^.]+$/, "")}」`;
      } catch (err) {
        return `导入失败：${(err as Error).message || "网络错误"}（多半是对方没开跨域）`;
      }
    }
  }
}

/**
 * 执行一个动作，返回一句给人看的结果说明。
 *
 * 花园里的动作**顺手**落一条踪跡（用户 m04355："有动作的都要记录，然后附上心情和想说的话"）：
 * 一条记录 = 动作回执 + 可选的 mood（心情）+ say（想说的话），
 * 页面只读 `garden-trace`，不再让第二个人重复写一遍。
 */
/** 没真做成的事别写进纸上（回执里带这些字眼就当没发生） */
const VESTIGIA_REFUSAL = /还没|不能|不够|失败|得先|需要一个/;

const VESTIGIA_PLACES: Record<string, string> = {
  casa: "小屋前",
  portico: "拱廊下",
  fiori: "花圃",
  stagno: "池塘边",
  tavolo: "棋桌边",
};

/**
 * 把动作写成**纸上的那一句话**。
 *
 * 踪跡不是工具回执：回执是"玫瑰种下去了（种子 -1）"，纸上要的是"在花圃种下玫瑰"。
 * 所以这里按 kind 重写一遍，回执只在没有更好说法时兜底。
 */
function traceText(action: AppAction, receipt: string): string {
  const a = action as unknown as Record<string, unknown>;
  const fid = typeof a.species === "string" ? a.species : "";
  const name = fid ? (findFlower(fid)?.zh ?? "花") : "花";
  const q = typeof a.question === "string" ? a.question.trim() : "";
  switch (action.kind) {
    case "garden.flower.plant":
      return `在花圃种下${name}`;
    case "garden.flower.water":
      return `给${name}浇了水`;
    case "garden.flower.feed":
      return `给${name}施了肥`;
    case "garden.flower.pick":
      return `剪下一枝${name}，收进背包`;
    case "garden.flower.gift":
      return `把一枝${name}放在你门口`;
    case "garden.fish.cast":
      return "在池塘边抛了一竿";
    case "garden.fish.reel":
      return /钓|捞|挂|钩/.test(receipt) ? receipt.replace(/^在池塘/, "") : "收了竿，什么都没上钩";
    case "garden.gomoku.play":
      return "在棋桌前落了一子";
    case "garden.gomoku.pass":
      return "在棋桌让了一手";
    case "garden.gomoku.new":
      return "在棋桌新开了一局";
    case "garden.tarot.draw":
      return `在棋桌摆了${a.spread === "one" ? "一张" : "三张"}塔罗${q ? `，问的是「${q}」` : ""}`;
    case "garden.walk": {
      const label = typeof a.place === "string" ? VESTIGIA_PLACES[a.place] : "";
      return label ? `走到${label}` : "在花园里走了走";
    }
    case "garden.cesta.look":
      return "在池塘边看了看竹篮";
    default:
      return receipt;
  }
}

export async function runAction(action: AppAction, ctx: ActionContext): Promise<string> {
  const receipt = await runActionInner(action, ctx);
  if (action.kind.startsWith("garden.") && !VESTIGIA_REFUSAL.test(receipt)) {
    const extra = action as { mood?: unknown; say?: unknown; species?: unknown };
    const mood = typeof extra.mood === "string" ? extra.mood.trim() : "";
    const say = typeof extra.say === "string" ? extra.say.trim() : "";
    appendVestigium({
      kind: action.kind,
      ref: typeof extra.species === "string" ? extra.species : undefined,
      text: traceText(action, receipt),
      mood: mood || undefined,
      line: say || undefined,
    });
    /*
      「他此时的状态」不在这里写：它由**踪跡**推出来（`currentStatusText()` 读最近一条花园动作），
      所以上面那条 `appendVestigium` 一落，状态自然就变了 —— 不用再存第二份。
    */
  }
  return receipt;
}
