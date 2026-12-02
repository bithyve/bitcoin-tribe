import Realm from 'realm';
import { RealmDatabase } from '../src/storage/realm/realm';

jest.mock('realm', () => ({ open: jest.fn() }));
jest.mock('../src/storage/realm/schema', () => []);
jest.mock('../src/storage/realm/schema/migrations', () => ({
  runRealmMigrations: jest.fn(),
}));

it('reopens the encrypted Realm after the wallet screen closes its cached instance', async () => {
  const firstRealm = { isClosed: false };
  const reopenedRealm = { isClosed: false };
  const open = Realm.open as jest.Mock;
  open.mockResolvedValueOnce(firstRealm).mockResolvedValueOnce(reopenedRealm);
  const db = new RealmDatabase();
  const key = new Uint8Array(64);

  await expect(db.initializeDatabase(key)).resolves.toBe(true);
  await expect(db.initializeDatabase(key)).resolves.toBe(true);
  expect(open).toHaveBeenCalledTimes(1);

  firstRealm.isClosed = true;
  await expect(db.initializeDatabase(key)).resolves.toBe(true);
  expect(open).toHaveBeenCalledTimes(2);
  expect(open).toHaveBeenLastCalledWith(
    expect.objectContaining({ encryptionKey: key }),
  );
  expect(db.getDatabase()).toBe(reopenedRealm);
});
