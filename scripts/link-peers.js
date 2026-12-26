/** Link development peers from an explicit DSH installation. */
import { lstatSync, mkdirSync, readFileSync, realpathSync, symlinkSync, unlinkSync } from "node:fs";
import { createRequire, findPackageJSON } from "node:module";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fromFlag = process.argv.indexOf("--from");
if (fromFlag >= 0 && (!process.argv[fromFlag + 1] || process.argv[fromFlag + 1].startsWith("--"))) {
  throw new Error("--from 需要 DSH 安装目录");
}
const source = resolve(fromFlag >= 0 ? process.argv[fromFlag + 1] : join(process.env.DSH_HOME || join(homedir(), ".dsh"), "profiles"));
const req = createRequire(join(source, "package.json"));
const names = ["@deepseek-ai/dsh-authorization", "@deepseek-ai/dsh-credentials", "@deepseek-ai/dsh-tools"];
let piAnchor = join(source, "package.json");
try {
  piAnchor = req.resolve("@deepseek-ai/dsh-llm-pi-ai");
} catch (error) {
  if (error.code !== "MODULE_NOT_FOUND") throw error;
}
const piName = "@earendil-works/pi-ai";
const piManifest = findPackageJSON(piName, pathToFileURL(piAnchor));
if (!piManifest) throw new Error(`DSH 安装目录缺少 ${piName}`);
const manifests = names.map((name) => [name, req.resolve(`${name}/package.json`)]);
manifests.push([piName, piManifest]);
const targets = manifests.map(([name, manifest]) => {
  const path = realpathSync(dirname(manifest));
  const { version } = JSON.parse(readFileSync(manifest, "utf8"));
  const destination = join(root, "node_modules", name);
  const existing = lstatSync(destination, { throwIfNoEntry: false });
  if (existing && !existing.isSymbolicLink()) throw new Error(`保留现有安装：${destination}`);
  return { name, path, version, destination, existing };
});
for (const { name, path, version, destination, existing } of targets) {
  mkdirSync(dirname(destination), { recursive: true });
  if (existing) unlinkSync(destination);
  symlinkSync(path, destination, process.platform === "win32" ? "junction" : "dir");
  console.log(`${name}@${version} <- ${path}`);
}
