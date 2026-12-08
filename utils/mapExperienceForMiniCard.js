/**
 * Normalize experience rows for MiniCard / ProfileOverview current-job title.
 * Accepts ProfileScreen shape or raw API `experience_info` rows.
 */
export function mapExperienceForMiniCard(experienceInfo) {
  let list = experienceInfo;
  if (list == null || list === "") return [];
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  return list.map((exp) => {
    const endDate = exp.endDate || exp.profile_experience_end_date || "";
    return {
      title: exp.title || exp.profile_experience_position || "",
      company: exp.company || exp.profile_experience_company_name || "",
      endDate,
      isCurrent:
        exp.isCurrent === true ||
        exp.isCurrent === 1 ||
        exp.isCurrent === "1" ||
        String(endDate).trim().toLowerCase() === "present",
      isPublic: exp.isPublic !== undefined ? !!exp.isPublic : exp.profile_experience_is_public === 1 || exp.profile_experience_is_public === true,
    };
  });
}

/** Title line for Current Job only; blank if none marked current. */
export function getCurrentJobTitleLine(experience) {
  const list = Array.isArray(experience) ? experience : [];
  const current = list.find((e) => e?.isPublic !== false && (e.isCurrent === true || e.isCurrent === 1 || e.isCurrent === "1" || String(e?.endDate || "").trim().toLowerCase() === "present") && (e.title || e.company));
  if (!current) return "";
  const title = String(current.title || "").trim();
  const company = String(current.company || "").trim();
  if (title && company) return `${title} at ${company}`;
  return title || company || "";
}
