import React from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  BookOpen,
  Calendar,
  Compass,
  Flame,
  Images,
  Info,
  LogOut,
  Mail,
  PlusCircle,
  Settings,
  ShieldCheck,
  UserPlus,
  X,
} from "lucide-react-native";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { FONT_FAMILIES, RADII, SPACING } from "@/theme/tokens";

interface QuickActionsSheetProps {
  visible: boolean;
  onClose: () => void;
}

export function QuickActionsSheet({ visible, onClose }: QuickActionsSheetProps) {
  const { colors } = useTheme();
  const { isAuthenticated, isActiveMember, profile, signOut } = useAuth();
  const isStaff = Boolean(
    isActiveMember &&
      profile &&
      (profile.role === "chapter_coordinator" ||
        profile.role === "moderator" ||
        profile.role === "super_admin")
  );
  const { showToast } = useToast();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const navigate = (path: string) => {
    onClose();
    router.push(path as never);
  };

  const handleSignOut = async () => {
    onClose();
    await signOut();
    showToast("Signed out.", "info");
    router.replace("/(tabs)");
  };

  const actions = [
    { label: "Masjids", icon: Compass, path: "/masjids" },
    { label: "Events", icon: Calendar, path: "/events" },
    { label: "Resources", icon: BookOpen, path: "/resources" },
    { label: "Gallery", icon: Images, path: "/gallery" },
    { label: "Salah Tracker", icon: Flame, path: "/salah-tracker" },
    { label: "Join Masjid", icon: UserPlus, path: "/join" },
    { label: "Register Masjid", icon: PlusCircle, path: "/masjids/register" },
    { label: "Contact Us", icon: Mail, path: "/contact" },
    { label: "About", icon: Info, path: "/about" },
    { label: "Settings", icon: Settings, path: "/settings" },
  ];

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <Pressable
        style={[styles.backdrop, { backgroundColor: colors.overlayBackdrop }]}
        onPress={onClose}
      >
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={[
            styles.sheet,
            {
              backgroundColor: colors.surfaceElevated,
              borderColor: colors.glassBorder,
              paddingBottom: Math.max(insets.bottom, SPACING.lg) + SPACING.sm,
            },
          ]}
        >
          <View
            style={[
              styles.handle,
              { backgroundColor: colors.borderStrong },
            ]}
          />
          <View style={styles.sheetHeader}>
            <View>
              <Text
                style={[
                  styles.sheetTitle,
                  { color: colors.heading, fontFamily: FONT_FAMILIES.headline },
                ]}
              >
                Quick Actions Drawer
              </Text>
              <Text style={[styles.sheetSub, { color: colors.textMuted }]}>
                All Rijāl al-Fajr tools &amp; community portals
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Close quick actions"
              style={[
                styles.closeBtn,
                { backgroundColor: colors.surfaceLow, borderColor: colors.border },
              ]}
            >
              <X size={18} color={colors.textPrimary} />
            </Pressable>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.grid}
          >
            {actions.map((item) => {
              const Icon = item.icon;
              return (
                <Pressable
                  key={item.path}
                  onPress={() => navigate(item.path)}
                  accessibilityRole="button"
                  accessibilityLabel={item.label}
                  style={({ pressed }) => [
                    styles.tile,
                    {
                      backgroundColor: pressed
                        ? colors.accentSoft
                        : colors.surfaceLow,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Icon size={18} color={colors.primary} />
                  <Text
                    style={[
                      styles.tileLabel,
                      {
                        color: colors.heading,
                        fontFamily: FONT_FAMILIES.bodyBold,
                      },
                    ]}
                    numberOfLines={1}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}

            {isStaff ? (
              <Pressable
                onPress={() => navigate("/admin")}
                style={[
                  styles.tile,
                  {
                    backgroundColor: colors.tertiarySoft,
                    borderColor: colors.amberBorder,
                  },
                ]}
              >
                <ShieldCheck size={18} color={colors.tertiary} />
                <Text
                  style={[
                    styles.tileLabel,
                    {
                      color: colors.onTertiaryContainer,
                      fontFamily: FONT_FAMILIES.bodyBold,
                    },
                  ]}
                  numberOfLines={1}
                >
                  Admin Console
                </Text>
              </Pressable>
            ) : null}

            {isAuthenticated ? (
              <Pressable
                onPress={() => void handleSignOut()}
                style={[
                  styles.tile,
                  {
                    backgroundColor: colors.dangerSoft,
                    borderColor: colors.danger,
                  },
                ]}
              >
                <LogOut size={18} color={colors.onDangerContainer} />
                <Text
                  style={[
                    styles.tileLabel,
                    {
                      color: colors.onDangerContainer,
                      fontFamily: FONT_FAMILIES.bodyBold,
                    },
                  ]}
                  numberOfLines={1}
                >
                  Sign Out
                </Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: "flex-end",
  },
  sheet: {
    borderTopLeftRadius: RADII.xl,
    borderTopRightRadius: RADII.xl,
    borderWidth: 1,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    maxHeight: "76%",
    gap: SPACING.md,
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.md,
  },
  sheetTitle: {
    fontSize: 22,
    lineHeight: 28,
  },
  sheetSub: {
    fontSize: 12,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.sm,
    paddingBottom: SPACING.sm,
  },
  tile: {
    width: "48%",
    flexGrow: 1,
    minWidth: 130,
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.md,
    borderRadius: RADII.md,
    borderWidth: 1,
  },
  tileLabel: {
    fontSize: 13.5,
    flexShrink: 1,
  },
});
