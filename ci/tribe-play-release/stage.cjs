"use strict";

const { createHash } = require("node:crypto");
const { createReadStream, createWriteStream } = require("node:fs");
const { join } = require("node:path");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const pins = require("./pins.cjs");

const RAW = "https://raw.githubusercontent.com/bithyve/bitcoin-tribe-envs/" +
  pins.envCommit + "/qa/release-308/";

async function verifyFile(file, expected, maxBytes, exactBytes) {
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of createReadStream(file)) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new Error();
    hash.update(chunk);
  }
  if ((exactBytes && size !== exactBytes) || hash.digest("hex") !== expected) throw new Error();
}

async function fetchFile(directory, name, token, maxBytes) {
  const response = await fetch(RAW + name, {
    headers: { Authorization: "Bearer " + token },
    redirect: "error",
    signal: AbortSignal.timeout(120000),
  });
  console.log("play_308_private_" + (name.endsWith(".aab") ? "aab" : "notes") + "_http=" + response.status);
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    throw new Error();
  }
  const destination = join(directory, name);
  let size = 0;
  const limit = new Transform({
    transform(chunk, _, callback) {
      size += chunk.byteLength;
      if (size > maxBytes) callback(new Error());
      else callback(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(response.body), limit, createWriteStream(destination, { flags: "wx", mode: 0o600 }));
  return destination;
}

async function main() {
  const token = process.env.TRIBE_ENV_REPO_TOKEN;
  delete process.env.TRIBE_ENV_REPO_TOKEN;
  process.umask(0o077);
  if (!token || /\s/.test(token)) throw new Error();
  const directory = process.argv[2];
  const aab = await fetchFile(directory, "tribe-308.aab", token, pins.aabBytes);
  await verifyFile(aab, pins.aabSha256, pins.aabBytes, pins.aabBytes);
  const notes = await fetchFile(directory, "whats-new-en-US.txt", token, 2048);
  await verifyFile(notes, pins.notesSha256, 2048);
  console.log("play_308_pinned_aab_sha256=" + pins.aabSha256);
  console.log("play_308_pinned_aab_bytes=" + pins.aabBytes);
  console.log("play_308_pinned_notes_sha256=" + pins.notesSha256);
}

if (require.main === module) {
  main().catch(() => {
    console.log("play_308_failed_stage=private_payload");
    process.exitCode = 1;
  });
}

module.exports = { verifyFile };
