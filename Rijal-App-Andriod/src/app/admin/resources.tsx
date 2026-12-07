import React, { useState } from "react";
import { Alert, StyleSheet, Switch, Text, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import { BookOpen, FileUp, Plus, Trash2 } from "lucide-react-native";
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
  useAdminResources,
  useDeleteResourceMutation,
  useToggleResourcePublishMutation,
  useUpsertResourceMutation,
} from "@/hooks/useSupabaseQueries";
import { uploadResourcePdfMobileApi } from "@/lib/api-client";
import { RESOURCE_TYPE_LABELS } from "@/lib/constants";
import { formatRelativeTime, getErrorMessage } from "@/lib/format";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { SPACING } from "@/theme/tokens";
import type { ResourceItem, ResourceType } from "@/types/database";

const RESOURCE_TYPE_OPTIONS = Object.entries(RESOURCE_TYPE_LABELS).map(
  ([value, label]) => ({ value, label })
);

function slugifyTitle(val: string): string {
  return val
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
}

export default function AdminResourcesScreen() {
  const { colors } = useTheme();
  const { profile, isActiveMember } = useAuth();
  const { showToast } = useToast();

  const resourcesQuery = useAdminResources();
  const upsertMutation = useUpsertResourceMutation();
  const togglePublishMutation = useToggleResourcePublishMutation();
  const deleteMutation = useDeleteResourceMutation();

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [resourceType, setResourceType] = useState<ResourceType>("article");
  const [summary, setSummary] = useState("");
  const [content, setContent] = useState("");
  const [externalUrl, setExternalUrl] = useState("");
  const [documentUrl, setDocumentUrl] = useState("");
  const [sourceAttribution, setSourceAttribution] = useState("");
  const [isPublished, setIsPublished] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [uploadingPdf, setUploadingPdf] = useState(false);

  const handlePickAndUploadPdf = async () => {
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: "application/pdf",
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (picked.canceled || !picked.assets?.[0]) return;
      setUploadingPdf(true);
      const uploaded = await uploadResourcePdfMobileApi({
        uri: picked.assets[0].uri,
      });
      setDocumentUrl(uploaded.publicUrl);
      if (!resourceType || resourceType === "article") {
        setResourceType("document");
      }
      showToast("PDF uploaded to Supabase storage.", "success");
    } catch (err) {
      showToast(getErrorMessage(err, "Unable to upload PDF."), "error");
    } finally {
      setUploadingPdf(false);
    }
  };

  const isMod = Boolean(
    isActiveMember &&
      profile &&
      (profile.role === "moderator" || profile.role === "super_admin")
  );

  if (!isMod) {
    return (
      <ScreenWrapper>
        <PageHeader showBack title="Resource Management" />
        <GlassCard>
          <Text style={[styles.muted, { color: colors.textMuted }]}>
            Moderator or Super Admin privileges required.
          </Text>
        </GlassCard>
      </ScreenWrapper>
    );
  }

  const resetForm = () => {
    setEditingId(undefined);
    setTitle("");
    setSlug("");
    setSlugEdited(false);
    setResourceType("article");
    setSummary("");
    setContent("");
    setExternalUrl("");
    setDocumentUrl("");
    setSourceAttribution("");
    setIsPublished(true);
    setShowForm(false);
  };

  const startEdit = (r: ResourceItem) => {
    setEditingId(r.id);
    setTitle(r.title);
    setSlug(r.slug);
    setSlugEdited(true);
    setResourceType(r.resource_type);
    setSummary(r.summary);
    setContent(r.content ?? "");
    setExternalUrl(r.external_url ?? "");
    setDocumentUrl(r.document_url ?? "");
    setSourceAttribution(r.source_attribution ?? "");
    setIsPublished(r.is_published);
    setShowForm(true);
  };

  const handleSave = async () => {
    const cleanTitle = title.trim();
    const cleanSlug = (slug || slugifyTitle(cleanTitle)).trim();
    if (cleanTitle.length < 3) {
      showToast("Title must be at least 3 characters.", "error");
      return;
    }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(cleanSlug)) {
      showToast("Slug must contain lowercase letters, numbers, and hyphens.", "error");
      return;
    }
    if (summary.trim().length < 10) {
      showToast("Summary must be at least 10 characters.", "error");
      return;
    }

    try {
      await upsertMutation.mutateAsync({
        ...(editingId ? { id: editingId } : {}),
        title: cleanTitle,
        slug: cleanSlug,
        resourceType,
        summary: summary.trim(),
        content: content.trim() || undefined,
        externalUrl: externalUrl.trim() || undefined,
        documentUrl: documentUrl.trim() || undefined,
        sourceAttribution: sourceAttribution.trim() || undefined,
        isPublished,
      });
      showToast(
        editingId ? "Resource updated." : "Resource saved.",
        "success"
      );
      resetForm();
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  };

  const resources = resourcesQuery.data?.resources ?? [];

  return (
    <ScreenWrapper
      keyboardAvoiding
      onRefresh={() => resourcesQuery.refetch()}
      refreshing={resourcesQuery.isRefetching}
    >
      <PageHeader
        showBack
        eyebrow="Stewardship"
        eyebrowTone="amber"
        title="Resource Library"
        subtitle="Publish Islamic guides, articles, and Azkar PDFs"
        rightSlot={
          <Button
            title={showForm ? "Close" : "New"}
            size="sm"
            variant={showForm ? "outline" : "primary"}
            leftIcon={!showForm ? <Plus size={15} color={colors.textInverse} /> : undefined}
            onPress={() => (showForm ? resetForm() : setShowForm(true))}
          />
        }
      />

      {showForm ? (
        <GlassCard variant="elevated" padding="lg" style={styles.formCard}>
          <Text style={[styles.formTitle, { color: colors.textPrimary }]}>
            {editingId ? "Edit Resource" : "Add Resource"}
          </Text>
          <Input
            label="Title"
            placeholder="e.g. Etiquettes of Walking to Fajr"
            value={title}
            onChangeText={(txt) => {
              setTitle(txt);
              if (!slugEdited) setSlug(slugifyTitle(txt));
            }}
          />
          <Input
            label="URL Slug"
            placeholder="etiquettes-walking-to-fajr"
            value={slug}
            onChangeText={(txt) => {
              setSlugEdited(true);
              setSlug(txt);
            }}
            autoCapitalize="none"
          />
          <PickerField
            label="Resource Type"
            value={resourceType}
            options={RESOURCE_TYPE_OPTIONS}
            onChange={(v) => setResourceType(v as ResourceType)}
          />
          <Input
            label="Summary"
            placeholder="Brief description (min 10 chars)"
            value={summary}
            onChangeText={setSummary}
          />
          <Input
            label="Article Content (Optional)"
            placeholder="Full educational guidance or notes..."
            value={content}
            onChangeText={setContent}
            multiline
          />
          <Input
            label="External Link URL (Optional)"
            placeholder="https://..."
            value={externalUrl}
            onChangeText={setExternalUrl}
            autoCapitalize="none"
          />
          <View style={styles.actionsRow}>
            <Button
              title="Morning Azkar Preset"
              size="sm"
              variant="outline"
              onPress={() => {
                setTitle("Morning Azkar PDF");
                setSlug("morning-azkar-pdf");
                setSlugEdited(true);
                setResourceType("document");
                if (!summary) {
                  setSummary("Curated morning adhkar PDF displayed between Fajr and Asr.");
                }
              }}
            />
            <Button
              title="Evening Azkar Preset"
              size="sm"
              variant="outline"
              onPress={() => {
                setTitle("Evening Azkar PDF");
                setSlug("evening-azkar-pdf");
                setSlugEdited(true);
                setResourceType("document");
                if (!summary) {
                  setSummary("Curated evening adhkar PDF displayed between Asr and Fajr.");
                }
              }}
            />
          </View>
          <Input
            label="Document / PDF URL (Optional)"
            placeholder="https://... or upload PDF below"
            value={documentUrl}
            onChangeText={setDocumentUrl}
            autoCapitalize="none"
          />
          <Button
            title={uploadingPdf ? "Uploading PDF..." : "Pick & Upload PDF File"}
            size="sm"
            variant="secondary"
            loading={uploadingPdf}
            leftIcon={<FileUp size={15} color={colors.primary} />}
            onPress={() => void handlePickAndUploadPdf()}
          />
          <Input
            label="Source Attribution (Optional)"
            placeholder="Verified scholar or text reference"
            value={sourceAttribution}
            onChangeText={setSourceAttribution}
          />

          <View style={styles.switchRow}>
            <Text style={[styles.switchLabel, { color: colors.textPrimary }]}>
              Publish Immediately (Notify Members)
            </Text>
            <Switch
              value={isPublished}
              onValueChange={setIsPublished}
              trackColor={{ false: colors.borderStrong, true: colors.primary }}
              thumbColor={colors.switchThumb}
            />
          </View>

          <View style={styles.actionsRow}>
            <Button
              title="Cancel"
              variant="outline"
              size="sm"
              onPress={resetForm}
              style={styles.flexOne}
            />
            <Button
              title={editingId ? "Update" : "Save Resource"}
              size="sm"
              loading={upsertMutation.isPending}
              onPress={handleSave}
              style={styles.flexOne}
            />
          </View>
        </GlassCard>
      ) : null}

      {resourcesQuery.isLoading ? (
        <LoadingBlock label="Loading resources..." />
      ) : resourcesQuery.isError ? (
        <ErrorState
          error={resourcesQuery.error}
          onRetry={() => resourcesQuery.refetch()}
        />
      ) : resources.length === 0 ? (
        <EmptyState
          title="No resources yet"
          message="Tap New above to add a guide or beneficial reminder."
        />
      ) : (
        <View style={styles.list}>
          {resources.map((r) => (
            <GlassCard
              key={r.id}
              variant="elevated"
              padding="md"
              style={styles.card}
            >
              <View style={styles.rowBetween}>
                <View style={styles.titleRow}>
                  <BookOpen size={16} color={colors.primary} />
                  <Text
                    style={[styles.cardTitle, { color: colors.textPrimary }]}
                    numberOfLines={2}
                  >
                    {r.title}
                  </Text>
                </View>
                <Badge
                  label={r.is_published ? "Published" : "Draft"}
                  tone={r.is_published ? "success" : "warning"}
                />
              </View>
              <Text style={[styles.muted, { color: colors.textMuted }]}>
                {RESOURCE_TYPE_LABELS[r.resource_type]} ·{" "}
                {formatRelativeTime(r.created_at)}
              </Text>
              <Text style={[styles.body, { color: colors.textSecondary }]}>
                {r.summary}
              </Text>

              <View style={styles.actionsRow}>
                <Button
                  title="Edit"
                  size="sm"
                  variant="outline"
                  onPress={() => startEdit(r)}
                />
                <Button
                  title={r.is_published ? "Unpublish" : "Publish"}
                  size="sm"
                  variant={r.is_published ? "secondary" : "primary"}
                  loading={activeId === r.id}
                  disabled={activeId !== null}
                  onPress={async () => {
                    setActiveId(r.id);
                    try {
                      await togglePublishMutation.mutateAsync({
                        resourceId: r.id,
                        isPublished: !r.is_published,
                      });
                      showToast(
                        r.is_published
                          ? "Resource unpublished."
                          : "Resource published.",
                        "success"
                      );
                    } catch (err) {
                      showToast(getErrorMessage(err), "error");
                    } finally {
                      setActiveId(null);
                    }
                  }}
                />
                <Button
                  title="Delete"
                  size="sm"
                  variant="danger"
                  leftIcon={<Trash2 size={14} color={colors.danger} />}
                  loading={activeId === r.id}
                  disabled={activeId !== null}
                  onPress={() => {
                    Alert.alert(
                      "Delete Resource",
                      `Delete "${r.title}" permanently?`,
                      [
                        { text: "Cancel", style: "cancel" },
                        {
                          text: "Delete",
                          style: "destructive",
                          onPress: async () => {
                            setActiveId(r.id);
                            try {
                              await deleteMutation.mutateAsync(r.id);
                              showToast("Resource deleted.", "info");
                            } catch (err) {
                              showToast(getErrorMessage(err), "error");
                            } finally {
                              setActiveId(null);
                            }
                          },
                        },
                      ]
                    );
                  }}
                />
              </View>
            </GlassCard>
          ))}
        </View>
      )}
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  formCard: {
    gap: SPACING.xs,
    marginBottom: SPACING.lg,
  },
  formTitle: {
    fontSize: 17,
    fontWeight: "800",
    marginBottom: SPACING.xs,
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginVertical: SPACING.sm,
  },
  switchLabel: {
    fontSize: 14,
    fontWeight: "600",
    flex: 1,
    paddingRight: SPACING.sm,
  },
  list: {
    gap: SPACING.md,
  },
  card: {
    gap: SPACING.sm,
  },
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: SPACING.sm,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
  },
  cardTitle: {
    fontSize: 15.5,
    fontWeight: "800",
    flex: 1,
  },
  body: {
    fontSize: 13.5,
    lineHeight: 20,
  },
  muted: {
    fontSize: 12.5,
  },
  actionsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.sm,
  },
  flexOne: {
    flex: 1,
  },
});
