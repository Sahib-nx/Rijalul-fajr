import React, { useState } from "react";
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChevronLeft, ChevronRight, X } from "lucide-react-native";
import { RADII, SPACING } from "@/theme/tokens";

export interface LightboxImageItem {
  uri: string;
  caption?: string;
}

interface LightboxModalProps {
  visible: boolean;
  images: LightboxImageItem[];
  initialIndex?: number;
  onClose: () => void;
}

export function LightboxModal({
  visible,
  images,
  initialIndex = 0,
  onClose,
}: LightboxModalProps) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [step, setStep] = useState(0);

  if (!visible || images.length === 0) return null;
  const index =
    (((initialIndex + step) % images.length) + images.length) % images.length;
  const current = images[index] ?? images[0];

  const handleClose = () => {
    setStep(0);
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={handleClose}
    >
      <View style={styles.backdrop}>
        <View
          style={[
            styles.topBar,
            { paddingTop: Math.max(insets.top, SPACING.md) },
          ]}
        >
          <Text style={styles.counter}>
            {index + 1} / {images.length}
          </Text>
          <Pressable
            onPress={handleClose}
            style={styles.closeBtn}
            accessibilityLabel="Close image viewer"
          >
            <X size={22} color="#FFFFFF" />
          </Pressable>
        </View>

        <View style={styles.imageStage}>
          <Image
            source={{ uri: current.uri }}
            cachePolicy="memory-disk"
            style={{
              width: width - SPACING.lg * 2,
              height: height * 0.68,
            }}
            contentFit="contain"
            transition={150}
          />
        </View>

        {images.length > 1 ? (
          <View style={styles.navRow}>
            <Pressable
              onPress={() => setStep((prev) => prev - 1)}
              style={styles.navBtn}
              accessibilityLabel="Previous photo"
            >
              <ChevronLeft size={22} color="#FFFFFF" />
            </Pressable>
            <Pressable
              onPress={() => setStep((prev) => prev + 1)}
              style={styles.navBtn}
              accessibilityLabel="Next photo"
            >
              <ChevronRight size={22} color="#FFFFFF" />
            </Pressable>
          </View>
        ) : null}

        {current.caption ? (
          <View
            style={[
              styles.captionBox,
              { paddingBottom: Math.max(insets.bottom, SPACING.lg) },
            ]}
          >
            <Text style={styles.captionText} numberOfLines={4}>
              {current.caption}
            </Text>
          </View>
        ) : (
          <View style={{ height: Math.max(insets.bottom, SPACING.lg) }} />
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(6, 11, 22, 0.96)",
    justifyContent: "space-between",
  },
  topBar: {
    paddingHorizontal: SPACING.xl,
    paddingBottom: SPACING.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  counter: {
    color: "#A7B4C4",
    fontSize: 14,
    fontWeight: "700",
  },
  closeBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.12)",
    alignItems: "center",
    justifyContent: "center",
  },
  imageStage: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  navRow: {
    flexDirection: "row",
    justifyContent: "center",
    gap: SPACING.xl,
    paddingVertical: SPACING.sm,
  },
  navBtn: {
    width: 46,
    height: 46,
    borderRadius: RADII.pill,
    backgroundColor: "rgba(255,255,255,0.14)",
    alignItems: "center",
    justifyContent: "center",
  },
  captionBox: {
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.sm,
  },
  captionText: {
    color: "#EEF2F6",
    fontSize: 13.5,
    lineHeight: 19,
    textAlign: "center",
  },
});
