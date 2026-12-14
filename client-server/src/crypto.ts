import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  pbkdf2Sync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = pbkdf2Sync(password, salt, 100_000, 32, 'sha256').toString('hex');
  return `pbkdf2$${salt}$${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const actual = pbkdf2Sync(password, salt, 100_000, 32, 'sha256');
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

export interface TokenPayload {
  id: number;
  username: string;
}

/**
 * 使用数据库中的 password_hash 对 { id, username } 进行可逆加密（AES-256-GCM）。
 * 格式：<userId>.<base64url(iv[12] + tag[16] + ciphertext)>
 */
export function encryptUserToken(
  payload: TokenPayload,
  passwordHash: string,
): string {
  const key = createHash('sha256').update(passwordHash, 'utf8').digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  const packed = Buffer.concat([iv, tag, encrypted]).toString('base64url');
  return `${payload.id}.${packed}`;
}

/**
 * 解析并验证可逆加密 Token；密码变更后 password_hash 改变，旧 Token 自动失效。
 */
export function decryptUserToken(
  token: string,
  lookupPasswordHash: (userId: number) => string | null,
): TokenPayload | null {
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const userId = Number.parseInt(token.slice(0, dotIdx), 10);
  if (!Number.isFinite(userId) || userId <= 0) return null;

  const passwordHash = lookupPasswordHash(userId);
  if (!passwordHash) return null;

  try {
    const raw = Buffer.from(token.slice(dotIdx + 1), 'base64url');
    if (raw.length <= 28) return null;
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const ciphertext = raw.subarray(28);
    const key = createHash('sha256').update(passwordHash, 'utf8').digest();
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString('utf8');
    const parsed = JSON.parse(plain) as Partial<TokenPayload>;
    if (
      parsed.id !== userId ||
      typeof parsed.username !== 'string' ||
      !parsed.username
    ) {
      return null;
    }
    return { id: parsed.id, username: parsed.username };
  } catch {
    return null;
  }
}

/**
 * 支付通知签名：HMAC-SHA256("${orderNo}:${tradeNo}", secret)
 */
export function signOrder(
  orderNo: string,
  tradeNo: string,
  secret: string,
): string {
  return createHmac('sha256', secret)
    .update(`${orderNo}:${tradeNo}`, 'utf8')
    .digest('hex');
}

export function verifyOrderSign(
  orderNo: string,
  tradeNo: string,
  secret: string,
  providedSign: string,
): boolean {
  if (!providedSign) return false;
  const expected = Buffer.from(signOrder(orderNo, tradeNo, secret), 'hex');
  const actual = Buffer.from(providedSign, 'hex');
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}
