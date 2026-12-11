// netlify/functions/admin-verify-user.js
//
// Admin-only. Хэрэглэгчийн баталгаажуулах и-мэйл очихгүй байгаа үед (спам,
// Resend-ийн хязгаар гэх мэт) admin гараар нь шийднэ:
//   mode "verify": хэрэглэгчийг шууд баталгаажуулсан (verified) болгоно —
//                  хэрэглэгч өөрийн и-мэйл, нууц үгээрээ шууд нэвтэрч орно.
//   mode "link":   баталгаажуулах холбоос үүсгэж буцаана (Instagram DM-ээр
//                  илгээхэд). Холбоос 24 цаг хүчинтэй.
//
// Хүлээн авах (POST JSON): { email, mode }   Header: x-admin-pin
// Буцаах (200 JSON): { ok: true, mode, verified?, url? }

const { checkAdminPin } = require("./_admin-auth");
const { getUsersStore, normalizeEmail, createVerificationToken } = require("./_auth");

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return respond(405, { error: "Зөвхөн POST хүсэлт хүлээн авна." });
  }
  const auth = checkAdminPin(event);
  if (!auth.ok) return respond(auth.statusCode, { error: auth.error });

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch (e) {
    return respond(400, { error: "Хүсэлтийн бүтэц буруу байна (JSON биш)." });
  }

  const email = normalizeEmail(body.email);
  const mode = body.mode === "link" ? "link" : "verify";
  if (!email) return respond(400, { error: "И-мэйл оруулна уу." });

  try {
    const store = getUsersStore();
    const raw = await store.get(email);
    if (!raw) {
      return respond(404, { error: "Ийм и-мэйлээр бүртгүүлсэн хэрэглэгч олдсонгүй. Хэрэглэгч эхлээд сайт дээр бүртгүүлсэн байх ёстой." });
    }
    const user = JSON.parse(raw);

    if (mode === "link") {
      const token = await createVerificationToken(email);
      const host = (event.headers && (event.headers.host || event.headers.Host)) || "kidsbook.zuvhuntuund.com";
      return respond(200, { ok: true, mode, verified: !!user.verified, url: `https://${host}/?verify=${token}` });
    }

    user.verified = true;
    await store.set(email, JSON.stringify(user));
    return respond(200, { ok: true, mode, verified: true, email });
  } catch (err) {
    console.error("admin-verify-user error:", err);
    return respond(500, { error: String(err && err.message ? err.message : err) });
  }
};

function respond(statusCode, obj) {
  return { statusCode, headers: { "Content-Type": "application/json" }, body: JSON.stringify(obj) };
}
