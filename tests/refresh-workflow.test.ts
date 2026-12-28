import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";

const workflow = readFileSync(`${process.cwd()}/.github/workflows/refresh-data.yml`, "utf8");
// Exercise the actual checked-in GitHub expressions, not a duplicate policy.
function condition(name: string, options: { ref?: string; current?: string; remote?: string; changed?: string; candidate?: string; hit?: string; outcome?: string; force?: boolean; primary?: string; primaryCache?: string; cacheable?: string; imageOutcome?: string; localizationOutcome?: string; markerOutcome?: string; retried?: string; jobSuccess?: boolean } = {}): boolean {
  const { current = "4.10.1 LIVE.12660092", remote = current, changed = "true", candidate = "false", hit = "false", outcome = "success", force = false, primary = "false", primaryCache = "false", cacheable = "true", imageOutcome = "skipped" } = options;
  const block = workflow.split(`- name: ${name}\n`)[1]?.split("\n      - name:")[0];
  const expression = block?.match(/^\s*if: (.+)$/m)?.[1]?.replace(/^\$\{\{\s*/, "").replace(/\s*\}\}$/, "");
  if (!expression) throw new Error(`Missing workflow condition: ${name}`);
  const evaluate = new Function("github", "steps", "inputs", "success", "always", `return (${expression.replaceAll("outputs.cache-hit", 'outputs["cache-hit"]')})`);
  const restore = "Recall successfully reviewed localization input";
  const marker = "Mark a no-op input as reviewed without a production commit";
  const localizationOutcome = options.localizationOutcome ?? (name !== restore && condition(restore, options) ? "success" : "skipped");
  const markerOutcome = options.markerOutcome ?? (name === "Remember successfully reviewed input" && condition(marker, options) ? "success" : "skipped");
  return evaluate({ ref: options.ref ?? "refs/heads/main" }, {
    live_version: { outputs: { current_version: current, remote_version: remote, changed, primary_cacheable: cacheable } },
    primary_review: { outcome, outputs: { primary_changed: primary, publication_retried: options.retried } }, primary_cache: { outputs: { "cache-hit": primaryCache } },
    candidate: { outputs: { changed: candidate } }, localization_review: { outcome: localizationOutcome, outputs: { "cache-hit": hit } },
    localization_marker: { outcome: markerOutcome }, refresh_data: { outcome }, image_refresh: { outcome: imageOutcome },
  }, { force_refresh: force }, () => options.jobSuccess ?? (outcome === "success" || (outcome === "skipped" && imageOutcome === "success")), () => true);
}

describe("localization no-op cache workflow policy", () => {
  it("defers galleries and tests until a candidate, before any publication gate", () => {
    expect(workflow).toContain("fetch-depth: 1");
    expect(workflow).toContain("sparse-checkout: |");
    expect(workflow).toContain("public/images/auto");
    const expand = workflow.indexOf("git sparse-checkout disable");
    expect(expand).toBeGreaterThan(workflow.indexOf("Detect material candidate changes"));
    expect(expand).toBeLessThan(workflow.indexOf("npm run audit:data"));
    expect(workflow).toContain("GVY_PRIMARY_INPUT_SHA256: ${{ steps.primary_review.outputs.primary_input_sha256 }}");
    expect(workflow).not.toContain("path: .cache/primary-source/input.json");
    const refresh = readFileSync("scripts/refresh-data.mjs", "utf8");
    const guard = refresh.indexOf("blockingRefreshReasons([], apiSources)");
    expect(guard).toBeGreaterThan(0);
    expect(guard).toBeLessThan(refresh.indexOf("await buildItemIndex("));
  });
  it("can remember an identical-LIVE successful semantic no-op", () => {
    expect(condition("Remember successfully reviewed input")).toBe(true);
    expect(condition("Refresh staging data and enforce publish gates", { hit: "true" })).toBe(false);
  });
  it("never skips a new LIVE or a main rollback even with a matching old cache", () => {
    const rollback = { current: "4.9.0 LIVE.123", remote: "4.10.1 LIVE.12660092", hit: "true" };
    expect(condition("Recall successfully reviewed localization input", rollback)).toBe(false);
    expect(condition("Refresh staging data and enforce publish gates", rollback)).toBe(true);
    expect(condition("Remember successfully reviewed input", rollback)).toBe(false);
  });
  it("refreshes the same LIVE on a new official localization input without forcing a run", () => {
    expect(condition("Refresh staging data and enforce publish gates", { changed: "true", hit: "false" })).toBe(true);
    expect(condition("Refresh staging data and enforce publish gates", { changed: "false" })).toBe(false);
    expect(workflow).toContain("steps.live_version.outputs.localization_sha256");
  });
  it("does not cache material changes, skipped/failed gates or forced runs", () => {
    for (const change of [{ candidate: "true" }, { outcome: "failure" }, { outcome: "skipped" }, { force: true }]) {
      expect(condition("Mark a no-op input as reviewed without a production commit", change)).toBe(false);
      expect(condition("Remember successfully reviewed input", change)).toBe(false);
    }
  });
  it("treats failed localization caches as misses and never saves incomplete checkpoints", () => {
    const failed = { localizationOutcome: "failure", hit: "true" };
    expect(condition("Refresh staging data and enforce publish gates", failed)).toBe(true);
    expect(condition("Remember successfully reviewed input", { localizationOutcome: "failure" })).toBe(false);
    expect(condition("Remember successfully reviewed input", { markerOutcome: "failure" })).toBe(false);
    for (const id of ["localization_review", "localization_marker", "Remember successfully reviewed input"]) {
      const block = workflow.split("\n      - name:").find(section => section.includes("id: " + id) || section.startsWith(" " + id + "\n"));
      expect(block).toContain("continue-on-error: true");
    }
  });
  it("scopes historical no-op reviews to the applied dataset on A -> B -> A switches", () => {
    const template = workflow.match(/key: (wikelo-localization-.+)/)?.[1];
    expect(template).toContain("src/data/generated/metadata.json");
    const key = (incoming: string, applied: string) => template!.replace(/\$\{\{\s*(.*?)\s*\}\}/g, (_, expression) => {
      const evaluate = new Function("steps", "hashFiles", `return (${expression})`);
      return evaluate({ live_version: { outputs: { localization_sha256: incoming, remote_version: "4.10.2 LIVE.2" } } },
        (...patterns: string[]) => createHash("sha256").update(JSON.stringify(patterns.map(pattern =>
          pattern === "src/data/generated/metadata.json" ? applied : "unchanged-reviewed-code-and-dictionary"))).digest("hex"));
    });
    expect(key("A", "applied-A")).not.toBe(key("A", "applied-B"));
    expect(key("A", "applied-A")).toBe(key("A", "applied-A"));
    expect(condition("Refresh staging data and enforce publish gates", { changed: "true", hit: "false" })).toBe(true);
  });

  it("refreshes a genuine same-LIVE recipe hotfix despite a localization no-op cache hit", () => {
    expect(condition("Refresh staging data and enforce publish gates", { changed: "false", primary: "true", hit: "true" })).toBe(true);
    expect(condition("Refresh staging data and enforce publish gates", { changed: "true", primary: "true", hit: "true" })).toBe(true);
    expect(condition("Refresh staging data and enforce publish gates", { changed: "false", primary: "false" })).toBe(false);
  });

  it("never caches an unreviewed, changed, uncacheable or failed primary publication", () => {
    const name = "Remember a verified unchanged primary publication";
    expect(condition(name)).toBe(true);
    for (const change of [{ primary: "true" }, { outcome: "failure" }, { outcome: "skipped" }, { force: true }, { cacheable: "false" }, { primaryCache: "true" }, { retried: "true" }]) {
      expect(condition(name, change)).toBe(false);
    }
    expect(workflow).toContain("--manifest-only --github-output");
    expect(workflow).toContain("--review-primary --github-output");
  });

  it("keeps recoverable artifacts for real hotfixes even when the later refresh fails", () => {
    const name = "Keep a 14-day recoverable stable-data artifact";
    expect(condition(name, { changed: "false", primary: "true", outcome: "failure" })).toBe(true);
    expect(condition(name, { changed: "false", primary: "false" })).toBe(false);
  });
  it("skips duplicate artifacts after a localization no-op cache hit unless images change or fail", () => {
    const name = "Keep a 14-day recoverable stable-data artifact";
    const cached = { changed: "true", hit: "true", outcome: "skipped", imageOutcome: "success" };
    expect(condition(name, cached)).toBe(false);
    expect(condition(name, { ...cached, candidate: "true" })).toBe(true);
    expect(condition(name, { ...cached, imageOutcome: "failure" })).toBe(true);
    expect(condition(name, { changed: "true", outcome: "failure" })).toBe(true);
  });

  it("passes the reviewed semantic fingerprint to the mandatory full-refresh check", () => {
    const inspect = readFileSync("scripts/check-live-version.mjs", "utf8");
    const refresh = readFileSync("scripts/refresh-data.mjs", "utf8");
    expect(inspect).toContain('primary_source_fingerprint=${result.primarySourceFingerprint');
    expect(workflow).toContain("GVY_EXPECTED_PRIMARY_FINGERPRINT: ${{ steps.primary_review.outputs.primary_source_fingerprint }}");
    const guard = refresh.indexOf("assertPrimaryRefresh(trades, process.env.GVY_EXPECTED_PRIMARY_FINGERPRINT)");
    expect(guard).toBeGreaterThan(refresh.indexOf("const trades = normalizeTrades("));
    expect(guard).toBeLessThan(refresh.indexOf("await buildItemIndex("));
    for (const name of ["dumperPage", "dumperBundle", "manifest", "secondarySource"]) {
      const call = refresh.split("const " + name + " = await fetchText(")[1]?.split(";")[0];
      expect(call).toContain("allowStaleCache: false");
    }
  });

  it("only recalls same-LIVE publications and uses exactly the same code-scoped save key", () => {
    expect(condition("Recall a verified primary publication")).toBe(true);
    for (const change of [{ remote: "4.11.0 LIVE.2" }, { force: true }, { cacheable: "false" }]) {
      expect(condition("Recall a verified primary publication", change)).toBe(false);
    }
    const keys = [...workflow.matchAll(/key: (wikelo-primary-.+)/g)].map(match => match[1]);
    expect(keys).toHaveLength(2); expect(keys[0]).toBe(keys[1]);
    expect(keys[0]).toContain("primary_review_key"); expect(keys[0]).toContain("hashFiles('scripts/**')");
  });

  it("only retries supplements and images when a full refresh was not run, without adding a scheduler", () => {
    const step = "Review supplements and retry images without a full data refresh";
    expect(condition(step, { outcome: "skipped" })).toBe(true);
    for (const outcome of ["success", "failure", "cancelled"]) expect(condition(step, { outcome })).toBe(false);
    expect(workflow.match(/cron:/g)).toHaveLength(1);
    expect(workflow).toContain('node scripts/refresh-data.mjs --supplements --expected-live-version "$REMOTE_LIVE_VERSION"');
    expect(workflow.split(step)[1].split("- name:")[0]).toContain("GVY_LOCALIZATION_COMMIT: ${{ steps.live_version.outputs.localization_commit }}");
  });

  it("keeps disposable retry state off main, restores across runs and never saves failed image checks", () => {
    const step = "Remember bounded image retry cooldowns";
    expect(condition(step)).toBe(true);
    expect(condition(step, { outcome: "skipped", imageOutcome: "success" })).toBe(true);
    expect(condition(step, { jobSuccess: false })).toBe(false);
    expect(condition(step, { outcome: "skipped", imageOutcome: "success", jobSuccess: false })).toBe(false);
    expect(condition(step, { ref: "refs/heads/review" })).toBe(false);
    expect(workflow.indexOf(step)).toBeGreaterThan(workflow.indexOf("git push origin HEAD:main"));
    for (const outcome of ["failure", "skipped", "cancelled"]) expect(condition(step, { outcome, imageOutcome: "failure" })).toBe(false);
    const cacheBlocks = workflow.split(/\n      - name:/).filter(block => /image retry cooldowns/.test(block));
    expect(cacheBlocks).toHaveLength(2);
    for (const block of cacheBlocks) {
      expect(block).toContain("path: .cache/image-refresh/");
      expect(block).toContain("hashFiles('scripts/**')"); expect(block).toContain("github.run_id");
    }
    expect(cacheBlocks[0]).toContain("restore-keys: wikelo-images-v1-");
    const commit = workflow.split("- name: Commit only verified data changes")[1].split("- name:")[0];
    expect(commit).not.toContain("git add .cache");
  });

  it("never promotes review branches or rebases verified candidates", () => {
    expect(condition("Commit only verified data changes", { candidate: "true", ref: "refs/heads/review" })).toBe(false);
    expect(workflow.indexOf("git fetch origin main")).toBeLessThan(workflow.indexOf("npm ci"));
    expect(workflow).not.toContain("git rebase");
    expect(workflow.match(/git rev-parse origin\/main/g)).toHaveLength(2);
    expect(workflow.match(/npm run build/g)).toHaveLength(1);
  });

  it("requires audit/test/schema/build and a recoverable artifact for image-only material changes", () => {
    for (const name of ["Audit public content", "Test, validate, and build", "Commit only verified data changes"]) {
      expect(condition(name, { changed: "false", candidate: "true" })).toBe(true);
      expect(condition(name, { changed: "false", candidate: "false" })).toBe(false);
    }
    expect(condition("Keep a 14-day recoverable stable-data artifact", { changed: "false", candidate: "true" })).toBe(true);
    expect(workflow).toContain("git diff --quiet -- src/data/generated data/localization data/source-snapshots/automatic-item-images.json");
  });
});
