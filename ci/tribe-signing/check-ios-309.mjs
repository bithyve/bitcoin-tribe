import { createHash, createPrivateKey, sign } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const appId = '6667112050';
const bundle = 'com.bithyve.tribe';
const numbers = ['307', '308', '309'];
const knownLocalDistributionCert = '8e9e26035bbeed9be8cc6cf94aff6e129035323a';
const id = value => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9-]{1,80}$/.test(value)) throw new Error();
  return value;
};
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');

async function audit() {
  const kid = process.env.FASTLANE_APP_STORE_CONNECT_API_KEY_ID;
  const issuer = process.env.APP_STORE_CONNECT_ISSUER_ID;
  const buf = Buffer.from(process.env.APP_STORE_CONNECT_API_KEY ?? '', 'base64');
  delete process.env.APP_STORE_CONNECT_API_KEY;
  let key;
  try {
    key = createPrivateKey(buf);
  } finally {
    buf.fill(0);
  }
  if (!kid || !issuer || key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails.namedCurve !== 'prime256v1') {
    throw new Error();
  }
  async function get(stage, path, optional = false) {
    const now = Math.floor(Date.now() / 1000);
    const scope = path.replace(/&limit=\d+$/, '');
    const jwt = `${encode({ alg: 'ES256', kid, typ: 'JWT' })}.${encode({ iss: issuer, aud: 'appstoreconnect-v1', iat: now, exp: now + 120, scope: [`GET ${scope}`] })}`;
    const signature = sign('sha256', Buffer.from(jwt), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
    const response = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
      method: 'GET', redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: { Authorization: `Bearer ${jwt}.${signature}` },
    });
    console.log(`ios_309_http stage=${stage} status=${response.status}`);
    if (optional && !response.ok) return null;
    if (!response.ok) throw new Error();
    return response.json();
  }
  const app = (await get('app', `/v1/apps/${appId}?fields[apps]=bundleId`)).data;
  if (app?.id !== appId || app.attributes?.bundleId !== bundle) throw new Error();
  async function builds() {
    const result = await get('builds', `/v1/builds?filter[app]=${appId}&filter[version]=${numbers.join(',')}` +
      '&include=preReleaseVersion&fields[preReleaseVersions]=version,platform&fields[builds]=version,processingState,preReleaseVersion&limit=20');
    if (!Array.isArray(result.data) || result.links?.next) throw new Error();
    const linked = new Map((result.included ?? []).filter(row => row.type === 'preReleaseVersions').map(row => [row.id, row.attributes]));
    for (const code of numbers) {
      const rows = result.data.filter(row => row.type === 'builds' && row.attributes?.version === code);
      const ios = rows.filter(row => linked.get(row.relationships?.preReleaseVersion?.data?.id)?.platform === 'IOS');
      const trains = ios.map(row => linked.get(row.relationships.preReleaseVersion.data.id)?.version)
        .filter(version => version === '0.6.4' || version === '0.6.5');
      console.log(`ios_build_number=${code} app_matches=${rows.length} ios_matches=${ios.length} known_trains=${trains.join(',') || 'none'}`);
    }
  }
  async function profiles() {
    const results = await get('bundle_id', `/v1/bundleIds?filter[identifier]=${bundle}&fields[bundleIds]=identifier&limit=10`, true);
    if (!results) return;
    if (!Array.isArray(results.data) || results.links?.next) throw new Error();
    const ids = results.data.filter(row => row.type === 'bundleIds' && row.attributes?.identifier === bundle);
    if (ids.length !== 1) throw new Error();
    const result = await get('profiles', `/v1/bundleIds/${id(ids[0].id)}/profiles?fields[profiles]=name,profileType,profileState,expirationDate` +
      '&limit=200', true);
    if (!result) return;
    if (!Array.isArray(result.data) || result.links?.next) throw new Error();
    const store = result.data.filter(row => row.type === 'profiles' && row.attributes?.profileType === 'IOS_APP_STORE');
    const unexpired = store.filter(row => Date.parse(row.attributes.expirationDate) > Date.now());
    console.log(`ios_tribe_portal_app_store_profiles=${store.length}`);
    console.log(`ios_tribe_portal_unexpired_profiles=${unexpired.length}`);
    const active = unexpired.filter(row => row.attributes.profileState === 'ACTIVE');
    console.log(`ios_tribe_portal_active_unexpired_profiles=${active.length}`);
    if (active.length !== 1) return;
    const profile = active[0];
    console.log(`ios_tribe_active_profile_named_for_match=${profile.attributes.name === `match AppStore ${bundle}`}`);
    console.log(`ios_tribe_active_profile_expiration=${new Date(profile.attributes.expirationDate).toISOString()}`);
    const resultWithContent = await get('profile_certificate', `/v1/profiles/${id(profile.id)}` +
      '?fields[profiles]=profileContent', true);
    const content = resultWithContent?.data?.attributes?.profileContent;
    if (resultWithContent?.data?.id !== profile.id || typeof content !== 'string' || content.length > 2_000_000) return;
    const plist = execFileSync('openssl', ['cms', '-verify', '-inform', 'DER', '-noverify'], {
      input: Buffer.from(content, 'base64'), maxBuffer: 1_000_000, stdio: ['pipe', 'pipe', 'ignore'],
    });
    const certificates = execFileSync('python3', ['-c', [
      'import hashlib, json, plistlib, sys',
      'profile = plistlib.load(sys.stdin.buffer)',
      'app_id = profile["Entitlements"]["application-identifier"]',
      'assert app_id.split(".", 1)[1] == "com.bithyve.tribe"',
      'assert not profile["Entitlements"].get("get-task-allow") and not profile.get("ProvisionedDevices")',
      'assert not profile.get("ProvisionsAllDevices")',
      'print(json.dumps([hashlib.sha1(cert).hexdigest() for cert in profile["DeveloperCertificates"]]))',
    ].join('\n')], { input: plist, maxBuffer: 16_384, stdio: ['pipe', 'pipe', 'ignore'] });
    const hashes = JSON.parse(certificates);
    console.log(`ios_tribe_active_profile_embedded_certificate_count=${hashes.length}`);
    console.log(`ios_tribe_active_profile_matches_existing_local_cert=${hashes.filter(hash => hash === knownLocalDistributionCert).length}`);
  }
  async function certificateCapacityEvidence() {
    const list = await get('team_distribution_capacity', '/v1/certificates?filter[certificateType]=DISTRIBUTION,IOS_DISTRIBUTION' +
      '&fields[certificates]=certificateType,expirationDate,activated,certificateContent&limit=200', true);
    if (!list || !Array.isArray(list.data) || list.links?.next) return;
    for (const type of ['DISTRIBUTION', 'IOS_DISTRIBUTION']) {
      const valid = list.data.filter(row => row.attributes?.certificateType === type &&
        Date.parse(row.attributes.expirationDate) > Date.now());
      console.log(`ios_team_unexpired_distribution_certs type=${type} count=${valid.length}`);
      const local = valid.filter(row => typeof row.attributes.certificateContent === 'string' &&
        createHash('sha1').update(Buffer.from(row.attributes.certificateContent, 'base64')).digest('hex') === knownLocalDistributionCert);
      console.log(`ios_team_unexpired_local_distribution_matches type=${type} count=${local.length}`);
    }
  }
  await Promise.all([builds(), profiles(), certificateCapacityEvidence()]);
}

audit().catch(() => {
  console.log('ios_309_readonly_failed=true');
  process.exitCode = 1;
});
