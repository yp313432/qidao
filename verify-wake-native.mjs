/** Regression checks for removing the legacy Android AI worker and its local data. */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const native = "./android/app/src/main";
const java = `${native}/java/com/yanping/qidao`;
const manifest = read(`${native}/AndroidManifest.xml`);
const cleanup = read(`${java}/WakeReceiver.java`);

assert.match(manifest, /\.WakeReceiver[\s\S]*?MY_PACKAGE_REPLACED/);
assert.doesNotMatch(manifest, /\.WakeService|com\.yanping\.qidao\.WAKE_TICK/);
assert.match(cleanup, /LEGACY_PREFS = "com\.yanping\.qidao\.wake"/);
assert.match(cleanup, /LEGACY_ALARM_ID = 7301/);
assert.match(cleanup, /FLAG_NO_CREATE/);
assert.match(cleanup, /manager\.cancel\(alarm\)/);
assert.match(cleanup, /deleteSharedPreferences\(LEGACY_PREFS\)/);
assert.match(read(`${java}/MainActivity.java`), /WakeReceiver\.clearLegacyWake\(this\)/);
assert.doesNotMatch(cleanup, /HttpURLConnection|startService|putString|getSharedPreferences/);

assert.match(manifest, /android:fullBackupContent="@xml\/backup_rules"/);
assert.match(manifest, /android:dataExtractionRules="@xml\/data_extraction_rules"/);
const legacyFile = /domain="sharedpref" path="com\.yanping\.qidao\.wake\.xml"/g;
assert.equal([...read(`${native}/res/xml/backup_rules.xml`).matchAll(legacyFile)].length, 1);
assert.equal([...read(`${native}/res/xml/data_extraction_rules.xml`).matchAll(legacyFile)].length, 2);

for (const path of [`${java}/WakeEngine.java`, `${java}/WakeBridgePlugin.java`, "./public/runners/wake.js",
  "./src/routes/api/wake.ts", "./src/routes/api/push/key.ts", "./src/routes/api/push/subscribe.ts"]) {
  assert.equal(existsSync(new URL(path, import.meta.url)), false, path);
}
for (const path of ["./package.json", "./package-lock.json", "./capacitor.config.ts",
  "./android/capacitor.settings.gradle", "./android/app/capacitor.build.gradle"]) {
  assert.doesNotMatch(read(path), /BackgroundRunner|capacitor.background-runner/, path);
}
assert.match(manifest, /\.AlarmReceiver/);
assert.doesNotMatch(read("./src/routeTree.gen.ts"), /\/api\/(?:wake|push\/)/);
assert.match(read("./public/sw.js"), /addEventListener\("notificationclick"/);

const background = read(`${java}/BackgroundAutonomyJob.java`);
assert.match(manifest, /\.BackgroundAutonomyJob[\s\S]*?android\.permission\.BIND_JOB_SERVICE/);
assert.match(background, /TimeUnit\.HOURS\.toMillis\(2\)/);
assert.match(background, /getBoolean\("enabled", false\)/);
assert.match(background, /scheduler\.cancel\(JOB_ID\);[\s\S]*?stopRunning\(\)/);
assert.match(background, /if \(webView == null\) return false/);
assert.match(background, /"idle"\.equals\(outcome\)[\s\S]*?putBoolean\("force_next", "idle"\.equals\(outcome\)\)/);
assert.doesNotMatch(background, /https?:|customApiKey|startActivity/);

console.log("Android backend cleanup, backup exclusion and local alarm contract verified.");
