"use strict";

const { createPrivateKey, sign } = require("node:crypto");
const { createReadStream, createWriteStream } = require("node:fs");
const { readFile, rename, stat } = require("node:fs/promises");
const { join } = require("node:path");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { setTimeout: delay } = require("node:timers/promises");
const pins = require("./pins.cjs");
const { verifyFile } = require("./stage.cjs");

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const PLAY_ROOT = "https://androidpublisher.googleapis.com/androidpublisher/v3";
const PLAY_UPLOAD = "https://androidpublisher.googleapis.com/upload/androidpublisher/v3";
const APPLICATION = "/applications/" + pins.packageName;
const EDITS = "/edits";
const BASELINE = 307;
const RELEASES = PLAY_ROOT + APPLICATION + "/tracks/production/releases";
const GENERATED = PLAY_ROOT + APPLICATION + "/generatedApks/" + pins.versionCode;
const RELEASE_NAME = pins.versionName + " (" + pins.versionCode + ")";
const STATE_PREFIX = "RELEASE_LIFECYCLE_STATE_";
const STATES = new Set([
  "UNSPECIFIED", "DRAFT", "NOT_SENT_FOR_REVIEW", "IN_REVIEW",
  "APPROVED_NOT_PUBLISHED", "NOT_APPROVED", "PUBLISHED",
]);
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

function assertion(secret) {
  const account = JSON.parse(secret || "{}");
  if (account.type !== "service_account" || typeof account.client_email !== "string" ||
      typeof account.private_key !== "string") throw new Error();
  const key = createPrivateKey(account.private_key);
  if (key.asymmetricKeyType !== "rsa") throw new Error();
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: account.client_email, scope: "https://www.googleapis.com/auth/androidpublisher",
    aud: TOKEN_URL, iat: now, exp: now + 300,
  };
  const message = encode({ alg: "RS256", typ: "JWT" }) + "." + encode(claims);
  return message + "." + sign("RSA-SHA256", Buffer.from(message), key).toString("base64url");
}

function productionReleases(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
  const releases = data.releases === undefined ? [] : data.releases;
  if (!Array.isArray(releases)) throw new Error();
  return releases.map((release) => {
    const state = release?.releaseLifecycleState;
    const versions = release?.activeArtifacts?.map(({ versionCode }) => versionCode) ?? [];
    if (release?.track !== "production" || typeof state !== "string" ||
        !state.startsWith(STATE_PREFIX) || !STATES.has(state.slice(STATE_PREFIX.length)) ||
        !versions.every((version) => Number.isSafeInteger(version) && version > 0)) throw new Error();
    return { state: state.slice(STATE_PREFIX.length), versions };
  });
}

async function request(stage, url, options = {}, timeout = 20000) {
  let response;
  try {
    response = await fetch(url, { ...options, redirect: "error", signal: AbortSignal.timeout(timeout) });
  } catch {
    throw new Error(stage + "_request");
  }
  console.log("play_308_" + stage + "_http=" + response.status);
  return response;
}

async function checkedJson(stage, response, expected = 200) {
  if (response.status !== expected) {
    const failure = await response.json().catch(() => null);
    const status = failure?.error?.status;
    const reason = failure?.error?.details?.find?.((item) => item?.reason === "CHANGES_ALREADY_IN_REVIEW")?.reason;
    const safeStatuses = ["ABORTED", "FAILED_PRECONDITION", "INVALID_ARGUMENT",
      "NOT_FOUND", "PERMISSION_DENIED", "RESOURCE_EXHAUSTED", "UNAUTHENTICATED", "UNAVAILABLE"];
    if (safeStatuses.includes(status)) console.log("play_308_" + stage + "_status=" + status);
    if (reason === "CHANGES_ALREADY_IN_REVIEW") console.log("play_308_existing_review=true");
    throw new Error(stage + "_http");
  }
  try {
    return await response.json();
  } catch {
    throw new Error(stage + "_json");
  }
}

async function auth(secret) {
  let signed;
  try {
    signed = assertion(secret);
  } catch {
    throw new Error("credential");
  }
  const response = await request("token", TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: signed,
    }),
  });
  const { access_token: token } = await checkedJson("token", response);
  if (typeof token !== "string" || !token) throw new Error("token_body");
  return { Authorization: "Bearer " + token };
}

async function readProduction(headers) {
  const response = await request("production_releases", RELEASES, { headers });
  const data = await checkedJson("production_releases", response);
  let releases;
  try {
    releases = productionReleases(data);
  } catch {
    throw new Error("production_releases_schema");
  }
  console.log("play_308_production_release_count=" + releases.length);
  for (const { state, versions } of releases) {
    console.log("play_production_release=" + state + " version_codes=" + versions.join(","));
  }
  return releases;
}

async function preflight(headers) {
  await readProduction(headers);
  const generated = await request("generated_apks", GENERATED, { headers });
  await generated.body?.cancel();
  if (generated.status !== 200 && generated.status !== 404) throw new Error("generated_apks_http");
}

function isPublishedBaseline(releases) {
  return releases.length === 1 && releases[0].state === "PUBLISHED" &&
    releases[0].versions.length === 1 && releases[0].versions[0] === BASELINE;
}

function isSingleTrackRelease(track, versionCode) {
  const release = track?.releases?.[0];
  return track?.track === "production" && track?.releases?.length === 1 &&
    release?.status === "completed" && release.versionCodes?.length === 1 &&
    release.versionCodes[0] === String(versionCode);
}

async function editJson(stage, url, headers, method = "GET", value) {
  const options = { method, headers };
  if (value !== undefined) {
    options.headers = { ...headers, "Content-Type": "application/json" };
    options.body = JSON.stringify(value);
  }
  return checkedJson(stage, await request(stage, url, options));
}

async function publish(headers, directory) {
  const aab = join(directory, "tribe-308.aab");
  const notesPath = join(directory, "whats-new-en-US.txt");
  try {
    await verifyFile(aab, pins.aabSha256, pins.aabBytes, pins.aabBytes);
    await verifyFile(notesPath, pins.notesSha256, 2048);
  } catch {
    throw new Error("payload_reverification");
  }
  const notes = (await readFile(notesPath, "utf8")).trim();
  if (notes.length < 1 || notes.length > 500) throw new Error("release_notes_length");
  if (!isPublishedBaseline(await readProduction(headers))) throw new Error("unexpected_production_release");
  const generated = await request("before_generated_apks", GENERATED, { headers });
  await generated.body?.cancel();
  if (generated.status !== 404) throw new Error("version_already_present_or_status_unknown");

  const editPrefix = PLAY_ROOT + APPLICATION + EDITS;
  const insertion = await editJson("edit_insert", editPrefix, headers, "POST", {});
  const id = insertion.id;
  if (typeof id !== "string" || !/^[a-z0-9_-]{1,80}$/i.test(id)) throw new Error("edit_id");
  const edit = editPrefix + "/" + id;
  const track = edit + "/tracks/production";

  // A timeout/5xx during commit is ambiguous. Do not retry or alter that edit.
  let shouldDiscard = true;
  try {
    const before = await editJson("edit_production_before", track, headers);
    if (!isSingleTrackRelease(before, BASELINE)) throw new Error("unexpected_edit_production_track");

    const uploadUrl = PLAY_UPLOAD + APPLICATION + EDITS + "/" + id + "/bundles?uploadType=media";
    const response = await request("bundle_upload", uploadUrl, {
      method: "POST",
      headers: {
        ...headers,
        "Content-Type": "application/octet-stream",
        "Content-Length": String(pins.aabBytes),
      },
      body: createReadStream(aab),
      duplex: "half",
    }, 240000);
    const upload = await checkedJson("bundle_upload", response);
    if (upload.versionCode !== pins.versionCode || upload.sha256?.toLowerCase() !== pins.aabSha256) {
      throw new Error("uploaded_bundle_pin");
    }
    console.log("play_308_uploaded_aab_sha256=" + pins.aabSha256);

    const target = { track: "production", releases: [{
      name: RELEASE_NAME, versionCodes: [String(pins.versionCode)], status: "completed",
      releaseNotes: [{ language: "en-US", text: notes }],
    }] };
    const updated = await editJson("edit_production_updated", track, headers, "PUT", target);
    if (!isSingleTrackRelease(updated, pins.versionCode)) throw new Error("updated_production_mismatch");
    const validated = await editJson("edit_validate", edit + ":validate", headers, "POST");
    if (validated.id !== id) throw new Error("validated_edit_mismatch");

    shouldDiscard = false;
    const commit = await request("edit_commit",
      edit + ":commit?changesNotSentForReview=false&changesInReviewBehavior=ERROR_IF_IN_REVIEW",
      { method: "POST", headers }, 90000);
    shouldDiscard = commit.status >= 400 && commit.status < 500 &&
      ![408, 409, 429].includes(commit.status);
    if (commit.status === 200) console.log("play_308_production_edit_committed=true");
    await checkedJson("edit_commit", commit);
  } finally {
    if (shouldDiscard) {
      await request("edit_discard", edit, { method: "DELETE", headers })
        .then((response) => response.body?.cancel(), () => {});
    }
  }
  await readProduction(headers);
}

function findUniversal(metadata) {
  if (!Array.isArray(metadata?.generatedApks)) throw new Error("generated_schema");
  const selected = metadata.generatedApks.filter((group) =>
    group?.certificateSha256Hash?.replaceAll(":", "").toLowerCase() === pins.playSigner);
  if (selected.length > 1) throw new Error("play_signing_group_ambiguous");
  const downloadId = selected[0]?.generatedUniversalApk?.downloadId;
  if (downloadId === undefined) return null;
  if (typeof downloadId !== "string" || !/^[\x21-\x7e]{1,1024}$/.test(downloadId)) {
    throw new Error("invalid_play_download_id");
  }
  return downloadId;
}

async function retrieve(headers, directory) {
  for (let attempt = 0; attempt < 24; ++attempt) {
    const generated = await request("generated_apks", GENERATED, { headers });
    if ([404, 409, 429, 500, 502, 503, 504].includes(generated.status)) {
      await generated.body?.cancel();
    } else {
      const id = findUniversal(await checkedJson("generated_apks", generated));
      if (id) {
        const media = await request("generated_media", GENERATED + "/downloads/" +
          encodeURIComponent(id) + ":download?alt=media",
        { headers: { ...headers, "Accept-Encoding": "identity" } }, 180000);
        if (media.status !== 200 || !media.body) {
          await media.body?.cancel();
          throw new Error("generated_media_http");
        }
        const temporary = join(directory, "tribe-play-308.part");
        await pipeline(Readable.fromWeb(media.body), createWriteStream(temporary, { flags: "wx", mode: 0o600 }));
        const { size } = await stat(temporary);
        const length = media.headers.get("content-length");
        if (size === 0 || (length !== null && String(size) !== length)) throw new Error("generated_media_length");
        await rename(temporary, join(directory, "tribe-play-308.apk"));
        console.log("play_308_generated_media_bytes=" + size);
        return;
      }
    }
    if (attempt < 23) await delay(15000);
  }
  throw new Error("play_universal_apk_not_yet_available");
}

async function main() {
  const secret = process.env.PLAY_STORE_SERVICE_ACCOUNT_JSON;
  delete process.env.PLAY_STORE_SERVICE_ACCOUNT_JSON;
  process.umask(0o077);
  const [, , mode, directory] = process.argv;
  if (!["preflight", "publish", "retrieve"].includes(mode)) throw new Error("mode");
  const headers = await auth(secret);
  if (mode === "preflight") await preflight(headers);
  if (mode === "publish") await publish(headers, directory);
  if (mode === "retrieve") {
    await readProduction(headers);
    await retrieve(headers, directory);
  }
}

if (require.main === module) {
  main().catch((error) => {
    const stage = error instanceof Error && /^[a-z0-9_]{1,80}$/.test(error.message) ?
      error.message : "unexpected";
    console.log("play_308_failed_stage=" + stage);
    process.exitCode = 1;
  });
}

module.exports = { productionReleases, isPublishedBaseline, isSingleTrackRelease, findUniversal };
