import { describe, expect, it } from "vitest";
import { canAccessRecord, hasPermission, type MembershipContext } from "../src/authorization.js";

const staff: MembershipContext = {
  userId: "user-1",
  tenantId: "tenant-1",
  role: "staff",
  status: "active"
};

describe("tenant authorization policy", () => {
  it("denies missing, suspended, and revoked memberships", () => {
    expect(hasPermission(null, "records:read")).toBe(false);
    expect(hasPermission({ ...staff, status: "suspended" }, "own-records:read")).toBe(false);
    expect(hasPermission({ ...staff, status: "revoked" }, "own-records:read")).toBe(false);
  });

  it("limits staff to their own records", () => {
    expect(canAccessRecord(staff, { tenantId: "tenant-1", ownerUserId: "user-1" }, "own-records:read")).toBe(true);
    expect(canAccessRecord(staff, { tenantId: "tenant-1", ownerUserId: "user-2" }, "own-records:read")).toBe(false);
    expect(canAccessRecord(staff, { tenantId: "tenant-1", ownerUserId: "user-1" }, "records:read")).toBe(false);
  });

  it("rejects cross-tenant access even for an owner", () => {
    const owner = { ...staff, role: "owner" as const };
    expect(canAccessRecord(owner, { tenantId: "tenant-2" }, "records:read")).toBe(false);
  });

  it("keeps finance permissions separate from tenant administration", () => {
    const finance = { ...staff, role: "finance" as const };
    expect(hasPermission(finance, "billing:write")).toBe(true);
    expect(hasPermission(finance, "records:read")).toBe(true);
    expect(hasPermission(finance, "records:write")).toBe(false);
    expect(hasPermission(finance, "members:manage")).toBe(false);
    expect(hasPermission(finance, "tenant:manage")).toBe(false);
  });

  it("allows administrators to manage tenant records", () => {
    const admin = { ...staff, role: "admin" as const };
    expect(hasPermission(admin, "members:manage")).toBe(true);
    expect(canAccessRecord(admin, { tenantId: "tenant-1" }, "records:write")).toBe(true);
  });
});
