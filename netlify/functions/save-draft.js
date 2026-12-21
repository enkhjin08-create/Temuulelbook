// netlify/functions/save-draft.js
//
// Public. Захиалагчийн ноорог (форм дээр бичсэн текст) сервер дээр хадгална,
// ингэснээр admin захиалга хийгдээгүй ноорогуудыг харах боломжтой.
// Зураг хадгалахгүй — зөвхөн текст.
//
// POST JSON: { draftId, data }   — хадгална
//            { draftId, delete: true } — устгана (захиалга хийгдсэний дараа)

const { getStore } = require("@netlify/blobs");
const { isAdminPinValid } = require("./_admin-auth");

const MAX_BYTES = 20000;

function getDraftStore() {
  const siteID = process.env.BLOBS_SITE_ID;
  const token = process.env.BLOBS_TOKEN;
  if (siteID && token) return getStore({ name: "pixietale-drafts", siteID, token });
  return getStore("pixietale-drafts");
}

const s = (v, n) => String(v == null ? "" : v).slice(0, n);

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return respond(405, { error: "Зөвхөн POST." });
  if (isAdminPinValid(event)) return respond(200, { ok: true });

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch (e) {
    return respond(400, { error: "JSON биш." });
  }
  const draftId = String(body.draftId || "");
  if (!/^[a-zA-Z0-9-]{8,64}$/.test(draftId)) return respond(400, { error: "draftId буруу." });

  try {
    const store = getDraftStore();
    if (body.delete) {
      await store.delete(draftId);
      return respond(200, { ok: true });
    }
    const d = body.data || {};
    const clean = {
      mode: d.mode === "own" ? "own" : "ai",
      childName: s(d.childName, 80),
      childAge: s(d.childAge, 10),
      childAgeUnit: d.childAgeUnit === "month" ? "month" : "year",
      childGender: s(d.childGender, 20),
      childInterests: s(d.childInterests, 1000),
      ownTitle: s(d.ownTitle, 200),
      ownPages: (Array.isArray(d.ownPages) ? d.ownPages : []).slice(0, 10).map((p) => s(p, 700)),
      updatedAt: new Date().toISOString(),
    };
    const hasContent = clean.childName || clean.childInterests || clean.ownTitle || clean.ownPages.some(Boolean);
    if (!hasContent) {
      await store.delete(draftId);
      return respond(200, { ok: true });
    }
    const json = JSON.stringify(clean);
    if (json.length > MAX_BYTES) return respond(413, { error: "Хэт том." });
    await store.set(draftId, json);
    return respond(200, { ok: true });
  } catch (err) {
    console.error("save-draft error:", err);
    return respond(200, { ok: false });
  }
};

function respond(statusCode, obj) {
  return { statusCode, headers: { "Content-Type": "application/json" }, body: JSON.stringify(obj) };
}
