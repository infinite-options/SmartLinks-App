import React from "react";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { SL } from "../config/smartLinksTheme";

/**
 * Section shell used by Profile tabs (Offering, Seeking, and the rest).
 * `collapsible` is false on a single-item page so the body stays open and the chevron is omitted.
 */
export default function ExperienceOverviewCard({
  title,
  icon,
  iconColor,
  iconBg,
  expanded,
  onToggle,
  onAdd,
  addLabel,
  darkMode,
  headerRight = null,
  collapsible = true,
  children,
}) {
  const open = collapsible ? expanded : true;
  const titleNode = (
    <Text style={[styles.title, darkMode && styles.titleDark]} numberOfLines={2}>
      {title}
    </Text>
  );

  return (
    <View style={[styles.card, darkMode && styles.cardDark]}>
      <View style={[styles.header, open && styles.headerOpen]}>
        <View style={[styles.icon, { backgroundColor: iconBg }]}>
          <Ionicons name={icon} size={16} color={iconColor} />
        </View>
        <View style={styles.titleRow}>
          {collapsible ? (
            <TouchableOpacity
              onPress={onToggle}
              activeOpacity={0.7}
              style={styles.titleHit}
              accessibilityRole='button'
              accessibilityLabel={expanded ? `Collapse ${title}` : `Expand ${title}`}
            >
              {titleNode}
            </TouchableOpacity>
          ) : (
            titleNode
          )}
          {typeof onAdd === "function" ? (
            <TouchableOpacity
              onPress={onAdd}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole='button'
              accessibilityLabel={addLabel || `Edit ${title}`}
              activeOpacity={0.7}
              style={styles.addHit}
            >
              <Text style={styles.addPlus}>+</Text>
            </TouchableOpacity>
          ) : null}
        </View>
        <View style={styles.headerSpacer} />
        {headerRight}
        {collapsible ? (
          <TouchableOpacity
            onPress={onToggle}
            activeOpacity={0.7}
            accessibilityRole='button'
            accessibilityLabel={expanded ? `Collapse ${title}` : `Expand ${title}`}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={20} color={darkMode ? "#cccccc" : SL.textMuted} />
          </TouchableOpacity>
        ) : null}
      </View>
      {open ? children : null}
    </View>
  );
}

/** Cart control in the Offering section header (same icon the Capabilities tab uses). */
export function SectionCartButton({ count = 0, onPress, darkMode = false }) {
  return (
    <TouchableOpacity
      style={styles.cartButton}
      onPress={onPress}
      accessibilityRole='button'
      accessibilityLabel='Go to checkout'
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
    >
      <Ionicons name='cart-outline' size={20} color={darkMode ? "#e8e8e8" : SL.textPrimary} style={{ transform: [{ scaleX: -1 }] }} />
      {count > 0 ? (
        <View style={styles.cartBadge}>
          <Text style={styles.cartBadgeText}>{count}</Text>
        </View>
      ) : null}
    </TouchableOpacity>
  );
}

export const experienceOverviewStyles = StyleSheet.create({
  card: {
    backgroundColor: SL.cardBg,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    padding: 14,
    marginTop: 12,
  },
  cardDark: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
});

const styles = StyleSheet.create({
  card: experienceOverviewStyles.card,
  cardDark: experienceOverviewStyles.cardDark,
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  headerOpen: {
    marginBottom: 8,
  },
  icon: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 1,
    gap: 10,
  },
  titleHit: {
    flexShrink: 1,
  },
  title: {
    fontSize: 15,
    fontWeight: "800",
    color: SL.textPrimary,
  },
  titleDark: {
    color: "#ffffff",
  },
  headerSpacer: {
    flex: 1,
  },
  addHit: {
    flexShrink: 0,
    transform: [{ translateY: -3 }],
  },
  addPlus: {
    color: SL.blue,
    fontSize: 28,
    fontWeight: "300",
    lineHeight: 28,
    includeFontPadding: false,
  },
  cartButton: {
    justifyContent: "center",
    alignItems: "center",
  },
  cartBadge: {
    position: "absolute",
    top: -6,
    right: -8,
    backgroundColor: "#FF3B30",
    borderRadius: 10,
    minWidth: 18,
    height: 18,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 4,
  },
  cartBadgeText: {
    color: "#fff",
    fontSize: 11,
    fontWeight: "bold",
  },
});
