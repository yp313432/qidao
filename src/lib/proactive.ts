/** 沉默标记（沿用 `wake-prompt.ts` 里那套：三种写法都算沉默，标记永远不显示给用户） */
const SILENT_MARK = "<silent>";

export type ProactiveFacts = {
  /** 当前时间。 */
  timeText: string;
  /** 距上次说话的时长。 */
  elapsedText?: string;
  /** 她的名字（取不到就"她"） */
  who?: string;
  /** 她最后说的那句 */
  lastUser?: string;
  /** 他最后说的那句（提醒"这句她还没接"） */
  lastAssistant?: string;
  /** 他最近自己主动说过的句子 —— 防"每条都一个调调" */
  own?: string[];
  /** 他最近动过手的回执（`actionFeedback` 的产物） */
  actions?: string;
  /** 这次醒来的由头（`due.prompt`） */
  intent?: string;
  /** 保留动作说明或需要完整引用的内容。 */
  intentKeepFull?: boolean;
  /** 这一轮可用的动作。 */
  actionHints?: string[];
  actionLimit?: number;
  allowSilent?: boolean;
};

/** 引用一句对话的截断长度（再长就成复读了，要的是"接得上"不是抄一遍） */
const QUOTE_MAX = 60;
/** 用户自己定的提醒一般就一句；太长反而像任务书 */
const INTENT_MAX = 120;
/** 动作回执也只留开头 */
const ACTIONS_MAX = 160;

function clip(text: string, max: number): string {
  const oneLine = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return oneLine.length > max ? `${oneLine.slice(0, max)}…` : oneLine;
}

/**
 * **这一轮发生的事** —— 只讲事实 + 定输出规矩，不下命令。
 *
 * ⚠️ 措辞上的两条铁律（都是被用户点过的）：
 *   · **不许写环境**（"天黑得好快""院子静悄悄的""风有点凉"）—— 用户 m05528 说这是
 *     "像人机"的直接来源：这类话信息量为零，连发十条就是同一副嗓子。
 *   · **不许把机制说出来**（定时/唤醒/任务/系统/提示词）和**不许念时间** ——
 *     上一版最刺眼的就是他回"我收到了定时任务"。
 */
export function proactiveEvent(facts: ProactiveFacts): string {
  const who = (facts.who ?? "").trim() || "她";
  const lines: string[] = [];

  const head = [`现在 ${facts.timeText}`];
  if (facts.elapsedText) head.push(`距你们上次说话过了 ${facts.elapsedText}`);
  lines.push(`（${head.join("。")}。）`);

  lines.push(`这一轮没有人在跟你说话 —— 想说就自然说一句：接着刚才的话，或者你心里的事。`);

  const lastUser = clip(facts.lastUser ?? "", QUOTE_MAX);
  if (lastUser) lines.push(`（${who}上一句说的是：「${lastUser}」）`);
  const lastAssistant = clip(facts.lastAssistant ?? "", QUOTE_MAX);
  if (lastAssistant) lines.push(`（你上一句说的是：「${lastAssistant}」（${who}还没接））`);

  const own = (facts.own ?? []).map((t) => clip(t, QUOTE_MAX)).filter(Boolean);
  if (own.length > 0)
    lines.push(
      `（你最近自己说过：${own.map((t) => `「${t}」`).join("、")} —— 别重复同样的意思和开场）`,
    );

  const intent = clip(facts.intent ?? "", INTENT_MAX);
  if (intent) {
    lines.push(
      facts.intentKeepFull === true
        ? `（你本来想：\n${String(facts.intent ?? "").trim()}\n）`
        : `（你本来想：${intent}）`,
    );
  }

  const actions = clip(facts.actions ?? "", ACTIONS_MAX);
  if (actions) lines.push(`（你最近做过的事：${actions}）`);

  lines.push(
    `别写环境（天气、天光、院子安静、风声这类布景）—— 那不是说话；要说话就说心里的事、接${who}上一句、或者问一件具体的事。`,
  );

  const hints = (facts.actionHints ?? []).map((h) => h.trim()).filter(Boolean);
  if (hints.length > 0) {
    lines.push(
      `想做事就把动作写在正文末尾的 \`\`\`qidao 代码块里，最多 ${facts.actionLimit ?? 1} 个；不想说话就只写动作块，正文留空。能做的动作：`,
    );
    for (const h of hints) lines.push(`  ${h}`);
  }

  lines.push(`别提到"定时""唤醒""任务""系统""提示词"这些词，也别把时间念出来。`);

  if (facts.allowSilent !== false) {
    lines.push(
      hints.length > 0
        ? `（上面那件事该做就做完；真没什么可说的，就只输出 ${SILENT_MARK} —— 这一条不会发出去。）`
        : `如果没有什么值得说的，就只输出 ${SILENT_MARK}（这一条不会发出去）。`,
    );
  }

  return lines.join("\n");
}

