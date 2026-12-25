import { copyFile, readFile, readdir, rename, mkdir } from "node:fs/promises";
import { validateStableData } from "./validate-data.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const backups = path.join(root, "data/backups");
const destination = path.join(root, "src/data/generated");
const requested = process.argv[2];
const available = (await readdir(backups, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort().reverse();
if (!requested) {
  console.log(`Available stable-data backups:\n${available.join("\n") || "无"}\n\nRestore with: npm run restore:data -- <backup-directory>`);
  process.exit(0);
}

const selected = requested;
if (!available.includes(selected)) {
  console.error(`Backup not found. Available backups:\n${available.join("\n") || "无"}`);
  process.exitCode = 1;
} else {
  const targets = ["trades.json", "items.json", "metadata.json", "localization.json", "versioned-data.json"]
    .map(name => [name, path.join(destination, name)]);
  targets.push(["automatic-item-images.json", path.join(root, "data/source-snapshots/automatic-item-images.json")],
    ["official-global-derived.json", path.join(root, "data/localization/official-global-derived.json")]);
  const [tradeDocument, itemDocument, metadata, localization, versionedData, mapping, official] = await Promise.all(
    targets.map(async ([name]) => JSON.parse(await readFile(path.join(backups, selected, name), "utf8"))));
  await validateStableData({ tradeDocument, itemDocument, metadata, localization, versionedData, mapping });
  if (!localization.sourceSha256 || official.sourceSha256 !== localization.sourceSha256) {
    throw new Error("Incomplete or inconsistent LIVE backup");
  }
  // Prepare all files and preserve the pre-restore state before replacing any target.
  const recovery = path.join(backups, new Date().toISOString().replace(/[:.]/g, "-"));
  await mkdir(recovery);
  for (const [name, target] of targets) {
    await copyFile(target, path.join(recovery, name));
    await copyFile(path.join(backups, selected, name), target + ".restore-next");
  }
  for (const [, target] of targets) await rename(target + ".restore-next", target);
  console.log(`Restored stable data from ${selected}.`);
}
