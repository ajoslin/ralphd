#!/usr/bin/env bun

import { readFileSync } from "node:fs";

function fail(message: string, exitCode = 1): never {
  console.error(JSON.stringify({ ok: false, error: message }));
  process.exit(exitCode);
}

function getFlag(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1) {
    return undefined;
  }
  return args[idx + 1];
}

function removeFlag(args: string[], flag: string): string[] {
  const idx = args.indexOf(flag);
  if (idx === -1) {
    return [...args];
  }
  const next = [...args];
  next.splice(idx, 2);
  return next;
}

function resolvePort(args: string[]): number {
  const raw = getFlag(args, "--port") ?? process.env.OC_PORT ?? "4096";
  const port = Number(raw);
  if (!Number.isInteger(port) || port <= 0) {
    fail(`invalid port: ${raw}`);
  }
  return port;
}

function outputStdout(text: string): void {
  if (text.length === 0) {
    return;
  }
  process.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
}

function runOpencodeCapture(opencodeArgs: string[]): string {
  const proc = Bun.spawnSync({
    cmd: ["opencode", ...opencodeArgs],
    cwd: process.cwd(),
    env: process.env,
    stdout: "pipe",
    stderr: "pipe",
  });

  const stdout = proc.stdout.toString();
  const stderr = proc.stderr.toString();

  if (proc.exitCode !== 0) {
    if (stderr.length > 0) {
      process.stderr.write(stderr);
    }
    process.exit(proc.exitCode);
  }

  return stdout;
}

async function runOpencodeStream(opencodeArgs: string[]): Promise<void> {
  const proc = Bun.spawn({
    cmd: ["opencode", ...opencodeArgs],
    cwd: process.cwd(),
    env: process.env,
    stdout: "inherit",
    stderr: "inherit",
    stdin: "inherit",
  });
  const code = await proc.exited;
  process.exit(code);
}

async function commandServe(args: string[]): Promise<void> {
  const port = resolvePort(args);
  await runOpencodeStream(["serve", "--port", String(port)]);
}

async function commandHealth(args: string[]): Promise<void> {
  const port = resolvePort(args);
  const response = await fetch(`http://127.0.0.1:${port}/health`);
  if (!response.ok) {
    fail(`health check failed with status ${response.status}`);
  }

  const json = await response.json();
  outputStdout(JSON.stringify(json));
}

function commandSession(args: string[]): void {
  if (args.length === 0) {
    fail("missing session subcommand", 2);
  }

  const output = runOpencodeCapture(["session", ...args]);
  outputStdout(output);
}

function commandPrompt(args: string[]): void {
  const promptFile = getFlag(args, "--prompt-file");
  let nextArgs = [...args];

  if (promptFile) {
    const promptText = readFileSync(promptFile, "utf8");
    nextArgs = removeFlag(nextArgs, "--prompt-file");
    nextArgs.push("--prompt", promptText);
  }

  const output = runOpencodeCapture(["prompt", ...nextArgs]);
  outputStdout(output);
}

function commandInject(args: string[]): void {
  const output = runOpencodeCapture(["prompt", ...args, "--no-reply"]);
  outputStdout(output);
}

function commandSlashCommand(args: string[]): void {
  const output = runOpencodeCapture(["command", ...args]);
  outputStdout(output);
}

async function commandEvents(args: string[]): Promise<void> {
  await runOpencodeStream(["events", ...args]);
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (!command) {
    fail("missing command", 2);
  }

  if (command === "serve") {
    await commandServe(args);
    return;
  }

  if (command === "health") {
    await commandHealth(args);
    return;
  }

  if (command === "session") {
    commandSession(args);
    return;
  }

  if (command === "prompt") {
    commandPrompt(args);
    return;
  }

  if (command === "inject") {
    commandInject(args);
    return;
  }

  if (command === "command") {
    commandSlashCommand(args);
    return;
  }

  if (command === "events") {
    await commandEvents(args);
    return;
  }

  fail(`unknown command: ${command}`, 2);
}

await main();
