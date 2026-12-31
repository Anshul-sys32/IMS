export type Role = 'MASTER_ADMIN' | 'ADMIN' | 'STAFF' | 'DRIVER';

const rolePermissions: Record<Role, ReadonlySet<string>> = {
  MASTER_ADMIN: new Set(['inventory:*','devices:*','users:*','audit:*','reports:*','trips:*','consignments:*']),
  ADMIN: new Set(['inventory:*','devices:read','users:read','audit:read','reports:*','trips:*','consignments:*']),
  STAFF: new Set(['inventory:read','inventory:outer-godown','consignments:read']),
  DRIVER: new Set(['inventory:read','trips:assigned','trips:reconcile'])
};

export function hasPermission(role: Role, permission: string): boolean {
  const permissions = rolePermissions[role];
  if (!permissions) return false;
  if (permissions.has(permission)) return true;
  const prefix = permission.split(':')[0];
  return permissions.has(`${prefix}:*`) || permissions.has('*');
}
