"use strict";

const { createPrivateKey, sign } = require("node:crypto");

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const PLAY_ROOT = "https://androidpublisher.googleapis.com/androidpublisher/v3";
const APPLICATION = "/applications/com.bithyve.tribe";
const RELEASES = PLAY_ROOT + APPLICATION + "/tracks/production/releases";
const GENERATED = PLAY_ROOT + APPLICATION + "/generatedApks/309";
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
  console.log("play_309_" + stage + "_http=" + response.status);
  return response;
}

async function checkedJson(stage, response, expected = 200) {
  if (response.status !== expected) {
    await response.body?.cancel();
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
  console.log("play_309_production_release_count=" + releases.length);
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

async function main() {
  const secret = process.env.PLAY_STORE_SERVICE_ACCOUNT_JSON;
  delete process.env.PLAY_STORE_SERVICE_ACCOUNT_JSON;
  if (process.argv[2] !== "preflight") throw new Error("mode");
  await preflight(await auth(secret));
}

if (require.main === module) {
  main().catch((error) => {
    const stage = error instanceof Error && /^[a-z0-9_]{1,80}$/.test(error.message) ?
      error.message : "unexpected";
    console.log("play_309_failed_stage=" + stage);
    process.exitCode = 1;
  });
}

module.exports = { productionReleases };
