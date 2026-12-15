import type { StoryFile } from "./types";

export const STORY_TOOL_HINT = '只能查看本分支剧情、剧本文件、剧本说明。需要时用 qidao 围栏 {"kind":"tool.search","query":"分类名"}；不提供日常工具。';

export function storyCategoryLookup(query: string, scope: {
  entries: readonly { text: string }[]; files: readonly StoryFile[]; allowedMessageIds: ReadonlySet<string>;
}) {
  const q = query.trim();
  if (/^(?:目录|工具目录|剧本说明|说明书)$/.test(q)) {
    return JSON.stringify({ categories: ["本分支剧情", "剧本文件", "剧本说明"],
      note: "设定以当前角色卡和剧本世界书为准；不执行日常工具。只读本分支允许的资料。" });
  }
  if (q.includes("文件")) {
    return JSON.stringify({ files: scope.files.filter((file) =>
      /^(?:generated|attached):/.test(file.id) && scope.allowedMessageIds.has(file.id.split(":")[1] ?? ""))
      .slice(-8).map(({ id, title, kind }) => ({ id, title, kind })) });
  }
  if (q.includes("剧情")) return JSON.stringify({ entries: scope.entries.slice(-8).map(({ text }) => text.slice(0, 300)) });
  return JSON.stringify({ error: "只能查看本分支剧情、剧本文件、剧本说明。" });
}
