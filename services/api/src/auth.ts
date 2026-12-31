export type Role = 'MASTER_ADMIN' | 'ADMIN' | 'STAFF' | 'DRIVER';

const rolePermissions: Record<Role, ReadonlySet<string>> = {
  MASTER_ADMIN: new Set(['inventory:*','inventory:adjust','inventory:approve','devices:*','users:*','audit:*','reports:*','trips:*','consignments:*','attachments:*']),
  ADMIN: new Set(['inventory:*','inventory:adjust','inventory:approve','devices:read','devices:manage','users:read','audit:read','reports:*','trips:*','consignments:*','attachments:*']),
  STAFF: new Set(['inventory:read','inventory:submit','inventory:outer-godown','consignments:read']),
  DRIVER: new Set(['inventory:read','inventory:submit','trips:assigned','trips:reconcile'])
};

export function hasPermission(role: Role, permission: string): boolean {
  const permissions = rolePermissions[role];
  if (!permissions) return false;
  if (permissions.has(permission)) return true;
  const prefix = permission.split(':')[0];
  return permissions.has(`${prefix}:*`) || permissions.has('*');
}

export type TrustedIdentity = {
  deviceId: string;
  userId: string;
  role: Role;
};

export async function resolveBearerIdentity(db: D1Database, authorizationHeader: string | undefined): Promise<TrustedIdentity | null> {
  if (!authorizationHeader?.startsWith('Bearer ')) return null;
  const token = authorizationHeader.slice('Bearer '.length).trim();
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const session = await db.prepare(`
    SELECT s.device_id, s.user_id, s.expires_at, s.revoked_at,
           d.status AS device_status, u.status AS user_status,
           r.name AS role_name
    FROM auth_sessions s
    JOIN devices d ON d.id = s.device_id AND d.user_id = s.user_id
    JOIN users u ON u.id = s.user_id
    JOIN roles r ON r.id = u.role_id
    WHERE s.token_hash = ?
  `).bind(tokenHash).first<{
    device_id: string;
    user_id: string;
    expires_at: string;
    revoked_at: string | null;
    device_status: string;
    user_status: string;
    role_name: string;
  }>();

  if (!session || session.revoked_at || session.device_status !== 'ACTIVE' || session.user_status !== 'ACTIVE') return null;
  if (new Date(session.expires_at).getTime() <= Date.now()) return null;
  if (!isRole(session.role_name)) return null;
  return { deviceId: session.device_id, userId: session.user_id, role: session.role_name };
}

export async function resolveTrustedIdentity(db: D1Database, deviceId: string): Promise<TrustedIdentity | null> {
  const row = await db.prepare(`
    SELECT d.id AS device_id, d.status AS device_status,
           u.id AS user_id, u.status AS user_status,
           r.name AS role_name
    FROM devices d
    JOIN users u ON u.id = d.user_id
    JOIN roles r ON r.id = u.role_id
    WHERE d.id = ?
  `).bind(deviceId).first<{
    device_id: string;
    device_status: string;
    user_id: string;
    user_status: string;
    role_name: string;
  }>();

  if (!row || row.device_status !== 'ACTIVE' || row.user_status !== 'ACTIVE' || !isRole(row.role_name)) {
    return null;
  }

  return { deviceId: row.device_id, userId: row.user_id, role: row.role_name };
}

export function parseP256PublicJwk(publicKeyJson: string): JsonWebKey {
  let jwk: JsonWebKey;
  try {
    jwk = JSON.parse(publicKeyJson) as JsonWebKey;
  } catch {
    throw new Error('INVALID_PUBLIC_KEY');
  }
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !jwk.x || !jwk.y) {
    throw new Error('INVALID_PUBLIC_KEY');
  }
  if (jwk.d) throw new Error('PRIVATE_KEY_NOT_ALLOWED');
  return jwk;
}

function base64UrlToBytes(value: string): Uint8Array {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  const binary = atob(padded);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function p1363ToDer(signature: Uint8Array): Uint8Array {
  if (signature.length !== 64) return signature;
  const r = signature.slice(0, 32);
  const s = signature.slice(32, 64);
  const encodeInteger = (input: Uint8Array) => {
    let start = 0;
    while (start < input.length - 1 && input[start] === 0) start++;
    const value = input.slice(start);
    if ((value[0] ?? 0) & 0x80) {
      return new Uint8Array([0x02, value.length + 1, 0x00, ...value]);
    }
    return new Uint8Array([0x02, value.length, ...value]);
  };
  const rDer = encodeInteger(r);
  const sDer = encodeInteger(s);
  const content = new Uint8Array([...rDer, ...sDer]);
  return new Uint8Array([0x30, content.length, ...content]);
}

export async function verifyP256Signature(publicKeyJson: string, challengeText: string, signatureBase64Url: string): Promise<boolean> {
  const publicKey = await crypto.subtle.importKey(
    'jwk',
    parseP256PublicJwk(publicKeyJson),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify']
  );
  const signature = base64UrlToBytes(signatureBase64Url);
  const data = new TextEncoder().encode(challengeText);
  const derVerified = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' }, publicKey, signature, data
  ).catch(() => false);
  if (derVerified) return true;
  if (signature.length !== 64) return false;
  return crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' }, publicKey, p1363ToDer(signature), data
  ).catch(() => false);
}

export function isRole(value: string | null | undefined): value is Role {
  return value === 'MASTER_ADMIN' || value === 'ADMIN' || value === 'STAFF' || value === 'DRIVER';
}
