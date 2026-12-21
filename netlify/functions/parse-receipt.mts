import type { Config } from "@netlify/functions";
import { buildCorsHeaders, getEnvVar, isAllowedCorsOrigin, verifyGoogleBearerAuth } from "./_authCrypto.mts";

const ALLOWED_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

function normalizeRocOrDate(rawDate: string): string {
  const s = (rawDate || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const rocMatch = s.match(/^(\d{2,3})[\/.-](\d{1,2})[\/.-](\d{1,2})$/);
  if (rocMatch) {
    const y = Number(rocMatch[1]);
    const fullYear = y < 1911 ? y + 1911 : y;
    const m = rocMatch[2].padStart(2, "0");
    const d = rocMatch[3].padStart(2, "0");
    return `${fullYear}-${m}-${d}`;
  }
  return "";
}

export default async (req: Request) => {
  const origin = req.headers.get("origin");
  const corsHeaders = buildCorsHeaders(origin);

  if (origin && !isAllowedCorsOrigin(origin)) {
    return Response.json({ ok: false, error: "不允許的來源網域" }, { status: 403, headers: corsHeaders });
  }

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const auth = await verifyGoogleBearerAuth(req, corsHeaders, "此帳號未獲授權使用 AI 發票辨識");
  if (!auth.ok) return auth.response;

  const geminiApiKey = getEnvVar("GEMINI_API_KEY");
  if (!geminiApiKey) {
    return Response.json(
      { ok: false, error: "伺服器尚未設定 GEMINI_API_KEY，暫時無法自動辨識" },
      { status: 503, headers: corsHeaders }
    );
  }

  let body: { imageBase64?: unknown; mimeType?: unknown; categories?: unknown };
  try {
    const raw = (await req.json()) as unknown;
    if (!raw || typeof raw !== "object") {
      return Response.json({ ok: false, error: "無效的請求格式" }, { status: 400, headers: corsHeaders });
    }
    body = raw as typeof body;
  } catch {
    return Response.json({ ok: false, error: "無效的請求格式" }, { status: 400, headers: corsHeaders });
  }

  const imageBase64 = typeof body.imageBase64 === "string" ? body.imageBase64.trim() : "";
  const mimeType = typeof body.mimeType === "string" ? body.mimeType.trim().toLowerCase() : "image/jpeg";
  if (!imageBase64) {
    return Response.json({ ok: false, error: "缺少發票照片內容" }, { status: 400, headers: corsHeaders });
  }
  if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
    return Response.json({ ok: false, error: "不支援的圖片格式" }, { status: 400, headers: corsHeaders });
  }
  if (imageBase64.length > 5_500_000) {
    return Response.json({ ok: false, error: "發票照片檔案過大，請縮小後再試" }, { status: 413, headers: corsHeaders });
  }

  const defaultCats = [
    "吃飯", "生活", "交通", "社交", "衣著", "設備", "旅遊",
    "小孩", "玩具", "房租", "貸款", "醫療", "保險", "訂閱", "雜支",
  ];
  const rawCats = Array.isArray(body.categories)
    ? body.categories
        .filter((c): c is string => typeof c === "string")
        .map((c) => c.trim().slice(0, 30))
        .filter(Boolean)
        .slice(0, 30)
    : [];
  const categories = rawCats.length > 0 ? rawCats : defaultCats;

  const prompt = [
    "你是一個精準的台灣與日本發票／收據辨識助手。請從這張發票或收據照片中擷取資訊，並只回傳嚴格的 JSON 物件（不要多餘文字）：",
    '- "amount": 實付總金額（純數字整數，例如 150；若找不到請填 0）',
    '- "date": 消費日期（西元 YYYY-MM-DD 格式；若為民國年如 115/12/17 請換算為 2026-12-17；找不到請填 ""）',
    `- "category": 從以下分類中選擇最合適的一個：${categories.join("、")}`,
    '- "merchant": 店家名稱（找不到請填 ""）',
    '- "invoiceNo": 台灣統一發票號碼（例如 AB-12345678，沒有請填 ""）',
    '- "itemsSummary": 主要購買品項簡短摘要（例如「便當、紅茶」，沒有請填 ""）',
  ].join("\n");

  try {
    const geminiRes = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent",
      {
        method: "POST",
        signal: AbortSignal.timeout(9500),
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": geminiApiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                { inline_data: { mime_type: mimeType, data: imageBase64 } },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.1,
            maxOutputTokens: 2048,
          },
        }),
      }
    );

    if (!geminiRes.ok) {
      console.error("Gemini API HTTP error:", geminiRes.status);
      return Response.json({ ok: false, error: "AI 辨識服務暫時無法使用" }, { status: 502, headers: corsHeaders });
    }

    const geminiJson = (await geminiRes.json()) as any;
    const candidate = geminiJson?.candidates?.[0];
    const rawText = candidate?.content?.parts?.[0]?.text;
    if (typeof rawText !== "string" || !rawText.trim()) {
      return Response.json({ ok: false, error: "AI 辨識未回傳有效結果" }, { status: 502, headers: corsHeaders });
    }

    const cleanedText = rawText
      .trim()
      .replace(/^```(?:json)?\s*\n?/i, "")
      .replace(/\n?\s*```$/, "");

    let parsed: Record<string, unknown>;
    try {
      const obj = JSON.parse(cleanedText);
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
        return Response.json({ ok: false, error: "AI 辨識格式異常" }, { status: 502, headers: corsHeaders });
      }
      parsed = obj as Record<string, unknown>;
    } catch {
      return Response.json({ ok: false, error: "AI 辨識結果解析失敗" }, { status: 502, headers: corsHeaders });
    }

    const amount = Number.isFinite(Number(parsed.amount)) ? Math.max(0, Math.round(Number(parsed.amount))) : 0;
    const date = typeof parsed.date === "string" ? normalizeRocOrDate(parsed.date) : "";
    const merchant = typeof parsed.merchant === "string" ? parsed.merchant.trim() : "";
    const invoiceNo = typeof parsed.invoiceNo === "string" ? parsed.invoiceNo.trim() : "";
    const itemsSummary = typeof parsed.itemsSummary === "string" ? parsed.itemsSummary.trim() : "";
    const rawCategory = typeof parsed.category === "string" ? parsed.category.trim() : "";
    const category = categories.includes(rawCategory) ? rawCategory : categories[0] || "雜支";

    const noteParts = [merchant, itemsSummary].filter(Boolean);
    let note = noteParts.join(" - ");
    if (invoiceNo) {
      note = note ? `${note} (${invoiceNo})` : `發票 ${invoiceNo}`;
    }

    return Response.json(
      {
        ok: true,
        result: { amount, date, category, merchant, invoiceNo, note },
      },
      { headers: corsHeaders }
    );
  } catch (err) {
    console.error("parse-receipt error:", err instanceof Error ? err.message : "unknown");
    return Response.json({ ok: false, error: "發票辨識過程發生錯誤" }, { status: 500, headers: corsHeaders });
  }
};

export const config: Config = {
  path: "/api/parse-receipt",
  method: ["POST", "OPTIONS"],
};
