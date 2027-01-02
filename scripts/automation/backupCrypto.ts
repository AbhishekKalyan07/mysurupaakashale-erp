import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

const MAGIC = Buffer.from('MPBK1', 'ascii'); // 5 bytes header for authenticated AES-256-GCM backup format
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const KEY_LEN = 32;

export interface BackupManifestFileEntry {
  filename: string;
  sha256: string;
  bytes: number;
  kind: 'firestore' | 'auth' | 'report';
  recordCount: number;
}

export interface BackupManifest {
  schemaVersion: 1;
  createdAtIst: string;
  projectId: string;
  encryption: 'aes-256-gcm';
  files: BackupManifestFileEntry[];
  collections?: Record<string, number>;
}

export function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function deriveKey(passphrase: string, salt: Buffer): Buffer {
  return crypto.scryptSync(passphrase, salt, KEY_LEN, { N: 16384, r: 8, p: 1 });
}

export function encryptBufferGcm(plain: Buffer, passphrase: string): Buffer {
  if (!passphrase) {
    throw new Error('BACKUP_ENCRYPTION_KEY is required for authenticated encryption.');
  }
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const key = deriveKey(passphrase, salt);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([MAGIC, salt, iv, tag, ciphertext]);
}

export function decryptBufferGcm(envelope: Buffer, passphrase: string): Buffer {
  if (!passphrase) {
    throw new Error('BACKUP_ENCRYPTION_KEY is required to decrypt backup.');
  }
  const minLen = MAGIC.length + SALT_LEN + IV_LEN + TAG_LEN;
  if (envelope.length < minLen || !envelope.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('Invalid backup envelope header (expected MPBK1 AES-256-GCM format).');
  }
  let offset = MAGIC.length;
  const salt = envelope.subarray(offset, offset + SALT_LEN);
  offset += SALT_LEN;
  const iv = envelope.subarray(offset, offset + IV_LEN);
  offset += IV_LEN;
  const tag = envelope.subarray(offset, offset + TAG_LEN);
  offset += TAG_LEN;
  const ciphertext = envelope.subarray(offset);

  const key = deriveKey(passphrase, salt);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function encryptDirectoryFiles(dirPath: string, passphrase: string): string[] {
  if (!fs.existsSync(dirPath)) return [];
  const encrypted: string[] = [];
  for (const entry of fs.readdirSync(dirPath)) {
    if (entry.endsWith('.enc')) continue;
    const full = path.join(dirPath, entry);
    if (!fs.statSync(full).isFile()) continue;
    const plain = fs.readFileSync(full);
    const enc = encryptBufferGcm(plain, passphrase);
    const outPath = `${full}.enc`;
    fs.writeFileSync(outPath, enc);
    fs.unlinkSync(full);
    encrypted.push(outPath);
  }
  return encrypted;
}

const isDirectCli =
  typeof process !== 'undefined' &&
  !process.env.VITEST &&
  Boolean(process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/automation/backupCrypto.ts'));

if (isDirectCli) {
  const [, , cmd, target, output] = process.argv;
  const key = process.env.BACKUP_ENCRYPTION_KEY || '';
  if (cmd === 'encrypt-dir' && target) {
    const out = encryptDirectoryFiles(path.resolve(target), key);
    console.log(`Encrypted ${out.length} file(s) with AES-256-GCM.`);
  } else if (cmd === 'decrypt-file' && target && output) {
    const dec = decryptBufferGcm(fs.readFileSync(path.resolve(target)), key);
    fs.writeFileSync(path.resolve(output), dec);
    console.log(`Decrypted ${target} -> ${output} (${dec.length} bytes).`);
  } else {
    console.error('Usage: backupCrypto.ts <encrypt-dir <dir> | decrypt-file <in.enc> <out>>');
    process.exit(1);
  }
}
