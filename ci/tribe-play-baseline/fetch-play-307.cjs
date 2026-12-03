"use strict";

const { createPrivateKey, sign } = require("node:crypto");
const { createWriteStream } = require("node:fs");
const { rename, stat, writeFile } = require("node:fs/promises");
const { join } = require("node:path");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const APK_URL = "https://androidpublisher.googleapis.com/androidpublisher/v3" +
  "/applications/com.bithyve.tribe/generatedApks/307";
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

function fingerprint(raw) {
  if (typeof raw !== "string") return null;
  if (/^[a-f0-9]{64}$/i.test(raw) || /^(?:[a-f0-9]{2}:){31}[a-f0-9]{2}$/i.test(raw)) {
    return raw.replaceAll(":", "").toLowerCase();
  }
  return null;
}

function select(data, log) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
  const reported = data.generatedApks === undefined ? [] : data.generatedApks;
  if (!Array.isArray(reported)) throw new Error();
  const groups = reported.map((group) => ({
    certificate: fingerprint(group?.certificateSha256Hash),
    universal: group?.generatedUniversalApk?.downloadId,
  }));
  const fingerprints = [...new Set(groups.map((group) => group.certificate).filter(Boolean))].sort();
  const universals = groups.filter((group) =>
    typeof group.universal === "string" && /^[\x21-\x7e]{1,1024}$/.test(group.universal));
  log(`play_307_signing_groups=${groups.length}`);
  log(`play_307_known_signers=${fingerprints.length}`);
  log(`play_307_universal_groups=${universals.length}`);
  for (const value of fingerprints) log(`play_307_signer_sha256=${value}`);

  if (groups.length !== 1) {
    log(`play_307_selection=${groups.length === 0 ? "no_signer_group" : "multiple_signer_groups"}`);
    return null;
  }
  if (!groups[0].certificate) {
    log("play_307_selection=invalid_signer_fingerprint");
    return null;
  }
  if (universals.length !== 1) {
    log("play_307_selection=no_universal");
    return null;
  }
  log("play_307_selection=unique_signed_universal");
  return universals[0];
}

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
  const message = `${encode({ alg: "RS256", typ: "JWT" })}.${encode(claims)}`;
  return `${message}.${sign("RSA-SHA256", Buffer.from(message), key).toString("base64url")}`;
}

async function retrieve(output, secret, fetchImpl = fetch, log = console.log) {
  let stage = "credential";
  const request = (url, options, timeout = 15000) =>
    fetchImpl(url, { ...options, redirect: "error", signal: AbortSignal.timeout(timeout) });
  try {
    const signed = assertion(secret);
    stage = "token";
    const tokenResponse = await request(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: signed,
      }),
    });
    log(`play_token_http=${tokenResponse.status}`);
    if (tokenResponse.status !== 200) {
      await tokenResponse.body?.cancel();
      return false;
    }
    const { access_token: token } = await tokenResponse.json();
    if (typeof token !== "string" || !token) throw new Error();
    const headers = { Authorization: `Bearer ${token}` };
    stage = "list";
    const metadata = await request(APK_URL, { method: "GET", headers });
    log(`play_307_list_http=${metadata.status}`);
    if (metadata.status !== 200) {
      await metadata.body?.cancel();
      return false;
    }
    const match = select(await metadata.json(), log);
    if (!match) return false;

    stage = "media";
    const media = await request(`${APK_URL}/downloads/${encodeURIComponent(match.universal)}:download?alt=media`,
      { method: "GET", headers: { ...headers, "Accept-Encoding": "identity" } }, 180000);
    log(`play_307_media_http=${media.status}`);
    if (media.status !== 200 || !media.body) {
      await media.body?.cancel();
      return false;
    }
    const temporary = join(output, "tribe-play-307.part");
    await pipeline(Readable.fromWeb(media.body), createWriteStream(temporary, { flags: "wx", mode: 0o600 }));
    const downloaded = (await stat(temporary)).size;
    const length = media.headers.get("content-length");
    if (downloaded === 0 || (length !== null && String(downloaded) !== length)) throw new Error();
    await rename(temporary, join(output, "tribe-play-307.apk"));
    await writeFile(join(output, "play-signer.sha256"), `${match.certificate}\n`, { flag: "wx", mode: 0o600 });
    log(`play_307_media_bytes=${downloaded}`);
    return true;
  } catch {
    log(`play_307_failed_stage=${stage}`);
    return false;
  }
}

if (require.main === module) {
  const secret = process.env.PLAY_STORE_SERVICE_ACCOUNT_JSON;
  delete process.env.PLAY_STORE_SERVICE_ACCOUNT_JSON;
  retrieve(process.argv[2], secret).then((ok) => { process.exitCode = ok ? 0 : 1; });
}
module.exports = { retrieve, select };
