import { continuesSendBatch } from "@/lib/manual-send-drafts";
import { pushToast } from "@/lib/toast";
import { GeneratedDocumentDownload } from "@/components/shared/chat-tool-delivery";
import { QueuedReplyRow, StagedChatMessages, useManualDraftRows } from "@/components/chat/manual-send-rows";
import { ChatCrab } from "@/components/chat/chat-crab";
import { hasMarkdownSyntax, isMarkdownRule, needsMarkdownLayout, preserveMarkdownLiterals } from "@/lib/markdown-syntax";
import { chatModeSettings } from "@/lib/chat-mode-settings";
import { StoryPanel, StoryWritingCard, type StoryPanelScreen } from "@/components/story/story-panel";
import { StoryWindowMenu } from "@/components/story/story-window-menu";
import { activeStory, storyCast, storyPlayer } from "@/lib/story";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  BookOpen,
  FolderOpen,
  ChevronDown,
  ChevronUp,
  Ghost,
  Menu,
  Mic,
  Paperclip,
  Pause,
  Play,
  Search,
  X,
} from "lucide-react";
import { attachmentStatus } from "@/lib/attachments";
import { setChatPageActive } from "@/lib/chat-presence";
import { splitSegments, stripInvisible } from "@/lib/segment";
import { cleanAssistantMarkup } from "@/lib/assistant-cleanup";
import { EmptyChat } from "@/components/chat/empty-chat";
import { Avatar } from "@/components/shared/avatar";

/**
 * 去掉 **Markdown 记号**之后再判一次空。
 *
 * 为什么还得多这一层：`**`、`>`、`-`、`` ` ``、`[]()` 这些符号在正文里"看得见"，
 * 但 Markdown 渲染出来是空的 —— 用户 m07120 截图里那个**空气泡**就是这种：
 * 分段里有一段只剩记号/空白，气泡照画（还带 min-w），里面什么都没有。
 */
function hasRenderedText(s: string | undefined | null): boolean {
  if (!s) return false;
  if (isMarkdownRule(s) || /!\[[^\]\n]*\]\(<?https?:\/\//i.test(s)) return true;
  const bare = s
    /*
      ⚠️ 2026-10（用户 m09523 截图：定时唤醒那条消息两段之间多一个空框）：
      **图片/链接语法要先整段删掉再判空**。原来的写法只删 `!` `[` `]` `(` `)`
      这几个符号，`![]( )`、`![](null)` 这种"空图片"会剩下一个 URL 残留被当成正文，
      于是画出一个没有内容的图片框。链接则只保留可读文字（`[看图]( )` → 「看图」）。
      空地址的（`![]( )`、`[看图]( )`）要单独处理：Markdown 不会解析它们，
      会原样显示成一行括号，等于一个空框。
    */
    .replace(/!\[[^\]]*\]\(\s*\)/g, "")
    .replace(/\[([^\]]*)\]\(\s*\)/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    // 「只有序号/列表符、没有内容」的一行（`1.`、`-`、`•`）—— 渲染成空列表项就是空框
    .replace(/^\s*(?:\d+[.)]|[-*+•])\s*$/gm, "")
    // HTML 实体写成的空白 / 裸 HTML 标签（`<br>`、`<div></div>`）渲染出来都没有字
    .replace(/&(?:nbsp|ensp|emsp|thinsp|zwnj|zwj);/gi, "")
    .replace(/<\/?[a-zA-Z][^>]*>/g, "")
    .replace(/[*_~#>`!|()[\]]/g, "")
    .replace(/[\s\u200b-\u200f\u2060\ufeff]/g, "");
  return bare.length > 0;
}

/**
 * 只剩标点/符号（`·`、`。`、`-`、`…`、`——`、`)）`）也算"没内容"。
 *
 * 为什么还要这一层：模型偶尔会把分隔符单独输出成一个 part（真机截图里那个
 * "一个小圆点的气泡"），剥掉 Markdown 记号后它还剩一个 `·`，`hasRenderedText`
 * 判它有字，于是画一个 `min-w-[4em]` 的小框，看起来就是空气泡。
 */
function isPunctOnly(s: string | undefined | null): boolean {
  if (!s) return true;
  return /^[\s\p{P}\p{S}]*$/u.test(s);
}

/**
 * 最后一道兜底：**渲染完真的没字，就把这颗气泡藏掉**。
 *
 * 为什么还要这一层（用户 m09523 截图：定时唤醒那条两段之间多一个空框）：
 * `hasRenderedText` 是拿字符串猜的，可有些写法"有字"却渲染不出任何东西——
 * 空地址图片 `![]( )`、只有序号的一行 `1.`、未知标记…… 猜漏一个就是一个空框。
 * 这里在挂载后量一次 `innerText`：没有可见文字、也没有图片/视频/画布，
 * 就 `display: none`。用回调 ref（commit 阶段）所以不会闪一下再消失。
 */
/* ────────────────────────────────────────────────────────────────
 * **正文清洗与去重**（下面这段全是纯函数、不引用外面的东西 ——
 * `verify-text-clean.mjs` 会把 `#region body-clean` 到 `#endregion body-clean`
 * 之间抽出来单独跑断言。改这里记得跑一遍那个脚本。）
 * ──────────────────────────────────────────────────────────────── */
// #region body-clean

/** 判断"是不是同一段重说"时比对开头的字数。20 字足够长：正常正文不会巧合撞上。 */
const DEDUP_HEAD = 20;

/**
 * ⚠️ **内部标签**（用户 m02108 实机截图：气泡里原样露出
 * `<thinking_mode>auto</thinking_mode>`，另一条露出 `<answer>`）：
 * 模型偶尔会把模式自己的标记当正文吐出来。三类分开处理，**只影响画出来，不改数据**：
 *
 *   ① `thinking_mode` / `thinking` / `reasoning` —— **整段删掉，连内容一起**：
 *      那是内部思考，本来该走「思考」那一栏；留在正文里等于把后台的话摆到台面上。
 *   ② `answer` / `tool_call` / `function_call` / `antml:*` —— **只删标签、保留正文**：
 *      标签里面包的往往就是他要说的话，一个字都不能吞。
 *   ③ 兜底：**没闭合的标签**（流被步数/时间上限截断时最常见）只删标签本身 ——
 *      不知道内容到哪儿结束，宁可多留字也不能把回答删掉。
 */
const INTERNAL_DROP_BLOCK =
  /<(?:thinking_mode|thinking|reasoning)\b[^>]*>[\s\S]*?<\/(?:thinking_mode|thinking|reasoning)\s*>/gi;
const INTERNAL_LOOSE_TAG =
  /<\/?(?:thinking_mode|thinking|reasoning|answer|tool_call|tool_calls|function_call|function_calls|antml:[\w:.-]+)[^>]*>/gi;

/**
 * 上游噪音清洗（2026-11，Gemini 中转）：只处理三种"绝不可能是正文"的东西，
 * 其余一律不动 —— 宁可漏，不可误删。
 *   ① 连续 4 个以上的同一种符号（`}}}}` `||||` `====`）→ 一个省略号
 *   ② 日语的工具宣告句（`ツールを実行します`）→ 删
 *   ③ 英文工具宣告句（`I'm going to call ...` / `Let's call the tool ...`）→ 删
 */
const NOISE_RUN = /([}\]|)]|\\|\/|=|_|~|\^|\*|-)\1{3,}/g;

/**
 * **工具调用 JSON 漏进正文**（2026-11，Gemini 中转）：
 * 上游把 functionCall 直接序列化成文本塞进 content，屏幕上就是
 * `[{"name":"default_api:emotion_report","arguments":{...}}]` 一大坨。
 * 这种内容一个字符都不该出现在对话里 —— 整段删掉（"动了 1 次手"那行还在）。
 * 先删 JSON、再折叠符号：反过来的话 `}}` 会先被折成「…」，就匹配不到了。
 */
/* 引号可能是单引号也可能是双引号（不同中转拼得不一样），字符类里直接写两种 */
const TOOL_CALL_JSON_ARRAY = /\[\s*\{\s*["']name["']\s*:\s*["'][^"']*["'][\s\S]*?\}\s*\]/g;
const TOOL_CALL_JSON_OBJ =
  /\{\s*["']name["']\s*:\s*["'][^"']*["']\s*,\s*["']arguments["'][\s\S]*?\}\s*\}/g;
/* 被截断的（只写到一半就被 length 砍了）：从 JSON 起点一路删到结尾 —— 后面不可能还有正文 */
const TOOL_CALL_JSON_CUT = /(?:\[\s*)?\{\s*["']name["']\s*:\s*["'][^"']*["'][\s\S]*$/g;
const TOOL_ANNOUNCE =
  /(?:ツールを実行します[。！!]?|(?:I(?:'m| am) (?:going to|about to) (?:call|invoke)|Let'?s call (?:the )?tool)[^.!?\n]*[.!?]?)/gi;

function cleanUpstreamNoise(s: string, preserveLayout = false): string {
  if (!s) return s;
  const text = s
    .replace(TOOL_CALL_JSON_ARRAY, "")
    .replace(TOOL_CALL_JSON_OBJ, "")
    /* 截断版放在完整版之后：完整的先删掉，剩下的才是"写到一半"的 */
    .replace(TOOL_CALL_JSON_CUT, "");
  if (preserveLayout) return text;
  const out = text.replace(NOISE_RUN, "…")
    .replace(TOOL_ANNOUNCE, "")
    /* 折叠出来的孤零零一行「…」删掉（那是 JSON 残片被压扁，不是正文） */
    .replace(/^[ \t]*…[ \t]*$/gm, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^[ \t]+/, "");
  /* 全删空了就退回原文：宁可留着怪东西，也不能把整条回复清没 */
  return out.trim() ? out : s;
}

/** 删掉内部标签（整段删 / 只删标签见上面两条规则的说明） */
function stripInternalTags(s: string, preserveLayout = false): string {
  if (!s) return s;
  if (useApp.getState().settings.assistantAutoClean !== false) s = cleanAssistantMarkup(s, preserveLayout);
  const t =
    s.indexOf("<") < 0 ? s : s.replace(INTERNAL_DROP_BLOCK, "").replace(INTERNAL_LOOSE_TAG, "");
  return cleanUpstreamNoise(t, preserveLayout);
}

/** 去重比对用的归一化：内部标签、Markdown 记号、空白都不算数，只留下可读文字 */
function dedupeNorm(s: string): string {
  return stripInternalTags(s ?? "")
    .replace(/[\]*_~`#>`|[()!]/g, "")
    .replace(/[\s\u200b-\u200f\u2060\ufeff]/g, "");
}

/** 太短的段不参与去重判定："嗯。"、"我在。" 这种本来就该反复出现 */
const DEDUP_MIN = 8;

/** 一段的"指纹"：去掉标签/记号/空白后的**开头 20 字**；不足 8 字 → 不判定 */
function dedupeKey(norm: string): string {
  return norm.length < DEDUP_MIN ? "" : norm.slice(0, DEDUP_HEAD);
}

/**
 * **重复段去重**：同一段被"每轮从头重说"时只留一份（用户截图里的
 * 「分段气泡 + 后面又一大块重复」）。
 *
 * 判据就是"开头 20 字"（去空白、去记号之后算，Markdown 重新排版也认得出来），
 * 指纹重复的段丢掉。丢掉的是"又说了一遍"的部分，**只出现在最后一轮里的新内容仍然保留**，
 * 合起来就是最后那份完整正文。
 *
 * 另有一条更狠的：某一段**完整包含了前面已经画出来的全部内容** → 它是整段重说，
 * 直接把前面那些换掉（"最后一次完整版本"胜出，不会前后各一份）。
 */
function dedupeByHead(segments: string[]): string[] {
  const kept: number[] = [];
  const seen = new Set<string>();
  let all = "";
  for (let i = 0; i < segments.length; i += 1) {
    const norm = dedupeNorm(segments[i] as string);
    const key = dedupeKey(norm);
    if (key && all.length >= DEDUP_MIN && norm.includes(all)) {
      /* ① 整段重说：这一段把前面画过的内容全包住了 → 前面那些是旧版本，作废，只留它 */
      kept.length = 0;
      seen.clear();
      all = "";
    } else if (key && (seen.has(key) || all.includes(key))) {
      /* ② 开头 20 字跟前面某段一样（或藏着前面某段里）→ 又说了一遍，丢掉后来这份 */
      continue;
    }
    if (key) seen.add(key);
    kept.push(i);
    all += norm;
  }
  return kept.map((i) => segments[i] as string);
}

/**
 * 分段气泡（`m.parts`）去重：只过滤重复的段，**顺序和结构一点不动**
 * （段间距、逐条浮现的动画都靠这个数组）。
 */
function dedupeParts(parts: string[]): string[] {
  return parts.length < 2 ? parts : dedupeByHead(parts);
}

/**
 * 把正文切成"句子 / 句间空白"的块，拼回去跟原文一字不差。
 * 切法跟 `lib/segment.ts` 一个口径：只在中文句末标点后切，**不切英文句点**
 * （小数、网址、缩写会被误伤）。
 */
function sentenceTokens(s: string): string[] {
  const tokens: string[] = [];
  const re = /[^。！？!?…\n]+[。！？!?…]*[”」』）)]*/g;
  let last = 0;
  for (const m of s.matchAll(re)) {
    const at = m.index ?? 0;
    if (at > last) tokens.push(s.slice(last, at));
    tokens.push(m[0]);
    last = at + m[0].length;
  }
  if (last < s.length) tokens.push(s.slice(last));
  return tokens;
}

/**
 * 正文级去重：
 *   ① 有空行的：按段落比，重复的段只留一份；
 *   ② 没有空行的（工具循环把几轮正文**直接连在一起**，实际最常见）：按句子比；
 * 一处都没去掉时**原样返回** —— 不能因为"看起来像重复"就动排版。
 */
function dedupeBody(text: string): string {
  if (!text) return text;
  let out = text;
  const paras = out.split(/\n{2,}/);
  if (paras.length > 1) {
    const kept = dedupeByHead(paras);
    const changed = kept.length < paras.length || kept.some((p, i) => p !== paras[i]);
    if (changed) out = kept.join("\n\n");
  }
  const tokens = sentenceTokens(out);
  if (tokens.length > 1) {
    const kept = dedupeByHead(tokens);
    if (kept.length < tokens.length) out = kept.join("");
  }
  return out;
}

/**
 * 渲染前的轻量清理：内部标签、`|||` 分段符、**空地址**的图片/链接。
 *
 * `[看图]( )` 这种 Markdown 不认（地址是空的），会原样显示成一行括号，
 * 屏幕上就是"一个带括号的空框"。这里把空地址链接压成纯文字、空地址图片直接删掉。
 */
function cleanTextForRender(s: string, preserveLayout = false): string {
  if (preserveLayout) return stripInternalTags(s, true);
  return (
    stripInternalTags(s)
      /**
       * ⚠️ 2026-10-29（用户截图："定时唤醒气泡里出现 III"）：
       * `|||` 是分段分隔符。分段关掉（或老消息没写 parts）时，它会被当成正文
       * 原样画出来 —— 屏幕上就是三根竖杠，看着像排版坏了。
       * 渲染前统一换成换行：既去掉了记号，也**一个字都没丢**（分隔处本来就是断句）。
       */
      .replace(/[ \t]*\|{2,}[ \t]*/g, "\n\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/!\[[^\]]*\](\(\s*\))/g, "")
      .replace(/\[([^\]]+)\]\(\s*\)/g, "$1")
  );
}
// #endregion body-clean

/** 整条正文 / 分段正文的清洗结果按文本缓存：流式时只有正在写的那条文本在变，其余全命中 */
const cleanMemo = new Map<string, string>();
const partMemo = new Map<string, string>();
function memoBy(cache: Map<string, string>, s: string, make: () => string): string {
  const hit = cache.get(s);
  if (hit !== undefined) return hit;
  const out = make();
  if (cache.size > 300) cache.clear();
  cache.set(s, out);
  return out;
}
function cleanForRender(s: string): string {
  return memoBy(cleanMemo, s, () => {
    const layout = needsMarkdownLayout(s);
    return preserveMarkdownLiterals(s, (text) => {
      const clean = cleanTextForRender(stripActionLines(text), layout);
      return layout ? clean : dedupeBody(clean).replace(/\n{3,}/g, "\n\n");
    });
  });
}

/** 分段气泡里的**某一段**：只清洗、不去重（跨段的重复由 `dedupeParts` 负责，别把一段删成半截） */
function cleanPartForRender(s: string): string {
  return memoBy(partMemo, s, () => preserveMarkdownLiterals(s, (text) => cleanTextForRender(stripActionLines(text))));
}

/**
 * 每条消息画之前要算的三样：切思考、去重分段、判空壳。
 * 流式时 store 每 100ms 换一次 conversations，但**没变的消息还是同一个对象**
 * （`patchMessage` 只替换正在写的那条：`m.id === messageId ? {...m, ...patch} : m`），
 * 所以按对象身份缓存 —— 60 条里每次只有 1 条真重算。
 * 历史结论（别删）：m03533 定时回复/主动唤醒先建空消息再填内容，中间几秒 content 为空且不走 liveId，
 * 不兜只剩头像=空壳（判定即 noBody）；m02108 工具循环每轮从头重说，dedupeParts 只做画前过滤；
 * m07120 正文只剩 `**`/`>`/`[]()` 记号的，剥掉记号后没字，按空壳处理（用 hasRenderedText 判）。
 */
type PreparedRow = {
  m: ChatMessage; visibleParts: string[]; noBody: boolean; quoted: string | null;
  pages: ReturnType<typeof separateChatHtml>["pages"]; markdownLayout: boolean;
  bodyBeforeHtml: string;
};
const preparedRows = new WeakMap<ChatMessage, PreparedRow>();

const storySegments = new WeakMap<ChatMessage, { sentences?: number; parts: string[] }>();

function storyParts(message: ChatMessage, sentences?: number) {
  const cached = storySegments.get(message);
  if (cached && cached.sentences === sentences) return cached.parts;
  const parts = splitSegments(message.content, { maxSentences: sentences });
  storySegments.set(message, { sentences, parts });
  return parts;
}

function prepareMessage(raw: ChatMessage, matchesEarlierUser: (quote: string) => boolean, streaming: boolean): PreparedRow {
  const base = splitThoughtMsg(raw);
  const source = base.content ?? "";
  const { quote: quoted, body } = base.role === "assistant"
    ? splitAssistantReplyQuote(source, matchesEarlierUser, streaming)
    : splitQuote(source);
  const hit = preparedRows.get(raw);
  if (hit?.quoted === quoted && hit.bodyBeforeHtml === body) return hit;
  const { body: text, pages } = separateChatHtml(body);
  // Historical parts may still contain the original quote or have been laid
  // out as Markdown because of its leading '>'. Re-split the clean body.
  const m = text !== source
    ? { ...base, content: text, parts: undefined }
    : base;
  const visibleParts = dedupeParts((m.parts ?? []).filter((p) => hasRenderedText(p) && !isPunctOnly(p)));
  const noBody = m.role !== "user" && !hasRenderedText(m.content) && !m.requestError && !quoted &&
    messageWebSources(raw).length === 0 && visibleParts.length === 0 && !m.attachments?.length && !m.storyWritings?.length && !pages.length;
  const made: PreparedRow = { m, visibleParts, noBody, quoted, pages, markdownLayout: needsMarkdownLayout(m.content), bodyBeforeHtml: body };
  preparedRows.set(raw, made);
  return made;
}

/**
 * Gemini 系中转会把「思考」直接拼进正文（`I'm deep in thought…` 那一大段），
 * 结果思考摆在正文里、还占满一屏。这里做**保守切分**：
 *   · 只在开头出现明显思考特征时动手
 *   · 必须有明确的分隔（`---` / `## ` / `回复：` / 英文思考段 + 中文正文）
 *   · 拿不准就不切 —— 宁可留一段怪文字，也不能把正文切走
 */
const THOUGHT_OPEN =
  /^(?:#{1,3}\s*(?:thinking|reasoning|thought)|<\s*thought\s*>|\*\*\s*(?:thinking|reasoning)\s*\*\*|i(?:'m| am) (?:deep )?in thought|let me think|thinking process|分析一下|思考过程)/i;

function splitLeadingThought(s: string): { thought: string; body: string } {
  const text = s ?? "";
  const head = text.slice(0, 400).trimStart();
  if (!head || !THOUGHT_OPEN.test(head)) return { thought: "", body: text };

  // ① 明确分隔符
  const sep = text.search(
    /\n{2,}(?:-{3,}|\*{3,}|#{1,3}\s|(?:回复|回答|答案|Answer|Response)\s*[:：])/i,
  );
  if (sep > 0) {
    const thought = text.slice(0, sep).trim();
    const body = text
      .slice(sep)
      .replace(/^\s*(?:-{3,}|\*{3,})?\s*/, "")
      .replace(/^(?:回复|回答|答案|Answer|Response)\s*[:：]\s*/i, "")
      .trim();
    if (thought.length >= 20 && body.length > 0) return { thought, body };
  }

  // ② 英文思考 + 中文正文：在第一处中文之前切（用户截图就是这种）
  const firstCjk = text.search(/[\u4e00-\u9fff]/);
  if (firstCjk > 200) {
    let cut = text.lastIndexOf("\n", firstCjk);
    if (cut < 100) cut = firstCjk;
    const thought = text.slice(0, cut).trim();
    const body = text.slice(cut).trim();
    if (thought.length >= 200 && body.length > 0) return { thought, body };
  }
  return { thought: "", body: text };
}

/** 渲染前把「混在正文里的思考」挪回 thinking —— 下游一行都不用改 */
function splitThoughtMsg<T extends { content?: string; thinking?: string }>(m: T): T {
  const r = splitLeadingThought(m.content ?? "");
  if (!r.thought) return m;
  return {
    ...m,
    content: r.body,
    thinking: [r.thought, m.thinking].filter(Boolean).join("\n\n"),
  };
}

function hideIfRenderedEmpty(el: HTMLDivElement | null): void {
  if (!el) return;
  const hasText = el.innerText.trim().length > 0;
  const hasMedia = el.querySelector("img, video, canvas, hr") !== null;
  el.style.display = hasText || hasMedia ? "" : "none";
}
import { HtmlPreviewButton } from "@/components/shared/file-preview";
import { isHtmlFile, separateChatHtml } from "@/lib/file-blocks";
import { Markdown } from "@/components/shared/markdown";
import { SegmentBubbles } from "@/components/chat/segment-bubbles";
import { Composer } from "@/components/chat/composer";
import { MessageActions } from "@/components/chat/message-actions";
import { CopyMessageSheet, type CopyMessage } from "@/components/chat/copy-message-sheet";
import { MessageSourceScope } from "@/components/chat/message-source-scope";
import { messageWebSources } from "@/lib/web-sources";
import { ThinkingSheet } from "@/components/chat/thinking-sheet";
import { SummaryLine } from "@/components/chat/summary-line";
import { RecallDetails } from "./recall-details";
import { SummarySourceDeck } from "@/components/chat/summary-source-deck";
import { Ticker } from "@/components/chat/ticker";
import { ChatDrawer } from "@/components/chat/chat-drawer";
import type { DrawerPage } from "@/components/chat/solid-chat-drawer";
import { resolveAiName } from "@/lib/branding";
import { crumb } from "@/lib/breadcrumbs";
import { greetingFor } from "@/lib/greeting";
import { usePlayer } from "@/lib/player";
import { useApp } from "@/lib/store";
import { transcribe } from "@/lib/voice-service";
import type { Attachment, ChatMessage } from "@/lib/types";
import { stripActionLines, useChatStream } from "@/lib/use-chat";
import { useActivity } from "@/lib/use-activity";
import { useStickToBottom } from "@/lib/use-stick-to-bottom";
import { chatStyleValue } from "@/lib/chat-style";
import { SolidChatRipple } from "./solid-chat-ripple";
import { chatFontPx } from "@/lib/ux";
import { cn, formatClock } from "@/lib/utils";
import { isSolid, materialOf } from "@/lib/material";
import { consumeDrawerRequest } from "@/lib/drawer-request";
import { useDismissable } from "@/lib/dismiss-stack";
import { useMessageWindow } from "@/components/chat/use-message-window";
import { useNoticeMessage } from "@/components/chat/use-notice-message";
import { ReplyTyping } from "@/components/chat/reply-typing";
import { useChatGlass } from "@/components/chat/use-chat-glass";
import { QuoteBar } from "@/components/chat/quote-bar";
import { isVerbatimQuote, splitAssistantReplyQuote, splitQuote } from "@/lib/quote";

/**
 * **引用头**：发送引用时把 `> 引用：xxx\n\n正文` 拼在你这条消息前面（见下面 Composer 的 onSend）——
 * 这样你和他都看得见引的是哪句、模型也能从上下文读到。
 * 显示时摘出来单独摆一条小灰条（用户 m01498 第 1 条："跟微信那样"）；数据本身不动。
 * 解析/校验在 `src/lib/quote.ts`，小条在 `quote-bar.tsx` —— 用户与 AI 共用一套（用户 m01264）。
 */

export function ChatView({ noticeMessageId }: { noticeMessageId?: string } = {}) {
  const conversations = useApp((s) => s.conversations);
  const activeId = useApp((s) => s.activeId);
  const settings = useApp((s) => s.settings);
  const story = useApp(activeStory);
  const storyRoles = useApp((s) => s.storyRoles);
  const conv = conversations.find((c) => c.id === activeId) ?? null;
  const storyWindow = conv?.storyWindow;
  const cast = useMemo(() => story ? storyCast(story, storyRoles, storyWindow) : [], [story, storyRoles, storyWindow]);
  const storyRole = cast[0];
  const player = story ? storyPlayer(story, storyRoles) : undefined;
  const castName = cast.map((role) => role.name).join("、");
  const delivery = chatModeSettings(settings, Boolean(story));
  const aiPlain = (story ? story.messageStyles?.ai : settings.aiMessageStyle) === "plain";
  const userPlain = (story ? story.messageStyles?.user : settings.userMessageStyle) === "plain";
  const [storyPanel, setStoryPanel] = useState<StoryPanelScreen | null>(null);
  const [drawerPage, setDrawerPage] = useState<DrawerPage | null>(null);
  const menu = drawerPage !== null;
  /** 会话列表每行的 ⋯ 菜单（第 3 条：重命名 / 置顶 / 删除 收进一个菜单） */
  const [rowMenu, setRowMenu] = useState<string | null>(null);
  /** **自绘改名对话框**（用户第 7 条：系统那个白底 CANCEL/OK 太不搭） */
  const [renameFor, setRenameFor] = useState<{ id: string; text: string } | null>(null);
  /** 底部弹出的思考链（Claude 那种一层）—— null 表示没打开 */
  const [thinkSheetId, setThinkSheetId] = useState<string | null>(null);
  const [summarySources, setSummarySources] = useState<{ conversationId: string; ids: string[]; trigger: HTMLButtonElement } | null>(null);
  useEffect(() => setSummarySources(null), [activeId]);
  const navigate = useNavigate();
  const scroller = useRef<HTMLDivElement>(null);
  /**
   * **悬浮对话框**（用户 m02002："对话框独立，改成悬浮聊天浮层，然后消息是可滚动消息流，
   * 滑动时会一条条从对话框过去，而对话框保持不动"）。
   *
   * 做法：输入框那一块从"文档流里的最后一行"改成**浮在消息区上面**（absolute），
   * 消息区因此铺满整屏、真的从它下面滑过去。
   * 代价是最后一条消息会被它盖住 → 量它的实际高度，给消息列表补等量的底部留白
   * （输入框长高了留白跟着长，用 ResizeObserver，写死一个数迟早不够）。
   */
  const composerWrap = useRef<HTMLDivElement>(null);
  const [padBottom, setPadBottom] = useState(168);
  /**
   * **聊天页存在感**（用户 m01146）：他正聊着时，别让他自己排的唤醒插进来。
   * 这一面旗子只活在模块变量里（见 `lib/chat-presence`），页面卸载就撤掉。
   */
  useEffect(() => {
    setChatPageActive(true);
    return () => setChatPageActive(false);
  }, []);
  useEffect(() => {
    const el = composerWrap.current;
    if (!el) return;
    const sync = () => {
      const h = Math.round(el.offsetHeight);
      setPadBottom(h + 14);
      /**
       * 顺手把这块的高度发布成 CSS 变量：**全屏浮着的东西**（全局音频悬浮球，
       * `audio-widget.tsx`）得知道输入框占了多高，否则球会落在输入框底下、点都点不到
       * （用户 m03024 第 5 条："小球不能遮挡底部导航等关键按钮"）。
       * 这个值**已经含底部导航的高度**（`pb-composer` 里加了它）。
       */
      document.documentElement.style.setProperty("--q-composer-h", `${h}px`);
    };
    sync();
    /**
     * 回调里 `setPadBottom` 会改消息列表的底部留白 → 可能再次改变观测量，
     * 浏览器于是抛 "ResizeObserver loop completed with undelivered notifications"。
     * 这是良性警告，但会在真机的全局 error 钩子里被当成崩溃处理（用户 m02470）。
     * 挪到下一帧再量，循环就断开了。
     */
    const ro = new ResizeObserver(() => requestAnimationFrame(sync));
    ro.observe(el);
    return () => {
      ro.disconnect();
      // 离开对话页要把变量撤掉，不然别的页面的悬浮球会被顶得老高
      document.documentElement.style.removeProperty("--q-composer-h");
    };
  }, []);
  const { staged, removeDraft, stageDraft, confirmDrafts } = useManualDraftRows(conv?.id);
  const manualBatch = settings.mergeSend !== false;
  const empty = (!conv || conv.messages.length === 0) && staged.length === 0;
  const liquid = materialOf(settings) === "liquid";
  /* 长对话只铺最近几十条，往上翻再补（微信式分批渲染，见 use-message-window） */
  const win = useMessageWindow(conv?.messages ?? [], conv?.id ?? "", scroller, liquid && story ? 24 : undefined);
  const summaryAt = conv?.summary?.upToIndex ?? 0;
  /* AI 引用校验用：她说过的原话（用户 m01264 —— 模型编造引句时宁可不画引用条） */
  const userWords = useMemo(
    () => (conv?.messages ?? []).flatMap((message, index) =>
      message.role === "user" ? [{ index, body: splitQuote(message.content).body }] : []),
    [conv?.messages],
  );
  const aiName = castName || resolveAiName(settings.aiName);
  const hydrated = useApp((s) => s.hydrated);
  /** 他现在醒着还是打盹（只由 lib/awake.ts 写）—— 用户 m10324 要能一眼看到 */
  const awakeState = useApp((s) => s.awakeState);
  // 发送逻辑与语音页共用（见 lib/use-chat.ts）
  const { busy, replying, pendingCount, awaitingReply, liveId, step, send, sendBatch, regenerate, stop } = useChatStream();
  const thinkSource = conv?.messages.find((m) => m.id === thinkSheetId);
  const thinkSheet = thinkSource && splitThoughtMsg(thinkSource);
  const showQueuedReply = Boolean(conv && awaitingReply.includes(conv.id));
  // 感知层：告诉 AI 你此刻在干什么（上一条活动会留在轨迹里）
  useActivity("在和你聊天", conv?.title ?? "新对话");

  /*
    「他现在知道什么」——原来这句在 Composer（对话框里）占一行，
    现在挪到**顶部栏**（用户要求："不要放在对话框占地方"）。
    所以订阅提到这一层来，因为顶部栏在 ChatView 里。
  */
  const activity = useApp((s) => s.activity);
  const nowPlaying = usePlayer((s) => {
    const t = s.tracks.find((x) => x.id === s.currentId);
    return t ? `${t.name}${s.playing ? " · 播放中" : " · 暂停"}` : "";
  });

  const solidPaper = isSolid(settings);
  /* 液态：抽屉换玻璃壳、功能区八条、螃蟹桌宠进对话页、抽屉斜插折角（第 3/4/8/9/10/11 条）。
     判材质只走 materialOf（lib/material.ts 的规矩），纯色下这些 DOM 一份都不渲染。 */
  useDismissable(solidPaper && Boolean(rowMenu || renameFor), () => {
    if (renameFor) setRenameFor(null);
    else setRowMenu(null);
  });
  const wireText = `${
    activity ? `${activity.label}${activity.detail ? ` · ${activity.detail}` : ""}` : ""
  }${nowPlaying ? `${activity ? " · " : ""}正在听 ${nowPlaying}` : ""}`;
  const hasWire = Boolean(activity || nowPlaying);

  // 他请求「打开对话列表」时，落到这一页
  const openPanel = useApp((s) => s.openPanel);
  useEffect(() => {
    if (openPanel?.id !== "chat_drawer") return;
    useApp.getState().setPanel(null);
    setDrawerPage("conversations");
  }, [openPanel]);

  /**
   * **从二级页退回一级，侧边栏要跟着回来**（用户 m03470 原话："二级返回一级是到侧边栏的，
   * 因为我是在侧边栏点开他们后续的，不应该返回到对话页，不然我每次都要再展开侧边栏。"）
   *
   * 二级页那颗箭头跟抽屉不是父子（抽屉长在这一页里），所以点下去只往 `lib/drawer-request`
   * 里留一面旗子；落到对话页时取走、把抽屉拉开。纯色世界没有这个旗子，等于不存在。
   */
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  useEffect(() => {
    if (!consumeDrawerRequest()) return;
    setDrawerPage("entries");
  }, [pathname]);

  // 抽屉打开时把底部导航收起来（用户在抽屉里选完会关抽屉，导航就回来）
  useEffect(() => {
    const root = document.documentElement;
    if (menu) root.dataset.drawerOpen = "1";
    else delete root.dataset.drawerOpen;
    return () => {
      delete root.dataset.drawerOpen;
    };
  }, [menu]);

  /**
   * ⭐ **自动跟滚**（用户 m01498 第 4 条："ai回复消息时，界面不能翻动，会上下抽搐，
   * 改一下，即使他在回复我也可以上翻界面"）。
   *
   * 以前是"消息一变就 `scrollTop = scrollHeight`" —— 流式回复每 100ms 就改一次内容，
   * 于是你手指往上翻的同一时刻它又把你拽回底部：表现就是**抽搐**、翻不上去。
   * 现在只在"你本来就在底部"（离底 < 80px）时才跟着滚；你一上翻，它就老实待着不动，
   * 由右下角「↓ 回到最新」按钮决定什么时候回来。
   */
  const stickBottom = useRef(true);
  /**
   * ⭐ 用户 m03024 第 2 条（"只有按住不动才能弹层，滑动停留不能有弹层，跟微信一样"）：
   *   列表**只要滚动过**（手指拖动、惯性滑动、流式自动跟滚都算）就撤销"正按着的那次长按"。
   *   为什么不能只靠 pointermove 的位移阈值：安卓一旦判定为滚动手势就会发 `pointercancel`，
   *   之后再没有 pointermove；可那次 cancel **也可能是**"长按 select-none 气泡"的触感 cancel
   *   （两件事长得一模一样，见 quotePress 上面那段），所以 pointercancel 不能无条件清零。
   *   真正能区分的是**滚动本身** —— 它一定会发 scroll 事件。
   *   这里用 ref 转发，避免把 quotePress 里那三个 ref 提前声明（会打乱文件顺序）。
   */
  const cancelPressRef = useRef<() => void>(() => {});
  useEffect(() => {
    const el = scroller.current;
    if (!el || !stickBottom.current) return;
    el.scrollTop = el.scrollHeight;
    /* 依赖里必须有 padBottom：输入条高度一变（贴底规则、键盘弹起、模型行换行），
       列表底部留白就跟着变，可原来这里只跟着消息滚 —— 留白变出来的那段空间没人补，
       最后一条消息就压在输入条底下（用户 m03354："你看这条消息是不是被对话框给遮住了，
       能不能设置一下，就是消息发出来之后有个距离自动就往上弹，然后有个安全范围就是
       不会跟输入框重叠"）。 */
  }, [padBottom, conv?.messages, liveId, staged, showQueuedReply]);

  /* 键盘弹起/收起时重新贴底（用户 m03679 第 2 条："气泡的字会被对话框挡住"）。
     上面那个 effect 只跟"消息/留白"走，而键盘变的是**可视区高度**、依赖不变，
     所以另起一个 hook 监听消息区高度。逻辑见 lib/use-stick-to-bottom.ts。 */
  useStickToBottom(scroller, stickBottom);
  const bubbleGlass = settings.chatStyle?.bubble;
  useChatGlass(
    scroller,
    liquid && !empty && Boolean(chatStyleValue(bubbleGlass, "blur") || chatStyleValue(bubbleGlass, "refraction")),
    liquid && !empty && Boolean(story),
  );

  /** 翻上去超过一屏半就浮出「回到最新」 */
  const [showJump, setShowJump] = useState(false);
  const jumpVisible = useRef(false);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let pending = 0;
    const updateScroll = () => {
      pending = 0;
      const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
      /* 离开底部就停手、回到最底（<24px）才重新跟上。
         中间那段（24~80）**不翻状态** —— 手指拖到一半时来回跨过 80 也不会抖 */
      if (gap > 80) stickBottom.current = false;
      else if (gap < 24) stickBottom.current = true;
      const visible = gap > 420;
      if (visible !== jumpVisible.current) {
        jumpVisible.current = visible;
        setShowJump(visible);
      }
    };
    const onScroll = () => {
      cancelPressRef.current();
      if (!pending) pending = requestAnimationFrame(updateScroll);
    };
    /* ⭐ 手指一按就"放手"：流式还在蹦的时候，你指尖刚碰上去它就该停，
       而不是等你拖出 80px —— 那 80px 里它可能已经把你拽回底部一两次了 */
    const onGrab = () => {
      stickBottom.current = false;
    };
    updateScroll();
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("pointerdown", onGrab, { passive: true });
    el.addEventListener("touchstart", onGrab, { passive: true });
    return () => {
      cancelAnimationFrame(pending);
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("pointerdown", onGrab);
      el.removeEventListener("touchstart", onGrab);
    };
  }, [conv?.id]);

  /** 换会话时先当成"贴在底部"（不然上个会话翻到一半，切过来会停在半空） */
  useEffect(() => {
    stickBottom.current = true;
    jumpVisible.current = false;
    setShowJump(false);
  }, [conv?.id]);

  /**
   * 对话内搜索。
   *
   * 用户："对话长了，最上面的消息不好翻了…塞一个简单的信息翻找"。
   * 做法：搜正文 + 思考过程，命中数显示成 i/N，上下键逐条跳，
   * 跳过去的那条闪一下（不然不知道跳到哪了）。
   */
  const [findOpen, setFindOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hitIndex, setHitIndex] = useState(0);
  const [flashId, setFlashId] = useState<string | null>(null);

  useNoticeMessage(noticeMessageId, hydrated, win.reveal, setFlashId);

  // 安卓返回键：搜索条开着时先收搜索条（Esc 之外的另一条路，见 lib/dismiss-stack.ts）
  useDismissable(findOpen, () => setFindOpen(false));

  /**
   * **引用**（用户："长按引用就可以"）。
   *
   * 语义（跟用户定的）：引用的是**你点中的那一个气泡** —— 开着分段回复时他一条消息有
   * 好几个气泡，长按哪一段就引哪一段；关掉分段回复时只有一个气泡，于是自然就是"引整条"。
   * 发送时把 `> 引用：…` 拼在你这条消息**前面**：你和他都看得见引的是哪句，
   * 他也从上下文里知道该回应哪句 —— **不改任何数据格式**。
   */
  const [quote, setQuote] = useState<{ text: string } | null>(null);
  /** **修改消息**（用户要的最后一件）：只允许改自己发的 —— 改完把后面那条回复**重新生成**一次 */
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  /**
   * 换了一对话（或从抽屉里切走）→ **退出修改**。
   * 不然输入框上那行"正在修改这一条"会跟着跑到别的对话里，
   * 而那条消息根本不在这个对话里（用户 m01893：编辑只走下面这一个输入框，别串台）。
   */
  useEffect(() => {
    setEditing(null);
    setQuote(null);
    setThinkSheetId(null);
  }, [activeId]);
  const pressTimer = useRef(0);
  /** 长按时的起点：手指真的滑动过（> 10px）就当"在滚列表"，撤销长按 */
  const pressFrom = useRef<{ x: number; y: number } | null>(null);
  /** 这次按下是手指还是鼠标（决定 contextmenu 要不要立刻开卡片，见 quotePress） */
  const pressType = useRef<string>("");
  const suppressPressClick = useRef(false);
  /**
   * **长按菜单**（用户第 2/5 条）：长按任意消息 → **App 内**浮层（不是浏览器/系统那个），
   * 里面至少给"引用这一句"（分段时带的是**你按的那一段**）、复制，
   * 自己的消息多一个"修改"，他的消息多一个"重新生成"。
   * 下一步：把气泡下面那排图标（赞/踩/朗读/分享/收藏）也搬进来，只留统计那行。
   */
  const [msgMenu, setMsgMenu] = useState<{ id: string; part: string; error?: true } | null>(null);
  const [copyMessage, setCopyMessage] = useState<CopyMessage | null>(null);
  useEffect(() => { setMsgMenu(null); setCopyMessage(null); }, [activeId]);
  /** 点图片全屏看大图（用户 m01498 第 3 条："照片要能点击放大"）—— 存 dataUrl，null = 关着 */
  const [viewImg, setViewImg] = useState<string | null>(null);
  const quotePress = (id: string, raw: string, error?: true) => {
    const brief = raw.trim();
    // 安卓可能在长按时先发 pointercancel；滑动、滚动或正常松手才撤销计时。
    const cancelIfMoved = () => {
      if (pressFrom.current === null) window.clearTimeout(pressTimer.current);
    };
    /** 立刻作废这次长按（滚动时由 scroller 调） */
    cancelPressRef.current = () => {
      pressFrom.current = null;
      window.clearTimeout(pressTimer.current);
    };
    return {
      onPointerDown: (e: React.PointerEvent) => {
        if (!brief) return;
        pressType.current = e.pointerType;
        pressFrom.current = { x: e.clientX, y: e.clientY };
        pressTimer.current = window.setTimeout(() => {
          pressFrom.current = null;
          suppressPressClick.current = true;
          crumb("longpress", "计时器开卡片");
          setMsgMenu({ id, part: raw, error });
        }, 600);
      },
      onPointerMove: (e: React.PointerEvent) => {
        const from = pressFrom.current;
        if (!from) return;
        /* 8px：手指稍微一挪就不再算"按住不动"（微信同款手感） */
        if (Math.abs(e.clientX - from.x) > 8 || Math.abs(e.clientY - from.y) > 8) {
          pressFrom.current = null;
          window.clearTimeout(pressTimer.current);
        }
      },
      onPointerUp: () => {
        pressFrom.current = null;
        window.clearTimeout(pressTimer.current);
      },
      onPointerLeave: cancelIfMoved,
      onPointerCancel: cancelIfMoved,
      onContextMenu: (e: React.MouseEvent) => {
        e.preventDefault();
        /* 手机上"停留"不该比 600ms 更早弹卡片：只让计时器那一条路说话 */
        if (pressType.current === "touch") return;
        pressFrom.current = null;
        window.clearTimeout(pressTimer.current);
        if (brief) {
          suppressPressClick.current = false;
          crumb("longpress", "右键开卡片");
          setMsgMenu({ id, part: raw, error });
        }
      },
    };
  };

  const hits = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !conv) return [] as string[];
    return conv.messages
      .filter((m) => `${m.content}\n${m.thinking}`.toLowerCase().includes(q))
      .map((m) => m.id);
  }, [query, conv]);
  const hitKey = hits.join(",");


  /** 命中集合或游标一变，就滚过去并闪一下 */
  useEffect(() => {
    if (!hitKey) {
      setFlashId(null);
      return;
    }
    const ids = hitKey.split(",");
    const id = ids[Math.min(hitIndex, ids.length - 1)]!;
    win.reveal(id);
    const el = document.getElementById(`msg-${id}`);
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    setFlashId(id);
    const timer = window.setTimeout(() => setFlashId(null), 1700);
    return () => window.clearTimeout(timer);
  }, [hitKey, hitIndex]);

  // 换关键词时游标回到第一条
  useEffect(() => {
    setHitIndex(0);
  }, [query]);

  return (
    /* relative：悬浮的对话框（absolute）以这一块为参照 —— 见上面 composerWrap 那段注释 */
    <div
      className={cn("k-chat-view relative flex h-full min-h-0 flex-1 flex-col", solidPaper && "solid-chat-paper")}
      /* 第 11 条：抽屉打开时聊天页斜插进去一点点（样式在 liquid/styles/glass.css，
         只认 .lq-skin 下的这个属性 —— 纯色下等于没有）。 */
      data-lq-fold={liquid && menu ? "true" : undefined}
    >
      {solidPaper && <SolidChatRipple />}
      {/*
        ⚠️ 顶部内边距**故意很小**（2026-11 用户装机后："是我圈起来的那块导航栏给往上稍微
        挪一点点吧，因为空的太大了"）。
        背景铺满系统栏之后，安全区高度已经由**外壳**（`.app-inset-top`）让出来了，
        这里只要再留一点点呼吸感 —— 原来是 0.75rem(12px)，加上状态栏那 30~44px 就显得空。
        ⚠️ 网页版没有外壳 inset，env() 也是 0，所以这里仍留 0.25rem 兜底，别把它删成 0。
      */}
      <header className="chat-topbar flex items-center gap-1 px-4 inset-top-25 pb-2">
        <button
          type="button"
          aria-label={solidPaper ? "打开侧栏" : "对话列表"}
          aria-expanded={menu}
          className="flex size-11 shrink-0 items-center justify-center"
          onClick={() => setDrawerPage("entries")}
        >
          <Menu className="size-6" strokeWidth={1.6} />
        </button>

        {story && conv && <StoryWindowMenu story={story} conversation={conv} onSettings={() => setStoryPanel("detail")}
          onNew={() => setStoryPanel("newWindow")} />}
        {!story && !solidPaper && hasWire && (
          <Ticker className="min-w-0 flex-1 px-1" prefix={`${aiName} 知道`} text={wireText} />
        )}

        <div className={cn("flex shrink-0 items-center", solidPaper && "ml-auto")}>
          <button
            type="button"
            aria-label="搜索对话内容"
            className="flex size-11 items-center justify-center"
            onClick={() => {
              setFindOpen((v) => !v);
              if (findOpen) {
                setQuery("");
                setFlashId(null);
              }
            }}
          >
            <Search className="size-5" strokeWidth={1.7} />
          </button>
          <button
            type="button"
            aria-label={story ? "剧本文件库" : "语音模式"}
            className="flex size-11 items-center justify-center"
            onClick={() => story ? setStoryPanel("files") : void navigate({ to: "/voice" })}
          >
            {story ? <FolderOpen className="size-5" strokeWidth={1.6} /> : <Mic className="size-6" strokeWidth={1.6} />}
          </button>
          <button
            type="button"
            aria-label="切换剧本"
            className="flex size-11 items-center justify-center"
            onClick={() => setStoryPanel("list")}
          >
            <BookOpen className={cn("size-6", story && "text-accent")} strokeWidth={1.6} />
          </button>
        </div>
        {solidPaper && <span className="chat-waterline" aria-hidden="true"><i /><i /><i /></span>}
      </header>

      {/* 搜索条：命中数 + 上下切换（像浏览器里那个 2/2） */}
      {findOpen && (
        <div className="flex items-center gap-2 px-4 pb-2">
          <div className="flex min-w-0 flex-1 items-center gap-2 rounded-full bg-chip px-3">
            <Search className="size-3.5 shrink-0 text-muted" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && hits.length > 0) {
                  setHitIndex((i) => (i + 1) % hits.length);
                }
                if (e.key === "Escape") setFindOpen(false);
              }}
              placeholder="在这段对话里找…（正文和思考过程都搜）"
              className="h-9 min-w-0 flex-1 bg-transparent text-[13px] outline-none"
            />
            {query.trim() && (
              <span className="shrink-0 text-[11px] text-muted" suppressHydrationWarning>
                {hits.length === 0
                  ? "没找到"
                  : `${Math.min(hitIndex + 1, hits.length)}/${hits.length}`}
              </span>
            )}
          </div>
          <button
            type="button"
            aria-label="上一条"
            disabled={hits.length === 0}
            onClick={() => setHitIndex((i) => (i - 1 + hits.length) % Math.max(1, hits.length))}
            className="flex size-9 items-center justify-center rounded-full bg-chip disabled:opacity-35"
          >
            <ChevronUp className="size-4" />
          </button>
          <button
            type="button"
            aria-label="下一条"
            disabled={hits.length === 0}
            onClick={() => setHitIndex((i) => (i + 1) % Math.max(1, hits.length))}
            className="flex size-9 items-center justify-center rounded-full bg-chip disabled:opacity-35"
          >
            <ChevronDown className="size-4" />
          </button>
          <button
            type="button"
            aria-label="关闭搜索"
            onClick={() => {
              setFindOpen(false);
              setQuery("");
              setFlashId(null);
            }}
            className="flex size-9 items-center justify-center rounded-full bg-chip"
          >
            <X className="size-4" />
          </button>
        </div>
      )}

      {/* 临时对话不在抽屉里，所以这里必须给一条明确的退路 */}
      {conv?.incognito && (
        <div className="mx-4 mt-1 flex items-center gap-2.5 rounded-2xl border border-line bg-chip px-3.5 py-2.5">
          <Ghost className="size-4 shrink-0 text-muted" />
          <span className="min-w-0 flex-1 text-[11px] leading-4 text-muted">
            临时对话 · 不写进本地记录，也不出现在对话列表
          </span>
          <button
            type="button"
            onClick={() => useApp.getState().exitIncognito()}
            className="shrink-0 rounded-full bg-surface px-3.5 py-1.5 text-[12px] font-medium text-fg"
          >
            退出
          </button>
        </div>
      )}

      {empty ? (
        /* 空态也铺滚动区（m01541）：螃蟹要舞台，否则 ChatCrab 不显示；开场见 empty-chat。 */
        <div className="relative min-h-0 flex-1">
          <div ref={scroller} className="k-chat-scroll h-full overflow-y-auto overscroll-none">
            {story ? <div className="mx-auto max-w-md px-6 py-12">
              <p className="font-serif text-2xl">{story.title}</p>
              <p className="mt-1 text-xs text-muted">{conv?.title} · {aiName}</p>
              <p className="mt-4 whitespace-pre-wrap text-sm leading-6 text-muted">
                {conv?.chapter === 1 ? story.opening || "发一句台词，开始这个故事。" : "从上一幕接着演。"}
              </p>
            </div> : <EmptyChat greeting={hydrated ? greetingFor(settings.displayName) : "\u00A0"} incognito={Boolean(conv?.incognito)} />}
          </div>
        </div>
      ) : (
        /**
         * 消息区外面包一层 relative：这样「回到最新」按钮能贴在这块区域的底部
         * （= 输入框上方），而不是飘到输入框上面去压住它。
         */
        <div className="relative min-h-0 flex-1">
          <div ref={scroller} className="k-chat-scroll h-full overflow-y-auto overscroll-none">
            {/*
              水平内边距必须跟输入框一致（16px，用户实测"气泡跟对话框错开"；
              历史：px-5 + max-w-[86%] 被嫌局促 → 宽度占满内容列，靠 mine 分左右）。
              窄屏 14px 由 px-3.5 提供，别改回 px-2（两边会差 8px）。
            */}
            <ol
              className="k-chat-message-list px-3.5 pt-4"
              style={{
                fontSize: `${chatFontPx(settings.chatFontSize)}px`,
                /* paddingBottom 由悬浮对话框的实测高度决定（见 composerWrap）：
                   这样最后一条消息能滑到它**上面**，不会被浮层盖住 */
                paddingBottom: padBottom,
              }}
            >
              {/* 摘要线插在「摘要覆盖的最后一条」之后（m09634 钉顶上像被截断） */}
              {win.list((raw, i) => {
                const streaming = liveId === raw.id;
                const { m, visibleParts, noBody, quoted: validQuote, pages, markdownLayout } =
                  prepareMessage(raw, (quote) => userWords.some((item) =>
                    item.index < i && isVerbatimQuote(quote, item.body)), streaming);
                const mine = m.role === "user";
                // Keep a header if the viewport or the summary divider splits a batch.
                const batchContinuation = i > win.start && i !== summaryAt &&
                  continuesSendBatch(m, conv?.messages[i - 1]);
                const requestError = m.requestError;
                const pendingPlaceholder = noBody && streaming;
                if (noBody && !pendingPlaceholder && !m.thinking?.trim() && !m.steps?.length && !m.rounds?.some((r) => r.calls.length)) return null;
                return (
                  <Fragment key={m.id}>
                    {/* 摘要线：在"摘要覆盖的最后一条"之后插一条，点开才是摘要 */}
                    {i === summaryAt && (
                      <li>
                        <SummaryLine conversationId={conv!.id} />
                      </li>
                    )}
                    <li
                      id={`msg-${m.id}`}
                      className={cn(
                        "flex flex-col rounded-3xl",
                        batchContinuation && "k-chat-message-continuation",
                        // 搜索跳过来的那条闪一圈，不然不知道跳到哪了
                        flashId === m.id && "aster-highlight",
                      )}
                    >
                      {/*
                    ⭐ 方案丁：头像挪到**名字这一行**（他的名字在左、我的在右），气泡另起一行。
                    `w-full` + `items-start/end` 保证气泡能长到整条边距、靠它该靠的那边。
                  */}
                      <div
                        className={cn(
                          "flex w-full min-w-0 flex-col gap-1",
                          mine ? "items-end" : "items-start",
                        )}
                      >
                        {/*
                      名字 + 时间那一行（现在**头像也在这行**）。
                      用户那侧要**整体靠右**，所以用 justify-end。
                      ⚠️ 不能同时写 flex-row-reverse —— 它会把主轴翻过去，
                         justify-end 于是又变回"靠左"，两者互相抵消（我踩过）。
                      头像用 26px（用户 m02816 选的）：名字行里够看，整条消息又不显臃肿。
                    */}
                        {!batchContinuation && <div
                          data-testid="chat-message-header"
                          className={cn(
                            "mb-1 flex items-center gap-2",
                            mine ? "justify-end" : "justify-start",
                          )}
                        >
                          {mine ? (
                            <>
                              <span className="text-[11px] text-subtle">
                                {formatClock(m.createdAt)}
                              </span>
                              <span className="text-[13px] font-medium text-fg">
                                {story ? player?.name || "我的角色" : settings.displayName}
                              </span>
                              <Avatar role="user" size={26} profile={player} />
                            </>
                          ) : (
                            <>
                              <Avatar role="ai" size={26} profile={storyRole} />
                              <span className="min-w-0 truncate text-[13px] font-medium text-fg">{aiName}</span>
                              {/*
                            「他这会儿在干什么」（用户 m04513 选的方案 B）：
                            名字后面一枚小胶囊 —— 钓鱼中 / 落子 / 浇花 / 空闲。
                            状态是**按条**存的（`finalizeAssistant` 收尾时抄进去），
                            所以翻历史看到的是"当时"，不是"现在"。
                          */}
                              {!story && (() => {
                                /**
                                 * 用户 m10324："把他头像旁边的状态加一个沉睡还是醒着的，
                                 * 我本意是想我点开 app 他就醒着，所以现在是个什么情况"。
                                 *
                                 * 所以**只有最新一条**显示实时状态（醒着 / 打盹）；
                                 * 更早的消息仍然显示当时那个动作状态（钓鱼中 / 浇花），
                                 * 两者不能混：历史是"当时"，最新是"现在"。
                                 */
                                const isLatest = i === conv!.messages.length - 1;
                                if (isLatest && !mine) {
                                  const awake = awakeState === "awake";
                                  return (
                                    <span
                                      className={cn(
                                        "inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] leading-none",
                                        awake
                                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700"
                                          : "border-line bg-chip text-muted",
                                      )}
                                    >
                                      <span
                                        className={cn(
                                          "size-1.5 rounded-full",
                                          awake ? "bg-emerald-500" : "bg-subtle",
                                        )}
                                      />
                                      {awake ? "醒着" : "打盹"}
                                    </span>
                                  );
                                }
                                if (!m.status) return null;
                                return (
                                  <span className="rounded-full border border-line bg-chip px-1.5 py-0.5 text-[10px] leading-none text-muted">
                                    {m.status}
                                  </span>
                                );
                              })()}
                              {/*
                            来源徽章：定时任务和主动唤醒共用 `scheduled` 这个标记。
                            2026-11-01 用户实机截图："这个定时还在呀，你改了吗" ——
                            「定时 · 他自己说的」这个徽章会让他看着像定时播报，去掉；
                            只保留「他主动说的」（主动唤醒那条本来就是他自己的话）。
                          */}
                              {m.scheduled && m.origin === "wake" && (
                                <span className="rounded-full bg-chip px-1.5 py-0.5 text-[10px] text-muted">
                                  他主动说的
                                </span>
                              )}
                              <span className="text-[11px] text-subtle">
                                {formatClock(m.createdAt)}
                              </span>
                            </>
                          )}
                        </div>}

                        {mine && validQuote && <QuoteBar text={validQuote} />}
                        {mine ? (
                          (() => {
                            const body = m.content;
                            /**
                             * 用户 m01498 第 3 条："照片要能点击放大…另外照片不要有气泡，
                             * 就是一张图片发过去，不要把他放在汽泡里"。
                             * 所以图片/表情**裸着**摆（不套气泡）、点一下进全屏；
                             * 语音和文件还留在气泡里（它们不是"一张图"）。
                             */
                            const pics = (m.attachments ?? []).filter(
                              (a) => a.dataUrl && a.kind !== "audio",
                            );
                            /**
                             * 语音**单独一坨**（用户 m11313：像微信那样）。
                             * 它不套正文气泡：微信的语音气泡本身就是"内容"。
                             */
                            const voices = (m.attachments ?? []).filter((a) => a.kind === "audio");
                            const rest = (m.attachments ?? []).filter(
                              (a) => a.kind !== "audio" && !a.dataUrl,
                            );
                            return (
                              /* ⚠️ `w-full` 不能省：这是 flex 列里的一个 flex 项，
                             不写它就会被"内容最大宽度"撑开（长消息会横向溢出，
                             气泡的 max-w-full 也会以它为基准算错）—— 验收脚本里
                             "没有横向溢出"那条断言就是防这个的。 */
                              <div className="flex w-full flex-col items-end">
                                {pics.length > 0 && (
                                  <div className="flex max-w-full flex-wrap justify-end gap-1.5">
                                    {pics.map((a) => (
                                      <button
                                        key={a.id}
                                        type="button"
                                        aria-label="看大图"
                                        className="p-0"
                                        onClick={() => setViewImg(a.dataUrl!)}
                                      >
                                        <img
                                          src={a.dataUrl}
                                          alt={a.kind === "sticker" ? "表情" : a.name}
                                          className={cn(
                                            "rounded-[18px] rounded-tr-none object-contain",
                                            a.kind === "sticker"
                                              ? "size-24"
                                              : "max-h-56 min-h-16 w-auto min-w-16 max-w-full",
                                          )}
                                        />
                                      </button>
                                    ))}
                                  </div>
                                )}
                                {voices.length > 0 && (
                                  <div className="mb-1 flex w-full flex-col items-end gap-1">
                                    {voices.map((a) => (
                                      <VoiceBubble
                                        key={a.id}
                                        att={a}
                                        mine
                                        plain={userPlain}
                                        convId={conv!.id}
                                        msgId={m.id}
                                      />
                                    ))}
                                  </div>
                                )}
                                {(body || rest.length > 0) && (
                                  <div
                                    {...quotePress(m.id, body)}
                                    data-role="me"
                                    className={cn(
                                      "k-bubble w-max min-w-0 max-w-full select-none [-webkit-touch-callout:none] [touch-action:manipulation] space-y-1.5",
                                      userPlain && "k-bubble--plain",
                                      pics.length > 0 && "mt-1",
                                    )}
                                  >
                                    {rest.length > 0 && (
                                      <div className="flex flex-wrap gap-1.5">
                                        {rest.map((a) => (
                                          <span
                                            key={a.id}
                                            className="flex items-center gap-1.5 rounded-xl bg-surface px-2.5 py-1.5 text-[12px]"
                                          >
                                            <Paperclip className="size-3.5 text-muted" />
                                            <span className="max-w-40 truncate">{a.name}</span>
                                            <span className="text-[10px] text-subtle">
                                              {attachmentStatus(a)}
                                            </span>
                                          </span>
                                        ))}
                                      </div>
                                    )}
                                    {body && (hasMarkdownSyntax(body) ? <Markdown text={body} /> : <p className="whitespace-pre-wrap">{body}</p>)}
                                  </div>
                                )}
                                {rest.map((a) => a.text && !a.truncated && isHtmlFile(a)
                                  ? <HtmlPreviewButton key={a.id} source={a.text} title={a.name} /> : null)}
                                {pages.map((page) => <HtmlPreviewButton key={page.index} source={page.content} title={page.title} />)}
                              </div>
                            );
                          })()
                        ) : (
                          /* ⚠️ 同上：`w-full` 必须留（否则长回复会把这一列撑成"一行不换行"） */
                          <MessageSourceScope message={raw}>
                            {/* 思考链不再占正文的地方 —— 点开从**底部弹一层**（Claude 那种）
                            （用户："改成 Claude 那种思考链，点开是从下面弹出来的那种，单独一层"） */}
                            {(() => {
                              /**
                               * ⭐ 过程只留**一行入口**（用户 m12579）：
                               *   "不能放在对话里，会显得很长，放在思考链里"
                               * 所以思考和动手并成这一行，点开从底部弹一层，里面是完整的过程线。
                               */
                              const callCount =
                                (m.steps ?? []).filter((x) => x.kind === "call").length ||
                                (m.rounds ?? []).reduce((n, r) => n + r.calls.length, 0);
                              const hasThinking = Boolean(m.thinking?.trim() || m.steps?.some((item) => item.kind === "think" && item.text.trim()));
                              if (!hasThinking && callCount === 0) return null;
                              const secs = m.thinkingDurationMs
                                ? Math.max(1, Math.round(m.thinkingDurationMs / 1000))
                                : 0;
                              const head =
                                streaming && step
                                  ? step.label
                                  : !hasThinking ? "工具过程" : streaming && !m.content
                                    ? "正在想…"
                                  : secs
                                    ? `想了 ${secs} 秒`
                                    : "想了想";
                              return (
                                /* ⚠️ 胶囊上那个 `[-webkit-tap-highlight-color:transparent]` 是用户 m03024
                               第 4 条"点开之后胶囊上留一层白底"的**就地**兜底
                               （全局那条写在 styles.css 的 `:root` 里；这里再钉一遍，不依赖继承）。 */
                                <button
                                  type="button"
                                  onClick={() => setThinkSheetId(m.id)}
                                  className={cn(
                                    "chat-meta mb-1.5 flex w-max max-w-full items-center gap-2 py-0.5 pl-0.5 pr-1 text-[11.5px] [-webkit-tap-highlight-color:transparent]",
                                    /* 纸世界 Step3 补：思考入口换电文行小字（mono+墨淡+橘竖线） */
                                    solidPaper && "paper-meta",
                                  )}
                                >
                                  {/* 一根细竖线领着这一行，跟弹层里那条线同一个语汇（用户 m12711） */}
                                  <span
                                    aria-hidden
                                    className="h-[22px] w-0.5 shrink-0 rounded-full bg-fg/25"
                                  />
                                  <span className="min-w-0 truncate">{head}</span>
                                  {callCount > 0 && (
                                    <span className="text-subtle">· 动了 {callCount} 次手</span>
                                  )}
                                  <span className="text-subtle">点开看</span>
                                </button>
                              );
                            })()}
                            {validQuote && <QuoteBar text={validQuote} />}
                            {/*
                          他发的**语音气泡**（用户 m11313："他发给我也是语音气泡"）。
                          放在正文上方：语音是这条消息本身，正文只是气泡下的转写。
                         */}
                            {(m.attachments ?? []).some((a) => a.kind === "audio") && (
                              <div className="mb-1.5 flex flex-col items-start gap-1">
                                {(m.attachments ?? [])
                                  .filter((a) => a.kind === "audio")
                                  .map((a) => (
                                    <VoiceBubble
                                      key={a.id}
                                      att={a}
                                      plain={aiPlain}
                                      convId={conv!.id}
                                      msgId={m.id}
                                    />
                                  ))}
                              </div>
                            )}
                            {/* 弹层本身挂在页面根节点（见文件下方 <ThinkingSheet>）——
                            原来写在 messages.map 里面，每条消息挂一个全屏浮层，
                            既冗余又容易被消息区的滚动/重渲染带歪。 */}
                            {/*
                          **分段回复**：一段一个气泡（JSX 见 `segment-bubbles.tsx`）。
                          · 流式期间就按同一套口径切 —— 写完的段当场定格，最后一段继续长，
                            不收尾再重排（用户 m06419 第 3 条）。
                          · 段间浮现靠 CSS 延迟（不挂计时器：翻历史会重播动画）；
                            `bubble-in` 只在生成后 20 秒内加。 */}
                            {requestError && <button type="button" data-role="ai"
                              {...quotePress(m.id, requestError, true)}
                              aria-description="长按打开操作菜单" aria-haspopup="dialog"
                              className={cn("k-bubble w-max min-w-0 max-w-full select-none whitespace-pre-wrap break-words text-left [-webkit-touch-callout:none] [touch-action:manipulation]", aiPlain && "k-bubble--plain")}
                              onClick={(event) => { if (event.detail === 0) setMsgMenu({ id: m.id, part: requestError, error: true }); }}>
                              <span role="alert" data-testid="chat-request-error">{requestError}</span>
                            </button>}
                            {(() => {
                              /**
                               * 语音模式下**正文不再单独出一个气泡**（用户 m11599：
                               * "他输出既有气泡又有文本，不可以这样，发语音就统一全是语音"）。
                               * 文字没有丢：它就在语音气泡下面那行转写里。
                               */
                              if ((m.attachments ?? []).some((a) => a.kind === "audio"))
                                return null;
                              const delay = Math.max(400, delivery.segmentDelayMs ?? 1200);
                              const fresh = streaming || Date.now() - (m.createdAt ?? 0) < 20_000;

                              const live = streaming && !markdownLayout && delivery.segmentReply !== false
                                ? splitSegments(stripInvisible(m.content ?? ""), { maxSentences: delivery.segmentMaxSentences })
                                : null;
                              const shownParts = delivery.segmentReply === false || markdownLayout ? null : live
                                ?? (story ? storyParts(m, delivery.segmentMaxSentences)
                                  : visibleParts.length ? visibleParts : splitSegments(m.content, { maxSentences: delivery.segmentMaxSentences }));

                              if (shownParts?.length && shownParts.some((p) => hasRenderedText(cleanPartForRender(p)))) {
                                return (
                                  <SegmentBubbles
                                    plain={aiPlain} story={Boolean(story)}
                                    parts={shownParts}
                                    deliveryKey={m.id} liveTail={Boolean(live)}
                                    delay={delay}
                                    fresh={fresh}
                                    cleanPart={cleanPartForRender}
                                    cleanTail={stripInternalTags}
                                    press={(raw) => quotePress(m.id, raw)}
                                    hideIfEmpty={hideIfRenderedEmpty}
                                  />
                                );
                              }

                              const liveText = m.content;
                              return hasRenderedText(liveText) && (!isPunctOnly(liveText) || isMarkdownRule(liveText)) ? (
                                <div
                                  ref={hideIfRenderedEmpty}
                                  {...quotePress(m.id, cleanForRender(liveText))}
                                  data-role="ai"
                                  className={cn(
                                    /* 换壳（阶段 3）：流式那条同壳，只是多一个段间距 */
                                    "k-bubble w-max min-w-0 max-w-full select-none [-webkit-touch-callout:none] [touch-action:manipulation] space-y-1.5",
                                    aiPlain && "k-bubble--plain",
                                  )}
                                >
                                  {/*
                                ⚠️ 2026-10（用户："分段回复卡卡的…不是应该先出一条然后一条条吗"）：
                                **流式期间只写纯文本，不解析 Markdown** —— 原来是每 250ms 把越来越长的
                                正文整个重新解析一遍，越写越卡、还一段段地蹦。收尾那一次才解析
                                （`streaming` 转 false 之后走 Markdown）。省下的预算用来把
                                `use-chat` 的 FLUSH_MS 降到 100ms，看起来就是字一条条往外冒。
                              */}
                                  {streaming ? (
                                    /* 流式期间也把内部标签抹掉（它可能一大早就开始吐标签），
                                   但**不做去重**：中途去重会让字跳来跳去，收尾那一次才去重 */
                                    <p className="bubble-text whitespace-pre-wrap break-words">
                                      {preserveMarkdownLiterals(liveText, (text) => stripInternalTags(text, markdownLayout))}
                                    </p>
                                  ) : (
                                    <Markdown text={cleanForRender(liveText)} />
                                  )}
                                </div>
                              ) : pendingPlaceholder ? (
                                <ReplyTyping plain={aiPlain} />
                              ) : null;
                            })()}
                            {pages.map((page) => <HtmlPreviewButton key={page.index} source={page.content} title={page.title} />)}
                            {/*
                          他发过来的**表情包 / 图片**。
                          `sticker.send` 挑好的图挂在这条消息的 `attachments` 上（见 use-chat 收尾），
                          所以它天然跟在正文后面 —— 不会变成"两条彼此不搭的消息"。
                          表情按**表情包尺寸**渲染（不超过 128px）：贴满屏就不像表情了。
                        */}
                            {m.attachments?.length ? (
                              <div className="mt-1.5 flex flex-wrap items-end gap-1.5">
                                {m.attachments.map((a) =>
                                  a.dataUrl && (a.kind === "sticker" || a.kind === "image") ? (
                                    /* 点一下全屏看大图（用户 m01498 第 3 条：两种状态都要 —— 他发的图也能点） */
                                    <button
                                      key={a.id}
                                      type="button"
                                      aria-label="看大图"
                                      className="p-0"
                                      onClick={() => setViewImg(a.dataUrl!)}
                                    >
                                      <img
                                        src={a.dataUrl}
                                        alt={a.kind === "sticker" ? "表情" : a.name}
                                        className={cn(
                                          "rounded-[18px] rounded-tl-none",
                                          a.kind === "sticker"
                                            ? "max-h-32 max-w-32"
                                            : "max-h-48 max-w-[70%]",
                                        )}
                                      />
                                    </button>
                                  ) : null,
                                )}
                              </div>
                            ) : null}
                            {m.attachments?.filter((file) => file.generatedFile).map((file) => <GeneratedDocumentDownload key={file.id} file={file} />)}
                            {m.storyWritings?.map((note, index) => <StoryWritingCard key={index} note={note} />)}
                            {/* 他这一轮真的动过手（原生 tools 的记录）—— 如实摆出来，失败不美化。
                          ⚠️ 不再要求 `!streaming`：每一步的结果**当场**就写进消息了
                          （见 use-chat 的 onRound），流式期间当然也要看得见 ——
                          这正是"执行结果那一栏永远有回话"。
                        */}
                            {/* ⚠️ 「改」和编辑框**不在这里**了：它们原先写在这个分支里，
                            而这里只有"他的"消息才会渲染 —— 于是长按自己的消息点了"修改"、
                            状态设了却什么都不出来（跟长按菜单同一个坑）。
                            现在它们在 mine/他 分支**之外**（本函数靠后那一段），一处渲染、两种消息都对。 */}
                            {conv && !conv.incognito && !conv.storyId && (m.recallHitCount != null || m.recallTrace?.length) ? <RecallDetails trace={m.recallTrace ?? []} hits={m.recallHitCount}/> : null}
                            {conv && m.summarySources?.length ? <button type="button" aria-haspopup="dialog" className="k-source-deck-trigger" onClick={(event) => setSummarySources({ conversationId: conv.id, ids: [...new Set(m.summarySources)], trigger: event.currentTarget })}>摘要来源 · {new Set(m.summarySources).size}</button> : null}
                            {m.usage && (m.usage.prompt || m.usage.completion || m.usage.tools) && (
                              <p className="chat-meta mt-1 px-1 text-[10px]">
                                {m.usage.prompt
                                  ? `输入 ${m.usage.prompt}${
                                      typeof m.usage.tools === "number" && m.usage.tools > 0
                                        ? `（工具约 ${m.usage.tools}）`
                                        : (() => {
                                            const n =
                                              (m.steps ?? []).filter((s) => s.kind === "call")
                                                .length ||
                                              (m.rounds ?? []).reduce(
                                                (k, r) => k + r.calls.length,
                                                0,
                                              );
                                            return n > 0 ? `（动过 ${n} 次手）` : "";
                                          })()
                                    }`
                                  : ""}
                                {(m.usage.requests ?? 0) > 1 ? ` · ${m.usage.requests} 次请求累计` : ""}
                                {m.usage.completion ? ` · 输出 ${m.usage.completion}` : ""}
                                {/*
                              缓存显示成**命中率**（用户："改成缓存命中率，
                              比如百分之多少，方便好看一点，不然我还得自己计算"）。
                              分母用输入 token —— 缓存本来就是"输入里有多少被命中了"。
                            */}
                                {typeof m.usage.cached === "number" &&
                                m.usage.cached > 0 &&
                                m.usage.prompt
                                  ? ` · 缓存命中率 ${Math.round((m.usage.cached / m.usage.prompt) * 100)}%`
                                  : ""}
                                {/*
                              工具定义也吃输入 token（用户 m08850 / m08970）：它**已含在输入里**，
                              所以写成「输入 14577（工具 2903）」而不是另加一段；
                              降级模式没有 tools 字段 → 这里是 0 → 不显示括号。
                            */}
                              </p>
                            )}
                          </MessageSourceScope>
                        )}
                        {/* 共用长按菜单放在双方消息分支之外。 */}
                        {msgMenu?.id === m.id &&
                          createPortal(
                            <div
                              className={cn(
                                "fixed inset-0 z-[80] flex items-center justify-center p-6",
                                liquid ? "k-chat-pop-scrim" : "bg-fg/45",
                              )}
                              onPointerDownCapture={() => { suppressPressClick.current = false; }}
                              onClickCapture={(event) => {
                                if (!suppressPressClick.current || event.detail === 0) return;
                                suppressPressClick.current = false;
                                event.preventDefault();
                                event.stopPropagation();
                              }}
                              onClick={() => setMsgMenu(null)}
                            >
                              <div
                                className={cn(
                                  "glass-menu w-full max-w-[16rem] rounded-3xl border border-line p-2 shadow-xl",
                                  /* 纸世界 Step3 补：长按菜单换纸卡壳（用户点名适配） */
                                  solidPaper && "paper-card",
                                  liquid && "lq-dialog k-chat-pop-surface",
                                )}
                                data-contrast=""
                                role="dialog" aria-label={msgMenu.error ? "上游报错操作" : "消息操作"}
                                onClick={(e) => e.stopPropagation()}
                              >
                                {!msgMenu.error && settings.quoteEnabled !== false && (
                                <button
                                  type="button"
                                  className="block w-full rounded-2xl px-3 py-3 text-left text-[13px]"
                                  onClick={() => {
                                    setQuote({
                                      text: msgMenu.part.replace(/\s+/g, " ").trim().slice(0, 60),
                                    });
                                    setMsgMenu(null);
                                  }}
                                >
                                  引用这一句
                                </button>
                                )}
                                <button
                                  type="button"
                                  className="block w-full rounded-2xl px-3 py-3 text-left text-[13px]"
                                  onClick={() => {
                                    const full = msgMenu.error ? msgMenu.part : mine ? splitQuote(m.content).body : cleanForRender(m.content);
                                    setCopyMessage({ part: msgMenu.part, full });
                                    setMsgMenu(null);
                                  }}
                                >
                                  复制…
                                </button>
                                {mine && !busy && (
                                  <button
                                    type="button"
                                    className="block w-full rounded-2xl px-3 py-3 text-left text-[13px]"
                                    onClick={() => {
                                      setEditing({ id: m.id, text: splitQuote(m.content).body });
                                      setMsgMenu(null);
                                    }}
                                  >
                                    修改
                                  </button>
                                )}
                                {!mine && !streaming && (
                                  <button
                                    type="button"
                                    className="block w-full rounded-2xl px-3 py-3 text-left text-[13px]"
                                    disabled={Boolean(requestError) && busy}
                                    autoFocus={msgMenu.error}
                                    onClick={() => {
                                      void regenerate(m.id);
                                      setMsgMenu(null);
                                    }}
                                  >
                                    {requestError ? "重试" : "重新生成"}
                                  </button>
                                )}
                                {/* 赞/踩/朗读/分享/收藏/重新生成 —— 从气泡下面搬进来的（用户第 2/5 条） */}
                                {!mine && !streaming && !msgMenu.error && m.content && (
                                  <div className="mt-2 border-t border-line pt-2">
                                      <MessageActions
                                        content={m.content}
                                        onCopy={() => {
                                          setCopyMessage({ part: msgMenu.part, full: cleanForRender(m.content) });
                                          setMsgMenu(null);
                                        }}
                                        feedback={m.feedback}
                                        busy={busy}
                                        saved={m.savedToDocs}
                                        onFeedback={(fb) =>
                                          useApp.getState().patchMessage(conv!.id, m.id, {
                                            feedback: m.feedback === fb ? undefined : fb,
                                          })
                                        }
                                        onRegenerate={() => void regenerate(m.id)}
                                        onSaveDoc={() => {
                                          useApp.getState().saveDoc({
                                            title: conv!.title,
                                            content: m.thinking
                                              ? `## 思考\n\n${m.thinking}\n\n## 回复\n\n${m.content}`
                                              : m.content,
                                            source: "chat",
                                            conversationId: conv!.id,
                                          });
                                          useApp.getState().markSavedToDocs(conv!.id, m.id);
                                        }}
                                      />
                                  </div>
                                )}
                              </div>
                            </div>,
                            document.body,
                          )}
                        {/* **修改自己发的消息**：入口只有一个 —— 长按卡片里的「修改」
                            （用户 m01893："把改字也挪到长按弹层里，太累赘了……并且改字去掉，
                            放到卡片里就行，然后对话框只留一个，不要加对话框，打完字点下面对话框的发送就行"）。
                            所以气泡下面**不再有**「改」，也不再有第二个输入框：
                            点「修改」→ 正文填进下面那个唯一的输入框 → 发送 = 保存并重答。 */}
                      </div>
                    </li>
                  </Fragment>
                );
              }, summaryAt < win.start ? (
                <li key="__summary">
                  <SummaryLine conversationId={conv!.id} />
                </li>
              ) : null)}
              {showQueuedReply && <QueuedReplyRow name={aiName} profile={storyRole} plain={aiPlain} />}
              <StagedChatMessages messages={staged} plain={userPlain} onRemove={removeDraft} />
            </ol>
          </div>

          {/* 长对话翻上去之后，回到底部要有一键（用户："最上面的消息不好翻"）。
              贴在消息区底部 = 输入框上方，不会压住输入框。 */}
          {showJump && (
            <button
              type="button"
              onClick={() => {
                const el = scroller.current;
                /* 先表态"我又要跟了"：不然平滑滚动还在路上、内容又长了一截，
                   滚到的是**旧**的底，最后停在离底一屏的地方 */
                stickBottom.current = true;
                el?.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
                /* 平滑滚动会被"正文刚刚收尾重排"打断（实测停在半路），兜一道：
                   半秒后还没到底就直接钉到底（点这一下就是要看到最新，必须真的到底） */
                window.setTimeout(() => {
                  const box = scroller.current;
                  if (!box) return;
                  if (box.scrollHeight - box.scrollTop - box.clientHeight > 8)
                    box.scrollTop = box.scrollHeight;
                }, 500);
              }}
              /* 贴在消息区底部、**悬浮对话框的上面**（不然会压在输入框上） */
              style={{ bottom: padBottom + 6 }}
              className="absolute left-1/2 z-20 -translate-x-1/2 rounded-full border border-line px-3.5 py-2 text-[12px] shadow-sm backdrop-blur"
              data-contrast=""
            >
              ↓ 回到最新
            </button>
          )}
        </div>
      )}
      {/* **会话 ⋯ 菜单**：放在根级（列表容器会裁掉 fixed 浮层 → 之前"点了没反应"就是这个），屏幕中间一张卡片 */}
      {rowMenu &&
        createPortal(
          <div
            className={cn(
              "fixed inset-0 z-[80] flex items-center justify-center p-6",
              liquid ? "k-chat-pop-scrim" : "bg-fg/45",
            )}
            onClick={() => setRowMenu(null)}
          >
            <div
              className={cn(
                "glass-menu w-full max-w-[16rem] overflow-hidden rounded-3xl border border-line p-1.5 text-[13px] shadow-xl",
                /* 纸世界 Step3 补：纯色材质下弹层全面纸化（用户 m00405） */
                solidPaper && "paper-card",
                liquid && "lq-dialog k-chat-pop-surface",
              )}
              data-contrast=""
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                className="block w-full rounded-2xl px-3 py-3 text-left"
                onClick={() => {
                  const c = conversations.find((x) => x.id === rowMenu);
                  if (c) setRenameFor({ id: c.id, text: c.title });
                  setRowMenu(null);
                }}
              >
                重命名
              </button>
              <button
                type="button"
                className="block w-full rounded-2xl px-3 py-3 text-left"
                onClick={() => {
                  useApp.getState().pinChat(rowMenu);
                  setRowMenu(null);
                }}
              >
                置顶 / 取消置顶
              </button>
              <button
                type="button"
                className="block w-full rounded-2xl px-3 py-3 text-left"
                onClick={() => {
                  useApp.getState().deleteChat(rowMenu);
                  setRowMenu(null);
                }}
              >
                删除
              </button>
            </div>
          </div>,
          document.body,
        )}
      {/* **自绘改名对话框**（用户第 7 条：系统那个白底 CANCEL/OK 太不搭） */}
      {renameFor &&
        createPortal(
          <div
            className={cn(
              "fixed inset-0 z-[80] flex items-center justify-center p-6",
              liquid ? "k-chat-pop-scrim" : "bg-fg/45",
            )}
            onClick={() => setRenameFor(null)}
          >
            <div
              className={cn(
                "glass-menu w-full max-w-sm rounded-3xl border border-line p-4 shadow-xl",
                /* 纸世界 Step3 补：纯色材质下弹层全面纸化（用户 m00405） */
                solidPaper && "paper-card",
                liquid && "lq-dialog k-chat-pop-surface",
              )}
              data-contrast=""
              onClick={(e) => e.stopPropagation()}
            >
              <p className="mb-2 text-[13px] font-medium">给这段对话起个名字</p>
              <input
                autoFocus
                value={renameFor.text}
                onChange={(e) => setRenameFor({ id: renameFor.id, text: e.target.value })}
                className="h-10 w-full rounded-2xl border border-line bg-fg/10 px-3 text-[13px] outline-none"
              />
              <div className="mt-3 flex justify-end gap-2">
                <button
                  type="button"
                  className="rounded-full px-4 py-1.5 text-[12px] text-muted"
                  onClick={() => setRenameFor(null)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className={liquid ? "k-btn k-btn--primary" : "rounded-full bg-fg px-4 py-1.5 text-[12px]"}
                  style={liquid ? undefined : { color: "var(--aster-on-fg, #f7f2ea)" }}
                  onClick={() => {
                    const name = renameFor.text.trim();
                    if (name) useApp.getState().renameChat(renameFor.id, name);
                    setRenameFor(null);
                  }}
                >
                  保存
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {copyMessage && <CopyMessageSheet message={copyMessage} onClose={() => setCopyMessage(null)} />}
      {storyPanel && <StoryPanel initial={storyPanel} onClose={() => setStoryPanel(null)} />}
      {summarySources && summarySources.conversationId === conv?.id && <SummarySourceDeck ids={summarySources.ids} trigger={summarySources.trigger} onClose={() => setSummarySources(null)} />}

      {/*
        **悬浮对话框**（用户 m02002："对话框独立，改成悬浮聊天浮层，然后消息是可滚动消息流，
        滑动时会一条条从对话框过去，而对话框保持不动"）。

        · `absolute inset-x-0 bottom-0` + `pointer-events-none` 外壳：
          它是浮层，但**没覆盖到的地方必须还能滑消息**（外层的 none + 内层的 auto）；
        · 引用条跟着它一起浮（引用是"这一句要发给谁"的提示，跟输入框是一体）；
        · 高度用 ResizeObserver 量给消息列表当底部留白（见上面的 composerWrap）。
      */}
      <div className="k-chat-composer-dock pointer-events-none absolute inset-x-0 bottom-0 z-30 px-2 pb-0.5">
        <div ref={composerWrap} className="pointer-events-auto">
          {/* 引用中的小条（长按气泡之后出现；点 × 取消） */}
          {quote && (
            <div className="mx-2 mb-1 flex min-w-0 items-center justify-between gap-2 text-muted">
              <QuoteBar text={quote.text} />
              <button
                type="button"
                aria-label="取消引用"
                className="shrink-0 px-1 text-[13px]"
                onClick={() => setQuote(null)}
              >
                ×
              </button>
            </div>
          )}
          <Composer
            key={story ? conv?.storyWindow?.id ?? story.id : "daily"}
            storyId={story?.id}
            storyWindowId={conv?.storyWindow?.id}
            roleName={castName || undefined}
            onSend={(text, atts) => {
              /**
               * **正在「修改这一条」**（用户 m01893：只留一个输入框，改完点发送就行）。
               * 输入框里现在是新正文 → 存回去，再让后面那条回复重答；
               * 引用头（`> 引用：…`）不参与编辑，保存时从**原来那条**里原样接回去。
               */
              if (editing) {
                const next = text.trim();
                if (!next) return;
                const orig = (conv?.messages ?? []).find((x) => x.id === editing.id)?.content ?? "";
                const quoted = splitQuote(orig).quote;
                const content = quoted ? `> 引用：${quoted}\n\n${next}` : next;
                const list = conv?.messages ?? [];
                const at = list.findIndex((x) => x.id === editing.id);
                const after = list.slice(at + 1).find((x) => x.role !== "user");
                if (conv) useApp.getState().patchMessage(conv.id, editing.id, { content });
                setEditing(null);
                setQuote(null);
                if (after) void regenerate(after.id);
                const bel = scroller.current;
                if (bel) bel.scrollTop = bel.scrollHeight;
                return;
              }
              /** 把引用拼在**你这条消息前面**（他也能从上下文看到引的是哪句） */
              const full = quote ? `> 引用：${quote.text}\n\n${text}` : text;
              setQuote(null);
              /* 你自己发消息 = 你要看最新的：先贴回底部，不然上翻着发完会停在半空 */
              stickBottom.current = true;
              if (manualBatch && !atts?.some((att) => att.kind === "audio")) stageDraft(full, atts);
              else void send(full, atts);
              const el = scroller.current;
              if (el) el.scrollTop = el.scrollHeight;
            }}
            disabled={Boolean(editing) ? busy : replying && settings.replyWhileBusy === false}
            queuedCount={pendingCount} onStop={stop}
            manualBatch={manualBatch}
            stagedCount={staged.length}
            onSendBatch={() => {
              stickBottom.current = true;
              confirmDrafts(sendBatch);
            }}
            streaming={busy}
            editingText={editing?.text ?? null}
            onCancelEdit={() => setEditing(null)}
          />
        </div>
      </div>

      {/* 看大图（用户 m01498 第 3 条）：整页只挂这一个，点哪儿都关 */}
      {viewImg &&
        createPortal(
          <div
            className="fixed inset-0 z-[90] flex items-center justify-center bg-black/90 p-3"
            onClick={() => setViewImg(null)}
          >
            <img src={viewImg} alt="看大图" className="max-h-full max-w-full object-contain" />
            <button
              type="button"
              aria-label="关闭"
              className="absolute right-4 top-4 rounded-full bg-white/15 px-3 py-1 text-[13px] text-white"
              onClick={() => setViewImg(null)}
            >
              ×
            </button>
          </div>,
          document.body,
        )}
      {!story && <ChatCrab scroller={scroller} composer={composerWrap} paused={menu || Boolean(thinkSheet)}
        busy={busy} working={Boolean(step)} replay={0} />}

      {/* 思考链弹层：整个页面**只挂这一个**，内容跟着被点开的那条消息走 */}
      <ThinkingSheet
        open={Boolean(thinkSheet)}
        text={thinkSheet?.thinking ?? ""}
        steps={thinkSheet?.steps?.length ? thinkSheet.steps : thinkSheet?.rounds?.flatMap((r) => r.calls.map((call) => ({ kind: "call" as const, call })))}
        durationMs={thinkSheet?.thinkingDurationMs}
        live={Boolean(thinkSheet && thinkSheet.id === liveId)}
        activeStep={thinkSheet?.id === liveId ? step?.label : undefined}
        onClose={() => setThinkSheetId(null)}
      />

      <ChatDrawer
        open={menu}
        onClose={() => setDrawerPage(null)}
        onNewChat={() => {
          setDrawerPage(null);
          if (story) setStoryPanel("newWindow");
          else if (busy) pushToast("等这条回复结束再新建对话。");
          else useApp.getState().newChat({ daily: true, rollover: true });
        }}
        page={drawerPage ?? "entries"}
        onPage={setDrawerPage}
        rowMenu={rowMenu}
        setRowMenu={setRowMenu}
      />
    </div>
  );
}

/** 语音消息气泡：放的是真录音，不是合成音。 */
/**
 * 语音气泡（用户 m11313 定稿："跟微信一样"）。
 *
 * 形状：`[▶][波形][7"]` 一条横的实色气泡，宽度随时长变。
 * 上方那行转写文字放在气泡**下面**（用户要求："转文字的显示内容放在下面"）。
 *
 * 两个细节是踩过的坑：
 *   · 录出来的 webm 没有时长元信息（`el.duration` 是 Infinity）→ 进度条用我们量的秒数；
 *   · 太老的语音音频会被清掉（只留最近 200 条）→ 这时要**说清楚**，不能点了没反应。
 */
function VoiceBubble({
  att,
  mine,
  plain,
  convId,
  msgId,
}: {
  att: Attachment;
  mine?: boolean;
  plain?: boolean;
  convId?: string;
  msgId?: string;
}) {
  /* 语音菜单使用共享弹层材质。 */
  const liquid = useApp((s) => materialOf(s.settings) === "liquid");
  const ref = useRef<HTMLAudioElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [text, setText] = useState(att.text ?? "");
  /**
   * 转写**默认不显示**（用户 m11699："发语音时都不显示文本，只有我长按转文字
   * 才会在气泡下面出现文本"）。文字其实一直在 `att.text` 里给他读，
   * 只是不摆到屏幕上 —— 长按点了"转成文字"才摊开。
   */
  const [showText, setShowText] = useState(false);
  const [busy, setBusy] = useState(false);
  const [say, setSay] = useState("");
  /** 长按菜单的位置（视口坐标）：贴着被长按的那个气泡 */
  const [menu, setMenu] = useState<{
    left: number;
    top: number;
    up: boolean;
    arrow: number;
  } | null>(null);
  const pressTimer = useRef<number | null>(null);
  const longPressed = useRef(false);
  const secs = Math.max(1, Math.round((att.durationMs ?? 0) / 1000));
  const gone = !att.dataUrl;
  /**
   * 宽度按时长长——跟微信一样，短消息窄、长消息宽。
   * 用 `minWidth` 而不是 `width`：短语音的波形+时长其实放不进 96px，
   * 定死宽度会把文字挤出气泡（探针里 4 秒那条就溢出过）。
   */
  const minWidth = Math.min(210, 104 + secs * 4);
  /** 波形根数也按时长来，短气泡别塞 18 根 */
  const bars = Math.max(8, Math.min(20, Math.round(6 + secs * 1.1)));

  function toggle() {
    const el = ref.current;
    if (!el || gone) return;
    if (playing) el.pause();
    else void el.play().catch(() => setPlaying(false));
  }

  /**
   * 长按 → 菜单贴着这个气泡（用户 m11599："弹层跟消息贴近点，就跟微信这样"）。
   * 优先出在气泡**上方**，上面空间不够就落到下方，小箭头跟着换向。
   */
  function openMenu() {
    const el = btnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const H = 150;
    const W = 168;
    const up = r.top > H + 16;
    const left = Math.min(Math.max(8, r.left), window.innerWidth - W - 8);
    /** 小箭头对准气泡中心（微信那种"指着这条消息"的感觉） */
    const arrow = Math.min(Math.max(16, r.left + r.width / 2 - left), W - 16);
    setMenu({ left, top: up ? r.top - 10 : r.bottom + 10, up, arrow });
  }

  async function transcribeNow() {
    if (busy || text || gone || !att.dataUrl) return;
    setBusy(true);
    setSay("");
    try {
      const blob = await (await fetch(att.dataUrl)).blob();
      const r = await transcribe(blob);
      if (!r.ok) {
        setSay(r.reason);
        return;
      }
      setText(r.text);
      setShowText(true);
      // 存回消息里，下次打开就不用再转一遍
      if (convId && msgId) {
        const conv = useApp.getState().conversations.find((c) => c.id === convId);
        const msg = conv?.messages.find((m) => m.id === msgId);
        if (msg) {
          const atts = (msg.attachments ?? []).map((a) =>
            a.id === att.id ? { ...a, text: r.text } : a,
          );
          useApp.getState().patchMessage(convId, msgId, { attachments: atts });
        }
      }
    } catch (e) {
      setSay(e instanceof Error ? e.message : "转不成文字");
    } finally {
      setBusy(false);
    }
  }

  /** 存到手机：走浏览器下载（安卓会落到「下载」目录） */
  function saveToPhone() {
    if (!att.dataUrl) return;
    const a = document.createElement("a");
    a.href = att.dataUrl;
    a.download = `语音-${secs}秒.webm`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setSay("已存到手机的「下载」里");
  }

  /** 删掉这条语音：把这个音频附件从消息里去掉（没别的了就整条空掉） */
  function removeThis() {
    if (!convId || !msgId) return;
    const conv = useApp.getState().conversations.find((c) => c.id === convId);
    const msg = conv?.messages.find((m) => m.id === msgId);
    if (!msg) return;
    const others = (msg.attachments ?? []).filter((a) => a.id !== att.id);
    useApp.getState().patchMessage(convId, msgId, {
      attachments: others,
      ...(others.length === 0 ? { content: "" } : {}),
    });
  }

  const down = () => {
    longPressed.current = false;
    pressTimer.current = window.setTimeout(() => {
      longPressed.current = true;
      openMenu();
    }, 480);
  };
  const up = () => {
    if (pressTimer.current) window.clearTimeout(pressTimer.current);
    pressTimer.current = null;
  };

  const item = "flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-[13px]";

  return (
    <div className={cn("flex max-w-full flex-col gap-1", mine ? "items-end" : "items-start")}>
      <button
        ref={btnRef}
        type="button"
        aria-label={playing ? "暂停语音" : "播放语音"}
        onClick={() => {
          if (!longPressed.current) toggle();
          longPressed.current = false;
        }}
        onPointerDown={down}
        onPointerUp={up}
        onPointerLeave={up}
        onPointerCancel={up}
        style={{ minWidth }}
        data-role={mine ? "me" : "ai"}
        className={cn(
          /* 换壳（阶段 3）：语音气泡也走 .k-bubble。它不挂在 .k-msg 里，
             所以自己带 data-role，纯色下的左右圆角/纸色/胶带仍由材质变量决定。 */
          "k-bubble flex select-none items-center gap-2 [-webkit-touch-callout:none] [touch-action:manipulation]",
          plain && "k-bubble--plain",
          gone && "opacity-60",
        )}
      >
        <audio
          ref={ref}
          src={att.dataUrl}
          preload="metadata"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false);
            setProgress(0);
          }}
          onTimeUpdate={(e) => {
            const el = e.currentTarget;
            const total = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : secs;
            setProgress(Math.min(1, el.currentTime / total));
          }}
          className="hidden"
        />
        <span
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-full",
            mine ? "bg-accent/15 text-accent" : "bg-chip text-fg",
          )}
        >
          {gone ? (
            <span className="text-[11px]">✕</span>
          ) : playing ? (
            <Pause className="size-3.5 fill-current" />
          ) : (
            <Play className="size-3.5 fill-current" />
          )}
        </span>
        <span className="flex min-w-0 flex-1 items-center gap-[2.5px]">
          {Array.from({ length: bars }).map((_, i) => (
            <span
              key={i}
              className={cn(
                "w-[2px] shrink-0 rounded-full transition-colors",
                i / bars <= progress ? "bg-accent" : mine ? "bg-accent/35" : "bg-fg/25",
              )}
              style={{ height: `${5 + ((i * 11) % 13)}px` }}
            />
          ))}
        </span>
        <span
          className={cn("shrink-0 text-[11px] tabular-nums", mine ? "text-muted" : "text-muted")}
        >
          {secs}"
        </span>
      </button>

      {/*
        转写**就放在气泡下面**（用户 m11599），浅灰小字、最多两行。
        长按才看文字会把页面弄得很空，也让他"不知道你说了什么"。
      */}
      {showText && text ? (
        <div className="max-w-[240px] whitespace-pre-wrap break-words text-left text-[11px] leading-[1.5] text-muted">
          {text}
        </div>
      ) : busy ? (
        <div className="text-[10.5px] text-subtle">正在转文字…</div>
      ) : gone ? (
        <div className="text-[10.5px] text-subtle">这条太久远了，音频已经清掉</div>
      ) : null}
      {say && <div className="max-w-[86%] text-[10.5px] text-warn">{say}</div>}

      {/* 贴着气泡的菜单（用完即卸，点空白处关掉） */}
      {menu
        ? createPortal(
            <div
              className={cn("fixed inset-0 z-[97]", liquid ? "backdrop-blur-sm" : "bg-black/10")}
              onPointerDown={() => setMenu(null)}
            >
              <div
                className={cn(
                  "glass-menu absolute w-[168px] rounded-[13px] border border-line py-1 shadow-[0_12px_32px_rgba(40,26,18,0.30)]",
                  /* 纸世界 Step3 补：语音菜单同步纸卡壳。
                     不必再用 JS 判断材质 —— .paper-card 的规则全都挂在
                     [data-material="solid"] 下，非纯色时它就是个空类名。 */
                  "paper-card",
                  liquid && "lq-dialog",
                )}
                data-contrast=""
                style={{
                  left: menu.left,
                  ...(menu.up ? { bottom: window.innerHeight - menu.top } : { top: menu.top }),
                }}
                onPointerDown={(e) => e.stopPropagation()}
              >
                {text && showText ? (
                  <button
                    type="button"
                    className={item}
                    onClick={() => {
                      void navigator.clipboard?.writeText(text).catch(() => undefined);
                      setMenu(null);
                      setSay("文字已复制");
                    }}
                  >
                    复制文字
                  </button>
                ) : (
                  <button
                    type="button"
                    className={item}
                    onClick={() => {
                      setMenu(null);
                      if (text) setShowText(true);
                      else void transcribeNow();
                    }}
                  >
                    转成文字
                  </button>
                )}
                <button
                  type="button"
                  className={item}
                  onClick={() => {
                    setMenu(null);
                    saveToPhone();
                  }}
                >
                  存到手机
                  <span className="text-[10px] text-subtle">.webm</span>
                </button>
                <div className="mx-3 my-1 h-px bg-line" />
                <button
                  type="button"
                  className={cn(item, "text-warn")}
                  onClick={() => {
                    setMenu(null);
                    removeThis();
                  }}
                >
                  删掉这条
                </button>
                {/* 指着被长按的那个气泡 */}
                <span
                  aria-hidden
                  className={cn(
                    "absolute size-3 rotate-45 border-line bg-[var(--aster-menu)]",
                    menu.up
                      ? "-bottom-[6.5px] border-b border-r"
                      : "-top-[6.5px] border-t border-l",
                  )}
                  style={{ left: menu.arrow }}
                />
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
