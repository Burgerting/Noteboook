import type { PlaceDomain } from './foodSync';
import { refreshAuthToken } from './drive';

export const PLACE_DOMAINS: Array<{
  id: PlaceDomain;
  label: string;
  emoji: string;
}> = [
  { id: 'food', label: '美食餐廳', emoji: '🍽️' },
  { id: 'kids_spots', label: '小孩放電 / 景點', emoji: '🎠' },
  { id: 'hotel', label: '住宿飯店', emoji: '🏨' },
  { id: 'shopping_other', label: '購物 / 其他', emoji: '🛍️' },
];

export interface ClassifiedPlaceMeta {
  domain: PlaceDomain;
  country: string;
  subCategory: string;
}

export function normalizePlaceNameForDedup(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\-_.,，。、!！?？()（）【】[\]「」『』'"·・:：/\\]+/g, '');
}

export function inferPlaceMetaLocally(name: string, listName: string = ''): ClassifiedPlaceMeta {
  const text = `${listName} ${name}`.toLowerCase();

  // Country inference
  let country = '台灣';
  if (/日本|東京|大阪|京都|北海道|沖繩|福岡|名古屋|新宿|渋谷|澀谷|札幌|奈良|神戶|橫濱|箱根|輕井澤|金澤|河口湖|一蘭|鳥貴族|くら寿司|壽司郎|ドン・キホーテ|唐吉訶德|円|[\u3040-\u30ff]/.test(text)) {
    country = '日本';
  } else if (/澳洲|墨爾本|雪梨|布里斯本|黃金海岸|melbourne|sydney|brisbane|torquay|anglesea|apollo bay|yarra|phillip island|chemist warehouse/i.test(text)) {
    country = '澳洲';
  } else if (/韓國|首爾|釜山|濟州|seoul|busan|[\uac00-\ud7af]/.test(text)) {
    country = '韓國';
  } else if (/巴黎|法國|paris|歐洲|倫敦|london|泰國|曼谷|新加坡/i.test(text)) {
    country = '其他';
  }

  // Domain & subCategory inference
  if (/飯店|酒店|民宿|度假村|旅店|青旅|露營|hotel|resort|inn|airbnb|hostel|motel|villa/i.test(text)) {
    return {
      domain: 'hotel',
      country,
      subCategory: /民宿|露營|villa|airbnb/i.test(text) ? '特色民宿' : '飯店住宿',
    };
  }

  if (/遊樂園|動物園|水族館|博物館|美術館|親子館|公園|放電|景點|農場|牧場|腳踏車|纜車|城堡|樂園|體驗手作|想去的地點|park|zoo|aquarium|museum|playground/i.test(text)) {
    let subCategory = '觀光景點';
    if (/遊樂園|樂園|親子館|放電|動物園|水族館/i.test(text)) subCategory = '親子放電';
    else if (/公園|農場|牧場|腳踏車|步道/i.test(text)) subCategory = '戶外踏青';
    else if (/體驗|手作|博物館|美術館/i.test(text)) subCategory = '體驗展覽';
    return { domain: 'kids_spots', country, subCategory };
  }

  if (/購物|逛街|百貨|伴手禮|藥妝|超市|圓孔蓋卡片|儲存的網頁|outlet|mall|shopping|mart/i.test(text)) {
    let subCategory = '逛街購物';
    if (/圓孔蓋/i.test(text)) subCategory = '圓孔蓋卡片';
    else if (/伴手禮|藥妝/i.test(text)) subCategory = '伴手禮藥妝';
    return { domain: 'shopping_other', country, subCategory };
  }

  // Food subcategories
  let subCategory = '簡餐小吃';
  if (/火鍋|麻辣鍋|涮涮鍋|薑母鴨|羊肉爐|酸菜魚/i.test(text)) subCategory = '火鍋';
  else if (/燒烤|燒肉|牛排|居酒屋|串燒|烤肉|燒鳥|鹹酥雞/i.test(text)) subCategory = '燒烤牛排';
  else if (/咖啡|甜點|麵包|蛋糕|下午茶|早午餐|brunch|cafe|coffee|bakery/i.test(text)) subCategory = '咖啡廳甜點';
  else if (/壽司|拉麵|日料|生魚片|丼飯|烏龍麵|定食|居酒屋/i.test(text)) subCategory = '日料壽司';
  else if (/義大利麵|披薩|燉飯|義式|餐酒館|bistro|pasta|pizza/i.test(text)) subCategory = '義式餐酒';
  else if (/港點|飲茶|茶餐廳|蒸籠/i.test(text)) subCategory = '港式點心';
  else if (/麥當勞|肯德基|漢堡|炸雞|速食|摩斯/i.test(text)) subCategory = '速食炸雞';
  else if (/豬排|豬肉|便當|牛肉麵|小吃|麵|飯/i.test(text)) subCategory = '簡餐小吃';

  return { domain: 'food', country, subCategory };
}

function resolveClassifyApiUrl(): string {
  if (typeof window !== 'undefined' && window.location.hostname === 'pokeman-syncapp.netlify.app') {
    return '/api/classify-places';
  }
  return 'https://pokeman-syncapp.netlify.app/api/classify-places';
}

export async function classifyPlacesWithAi(
  token: string,
  items: Array<{ name: string; listName?: string }>,
  onProgress?: (done: number, total: number) => void
): Promise<ClassifiedPlaceMeta[]> {
  const results: ClassifiedPlaceMeta[] = [];
  const batchSize = 150;
  const total = items.length;

  for (let i = 0; i < total; i += batchSize) {
    const chunk = items.slice(i, i + batchSize);
    const doPost = (authToken: string) =>
      fetch(resolveClassifyApiUrl(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ items: chunk }),
      });

    let res = await doPost(token);
    if (res.status === 401) {
      const freshToken = await refreshAuthToken();
      if (freshToken) {
        res = await doPost(freshToken);
      }
    }

    const payload = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      results?: Array<{ domain: PlaceDomain; country: string; subCategory: string }>;
    } | null;

    if (!res.ok || !payload?.ok || !Array.isArray(payload.results)) {
      throw new Error(payload?.error || `HTTP ${res.status}`);
    }

    payload.results.forEach((r, idx) => {
      const fallback = inferPlaceMetaLocally(chunk[idx]?.name || '', chunk[idx]?.listName || '');
      results.push({
        domain: r.domain || fallback.domain,
        country: (r.country || fallback.country).trim(),
        subCategory: (r.subCategory || fallback.subCategory).trim(),
      });
    });

    onProgress?.(Math.min(i + chunk.length, total), total);
  }

  return results;
}
