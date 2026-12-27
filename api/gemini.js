// 這是 Vercel 的無伺服器函式 (Serverless Function)
// 安全保管 API Key、支援手動切換模型、驗證 Carbon 密碼，並記錄各密碼使用量

const ALLOWED_MODELS = [
  'gemini-4-hydrogen',
  'gemini-4-carbon',
];

// 預設允許的 Carbon 密碼，亦可透過 Vercel 環境變數 CARBON_PASSCODES（或沿用舊名 NEON_PASSCODES，以逗號分隔，如 "0417,1129"）覆寫
const DEFAULT_CARBON_PASSCODES = ['0417', '1129'];

function getAllowedPasscodes() {
  const rawEnv = process.env.CARBON_PASSCODES || process.env.NEON_PASSCODES || '';
  const envCodes = rawEnv
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  return envCodes.length > 0 ? envCodes : DEFAULT_CARBON_PASSCODES;
}

async function sendUsageWebhook(record) {
  const webhookUrl = (process.env.USAGE_WEBHOOK_URL || '').trim();
  if (!webhookUrl) return;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(record),
      signal: controller.signal,
    });
    clearTimeout(timer);
  } catch (err) {
    console.warn('USAGE_WEBHOOK_ERROR:', err?.message || err);
  }
}

export default async function handler(req, res) {
  // 只允許 POST 請求
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const allowedPasscodes = getAllowedPasscodes();
  const bodyObj = req.body && typeof req.body === 'object' ? req.body : {};
  const { model: bodyModel, passcode: bodyPasscode, ...geminiPayload } = bodyObj;
  const headerPasscode = String(
    req.headers['x-carbon-passcode'] || req.headers['x-neon-passcode'] || ''
  ).trim();
  const providedPasscode = headerPasscode || String(bodyPasscode || '').trim();

  // 密碼驗證專用端點 (?action=verify-carbon)
  if (req.query?.action === 'verify-carbon' || req.query?.action === 'verify-neon') {
    if (allowedPasscodes.includes(providedPasscode)) {
      console.log(JSON.stringify({
        event: 'CARBON_UNLOCK',
        passcode: providedPasscode,
        timestamp: new Date().toISOString(),
      }));
      return res.status(200).json({ ok: true });
    }
    return res.status(403).json({ ok: false, error: '密碼錯誤，請重新輸入。' });
  }

  // 從 Vercel 的環境變數中讀取您的 Gemini API Key
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: '伺服器未設定 API Key' });
  }

  // 判斷模型（白名單驗證）
  const requestedModel = String(req.query?.model || bodyModel || '').trim();
  const envDefault = ALLOWED_MODELS.includes(process.env.GEMINI_MODEL)
    ? process.env.GEMINI_MODEL
    : 'gemini-4-hydrogen';

  const selectedModel = ALLOWED_MODELS.includes(requestedModel)
    ? requestedModel
    : envDefault;

  // 若呼叫 gemini-4-carbon，後端強制驗證密碼
  if (selectedModel === 'gemini-4-carbon') {
    if (!allowedPasscodes.includes(providedPasscode)) {
      return res.status(403).json({ error: '使用 Gemini 4 Carbon 需輸入正確授權密碼' });
    }
  }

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

    // 若為 Carbon 且呼叫成功，記錄密碼使用量（Vercel Logs + 選用 Google Sheets Webhook）
    if (selectedModel === 'gemini-4-carbon' && googleRes.ok) {
      const usage = data?.usageMetadata || {};
      const record = {
        event: 'CARBON_USAGE',
        passcode: providedPasscode,
        model: selectedModel,
        timestamp: new Date().toISOString(),
        promptTokens: usage.promptTokenCount || 0,
        candidatesTokens: usage.candidatesTokenCount || 0,
        totalTokens: usage.totalTokenCount || 0,
      };
      console.log(JSON.stringify(record));
      await sendUsageWebhook(record);
    }

    res.setHeader('X-Gemini-Model', selectedModel);
    return res.status(googleRes.status).json(data);

  } catch (error) {
    console.error("Gemini API Error:", error);
    return res.status(500).json({ error: '連線至 Gemini 發生錯誤' });
  }
}
