import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { HeartHandshake, ShieldCheck, Sunrise, Users } from "lucide-react-native";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import { useTheme } from "@/providers/ThemeProvider";
import { SPACING } from "@/theme/tokens";

const PRINCIPLES = [
  {
    title: "Sincerity (Ikhlāṣ)",
    desc: "Every gathering prioritises devotion and humility over display, numbers, or competition.",
    icon: Sunrise,
  },
  {
    title: "Community Unity",
    desc: "Bridging generations and districts across Kashmir with dignity and neighbourly care.",
    icon: Users,
  },
  {
    title: "Child Safeguarding",
    desc: "Parent-guided youth participation, zero public exposure of minors' private info, and moderated media.",
    icon: ShieldCheck,
  },
  {
    title: "Local Stewardship",
    desc: "Each local community serves its own neighbourhood Masjid peacefully under accountable representatives.",
    icon: HeartHandshake,
  },
];

export default function AboutScreen() {
  const { colors } = useTheme();
  const router = useRouter();

  return (
    <ScreenWrapper>
      <PageHeader
        showBack
        eyebrow="Our Initiative"
        title="About Rijāl al-Fajr Kashmir"
        subtitle="Returning hearts to the Masjid at dawn"
      />

      <View style={styles.stack}>
        <GlassCard variant="glass" padding="lg" style={styles.card}>
          <Text style={[styles.eyebrow, { color: colors.gold }]}>
            THE INITIATIVE
          </Text>
          <Text style={[styles.heading, { color: colors.textPrimary }]}>
            What is Rijāl al-Fajr Kashmir?
          </Text>
          <Text style={[styles.body, { color: colors.textSecondary }]}>
            Rijāl al-Fajr Kashmir is a grassroots community initiative inspired
            by the Rijāl al-Fajr movement. It seeks to help children, teenagers,
            and adults across the Kashmir Valley build an enduring, joyful
            connection with the Masjid and the Fajr prayer in congregation.
          </Text>
        </GlassCard>

        <GlassCard padding="lg" style={styles.card}>
          <Text style={[styles.heading, { color: colors.textPrimary }]}>
            Mission &amp; Vision
          </Text>
          <Text style={[styles.body, { color: colors.textSecondary }]}>
            <Text style={{ fontWeight: "800", color: colors.textPrimary }}>
              Mission:{" "}
            </Text>
            Nurture consistent congregational Fajr attendance across Kashmir
            through trusted local Masjid communities, uplifting mentorship, and
            safe family participation.
          </Text>
          <Text style={[styles.body, { color: colors.textSecondary }]}>
            <Text style={{ fontWeight: "800", color: colors.textPrimary }}>
              Vision:{" "}
            </Text>
            A Valley connected by sincere hearts who begin each day in worship,
            mutual respect, and care for their local community.
          </Text>
        </GlassCard>

        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
          Core Principles
        </Text>

        {PRINCIPLES.map((item) => {
          const Icon = item.icon;
          return (
            <GlassCard key={item.title} padding="md" style={styles.card}>
              <View style={styles.principleHead}>
                <View
                  style={[
                    styles.iconBox,
                    { backgroundColor: colors.accentSoft },
                  ]}
                >
                  <Icon size={18} color={colors.primary} />
                </View>
                <Text style={[styles.principleTitle, { color: colors.textPrimary }]}>
                  {item.title}
                </Text>
              </View>
              <Text style={[styles.body, { color: colors.textMuted }]}>
                {item.desc}
              </Text>
            </GlassCard>
          );
        })}

        <View style={styles.ctaRow}>
          <Button
            title="Explore Masjids"
            variant="outline"
            style={styles.ctaBtn}
            onPress={() => router.push("/masjids")}
          />
          <Button
            title="Contact Us"
            style={styles.ctaBtn}
            onPress={() => router.push("/contact")}
          />
        </View>
      </View>
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: SPACING.md,
  },
  card: {
    gap: SPACING.sm,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 1.4,
  },
  heading: {
    fontSize: 18,
    fontWeight: "800",
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "800",
    marginTop: SPACING.xs,
  },
  body: {
    fontSize: 14,
    lineHeight: 21,
  },
  principleHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
  iconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  principleTitle: {
    fontSize: 15,
    fontWeight: "800",
  },
  ctaRow: {
    flexDirection: "row",
    gap: SPACING.sm,
    marginTop: SPACING.xs,
  },
  ctaBtn: {
    flex: 1,
  },
});
