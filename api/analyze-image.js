const MODELS = ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.8-flash-lite']

// 放寬 Vercel 函數最長執行時間（秒），避免多模型備援鏈被平台提早切斷
export const maxDuration = 60

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function stripCodeFences(text) {
  return text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) {
    return res.status(500).json({ error: 'Missing GEMINI_API_KEY' })
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {})
    const rawBase64 = String(body.imageBase64 || '')
    const imageBase64 = rawBase64.replace(/^data:[^;]+;base64,/, '')
    const mimeType = String(body.mimeType || 'image/webp')
    const categories = Array.isArray(body.categories)
      ? body.categories.map((c) => String(c).trim()).filter(Boolean)
      : []

    if (!imageBase64) {
      return res.status(400).json({ error: 'Missing imageBase64' })
    }

    const categoryInstruction = categories.length > 0
      ? `請從以下現有分類中挑選最適合的一個名稱填入 "category"（若都不適合請回傳空字串 ""）：${categories.join('、')}`
      : `若無法判斷分類，"category" 請回傳空字串 ""。`

    const prompt = [
      '你是一個書籤整理助手，請分析這張圖片（可能是照片、網頁截圖、筆記、商品或旅遊資訊），並以繁體中文輸出 JSON 格式結果。',
      'JSON 欄位規定如下：',
      '- "title": 簡潔明確的書籤標題（15 字以內）。',
      '- "note": 包含圖片中的重點內容摘要、關鍵文字資訊，以及方便日後搜尋的關鍵字（約 30 到 100 字）。',
      `- "category": ${categoryInstruction}`,
      '只回傳合法的 JSON 物件，不要包含任何額外說明。',
    ].join('\n')

    const requestBody = JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            {
              inlineData: {
                mimeType,
                data: imageBase64,
              },
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
      },
    })

    let data = null
    let lastError = 'Unknown error'

    for (let i = 0; i < MODELS.length; i++) {
      const model = MODELS[i]
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`

      let response
      try {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 10000)
        try {
          response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: requestBody,
            signal: controller.signal,
          })
        } finally {
          clearTimeout(timer)
        }
      } catch (fetchErr) {
        // 單一模型逾時或連線失敗：不要整條鏈卡死，換下一個模型
        lastError =
          fetchErr?.name === 'AbortError' ? `Model ${model} timed out` : String(fetchErr?.message || fetchErr)
        console.error(`Gemini fetch error (${model}):`, lastError)
        if (i < MODELS.length - 1) await sleep(500)
        continue
      }

      if (response.ok) {
        data = await response.json()
        break
      }

      const errData = await response.json().catch(() => ({}))
      const errMsg = errData.error?.message || 'Unknown error'
      lastError = errMsg
      console.error(`Gemini API error (${model}):`, response.status, errMsg)

      // 任何錯誤（503 忙碌、模型下架、配額等）都繼續試下一個模型，不要提早放棄整條鏈
      if (i < MODELS.length - 1) {
        await sleep(500)
      }
    }

    if (!data) {
      return res.status(502).json({ error: lastError })
    }

    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || ''
    const parsed = JSON.parse(stripCodeFences(rawText))

    return res.status(200).json({
      title: typeof parsed.title === 'string' ? parsed.title.trim() : '',
      note: typeof parsed.note === 'string' ? parsed.note.trim() : '',
      category: typeof parsed.category === 'string' ? parsed.category.trim() : '',
    })
  } catch (err) {
    console.error('analyze-image error:', err)
    return res.status(500).json({ error: 'Failed to analyze image' })
  }
}
