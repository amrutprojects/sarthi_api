/*
 * Stored password hashes must keep verifying across bcrypt library upgrades. These fixed hashes of a
 * fake test password were produced by bcrypt 5.1.1 (before the upgrade to 6) and are stored in the
 * same `$2b$` format as the hashes already in the users, edp_accounts and edp manage tables.
 */
import bcrypt from 'bcrypt';

const PASSWORD = 'Legacy-test-pass-1';
const HASH_V5_COST_10 = '$2b$10$W9dHYntMR2sI.hbgUj5/b.9LFlisZPbAsCsEeEbY0yQiWzuj/leu2';
const HASH_V5_COST_4 = '$2b$04$XAHSACS7.PV7ZnA5N647DekGIU8AfuFHyttlwQDyw4o7P3WkfNvZ2';

describe('bcrypt hash compatibility', () => {
  it.each([HASH_V5_COST_10, HASH_V5_COST_4])('verifies a bcrypt 5 hash (%s) asynchronously', async (hash) => {
    await expect(bcrypt.compare(PASSWORD, hash)).resolves.toBe(true);
  });

  it('verifies a bcrypt 5 hash synchronously', () => {
    expect(bcrypt.compareSync(PASSWORD, HASH_V5_COST_10)).toBe(true);
  });

  it('refuses a wrong password against a bcrypt 5 hash', async () => {
    await expect(bcrypt.compare('Wrong-pass-1', HASH_V5_COST_10)).resolves.toBe(false);
  });

  it('produces $2b$ hashes at the requested cost that verify', async () => {
    const hash = await bcrypt.hash(PASSWORD, 4);
    expect(hash).toMatch(/^\$2b\$04\$/);
    await expect(bcrypt.compare(PASSWORD, hash)).resolves.toBe(true);
    expect(bcrypt.hashSync(PASSWORD, 4)).toMatch(/^\$2b\$04\$/);
  });
});
