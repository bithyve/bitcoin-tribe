import { createHash, createPrivateKey, sign } from 'node:crypto';

const appId = '6667112050';
const app = `/v1/apps/${appId}`;
const bundle = 'com.bithyve.tribe';
const active = 'READY_FOR_REVIEW,WAITING_FOR_REVIEW,IN_REVIEW,UNRESOLVED_ISSUES,CANCELING,COMPLETING';
const declarationFields = 'appDescription,usesEncryption,exempt,containsProprietaryCryptography,containsThirdPartyCryptography,availableOnFrenchStore,appEncryptionDeclarationState,documentType';
const answers = {
  appDescription: "Bitcoin/RGB wallet. Outside Apple's OS: published XChaCha20-Poly1305 (CFRG draft) and scrypt for backups, CryptoJS AES for local keys, and public Noise/libsodium for P2P messaging. No proprietary crypto.",
  containsThirdPartyCryptography: true,
  containsProprietaryCryptography: false,
  availableOnFrenchStore: false,
};
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const require = (condition, classification) => { if (!condition) throw new Error(classification); };
const id = value => {
  require(typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value), 'id_invalid');
  return value;
};
const only = (rows, error) => {
  require(rows.length === 1, error);
  return rows[0];
};
const safe = value => typeof value === 'boolean' || typeof value === 'number' ||
  (typeof value === 'string' && /^[A-Za-z0-9_+.-]{1,50}$/.test(value)) ? value : null;
const original = value => {
  if (Array.isArray(value)) return value.map(original);
  if (value != null && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, original(value[k])]));
  return value;
};
const stable = value => JSON.stringify(original(value));
const exactList = (doc, type) => {
  require(Array.isArray(doc?.data) && doc.links?.next == null && doc.data.every(row => row.type === type), 'incomplete_list');
  return doc.data;
};
let phase = 'credentials';

async function run(operation) {
  require(['france', 'declaration', 'submit'].includes(operation), 'mode_invalid');
  const kid = process.env.FASTLANE_APP_STORE_CONNECT_API_KEY_ID;
  const issuer = process.env.APP_STORE_CONNECT_ISSUER_ID;
  const pem = Buffer.from(process.env.APP_STORE_CONNECT_API_KEY ?? '', 'base64');
  delete process.env.APP_STORE_CONNECT_API_KEY;
  let key;
  try { key = createPrivateKey(pem); } finally { pem.fill(0); }
  require(kid && issuer && key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails.namedCurve === 'prime256v1', 'credential_invalid');

  async function request(label, path, mutation, expected = 200) {
    const method = mutation?.method ?? 'GET';
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: issuer, aud: 'appstoreconnect-v1', iat: now, exp: now + 120 };
    if (method === 'GET') claims.scope = [`GET ${path}`];
    const jwt = `${encode({ alg: 'ES256', kid, typ: 'JWT' })}.${encode(claims)}`;
    const signature = sign('sha256', Buffer.from(jwt), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
    const response = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${jwt}.${signature}`, ...(mutation ? { 'Content-Type': 'application/json' } : {}) },
      ...(mutation ? { body: JSON.stringify(mutation.body) } : {}),
    });
    console.log(`ios_309_release_http stage=${label} status=${response.status}`);
    if (response.status === expected) return expected === 204 ? null : response.json();
    const error = await response.json().catch(() => null);
    const errors = Array.isArray(error?.errors) ? error.errors : [];
    const codes = errors.map(row => row.code).filter(code => typeof code === 'string' && /^[A-Z_][A-Z0-9_.-]{1,80}$/.test(code));
    const known = [
      ['no_declaration_required', /(?:declaration|documentation) (?:is |are )?not required|no .*?(?:declaration|documentation) .*?required|does not require.*?(?:declaration|documentation)/i],
      ['not_in_preorder', /not (?:currently )?in pre.?order|can only.*?pre.?order/i],
      ['export_compliance_required', /export compliance|encryption declaration|encryption documentation/i],
    ];
    const inputs = errors.flatMap(row => [row.title, row.detail]).filter(note => typeof note === 'string');
    const category = known.find(([, expression]) => inputs.some(note => expression.test(note)))?.[0] ?? 'other';
    const appDescriptionLimit = errors.filter(row => row.source?.pointer === '/data/attributes/appDescription')
      .map(row => /(?:maximum|at most|fewer than|less than|limited to)\s*(\d{2,4})\s*characters/i.exec(row.detail ?? '')?.[1]).find(Boolean);
    if (appDescriptionLimit) console.log(`ios_309_description_character_limit=${appDescriptionLimit}`);
    console.log(`ios_309_release_api_error stage=${label} codes=${codes.slice(0, 8).join(',') || 'none'} classification=${category}`);
    throw new Error('apple_api_rejected');
  }

  const get = (label, path) => request(label, path);
  async function state(expectSubmitted = false) {
    const exact = (await get('app', `${app}?fields[apps]=bundleId`)).data;
    require(exact?.id === appId && exact.type === 'apps' && exact.attributes?.bundleId === bundle, 'wrong_app');
    const versions = exactList(await get('store_versions', `${app}/appStoreVersions?filter[platform]=IOS&filter[versionString]=0.6.4,0.6.5` +
      '&fields[appStoreVersions]=platform,versionString,appVersionState,releaseType&limit=4'), 'appStoreVersions');
    const select = version => only(versions.filter(row => row.attributes?.versionString === version && row.attributes.platform === 'IOS'), 'wrong_version');
    require(versions.length === 2, 'wrong_version_count');
    const draft = select('0.6.5');
    const live = select('0.6.4');
    const inReview = new Set(['WAITING_FOR_REVIEW', 'IN_REVIEW']);
    require(draft.attributes.releaseType === 'AFTER_APPROVAL' && live.attributes.appVersionState === 'READY_FOR_DISTRIBUTION', 'unexpected_store_release_state');
    require(expectSubmitted ? inReview.has(draft.attributes.appVersionState) : draft.attributes.appVersionState === 'READY_FOR_REVIEW', 'unexpected_draft_state');
    const [draftBuild, liveBuild, reviews] = await Promise.all([
      get('draft_build', `/v1/appStoreVersions/${id(draft.id)}/build?fields[builds]=version,processingState,expired,buildAudienceType,usesNonExemptEncryption`),
      get('public_build', `/v1/appStoreVersions/${id(live.id)}/build?fields[builds]=version,processingState`),
      get('review_draft', `${app}/reviewSubmissions?filter[platform]=IOS&filter[state]=${active}` +
        '&fields[reviewSubmissions]=platform,state,submittedDate,app,appStoreVersionForReview&include=app,appStoreVersionForReview' +
        '&fields[appStoreVersions]=versionString&fields[apps]=bundleId&limit=20'),
    ]);
    const build = draftBuild.data;
    require(build?.type === 'builds' && build.attributes?.version === '309' && build.attributes.processingState === 'VALID' &&
      build.attributes.expired === false && build.attributes.buildAudienceType === 'APP_STORE_ELIGIBLE', 'unready_build_309');
    require(liveBuild.data?.type === 'builds' && liveBuild.data.attributes?.version === '307', 'public_build_changed');
    const review = only(exactList(reviews, 'reviewSubmissions'), 'review_count');
    require(review.attributes?.platform === 'IOS' && review.relationships?.app?.data?.id === appId &&
      review.relationships?.appStoreVersionForReview?.data?.id === draft.id, 'review_identity');
    require(expectSubmitted ? (inReview.has(review.attributes.state) && review.attributes.submittedDate != null)
      : review.attributes.state === 'READY_FOR_REVIEW' && review.attributes.submittedDate == null, 'review_not_in_expected_state');
    const item = only(exactList(await get('review_item', `/v1/reviewSubmissions/${id(review.id)}/items` +
      '?fields[reviewSubmissionItems]=state,appStoreVersion&include=appStoreVersion' +
      '&fields[appStoreVersions]=platform,versionString,appVersionState,releaseType&limit=20'), 'reviewSubmissionItems'), 'review_item_count');
    require(item.relationships?.appStoreVersion?.data?.id === draft.id, 'review_item_identity');
    console.log(`ios_309_release_draft_state=${safe(draft.attributes.appVersionState)} review_state=${safe(review.attributes.state)} build=309 eligibility=APP_STORE_ELIGIBLE submitted=${expectSubmitted} release=AFTER_APPROVAL`);
    return { draft, build, review, item, liveBuild: liveBuild.data };
  }
  async function availability() {
    const head = (await get('availability', `${app}/appAvailabilityV2?fields[appAvailabilities]=availableInNewTerritories`)).data;
    require(head?.type === 'appAvailabilities', 'availability_not_found');
    const rows = exactList(await get('all_territories', `/v2/appAvailabilities/${id(head.id)}/territoryAvailabilities` +
      '?fields[territoryAvailabilities]=available,releaseDate,preOrderEnabled,preOrderPublishDate,contentStatuses,territory' +
      '&include=territory&fields[territories]=currency&limit=200'), 'territoryAvailabilities');
    const territories = new Map();
    for (const row of rows) {
      const code = row.relationships?.territory?.data?.id;
      require(typeof code === 'string' && /^[A-Z]{3}$/.test(code) && !territories.has(code), 'territory_identity');
      require(typeof row.attributes?.available === 'boolean', 'availability_not_boolean');
      territories.set(code, { id: id(row.id), attributes: row.attributes });
    }
    require(territories.size > 100 && territories.has('FRA'), 'territory_list_incomplete');
    return { territories, newTerritories: head.attributes?.availableInNewTerritories, resource: head.id };
  }
  async function declarations() {
    return exactList(await get('declaration_inventory', `/v1/appEncryptionDeclarations?filter[app]=${appId}&fields[appEncryptionDeclarations]=${declarationFields}&limit=20`), 'appEncryptionDeclarations');
  }
  async function link(build) {
    return (await get('build_declaration', `/v1/builds/${id(build.id)}/appEncryptionDeclaration?fields[appEncryptionDeclarations]=${declarationFields}`)).data;
  }
  async function betaStatus(build) {
    const info = (await get('build_compliance_status', `/v1/builds/${id(build.id)}/buildBetaDetail` +
      '?fields[buildBetaDetails]=internalBuildState,externalBuildState')).data;
    require(info?.type === 'buildBetaDetails', 'compliance_status_unknown');
    const states = [info.attributes?.internalBuildState, info.attributes?.externalBuildState];
    require(states.every(value => safe(value) !== null), 'compliance_status_unknown');
    console.log(`ios_309_encryption_build_status internal=${safe(states[0])} external=${safe(states[1])}`);
    return states;
  }
  const match = row => row?.type === 'appEncryptionDeclarations' && Object.entries(answers).every(([k, v]) => row.attributes?.[k] === v);
  const approved = row => match(row) && row.attributes.appEncryptionDeclarationState === 'APPROVED' && row.attributes.usesEncryption === true;
  phase = 'preflight';
  const before = await state();
  const beforeAvailability = await availability();
  const fra = beforeAvailability.territories.get('FRA');
  console.log(`ios_309_release_france_before=${fra.attributes.available} complete_territory_count=${beforeAvailability.territories.size}`);

  if (operation === 'france') {
    phase = 'france_preconditions';
    const visible = await declarations();
    require(visible.length === 0 && await link(before.build) == null, 'declaration_already_exists');
    if (!fra.attributes.available) {
      console.log('ios_309_france_already_removed=true');
      return;
    }
    phase = 'one_france_availability_patch';
    const result = await request('france_only', `/v1/territoryAvailabilities/${fra.id}`, { method: 'PATCH', body: { data: {
      type: 'territoryAvailabilities', id: fra.id, attributes: { available: false },
    } } });
    require(result.data?.id === fra.id && result.data?.attributes?.available === false, 'france_write_not_confirmed');
    phase = 'complete_territory_readback';
    const after = await availability();
    require(after.resource === beforeAvailability.resource && after.newTerritories === beforeAvailability.newTerritories &&
      after.territories.size === beforeAvailability.territories.size && after.territories.get('FRA')?.attributes?.available === false, 'france_readback_incomplete');
    const comparison = [];
    for (const [code, old] of beforeAvailability.territories) {
      if (code === 'FRA') continue;
      require(stable(after.territories.get(code)) === stable(old), 'another_territory_changed');
      comparison.push([code, old]);
    }
    const current = await state();
    require(current.review.id === before.review.id && current.build.id === before.build.id && current.liveBuild.id === before.liveBuild.id, 'draft_changed_during_territory_edit');
    const checksum = createHash('sha256').update(stable(comparison.sort(([a], [b]) => a.localeCompare(b)))).digest('hex');
    console.log(`ios_309_france_only_verified=true france_available=false other_territories_unchanged=${comparison.length} non_france_snapshot_sha256=${checksum}`);
    return;
  }

  require(fra.attributes.available === false, 'france_is_available');
  const linked = await link(before.build);
  if (operation === 'declaration') {
    phase = 'exact_encryption_declaration';
    if (approved(linked)) {
      console.log('ios_309_encryption_readback=approved_already_linked');
      await betaStatus(before.build);
      return;
    }
    require(linked == null, 'different_build_declaration');
    const visible = await declarations();
    let selected;
    if (visible.length === 0) {
      const created = await request('declare_encryption', '/v1/appEncryptionDeclarations', { method: 'POST', body: { data: {
        type: 'appEncryptionDeclarations', attributes: answers,
        relationships: { app: { data: { type: 'apps', id: appId } } },
      } } }, 201);
      require(created.data?.type === 'appEncryptionDeclarations', 'declaration_response_missing');
      id(created.data.id);
      selected = only((await declarations()).filter(row => row.id === created.data.id && match(row)), 'declaration_readback_missing');
    } else {
      selected = only(visible.filter(match), 'declaration_conflict');
      require(visible.length === 1, 'declaration_conflict');
    }
    console.log(`ios_309_encryption_declaration_status=${safe(selected.attributes.appEncryptionDeclarationState)} uses_encryption=${safe(selected.attributes.usesEncryption)} document_type=${safe(selected.attributes.documentType)}`);
    require(approved(selected), 'declaration_not_approved');
    phase = 'link_approved_declaration';
    const relation = { type: 'appEncryptionDeclarations', id: id(selected.id) };
    await request('link_approved_declaration', `/v1/builds/${id(before.build.id)}`, { method: 'PATCH', body: { data: {
      type: 'builds', id: before.build.id, relationships: { appEncryptionDeclaration: { data: relation } },
    } } });
    const confirmation = await link(before.build);
    require(confirmation?.id === selected.id && approved(confirmation), 'declaration_link_readback_missing');
    console.log('ios_309_encryption_readback=approved_linked_to_exact_309');
    await betaStatus(before.build);
    return;
  }

  phase = 'submission_preconditions';
  require(approved(linked), 'declaration_not_approved_or_linked');
  require((await betaStatus(before.build)).every(state => !/MISSING.*(EXPORT|COMPLIANCE)/.test(state)), 'export_compliance_missing');
  phase = 'submit_existing_review';
  await request('submit_exact_draft', `/v1/reviewSubmissions/${id(before.review.id)}`, { method: 'PATCH', body: { data: {
    type: 'reviewSubmissions', id: before.review.id, attributes: { submitted: true },
  } } });
  phase = 'submission_readback';
  const submitted = await state(true);
  require(submitted.review.id === before.review.id && submitted.build.id === before.build.id && submitted.item.id === before.item.id, 'submitted_draft_changed');
  console.log(`ios_309_review_submitted=true status=${safe(submitted.review.attributes.state)} after_approval=true`);
}

run(process.argv[2]).catch(error => {
  const reason = /^[a-z0-9_]+$/.test(error?.message ?? '') ? error.message : 'unexpected';
  console.log(`ios_309_release_failed phase=${phase} reason=${reason}`);
  process.exitCode = 1;
});
