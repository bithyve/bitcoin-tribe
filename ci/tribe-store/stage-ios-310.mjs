import { createPrivateKey, sign } from 'node:crypto';

const appId = '6667112050';
const bundle = 'com.bithyve.tribe';
const appPath = `/v1/apps/${appId}`;
const activeStates = 'READY_FOR_REVIEW,WAITING_FOR_REVIEW,IN_REVIEW,UNRESOLVED_ISSUES,CANCELING,COMPLETING';
const buildFields = 'version,processingState,expired,buildAudienceType,usesNonExemptEncryption';
const require = condition => { if (!condition) throw new Error(); };
const safeId = value => {
  require(typeof value === 'string' && /^[a-zA-Z0-9-]{1,90}$/.test(value));
  return value;
};
const list = (doc, type) => {
  require(Array.isArray(doc?.data) && !doc.links?.next && doc.data.every(row => row.type === type));
  return doc.data;
};
const exactlyOne = rows => {
  require(rows.length === 1);
  return rows[0];
};
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const safeEncryption = value => value === true || value === false ? value : null;
let phase = 'credential';

async function stage() {
  const kid = process.env.FASTLANE_APP_STORE_CONNECT_API_KEY_ID;
  const issuer = process.env.APP_STORE_CONNECT_ISSUER_ID;
  const pem = Buffer.from(process.env.APP_STORE_CONNECT_API_KEY ?? '', 'base64');
  delete process.env.APP_STORE_CONNECT_API_KEY;
  let key;
  try {
    key = createPrivateKey(pem);
  } finally {
    pem.fill(0);
  }
  require(kid && issuer && key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails.namedCurve === 'prime256v1');
  async function request(label, path, patch = null) {
    const method = patch ? 'PATCH' : 'GET';
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: issuer, aud: 'appstoreconnect-v1', iat: now, exp: now + 120 };
    if (!patch) claims.scope = [`GET ${path}`];
    const jwt = `${encode({ alg: 'ES256', kid, typ: 'JWT' })}.${encode(claims)}`;
    const signature = sign('sha256', Buffer.from(jwt), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
    const response = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${jwt}.${signature}`, ...(patch ? { 'Content-Type': 'application/json' } : {}) },
      ...(patch ? { body: JSON.stringify(patch) } : {}),
    });
    console.log(`ios_310_stage_http stage=${label} status=${response.status}`);
    if (response.status === (patch ? 204 : 200)) return patch ? null : response.json();
    const error = await response.json().catch(() => null);
    const codes = (Array.isArray(error?.errors) ? error.errors : []).map(row => row.code)
      .filter(code => typeof code === 'string' && /^[A-Z_][A-Z0-9_.-]{1,80}$/.test(code));
    console.log(`ios_310_stage_error stage=${label} codes=${codes.slice(0, 5).join(',') || 'none'}`);
    throw new Error();
  }

  phase = 'app_identity';
  const app = (await request('app', `${appPath}?fields[apps]=bundleId`)).data;
  require(app?.type === 'apps' && app.id === appId && app.attributes?.bundleId === bundle);
  async function versions() {
    const rows = list(await request('versions', `${appPath}/appStoreVersions?filter[platform]=IOS&filter[versionString]=0.6.4,0.6.5` +
      '&fields[appStoreVersions]=platform,versionString,appVersionState,releaseType&limit=4'), 'appStoreVersions');
    const select = version => exactlyOne(rows.filter(row => row.attributes?.platform === 'IOS' && row.attributes.versionString === version));
    const live = select('0.6.4');
    const draft = select('0.6.5');
    require(rows.length === 2 && live.attributes.appVersionState === 'READY_FOR_DISTRIBUTION' &&
      draft.attributes.appVersionState === 'READY_FOR_REVIEW' && draft.attributes.releaseType === 'AFTER_APPROVAL');
    return { live, draft };
  }
  async function linked(version, label) {
    const row = (await request(label, `/v1/appStoreVersions/${safeId(version.id)}/build?fields[builds]=${buildFields}`)).data;
    require(row?.type === 'builds' && row.attributes?.processingState === 'VALID');
    return row;
  }
  async function review(version) {
    const items = list(await request('review_inventory', `${appPath}/reviewSubmissions?filter[platform]=IOS&filter[state]=${activeStates}` +
      '&fields[reviewSubmissions]=platform,state,submittedDate,app,appStoreVersionForReview&include=app,appStoreVersionForReview' +
      '&fields[appStoreVersions]=versionString&fields[apps]=bundleId&limit=20'), 'reviewSubmissions');
    const shell = exactlyOne(items);
    require(shell.attributes?.platform === 'IOS' && shell.attributes.state === 'READY_FOR_REVIEW' &&
      shell.attributes.submittedDate == null && shell.relationships?.app?.data?.id === appId &&
      shell.relationships?.appStoreVersionForReview?.data?.id === version.id);
    const row = exactlyOne(list(await request('review_items', `/v1/reviewSubmissions/${safeId(shell.id)}/items` +
      '?fields[reviewSubmissionItems]=state,appStoreVersion&include=appStoreVersion' +
      '&fields[appStoreVersions]=platform,versionString,appVersionState,releaseType&limit=20'), 'reviewSubmissionItems'));
    require(row.attributes?.state === 'READY_FOR_REVIEW' && row.relationships?.appStoreVersion?.data?.id === version.id);
    return { shell: shell.id, item: row.id };
  }
  async function candidate() {
    const rows = list(await request('build_310', `/v1/builds?filter[app]=${appId}&filter[version]=310` +
      '&filter[preReleaseVersion.version]=0.6.5&filter[preReleaseVersion.platform]=IOS' +
      `&fields[builds]=${buildFields}&limit=3`), 'builds');
    const result = exactlyOne(rows);
    require(result.attributes?.version === '310' && result.attributes.processingState === 'VALID' &&
      result.attributes.expired === false && result.attributes.buildAudienceType === 'APP_STORE_ELIGIBLE');
    return result;
  }
  async function franceExcluded() {
    const availability = (await request('availability', `${appPath}/appAvailabilityV2?fields[appAvailabilities]=availableInNewTerritories`)).data;
    require(availability?.type === 'appAvailabilities');
    const locations = list(await request('territories', `/v2/appAvailabilities/${safeId(availability.id)}/territoryAvailabilities` +
      '?fields[territoryAvailabilities]=available,territory&include=territory&fields[territories]=currency&limit=200'), 'territoryAvailabilities');
    require(locations.length >= 170);
    const france = exactlyOne(locations.filter(territory => territory.relationships?.territory?.data?.id === 'FRA'));
    require(france.attributes?.available === false);
  }
  async function noDeclaration(build) {
    const relation = await request('build_encryption_declaration',
      `/v1/builds/${safeId(build.id)}/appEncryptionDeclaration?fields[appEncryptionDeclarations]=appEncryptionDeclarationState`);
    require(relation.data == null);
  }
  phase = 'before';
  const before = await versions();
  await franceExcluded();
  const [liveBuild, draftBuild, pending, fresh] = await Promise.all([
    linked(before.live, 'public_build'), linked(before.draft, 'draft_build'), review(before.draft), candidate(),
  ]);
  require(liveBuild.attributes.version === '307');
  const alreadySelected = draftBuild.id === fresh.id;
  require(alreadySelected ? draftBuild.attributes.version === '310' : draftBuild.attributes.version === '309');
  require(fresh.attributes.usesNonExemptEncryption == null);
  await noDeclaration(fresh);
  const originalEncryption = safeEncryption(fresh.attributes.usesNonExemptEncryption);
  console.log(`ios_310_stage_preflight=true valid=true after_approval=true prior_build=${draftBuild.attributes.version} submitted=false`);

  phase = 'one_build_relationship_patch';
  if (!alreadySelected) {
    await request('attach_only', `/v1/appStoreVersions/${safeId(before.draft.id)}/relationships/build`,
      { data: { type: 'builds', id: safeId(fresh.id) } });
  }
  phase = 'after';
  const after = await versions();
  require(after.live.id === before.live.id && after.draft.id === before.draft.id &&
    JSON.stringify(after.live.attributes) === JSON.stringify(before.live.attributes) &&
    JSON.stringify(after.draft.attributes) === JSON.stringify(before.draft.attributes));
  const [publicAfter, draftAfter, reviewAfter] = await Promise.all([
    linked(after.live, 'public_build_readback'), linked(after.draft, 'draft_build_readback'), review(after.draft),
  ]);
  require(publicAfter.id === liveBuild.id && draftAfter.id === fresh.id && draftAfter.attributes.version === '310' &&
    safeEncryption(draftAfter.attributes.usesNonExemptEncryption) === originalEncryption &&
    reviewAfter.shell === pending.shell && reviewAfter.item === pending.item);
  await franceExcluded();
  await noDeclaration(draftAfter);
  const beta = (await request('build_beta_compliance_readback', `/v1/builds/${safeId(draftAfter.id)}/buildBetaDetail?fields[buildBetaDetails]=internalBuildState,externalBuildState`)).data;
  const missing = beta?.type === 'buildBetaDetails' && beta.attributes?.internalBuildState === 'MISSING_EXPORT_COMPLIANCE' &&
    beta.attributes?.externalBuildState === 'MISSING_EXPORT_COMPLIANCE';
  require(missing);
  console.log(`ios_310_stage_result=ready_for_review submitted=false previous_public=307 exact_build=310 existing_draft=true release_mode=AFTER_APPROVAL france=false encryption_flag=${originalEncryption} missing_compliance=${missing}`);
}

stage().catch(() => {
  console.log(`ios_310_stage_failed_phase=${phase}`);
  process.exitCode = 1;
});
