import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv from "ajv/dist/2020.js";
import { assertStableDataset } from "./lib/version-datasets.mjs";
import { validAutomaticImageSource } from "./lib/image-refresh.mjs";
import { sha256 } from "./lib/http.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const schema = JSON.parse(await readFile(path.join(root, "data/schema/trades.schema.json"), "utf8"));
const ajv = new Ajv({ allErrors: true, strict: false });
ajv.addFormat("date-time", { type: "string", validate: (value) => !Number.isNaN(Date.parse(value)) });
ajv.addFormat("uri", { type: "string", validate: (value) => { try { new URL(value); return true; } catch { return false; } } });
const validate = ajv.compile(schema);

export async function validateStableData(documents) {
  assertStableDataset(documents);
  const { tradeDocument, itemDocument, versionedData, mapping } = documents;
  const { gameVersion, generatedAt, sourceStatus, trades } = versionedData.datasets[0];
  for (const document of [tradeDocument, { schemaVersion: "1.0.0", gameVersion, generatedAt, sourceStatus, trades }]) {
    if (!validate(document)) throw new Error("Trade Schema validation failed: " + JSON.stringify(validate.errors));
  }
  if (mapping?.schemaVersion !== "1.0.0" || !Array.isArray(mapping.items) || !Array.isArray(mapping.reviewItemIds)
    || (mapping.rejectedImages !== undefined && !Array.isArray(mapping.rejectedImages))) {
    throw new Error("Invalid automatic image mapping");
  }
  const automatic = new Map();
  for (const image of mapping.items) {
    if (!image.id || automatic.has(image.id) || !/^\/images\/auto\/[a-f0-9]{64}\.(png|jpg|webp)$/.test(image.localPath)
      || path.parse(image.localPath).name !== image.sha256
      || sha256(await readFile(path.join(root, "public", image.localPath))) !== image.sha256) {
      throw new Error("Missing or inconsistent automatic image: " + image.id);
    }
    automatic.set(image.id, image);
  }
  for (const item of itemDocument.items) {
    if (!item.imagePath) continue;
    if (!item.imagePath.startsWith("/images/") || item.imagePath.includes("..") || item.imagePath.includes("\\")
      || !(await stat(path.join(root, "public", item.imagePath))).isFile()) throw new Error("Invalid item image: " + item.id);
    if (item.imagePath.startsWith("/images/auto/")) {
      const image = automatic.get(item.id);
      if (image?.localPath !== item.imagePath || image.imageUrl !== item.imageSourceUrl || item.imageKind !== "exact") {
        throw new Error("Missing automatic image mapping: " + item.id);
      }
      if (!validAutomaticImageSource(item, image, gameVersion, mapping.rejectedImages)) {
        throw new Error("Invalid automatic image source: " + item.id);
      }
    }
  }
}

if (import.meta.main) {
  const [tradeDocument, itemDocument, metadata, localization, versionedData] = await Promise.all(
    ["trades", "items", "metadata", "localization", "versioned-data"].map(async name =>
      JSON.parse(await readFile(path.join(root, "src/data/generated", name + ".json"), "utf8"))));
  const mapping = JSON.parse(await readFile(path.join(root, "data/source-snapshots/automatic-item-images.json"), "utf8"));
  await validateStableData({ tradeDocument, itemDocument, metadata, localization, versionedData, mapping });
  console.log(`Validated ${versionedData.datasets.length} version dataset(s): ${versionedData.datasets.map((dataset) => `${dataset.gameVersion} (${dataset.trades.length} trades)`).join(", ")}.`);
}
