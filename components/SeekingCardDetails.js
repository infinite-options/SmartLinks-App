import React from "react";
import { View, Text, StyleSheet, Platform } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRoute } from "@react-navigation/native";
import { formatDateTimeForDisplay } from "../utils/profileDateTime";
import { formatExpertiseModeForDisplay } from "../utils/expertiseMode";
import { getSeekingCardLayout, seekingCardHasDetails } from "../utils/seekingDisplayLines";
import NoBountyIcon from "./NoBountyIcon";
import BountyInfoTooltip from "./BountyInfoTooltip";
import ProfileItemAttributeBadges from "./ProfileItemAttributeBadges";

function MetricBox({ columnLabel, value, subtext, darkMode, align = "left", softSurfaceColor = null }) {
  const alignStyle = align === "center" ? styles.metricAlignCenter : align === "right" ? styles.metricAlignRight : null;
  const alignTextStyle = align === "center" ? styles.metricTextCenter : align === "right" ? styles.metricTextRight : null;
  const showNoBounty = columnLabel === "Bounty" && !value && !subtext;
  if (!value && !subtext && !showNoBounty) return null;
  const isBounty = columnLabel === "Bounty";
  return (
    <View
      style={[
        styles.metricBox,
        darkMode && styles.metricBoxDark,
        softSurfaceColor && !darkMode ? { backgroundColor: softSurfaceColor } : null,
        alignStyle,
      ]}
    >
      <View style={[styles.metricLabelRow, alignStyle]}>
        <Text style={[styles.metricLabel, darkMode && styles.metricLabelDark, isBounty && styles.metricLabelWithInfo]}>{columnLabel}</Text>
        {isBounty ? <BountyInfoTooltip perspective='referrer' darkMode={darkMode} placement={align === "right" ? "left" : "right"} /> : null}
      </View>
      {showNoBounty ? (
        <NoBountyIcon darkMode={darkMode} />
      ) : value ? (
        <Text
          style={[styles.metricValue, darkMode && styles.metricValueDark, alignStyle, alignTextStyle]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.75}
        >
          {value}
        </Text>
      ) : null}
      {subtext ? <Text style={[styles.metricSubtext, darkMode && styles.metricSubtextDark, alignStyle]}>{subtext}</Text> : null}
    </View>
  );
}

const METRIC_ALIGN = {
  Rate: "left",
  "Desired Qty": "center",
  Bounty: "right",
};

/** Seeking metrics (2–3 columns), schedule, and location — matches profile/search card mockup. */
export default function SeekingCardDetails({ seeking, darkMode = false, style, metaTextStyle, aboveBounty = null, softSurfaceColor = null, softLineColor = null }) {
  const layout = getSeekingCardLayout(seeking);
  // Opened from the Feed (or the map / a shared link): the facts card above already shows the place and
  // In-Person / Online, so only the dates stay here. Opened anywhere else, everything shows as before.
  const route = useRoute();
  const placeShownAbove = !!route?.params?.feedItem;
  const hasDates = !!(layout.whenWhere.start || layout.whenWhere.end);
  const showWhenWhere = layout.whenWhere.hasContent && (!placeShownAbove || hasDates);
  if (!seekingCardHasDetails(layout)) return null;

  const rowTextStyle = [styles.metaRowText, darkMode && styles.metaRowTextDark, metaTextStyle];
  const modeLabel = formatExpertiseModeForDisplay(layout.whenWhere.mode) || String(layout.whenWhere.mode || "").trim();
  const scheduleText = [
    layout.whenWhere.start ? formatDateTimeForDisplay(layout.whenWhere.start) : "—",
    layout.whenWhere.start && layout.whenWhere.end ? " → " : "",
    layout.whenWhere.end ? formatDateTimeForDisplay(layout.whenWhere.end) : "",
  ].join("");

  return (
    <View style={[styles.container, style]}>
      {layout.metrics.length > 0 ? (
        <View>
          {aboveBounty ? <View style={styles.aboveBounty}>{aboveBounty}</View> : null}
          <View style={styles.metricsRow}>
            {layout.metrics.map((col) => (
              <MetricBox
                key={col.label}
                columnLabel={col.label}
                value={col.value}
                subtext={col.subtext}
                darkMode={darkMode}
                align={METRIC_ALIGN[col.label] || "left"}
                softSurfaceColor={softSurfaceColor}
              />
            ))}
          </View>
        </View>
      ) : aboveBounty ? (
        <View style={styles.aboveBounty}>{aboveBounty}</View>
      ) : null}

      {showWhenWhere ? (
        <View
          style={[
            styles.whenWhereSection,
            darkMode && styles.whenWhereSectionDark,
            softLineColor && !darkMode ? { borderTopColor: softLineColor } : null,
          ]}
        >
          {layout.whenWhere.start || layout.whenWhere.end ? (
            <View style={styles.whenWhereLine}>
              <Ionicons name='calendar-outline' size={14} color={darkMode ? "#999" : "#666"} style={styles.lineIcon} />
              <Text style={rowTextStyle}>{scheduleText}</Text>
            </View>
          ) : null}
          {!placeShownAbove && (layout.whenWhere.location || modeLabel) ? (
            <View style={[styles.whenWhereLine, styles.whenWhereLocationRow, (layout.whenWhere.start || layout.whenWhere.end) && styles.whenWhereLineSpaced]}>
              {layout.whenWhere.location ? (
                <View style={styles.locationCluster}>
                  <Ionicons name='location-outline' size={14} color={darkMode ? "#999" : "#666"} style={styles.lineIcon} />
                  <Text style={rowTextStyle}>{layout.whenWhere.location}</Text>
                </View>
              ) : (
                <View style={styles.locationCluster} />
              )}
              {modeLabel ? (
                <View
                  style={[
                    styles.modeBadge,
                    darkMode && styles.modeBadgeDark,
                    softSurfaceColor && !darkMode ? { backgroundColor: softSurfaceColor } : null,
                  ]}
                >
                  <Text style={[styles.modeBadgeText, darkMode && styles.modeBadgeTextDark]}>{modeLabel}</Text>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}

      {layout.attributeBadges?.length || layout.refundPolicyLine ? (
        <View
          style={[
            styles.fulfillmentSection,
            darkMode && styles.fulfillmentSectionDark,
            softLineColor && !darkMode ? { borderTopColor: softLineColor } : null,
          ]}
        >
          {layout.attributeBadges?.length ? (
            <ProfileItemAttributeBadges badges={layout.attributeBadges} darkMode={darkMode} softSurfaceColor={softSurfaceColor} />
          ) : null}
          {layout.refundPolicyLine ? (
            <Text style={[styles.refundPolicyLine, rowTextStyle]} numberOfLines={3}>
              Refund policy: {layout.refundPolicyLine}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginTop: 10,
    gap: 0,
  },
  aboveBounty: {
    alignItems: "flex-end",
    marginBottom: 6,
  },
  metricsRow: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: Platform.OS === "web" ? 10 : 6,
  },
  metricBox: {
    flex: 1,
    minWidth: 0,
    backgroundColor: "#f7f7f8",
    borderRadius: 10,
    paddingVertical: Platform.OS === "web" ? 12 : 10,
    paddingHorizontal: Platform.OS === "web" ? 14 : 8,
  },
  metricBoxDark: {
    backgroundColor: "#2a2a2a",
  },
  metricLabel: {
    fontSize: 12,
    color: "#888",
    marginBottom: 4,
  },
  metricLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginBottom: 4,
    zIndex: 2,
  },
  metricLabelWithInfo: {
    marginBottom: 0,
  },
  metricLabelDark: {
    color: "#aaa",
  },
  metricValue: {
    fontSize: Platform.OS === "web" ? 22 : 20,
    fontWeight: "700",
    color: "#111",
    lineHeight: Platform.OS === "web" ? 28 : 24,
  },
  metricValueDark: {
    color: "#f5f5f5",
  },
  metricSubtext: {
    fontSize: 12,
    color: "#888",
    marginTop: 4,
  },
  metricSubtextDark: {
    color: "#aaa",
  },
  metricAlignCenter: {
    alignItems: "center",
  },
  metricAlignRight: {
    alignItems: "flex-end",
  },
  metricTextCenter: {
    width: "100%",
    textAlign: "center",
  },
  metricTextRight: {
    width: "100%",
    textAlign: "right",
  },
  whenWhereSection: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#e0e0e0",
    gap: 6,
  },
  whenWhereSectionDark: {
    borderTopColor: "#404040",
  },
  whenWhereLine: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
  },
  whenWhereLineSpaced: {
    marginTop: 2,
  },
  whenWhereLocationRow: {
    justifyContent: "space-between",
    gap: 8,
  },
  locationCluster: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
    minWidth: 0,
  },
  lineIcon: {
    marginRight: 6,
  },
  modeBadge: {
    backgroundColor: "#e8f0fe",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    flexShrink: 0,
  },
  modeBadgeDark: {
    backgroundColor: "#1e3a5f",
  },
  modeBadgeText: {
    fontSize: 12,
    color: "#1a56db",
    fontWeight: "500",
  },
  modeBadgeTextDark: {
    color: "#93c5fd",
  },
  metaRowText: {
    fontSize: 13,
    color: "#666",
    flexShrink: 1,
  },
  metaRowTextDark: {
    color: "#999",
  },
  fulfillmentSection: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#e0e0e0",
    gap: 8,
  },
  fulfillmentSectionDark: {
    borderTopColor: "#404040",
  },
  refundPolicyLine: {
    fontSize: 13,
    color: "#666",
  },
});
