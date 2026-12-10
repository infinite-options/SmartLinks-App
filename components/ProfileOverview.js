import React, { useMemo, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Linking, Image, Platform, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { SL } from "../config/smartLinksTheme";
import { sanitizeText } from "../utils/textSanitizer";
import MiniCard from "./MiniCard";
import { ResumeThumbnail } from "./ResumeQuickLook";
import { mapSocialLinksForMiniCard, formatSocialUrlLabel } from "../utils/mapSocialLinksForMiniCard";
import { resolvePersonalDisplayFlag, PERSONAL_AUDIENCE_KEYS } from "../utils/profileAudience";

function formatResumeSize(bytes) {
  if (bytes == null || bytes === "") return "";
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export const PROFILE_TABS = [
  { key: "overview", label: "Overview" },
  { key: "experience", label: "Experience" },
  { key: "capabilities", label: "Capabilities" },
  { key: "needs", label: "Needs" },
  { key: "events", label: "Events" },
  { key: "businesses", label: "Businesses" },
  { key: "reviews", label: "Reviews" },
];

function StatCell({ icon, iconSource, value, label, iconColor = SL.blue, hint, onPress }) {
  const content = (
    <>
      {iconSource ? (
        <Image source={iconSource} style={styles.statIconImage} resizeMode='contain' tintColor={iconColor} />
      ) : (
        <Ionicons name={icon} size={16} color={iconColor} />
      )}
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </>
  );
  if (typeof onPress !== "function") {
    return (
      <View style={styles.statCell} accessibilityLabel={`${label}: ${value}`} accessibilityHint={hint} accessibilityRole='text'>
        {content}
      </View>
    );
  }
  return (
    <TouchableOpacity
      style={styles.statCell}
      onPress={onPress}
      accessibilityRole='button'
      accessibilityLabel={`${label}: ${value}`}
      accessibilityHint={hint}
      activeOpacity={0.7}
    >
      {content}
    </TouchableOpacity>
  );
}

function checklistLabel(item) {
  if (item == null) return "";
  if (typeof item === "string") return item;
  return String(item.title || item.label || "").trim();
}

function SectionAddButton({ onPress, label }) {
  if (typeof onPress !== "function") return null;
  return (
    <TouchableOpacity
      onPress={onPress}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      accessibilityRole='button'
      accessibilityLabel={label || "Edit section"}
      activeOpacity={0.7}
      style={styles.sectionAddHit}
    >
      <Text style={styles.sectionAddPlus}>+</Text>
    </TouchableOpacity>
  );
}

function SectionTitle({ title, titleStyle, numberOfLines, onAdd, addLabel, style }) {
  return (
    <View style={[styles.sectionTitleRow, style]}>
      <Text style={titleStyle} numberOfLines={numberOfLines}>
        {title}
      </Text>
      <SectionAddButton onPress={onAdd} label={addLabel} />
    </View>
  );
}

function ChecklistCard({ title, icon, iconColor, softBg, items, emptyText, checkColor, onItemPress, onAdd, addLabel, fullWidth }) {
  return (
    <View style={[styles.splitCard, fullWidth && styles.splitCardStacked]}>
      <View style={styles.splitHeader}>
        <View style={[styles.splitIconWrap, { backgroundColor: softBg }]}>
          <Ionicons name={icon} size={16} color={iconColor} />
        </View>
        <SectionTitle
          title={title}
          titleStyle={styles.splitTitle}
          numberOfLines={2}
          onAdd={onAdd}
          addLabel={addLabel || `Edit ${title}`}
          style={styles.splitTitleSlot}
        />
      </View>
      {items.length === 0 ? (
        <Text style={styles.emptySplit}>{emptyText}</Text>
      ) : (
        items.map((item, idx) => {
          const label = checklistLabel(item);
          const rowKey = `${typeof item === "object" && item?.uid ? item.uid : label}-${idx}`;
          const row = (
            <>
              <Ionicons name='checkmark-circle' size={16} color={checkColor} style={{ marginTop: 1 }} />
              <Text style={styles.checkText} numberOfLines={2}>
                {label}
              </Text>
            </>
          );
          if (onItemPress) {
            return (
              <TouchableOpacity
                key={rowKey}
                style={styles.checkRow}
                onPress={() => onItemPress(item, idx)}
                activeOpacity={0.7}
                accessibilityRole='button'
                accessibilityLabel={label}
              >
                {row}
              </TouchableOpacity>
            );
          }
          return (
            <View key={rowKey} style={styles.checkRow}>
              {row}
            </View>
          );
        })
      )}
    </View>
  );
}

/**
 * SmartLinks360 Profile Overview — identity, stats, tabs, about/offer/need/interests/share.
 */
export default function ProfileOverview({
  user,
  isCurrentUserProfile,
  activeTab,
  onTabChange,
  onEditProfile,
  /** Own-profile only: open Edit Profile focused on a section key (profile, interests, capabilities, …). */
  onEditSection,
  /** Opens the Connections page from the Links stat. */
  onLinksPress,
  /** Opens the Events page from the Events stat. */
  onEventsPress,
  stats,
  offerTitles = [],
  needTitles = [],
  /** Called with the checklist item (string or { uid, title, ... }) when a row is pressed. */
  onOfferItemPress,
  onNeedItemPress,
  interestTags = [],
  /** Saved resume file state for Overview when Visible: { name, size, isPdf, previewUrl }. */
  resume = null,
  onViewResume,
  websiteUrl,
  showOnline = true,
  /** When true, only the identity card is rendered (for Edit Profile live preview). */
  identityOnly = false,
  /** Optional content under the MiniCard avatar (e.g. Visible/Hide + Upload in Edit Profile). */
  underAvatar: underAvatarProp = null,
  /** Soft fill for pills / inset surfaces (Profile palette experiment). */
  softSurfaceColor = null,
  /** Divider color matching the page background. */
  softLineColor = null,
  /** Per-tab whether there is visible content; missing keys default to true. */
  tabHasContent = null,
  /** Rendered under the tab pills (e.g. Connect path + Connect/Message/Report) and above Overview sections. */
  belowTabs = null,
}) {
  const canEditSections = isCurrentUserProfile && typeof onEditSection === "function";
  const [aboutExpanded, setAboutExpanded] = useState(false);
  const hasInterestTags = (interestTags || []).length > 0;
  const showInterestsSection = canEditSections || hasInterestTags;
  const showResumeSection = !!(resume || canEditSections);

  const shortBio = sanitizeText(user?.shortBio) || "";
  const bioPreview = aboutExpanded || shortBio.length <= 160 ? shortBio : `${shortBio.slice(0, 160).trim()}…`;
  const profileFirstName = sanitizeText(user?.firstName || user?.first_name || "").trim();
  const aboutCardTitle = isCurrentUserProfile || !profileFirstName ? "About Me" : `About ${profileFirstName}`;
  const { width: windowWidth } = useWindowDimensions();
  // Phones, and any window under 600px, stack the boxes so each uses the full width.
  const offerNeedStacked = Platform.OS !== "web" || windowWidth < 600;
  const offerCardTitle = isCurrentUserProfile || !profileFirstName ? "What I Can Offer" : `What ${profileFirstName} Can Offer`;
  const needCardTitle = isCurrentUserProfile || !profileFirstName ? "What I Need" : `What ${profileFirstName} Needs`;
  const possessive = profileFirstName ? (profileFirstName.endsWith("s") || profileFirstName.endsWith("S") ? `${profileFirstName}'` : `${profileFirstName}'s`) : "";
  const interestsCardTitle = isCurrentUserProfile || !possessive ? "My Interests" : `${possessive} Interests`;
  const resumeCardTitle = isCurrentUserProfile || !possessive ? "My Resume" : `${possessive} Resume`;

  // Prefer LinkedIn / website from prop so Edit preview can inject live form URL.
  const miniCardUser = websiteUrl ? { ...user, linkedin: websiteUrl || user?.linkedin } : user;

  const socialLinks = useMemo(() => {
    const socialFlag = resolvePersonalDisplayFlag(user?.socialLinksIsPublic, user, PERSONAL_AUDIENCE_KEYS.social);
    const socialLinksIsPublic =
      socialFlag ||
      (user?.socialLinksIsPublic == null &&
        (Array.isArray(user?.socialLinks) || Array.isArray(user?.links_info) || user?.social_links || user?.linkedin || websiteUrl));
    if (!socialLinksIsPublic) return [];
    return mapSocialLinksForMiniCard(miniCardUser);
  }, [user, miniCardUser, websiteUrl]);

  // Edit Profile sits upper-right next to the name (not under the photo).
  const editAccessory =
    underAvatarProp == null && isCurrentUserProfile && onEditProfile ? (
      <TouchableOpacity style={styles.editBtn} onPress={onEditProfile} accessibilityRole='button' accessibilityLabel='Edit Profile'>
        <Ionicons name='pencil' size={12} color={SL.blue} />
        <Text style={styles.editBtnText}>Edit Profile</Text>
      </TouchableOpacity>
    ) : null;

  const openSocialUrl = (url) => {
    const raw = String(url || "").trim();
    if (!raw) return;
    const href = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    Linking.openURL(href).catch(() => {});
  };

  return (
    <View style={styles.root}>
      {/* Identity — name/title above photo; Edit upper-right; details beside avatar */}
      <View style={styles.identityCard}>
        <MiniCard
          user={miniCardUser}
          embedded
          avatarSize={88}
          nameAboveImage
          showSocialLinks={false}
          showOnline={showOnline && isCurrentUserProfile}
          headerAccessory={editAccessory}
          underAvatar={underAvatarProp}
        />

        {/* Stats — single row on all screen sizes */}
        {!identityOnly ? (
          <View style={[styles.statsRow, softLineColor ? { borderTopColor: softLineColor } : null]}>
            <StatCell
              iconSource={require("../assets/connect.png")}
              value={stats?.connections ?? "—"}
              label='Links'
              hint='Level 1 people in your Circles'
              onPress={onLinksPress}
            />
            <StatCell icon='calendar-outline' value={stats?.events ?? "—"} label='Events' hint='Events you have attended' onPress={onEventsPress} />
            <StatCell
              icon='git-network-outline'
              value={stats?.introductions ?? "—"}
              label='Introductions'
              hint='People you connected with each other'
            />
            <StatCell
              icon='cash-outline'
              value={stats?.bounties ?? stats?.referred ?? "—"}
              label='Bounties'
              hint='Bounties you have earned or paid'
            />
            <StatCell
              icon='compass-outline'
              value={stats?.suggested ?? "—"}
              label='Suggested'
              hint='SmartLinks360 or someone in your network thinks you should meet someone'
            />
            <StatCell
              icon='chatbubble-ellipses-outline'
              value={stats?.reviews ?? "—"}
              label='Reviews'
              hint='Reviews you have left'
            />
          </View>
        ) : null}
      </View>

      {identityOnly ? null : (
      <>
      {/* Tabs */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabsRow}>
        {PROFILE_TABS.map((tab) => {
          const active = activeTab === tab.key;
          const hasContent = tabHasContent == null || tabHasContent[tab.key] !== false;
          const empty = !hasContent && !active;
          const disabled = empty;
          return (
            <TouchableOpacity
              key={tab.key}
              style={[styles.tabPill, active && styles.tabPillActive, empty && styles.tabPillEmpty]}
              onPress={() => {
                if (disabled) return;
                onTabChange?.(tab.key);
              }}
              disabled={disabled}
              accessibilityRole='tab'
              accessibilityState={{ selected: active, disabled }}
              accessibilityHint={empty ? "No information in this section yet" : undefined}
            >
              <Text style={[styles.tabText, active && styles.tabTextActive, empty && styles.tabTextEmpty]}>{tab.label}</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {belowTabs}

      {activeTab === "overview" ? (
        <View style={styles.overviewBody}>
          {/* About Me — bio + social links */}
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <View style={[styles.splitIconWrap, { backgroundColor: SL.blueSoft }]}>
                <Ionicons name='person' size={16} color={SL.blue} />
              </View>
              <SectionTitle
                title={aboutCardTitle}
                titleStyle={styles.cardTitle}
                onAdd={canEditSections ? () => onEditSection("profile") : undefined}
                addLabel='Edit About Me'
              />
            </View>
            {shortBio ? (
              <>
                <Text style={styles.aboutText}>{bioPreview}</Text>
                {shortBio.length > 160 ? (
                  <TouchableOpacity style={styles.showMore} onPress={() => setAboutExpanded((v) => !v)}>
                    <Text style={styles.showMoreText}>{aboutExpanded ? "Show Less" : "Show More"}</Text>
                    <Ionicons name={aboutExpanded ? "chevron-up" : "chevron-down"} size={14} color={SL.blue} />
                  </TouchableOpacity>
                ) : null}
              </>
            ) : (
              <Text style={styles.emptySplit}>{isCurrentUserProfile ? "Add a short bio in Edit Profile." : "No bio yet."}</Text>
            )}
            {canEditSections || socialLinks.length > 0 ? (
              <View
                style={[
                  styles.aboutSocialBlock,
                  styles.aboutSocialBlockSpaced,
                  softLineColor ? { borderTopColor: softLineColor } : null,
                ]}
              >
                <View style={styles.aboutSocialHeader}>
                  <View style={[styles.splitIconWrap, { backgroundColor: SL.blueSoft }]}>
                    <Ionicons name='share-social' size={16} color={SL.blue} />
                  </View>
                  <SectionTitle
                    title='Social Media'
                    titleStyle={styles.cardTitle}
                    onAdd={canEditSections ? () => onEditSection("social") : undefined}
                    addLabel='Edit Social Media'
                  />
                </View>
                {socialLinks.length > 0 ? (
                  socialLinks.map((link) => {
                    const title = String(link.title || link.label || "").trim();
                    // Title preferred; fall back to URL text only when title is empty.
                    const displayText = title || formatSocialUrlLabel(link.url);
                    return (
                      <TouchableOpacity
                        key={`${link.platform}-${title}-${link.url}`}
                        style={styles.aboutSocialRow}
                        onPress={() => openSocialUrl(link.url)}
                        accessibilityRole='link'
                        accessibilityLabel={displayText}
                      >
                        <Ionicons name={link.icon} size={18} color={SL.blue} />
                        <Text style={[styles.aboutSocialTitle, { flex: 1 }]} numberOfLines={2}>
                          {displayText}
                        </Text>
                        <Ionicons name='open-outline' size={14} color={SL.textMuted} />
                      </TouchableOpacity>
                    );
                  })
                ) : (
                  <Text style={styles.emptySplit}>Tap + to add social links.</Text>
                )}
              </View>
            ) : null}
          </View>

          {/* Offer / Need — stacked on phones and windows under 600px; side by side when wider. */}
          <View style={[styles.splitRow, offerNeedStacked && styles.splitRowStacked]}>
            <ChecklistCard
              title={offerCardTitle}
              icon='briefcase'
              iconColor={SL.green}
              softBg={SL.greenSoft}
              checkColor={SL.green}
              items={offerTitles.slice(0, 4)}
              onItemPress={onOfferItemPress}
              onAdd={canEditSections ? () => onEditSection("capabilities") : undefined}
              addLabel='Add Offering'
              emptyText={isCurrentUserProfile ? "Tap + to add an offering." : "Nothing listed."}
              fullWidth={offerNeedStacked}
            />
            <ChecklistCard
              title={needCardTitle}
              icon='locate'
              iconColor={SL.orange}
              softBg={SL.orangeSoft}
              checkColor={SL.orange}
              items={needTitles.slice(0, 4)}
              onItemPress={onNeedItemPress}
              onAdd={canEditSections ? () => onEditSection("seeking") : undefined}
              addLabel='Add Need'
              emptyText={isCurrentUserProfile ? "Tap + to add a need." : "Nothing listed."}
              fullWidth={offerNeedStacked}
            />
          </View>

          {/* Interests — hide empty card from other viewers */}
          {showInterestsSection ? (
            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <View style={[styles.splitIconWrap, { backgroundColor: SL.blueSoft }]}>
                  <Ionicons name='star' size={16} color={SL.blue} />
                </View>
                <SectionTitle
                  title={interestsCardTitle}
                  titleStyle={styles.cardTitle}
                  onAdd={canEditSections ? () => onEditSection("interests") : undefined}
                  addLabel='Edit Interests'
                />
              </View>
              {hasInterestTags ? (
                <View style={styles.tagsWrap}>
                  {interestTags.slice(0, 5).map((tag) => (
                    <View key={tag} style={[styles.tagPill, softSurfaceColor ? { backgroundColor: softSurfaceColor } : null]}>
                      <Text style={styles.tagText}>{tag}</Text>
                    </View>
                  ))}
                  {interestTags.length > 5 ? (
                    <View style={[styles.tagPill, softSurfaceColor ? { backgroundColor: softSurfaceColor } : null]}>
                      <Text style={styles.tagText}>+{interestTags.length - 5}</Text>
                    </View>
                  ) : null}
                </View>
              ) : (
                <Text style={styles.emptySplit}>Tap + to add interests.</Text>
              )}
            </View>
          ) : null}

          {/* Resume — visible file, or empty card with + for the profile owner */}
          {showResumeSection ? (
            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <View style={[styles.splitIconWrap, { backgroundColor: SL.blueSoft }]}>
                  <Ionicons name='document-text' size={16} color={SL.blue} />
                </View>
                <SectionTitle
                  title={resumeCardTitle}
                  titleStyle={styles.cardTitle}
                  onAdd={canEditSections ? () => onEditSection("resume") : undefined}
                  addLabel='Edit Resume'
                />
              </View>
              {resume ? (
                <TouchableOpacity
                  style={styles.resumeRow}
                  onPress={onViewResume}
                  activeOpacity={0.75}
                  accessibilityRole='button'
                  accessibilityLabel={`View resume ${resume.name || ""}`.trim()}
                >
                  <ResumeThumbnail file={resume} />
                  <View style={styles.resumeMeta}>
                    <Text style={styles.resumeName} numberOfLines={2}>
                      {resume.name || "Resume"}
                    </Text>
                    {!!formatResumeSize(resume.size) ? (
                      <Text style={styles.resumeSize}>{formatResumeSize(resume.size)}</Text>
                    ) : null}
                    <Text style={styles.resumeViewLink}>View</Text>
                  </View>
                  <Ionicons name='open-outline' size={16} color={SL.textMuted} />
                </TouchableOpacity>
              ) : (
                <Text style={styles.emptySplit}>Tap + to add a resume.</Text>
              )}
            </View>
          ) : null}

        </View>
      ) : null}
      </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 14,
  },
  identityCard: {
    backgroundColor: SL.cardBg,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    padding: 16,
    gap: 16,
  },
  editBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: SL.blue,
    backgroundColor: SL.white,
    flexShrink: 0,
  },
  editBtnText: {
    color: SL.blue,
    fontSize: 11,
    fontWeight: "700",
  },
  statsRow: {
    flexDirection: "row",
    flexWrap: "nowrap",
    justifyContent: "space-between",
    alignItems: "flex-start",
    borderTopWidth: 4,
    borderTopColor: SL.cardBorder,
    paddingTop: 12,
    gap: 2,
  },
  statIconImage: {
    width: 16,
    height: 16,
  },
  statCell: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    alignItems: "center",
    gap: 1,
    minWidth: 0,
    paddingHorizontal: 1,
  },
  statValue: {
    fontSize: 13,
    fontWeight: "800",
    color: SL.textPrimary,
  },
  statLabel: {
    fontSize: 8,
    lineHeight: 10,
    color: SL.textMuted,
    textAlign: "center",
  },
  tabsRow: {
    gap: 8,
    paddingVertical: 2,
    alignItems: "center",
  },
  tabPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: "#F1F6FC",
    borderWidth: 1.5,
    borderColor: "transparent",
  },
  tabPillActive: {
    backgroundColor: SL.navyDeep,
    borderColor: "#3A6FA8",
  },
  tabPillEmpty: {
    backgroundColor: "#E8ECF0",
    borderColor: "transparent",
    opacity: 0.55,
  },
  tabText: {
    fontSize: 12,
    fontWeight: "600",
    color: SL.navyDeep,
  },
  tabTextActive: {
    color: SL.white,
  },
  tabTextEmpty: {
    color: "#8A939E",
  },
  overviewBody: {
    gap: 12,
  },
  card: {
    backgroundColor: SL.cardBg,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    padding: 14,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 8,
  },
  cardTitle: {
    flexShrink: 1,
    fontSize: 15,
    fontWeight: "800",
    color: SL.textPrimary,
  },
  sectionTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 1,
    gap: 10,
  },
  sectionAddHit: {
    flexShrink: 0,
    transform: [{ translateY: -3 }],
  },
  sectionAddPlus: {
    color: SL.blue,
    fontSize: 28,
    fontWeight: "300",
    lineHeight: 28,
    includeFontPadding: false,
  },
  aboutText: {
    fontSize: 15,
    lineHeight: 22,
    color: SL.textSecondary,
  },
  aboutSocialBlock: {
    gap: 8,
  },
  aboutSocialBlockSpaced: {
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 4,
    borderTopColor: SL.cardBorder,
  },
  aboutSocialHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 2,
  },
  aboutSocialRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  aboutSocialTitle: {
    fontSize: 15,
    color: SL.textPrimary,
    fontWeight: "700",
  },
  showMore: {
    marginTop: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  showMoreText: {
    color: SL.blue,
    fontWeight: "700",
    fontSize: 13,
  },
  splitRow: {
    flexDirection: "row",
    flexWrap: "nowrap",
    alignItems: "stretch",
    width: "100%",
    gap: 10,
  },
  splitRowStacked: {
    flexDirection: "column",
  },
  splitCard: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    backgroundColor: SL.cardBg,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    padding: 12,
    minHeight: 160,
  },
  splitCardStacked: {
    flexBasis: "auto",
    flexGrow: 0,
    width: "100%",
    alignSelf: "stretch",
  },
  splitHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 10,
    minWidth: 0,
  },
  splitIconWrap: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  splitTitleSlot: {
    flex: 1,
    minWidth: 0,
  },
  splitTitle: {
    flexShrink: 1,
    minWidth: 0,
    fontSize: 15,
    fontWeight: "800",
    color: SL.textPrimary,
  },
  checkRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 6,
    marginBottom: 8,
  },
  checkText: {
    flex: 1,
    minWidth: 0,
    fontSize: 15,
    lineHeight: 22,
    color: SL.textSecondary,
  },
  emptySplit: {
    fontSize: 12,
    color: SL.textMuted,
    fontStyle: "italic",
  },
  tagsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  tagPill: {
    backgroundColor: SL.blueSoft,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  resumeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  resumeMeta: {
    flex: 1,
    minWidth: 0,
  },
  resumeName: {
    fontSize: 15,
    fontWeight: "700",
    color: SL.textPrimary,
  },
  resumeSize: {
    marginTop: 2,
    fontSize: 12,
    color: SL.textMuted,
  },
  resumeViewLink: {
    marginTop: 6,
    fontSize: 15,
    fontWeight: "700",
    color: SL.blue,
  },
  tagText: {
    color: SL.blue,
    fontWeight: "400",
    fontSize: 15,
  },
});
