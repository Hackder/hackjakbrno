import {
  type ScryptOptions,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from "node:crypto";

// The one login password, opt-in. With AUTH_PASSWORD_HASH set (its scrypt
// hash, from `pnpm auth:hash`) the portal is behind the login; without it
// it is open to anyone who can reach it, and src/server/main.ts warns about
// that in production. Changing the password is a restart with a new hash.
// Free of the environment: `pnpm auth:hash` uses it, and must run while
// .env still holds a bad hash.

function scryptAsync(
  password: string,
  salt: Buffer,
  keyLength: number,
  options: ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, options, (error, key) => {
      if (error === null) {
        resolve(key);
      } else {
        reject(error);
      }
    });
  });
}

/** Shorter is refused by `auth:hash`: this one password guards the app. */
export const MIN_PASSWORD_LENGTH = 12;

/** Longer input is rejected before hashing, so it cannot cost CPU. */
export const MAX_PASSWORD_LENGTH = 1024;

/** `scrypt:N:r:p:salt:hash`, salt and hash base64url. */
export const PASSWORD_HASH =
  /^scrypt:(\d+):(\d+):(\d+):([A-Za-z0-9_-]+):([A-Za-z0-9_-]+)$/;

const COST = 2 ** 15;
const BLOCK_SIZE = 8;
const PARALLELISM = 1;
const KEY_LENGTH = 64;

/** scrypt needs 128 * N * r bytes; Node's default cap (32 MiB) is lower. */
function maxmem(cost: number, blockSize: number): number {
  return 128 * cost * blockSize * 2;
}

/** A new hash of `password`, in the PASSWORD_HASH format. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, KEY_LENGTH, {
    N: COST,
    r: BLOCK_SIZE,
    p: PARALLELISM,
    maxmem: maxmem(COST, BLOCK_SIZE),
  });
  return [
    "scrypt",
    COST,
    BLOCK_SIZE,
    PARALLELISM,
    salt.toString("base64url"),
    key.toString("base64url"),
  ].join(":");
}

/** Whether `password` is the one `hash` was made from, in constant time. */
export async function checkPassword(
  hash: string,
  password: string,
): Promise<boolean> {
  if (password.length === 0 || password.length > MAX_PASSWORD_LENGTH) {
    return false;
  }
  const match = PASSWORD_HASH.exec(hash);
  if (match === null) {
    return false;
  }
  const [, cost, blockSize, parallelism, salt, expected] = match;
  const expectedKey = Buffer.from(expected ?? "", "base64url");
  const key = await scryptAsync(
    password,
    Buffer.from(salt ?? "", "base64url"),
    expectedKey.length,
    {
      N: Number(cost),
      r: Number(blockSize),
      p: Number(parallelism),
      maxmem: maxmem(Number(cost), Number(blockSize)),
    },
  );
  return timingSafeEqual(key, expectedKey);
}
