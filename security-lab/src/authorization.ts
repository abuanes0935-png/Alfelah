export const ROLES = ["owner", "admin", "manager", "staff", "finance", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  "tenant:manage",
  "members:manage",
  "records:read",
  "records:write",
  "reports:read",
  "billing:read",
  "billing:write",
  "own-records:read",
  "own-records:write"
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  owner: new Set(PERMISSIONS),
  admin: new Set(PERMISSIONS),
  manager: new Set(["records:read", "records:write", "reports:read", "billing:read", "own-records:read", "own-records:write"]),
  staff: new Set(["own-records:read", "own-records:write"]),
  finance: new Set(["records:read", "billing:read", "billing:write", "reports:read", "own-records:read", "own-records:write"]),
  viewer: new Set(["records:read", "reports:read", "billing:read", "own-records:read"])
};

export interface MembershipContext {
  userId: string;
  tenantId: string;
  role: Role;
  status: "active" | "suspended" | "revoked";
}

/** Deny by default: membership must be active and permission explicitly granted. */
export function hasPermission(
  membership: MembershipContext | null | undefined,
  permission: Permission
): boolean {
  if (!membership || membership.status !== "active") return false;
  if (!ROLES.includes(membership.role)) return false;
  return ROLE_PERMISSIONS[membership.role].has(permission);
}

/** Enforce tenant boundary and optional record ownership independently of role. */
export function canAccessRecord(
  membership: MembershipContext | null | undefined,
  record: { tenantId: string; ownerUserId?: string | null },
  permission: Permission
): boolean {
  if (!membership) return false;
  if (!hasPermission(membership, permission)) return false;
  if (membership.tenantId !== record.tenantId) return false;
  if (permission.startsWith("own-records:")) {
    return record.ownerUserId === membership.userId;
  }
  return true;
}
