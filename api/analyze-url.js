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

function decodeHtmlEntities(text) {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
}

function extractMeta(html, property) {
  // Matches both <meta property="og:x" content="..."> and the reversed order
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${property}["'][^>]*content=["']([^"']*)["']`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${property}["']`, 'i'),
  ]
  for (const re of patterns) {
    const m = html.match(re)
    if (m) return decodeHtmlEntities(m[1].trim())
  }
  return ''
}

function extractPageContent(html) {
  const titleTag = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').trim()
  const ogTitle = extractMeta(html, 'og:title')
  const ogDescription = extractMeta(html, 'og:description')
  const metaDescription = extractMeta(html, 'description')

  const text = decodeHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 6000)

  return {
    title: decodeHtmlEntities(titleTag),
    ogTitle,
    ogDescription: ogDescription || metaDescription,
    text,
  }
}

const BLOCKED_MESSAGE =
  '這個網站阻擋了自動抓取（Threads、Instagram 等網站常見），沒辦法自動分析，請手動填寫標題與備註後儲存。'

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
    const rawUrl = String(body.url || '').trim()
    const categories = Array.isArray(body.categories)
      ? body.categories.map((c) => String(c).trim()).filter(Boolean)
      : []

    let target
    try {
      target = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`)
      if (!/^https?:$/.test(target.protocol)) throw new Error('bad protocol')
    } catch {
      return res.status(400).json({ error: 'Invalid URL' })
    }

    // ---- 抓取網頁（帶常見瀏覽器 User-Agent，8 秒逾時避免被慢速網站拖死）----
    let html = ''
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 8000)
      try {
        const pageRes = await fetch(target.toString(), {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.8',
          },
          redirect: 'follow',
          signal: controller.signal,
        })
        if (!pageRes.ok) throw new Error(`HTTP ${pageRes.status}`)
        html = await pageRes.text()
      } finally {
        clearTimeout(timer)
      }
    } catch (err) {
      console.error('analyze-url fetch error:', err)
      // 被網站阻擋或抓取失敗：回傳友善提示，不中斷前端流程
      return res.status(200).json({ blocked: true, message: BLOCKED_MESSAGE, title: '', note: '', category: '' })
    }

    const page = extractPageContent(html)
    const hasContent = page.ogTitle || page.title || page.text.length >= 80
    if (!hasContent) {
      return res.status(200).json({ blocked: true, message: BLOCKED_MESSAGE, title: '', note: '', category: '' })
    }

    const categoryInstruction = categories.length > 0
      ? `請從以下現有分類中挑選最適合的一個名稱填入 "category"（若都不適合請回傳空字串 ""）：${categories.join('、')}`
      : `若無法判斷分類，"category" 請回傳空字串 ""。`

    const prompt = [
      '你是一個書籤整理助手，請根據以下網頁內容，以繁體中文輸出 JSON 格式結果。',
      'JSON 欄位規定如下：',
      '- "title": 精簡明確的繁體中文標題，能一眼看出這則書籤的主題（20 字以內，不要直接照抄冗長的網頁標題）。',
      '- "note": 50 到 100 字的重點摘要，並在結尾附上 3 到 5 個方便日後搜尋的關鍵字，格式為「關鍵字：關鍵字1、關鍵字2、關鍵字3」。',
      `- "category": ${categoryInstruction}`,
      '只回傳合法的 JSON 物件，不要包含任何額外說明。',
      '',
      `網址：${target.toString()}`,
      page.ogTitle ? `og:title：${page.ogTitle}` : '',
      page.title ? `網頁標題：${page.title}` : '',
      page.ogDescription ? `og:description：${page.ogDescription}` : '',
      page.text ? `主要內容：${page.text}` : '',
    ]
      .filter(Boolean)
      .join('\n')

    const requestBody = JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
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
    console.error('analyze-url error:', err)
    return res.status(500).json({ error: 'Failed to analyze URL' })
  }
}
