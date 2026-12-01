import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const root = new URL("..", import.meta.url).pathname;

test("self-host scripts use LF line endings and pass bash -n", () => {
  const scripts = [...readdirSync(join(root, "deploy")).filter((name) => name.endsWith(".sh")).map((name) => join(root, "deploy", name)), join(root, "docker/web-tls.sh")];
  for (const file of scripts) {
    assert.equal(readFileSync(file).includes(Buffer.from("\r\n")), false, file);
    execFileSync("bash", ["-n", file]);
  }
});

test("the self-host compose file runs released images and never builds", () => {
  const compose = readFileSync(join(root, "deploy/compose.yaml"), "utf8");
  assert.equal(/^\s+build:/m.test(compose), false);
  assert.match(compose, /image: \$\{NIGHTY_IMAGE_PREFIX:-ghcr\.io\/enssany1\/\}nighty-api:\$\{NIGHTY_VERSION/);
});

test("VERSION is a plain version number", () => {
  assert.match(readFileSync(join(root, "VERSION"), "utf8").trim(), /^\d+\.\d+\.\d+$/);
});
