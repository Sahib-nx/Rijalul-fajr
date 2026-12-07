import React, { useEffect, useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { PickerField } from "@/components/ui/PickerField";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import {
  EmptyState,
  ErrorState,
  LoadingBlock,
} from "@/components/ui/StateViews";
import {
  useAdminMembers,
  useUpdateMemberMutation,
} from "@/hooks/useSupabaseQueries";
import { formatRoleLabel, getErrorMessage } from "@/lib/format";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { FONT_FAMILIES, SPACING } from "@/theme/tokens";
import type { UserRole } from "@/types/database";

const ROLE_FILTERS = [
  { value: "", label: "All Roles" },
  { value: "member", label: "Member" },
  { value: "chapter_coordinator", label: "Masjid Coordinator" },
  { value: "moderator", label: "Moderator" },
  { value: "super_admin", label: "Super Admin" },
];

const STATUS_FILTERS = [
  { value: "", label: "All Statuses" },
  { value: "active", label: "Active" },
  { value: "pending", label: "Pending" },
  { value: "suspended", label: "Suspended" },
];

const ASSIGNABLE_ROLES = ROLE_FILTERS.filter((r) => r.value !== "");

export default function AdminMembersScreen() {
  const { colors } = useTheme();
  const { user, profile, isActiveMember } = useAuth();
  const { showToast } = useToast();

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [activeMemberId, setActiveMemberId] = useState<string | null>(null);

  useEffect(() => {
    const id = setTimeout(() => setDebouncedSearch(search.trim()), 280);
    return () => clearTimeout(id);
  }, [search]);

  const membersQuery = useAdminMembers({
    search: debouncedSearch || undefined,
    role: roleFilter || undefined,
    status: statusFilter || undefined,
    page,
  });
  const updateMember = useUpdateMemberMutation();

  const isMod = Boolean(
    isActiveMember &&
      profile &&
      (profile.role === "moderator" || profile.role === "super_admin")
  );
  const isSuperAdmin = profile?.role === "super_admin";

  if (!isMod) {
    return (
      <ScreenWrapper>
        <PageHeader showBack title="Member Management" />
        <GlassCard>
          <Text style={[styles.muted, { color: colors.textMuted }]}>
            Moderator or Super Admin privileges are required.
          </Text>
        </GlassCard>
      </ScreenWrapper>
    );
  }

  const members = membersQuery.data?.members ?? [];

  return (
    <ScreenWrapper
      onRefresh={() => membersQuery.refetch()}
      refreshing={membersQuery.isRefetching}
    >
      <PageHeader
        showBack
        eyebrow="Stewardship"
        eyebrowTone="amber"
        title="Member Management"
        subtitle={
          isSuperAdmin
            ? "Manage roles and active/suspended statuses"
            : "View-only member directory (Super Admin required to change roles)"
        }
      />

      <View style={styles.filters}>
        <Input
          placeholder="Search display name or district..."
          value={search}
          onChangeText={(txt) => {
            setSearch(txt);
            setPage(1);
          }}
        />
        <PickerField
          value={roleFilter}
          options={ROLE_FILTERS}
          onChange={(val) => {
            setRoleFilter(val);
            setPage(1);
          }}
        />
        <PickerField
          value={statusFilter}
          options={STATUS_FILTERS}
          onChange={(val) => {
            setStatusFilter(val);
            setPage(1);
          }}
        />
      </View>

      {membersQuery.isLoading ? (
        <LoadingBlock label="Loading members..." />
      ) : membersQuery.isError ? (
        <ErrorState
          error={membersQuery.error}
          onRetry={() => membersQuery.refetch()}
        />
      ) : members.length === 0 ? (
        <EmptyState
          title="No matching members"
          message="Try clearing your search or role filter."
        />
      ) : (
        <View style={styles.list}>
          {members.map((m) => {
            const isSelf = m.id === user?.id;
            return (
              <GlassCard
                key={m.id}
                variant="elevated"
                padding="md"
                style={styles.card}
              >
                <View style={styles.rowBetween}>
                  <View style={styles.flexOne}>
                    <Text
                      style={[styles.name, { color: colors.textPrimary }]}
                    >
                      {m.display_name}
                    </Text>
                    <Text style={[styles.muted, { color: colors.textMuted }]}>
                      {m.district ?? "District unset"}
                      {m.is_minor_managed ? " · Youth-managed" : ""}
                    </Text>
                  </View>
                  <Badge
                    label={m.status}
                    tone={m.status === "active" ? "success" : "danger"}
                  />
                </View>

                <Badge label={formatRoleLabel(m.role)} tone="primary" />

                {isSuperAdmin && !isSelf ? (
                  <View style={styles.controls}>
                    <PickerField
                      label="Role"
                      value={m.role}
                      options={ASSIGNABLE_ROLES}
                      onChange={(nextRole) => {
                        if (nextRole === m.role || activeMemberId !== null) return;
                        const applyRole = async () => {
                          setActiveMemberId(m.id);
                          try {
                            await updateMember.mutateAsync({
                              memberId: m.id,
                              role: nextRole as UserRole,
                            });
                            showToast("Member role updated.", "success");
                          } catch (err) {
                            showToast(getErrorMessage(err), "error");
                          } finally {
                            setActiveMemberId(null);
                          }
                        };

                        if (nextRole === "super_admin" || nextRole === "moderator") {
                          Alert.alert(
                            "Confirm Role Change",
                            `Assign ${formatRoleLabel(nextRole as UserRole)} privileges to ${m.display_name}?`,
                            [
                              { text: "Cancel", style: "cancel" },
                              {
                                text: "Confirm",
                                onPress: () => {
                                  void applyRole();
                                },
                              },
                            ]
                          );
                        } else {
                          void applyRole();
                        }
                      }}
                    />

                    <Button
                      title={
                        m.status === "active"
                          ? "Suspend Account"
                          : "Activate Account"
                      }
                      variant={m.status === "active" ? "danger" : "secondary"}
                      size="sm"
                      loading={activeMemberId === m.id}
                      disabled={activeMemberId !== null}
                      onPress={() => {
                        const applyStatus = async () => {
                          setActiveMemberId(m.id);
                          try {
                            await updateMember.mutateAsync({
                              memberId: m.id,
                              status:
                                m.status === "active" ? "suspended" : "active",
                            });
                            showToast("Account status updated.", "success");
                          } catch (err) {
                            showToast(getErrorMessage(err), "error");
                          } finally {
                            setActiveMemberId(null);
                          }
                        };

                        if (m.status === "active") {
                          Alert.alert(
                            "Suspend Member",
                            `Suspend ${m.display_name}? They will lose active member access until reactivated.`,
                            [
                              { text: "Cancel", style: "cancel" },
                              {
                                text: "Suspend",
                                style: "destructive",
                                onPress: () => {
                                  void applyStatus();
                                },
                              },
                            ]
                          );
                        } else {
                          void applyStatus();
                        }
                      }}
                    />
                  </View>
                ) : null}
              </GlassCard>
            );
          })}

          <View style={styles.paginationRow}>
            {page > 1 ? (
              <Button
                title="Previous"
                variant="outline"
                size="sm"
                onPress={() => setPage((p) => Math.max(1, p - 1))}
              />
            ) : (
              <View />
            )}
            {membersQuery.data?.hasMore ? (
              <Button
                title="Next Page"
                variant="outline"
                size="sm"
                onPress={() => setPage((p) => p + 1)}
              />
            ) : null}
          </View>
        </View>
      )}
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  filters: {
    gap: SPACING.sm + 2,
    marginBottom: SPACING.lg,
  },
  list: {
    gap: SPACING.md,
  },
  card: {
    gap: SPACING.sm + 2,
  },
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: SPACING.sm,
  },
  flexOne: {
    flex: 1,
    gap: 2,
  },
  name: {
    fontSize: 16,
    fontFamily: FONT_FAMILIES.headline,
  },
  muted: {
    fontSize: 13,
    lineHeight: 18,
  },
  controls: {
    gap: SPACING.sm + 2,
    marginTop: SPACING.xs,
  },
  paginationRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: SPACING.sm,
  },
});
