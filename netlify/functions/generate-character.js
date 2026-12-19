// netlify/functions/generate-character.js
//
// ЭНГИЙН синхрон function. Personal/Pro план дээр function-ийн синхрон
// хугацааны хязгаар 26 секунд байдаг тул, Gemini-ийн ердийн 15-25 секундийн
// хариу ихэнх тохиолдолд багтана.
//
// Хүлээн авах (POST JSON):
//   { childName, photoBase64, pageIndex, totalPages, sceneDescription, previousPageImageBase64 }
//   - photoBase64: 0-р хуудсанд захиалагчийн бодит зураг, 1+ хуудсанд 1-р
//     хуудасны generate хийсэн зураг (дүрийн тогтвортой байдлыг хамгаална)
//   - previousPageImageBase64: (заавал биш) шууд өмнөх хуудасны зураг —
//     орчин/props-ийн залгамж холбоог хамгаалахад ашиглана (2 дахь reference)
//   - sceneDescription: generate-story.js-ээс ирсэн тухайн хуудасны тайлбар
//
// Буцаах (200 JSON):
//   { imageBase64: "data:image/png;base64,....", pageIndex, isLastPage }

const { buildPagePrompt } = require("./stories");
const { getStore } = require("@netlify/blobs");
const { checkRateLimit, incrementRateLimit } = require("./_rate-limit");
const { recordGeneration } = require("./_stats");
const { claimOrWaitForRequest, markDone, markError } = require("./_idempotency");
const { compressToJpeg } = require("./_image-compress");

const GEMINI_ENDPOINT =
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image-preview:generateContent";

const DAILY_LIMIT = 15; // нэг хэрэглэгчид (нэвтрээгүй бол IP хаягт) өдөрт зөвшөөрөх дээд тоо (admin PIN-тэй бол хамаарахгүй)

function getGalleryStore() {
  const siteID = process.env.BLOBS_SITE_ID;
  const token = process.env.BLOBS_TOKEN;
  if (siteID && token) {
    return getStore({ name: "pixietale-gallery", siteID, token });
  }
  return getStore("pixietale-gallery");
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return respond(405, { error: "Зөвхөн POST хүсэлт хүлээн авна." });
  }

  const rateLimit = await checkRateLimit(event, "generate-character", DAILY_LIMIT);
  if (!rateLimit.allowed) {
    return respond(429, {
      error: "Өнөөдрийн хязгаарт хүрлээ. Маргааш дахин оролдоно уу, эсвэл бидэнтэй холбогдоно уу.",
    });
  }

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch (e) {
    return respond(400, { error: "Хүсэлтийн бүтэц буруу байна (JSON биш)." });
  }

  const { childName, photoBase64, sceneDescription, gender, requestId, allPageCaptions, previousPageImageBase64, outfitImageBase64 } = body;
  const pageIndex = Number.isInteger(body.pageIndex) ? body.pageIndex : 0;
  const totalPages = Number.isInteger(body.totalPages) ? body.totalPages : 1;

  if (!childName || typeof childName !== "string") {
    return respond(400, { error: "Хүүхдийн нэрийг оруулна уу." });
  }
  if (!photoBase64 || typeof photoBase64 !== "string") {
    return respond(400, { error: "Зураг илгээгдээгүй байна." });
  }
  if (!sceneDescription || typeof sceneDescription !== "string") {
    return respond(400, { error: "Хуудасны тайлбар (sceneDescription) дутуу байна." });
  }
  if (!process.env.GEMINI_API_KEY) {
    return respond(500, { error: "Серверт GEMINI_API_KEY тохируулаагүй байна." });
  }

  // Client өмнөх (ижил) хүсэлтээ дахин илгээж байгаа эсэхийг шалгана —
  // тэгвэл дахин Gemini дуудахгүй, өмнөх үр дүнг л ашиглана
  const idem = await claimOrWaitForRequest(requestId);
  if (!idem.proceed) {
    return respond(200, idem.cached);
  }

  const isLastPage = pageIndex >= totalPages - 1;

  const match = photoBase64.match(/^data:(image\/[a-zA-Z+]+);base64,(.+)$/);
  const mimeType = match ? match[1] : "image/jpeg";
  const rawBase64 = match ? match[2] : photoBase64;

  let prevMimeType, prevRawBase64;
  if (previousPageImageBase64 && typeof previousPageImageBase64 === "string") {
    const prevMatch = previousPageImageBase64.match(/^data:(image\/[a-zA-Z+]+);base64,(.+)$/);
    prevMimeType = prevMatch ? prevMatch[1] : "image/jpeg";
    prevRawBase64 = prevMatch ? prevMatch[2] : previousPageImageBase64;
  }

  // Заавал биш: хувцасны reference зураг (admin 1-2-р хуудсанд оруулдаг)
  let outfitMimeType, outfitRawBase64;
  if (outfitImageBase64 && typeof outfitImageBase64 === "string") {
    const outfitMatch = outfitImageBase64.match(/^data:(image\/[a-zA-Z+]+);base64,(.+)$/);
    outfitMimeType = outfitMatch ? outfitMatch[1] : "image/jpeg";
    outfitRawBase64 = outfitMatch ? outfitMatch[2] : outfitImageBase64;
  }

  const prompt = buildPagePrompt({
    childName, gender, sceneDescription, pageIndex, totalPages, allPageCaptions,
    hasPreviousReference: !!prevRawBase64,
    hasOutfitReference: !!outfitRawBase64,
  });

  const imageParts = [{ inlineData: { mimeType, data: rawBase64 } }];
  if (prevRawBase64) {
    imageParts.push({ inlineData: { mimeType: prevMimeType, data: prevRawBase64 } });
  }
  // Хувцасны reference үргэлж хамгийн сүүлийн зураг байна
  if (outfitRawBase64) {
    imageParts.push({ inlineData: { mimeType: outfitMimeType, data: outfitRawBase64 } });
  }

  try {
    const geminiRes = await fetch(`${GEMINI_ENDPOINT}?key=${process.env.GEMINI_API_KEY}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              { text: prompt },
              ...imageParts,
            ],
          },
        ],
        generationConfig: {
          responseModalities: ["TEXT", "IMAGE"],
          imageConfig: {
            aspectRatio: "1:1",
            imageSize: "2K",
          },
        },
      }),
    });

    if (!geminiRes.ok) {
      const errText = await geminiRes.text();
      await markError(requestId);
      return respond(502, {
        error: "Gemini API алдаа буцаалаа.",
        detail: `(${geminiRes.status}) ${errText.slice(0, 500)}`,
      });
    }

    const response = await geminiRes.json();
    const parts = response?.candidates?.[0]?.content?.parts || [];
    const imagePart = parts.find((p) => p.inlineData);

    if (!imagePart) {
      const textPart = parts.find((p) => p.text);
      await markError(requestId);
      return respond(502, {
        error: "Gemini зураг буцаасангүй.",
        detail: textPart ? textPart.text : "Хариу хоосон байна.",
      });
    }

    const rawOutMime = imagePart.inlineData.mimeType || "image/png";
    const rawOutData = imagePart.inlineData.data;

    // PNG-г JPEG рүү хөрвүүлж хэмжээг эрс багасгана (Netlify Function-ийн
    // синхрон хариултын хэмжээний хязгаараас давахаас сэргийлнэ) — нягтрал
    // хэвээр үлдэнэ, зөвхөн шахалт нэмэгдэнэ.
    const { mimeType: outMime, data: outData } = await compressToJpeg(rawOutMime, rawOutData);

    // Generate хийсэн зургийг (эх reference зурагтай нь хамт) gallery-д
    // хадгална (алдаа гарвал ч гол хариуг тасалдуулахгүй — зөвхөн log-д
    // бичээд өнгөрнө)
    try {
      const galleryId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const galleryStore = getGalleryStore();

      const originalKey = `${galleryId}:original`;
      await galleryStore.set(originalKey, rawBase64, {
        metadata: { mimeType },
      });

      await galleryStore.set(galleryId, outData, {
        metadata: {
          childName,
          pageIndex,
          totalPages,
          mimeType: outMime,
          originalKey,
          createdAt: new Date().toISOString(),
        },
      });
    } catch (galleryErr) {
      console.error("Gallery save failed:", galleryErr);
    }

    await incrementRateLimit(event, "generate-character");
    await recordGeneration(event, "image");

    const result = {
      imageBase64: `data:${outMime};base64,${outData}`,
      pageIndex,
      isLastPage,
    };
    await markDone(requestId, result);

    return respond(200, result);
  } catch (err) {
    console.error("Gemini generation error:", err);
    await markError(requestId);
    return respond(500, {
      error: "Зураг үүсгэхэд алдаа гарлаа. Дахин оролдоно уу.",
      detail: String(err && err.message ? err.message : err),
    });
  }
};

function respond(statusCode, obj) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(obj),
  };
}
