/**
 * Reply context for Chat navigation + fields forwarded on POST /api/v1/chat/messages
 * when the user sends their first contextual message.
 */

export function buildOfferingReplyContext({ label, quote, profileExpertiseUid, expertiseResponseUid }) {
  const profile_expertise_uid = String(profileExpertiseUid || "").trim();
  const expertise_response_uid = String(expertiseResponseUid || "").trim();
  return {
    type: "offering",
    label: String(label || "").trim(),
    ...(quote ? { quote: String(quote).trim() } : {}),
    ...(profile_expertise_uid ? { profile_expertise_uid } : {}),
    ...(expertise_response_uid ? { expertise_response_uid } : {}),
  };
}

export function buildSeekingReplyContext({ label, quote, profileWishUid, wishResponseUid, draftText, helpType }) {
  const profile_wish_uid = String(profileWishUid || "").trim();
  const wish_response_uid = String(wishResponseUid || "").trim();
  const help_type = String(helpType || "").trim();
  return {
    type: "seeking",
    label: String(label || "").trim(),
    ...(quote ? { quote: String(quote).trim() } : {}),
    ...(profile_wish_uid ? { profile_wish_uid } : {}),
    ...(wish_response_uid ? { wish_response_uid } : {}),
    ...(help_type ? { help_type } : {}),
    ...(draftText ? { draftText: String(draftText) } : {}),
  };
}

/** Reply context for recommending a business to a network connection. `draftText` prefills the composer. */
export function buildBusinessReplyContext({ label, quote, businessUid, draftText }) {
  const business_uid = String(businessUid || "").trim();
  return {
    type: "business",
    label: String(label || "").trim(),
    ...(quote ? { quote: String(quote).trim() } : {}),
    ...(business_uid ? { business_uid } : {}),
    ...(draftText ? { draftText: String(draftText) } : {}),
  };
}

/** Strip empty contextual fields before spreading onto the chat POST body. */
export function chatMessageContextFields(replyContext) {
  if (!replyContext || typeof replyContext !== "object") return {};

  const fields = {};
  const contextType = ["offering", "seeking", "business"].includes(replyContext.type) ? replyContext.type : "";

  const messageContextUid = String(
    replyContext.profile_expertise_uid || replyContext.profile_wish_uid || replyContext.business_uid || "",
  ).trim();
  const messageContextResponseUid = String(
    replyContext.expertise_response_uid || replyContext.wish_response_uid || "",
  ).trim();

  if (contextType) fields.message_context_type = contextType;
  if (messageContextUid) fields.message_context_uid = messageContextUid;
  if (messageContextResponseUid) fields.message_context_response_uid = messageContextResponseUid;

  return fields;
}

/** Body for POST /api/v1/chat/messages. Omit sender_uid so the backend fills the JWT profile. */
export function buildChatMessagePostBody({ conversationUid, senderUid, body, replyContext }) {
  const payload = {
    conversation_uid: String(conversationUid || "").trim(),
    body: String(body ?? ""),
    ...chatMessageContextFields(replyContext),
  };
  const sender = String(senderUid || "").trim();
  if (sender) payload.sender_uid = sender;
  return payload;
}
