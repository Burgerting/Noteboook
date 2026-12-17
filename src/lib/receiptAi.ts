export interface ParsedReceiptResult {
  amount?: number;
  date?: string;
  category?: string;
  merchant?: string;
  invoiceNo?: string;
  note?: string;
}

function resolveReceiptApiUrl(): string {
  if (typeof window !== 'undefined' && window.location.hostname === 'pokeman-syncapp.netlify.app') {
    return '/api/parse-receipt';
  }
  return 'https://pokeman-syncapp.netlify.app/api/parse-receipt';
}

async function compressImageToBase64(
  file: File,
  maxDim: number = 1280,
  quality: number = 0.82
): Promise<{ base64: string; mimeType: string }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to load image for compression'));
      el.src = objectUrl;
    });

    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable');
    }
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const base64 = dataUrl.split(',')[1] || '';
    return { base64, mimeType: 'image/jpeg' };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function parseReceiptImage(
  token: string,
  file: File,
  categories: string[]
): Promise<ParsedReceiptResult> {
  const { base64, mimeType } = await compressImageToBase64(file);
  if (!base64) {
    throw new Error('Empty image data');
  }

  const res = await fetch(resolveReceiptApiUrl(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      imageBase64: base64,
      mimeType,
      categories,
    }),
  });

  const payload = (await res.json().catch(() => null)) as {
    ok?: boolean;
    error?: string;
    result?: ParsedReceiptResult;
  } | null;

  if (!res.ok || !payload?.ok || !payload.result) {
    throw new Error(payload?.error || `HTTP ${res.status}`);
  }

  return payload.result;
}
