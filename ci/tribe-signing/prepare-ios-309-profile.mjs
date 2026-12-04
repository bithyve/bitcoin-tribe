import { execFileSync } from 'node:child_process';
import { createHash, createPrivateKey, sign, X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const bundle = 'com.bithyve.tribe';
const appId = '6667112050';
const localCert = '8e9e26035bbeed9be8cc6cf94aff6e129035323a';
const profileName = 'Tribe App Store Build 309';
const recipient = new URL('./recipient-309.pem', import.meta.url);
const recipientHash = 'c78390130a28f30f19dd00efbf08ed72c2ba959a1c58a7eee6cae224f3c613ff';
const fields = 'name,profileType,profileState,expirationDate,profileContent';
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const hex = (algorithm, bytes) => createHash(algorithm).update(bytes).digest('hex');
const require = condition => { if (!condition) throw new Error(); };
const safeId = value => {
  require(typeof value === 'string' && /^[A-Za-z0-9-]{1,80}$/.test(value));
  return value;
};
const list = doc => {
  require(Array.isArray(doc.data) && !doc.links?.next);
  return doc.data;
};

const readPlist = [
  'import datetime, hashlib, json, plistlib, sys',
  'p = plistlib.loads(sys.stdin.buffer.read())',
  'e = p.get("Entitlements", {})',
  'team = sys.argv[1]',
  'assert team in p.get("TeamIdentifier", [])',
  'assert e.get("application-identifier") in {prefix + ".com.bithyve.tribe" for prefix in p["ApplicationIdentifierPrefix"]}',
  'assert not (e.get("get-task-allow") or p.get("ProvisionedDevices") or p.get("ProvisionsAllDevices"))',
  'assert p["ExpirationDate"].replace(tzinfo=datetime.timezone.utc) > datetime.datetime.now(datetime.timezone.utc)',
  'print(json.dumps({"certificate_hashes": [hashlib.sha1(c).hexdigest() for c in p["DeveloperCertificates"]], "push": e.get("aps-environment") == "production", "associated_domains": "com.apple.developer.associated-domains" in e}))',
].join('\n');

async function prepare() {
  process.umask(0o077);
  require(hex('sha256', readFileSync(recipient)) === recipientHash);
  const kid = process.env.FASTLANE_APP_STORE_CONNECT_API_KEY_ID;
  const issuer = process.env.APP_STORE_CONNECT_ISSUER_ID;
  const team = process.env.APPLE_TEAM_ID;
  const keyBytes = Buffer.from(process.env.APP_STORE_CONNECT_API_KEY ?? '', 'base64');
  delete process.env.APP_STORE_CONNECT_API_KEY;
  let key;
  try {
    key = createPrivateKey(keyBytes);
  } finally {
    keyBytes.fill(0);
  }
  require(kid && issuer && team && key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails.namedCurve === 'prime256v1');
  async function request(stage, path, body) {
    const method = body ? 'POST' : 'GET';
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: issuer, aud: 'appstoreconnect-v1', iat: now, exp: now + 120 };
    if (method === 'GET') claims.scope = [`GET ${path}`];
    const jwt = `${encode({ alg: 'ES256', kid, typ: 'JWT' })}.${encode(claims)}`;
    const signature = sign('sha256', Buffer.from(jwt), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
    const response = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(18000),
      headers: { Authorization: `Bearer ${jwt}.${signature}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    console.log(`ios_profile_http stage=${stage} status=${response.status}`);
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      const codes = (Array.isArray(error?.errors) ? error.errors : []).map(row => row.code)
        .filter(code => typeof code === 'string' && /^[A-Z_][A-Z0-9_.-]{1,80}$/.test(code));
      console.log(`ios_profile_error_codes stage=${stage} codes=${codes.slice(0, 5).join(',') || 'none'}`);
      throw new Error();
    }
    require(!body || response.status === 201);
    return response.json();
  }
  const root = mkdtempSync(join(process.env.RUNNER_TEMP, 'tribe-309-apple-profile.'));
  try {
    const app = (await request('app', `/v1/apps/${appId}?fields[apps]=bundleId`)).data;
    require(app?.id === appId && app.attributes?.bundleId === bundle);
    const [bundles, certificates] = await Promise.all([
      request('bundle', `/v1/bundleIds?filter[identifier]=${bundle}&fields[bundleIds]=identifier&limit=10`),
      request('certs', '/v1/certificates?filter[certificateType]=DISTRIBUTION&fields[certificates]=certificateType,expirationDate,certificateContent&limit=200'),
    ]);
    const bundleRows = list(bundles).filter(row => row.type === 'bundleIds' && row.attributes?.identifier === bundle);
    const certRows = list(certificates).filter(row => row.type === 'certificates' && row.attributes?.certificateType === 'DISTRIBUTION' &&
      Date.parse(row.attributes.expirationDate) > Date.now() && typeof row.attributes.certificateContent === 'string' &&
      new X509Certificate(Buffer.from(row.attributes.certificateContent, 'base64')).fingerprint.replaceAll(':', '').toLowerCase() === localCert);
    require(bundleRows.length === 1 && certRows.length === 1);
    const bundleId = safeId(bundleRows[0].id);
    const certId = safeId(certRows[0].id);
    const profilePath = `/v1/bundleIds/${bundleId}/profiles?fields[profiles]=${fields}&limit=200`;
    const profiles = list(await request('exact_profiles', profilePath)).filter(row => row.attributes?.profileType === 'IOS_APP_STORE');
    require(profiles.length <= 20);

    const isActive = row => row.attributes?.profileState === 'ACTIVE' && Date.parse(row.attributes.expirationDate) > Date.now();
    const active = profiles.filter(isActive);
    const tmp = join(root, 'profile.mobileprovision');
    const inspect = row => {
      const content = row.attributes.profileContent;
      require(typeof content === 'string' && content.length > 0 && content.length <= 2_000_000);
      const bytes = Buffer.from(content, 'base64');
      writeFileSync(tmp, bytes);
      let plist;
      try {
        plist = execFileSync('/usr/bin/security', ['cms', '-D', '-i', tmp], { maxBuffer: 2_000_000, stdio: ['ignore', 'pipe', 'ignore'] });
      } catch (_) {
        console.log('ios_profile_validation_failed_stage=cms');
        throw new Error();
      }
      let decoded;
      try {
        decoded = JSON.parse(execFileSync('python3', ['-c', readPlist, team], {
          input: plist, maxBuffer: 16_384, stdio: ['pipe', 'pipe', 'ignore'],
        }));
      } catch (_) {
        console.log('ios_profile_validation_failed_stage=plist');
        throw new Error();
      }
      return { row, bytes, match: decoded.certificate_hashes.length === 1 && decoded.certificate_hashes[0] === localCert,
        pinnedEntitlements: decoded.push && decoded.associated_domains };
    };
    const matches = active.map(inspect).filter(result => result.match);
    console.log(`ios_profile_existing_active_count=${active.length} matching_local_identity=${matches.length}`);
    require(matches.length <= 1);
    let verified;
    if (matches.length === 1) {
      [verified] = matches;
      require(verified.pinnedEntitlements);
      console.log('ios_profile_source=existing');
    } else {
      require(!profiles.some(row => row.attributes?.name === profileName));
      const post = await request('create_tribe_app_store_profile', '/v1/profiles', { data: {
        type: 'profiles', attributes: { name: profileName, profileType: 'IOS_APP_STORE' },
        relationships: { bundleId: { data: { type: 'bundleIds', id: bundleId } },
          certificates: { data: [{ type: 'certificates', id: certId }] } },
      } });
      require(post.data?.type === 'profiles' && post.data.attributes?.name === profileName);
      const profileId = safeId(post.data.id);
      const readback = list(await request('profile_readback', profilePath)).filter(row => row.id === profileId &&
        row.attributes?.profileType === 'IOS_APP_STORE' && row.attributes.name === profileName && isActive(row));
      require(readback.length === 1);
      verified = inspect(readback[0]);
      require(verified.match && verified.pinnedEntitlements);
      console.log('ios_profile_source=created');
    }
    writeFileSync(tmp, verified.bytes);
    const openssl = join(execFileSync('brew', ['--prefix', 'openssl@3'], { encoding: 'utf8' }).trim(), 'bin/openssl');
    const output = join(process.env.RUNNER_TEMP, 'tribe-309-ios-profile.cms');
    execFileSync(openssl, ['cms', '-encrypt', '-binary', '-aes-256-gcm', '-stream', '-outform', 'DER',
      '-in', tmp, '-out', output, '-recip', recipient.pathname, '-keyopt', 'rsa_padding_mode:oaep', '-keyopt', 'rsa_oaep_md:sha256'],
    { stdio: 'ignore' });
    console.log(`ios_profile_expiration=${new Date(verified.row.attributes.expirationDate).toISOString()}`);
    console.log(`ios_profile_ciphertext_sha256=${hex('sha256', readFileSync(output))}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

prepare().catch(() => {
  console.log('ios_profile_preparation_failed=true');
  process.exitCode = 1;
});
