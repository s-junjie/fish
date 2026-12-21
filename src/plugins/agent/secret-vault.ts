import {
  openAgentDb,
  STORE_SECRETS,
  STORE_VAULT,
  txDelete,
  txGet,
  txGetAll,
  txPut
} from "./agent-db";

export const PBKDF2_ITERATIONS = 600_000;
export const MIN_PASSPHRASE_LENGTH = 12;

export type VaultMode = "device" | "passphrase" | "unavailable";
export type VaultError = "unavailable" | "locked" | "wrong" | "too_short" | "failed";

export interface VaultStatus {
  mode: VaultMode;
  locked: boolean;
  cryptoAvailable: boolean;
}

export interface SecretEnvelope {
  iv: string;
  ct: string;
}

interface StoredSecretRecord extends SecretEnvelope {
  profileId: string;
  v: 1;
}

interface StoredDeviceKeyRecord {
  id: "deviceKey";
  key: CryptoKey;
}

interface StoredPassphraseRecord {
  id: "passphrase";
  v: 1;
  kdf: "PBKDF2-SHA256";
  iterations: number;
  salt: string;
  verifier: SecretEnvelope;
}

const VAULT_KEY_ID = "passphrase";
const DEVICE_KEY_ID = "deviceKey";
const VERIFY_AAD = "fish-vault:verify";
const VERIFY_TEXT = "fish-vault-ok";

const memVault = new Map<string, unknown>();
const memSecrets = new Map<string, StoredSecretRecord>();
let sessionKey: CryptoKey | null = null;
let sessionMode: VaultMode | null = null;
let deviceKeyPersistFailed = false;

function cryptoAvailable(): boolean {
  return typeof globalThis.crypto !== "undefined" && Boolean(globalThis.crypto.subtle);
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const bin = atob(value);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(length));
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

function secretAad(profileId: string): string {
  return `fish-secret:${profileId}`;
}

async function encryptString(key: CryptoKey, aad: string, plaintext: string): Promise<SecretEnvelope> {
  const iv = randomBytes(12);
  const enc = new TextEncoder();
  const out = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: enc.encode(aad) },
    key,
    enc.encode(plaintext)
  );
  return { iv: bytesToBase64(iv), ct: bytesToBase64(new Uint8Array(out)) };
}

async function decryptString(key: CryptoKey, aad: string, envelope: SecretEnvelope): Promise<string> {
  const enc = new TextEncoder();
  const out = await globalThis.crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(envelope.iv), additionalData: enc.encode(aad) },
    key,
    base64ToBytes(envelope.ct)
  );
  return new TextDecoder().decode(out);
}

async function derivePassphraseKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const baseKey = await globalThis.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return globalThis.crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

async function verifyPassphrase(passphrase: string, meta: StoredPassphraseRecord): Promise<CryptoKey | null> {
  try {
    const key = await derivePassphraseKey(passphrase, base64ToBytes(meta.salt), meta.iterations);
    const text = await decryptString(key, VERIFY_AAD, meta.verifier);
    return text === VERIFY_TEXT ? key : null;
  } catch {
    return null;
  }
}

async function readVaultRecord<T>(id: string): Promise<T | undefined> {
  const db = await openAgentDb().catch(() => null);
  if (db) {
    try {
      return await txGet<T>(db, STORE_VAULT, id);
    } catch {
      return undefined;
    }
  }
  return memVault.get(id) as T | undefined;
}

async function putVaultRecord(record: { id: string }): Promise<boolean> {
  try {
    const db = await openAgentDb();
    if (!db) {
      memVault.set(record.id, record);
      return true;
    }
    await txPut(db, STORE_VAULT, record);
    memVault.set(record.id, record);
    return true;
  } catch {
    return false;
  }
}

async function readAllSecretRecords(): Promise<StoredSecretRecord[]> {
  const db = await openAgentDb().catch(() => null);
  if (db) {
    try {
      return await txGetAll<StoredSecretRecord>(db, STORE_SECRETS);
    } catch {
      return [];
    }
  }
  return [...memSecrets.values()];
}

async function readSecretRecord(profileId: string): Promise<StoredSecretRecord | undefined> {
  const db = await openAgentDb().catch(() => null);
  if (db) {
    try {
      return await txGet<StoredSecretRecord>(db, STORE_SECRETS, profileId);
    } catch {
      return undefined;
    }
  }
  return memSecrets.get(profileId);
}

async function putSecretRecord(record: StoredSecretRecord): Promise<void> {
  memSecrets.set(record.profileId, record);
  try {
    const db = await openAgentDb();
    if (db) await txPut(db, STORE_SECRETS, record);
  } catch {
  }
}

async function deleteSecretRecord(profileId: string): Promise<void> {
  memSecrets.delete(profileId);
  try {
    const db = await openAgentDb();
    if (db) await txDelete(db, STORE_SECRETS, profileId);
  } catch {
  }
}

async function getDeviceKey(createIfMissing: boolean): Promise<CryptoKey | null> {
  if (!cryptoAvailable() || deviceKeyPersistFailed) return null;
  const stored = await readVaultRecord<StoredDeviceKeyRecord>(DEVICE_KEY_ID);
  if (stored?.key) return stored.key;
  if (!createIfMissing) return null;
  try {
    const key = (await globalThis.crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    )) as CryptoKey;
    const persisted = await putVaultRecord({ id: DEVICE_KEY_ID, key } as StoredDeviceKeyRecord);
    if (!persisted) {
      deviceKeyPersistFailed = true;
      return null;
    }
    return key;
  } catch {
    deviceKeyPersistFailed = true;
    return null;
  }
}

async function activeKey(createInDeviceMode: boolean): Promise<CryptoKey | null> {
  if (!cryptoAvailable()) return null;
  const meta = await readVaultRecord<StoredPassphraseRecord>(VAULT_KEY_ID);
  if (meta) {
    return sessionMode === "passphrase" && sessionKey ? sessionKey : null;
  }
  return getDeviceKey(createInDeviceMode);
}

async function readAllPlaintexts(key: CryptoKey): Promise<Array<{ profileId: string; plaintext: string }>> {
  const records = await readAllSecretRecords();
  const out: Array<{ profileId: string; plaintext: string }> = [];
  for (const record of records) {
    out.push({
      profileId: record.profileId,
      plaintext: await decryptString(key, secretAad(record.profileId), record)
    });
  }
  return out;
}

interface VaultOps {
  putPassphrase?: StoredPassphraseRecord;
  deletePassphrase?: boolean;
  putDeviceKey?: CryptoKey;
  deleteDeviceKey?: boolean;
}

async function commitVaultState(
  updated: Array<{ profileId: string; envelope: SecretEnvelope }>,
  ops: VaultOps
): Promise<void> {
  const db = await openAgentDb().catch(() => null);
  if (!db) {
    for (const item of updated) {
      memSecrets.set(item.profileId, { profileId: item.profileId, v: 1, ...item.envelope });
    }
    if (ops.putPassphrase) memVault.set(VAULT_KEY_ID, ops.putPassphrase);
    if (ops.deletePassphrase) memVault.delete(VAULT_KEY_ID);
    if (ops.putDeviceKey) memVault.set(DEVICE_KEY_ID, { id: DEVICE_KEY_ID, key: ops.putDeviceKey });
    if (ops.deleteDeviceKey) memVault.delete(DEVICE_KEY_ID);
    return;
  }
  await new Promise<void>((resolve, reject) => {
    try {
      const tx = db.transaction([STORE_SECRETS, STORE_VAULT], "readwrite");
      const secrets = tx.objectStore(STORE_SECRETS);
      const vault = tx.objectStore(STORE_VAULT);
      for (const item of updated) {
        secrets.put({ profileId: item.profileId, v: 1, ...item.envelope });
      }
      if (ops.putPassphrase) vault.put(ops.putPassphrase);
      if (ops.deletePassphrase) vault.delete(VAULT_KEY_ID);
      if (ops.putDeviceKey) vault.put({ id: DEVICE_KEY_ID, key: ops.putDeviceKey });
      if (ops.deleteDeviceKey) vault.delete(DEVICE_KEY_ID);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("vault transaction failed"));
      tx.onabort = () => reject(tx.error ?? new Error("vault transaction aborted"));
    } catch (err) {
      reject(err);
    }
  });
  memSecrets.clear();
  for (const item of updated) {
    memSecrets.set(item.profileId, { profileId: item.profileId, v: 1, ...item.envelope });
  }
  if (ops.putPassphrase) memVault.set(VAULT_KEY_ID, ops.putPassphrase);
  if (ops.deletePassphrase) memVault.delete(VAULT_KEY_ID);
  if (ops.putDeviceKey) memVault.set(DEVICE_KEY_ID, { id: DEVICE_KEY_ID, key: ops.putDeviceKey });
  if (ops.deleteDeviceKey) memVault.delete(DEVICE_KEY_ID);
}

export function isCryptoAvailable(): boolean {
  return cryptoAvailable();
}

export async function getVaultStatus(): Promise<VaultStatus> {
  if (!cryptoAvailable()) return { mode: "unavailable", locked: false, cryptoAvailable: false };
  const meta = await readVaultRecord<StoredPassphraseRecord>(VAULT_KEY_ID);
  if (meta) {
    return {
      mode: "passphrase",
      locked: !(sessionMode === "passphrase" && sessionKey),
      cryptoAvailable: true
    };
  }
  if (deviceKeyPersistFailed) return { mode: "unavailable", locked: false, cryptoAvailable: true };
  return { mode: "device", locked: false, cryptoAvailable: true };
}

export async function sealSecret(profileId: string, plaintext: string): Promise<boolean> {
  if (!plaintext) return false;
  const key = await activeKey(true);
  if (!key) return false;
  try {
    const envelope = await encryptString(key, secretAad(profileId), plaintext);
    await putSecretRecord({ profileId, v: 1, ...envelope });
    return true;
  } catch {
    return false;
  }
}

export async function unsealSecret(profileId: string): Promise<string | null> {
  const key = await activeKey(false);
  if (!key) return null;
  const record = await readSecretRecord(profileId);
  if (!record) return null;
  try {
    return await decryptString(key, secretAad(profileId), record);
  } catch {
    return null;
  }
}

export async function listStoredSecretIds(): Promise<Set<string>> {
  const records = await readAllSecretRecords();
  return new Set(records.map((r) => r.profileId));
}

export async function deleteStoredSecret(profileId: string): Promise<void> {
  await deleteSecretRecord(profileId);
}

export async function unlockVault(passphrase: string): Promise<boolean> {
  if (!cryptoAvailable()) return false;
  const meta = await readVaultRecord<StoredPassphraseRecord>(VAULT_KEY_ID);
  if (!meta) return true;
  const key = await verifyPassphrase(passphrase, meta);
  if (!key) return false;
  sessionKey = key;
  sessionMode = "passphrase";
  return true;
}

export function lockVault(): void {
  sessionKey = null;
  sessionMode = null;
}

export async function enableVaultPassphrase(passphrase: string): Promise<VaultError | null> {
  if (!cryptoAvailable()) return "unavailable";
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) return "too_short";
  if (await readVaultRecord<StoredPassphraseRecord>(VAULT_KEY_ID)) return "failed";
  try {
    const records = await readAllSecretRecords();
    let plaintexts: Array<{ profileId: string; plaintext: string }> = [];
    if (records.length > 0) {
      const currentKey = await getDeviceKey(false);
      if (!currentKey) return "failed";
      plaintexts = await readAllPlaintexts(currentKey);
    }
    const salt = randomBytes(16);
    const newKey = await derivePassphraseKey(passphrase, salt, PBKDF2_ITERATIONS);
    const verifier = await encryptString(newKey, VERIFY_AAD, VERIFY_TEXT);
    const updated: Array<{ profileId: string; envelope: SecretEnvelope }> = [];
    for (const item of plaintexts) {
      updated.push({
        profileId: item.profileId,
        envelope: await encryptString(newKey, secretAad(item.profileId), item.plaintext)
      });
    }
    await commitVaultState(updated, {
      putPassphrase: {
        id: VAULT_KEY_ID,
        v: 1,
        kdf: "PBKDF2-SHA256",
        iterations: PBKDF2_ITERATIONS,
        salt: bytesToBase64(salt),
        verifier
      },
      deleteDeviceKey: true
    });
    sessionKey = newKey;
    sessionMode = "passphrase";
    return null;
  } catch {
    return "failed";
  }
}

export async function changeVaultPassphrase(current: string, next: string): Promise<VaultError | null> {
  if (!cryptoAvailable()) return "unavailable";
  if (next.length < MIN_PASSPHRASE_LENGTH) return "too_short";
  const meta = await readVaultRecord<StoredPassphraseRecord>(VAULT_KEY_ID);
  if (!meta) return "failed";
  const oldKey = await verifyPassphrase(current, meta);
  if (!oldKey) return "wrong";
  try {
    const plaintexts = await readAllPlaintexts(oldKey);
    const salt = randomBytes(16);
    const newKey = await derivePassphraseKey(next, salt, PBKDF2_ITERATIONS);
    const verifier = await encryptString(newKey, VERIFY_AAD, VERIFY_TEXT);
    const updated: Array<{ profileId: string; envelope: SecretEnvelope }> = [];
    for (const item of plaintexts) {
      updated.push({
        profileId: item.profileId,
        envelope: await encryptString(newKey, secretAad(item.profileId), item.plaintext)
      });
    }
    await commitVaultState(updated, {
      putPassphrase: {
        id: VAULT_KEY_ID,
        v: 1,
        kdf: "PBKDF2-SHA256",
        iterations: PBKDF2_ITERATIONS,
        salt: bytesToBase64(salt),
        verifier
      }
    });
    sessionKey = newKey;
    sessionMode = "passphrase";
    return null;
  } catch {
    return "failed";
  }
}

export async function disableVaultPassphrase(current: string): Promise<VaultError | null> {
  if (!cryptoAvailable()) return "unavailable";
  const meta = await readVaultRecord<StoredPassphraseRecord>(VAULT_KEY_ID);
  if (!meta) return null;
  const key = await verifyPassphrase(current, meta);
  if (!key) return "wrong";
  try {
    const plaintexts = await readAllPlaintexts(key);
    const deviceKey = (await globalThis.crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    )) as CryptoKey;
    const updated: Array<{ profileId: string; envelope: SecretEnvelope }> = [];
    for (const item of plaintexts) {
      updated.push({
        profileId: item.profileId,
        envelope: await encryptString(deviceKey, secretAad(item.profileId), item.plaintext)
      });
    }
    await commitVaultState(updated, { putDeviceKey: deviceKey, deletePassphrase: true });
    sessionKey = null;
    sessionMode = null;
    deviceKeyPersistFailed = false;
    return null;
  } catch {
    return "failed";
  }
}

export async function resetVault(): Promise<void> {
  sessionKey = null;
  sessionMode = null;
  deviceKeyPersistFailed = false;
  memVault.clear();
  memSecrets.clear();
  try {
    const db = await openAgentDb();
    if (!db) return;
    await txDelete(db, STORE_VAULT, VAULT_KEY_ID);
    await txDelete(db, STORE_VAULT, DEVICE_KEY_ID);
    const records = await txGetAll<StoredSecretRecord>(db, STORE_SECRETS);
    for (const record of records) {
      await txDelete(db, STORE_SECRETS, record.profileId);
    }
  } catch {
  }
}
