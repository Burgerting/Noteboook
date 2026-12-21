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

  // Verify Google OAuth access token (userinfo first, fallback to tokeninfo)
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
          { ok: false, error: "此帳號未獲授權使用 AI 發票辨識" },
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
          { ok: false, error: "此帳號未獲授權使用 AI 發票辨識" },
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
      { ok: false, error: "伺服器尚未設定 GEMINI_API_KEY，暫時無法自動辨識" },
      { status: 503, headers: corsHeaders }
    );
  }

  let body: { imageBase64?: string; mimeType?: string; categories?: string[] };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json(
      { ok: false, error: "無效的請求格式" },
      { status: 400, headers: corsHeaders }
    );
  }

  const imageBase64 = (body.imageBase64 || "").replace(/^data:[^;]+;base64,/, "").trim();
  const mimeType = (body.mimeType || "image/jpeg").trim();
  if (!imageBase64) {
    return Response.json(
      { ok: false, error: "缺少圖片資料" },
      { status: 400, headers: corsHeaders }
    );
  }
  if (imageBase64.length > 8_000_000) {
    return Response.json(
      { ok: false, error: "圖片檔案過大，請壓縮後再試" },
      { status: 413, headers: corsHeaders }
    );
  }

  const categories = Array.isArray(body.categories) && body.categories.length > 0
    ? body.categories
    : ["吃飯", "生活", "交通", "社交", "衣著", "設備", "旅遊", "小孩", "玩具", "醫療", "雜支"];

  const prompt = [
    "請辨識這張台灣發票、收據或消費明細照片，回傳嚴格 JSON 物件，欄位如下：",
    '- "amount": 實付總金額（純整數數字，找不到請填 0）',
    '- "date": 消費日期（西元 YYYY-MM-DD 格式，若看到民國年如 115/12/17 請換算成 2026-12-17；找不到請填 ""）',
    `- "category": 從以下分類中選最合適的一個：${categories.join("、")}`,
    '- "merchant": 店家或賣場名稱（找不到請填 ""）',
    '- "invoiceNo": 台灣統一發票號碼（例如 AB-12345678，沒有請填 ""）',
    '- "itemsSummary": 主要購買品項簡短摘要（例如「便當、紅茶」，沒有請填 ""）',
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
          },
        }),
      }
    );

    if (!geminiRes.ok) {
      const errText = await geminiRes.text();
      console.error("Gemini API error:", geminiRes.status, errText);
      return Response.json(
        { ok: false, error: "AI 辨識服務暫時無法使用" },
        { status: 502, headers: corsHeaders }
      );
    }

    const geminiJson = (await geminiRes.json()) as any;
    const rawText = String(geminiJson?.candidates?.[0]?.content?.parts?.[0]?.text || "{}")
      .trim()
      .replace(/^```(?:json)?\s*\n?/i, "")
      .replace(/\n?\s*```$/, "");
    const parsed = JSON.parse(rawText) as {
      amount?: number;
      date?: string;
      category?: string;
      merchant?: string;
      invoiceNo?: string;
      itemsSummary?: string;
    };

    const amount = Number.isFinite(Number(parsed.amount)) ? Math.max(0, Math.round(Number(parsed.amount))) : 0;
    const date = normalizeRocOrDate(parsed.date || "");
    const merchant = (parsed.merchant || "").trim();
    const invoiceNo = (parsed.invoiceNo || "").trim();
    const itemsSummary = (parsed.itemsSummary || "").trim();
    const category = categories.includes((parsed.category || "").trim())
      ? (parsed.category || "").trim()
      : categories[0];

    const noteParts = [merchant, itemsSummary].filter(Boolean);
    let note = noteParts.join(" - ");
    if (invoiceNo) {
      note = note ? `${note} (${invoiceNo})` : invoiceNo;
    }

    return Response.json(
      {
        ok: true,
        result: {
          amount,
          date,
          category,
          merchant,
          invoiceNo,
          note,
        },
      },
      { status: 200, headers: corsHeaders }
    );
  } catch (err) {
    console.error("parse-receipt failed:", err);
    return Response.json(
      { ok: false, error: "解析發票內容時發生錯誤" },
      { status: 500, headers: corsHeaders }
    );
  }
};

export const config: Config = {
  path: "/api/parse-receipt",
  method: ["POST", "OPTIONS"],
};
