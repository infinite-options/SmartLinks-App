/**
 * Shared LinkedIn / resume import merge for Experience + Education.
 * Used by Edit Profile Details (and can replace the inlined copy in EditProfileScreen later).
 */

export const toImportedExperienceItem = (e) => ({
  company: e.company || "",
  title: e.title || "",
  description: e.description || "",
  startDate: e.startDate || "",
  endDate: e.endDate || "",
  isCurrent: !!e.isCurrent,
  isPublic: true,
  profile_experience_image: e.logo || "",
  profile_experience_image_is_public: 1,
  _jobNewImageUri: "",
  _jobWebImageFile: null,
  _jobOriginalImage: "",
  _jobDeleteImageUrl: "",
  _jobImageError: false,
});

export const toImportedEducationItem = (e) => ({
  school: e.school || "",
  degree: e.degree || "",
  startDate: e.startDate || "",
  endDate: e.endDate || "",
  isCurrent: !!e.isCurrent,
  isPublic: true,
  profile_education_image: e.logo || "",
  profile_education_image_is_public: 1,
  _eduNewImageUri: "",
  _eduWebImageFile: null,
  _eduOriginalImage: "",
  _eduDeleteImageUrl: "",
  _eduImageError: false,
});

const normalizeOrgName = (name) =>
  String(name || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(inc|llc|ltd|limited|corp|corporation|co|company|pvt|private|plc|gmbh|the)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export const experienceKey = (x) =>
  `${normalizeOrgName(x.company)}|${
    x.startDate ||
    String(x.title || "")
      .toLowerCase()
      .trim()
  }`;

export const educationKey = (x) =>
  `${normalizeOrgName(x.school)}|${
    String(x.endDate || "").slice(-4) ||
    String(x.degree || "")
      .toLowerCase()
      .trim()
  }`;

export const isFilledExperience = (x) => x.profile_experience_uid || x.company || x.title;
export const isFilledEducation = (x) => x.profile_education_uid || x.school || x.degree;

export const clearImportMarks = (list) =>
  (list || []).map(({ _importStatus, _importBatch, _importAdded, _importUndo, _importPrevStatus, ...rest }) => rest);

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export const foundNewMessage = ({ newJobs, newSchools, updates }) => {
  const parts = [
    newJobs && plural(newJobs, "new job", "new jobs"),
    newSchools && plural(newSchools, "new school", "new schools"),
    updates && plural(updates, "update", "updates"),
  ].filter(Boolean);
  if (!parts.length) return "Already up to date.";
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0];
  return `Found ${list}.`;
};

export function mergeImportedItems(existing, incoming, keyOf, isFilled, updatesFor, batchId) {
  const list = (existing || []).filter(isFilled);
  const indexByKey = new Map(list.map((item, i) => [keyOf(item), i]));
  let addedCount = 0;
  let updatedCount = 0;
  for (const item of incoming) {
    const key = keyOf(item);
    const i = indexByKey.get(key);
    if (i === undefined) {
      indexByKey.set(key, list.length);
      list.push({ ...item, _importStatus: "new", _importBatch: batchId, _importAdded: { ...item } });
      addedCount += 1;
      continue;
    }
    const current = list[i];
    const changes = updatesFor(current, item);
    if (Object.keys(changes).length > 0) {
      const undo = {};
      for (const field of Object.keys(changes)) undo[field] = { before: current[field], after: changes[field] };
      list[i] = {
        ...current,
        ...changes,
        _importStatus: current._importStatus || "updated",
        _importPrevStatus: current._importStatus,
        _importBatch: batchId,
        _importUndo: undo,
      };
      updatedCount += 1;
    }
  }
  return { list, addedCount, updatedCount };
}

const editedSinceImport = (item) => Object.keys(item._importAdded || {}).some((field) => item[field] !== item._importAdded[field]);

export function undoImportBatch(list, batchId) {
  return (list || []).flatMap((item) => {
    if (item._importBatch !== batchId) return [item];
    const { _importBatch, _importAdded, _importUndo, _importPrevStatus, ...rest } = item;
    if (item._importStatus === "new" && _importAdded) {
      return editedSinceImport(item) ? [{ ...rest, _importStatus: undefined }] : [];
    }
    for (const [field, { before, after }] of Object.entries(_importUndo || {})) {
      if (rest[field] === after) rest[field] = before;
    }
    rest._importStatus = _importPrevStatus;
    return [rest];
  });
}

const monthIndex = (date) => {
  const text = String(date || "").trim();
  const m = /^(\d{1,2})\/(\d{4})$/.exec(text);
  if (m) return Number(m[2]) * 12 + Number(m[1]);
  return /^\d{4}$/.test(text) ? Number(text) * 12 : -1;
};
const isPresent = (date) => /present/i.test(String(date || ""));
const isBlank = (value) => !String(value ?? "").trim();

const newerEndDate = (current, imported) => {
  if (isBlank(imported.endDate)) return {};
  if (isBlank(current.endDate)) return { endDate: imported.endDate, isCurrent: !!imported.isCurrent };
  const endedSince = isPresent(current.endDate) && !isPresent(imported.endDate);
  const laterDate = !isPresent(current.endDate) && !isPresent(imported.endDate) && monthIndex(imported.endDate) > monthIndex(current.endDate);
  return endedSince || laterDate ? { endDate: imported.endDate, isCurrent: false } : {};
};

export const experienceUpdates = (current, imported) => {
  const changes = { ...newerEndDate(current, imported) };
  for (const field of ["title", "description"]) {
    if (isBlank(current[field]) && !isBlank(imported[field])) changes[field] = imported[field];
  }
  if (isBlank(current.profile_experience_image) && !current._jobNewImageUri && !isBlank(imported.profile_experience_image)) {
    changes.profile_experience_image = imported.profile_experience_image;
  }
  return changes;
};

export const educationUpdates = (current, imported) => {
  const changes = { ...newerEndDate(current, imported) };
  for (const field of ["degree", "startDate"]) {
    if (isBlank(current[field]) && !isBlank(imported[field])) changes[field] = imported[field];
  }
  if (isBlank(current.profile_education_image) && !current._eduNewImageUri && !isBlank(imported.profile_education_image)) {
    changes.profile_education_image = imported.profile_education_image;
  }
  return changes;
};

export function previewImport(existingExperience, existingEducation, data) {
  const exp = mergeImportedItems(
    existingExperience,
    (data.experience || []).map(toImportedExperienceItem),
    experienceKey,
    isFilledExperience,
    experienceUpdates,
    "preview",
  );
  const edu = mergeImportedItems(
    existingEducation,
    (data.education || []).map(toImportedEducationItem),
    educationKey,
    isFilledEducation,
    educationUpdates,
    "preview",
  );
  return { newJobs: exp.addedCount, newSchools: edu.addedCount, updates: exp.updatedCount + edu.updatedCount };
}

/** Merge import API data into current lists. Returns lists + user-facing message + undo meta. */
export function applyImportedEntries(existingExperience, existingEducation, data, source) {
  const batchId = `${source}-${Date.now()}`;
  const exp = mergeImportedItems(
    existingExperience,
    (data.experience || []).map(toImportedExperienceItem),
    experienceKey,
    isFilledExperience,
    experienceUpdates,
    batchId,
  );
  const edu = mergeImportedItems(
    existingEducation,
    (data.education || []).map(toImportedEducationItem),
    educationKey,
    isFilledEducation,
    educationUpdates,
    batchId,
  );
  const added = exp.addedCount + edu.addedCount;
  const updated = exp.updatedCount + edu.updatedCount;
  if (!added && !updated) {
    return {
      experience: existingExperience,
      education: existingEducation,
      message: "Already up to date.",
      lastImportUndo: null,
    };
  }
  const parts = [added && `added ${added}`, updated && `updated ${updated}`].filter(Boolean).join(", ");
  const message = `${parts[0].toUpperCase()}${parts.slice(1)}.`;
  return {
    experience: exp.list,
    education: edu.list,
    message,
    lastImportUndo: { source, batchId, data },
  };
}

export function mapExperienceToPayload(exp) {
  const base = {
    company: exp.company || "",
    title: exp.title || "",
    description: exp.description || "",
    startDate: exp.startDate || "",
    endDate: exp.endDate || "",
    isPublic: exp.isPublic ? 1 : 0,
    profile_experience_image: exp.profile_experience_image || "",
    profile_experience_image_is_public: exp.profile_experience_image_is_public === 0 || exp.profile_experience_image_is_public === "0" ? 0 : 1,
  };
  if (exp.profile_experience_uid) {
    return { profile_experience_uid: exp.profile_experience_uid, ...base };
  }
  return base;
}

export function mapEducationToPayload(edu) {
  const base = {
    school: edu.school || "",
    degree: edu.degree || "",
    startDate: edu.startDate || "",
    endDate: edu.endDate || "",
    isPublic: edu.isPublic ? 1 : 0,
    profile_education_image: edu.profile_education_image || "",
    profile_education_image_is_public: edu.profile_education_image_is_public === 0 || edu.profile_education_image_is_public === "0" ? 0 : 1,
    profile_education_school_name: edu.school || "",
    profile_education_degree: edu.degree || "",
    profile_education_start_date: edu.startDate || "",
    profile_education_end_date: edu.endDate || "",
    profile_education_is_public: edu.isPublic ? 1 : 0,
  };
  if (edu.profile_education_uid) {
    return { profile_education_uid: edu.profile_education_uid, ...base };
  }
  return base;
}

export function mapProfileExperienceToFormItem(e) {
  const rawImg = e.profile_experience_image || "";
  return {
    profile_experience_uid: e.profile_experience_uid || "",
    company: e.company || e.profile_experience_company_name || "",
    title: e.title || e.profile_experience_position || "",
    description: e.description || e.profile_experience_description || "",
    startDate: e.startDate || e.profile_experience_start_date || "",
    endDate: e.endDate || e.profile_experience_end_date || "",
    isCurrent:
      String(e.endDate || e.profile_experience_end_date || "")
        .trim()
        .toLowerCase() === "present",
    isPublic: e.isPublic !== undefined ? e.isPublic : e.profile_experience_is_public === 1,
    profile_experience_image: rawImg,
    profile_experience_image_is_public: e.profile_experience_image_is_public === 0 || e.profile_experience_image_is_public === "0" ? 0 : 1,
    _jobNewImageUri: "",
    _jobWebImageFile: null,
    _jobOriginalImage: "",
    _jobDeleteImageUrl: "",
    _jobImageError: false,
  };
}

export function mapProfileEducationToFormItem(e) {
  const rawImg = e.profile_education_image || "";
  return {
    profile_education_uid: e.profile_education_uid || "",
    school: e.school || e.profile_education_school_name || "",
    degree: e.degree || e.profile_education_degree || "",
    startDate: e.startDate || e.profile_education_start_date || "",
    endDate: e.endDate || e.profile_education_end_date || "",
    isCurrent:
      String(e.endDate || e.profile_education_end_date || "")
        .trim()
        .toLowerCase() === "present",
    isPublic: e.isPublic !== undefined ? e.isPublic : e.profile_education_is_public === 1,
    profile_education_image: rawImg,
    profile_education_image_is_public: e.profile_education_image_is_public === 0 || e.profile_education_image_is_public === "0" ? 0 : 1,
    _eduNewImageUri: "",
    _eduWebImageFile: null,
    _eduOriginalImage: "",
    _eduDeleteImageUrl: "",
    _eduImageError: false,
  };
}

export const importErrorMessage = (e, fallback) =>
  e instanceof TypeError ? "Couldn't reach the server. Check your connection and try again." : e.message || fallback;
