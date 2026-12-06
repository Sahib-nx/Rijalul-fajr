import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import {
  updateMemberRoleAdminService,
  updateMemberStatusAdminService,
} from "@/lib/admin/admin-mutations";
import type { AccountStatus, UserRole } from "@/lib/types/database";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const VALID_ROLES = new Set<UserRole>([
  "visitor",
  "member",
  "chapter_coordinator",
  "moderator",
  "super_admin",
]);

const VALID_STATUSES = new Set<AccountStatus>([
  "active",
  "pending",
  "suspended",
]);

export async function PATCH(
  request: Request,
  routeContext: { params: Promise<{ memberId: string }> }
) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["super_admin"],
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { memberId } = await routeContext.params;
    if (!memberId || !UUID_PATTERN.test(memberId)) {
      return NextResponse.json(
        { error: "Invalid member identifier." },
        { status: 400 }
      );
    }

    const body = (await request.json().catch(() => null)) as {
      role?: unknown;
      status?: unknown;
      reason?: unknown;
    } | null;

    if (!body || (body.role === undefined && body.status === undefined)) {
      return NextResponse.json(
        { error: "Specify role or status update." },
        { status: 400 }
      );
    }

    const actor = {
      userId: auth.context.userId,
      role: auth.context.profile.role,
      status: auth.context.profile.status,
      supabase: auth.context.supabase,
    };

    if (body.role !== undefined) {
      if (
        typeof body.role !== "string" ||
        !VALID_ROLES.has(body.role as UserRole)
      ) {
        return NextResponse.json({ error: "Invalid role." }, { status: 400 });
      }
      const res = await updateMemberRoleAdminService(actor, {
        memberId,
        newRole: body.role as UserRole,
      });
      if (res.error) {
        return NextResponse.json(
          { error: res.error },
          { status: res.statusCode ?? 400 }
        );
      }
    }

    if (body.status !== undefined) {
      if (
        typeof body.status !== "string" ||
        !VALID_STATUSES.has(body.status as AccountStatus)
      ) {
        return NextResponse.json(
          { error: "Invalid account status." },
          { status: 400 }
        );
      }
      const res = await updateMemberStatusAdminService(actor, {
        memberId,
        newStatus: body.status as AccountStatus,
        reason: typeof body.reason === "string" ? body.reason : undefined,
      });
      if (res.error) {
        return NextResponse.json(
          { error: res.error },
          { status: res.statusCode ?? 400 }
        );
      }
    }

    revalidatePath("/admin/members");
    revalidatePath("/notifications");

    return NextResponse.json(
      { ok: true },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Failed updating member from mobile admin:", err);
    return NextResponse.json(
      { error: "Unable to update member account." },
      { status: 500 }
    );
  }
}
