// 這是 Vercel 的無伺服器函式 (Serverless Function)
// 它的作用是安全地保管您的 API Key，不讓前端使用者看到，並支援安全切換指定模型

const ALLOWED_MODELS = [
  'gemini-4-hydrogen',
  'gemini-4-neon',
];

export default async function handler(req, res) {
  // 只允許 POST 請求
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  // 從 Vercel 的環境變數中讀取您的 Gemini API Key
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: '伺服器未設定 API Key' });
  }

  // 從 query string (?model=...) 或 body.model 讀取前端選擇的模型（白名單驗證）
  const bodyObj = req.body && typeof req.body === 'object' ? req.body : {};
  const { model: bodyModel, ...geminiPayload } = bodyObj;
  const requestedModel = (req.query?.model || bodyModel || '').trim();
  const envDefault = ALLOWED_MODELS.includes(process.env.GEMINI_MODEL)
    ? process.env.GEMINI_MODEL
    : 'gemini-4-hydrogen';

  const selectedModel = ALLOWED_MODELS.includes(requestedModel)
    ? requestedModel
    : envDefault;

  // 準備呼叫 Google Gemini 的真實網址
  const googleUrl = `https://generativelanguage.googleapis.com/v1beta/models/${selectedModel}:generateContent?key=${apiKey}`;

  try {
    // 將前端傳來的問題，轉傳給 Google
    const googleRes = await fetch(googleUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(geminiPayload)
    });

    // 取得 Google 的回覆
    const data = await googleRes.json();

    // 將結果回傳給您的前端網頁（附帶實際使用的模型標頭方便除錯）
    res.setHeader('X-Gemini-Model', selectedModel);
    return res.status(googleRes.status).json(data);

  } catch (error) {
    console.error("Gemini API Error:", error);
    return res.status(500).json({ error: '連線至 Gemini 發生錯誤' });
  }
}
