import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inspectImage } from "./lib/image-refresh.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const artifactDir = process.argv[2];
if (!artifactDir) throw new Error("Usage: node scripts/import-wiki-assets.mjs <browser pageAssets directory>");

const manifest = JSON.parse(await readFile(path.join(artifactDir, "manifest.json"), "utf8"));
const outputDir = path.join(projectRoot, "public/images/wiki");
await mkdir(outputDir, { recursive: true });

const assetList = manifest.assets || [];
const safeSlug = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const importSnapshot = async (snapshotName, label) => {
  const snapshotPath = path.join(projectRoot, "data/source-snapshots", snapshotName);
  const snapshot = JSON.parse(await readFile(snapshotPath, "utf8"));
  let imported = 0;

  for (const item of snapshot.items) {
    // Distinct RSI release cards all use the basename "source.jpg".
    if (!item.imageUrl || item.localPath) continue;
    const asset = assetList.find(candidate => candidate.url === item.imageUrl);
    if (!asset) continue;
    const bytes = await readFile(asset.path);
    const mime = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" }[path.extname(asset.path).toLowerCase()];
    const { extension, sha256 } = await inspectImage(bytes, mime);
    if (item.sha256 && item.sha256 !== sha256) throw new Error(`Changed reviewed image: ${item.title}`);
    const fileName = `${safeSlug(item.fileName || item.title)}.${extension}`;
    const target = path.join(outputDir, fileName);
    try {
      await writeFile(target, bytes, { flag: "wx" });
    } catch (error) {
      if (error.code !== "EEXIST" || !(await readFile(target)).equals(bytes)) throw error;
    }
    item.sha256 = sha256;
    item.localPath = `/images/wiki/${fileName}`;
    item.bundledFromUrl = asset.url;
    imported += 1;
  }

  if (imported) {
    snapshot.bundledAt = new Date().toISOString();
    snapshot.assetPolicy = "Exported from assets already loaded by normal public source pages; no access control was bypassed.";
    await writeFile(snapshotPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
  }
  console.log(`Imported ${imported} ${label} images.`);
};

await importSnapshot("wiki-contract-images.json", "contract");
await importSnapshot("wiki-item-images.json", "item");

const { portrait: reviewed } = JSON.parse(await readFile(path.join(projectRoot, "data/source-snapshots/wiki-summary.json"), "utf8"));
const portrait = reviewed?.imageUrl && assetList.find(asset => asset.url === reviewed.imageUrl);
if (portrait) {
  const target = path.join(projectRoot, "public/images/wikelo.webp");
  try {
    await inspectImage(await readFile(target), "image/webp");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const bytes = await readFile(portrait.path);
    await inspectImage(bytes, "image/webp");
    await writeFile(target, bytes, { flag: "wx" });
  }
}
