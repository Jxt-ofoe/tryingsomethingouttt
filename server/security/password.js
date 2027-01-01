import { Algorithm, hash, verify } from '@node-rs/argon2';

const ARGON2_OPTIONS = {
  algorithm: Algorithm.Argon2id,
  memoryCost: 19456, // 19 MiB (OWASP recommended minimum for Argon2id)
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
};

let dummyHashPromise = null;

function getDummyHash() {
  if (!dummyHashPromise) {
    dummyHashPromise = hash('timing-safe-dummy-password-value-928374', ARGON2_OPTIONS);
  }
  return dummyHashPromise;
}

export async function hashPassword(plainPassword) {
  return hash(String(plainPassword), ARGON2_OPTIONS);
}

export async function verifyPassword(storedHash, plainPassword) {
  if (!storedHash || typeof storedHash !== 'string') {
    const dummy = await getDummyHash();
    await verify(dummy, String(plainPassword || '')).catch(() => false);
    return false;
  }
  try {
    return await verify(storedHash, String(plainPassword || ''));
  } catch {
    return false;
  }
}

export function validatePasswordStrength(password) {
  if (typeof password !== 'string') {
    return 'Password is required.';
  }
  if (password.length < 10) {
    return 'Password must be at least 10 characters long.';
  }
  if (password.length > 128) {
    return 'Password must be 128 characters or fewer.';
  }
  if (!/[a-z]/.test(password)) {
    return 'Password must include at least one lowercase letter.';
  }
  if (!/[A-Z]/.test(password)) {
    return 'Password must include at least one uppercase letter.';
  }
  if (!/\d/.test(password)) {
    return 'Password must include at least one number.';
  }
  return null;
}
