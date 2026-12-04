import { createPrivateKey, sign } from 'node:crypto';

const appId = '6667112050';
const bundle = 'com.bithyve.tribe';
const numbers = ['307', '308', '309'];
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
    const result = await get('profiles', `/v1/bundleIds/${id(ids[0].id)}/profiles?fields[profiles]=profileType,profileState,expirationDate` +
      '&limit=200', true);
    if (!result) return;
    if (!Array.isArray(result.data) || result.links?.next) throw new Error();
    const store = result.data.filter(row => row.type === 'profiles' && row.attributes?.profileType === 'IOS_APP_STORE');
    const unexpired = store.filter(row => Date.parse(row.attributes.expirationDate) > Date.now());
    console.log(`ios_tribe_portal_app_store_profiles=${store.length}`);
    console.log(`ios_tribe_portal_unexpired_profiles=${unexpired.length}`);
    console.log(`ios_tribe_portal_active_unexpired_profiles=${unexpired.filter(row => row.attributes.profileState === 'ACTIVE').length}`);
  }
  await Promise.all([builds(), profiles()]);
}

audit().catch(() => {
  console.log('ios_309_readonly_failed=true');
  process.exitCode = 1;
});
