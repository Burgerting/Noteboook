import type { Config } from "@netlify/functions";

function buildCorsHeaders(origin: string | null): Record<string, string> {
  const allowedOrigins = new Set([
    "https://pokeman-syncapp.netlify.app",
    "https://burgerting.github.io",
    "capacitor://localhost",
    "https://localhost",
    "http://localhost",
  ]);
  const isLocalhost = Boolean(origin && /^http:\/\/localhost(:\d+)?$/i.test(origin));
  const allowOrigin =
    origin && (allowedOrigins.has(origin.toLowerCase()) || isLocalhost)
      ? origin
      : "https://pokeman-syncapp.netlify.app";

  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
    "Cache-Control": "no-store",
  };
}

const VALID_DOMAINS = new Set(["food", "kids_spots", "hotel", "shopping_other"]);

export default async (req: Request) => {
  const origin = req.headers.get("origin");
  const corsHeaders = buildCorsHeaders(origin);

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const authHeader = req.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) {
    return Response.json(
      { ok: false, error: "缺少登入驗證權杖" },
      { status: 401, headers: corsHeaders }
    );
  }

  try {
    let verifiedEmail = "";
    let tokenValid = false;
    let tokenAud = "";

    const userRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (userRes.ok) {
      const userInfo = (await userRes.json()) as { email?: string };
      verifiedEmail = (userInfo.email || "").trim().toLowerCase();
      tokenValid = true;
    } else {
      const infoRes = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`
      );
      if (infoRes.ok) {
        const info = (await infoRes.json()) as { email?: string; aud?: string; azp?: string };
        verifiedEmail = (info.email || "").trim().toLowerCase();
        tokenAud = (info.aud || info.azp || "").trim();
        tokenValid = true;
      }
    }

    if (!tokenValid) {
      return Response.json(
        { ok: false, error: "Google 登入已逾時，請重新授權後再試" },
        { status: 401, headers: corsHeaders }
      );
    }

    const allowListRaw = (process.env.ALLOWED_EMAILS || process.env.ALLOWED_RECEIPT_EMAILS || "").trim();
    if (allowListRaw && verifiedEmail) {
      const allowedEmails = new Set(
        allowListRaw
          .split(",")
          .map((e) => e.trim().toLowerCase())
          .filter(Boolean)
      );
      if (!allowedEmails.has(verifiedEmail)) {
        return Response.json(
          { ok: false, error: "此帳號未獲授權使用 AI 地點分類" },
          { status: 403, headers: corsHeaders }
        );
      }
    } else if (!verifiedEmail) {
      const allowedClients = [
        process.env.GOOGLE_CLIENT_ID || "",
        process.env.GOOGLE_ANDROID_CLIENT_ID || "",
      ]
        .map((c) => c.trim())
        .filter(Boolean);
      if (!tokenAud || allowedClients.length === 0 || !allowedClients.includes(tokenAud)) {
        return Response.json(
          { ok: false, error: "此帳號未獲授權使用 AI 地點分類" },
          { status: 403, headers: corsHeaders }
        );
      }
    }
  } catch {
    return Response.json(
      { ok: false, error: "無法驗證 Google 登入狀態" },
      { status: 401, headers: corsHeaders }
    );
  }

  const geminiApiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!geminiApiKey) {
    return Response.json(
      { ok: false, error: "伺服器尚未設定 GEMINI_API_KEY" },
      { status: 503, headers: corsHeaders }
    );
  }

  let body: { items?: Array<{ id?: string; name: string; listName?: string }> };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json(
      { ok: false, error: "無效的請求格式" },
      { status: 400, headers: corsHeaders }
    );
  }

  const items = Array.isArray(body.items) ? body.items.slice(0, 150) : [];
  if (items.length === 0) {
    return Response.json(
      { ok: false, error: "缺少待分類清單項目" },
      { status: 400, headers: corsHeaders }
    );
  }

  const indexedInput = items.map((it, idx) => ({
    idx,
    name: (it.name || "").trim(),
    listName: (it.listName || "").trim(),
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
        signal: AbortSignal.timeout(22000),
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": geminiApiKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.1,
          },
        }),
      }
    );

    if (!geminiRes.ok) {
      const errText = await geminiRes.text();
      console.error("Gemini classify error:", geminiRes.status, errText);
      return Response.json(
        { ok: false, error: "AI 分類服務暫時無法使用" },
        { status: 502, headers: corsHeaders }
      );
    }

    const geminiJson = (await geminiRes.json()) as any;
    const rawText = String(geminiJson?.candidates?.[0]?.content?.parts?.[0]?.text || "[]")
      .trim()
      .replace(/^```(?:json)?\s*\n?/i, "")
      .replace(/\n?\s*```$/, "");
    const parsedArr = JSON.parse(rawText);
    const byIdx = new Map<number, { domain: string; country: string; subCategory: string }>();

    if (Array.isArray(parsedArr)) {
      for (const row of parsedArr) {
        if (typeof row?.idx === "number") {
          byIdx.set(row.idx, {
            domain: VALID_DOMAINS.has(row.domain) ? row.domain : "food",
            country: (row.country || "台灣").trim() || "台灣",
            subCategory: (row.subCategory || "其他").trim() || "其他",
          });
        }
      }
    }

    const results = indexedInput.map((it) => {
      const hit = byIdx.get(it.idx);
      return {
        idx: it.idx,
        name: it.name,
        domain: hit?.domain || "food",
        country: hit?.country || "台灣",
        subCategory: hit?.subCategory || "其他",
      };
    });

    return Response.json(
      { ok: true, results },
      { status: 200, headers: corsHeaders }
    );
  } catch (err) {
    console.error("classify-places failed:", err);
    return Response.json(
      { ok: false, error: "解析 AI 分類結果失敗" },
      { status: 500, headers: corsHeaders }
    );
  }
};

export const config: Config = {
  path: "/api/classify-places",
  method: ["POST", "OPTIONS"],
};
