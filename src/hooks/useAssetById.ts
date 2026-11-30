import { useQuery } from '@realm/react';
import type { Asset } from '../models/interfaces/RGBWallet';
import type { RealmSchema } from '../storage/enum';

export default function useAssetById(schema: RealmSchema, assetId: string) {
  return useQuery<Asset>(
    schema,
    assets => assets.filtered('assetId == $0', assetId),
    [assetId],
  )[0];
}
