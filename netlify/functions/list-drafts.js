// netlify/functions/list-drafts.js
//
// Admin-only. Захиалга болоогүй ноорогуудын жагсаалт (сүүлд өөрчилсөн нь эхэнд).
// GET /.netlify/functions/list-drafts   Header: x-admin-pin

const { getStore } = require("@netlify/blobs");
const { checkAdminPin } = require("./_admin-auth");

function getDraftStore() {
  const siteID = process.env.BLOBS_SITE_ID;
  const token = process.env.BLOBS_TOKEN;
  if (siteID && token) return getStore({ name: "pixietale-drafts", siteID, token });
  return getStore("pixietale-drafts");
}

exports.handler = async (event) => {
  const auth = checkAdminPin(event);
  if (!auth.ok) return respond(auth.statusCode, { error: auth.error });
  try {
    const store = getDraftStore();
    const { blobs } = await store.list();
    const drafts = [];
    await Promise.all(blobs.map(async (b) => {
      try {
        const raw = await store.get(b.key);
        if (raw) drafts.push({ id: b.key, ...JSON.parse(raw) });
      } catch (e) { /* эвдэрсэн бичлэгийг алгасна */ }
    }));
    drafts.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return respond(200, { drafts: drafts.slice(0, 200) });
  } catch (err) {
    console.error("list-drafts error:", err);
    return respond(500, { error: "Ноорог уншиж чадсангүй." });
  }
};

function respond(statusCode, obj) {
  return { statusCode, headers: { "Content-Type": "application/json" }, body: JSON.stringify(obj) };
}
