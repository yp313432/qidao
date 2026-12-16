"use client";


import { useRouterState } from "@tanstack/react-router";
import { MemoryUniverse } from "@/plugins/memory-universe/index";
import { useConstellations } from "@/plugins/memory-universe/adapter/use-constellations";


export function MemoryUniversePluginView() {
  const data = useConstellations();
  const hash = useRouterState({ select: s => s.location.hash });

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/*
        星图本体 —— 用它的 className 加一层"撑满"（`.memory-universe` 自己已经是
        absolute 铺满 + min-height:100dvh，所以这里只是保证父容器有高度）。
      */}
      <MemoryUniverse
        focusId={data.memories.find(m => m.id === hash)?.id}
        memories={data.memories}
        relationships={data.relationships}
        className="min-h-0 flex-1"
      />

      {/*
        ⚠️ 这里**不再**叠悬浮返回钮了（用户 2026-11：「把返回键也放到左上角统一一下」）。
        以前那个在右下角 —— 因为左上角被题字占着，没地方放。
        现在题字挪到画面下方去了，左上角空出来，返回键就长进了插件自己的页头
        （`UniverseChrome` 的 `.mu-chrome-top` 第一个子元素）：它天然吃那 24px 边距和
        安全区，跟情绪页、插件外壳的按钮是同一套尺寸与底色。
        留在这里会变成第二个按钮，既重复又挡内容。
      */}
    </div>
  );
}
