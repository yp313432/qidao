import { readFileSync } from "node:fs";

let green = 0;
let red = 0;
const pass = (msg) => {
  green += 1;
  console.log(`✅ ${msg}`);
};
const fail = (msg) => {
  red += 1;
  console.log(`❌ ${msg}`);
};
const check = (ok, msg) => (ok ? pass(msg) : fail(msg));

const clock = readFileSync("src/lib/world-clock.ts", "utf8");
const shell = readFileSync("src/components/shell/app-shell.tsx", "utf8");

check(/export function tickWorld\(/.test(clock), "world-clock.ts 导出 tickWorld()");
check(/pond\.phase === "waiting" && pond\.biteAt > 0 && now >= pond\.biteAt/.test(clock), "世界心跳会推进咬钩");
check(/after\.phase === "bite" && after\.at > 0 && now - after\.at > BITE_GRACE_MS/.test(clock), "咬钩没人收 → 鱼跑了（竿不永远支着）");
check(/import \{ WORLD_TICK_MS, tickWorld \} from "@\/lib\/world-clock"/.test(shell), "app-shell 引入了世界心跳");
check(/window\.setInterval\(beat, WORLD_TICK_MS\)/.test(shell), "app-shell 真的挂上了 20 秒心跳");

console.log(`\n${red === 0 ? "✅ 全部通过" : "❌ 有失败"}：${green} 项通过 / ${red} 项失败`);
process.exit(red === 0 ? 0 : 1);
