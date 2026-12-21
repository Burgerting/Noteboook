import type { Config } from "@netlify/functions";
import { buildCorsHeaders, getEnvVar, isAllowedCorsOrigin, verifyGoogleBearerAuth } from "./_authCrypto.mts";

const VALID_DOMAINS = new Set(["food", "kids_spots", "hotel", "shopping_other"]);

export default async (req: Request) => {
  const origin = req.headers.get("origin");
  const corsHeaders = buildCorsHeaders(origin);

  if (origin && !isAllowedCorsOrigin(origin)) {
    return Response.json({ ok: false, error: "不允許的來源網域" }, { status: 403, headers: corsHeaders });
  }

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const auth = await verifyGoogleBearerAuth(req, corsHeaders, "此帳號未獲授權使用 AI 地點分類");
  if (!auth.ok) return auth.response;

  const geminiApiKey = getEnvVar("GEMINI_API_KEY");
  if (!geminiApiKey) {
    return Response.json({ ok: false, error: "伺服器尚未設定 GEMINI_API_KEY" }, { status: 503, headers: corsHeaders });
  }

  let body: { items?: unknown };
  try {
    const raw = (await req.json()) as unknown;
    if (!raw || typeof raw !== "object") {
      return Response.json({ ok: false, error: "無效的請求格式" }, { status: 400, headers: corsHeaders });
    }
    body = raw as typeof body;
  } catch {
    return Response.json({ ok: false, error: "無效的請求格式" }, { status: 400, headers: corsHeaders });
  }

  const rawItems = Array.isArray(body.items) ? body.items.slice(0, 150) : [];
  if (rawItems.length === 0) {
    return Response.json({ ok: false, error: "缺少待分類清單項目" }, { status: 400, headers: corsHeaders });
  }

  const indexedInput = rawItems.map((it: any, idx: number) => ({
    idx,
    name: typeof it?.name === "string" ? it.name.trim().slice(0, 120) : "",
    listName: typeof it?.listName === "string" ? it.listName.trim().slice(0, 80) : "",
  }));

  const prompt = [
    "你是旅遊與美食地點分類助手。請根據每個地點的「name」與所屬「listName」，回傳嚴格 JSON 陣列（長度必須與輸入完全相同，依 idx 對應）：",
    "每筆物件欄位：",
    '- "idx": 整數索引',
    '- "domain": 只能是以下四選一：',
    '  * "food": 餐廳、小吃、火鍋、燒烤、牛排、拉麵、壽司、咖啡廳、甜點、飲料、居酒屋、早午餐',
    '  * "kids_spots": 親子景點、公園、遊樂園、動物園、水族館、博物館、親子館、DIY體驗、踏青景點',
    '  * "hotel": 飯店、民宿、度假村、青旅、露營區',
    '  * "shopping_other": 逛街、百貨、伴手禮、超市、藥妝、圓孔蓋卡片、其他非餐飲住宿景點',
    '- "country": 國家（例如「台灣」、「日本」、「澳洲」、「韓國」、「其他」，可從日文/英文/地名/清單名推測；預設若為繁體中文台灣常見店名填「台灣」）',
    '- "subCategory": 簡短精準的子分類（2~6字繁體中文，例如：火鍋、燒烤牛排、日料壽司、咖啡廳甜點、簡餐小吃、速食、親子樂園、自然公園、觀光景點、親子飯店、度假飯店、百貨逛街、圓孔蓋卡片、伴手禮）',
    "",
    `輸入清單：\n${JSON.stringify(indexedInput)}`,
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
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.1,
            maxOutputTokens: 4096,
          },
        }),
      }
    );

    if (!geminiRes.ok) {
      console.error("Gemini classify HTTP error:", geminiRes.status);
      return Response.json({ ok: false, error: "AI 分類服務暫時無法使用" }, { status: 502, headers: corsHeaders });
    }

    const geminiJson = (await geminiRes.json()) as any;
    const rawText = geminiJson?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (typeof rawText !== "string" || !rawText.trim()) {
      return Response.json({ ok: false, error: "AI 分類未回傳有效結果" }, { status: 502, headers: corsHeaders });
    }

    const cleanedText = rawText
      .trim()
      .replace(/^```(?:json)?\s*\n?/i, "")
      .replace(/\n?\s*```$/, "");

    let parsedArr: unknown;
    try {
      parsedArr = JSON.parse(cleanedText);
    } catch {
      return Response.json({ ok: false, error: "AI 分類結果解析失敗" }, { status: 502, headers: corsHeaders });
    }

    if (!Array.isArray(parsedArr)) {
      return Response.json({ ok: false, error: "AI 分類格式異常" }, { status: 502, headers: corsHeaders });
    }

    const byIdx = new Map<number, { domain: string; country: string; subCategory: string }>();
    for (const row of parsedArr as any[]) {
      if (typeof row?.idx === "number") {
        const domain = typeof row.domain === "string" && VALID_DOMAINS.has(row.domain) ? row.domain : "food";
        const country = typeof row.country === "string" && row.country.trim() ? row.country.trim().slice(0, 30) : "台灣";
        const subCategory =
          typeof row.subCategory === "string" && row.subCategory.trim() ? row.subCategory.trim().slice(0, 30) : "其他";
        byIdx.set(row.idx, { domain, country, subCategory });
      }
    }

    const results = indexedInput.map((it) => {
      const hit = byIdx.get(it.idx);
      return {
        idx: it.idx,
        domain: hit?.domain || "food",
        country: hit?.country || "台灣",
        subCategory: hit?.subCategory || "其他",
      };
    });

    return Response.json({ ok: true, results }, { headers: corsHeaders });
  } catch (err) {
    console.error("classify-places error:", err instanceof Error ? err.message : "unknown");
    return Response.json({ ok: false, error: "地點分類過程發生錯誤" }, { status: 500, headers: corsHeaders });
  }
};

export const config: Config = {
  path: "/api/classify-places",
  method: ["POST", "OPTIONS"],
};
