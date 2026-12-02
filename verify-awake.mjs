import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const awake = read("./src/lib/awake.ts");
const foreground = read("./src/lib/foreground-wake.ts");
const scheduler = read("./src/components/daemons/task-daemon.tsx");
const chat = read("./src/lib/use-chat.ts");

for (const source of [awake, scheduler, chat]) assert.match(source, /chatRequestUpstream\(settings\)/);
assert.match(awake, /recentActivity\[0\]/);
assert.doesNotMatch(awake, /Math\.random|customApiKey/);
assert.match(foreground, /appActive && document.visibilityState === "visible"[\s\S]*isChatPageActive\(\)/);
assert.match(foreground, /hasQueuedChatReply\(\)/);
assert.match(foreground, /subscribeChatQueue\(cancelIfNeeded\)/);
assert.match(awake, /request\.signal[\s\S]*request\.canContinue\(\)[\s\S]*finalizeAssistant/);
assert.match(scheduler, /task\.notify && !isSystemWake\(task\)/);
assert.match(scheduler, /document\.visibilityState !== "visible"/);

console.log("Foreground controls, shared upstream and chat priority verified.");
