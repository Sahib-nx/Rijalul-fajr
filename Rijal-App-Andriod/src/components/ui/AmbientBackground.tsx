import React, { useEffect, useId, useState } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";
import Svg, { Defs, Path, RadialGradient, Circle, Stop } from "react-native-svg";
import { useTheme } from "@/providers/ThemeProvider";

export function AmbientBackground() {
  const { colors, isDark, ambientGlow, osReduceMotion } = useTheme();
  const uid = useId().replace(/:/g, "_");
  const orb1Id = `ambOrb1_${uid}`;
  const orb2Id = `ambOrb2_${uid}`;
  const orb3Id = `ambOrb3_${uid}`;
  const shouldAnimate = ambientGlow && !osReduceMotion;

  const [orb1] = useState(() => new Animated.Value(0));
  const [orb2] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (!shouldAnimate) {
      orb1.setValue(0);
      orb2.setValue(0);
      return;
    }

    const anim1 = Animated.loop(
      Animated.sequence([
        Animated.timing(orb1, {
          toValue: 1,
          duration: 9000,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(orb1, {
          toValue: 0,
          duration: 9000,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );

    const anim2 = Animated.loop(
      Animated.sequence([
        Animated.timing(orb2, {
          toValue: 1,
          duration: 11000,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(orb2, {
          toValue: 0,
          duration: 11000,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );

    anim1.start();
    anim2.start();

    return () => {
      anim1.stop();
      anim2.stop();
    };
  }, [shouldAnimate, orb1, orb2]);

  const orb1Style = {
    transform: [
      {
        translateX: orb1.interpolate({
          inputRange: [0, 1],
          outputRange: [0, 16],
        }),
      },
      {
        translateY: orb1.interpolate({
          inputRange: [0, 1],
          outputRange: [0, -18],
        }),
      },
      {
        scale: orb1.interpolate({
          inputRange: [0, 1],
          outputRange: [1, 1.07],
        }),
      },
    ],
  };

  const orb2Style = {
    transform: [
      {
        translateX: orb2.interpolate({
          inputRange: [0, 1],
          outputRange: [0, -18],
        }),
      },
      {
        translateY: orb2.interpolate({
          inputRange: [0, 1],
          outputRange: [0, 14],
        }),
      },
      {
        scale: orb2.interpolate({
          inputRange: [0, 1],
          outputRange: [1, 1.08],
        }),
      },
    ],
  };

  const orbColor1 = colors.ambientOrb1;
  const orbColor2 = colors.ambientOrb2;
  const orbColor3 = colors.ambientOrb3;
  const mountainColor = colors.ambientMountain;

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {/* Top-left atmospheric orb */}
      <Animated.View style={[styles.orbTopLeft, orb1Style]}>
        <Svg width={320} height={320} viewBox="0 0 320 320">
          <Defs>
            <RadialGradient id={orb1Id} cx="50%" cy="50%" r="50%">
              <Stop
                offset="0%"
                stopColor={orbColor1}
                stopOpacity={isDark ? 0.28 : 0.72}
              />
              <Stop offset="100%" stopColor={orbColor1} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Circle cx="160" cy="160" r="160" fill={`url(#${orb1Id})`} />
        </Svg>
      </Animated.View>

      {/* Mid-right atmospheric orb */}
      <Animated.View style={[styles.orbMidRight, orb2Style]}>
        <Svg width={320} height={320} viewBox="0 0 320 320">
          <Defs>
            <RadialGradient id={orb2Id} cx="50%" cy="50%" r="50%">
              <Stop
                offset="0%"
                stopColor={orbColor2}
                stopOpacity={isDark ? 0.24 : 0.32}
              />
              <Stop offset="100%" stopColor={orbColor2} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Circle cx="160" cy="160" r="160" fill={`url(#${orb2Id})`} />
        </Svg>
      </Animated.View>

      {/* Subtle horizon depth orb */}
      <View style={styles.orbCenterLeft}>
        <Svg width={240} height={240} viewBox="0 0 240 240">
          <Defs>
            <RadialGradient id={orb3Id} cx="50%" cy="50%" r="50%">
              <Stop
                offset="0%"
                stopColor={orbColor3}
                stopOpacity={isDark ? 0.14 : 0.1}
              />
              <Stop offset="100%" stopColor={orbColor3} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Circle cx="120" cy="120" r="120" fill={`url(#${orb3Id})`} />
        </Svg>
      </View>

      {/* Bottom Kashmir/Himalayan Mountain Silhouettes */}
      <View style={styles.mountains}>
        <Svg
          width="100%"
          height={170}
          viewBox="0 0 390 180"
          preserveAspectRatio="none"
        >
          <Path
            d="M0 180 L0 120 L55 75 L105 112 L175 48 L245 105 L310 62 L390 115 L390 180 Z"
            fill={mountainColor}
            fillOpacity={isDark ? 0.04 : 0.04}
          />
          <Path
            d="M0 180 L0 140 L75 102 L145 135 L220 82 L295 128 L355 96 L390 124 L390 180 Z"
            fill={mountainColor}
            fillOpacity={isDark ? 0.06 : 0.06}
          />
        </Svg>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  orbTopLeft: {
    position: "absolute",
    top: -90,
    left: -70,
  },
  orbMidRight: {
    position: "absolute",
    top: 170,
    right: -95,
  },
  orbCenterLeft: {
    position: "absolute",
    top: "44%",
    left: -20,
  },
  mountains: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 56,
  },
});
