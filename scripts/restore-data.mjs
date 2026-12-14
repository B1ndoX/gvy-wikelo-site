import { access, copyFile, readFile, readdir, rename, mkdir } from "node:fs/promises";
import { sha256 } from "./lib/http.mjs";
import { semanticFingerprint } from "./lib/semantic-fingerprint.mjs";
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
  const [tradeDoc, itemDoc, meta, localization, snapshot, mapping, official] = await Promise.all(
    targets.map(async ([name]) => JSON.parse(await readFile(path.join(backups, selected, name), "utf8"))));
  const { trades, gameVersion } = tradeDoc;
  const { items } = itemDoc;
  const dataset = snapshot.datasets?.[0];
  const fingerprint = semanticFingerprint({ gameVersion, trades, items, localizationDictionary: localization.entries });
  if (!/^\d+\.\d+\.\d+ LIVE\.\d+$/.test(gameVersion) || gameVersion !== meta.gameVersion ||
      snapshot.datasets?.length !== 1 || dataset.gameVersion !== gameVersion ||
      meta.totalTrades !== trades.length || meta.totalItems !== items.length ||
      JSON.stringify(dataset.trades) !== JSON.stringify(trades) || JSON.stringify(dataset.items) !== JSON.stringify(items) ||
      !Array.isArray(mapping.items) || !Array.isArray(mapping.reviewItemIds) ||
      meta.sourceFingerprint !== fingerprint ||
      (localization.sourceSha256 && (official.sourceSha256 !== localization.sourceSha256 ||
        (localization.sourceVersion?.matchedLiveVersion ?? localization.sourceVersion?.targetLiveVersion) !== gameVersion))) {
    throw new Error("Incomplete or inconsistent LIVE backup");
  }
  for (const image of mapping.items) {
    if (!image.localPath?.startsWith("/images/") || image.localPath.includes("..") ||
        sha256(await readFile(path.join(root, "public", image.localPath))) !== image.sha256) {
      throw new Error("Missing or inconsistent automatic image");
    }
  }
  const ids = new Set(items.map(item => item.id));
  for (const trade of trades) {
    if (trade.gameVersion !== gameVersion || [...trade.requirements, ...trade.rewards].some(entry => !ids.has(entry.id))) {
      throw new Error("Unresolved trade in backup");
    }
  }
  for (const item of items) {
    if (JSON.stringify(localization.entries[item.id]) !== JSON.stringify(item.name)) throw new Error("Inconsistent item name");
    if (item.imagePath) await access(path.join(root, "public", item.imagePath));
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
