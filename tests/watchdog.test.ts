import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const workflow = readFileSync(`${process.cwd()}/.github/workflows/refresh-watchdog.yml`, "utf8");
const primary = readFileSync(`${process.cwd()}/.github/workflows/refresh-data.yml`, "utf8");
const script = workflow.split("      - name: Recover an overdue refresh check\n")[1]
  .split("      - name:")[0].split("        run: |\n")[1].split("\n")
  .map(line => line.startsWith("          ") ? line.slice(10) : line).join("\n");
const now = "2026-10-19T05:00:00Z";
const success = { status: "completed", conclusion: "success", created_at: "2026-10-18T12:00:00Z", updated_at: "2026-10-19T04:00:00Z" };

function runWatchdog(runs: object[], apiFailure = false, failedStep = "") {
  const directory = mkdtempSync(join(tmpdir(), "wikelo-watchdog-test-"));
  try {
    writeFileSync(join(directory, "runs.json"), JSON.stringify({ workflow_runs: runs }));
    // Execute the checked-in shell verbatim; only external API and wall clock are fixtures.
    writeFileSync(join(directory, "gh"), `#!/usr/bin/env node
const fs=require('node:fs');
if(process.argv[2]==='api'){
  if(process.env.WATCHDOG_TEST_API_FAILURE==='true')process.exit(1);
  if(process.argv[3].endsWith('/jobs'))process.stdout.write(JSON.stringify({jobs:[{steps:[{name:process.env.FAILED_STEP,conclusion:'failure'}]}]}));
  else process.stdout.write(fs.readFileSync(process.env.WATCHDOG_TEST_RUNS));
}else if(process.argv.slice(2,4).join(' ')==='workflow run'){
  fs.appendFileSync(process.env.WATCHDOG_TEST_DISPATCH,JSON.stringify(process.argv.slice(2))+'\\n');
}else process.exit(2);
`, { mode: 0o755 });
    writeFileSync(join(directory, "date"), `#!/usr/bin/env node
const args=process.argv.slice(2), index=args.indexOf('-d');
const time=index>=0?args[index+1]:process.env.WATCHDOG_TEST_NOW;
const seconds=Math.floor(Date.parse(time)/1000);
if(!Number.isFinite(seconds))process.exit(1);
console.log(seconds);
`, { mode: 0o755 });
    const result = spawnSync("bash", ["-e", "-o", "pipefail", "-c", script], { encoding: "utf8", env: {
      PATH: `${directory}:${process.env.PATH}`, GITHUB_REPOSITORY: "fixture/wikelo",
      REFRESH_WORKFLOW: "refresh-data.yml", MAX_REFRESH_AGE_SECONDS: "28800",
      GITHUB_STEP_SUMMARY: join(directory, "summary"), WATCHDOG_TEST_NOW: now,
      WATCHDOG_TEST_RUNS: join(directory, "runs.json"), WATCHDOG_TEST_DISPATCH: join(directory, "dispatch"),
      WATCHDOG_TEST_API_FAILURE: String(apiFailure), FAILED_STEP: failedStep, GITHUB_SHA: "current",
    } });
    let dispatch = "";
    try { dispatch = readFileSync(join(directory, "dispatch"), "utf8"); } catch { /* No dispatch expected on healthy/blocked paths. */ }
    return { ...result, dispatch };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe("existing refresh watchdog recovery", () => {
  it("backs off only a recent content rejection on the same revision, then retries", () => {
    const failure = { ...success, conclusion: "failure", id: 42, head_sha: "current" };
    const audit = "Audit public content";
    expect(primary).toContain("name: " + audit);
    const deferred = runWatchdog([failure], false, audit);
    expect(deferred.status).toBe(0);
    expect(deferred.stdout).toContain("defer duplicate");
    expect(deferred.dispatch).toBe("");
    expect(runWatchdog([failure], false, "Fetch sources").dispatch).not.toBe("");
    expect(runWatchdog([{ ...failure, head_sha: "old" }], false, audit).dispatch).not.toBe("");
    expect(runWatchdog([{ ...failure, updated_at: "2026-10-18T23:00:00Z" }], false, audit).dispatch).not.toBe("");
  });
  it("keeps the six-hour refresh as the repository's only scheduled workflow and recovery manual", () => {
    const directory = ".github/workflows";
    const schedules = readdirSync(directory).filter(name => /\.ya?ml$/.test(name)).flatMap(name => {
      const yaml = readFileSync(join(directory, name), "utf8").replace(/^\s*#.*$/gm, "");
      return [...yaml.matchAll(/\bcron\b["']?\s*:\s*["']?([^"'\n}]+)/g)].map(match => [name, match[1].trim()]);
    });
    expect(schedules).toEqual([["refresh-data.yml", "23 */6 * * *"]]);
    expect(workflow.match(/^on:\n([\s\S]*?)^permissions:/m)?.[1].replace(/^\s*#.*$/gm, "").trim()).toBe("workflow_dispatch:");
    expect(workflow).toContain("if: github.ref == 'refs/heads/main'");
    expect(workflow).toContain("contents: read");
    expect(workflow).not.toContain("automation-heartbeat");
    expect(primary).not.toContain("actions: write");
    expect(script).toContain("-f branch=main");
    expect(script).not.toMatch(/refresh:data|fetch\(|curl |wget /);
    expect(() => execFileSync("bash", ["-n"], { input: script, env: {} })).not.toThrow();
  });
  it("uses actual successful completion time rather than an old queued creation time", () => {
    const result = runWatchdog([success]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("heartbeat is healthy");
    expect(result.dispatch).toBe("");
  });
  it("dispatches one normal lightweight recovery after more than eight hours", () => {
    const result = runWatchdog([{ ...success, updated_at: "2026-10-18T20:59:00Z" }]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("::warning::main refresh overdue");
    expect(result.dispatch.trim().split("\n")).toHaveLength(1);
    expect(JSON.parse(result.dispatch)).toEqual(["workflow", "run", "refresh-data.yml", "--repo", "fixture/wikelo", "--ref", "main", "-f", "force_refresh=false"]);
  });
  it("does not dispatch a duplicate while a primary check is queued or running", () => {
    for (const status of ["queued", "in_progress"]) {
      const result = runWatchdog([{ ...success, status, conclusion: null }]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("already queued or running");
      expect(result.dispatch).toBe("");
    }
  });
  it("recovers an empty history or a history with no success", () => {
    for (const runs of [[], [{ ...success, conclusion: "failure" }]]) {
      const result = runWatchdog(runs);
      expect(result.status).toBe(0);
      expect(result.dispatch).not.toBe("");
    }
  });
  it("fails closed on an API failure without pretending the history is empty", () => {
    const result = runWatchdog([], true);
    expect(result.status).not.toBe(0);
    expect(result.dispatch).toBe("");
  });
});

// Execute the actual inline Node step in a fresh context. Only fixture values
// are visible to the script; no runner tokens or live requests are involved.
const heartbeat = primary.split("      - name: Maintain isolated scheduler heartbeat after a successful refresh\n")[1]?.split("\n      - name:")[0];
const endpoint = "https://fixture.invalid/repos/fixture/wikelo/contents/.automation/heartbeat.txt";
const sha = "a".repeat(40);
const content = (stamp: string) => Buffer.from("Wikelo automation heartbeat: " + stamp + "\n").toString("base64");
const due = { sha, encoding: "base64", content: content("2026-10-05T05:00:00Z") };

function runHeartbeat(record: unknown, readStatus = 200, writeStatus = 200) {
  const source = heartbeat?.match(/node --input-type=module <<'NODE'\n([\s\S]*?)\n +NODE\s*$/m)?.[1];
  if (!source) throw new Error("Missing heartbeat heredoc");
  const fetch = vi.fn(async (_url: string, options: RequestInit) => {
    const status = options.method === "PUT" ? writeStatus : readStatus;
    return { status, ok: status >= 200 && status < 300, json: async () => record };
  });
  const log = vi.fn();
  const result = runInNewContext(`(async () => {\n${source}\n})()`, {
    process: { env: { GH_TOKEN: "fixture-only", GITHUB_API_URL: "https://fixture.invalid", GITHUB_REPOSITORY: "fixture/wikelo" } },
    Date: class extends Date { static now() { return Date.parse(now); } },
    fetch, Buffer, AbortSignal, console: { log },
  });
  return { result, fetch, log };
}

describe("isolated 14-day scheduler heartbeat", () => {
  it("runs only at the end of a successful main refresh, including successful no-op rounds", () => {
    const expression = heartbeat?.match(/^ +if: (.+)$/m)?.[1];
    if (!expression) throw new Error("Missing heartbeat condition");
    const allowed = new Function("success", "github", "steps", "return (" + expression + ")");
    for (const ref of ["refs/heads/main", "refs/heads/other"]) {
      for (const success of [true, false]) {
        for (const [full, partial] of [["success", "skipped"], ["skipped", "success"], ["skipped", "skipped"], ["failure", "skipped"], ["skipped", "failure"]]) {
          expect(allowed(() => success, { ref }, { refresh_data: { outcome: full }, image_refresh: { outcome: partial } }))
            .toBe(success && ref === "refs/heads/main" && [full, partial].includes("success"));
        }
      }
    }
    expect(primary.split("\n      - name:").at(-1)).toContain(heartbeat);
    expect(heartbeat).not.toContain("continue-on-error: true");
  });

  it("does not write even one second before the 14-day boundary", async () => {
    const check = runHeartbeat({ ...due, content: content("2026-10-05T05:00:01Z") });
    await check.result;
    expect(check.fetch).toHaveBeenCalledTimes(1);
    expect(check.fetch).toHaveBeenCalledWith(endpoint + "?ref=automation-heartbeat", expect.objectContaining({ redirect: "error" }));
  });

  it("performs exactly one conditional write on the isolated branch at 14 days", async () => {
    const check = runHeartbeat(due);
    await check.result;
    expect(check.fetch).toHaveBeenCalledTimes(2);
    expect(check.fetch.mock.calls[0][0]).toBe(endpoint + "?ref=automation-heartbeat");
    const [url, options] = check.fetch.mock.calls[1];
    expect(url).toBe(endpoint);
    expect(options).toMatchObject({ method: "PUT", redirect: "error" });
    expect(JSON.parse(String(options.body))).toMatchObject({
      sha, branch: "automation-heartbeat", content: content(new Date(now).toISOString()),
    });
  });

  it("never overwrites unreadable, absent, damaged or future heartbeat data", async () => {
    for (const status of [403, 404, 503]) {
      const check = runHeartbeat(due, status);
      await expect(check.result).rejects.toThrow(String(status));
      expect(check.fetch).toHaveBeenCalledTimes(1);
    }
    for (const invalid of [{ sha: "invalid" }, { encoding: "utf8" }, { content: "invalid" },
      { content: content("invalid") }, { content: content("2020") }, { content: content("2026-10-20T05:00:00Z") }]) {
      const check = runHeartbeat({ ...due, ...invalid });
      await expect(check.result).rejects.toThrow(/Invalid isolated heartbeat/);
      expect(check.fetch).toHaveBeenCalledTimes(1);
    }
  });

  it("propagates a conflicting write without retrying or announcing success", async () => {
    const check = runHeartbeat(due, 200, 409);
    await expect(check.result).rejects.toThrow(/409/);
    expect(check.fetch).toHaveBeenCalledTimes(2);
    expect(check.log).not.toHaveBeenCalled();
  });
});
