import React from 'react';
import { expect, it, jest } from '@jest/globals';
import { useQuery } from '@realm/react';
import { act, create } from 'react-test-renderer';
import useAssetById from '../src/hooks/useAssetById';
import { RealmSchema } from '../src/storage/enum';

jest.mock('@realm/react', () => ({ useQuery: jest.fn() }));

it('looks up a pinned collection by RGB asset ID rather than its Realm primary key', async () => {
  const collection = { _id: 'collection-id', assetId: 'rgb-asset-id' };
  const otherCollection = {
    _id: 'rgb-asset-id',
    assetId: 'other-rgb-asset-id',
  };
  const filtered = jest.fn((predicate: string, id: string) =>
    predicate === 'assetId == $0'
      ? [collection, otherCollection].filter(asset => asset.assetId === id)
      : [],
  );
  const mockUseQuery = useQuery as unknown as jest.Mock<
    (
      schema: RealmSchema,
      query: (assets: { filtered: typeof filtered }) => unknown,
    ) => unknown
  >;
  mockUseQuery.mockImplementation((_schema, query) => query({ filtered }));

  const captureAsset = jest.fn();
  function PinnedCollection() {
    captureAsset(useAssetById(RealmSchema.Collection, collection.assetId));
    return null;
  }

  let renderer: ReturnType<typeof create>;
  await act(() => {
    renderer = create(<PinnedCollection />);
  });
  expect(mockUseQuery).toHaveBeenCalledWith(
    RealmSchema.Collection,
    expect.any(Function),
    [collection.assetId],
  );
  expect(captureAsset).toHaveBeenCalledWith(collection);
  await act(() => renderer.unmount());
});
