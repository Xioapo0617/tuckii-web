import { useEffect, useMemo, useRef, useState } from 'react'
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signOut
} from 'firebase/auth'
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch
} from 'firebase/firestore'
import { auth, db, googleProvider } from './firebase'
import { compressImageForUpload, compressImageToJpeg } from './utils/image'
import {
  TuckiiBackgroundStars,
  TuckiiEmptyIllustration,
  TuckiiHeaderMascot,
  TuckiiMagicSpinner,
  TuckiiToastIcon
} from './components/TuckiiSprites'

const DEFAULT_CATEGORIES = ['口袋名單', '靈感', '學習筆記', '旅行計畫']
const CATEGORY_COLORS = ['#8B5CF6', '#F59E0B', '#10B981', '#EC4899', '#38BDF8', '#F97316', '#14B8A6', '#6366F1']

const SHORTCUT_ICLOUD_URL = 'https://www.icloud.com/shortcuts/020967af69c8475b91c26618e44ea50f'
const ONBOARDING_KEY = 'tuckii_onboarding_done_v1'

const TABS = [
  { key: 'home', label: '收藏', icon: '🔖' },
  { key: 'categories', label: '分類', icon: '🗂️' },
  { key: 'notes', label: '筆記', icon: '📝' },
  { key: 'profile', label: '個人', icon: '👤' }
]

function normalizeUrl(raw) {
  const trimmed = (raw || '').trim()
  if (!trimmed) return ''
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  return 'https://' + trimmed
}

function guessTitle(url) {
  try {
    return new URL(normalizeUrl(url)).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

function faviconUrl(url) {
  try {
    const host = new URL(normalizeUrl(url)).hostname
    return `https://www.google.com/s2/favicons?domain=${host}&sz=64`
  } catch {
    return ''
  }
}

function getBookmarkImages(b) {
  if (!b) return []
  if (Array.isArray(b.images) && b.images.length > 0) {
    return b.images.filter((u) => typeof u === 'string' && u.trim())
  }
  if (typeof b.imageUrl === 'string' && b.imageUrl.trim()) {
    return [b.imageUrl.trim()]
  }
  return []
}

function getCategorySubs(cat) {
  if (!cat || !Array.isArray(cat.subCategories)) return []
  return cat.subCategories.filter((s) => typeof s === 'string' && s.trim())
}

function revokeModalObjectUrls(images) {
  if (!Array.isArray(images)) return
  images.forEach((img) => {
    if (img?.isObjectUrl && img?.previewUrl) {
      URL.revokeObjectURL(img.previewUrl)
    }
  })
}

// 帶逾時的 fetch：超過 timeoutMs 就 abort，避免 AI 請求無限卡住
async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...options, signal: controller.signal })
  } finally {
    window.clearTimeout(timer)
  }
}

export default function App() {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)
  const [categories, setCategories] = useState([])
  const [bookmarks, setBookmarks] = useState([])
  const [dataReady, setDataReady] = useState(false)

  const [tab, setTab] = useState('home')
  const [urlInput, setUrlInput] = useState('')
  const [keyword, setKeyword] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('all') // 'all' | categoryId | 'uncategorized'
  const [selectedSubCategory, setSelectedSubCategory] = useState('all') // 'all' | subCategoryName

  const [saveModal, setSaveModal] = useState(null) // { type: 'url'|'image', url?, title, note, categoryId, subCategory?, images?, selectedImageIdx?, analyzing?, titleEdited?, noteEdited? }
  const [saving, setSaving] = useState(false)
  const [pickerBookmark, setPickerBookmark] = useState(null) // 正在改分類的書籤
  const [pickerExpandedCatId, setPickerExpandedCatId] = useState('') // 分類選單展開中的主分類
  const [noteModal, setNoteModal] = useState(null) // { id, title, text }
  const [editBookmark, setEditBookmark] = useState(null) // { id, title, note, url, type, categoryId, subCategory, images } 正在編輯的書籤
  const [editSaving, setEditSaving] = useState(false)
  const [editAnalyzing, setEditAnalyzing] = useState(false) // 編輯視窗內 AI 重新分析中
  const [lightbox, setLightbox] = useState(null) // { images: string[], index: number, title: string }
  const [renameCategory, setRenameCategory] = useState(null) // { id, name } 正在改名的分類
  const [subCatModal, setSubCatModal] = useState(null) // { categoryId } 管理子目錄視窗
  const [newSubCatName, setNewSubCatName] = useState('')
  const [renamingSub, setRenamingSub] = useState(null) // { oldName, newName }
  const [categoryModal, setCategoryModal] = useState(false)
  const [newCategoryName, setNewCategoryName] = useState('')
  const [toast, setToast] = useState('')
  const [guideStep, setGuideStep] = useState(null) // null = 關閉；0~3 = 新手引導步驟
  const [updatingApp, setUpdatingApp] = useState(false)

  const handleForceUpdate = async () => {
    if (updatingApp) return
    setUpdatingApp(true)
    try {
      if ('serviceWorker' in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations()
        await Promise.all(registrations.map((reg) => reg.unregister()))
      }
      if ('caches' in window) {
        const cacheNames = await caches.keys()
        await Promise.all(cacheNames.map((name) => caches.delete(name)))
      }
    } catch (err) {
      console.error('強制更新清除快取失敗:', err)
    } finally {
      window.location.replace(`${window.location.origin}/?v=${Date.now()}`)
    }
  }

  const pendingUrlRef = useRef(null)
  const pendingImageRef = useRef(false) // ?action=image 帶入時，登入後自動開收藏圖片視窗
  const pendingSharedImageRef = useRef('') // ?action=image&imageUrl=... 捷徑已上傳好的圖片網址
  const urlInputRef = useRef(null)
  const imageInputRef = useRef(null)
  const editAddImageInputRef = useRef(null)
  const editReplaceImageInputRef = useRef(null)
  const editReplaceIndexRef = useRef(-1)
  const toastTimerRef = useRef(null)
  const categoriesRef = useRef(categories)
  categoriesRef.current = categories

  const showToast = (msg, duration = 2200) => {
    setToast(msg)
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(''), duration)
  }

  // ---- 首次使用：自動跳出新手引導（看過後記錄在 localStorage，不再自動跳）----
  useEffect(() => {
    if (loading) return
    try {
      if (!window.localStorage.getItem(ONBOARDING_KEY)) setGuideStep(0)
    } catch {
      // localStorage 不可用時就不自動跳
    }
  }, [loading])

  const closeGuide = () => {
    try {
      window.localStorage.setItem(ONBOARDING_KEY, '1')
    } catch {
      // 忽略寫入失敗
    }
    setGuideStep(null)
  }

  const openGuide = () => setGuideStep(0)

  // ---- 讀取 ?url=... 或 Share Target 參數（iPhone 捷徑用）----
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const rawUrl = params.get('url')
    const rawText = params.get('text')
    let incoming = rawUrl
    if (!incoming && rawText) {
      const match = rawText.match(/https?:\/\/\S+/i)
      incoming = match ? match[0] : rawText
    }
    if (incoming) {
      pendingUrlRef.current = incoming
      window.history.replaceState({}, '', window.location.pathname)
    }
    // iOS 捷徑分享圖片：?action=image 表示要開收藏圖片視窗；
    // 若同時帶 imageUrl，代表捷徑已透過 /api/shortcut-upload 把圖片上傳到 R2，直接帶入預覽
    if (params.get('action') === 'image') {
      const sharedImageUrl = params.get('imageUrl')
      if (sharedImageUrl && /^https?:\/\//i.test(sharedImageUrl)) {
        pendingSharedImageRef.current = sharedImageUrl
      } else {
        pendingImageRef.current = true
      }
      window.history.replaceState({}, '', window.location.pathname)
    }
  }, [])

  // ---- 登入狀態與 Redirect 結果處理 ----
  useEffect(() => {
    const fallbackTimer = window.setTimeout(() => {
      setLoading(false)
    }, 3000)

    getRedirectResult(auth).catch((err) => {
      console.error('Google redirect sign-in error:', err)
      alert(err.code + ': ' + err.message)
      showToast('登入失敗，請再試一次')
      setLoading(false)
    })

    const unsub = onAuthStateChanged(
      auth,
      (u) => {
        setUser(u)
        setLoading(false)
        if (!u) {
          setCategories([])
          setBookmarks([])
          setDataReady(false)
        }
      },
      (err) => {
        console.error('Auth state error:', err)
        setLoading(false)
      }
    )

    return () => {
      window.clearTimeout(fallbackTimer)
      unsub()
    }
  }, [])

  const handleGoogleSignIn = async () => {
    try {
      await signInWithPopup(auth, googleProvider)
    } catch (error) {
      console.error('Google sign-in error:', error)
      alert(error.code + ': ' + error.message)
      showToast('登入失敗，請再試一次')
    }
  }

  // ---- Firestore 訂閱（只讀寫自己的資料）----
  useEffect(() => {
    if (!user) return
    const fallbackTimer = window.setTimeout(() => {
      setLoading(false)
    }, 3000)
    const catQ = query(collection(db, 'users', user.uid, 'categories'), orderBy('createdAt', 'asc'))
    const bmQ = query(collection(db, 'users', user.uid, 'bookmarks'), orderBy('createdAt', 'desc'))
    const unsubCat = onSnapshot(
      catQ,
      (snap) => {
        setCategories(snap.docs.map((d) => ({ id: d.id, ...d.data() })))
        setDataReady(true)
        setLoading(false)
      },
      (err) => {
        console.error('Categories snapshot error:', err)
        setDataReady(true)
        setLoading(false)
      }
    )
    const unsubBm = onSnapshot(
      bmQ,
      (snap) => {
        setBookmarks(snap.docs.map((d) => ({ id: d.id, ...d.data() })))
        setLoading(false)
      },
      (err) => {
        console.error('Bookmarks snapshot error:', err)
        setLoading(false)
      }
    )
    return () => {
      window.clearTimeout(fallbackTimer)
      unsubCat()
      unsubBm()
    }
  }, [user])

  // ---- 首次登入：建立預設分類 ----
  useEffect(() => {
    if (!user || !dataReady) return
    ;(async () => {
      try {
        const metaRef = doc(db, 'users', user.uid)
        const metaSnap = await getDoc(metaRef)
        if (metaSnap.exists() && metaSnap.data().initialized) return
        if (categories.length === 0) {
          const batch = writeBatch(db)
          DEFAULT_CATEGORIES.forEach((name, i) => {
            const ref = doc(collection(db, 'users', user.uid, 'categories'))
            batch.set(ref, { name, color: CATEGORY_COLORS[i % CATEGORY_COLORS.length], subCategories: [], createdAt: serverTimestamp() })
          })
          await batch.commit()
        }
        await setDoc(metaRef, { initialized: true }, { merge: true })
      } catch (err) {
        console.error('Initialize default categories error:', err)
      } finally {
        setLoading(false)
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, dataReady])

  // ---- 登入後處理捷徑帶入的網址：自動填入並跳出分類選擇視窗 ----
  useEffect(() => {
    if (user && dataReady && pendingUrlRef.current) {
      const url = pendingUrlRef.current
      pendingUrlRef.current = null
      openSaveModal(url)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, dataReady, categories.length])

  // ---- 登入後處理 ?action=image：捷徑已上傳圖片就直接帶入預覽，否則開空視窗嘗試剪貼簿 ----
  useEffect(() => {
    if (user && dataReady && (pendingImageRef.current || pendingSharedImageRef.current)) {
      const sharedUrl = pendingSharedImageRef.current
      pendingImageRef.current = false
      pendingSharedImageRef.current = ''
      if (sharedUrl) {
        openImportedImageModal(sharedUrl)
      } else {
        void openImageShareModal()
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, dataReady, categories.length])

  const uploadImageBlobToR2 = async (blob, mimeType, uid) => {
    let targetBlob = blob
    let targetMime = mimeType || blob?.type || 'image/jpeg'

    if (targetMime !== 'image/jpeg' || targetBlob?.type !== 'image/jpeg') {
      const compressed = await compressImageToJpeg(targetBlob, 1600, 0.85)
      targetBlob = compressed.blob
      targetMime = compressed.mimeType
    }

    const signRes = await fetch('/api/r2-upload-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contentType: targetMime,
        userId: uid
      })
    })
    if (!signRes.ok) {
      const errData = await signRes.json().catch(() => ({}))
      const detail = errData.error || signRes.statusText || '無法取得上傳網址'
      throw new Error(`API ${signRes.status}: ${detail}`)
    }
    const { uploadUrl, publicUrl } = await signRes.json()

    let putRes
    try {
      putRes = await fetch(uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': targetMime },
        body: targetBlob
      })
    } catch (networkErr) {
      throw new Error(`R2 連線失敗 (${networkErr?.message || '網路或 CORS 錯誤'})`)
    }
    if (!putRes.ok) {
      const errText = await putRes.text().catch(() => '')
      const codeMatch = errText.match(/<Code>([^<]+)<\/Code>/)
      const msgMatch = errText.match(/<Message>([^<]+)<\/Message>/)
      const detail = codeMatch?.[1] || msgMatch?.[1] || putRes.statusText || ''
      throw new Error(`R2 ${putRes.status}${detail ? `: ${detail}` : ''}`)
    }
    return publicUrl
  }

  const closeSaveModal = () => {
    setSaveModal((prev) => {
      revokeModalObjectUrls(prev?.images)
      return null
    })
  }

  const openSaveModal = (url) => {
    const clean = normalizeUrl(url)
    setSaveModal({
      type: 'url',
      url: clean,
      title: guessTitle(clean),
      note: '',
      categoryId: categories[0]?.id || '',
      subCategory: ''
    })
  }

  const handleImagesSelected = async (fileOrList) => {
    const files = Array.from(
      fileOrList instanceof File ? [fileOrList] : (fileOrList || [])
    ).filter((f) => f && f.type?.startsWith('image/'))
    if (files.length === 0) return

    try {
      const processed = []
      for (const file of files) {
        const compressed = await compressImageForUpload(file, 1600, 0.85)
        processed.push({
          id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          previewUrl: compressed.previewUrl,
          isObjectUrl: true,
          blob: compressed.blob,
          mimeType: compressed.mimeType,
          file,
          remoteUrl: ''
        })
      }

      const firstFile = files[0]
      const rawName = (firstFile.name || '').replace(/\.[^.]+$/, '').trim()
      const defaultTitle = rawName && rawName !== 'image' ? rawName : '圖片書籤'
      const currentCats = categoriesRef.current

      // 開窗後不自動跑 AI：使用者可直接手動填標題與備註儲存，
      // 需要時再點右上角「✨ AI 辨識」按鈕呼叫 handleAnalyzeImage
      setSaveModal((prev) => {
        if (prev?.type === 'image') {
          const nextImages = [...(prev.images || []), ...processed]
          return {
            ...prev,
            images: nextImages,
            selectedImageIdx: prev.images?.length ? prev.selectedImageIdx : 0
          }
        }
        revokeModalObjectUrls(prev?.images)
        return {
          type: 'image',
          title: defaultTitle,
          note: '',
          categoryId: currentCats[0]?.id || '',
          subCategory: '',
          images: processed,
          selectedImageIdx: 0,
          analyzing: false,
          titleEdited: false,
          noteEdited: false
        }
      })
    } catch {
      showToast('圖片處理失敗，請換一張試試')
    }
  }

  const removeSaveModalImage = (idx) => {
    setSaveModal((prev) => {
      if (!prev || prev.type !== 'image') return prev
      const target = prev.images?.[idx]
      if (target?.isObjectUrl && target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl)
      }
      const nextImages = (prev.images || []).filter((_, i) => i !== idx)
      const nextSelected =
        nextImages.length === 0
          ? 0
          : Math.min(prev.selectedImageIdx || 0, nextImages.length - 1)
      return { ...prev, images: nextImages, selectedImageIdx: nextSelected }
    })
  }

  // ---- AI 辨識圖片（手動點擊才呼叫）：針對目前選中（預設第一張）圖片壓縮至長邊 1024px 的 JPEG，並設 15 秒逾時 ----
  const handleAnalyzeImage = async () => {
    const modal = saveModal
    if (!modal || modal.type !== 'image' || modal.analyzing) return
    const targetImg = modal.images?.[modal.selectedImageIdx || 0] || modal.images?.[0]
    if (!targetImg) return
    const targetId = targetImg.id
    const currentCats = categoriesRef.current
    setSaveModal((prev) => (prev ? { ...prev, analyzing: true } : prev))
    try {
      let source = targetImg.file || targetImg.blob
      if (!source && targetImg.remoteUrl) {
        // 捷徑帶入的圖片已在 R2：抓回來壓縮後再送 AI 辨識
        const imgRes = await fetch(targetImg.remoteUrl)
        if (!imgRes.ok) throw new Error('Failed to load imported image')
        source = await imgRes.blob()
      }
      if (!source) {
        setSaveModal((prev) => (prev ? { ...prev, analyzing: false } : prev))
        return
      }
      const compressed = await compressImageToJpeg(source, 1024, 0.8)
      const res = await fetchWithTimeout(
        '/api/analyze-image',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: compressed.base64,
            mimeType: compressed.mimeType,
            categories: currentCats.map((c) => c.name)
          })
        },
        15000
      )
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        throw new Error(errData.error || `AI analyze failed (${res.status})`)
      }
      const ai = await res.json()
      setSaveModal((prev) => {
        if (!prev || prev.type !== 'image' || !prev.images?.some((i) => i.id === targetId)) return prev
        const matchedCat = ai.category
          ? currentCats.find((c) => c.name.trim().toLowerCase() === ai.category.trim().toLowerCase())
          : null
        return {
          ...prev,
          title: !prev.titleEdited && ai.title ? ai.title : prev.title,
          note: !prev.noteEdited && ai.note ? ai.note : prev.note,
          categoryId: matchedCat ? matchedCat.id : prev.categoryId,
          analyzing: false
        }
      })
      showToast('AI 辨識完成')
    } catch (err) {
      console.error('AI analyze error:', err)
      setSaveModal((prev) => (prev ? { ...prev, analyzing: false } : prev))
      showToast(err?.name === 'AbortError' ? 'AI 辨識逾時，請稍後再試' : 'AI 辨識失敗，請稍後再試')
    }
  }

  // ---- AI 分析網址（手動點擊才呼叫）：自動填入標題、備註與分類，不阻擋手動儲存 ----
  const handleAnalyzeUrl = async () => {
    const modal = saveModal
    if (!modal || modal.type !== 'url' || modal.analyzing) return
    const url = normalizeUrl(modal.url)
    if (!url) {
      showToast('先貼上網址再分析')
      return
    }
    const currentCats = categoriesRef.current
    setSaveModal((prev) => (prev ? { ...prev, analyzing: true } : prev))
    try {
      const res = await fetchWithTimeout(
        '/api/analyze-url',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url, categories: currentCats.map((c) => c.name) })
        },
        45000
      )
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        throw new Error(errData.error || `AI analyze failed (${res.status})`)
      }
      const ai = await res.json()
      if (ai.blocked) {
        setSaveModal((prev) => (prev ? { ...prev, analyzing: false } : prev))
        showToast(ai.message || '這個網站阻擋了自動抓取，請手動填寫')
        return
      }
      setSaveModal((prev) => {
        if (!prev || prev.type !== 'url') return prev
        const matchedCat = ai.category
          ? currentCats.find((c) => c.name.trim().toLowerCase() === ai.category.trim().toLowerCase())
          : null
        return {
          ...prev,
          title: !prev.titleEdited && ai.title ? ai.title : prev.title,
          note: !prev.noteEdited && ai.note ? ai.note : prev.note,
          categoryId: matchedCat ? matchedCat.id : prev.categoryId,
          analyzing: false
        }
      })
      showToast('AI 分析完成')
    } catch (err) {
      console.error('AI analyze URL error:', err)
      setSaveModal((prev) => (prev ? { ...prev, analyzing: false } : prev))
      showToast(err?.name === 'AbortError' ? 'AI 分析逾時，請稍後再試' : 'AI 分析失敗，請稍後再試')
    }
  }

  // ---- 讀取剪貼簿中的圖片（iOS Safari 自動讀取常被權限擋下，失敗回傳 null 或 throw）----
  const readClipboardImageFile = async () => {
    if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') return null
    const items = await navigator.clipboard.read()
    for (const item of items) {
      const imageType = item.types.find((t) => t.startsWith('image/'))
      if (imageType) {
        const blob = await item.getType(imageType)
        const ext = imageType.split('/')[1]?.split('+')[0] || 'png'
        return new File([blob], `shared-${Date.now()}.${ext}`, { type: imageType })
      }
    }
    return null
  }

  // ---- 捷徑已上傳圖片（?action=image&imageUrl=...）：直接開視窗帶入第一張預覽，不需剪貼簿 ----
  const openImportedImageModal = (imageUrl) => {
    setSaveModal({
      type: 'image',
      title: '圖片書籤',
      note: '',
      categoryId: categoriesRef.current[0]?.id || '',
      subCategory: '',
      images: [
        {
          id: `imported-${Date.now()}`,
          previewUrl: imageUrl,
          isObjectUrl: false,
          blob: null,
          mimeType: '',
          file: null,
          remoteUrl: imageUrl
        }
      ],
      selectedImageIdx: 0,
      analyzing: false,
      titleEdited: false,
      noteEdited: false
    })
  }

  // ---- ?action=image 專用：先自動試讀剪貼簿，成功直接帶入；失敗改開空視窗顯示「貼上」按鈕 ----
  const openImageShareModal = async () => {
    try {
      const file = await readClipboardImageFile()
      if (file) {
        handleImagesSelected(file)
        return
      }
    } catch {
      // 權限被擋或剪貼簿沒有圖片：改開空視窗，讓使用者點按鈕貼上
    }
    setSaveModal({
      type: 'image',
      title: '圖片書籤',
      note: '',
      categoryId: categoriesRef.current[0]?.id || '',
      subCategory: '',
      images: [],
      selectedImageIdx: 0,
      analyzing: false,
      titleEdited: false,
      noteEdited: false
    })
  }

  const handlePasteSharedImage = async () => {
    try {
      const file = await readClipboardImageFile()
      if (file) {
        handleImagesSelected(file)
        return
      }
      showToast('剪貼簿裡沒有圖片，請先從分享選單複製圖片')
    } catch {
      showToast('iOS 沒有放行讀取，請改用下方「長按貼上」框')
    }
  }

  // ---- 編輯視窗內「AI 重新分析」：網址走 analyze-url、圖片走 analyze-image，補分析舊書籤 ----
  const handleReanalyzeEdit = async () => {
    const target = editBookmark
    if (!target || editAnalyzing) return
    const currentCats = categoriesRef.current
    setEditAnalyzing(true)
    try {
      let ai = null
      if (target.url) {
        const res = await fetchWithTimeout(
          '/api/analyze-url',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: normalizeUrl(target.url), categories: currentCats.map((c) => c.name) })
          },
          45000
        )
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}))
          throw new Error(errData.error || `AI analyze failed (${res.status})`)
        }
        ai = await res.json()
        if (ai.blocked) {
          showToast(ai.message || '這個網站阻擋了自動抓取，無法重新分析')
          return
        }
      } else if (target.images?.length > 0) {
        const firstImg = target.images[0]
        let blob = firstImg.file || firstImg.blob
        if (!blob && firstImg.remoteUrl) {
          const imgRes = await fetch(firstImg.remoteUrl)
          if (!imgRes.ok) throw new Error('Failed to load image')
          blob = await imgRes.blob()
        }
        if (!blob) throw new Error('Failed to load image')
        const compressed = await compressImageToJpeg(blob, 1024, 0.8)
        const res = await fetchWithTimeout(
          '/api/analyze-image',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              imageBase64: compressed.base64,
              mimeType: compressed.mimeType,
              categories: currentCats.map((c) => c.name)
            })
          },
          15000
        )
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}))
          throw new Error(errData.error || `AI analyze failed (${res.status})`)
        }
        ai = await res.json()
      } else {
        showToast('這則書籤沒有可分析的來源')
        return
      }
      setEditBookmark((prev) => {
        if (!prev || prev.id !== target.id) return prev
        return {
          ...prev,
          title: ai.title || prev.title,
          note: ai.note || prev.note
        }
      })
      showToast('AI 重新分析完成，確認後按儲存')
    } catch (err) {
      console.error('AI re-analyze error:', err)
      showToast(err?.name === 'AbortError' ? 'AI 重新分析逾時，請稍後再試' : 'AI 重新分析失敗，請稍後再試')
    } finally {
      setEditAnalyzing(false)
    }
  }

  // ---- 監聽剪貼簿貼上圖片（Ctrl+V / paste 事件）----
  useEffect(() => {
    if (!user) return
    const onPaste = (e) => {
      const items = e.clipboardData?.items
      if (!items) return
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile()
          if (file) {
            e.preventDefault()
            handleImagesSelected(file)
          }
          break
        }
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user])

  const handlePasteAndSave = async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (text && text.trim()) {
        openSaveModal(text)
        return
      }
    } catch {
      // 剪貼簿權限被拒時，改用輸入框內容
    }
    if (urlInput.trim()) {
      openSaveModal(urlInput)
    } else {
      urlInputRef.current?.focus()
      showToast('先貼上網址，或允許讀取剪貼簿')
    }
  }

  const handleSaveBookmark = async () => {
    if (!user || !saveModal || saving) return

    if (saveModal.type === 'image') {
      const items = saveModal.images || []
      if (items.length === 0) return
      setSaving(true)
      try {
        const uploadedUrls = []
        for (const item of items) {
          if (item.remoteUrl) {
            uploadedUrls.push(item.remoteUrl)
          } else if (item.blob) {
            const url = await uploadImageBlobToR2(item.blob, item.mimeType || 'image/jpeg', user.uid)
            uploadedUrls.push(url)
          }
        }
        await addDoc(collection(db, 'users', user.uid, 'bookmarks'), {
          type: 'image',
          images: uploadedUrls,
          imageUrl: uploadedUrls[0] || '',
          title: (saveModal.title || '').trim() || '圖片書籤',
          note: (saveModal.note || '').trim(),
          categoryId: saveModal.categoryId || '',
          subCategory: (saveModal.subCategory || '').trim(),
          createdAt: serverTimestamp()
        })
        closeSaveModal()
        showToast('已收藏圖片')
      } catch (err) {
        console.error(err)
        showToast(err?.message ? `圖片上傳失敗：${err.message}` : '圖片上傳失敗：未知錯誤', 4500)
      } finally {
        setSaving(false)
      }
      return
    }

    const url = normalizeUrl(saveModal.url)
    if (!url) return
    setSaving(true)
    try {
      await addDoc(collection(db, 'users', user.uid, 'bookmarks'), {
        url,
        title: (saveModal.title || '').trim() || guessTitle(url),
        note: (saveModal.note || '').trim(),
        categoryId: saveModal.categoryId || '',
        subCategory: (saveModal.subCategory || '').trim(),
        createdAt: serverTimestamp()
      })
      closeSaveModal()
      setUrlInput('')
      showToast('已收藏')
    } finally {
      setSaving(false)
    }
  }

  const openPickerModal = (bookmark) => {
    setPickerBookmark(bookmark)
    setPickerExpandedCatId(bookmark.categoryId || '')
  }

  const handleChangeCategory = async (bookmark, newCategoryId, newSubCategory = '') => {
    if (!user) return
    setPickerBookmark(null)
    setPickerExpandedCatId('')
    const nextCatId = newCategoryId || ''
    const nextSub = nextCatId ? (newSubCategory || '').trim() : ''
    if ((bookmark.categoryId || '') === nextCatId && (bookmark.subCategory || '') === nextSub) return
    await updateDoc(doc(db, 'users', user.uid, 'bookmarks', bookmark.id), {
      categoryId: nextCatId,
      subCategory: nextSub
    })
    showToast('分類已更新')
  }

  const handleSaveNote = async () => {
    if (!user || !noteModal) return
    await updateDoc(doc(db, 'users', user.uid, 'bookmarks', noteModal.id), {
      note: noteModal.text.trim()
    })
    setNoteModal(null)
    showToast('筆記已儲存')
  }

  const closeEditBookmark = () => {
    setEditBookmark((prev) => {
      revokeModalObjectUrls(prev?.images)
      return null
    })
  }

  const handleEditAddImages = async (fileList) => {
    const files = Array.from(fileList || []).filter((f) => f && f.type?.startsWith('image/'))
    if (files.length === 0) return
    try {
      const processed = []
      for (const file of files) {
        const compressed = await compressImageForUpload(file, 1600, 0.85)
        processed.push({
          id: `edit-add-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          previewUrl: compressed.previewUrl,
          isObjectUrl: true,
          blob: compressed.blob,
          mimeType: compressed.mimeType,
          file,
          remoteUrl: ''
        })
      }
      setEditBookmark((prev) => (prev ? { ...prev, images: [...(prev.images || []), ...processed] } : prev))
    } catch {
      showToast('圖片處理失敗，請換一張試試')
    }
  }

  const handleEditReplaceImage = async (file, idx) => {
    if (!file || !file.type?.startsWith('image/') || idx < 0) return
    try {
      const compressed = await compressImageForUpload(file, 1600, 0.85)
      const replacement = {
        id: `edit-rep-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        previewUrl: compressed.previewUrl,
        isObjectUrl: true,
        blob: compressed.blob,
        mimeType: compressed.mimeType,
        file,
        remoteUrl: ''
      }
      setEditBookmark((prev) => {
        if (!prev) return prev
        const old = prev.images?.[idx]
        if (old?.isObjectUrl && old?.previewUrl) URL.revokeObjectURL(old.previewUrl)
        const nextImages = [...(prev.images || [])]
        nextImages[idx] = replacement
        return { ...prev, images: nextImages }
      })
    } catch {
      showToast('圖片處理失敗，請換一張試試')
    }
  }

  const removeEditBookmarkImage = (idx) => {
    setEditBookmark((prev) => {
      if (!prev) return prev
      const target = prev.images?.[idx]
      if (target?.isObjectUrl && target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl)
      }
      return { ...prev, images: (prev.images || []).filter((_, i) => i !== idx) }
    })
  }

  const handleSaveBookmarkEdit = async () => {
    if (!user || !editBookmark || editSaving) return
    const title = editBookmark.title.trim()
    if (!title) { showToast('名稱不能空白'); return }

    const isImageBookmark = editBookmark.type === 'image' || (editBookmark.images || []).length > 0
    setEditSaving(true)
    try {
      const patch = {
        title,
        note: editBookmark.note.trim(),
        categoryId: editBookmark.categoryId || '',
        subCategory: editBookmark.categoryId ? (editBookmark.subCategory || '').trim() : ''
      }
      if (isImageBookmark) {
        const finalImages = []
        for (const item of editBookmark.images || []) {
          if (item.remoteUrl) {
            finalImages.push(item.remoteUrl)
          } else if (item.blob) {
            const url = await uploadImageBlobToR2(item.blob, item.mimeType || 'image/jpeg', user.uid)
            finalImages.push(url)
          }
        }
        patch.images = finalImages
        patch.imageUrl = finalImages[0] || ''
      }
      await updateDoc(doc(db, 'users', user.uid, 'bookmarks', editBookmark.id), patch)
      closeEditBookmark()
      showToast('已更新')
    } catch (err) {
      console.error(err)
      showToast(err?.message ? `圖片上傳失敗：${err.message}` : '圖片上傳失敗：未知錯誤', 4500)
    } finally {
      setEditSaving(false)
    }
  }

  const handleRenameCategory = async () => {
    if (!user || !renameCategory) return
    const name = renameCategory.name.trim()
    if (!name) { showToast('分類名稱不能空白'); return }
    // 書籤是以 categoryId 連結分類，不存分類名稱，改這筆分類文件即同步反映到該分類下所有書籤
    await updateDoc(doc(db, 'users', user.uid, 'categories', renameCategory.id), { name })
    setRenameCategory(null)
    showToast('分類已改名')
  }

  const handleDeleteBookmark = async (id) => {
    if (!user) return
    if (!window.confirm('刪除這則書籤？')) return
    await deleteDoc(doc(db, 'users', user.uid, 'bookmarks', id))
  }

  const handleAddCategory = async () => {
    const name = newCategoryName.trim()
    if (!user || !name) return
    await addDoc(collection(db, 'users', user.uid, 'categories'), {
      name,
      color: CATEGORY_COLORS[categories.length % CATEGORY_COLORS.length],
      subCategories: [],
      createdAt: serverTimestamp()
    })
    setNewCategoryName('')
    setCategoryModal(false)
    showToast('分類已建立')
  }

  const handleDeleteCategory = async (cat) => {
    if (!user) return
    if (!window.confirm(`刪除分類「${cat.name}」？分類內的書籤會移到未分類，不會被刪除。`)) return
    const affected = bookmarks.filter((b) => b.categoryId === cat.id)
    const batch = writeBatch(db)
    affected.forEach((b) => {
      batch.update(doc(db, 'users', user.uid, 'bookmarks', b.id), { categoryId: '', subCategory: '' })
    })
    await batch.commit()
    await deleteDoc(doc(db, 'users', user.uid, 'categories', cat.id))
    if (selectedCategory === cat.id) {
      setSelectedCategory('all')
      setSelectedSubCategory('all')
    }
    showToast('分類已刪除')
  }

  const handleAddSubCategory = async () => {
    if (!user || !subCatModal) return
    const cat = categories.find((c) => c.id === subCatModal.categoryId)
    if (!cat) return
    const name = newSubCatName.trim()
    if (!name) return
    const existing = getCategorySubs(cat)
    if (existing.some((s) => s.toLowerCase() === name.toLowerCase())) {
      showToast('子目錄名稱已存在')
      return
    }
    await updateDoc(doc(db, 'users', user.uid, 'categories', cat.id), {
      subCategories: [...existing, name]
    })
    setNewSubCatName('')
    showToast('子目錄已新增')
  }

  const handleRenameSubCategory = async () => {
    if (!user || !subCatModal || !renamingSub) return
    const cat = categories.find((c) => c.id === subCatModal.categoryId)
    if (!cat) return
    const oldName = renamingSub.oldName
    const newName = renamingSub.newName.trim()
    if (!newName) { showToast('子目錄名稱不能空白'); return }
    if (newName === oldName) { setRenamingSub(null); return }
    const existing = getCategorySubs(cat)
    if (existing.some((s) => s !== oldName && s.toLowerCase() === newName.toLowerCase())) {
      showToast('子目錄名稱已存在')
      return
    }
    const nextSubs = existing.map((s) => (s === oldName ? newName : s))
    await updateDoc(doc(db, 'users', user.uid, 'categories', cat.id), {
      subCategories: nextSubs
    })
    const affected = bookmarks.filter((b) => b.categoryId === cat.id && (b.subCategory || '') === oldName)
    if (affected.length > 0) {
      const batch = writeBatch(db)
      affected.forEach((b) => {
        batch.update(doc(db, 'users', user.uid, 'bookmarks', b.id), { subCategory: newName })
      })
      await batch.commit()
    }
    if (selectedCategory === cat.id && selectedSubCategory === oldName) {
      setSelectedSubCategory(newName)
    }
    setRenamingSub(null)
    showToast('子目錄已改名')
  }

  const handleDeleteSubCategory = async (cat, subName) => {
    if (!user || !cat) return
    if (!window.confirm(`刪除子目錄「${subName}」？該子目錄下的書籤會保留在「${cat.name}」主分類中，不會被刪除。`)) return
    const affected = bookmarks.filter((b) => b.categoryId === cat.id && (b.subCategory || '') === subName)
    if (affected.length > 0) {
      const batch = writeBatch(db)
      affected.forEach((b) => {
        batch.update(doc(db, 'users', user.uid, 'bookmarks', b.id), { subCategory: '' })
      })
      await batch.commit()
    }
    const nextSubs = getCategorySubs(cat).filter((s) => s !== subName)
    await updateDoc(doc(db, 'users', user.uid, 'categories', cat.id), {
      subCategories: nextSubs
    })
    if (selectedCategory === cat.id && selectedSubCategory === subName) {
      setSelectedSubCategory('all')
    }
    showToast('子目錄已刪除')
  }

  const selectMainCategory = (catId) => {
    setSelectedCategory(catId)
    setSelectedSubCategory('all')
  }

  const countByCategory = useMemo(() => {
    const map = {}
    bookmarks.forEach((b) => {
      const key = b.categoryId || 'uncategorized'
      map[key] = (map[key] || 0) + 1
    })
    return map
  }, [bookmarks])

  const visibleBookmarks = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    return bookmarks.filter((b) => {
      if (selectedCategory === 'uncategorized' && b.categoryId) return false
      if (selectedCategory !== 'all' && selectedCategory !== 'uncategorized') {
        if (b.categoryId !== selectedCategory) return false
        if (selectedSubCategory !== 'all' && (b.subCategory || '') !== selectedSubCategory) return false
      }
      if (!kw) return true
      return (
        (b.title || '').toLowerCase().includes(kw) ||
        (b.url || '').toLowerCase().includes(kw) ||
        (b.note || '').toLowerCase().includes(kw) ||
        (b.subCategory || '').toLowerCase().includes(kw)
      )
    })
  }, [bookmarks, keyword, selectedCategory, selectedSubCategory])

  const notedBookmarks = useMemo(() => bookmarks.filter((b) => (b.note || '').trim()), [bookmarks])
  const unnotedBookmarks = useMemo(() => bookmarks.filter((b) => !(b.note || '').trim()), [bookmarks])

  const categoryName = (id) => categories.find((c) => c.id === id)?.name || '未分類'
  const categoryColor = (id) => categories.find((c) => c.id === id)?.color || '#6B7280'
  const formatBookmarkCategory = (b) => {
    if (!b?.categoryId) return '未分類'
    const main = categoryName(b.categoryId)
    return b.subCategory ? `${main} / ${b.subCategory}` : main
  }

  const openEditBookmarkModal = (b) => {
    const imgs = getBookmarkImages(b)
    setEditBookmark({
      id: b.id,
      title: b.title || '',
      note: b.note || '',
      url: b.url || '',
      type: b.type || (imgs.length > 0 ? 'image' : 'url'),
      categoryId: b.categoryId || '',
      subCategory: b.subCategory || '',
      images: imgs.map((url, idx) => ({
        id: `existing-${idx}-${Date.now()}`,
        previewUrl: url,
        isObjectUrl: false,
        blob: null,
        mimeType: '',
        file: null,
        remoteUrl: url
      }))
    })
  }

  const renderBookmarkCard = (b) => {
    const imgs = getBookmarkImages(b)
    const isImageCard = b.type === 'image' || imgs.length > 0
    return (
      <div key={b.id} className="bg-card border border-white/10 rounded-3xl shadow-card p-4">
        {isImageCard ? (
          <div>
            {imgs.length === 1 && (
              <button
                type="button"
                onClick={() => setLightbox({ images: imgs, index: 0, title: b.title || '圖片書籤' })}
                className="block w-full mb-3 text-left"
              >
                <img
                  src={imgs[0]}
                  alt={b.title || '圖片書籤'}
                  loading="lazy"
                  className="w-full max-h-64 object-cover rounded-2xl bg-paper border border-white/5"
                />
              </button>
            )}
            {imgs.length > 1 && (
              <div className="relative mb-3">
                <div className="flex gap-2 overflow-x-auto snap-x snap-mandatory no-scrollbar rounded-2xl">
                  {imgs.map((imgUrl, idx) => (
                    <button
                      key={`${b.id}-img-${idx}`}
                      type="button"
                      onClick={() => setLightbox({ images: imgs, index: idx, title: b.title || '圖片書籤' })}
                      className="relative w-full shrink-0 snap-center text-left"
                    >
                      <img
                        src={imgUrl}
                        alt={`${b.title || '圖片書籤'} (${idx + 1}/${imgs.length})`}
                        loading="lazy"
                        className="w-full max-h-64 object-cover rounded-2xl bg-paper border border-white/5"
                      />
                      <span className="absolute top-2.5 right-2.5 text-[11px] font-medium px-2 py-0.5 rounded-full bg-black/65 text-white backdrop-blur-sm">
                        {idx + 1}/{imgs.length}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="flex items-start gap-3">
              <div className="flex-1 min-w-0">
                {imgs.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setLightbox({ images: imgs, index: 0, title: b.title || '圖片書籤' })}
                    className="font-semibold leading-snug block truncate text-white text-left w-full"
                  >
                    {b.title || '圖片書籤'}
                  </button>
                ) : (
                  <div className="font-semibold leading-snug truncate text-white">{b.title || '圖片書籤'}</div>
                )}
                {b.note && <p className="text-sm text-white/60 mt-1.5 whitespace-pre-wrap">{b.note}</p>}
                <div className="mt-2 flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); openPickerModal(b) }}
                    className="text-[11px] px-2.5 py-0.5 rounded-full text-white active:scale-95 transition"
                    style={{ backgroundColor: categoryColor(b.categoryId) }}
                    aria-label={`修改分類，目前是 ${formatBookmarkCategory(b)}`}
                  >
                    {formatBookmarkCategory(b)} ▾
                  </button>
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/10 text-white/70">
                    {imgs.length > 1 ? `🖼️ ${imgs.length} 張` : '🖼️ 圖片'}
                  </span>
                </div>
              </div>
              <div className="flex items-start gap-1 shrink-0">
                <button onClick={(e) => { e.stopPropagation(); openEditBookmarkModal(b) }} className="text-white/30 hover:text-white text-sm px-1" aria-label="編輯書籤">✏️</button>
                <button onClick={() => handleDeleteBookmark(b.id)} className="text-white/30 hover:text-red-400 text-sm px-1" aria-label="刪除書籤">✕</button>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex items-start gap-3">
            {faviconUrl(b.url) && <img src={faviconUrl(b.url)} alt="" className="w-6 h-6 rounded-md mt-0.5 bg-white" />}
            <div className="flex-1 min-w-0">
              <a href={b.url} target="_blank" rel="noreferrer" className="font-semibold leading-snug block truncate text-white">{b.title}</a>
              <a href={b.url} target="_blank" rel="noreferrer" className="text-xs block truncate mt-0.5" style={{ color: '#A78BFA' }}>{b.url}</a>
              {b.note && <p className="text-sm text-white/60 mt-1.5 whitespace-pre-wrap">{b.note}</p>}
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); openPickerModal(b) }}
                  className="text-[11px] px-2.5 py-0.5 rounded-full text-white active:scale-95 transition"
                  style={{ backgroundColor: categoryColor(b.categoryId) }}
                  aria-label={`修改分類，目前是 ${formatBookmarkCategory(b)}`}
                >
                  {formatBookmarkCategory(b)} ▾
                </button>
              </div>
            </div>
            <div className="flex items-start gap-1 shrink-0">
              <button onClick={(e) => { e.stopPropagation(); openEditBookmarkModal(b) }} className="text-white/30 hover:text-white text-sm px-1" aria-label="編輯書籤">✏️</button>
              <button onClick={() => handleDeleteBookmark(b.id)} className="text-white/30 hover:text-red-400 text-sm px-1" aria-label="刪除書籤">✕</button>
            </div>
          </div>
        )}
      </div>
    )
  }

  function renderGuide() {
    const steps = [
      {
        icon: '📥',
        title: '看到想留的，先分享或複製',
        body: '在 IG、Threads、FB、抖音、Spotify 看到想留的內容，按「分享」選「Tuckii 書籤」，或複製連結回來貼上，就能存進來。'
      },
      {
        icon: '⚡',
        title: '裝好捷徑，分享直接存',
        body: '裝好後在貼文按分享 → 往下滑選「Tuckii 書籤」，就會自動帶著連結打開這裡選分類。',
        action: (
          <a
            href={SHORTCUT_ICLOUD_URL}
            target="_blank"
            rel="noreferrer"
            className="block w-full text-center bg-brand text-white font-semibold py-3 rounded-2xl active:scale-[0.98] transition"
          >
            一鍵加入「Tuckii 書籤」捷徑
          </a>
        )
      },
      {
        icon: '🔍',
        title: '存進來之後，找得到、用得順',
        body: '用關鍵字搜尋標題、網址或筆記；點書籤上的分類膠囊可以一鍵換分類；也能替每則書籤寫筆記，之後在「筆記」分頁慢慢回顧。'
      },
      {
        icon: '☁️',
        title: '登入同步，加入主畫面',
        body: '登入 Google 帳號後，書籤會同步到 Firestore，換裝置也看得到。再把這個網頁「加入主畫面」，就能像 App 一樣全螢幕使用。'
      }
    ]
    const step = steps[guideStep]
    const isLast = guideStep === steps.length - 1
    return (
      <div className="fixed inset-0 bg-black/70 z-[70] flex items-end sm:items-center justify-center" onClick={closeGuide}>
        <div className="bg-card border border-white/10 w-full max-w-lg rounded-t-3xl sm:rounded-3xl p-6 pb-8 text-white" onClick={(e) => e.stopPropagation()}>
          <div className="text-4xl mb-3">{step.icon}</div>
          <h3 className="font-bold text-xl mb-2">{step.title}</h3>
          <p className="text-sm text-white/65 leading-relaxed mb-4">{step.body}</p>
          {step.action}
          <div className="flex items-center justify-center gap-1.5 my-5">
            {steps.map((_, i) => (
              <span key={i} className={`h-1.5 rounded-full transition-all ${i === guideStep ? 'w-6 bg-brand' : 'w-1.5 bg-white/20'}`} />
            ))}
          </div>
          <div className="flex items-center gap-2">
            <button onClick={closeGuide} className="px-4 py-3 text-sm text-white/50 font-medium">跳過</button>
            <div className="flex-1" />
            {guideStep > 0 && (
              <button onClick={() => setGuideStep(guideStep - 1)} className="px-5 py-3 rounded-2xl bg-white/5 border border-white/10 font-medium active:scale-[0.98] transition">上一步</button>
            )}
            {isLast ? (
              <button onClick={closeGuide} className="px-6 py-3 rounded-2xl bg-brand text-white font-semibold active:scale-[0.98] transition">開始使用</button>
            ) : (
              <button onClick={() => setGuideStep(guideStep + 1)} className="px-6 py-3 rounded-2xl bg-brand text-white font-semibold active:scale-[0.98] transition">下一步</button>
            )}
          </div>
          <p className="text-center text-[11px] text-white/35 mt-4">第 {guideStep + 1} 步，共 {steps.length} 步</p>
        </div>
      </div>
    )
  }

  // ---------- 畫面 ----------

  if (loading) {
    return (
      <div className="min-h-screen bg-paper flex items-center justify-center">
        <p className="text-white/50 text-sm">載入中…</p>
      </div>
    )
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-paper flex flex-col items-center justify-center px-6">
        <div className="w-20 h-20 rounded-3xl bg-brand flex items-center justify-center shadow-card mb-5">
          <svg viewBox="0 0 64 64" className="w-10 h-10"><path d="M22 10h20a2 2 0 0 1 2 2v42l-12-8-12 8V12a2 2 0 0 1 2-2z" fill="#fff" /></svg>
        </div>
        <h1 className="text-2xl font-bold text-white mb-2">Tuckii 書籤</h1>
        <p className="text-white/50 text-sm mb-8 text-center">貼上網址，一鍵收藏，分類整理你的口袋名單。</p>
        <button
          onClick={handleGoogleSignIn}
          className="bg-white text-[#1A1A1A] font-medium px-6 py-3 rounded-full shadow-card active:scale-95 transition"
        >
          使用 Google 帳號登入
        </button>
        <button
          onClick={openGuide}
          className="mt-4 text-xs text-white/45 hover:text-white/80 transition"
        >
          📖 使用教學與 iOS 捷徑設定
        </button>
        {guideStep !== null && renderGuide()}
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-paper text-white relative">
      <TuckiiBackgroundStars />
      <div className="max-w-lg mx-auto px-4 pb-32 relative z-10">
        {/* 頂部列 */}
        <header className="flex items-center justify-between pt-5 pb-3">
          <div className="flex items-center gap-2.5">
            <TuckiiHeaderMascot />
            <span className="font-bold text-lg text-white">Tuckii 書籤</span>
          </div>
          <span className="text-xs text-white/40">
            {tab === 'home' && '收藏'}
            {tab === 'categories' && '分類'}
            {tab === 'notes' && '筆記'}
            {tab === 'profile' && '個人'}
          </span>
        </header>

        {/* ===== 分頁：收藏 ===== */}
        {tab === 'home' && (
          <>
            {/* 一鍵貼上並儲存 */}
            <div className="bg-card border border-white/10 rounded-3xl shadow-card p-3 mb-3">
              <div className="flex gap-2">
                <input
                  ref={urlInputRef}
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && urlInput.trim()) openSaveModal(urlInput) }}
                  placeholder="貼上網址…"
                  inputMode="url"
                  className="flex-1 min-w-0 bg-paper border border-white/10 rounded-2xl px-4 py-3 text-sm outline-none placeholder:text-white/35 text-white"
                />
                <button
                  onClick={() => { if (urlInput.trim()) openSaveModal(urlInput) }}
                  className="shrink-0 bg-white/10 border border-white/10 text-white text-sm font-medium px-4 rounded-2xl active:scale-95 transition"
                >
                  儲存
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 mt-2">
                <button
                  onClick={handlePasteAndSave}
                  className="bg-brand text-white font-semibold py-3 rounded-2xl active:scale-[0.98] transition text-sm"
                >
                  📋 一鍵貼上網址
                </button>
                <button
                  onClick={() => imageInputRef.current?.click()}
                  className="bg-white/5 border border-white/10 text-white font-semibold py-3 rounded-2xl active:scale-[0.98] transition text-sm"
                >
                  🖼️ 上傳圖片 / 截圖
                </button>
              </div>
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) handleImagesSelected(e.target.files)
                  e.target.value = ''
                }}
              />
              <p className="text-[11px] text-white/35 text-center mt-2">支援直接按 Ctrl+V 貼上剪貼簿圖片</p>
            </div>

            {/* 搜尋 */}
            <div className="bg-card border border-white/10 rounded-full shadow-card px-4 py-2.5 mb-3 flex items-center gap-2">
              <span className="text-white/40">🔍</span>
              <input
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜尋標題、網址或備註…"
                className="flex-1 min-w-0 bg-transparent text-sm outline-none placeholder:text-white/35 text-white"
              />
              {keyword && (
                <button onClick={() => setKeyword('')} className="text-white/40 text-sm px-1">✕</button>
              )}
            </div>

            {/* 分類快速篩選 */}
            <div className="flex gap-2 overflow-x-auto no-scrollbar mb-3 -mx-4 px-4">
              <button
                onClick={() => selectMainCategory('all')}
                className={`shrink-0 px-4 py-2 rounded-full text-sm font-medium transition ${selectedCategory === 'all' ? 'bg-brand text-white' : 'bg-card border border-white/10 text-white/70'}`}
              >
                全部
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  onClick={() => selectMainCategory(cat.id)}
                  className={`shrink-0 px-4 py-2 rounded-full text-sm font-medium transition ${selectedCategory === cat.id ? 'text-white' : 'bg-card border border-white/10 text-white/70'}`}
                  style={selectedCategory === cat.id ? { backgroundColor: cat.color || '#8B5CF6' } : {}}
                >
                  {cat.name}
                </button>
              ))}
              {(countByCategory['uncategorized'] || 0) > 0 && (
                <button
                  onClick={() => selectMainCategory('uncategorized')}
                  className={`shrink-0 px-4 py-2 rounded-full text-sm font-medium transition ${selectedCategory === 'uncategorized' ? 'bg-brand text-white' : 'bg-card border border-white/10 text-white/70'}`}
                >
                  未分類
                </button>
              )}
            </div>

            {/* 第二排：子目錄快速篩選（選中主分類且有子目錄時展開） */}
            {(() => {
              const activeCat = categories.find((c) => c.id === selectedCategory)
              const subs = getCategorySubs(activeCat)
              if (!activeCat || subs.length === 0) return null
              return (
                <div className="flex gap-1.5 overflow-x-auto no-scrollbar mb-4 -mx-4 px-4 transition-all duration-200">
                  <button
                    onClick={() => setSelectedSubCategory('all')}
                    className={`shrink-0 px-3 py-1 rounded-full text-xs font-medium transition ${selectedSubCategory === 'all' ? 'bg-white text-[#1A1A1A]' : 'bg-white/5 border border-white/10 text-white/65'}`}
                  >
                    全部
                  </button>
                  {subs.map((sub) => (
                    <button
                      key={sub}
                      onClick={() => setSelectedSubCategory(sub)}
                      className={`shrink-0 px-3 py-1 rounded-full text-xs font-medium transition ${selectedSubCategory === sub ? 'text-white' : 'bg-white/5 border border-white/10 text-white/65'}`}
                      style={selectedSubCategory === sub ? { backgroundColor: activeCat.color || '#8B5CF6' } : {}}
                    >
                      {sub}
                    </button>
                  ))}
                </div>
              )
            })()}

            {/* 書籤清單 */}
            <h2 className="font-semibold text-sm text-white/60 mb-2 px-1">
              {selectedCategory === 'all'
                ? '全部書籤'
                : selectedCategory === 'uncategorized'
                  ? '未分類'
                  : selectedSubCategory !== 'all'
                    ? `${categoryName(selectedCategory)} / ${selectedSubCategory}`
                    : categoryName(selectedCategory)}
              <span className="text-white/35 font-normal"> ・ {visibleBookmarks.length} 則</span>
            </h2>
            {visibleBookmarks.length === 0 ? (
              <div className="bg-card border border-white/10 rounded-3xl shadow-card p-8 text-center text-white/55 text-sm">
                <TuckiiEmptyIllustration mode={keyword ? 'search' : 'empty'} />
                <p>{keyword ? '沒有符合搜尋的書籤，換個關鍵字試試看' : '這裡還空空的，貼上網址或圖片收藏第一則吧'}</p>
              </div>
            ) : (
              <div className="space-y-3">
                {visibleBookmarks.map(renderBookmarkCard)}
              </div>
            )}
          </>
        )}

        {/* ===== 分頁：分類 ===== */}
        {tab === 'categories' && (
          <>
            <div className="flex items-center justify-between mb-3 px-1">
              <h2 className="font-semibold text-sm text-white/60">我的分類</h2>
              <button onClick={() => setCategoryModal(true)} className="text-sm font-medium" style={{ color: '#A78BFA' }}>＋ 新增分類</button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <button
                onClick={() => { selectMainCategory('all'); setTab('home') }}
                className="text-left bg-card border border-white/10 rounded-3xl shadow-card p-4 active:scale-[0.98] transition"
              >
                <div className="text-2xl mb-1">🗂️</div>
                <div className="font-semibold text-white">全部書籤</div>
                <div className="text-xs text-white/45">{bookmarks.length} 則</div>
              </button>
              {categories.map((cat) => {
                const subs = getCategorySubs(cat)
                return (
                  <div
                    key={cat.id}
                    onClick={() => { selectMainCategory(cat.id); setTab('home') }}
                    className="relative text-left bg-card border border-white/10 rounded-3xl shadow-card p-4 cursor-pointer active:scale-[0.98] transition flex flex-col"
                  >
                    <div className="w-8 h-8 rounded-xl mb-1 flex items-center justify-center text-lg" style={{ backgroundColor: (cat.color || '#8B5CF6') + '2E' }}>📁</div>
                    <div className="font-semibold text-white pr-14">{cat.name}</div>
                    <div className="text-xs text-white/45">
                      {countByCategory[cat.id] || 0} 則{subs.length > 0 ? ` ・ ${subs.length} 子目錄` : ''}
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        setNewSubCatName('')
                        setRenamingSub(null)
                        setSubCatModal({ categoryId: cat.id })
                      }}
                      className="mt-2.5 self-start text-[11px] px-2.5 py-1 rounded-full bg-white/5 border border-white/10 text-white/75 hover:text-white active:scale-95 transition"
                    >
                      📂 管理子目錄
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); setRenameCategory({ id: cat.id, name: cat.name }) }}
                      className="absolute top-3 right-9 text-white/30 hover:text-white text-sm px-1"
                      aria-label={`修改分類名稱 ${cat.name}`}
                    >
                      ✏️
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); handleDeleteCategory(cat) }}
                      className="absolute top-3 right-3 text-white/30 hover:text-red-400 text-sm px-1"
                      aria-label={`刪除分類 ${cat.name}`}
                    >
                      ✕
                    </button>
                  </div>
                )
              })}
              {(countByCategory['uncategorized'] || 0) > 0 && (
                <button
                  onClick={() => { selectMainCategory('uncategorized'); setTab('home') }}
                  className="text-left bg-card border border-white/10 rounded-3xl shadow-card p-4 active:scale-[0.98] transition"
                >
                  <div className="text-2xl mb-1">📥</div>
                  <div className="font-semibold text-white">未分類</div>
                  <div className="text-xs text-white/45">{countByCategory['uncategorized']} 則</div>
                </button>
              )}
            </div>
            <p className="text-xs text-white/35 mt-4 px-1">點分類卡片會跳到「收藏」分頁並只顯示該分類的書籤。</p>
          </>
        )}

        {/* ===== 分頁：筆記 ===== */}
        {tab === 'notes' && (
          <>
            <h2 className="font-semibold text-sm text-white/60 mb-3 px-1">有寫筆記的書籤 ・ {notedBookmarks.length} 則</h2>
            {notedBookmarks.length === 0 ? (
              <div className="bg-card border border-white/10 rounded-3xl shadow-card p-8 text-center text-white/40 text-sm mb-5">
                還沒有任何筆記，從下方挑一則書籤寫下第一則筆記吧
              </div>
            ) : (
              <div className="space-y-3 mb-6">
                {notedBookmarks.map((b) => (
                  <div key={b.id} className="bg-card border border-white/10 rounded-3xl shadow-card p-4">
                    <a href={getBookmarkImages(b)[0] || b.url} target="_blank" rel="noreferrer" className="font-semibold leading-snug block truncate text-white">{b.title || '圖片書籤'}</a>
                    <p className="text-sm text-white/65 mt-1.5 whitespace-pre-wrap leading-relaxed">{b.note}</p>
                    <div className="mt-3 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openPickerModal(b)}
                        className="text-[11px] px-2.5 py-0.5 rounded-full text-white active:scale-95 transition"
                        style={{ backgroundColor: categoryColor(b.categoryId) }}
                      >
                        {formatBookmarkCategory(b)} ▾
                      </button>
                      <button
                        onClick={() => setNoteModal({ id: b.id, title: b.title || '圖片書籤', text: b.note || '' })}
                        className="text-xs px-3 py-1 rounded-full bg-white/5 border border-white/10 text-white/80 active:scale-95 transition"
                      >
                        ✏️ 編輯筆記
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {unnotedBookmarks.length > 0 && (
              <>
                <h2 className="font-semibold text-sm text-white/60 mb-3 px-1">還沒寫筆記 ・ {unnotedBookmarks.length} 則</h2>
                <div className="space-y-3">
                  {unnotedBookmarks.map((b) => (
                    <div key={b.id} className="bg-card border border-white/10 rounded-3xl shadow-card p-4 flex items-center gap-3">
                      <div className="flex-1 min-w-0">
                        <a href={getBookmarkImages(b)[0] || b.url} target="_blank" rel="noreferrer" className="font-semibold leading-snug block truncate text-white">{b.title || '圖片書籤'}</a>
                        <span className="text-[11px] px-2 py-0.5 rounded-full text-white inline-block mt-1.5" style={{ backgroundColor: categoryColor(b.categoryId) }}>{categoryName(b.categoryId)}</span>
                      </div>
                      <button
                        onClick={() => setNoteModal({ id: b.id, title: b.title || '圖片書籤', text: '' })}
                        className="shrink-0 text-xs px-3 py-2 rounded-full bg-brand text-white font-medium active:scale-95 transition"
                      >
                        ＋ 加筆記
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}
          </>
        )}

        {/* ===== 分頁：個人 ===== */}
        {tab === 'profile' && (
          <>
            <div className="bg-card border border-white/10 rounded-3xl shadow-card p-5 mb-3 flex items-center gap-4">
              {user.photoURL
                ? <img src={user.photoURL} alt="" className="w-14 h-14 rounded-full border border-white/10" />
                : <div className="w-14 h-14 rounded-full bg-brand flex items-center justify-center text-2xl">👤</div>}
              <div className="min-w-0">
                <div className="font-bold text-lg truncate text-white">{user.displayName || '使用者'}</div>
                <div className="text-sm text-white/50 truncate">{user.email}</div>
                <div className="text-xs text-white/35 mt-0.5">書籤 {bookmarks.length} 則 ・ 分類 {categories.length} 個，同步於 Firestore</div>
              </div>
            </div>
            <div className="bg-card border border-white/10 rounded-3xl shadow-card overflow-hidden mb-3">
              <button onClick={openGuide} className="w-full flex items-center justify-between px-5 py-4 active:bg-white/5 transition text-left">
                <span>📖 使用教學與 iOS 捷徑</span>
                <span className="text-white/35">›</span>
              </button>
              <div className="h-px bg-white/10 mx-5" />
              <button
                onClick={handleForceUpdate}
                disabled={updatingApp}
                className="w-full flex items-center justify-between px-5 py-4 active:bg-white/5 transition text-left disabled:opacity-60"
              >
                <span>{updatingApp ? '🔄 正在清除快取並更新…' : '🔄 檢查並強制更新'}</span>
                <span className="text-xs text-white/40">{updatingApp ? '請稍候' : '›'}</span>
              </button>
              <div className="h-px bg-white/10 mx-5" />
              <button onClick={() => signOut(auth)} className="w-full flex items-center justify-between px-5 py-4 active:bg-white/5 transition text-left">
                <span className="text-red-400">登出</span>
                <span className="text-white/35">›</span>
              </button>
            </div>
            <div className="text-center text-xs text-white/35 py-1">
              建置版本：{typeof __BUILD_TIME__ !== 'undefined' ? __BUILD_TIME__ : 'dev'}
            </div>
          </>
        )}
      </div>

      {/* 底部導覽列 */}
      <nav className="fixed bottom-0 inset-x-0 z-40">
        <div className="max-w-lg mx-auto bg-card/95 backdrop-blur border-t border-white/10 px-2 pt-2 pb-[max(env(safe-area-inset-bottom),0.5rem)]">
          <div className="grid grid-cols-4">
            {TABS.map((t) => {
              const active = tab === t.key
              return (
                <button
                  key={t.key}
                  onClick={() => setTab(t.key)}
                  className={`flex flex-col items-center gap-0.5 py-1.5 rounded-2xl active:scale-95 transition ${active ? '' : 'text-white/45'}`}
                  style={active ? { color: '#8B5CF6' } : {}}
                >
                  <span className="text-xl leading-none">{t.icon}</span>
                  <span className={`text-[11px] ${active ? 'font-semibold' : ''}`}>{t.label}</span>
                </button>
              )
            })}
          </div>
        </div>
      </nav>

      {/* 儲存書籤視窗（同時是 ?url= 帶入與圖片上傳時的分類選擇視窗） */}
      {saveModal && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-end sm:items-center justify-center" onClick={() => { if (!saving) closeSaveModal() }}>
          <div className="bg-card border border-white/10 w-full max-w-lg rounded-t-3xl sm:rounded-3xl p-5 pb-7 max-h-[90vh] overflow-y-auto text-white" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-lg">{saveModal.type === 'image' ? '收藏圖片' : '收藏書籤'}</h3>
              {saveModal.analyzing || saving ? (
                <span className="inline-flex items-center gap-1.5 text-xs text-[#C4B5FD] bg-brand/20 border border-brand/30 px-2.5 py-1 rounded-full">
                  <TuckiiMagicSpinner size="sm" />
                  <span>
                    {saving
                      ? '上傳儲存中…'
                      : saveModal.type === 'image'
                        ? 'AI 辨識中…'
                        : 'AI 分析中…'}
                  </span>
                </span>
              ) : saveModal.type === 'image' ? (
                <button
                  type="button"
                  onClick={handleAnalyzeImage}
                  disabled={!(saveModal.images?.length > 0)}
                  className="text-xs font-medium text-white bg-brand px-3 py-1.5 rounded-full active:scale-95 transition disabled:opacity-40"
                >
                  ✨ AI 辨識
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleAnalyzeUrl}
                  disabled={!(saveModal.url || '').trim()}
                  className="text-xs font-medium text-white bg-brand px-3 py-1.5 rounded-full active:scale-95 transition disabled:opacity-40"
                >
                  ✨ AI 分析
                </button>
              )}
            </div>
            {saveModal.type === 'image' ? (
              saveModal.images?.length > 0 ? (
                <div className="mb-3">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs text-white/45">已選 {saveModal.images.length} 張（點選縮圖可指定 AI 辨識對象）</span>
                  </div>
                  <div className="flex gap-2.5 overflow-x-auto pb-1 no-scrollbar">
                    {saveModal.images.map((img, idx) => {
                      const isSelected = (saveModal.selectedImageIdx || 0) === idx
                      return (
                        <div
                          key={img.id}
                          onClick={() => setSaveModal((prev) => (prev ? { ...prev, selectedImageIdx: idx } : prev))}
                          className={`relative w-24 h-24 shrink-0 rounded-2xl overflow-hidden bg-paper border cursor-pointer transition ${isSelected ? 'ring-2 ring-brand border-brand' : 'border-white/15'}`}
                        >
                          <img src={img.previewUrl} alt={`預覽 ${idx + 1}`} className="w-full h-full object-cover" />
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); removeSaveModalImage(idx) }}
                            className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/75 text-white text-xs flex items-center justify-center hover:bg-red-500 transition"
                            aria-label="移除這張圖片"
                          >
                            ×
                          </button>
                          <span className="absolute bottom-1 left-1 text-[10px] px-1.5 py-0.5 rounded-full bg-black/65 text-white/90">
                            {idx + 1}
                          </span>
                        </div>
                      )
                    })}
                    <button
                      type="button"
                      onClick={() => imageInputRef.current?.click()}
                      className="w-24 h-24 shrink-0 rounded-2xl border border-dashed border-white/20 bg-white/5 flex flex-col items-center justify-center gap-1 text-xs text-white/70 active:scale-95 transition"
                    >
                      <span className="text-lg leading-none">＋</span>
                      <span>新增圖片</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mb-3 rounded-2xl bg-paper border border-dashed border-white/15 p-5 flex flex-col items-center gap-3">
                  <p className="text-sm text-white/55 text-center">捷徑分享的圖片還沒帶入，先貼上圖片再收藏</p>
                  <button
                    type="button"
                    onClick={handlePasteSharedImage}
                    className="w-full py-3 rounded-2xl bg-brand text-white text-sm font-semibold active:scale-[0.98] transition"
                  >
                    📋 貼上剛剛分享的圖片
                  </button>
                  <p className="text-xs text-white/40 text-center -mt-1">按下後若跳出 iOS 自己的「貼上」小按鈕，再點它一下就會帶入</p>
                  <div
                    contentEditable
                    suppressContentEditableWarning
                    onPaste={(e) => {
                      e.stopPropagation()
                      const items = e.clipboardData?.items
                      if (!items) return
                      for (const item of items) {
                        if (item.type.startsWith('image/')) {
                          const file = item.getAsFile()
                          if (file) {
                            e.preventDefault()
                            handleImagesSelected(file)
                          }
                          break
                        }
                      }
                    }}
                    className="w-full py-3 px-4 rounded-2xl bg-white/5 border border-white/10 text-sm text-white/55 text-center outline-none"
                  >
                    或點這裡，長按後選「貼上」
                  </div>
                  <button
                    type="button"
                    onClick={() => imageInputRef.current?.click()}
                    className="text-xs text-white/55 underline underline-offset-2"
                  >
                    或從相簿選圖
                  </button>
                </div>
              )
            ) : (
              <>
                <label className="block text-xs text-white/45 mb-1">網址</label>
                <div className="relative mb-3">
                  <input
                    value={saveModal.url}
                    onChange={(e) => setSaveModal({ ...saveModal, url: e.target.value })}
                    className="w-full bg-paper border border-white/10 rounded-2xl px-4 py-3 pr-11 text-sm outline-none text-white"
                    inputMode="url"
                  />
                  {saveModal.url && (
                    <button
                      type="button"
                      aria-label="清除網址"
                      onClick={() => setSaveModal({ ...saveModal, url: '' })}
                      className="absolute right-3 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-white/10 text-white/60 text-xs flex items-center justify-center active:scale-95 transition"
                    >
                      ✕
                    </button>
                  )}
                </div>
              </>
            )}
            <label className="block text-xs text-white/45 mb-1">標題</label>
            <div className="relative mb-3">
              <input
                value={saveModal.title}
                onChange={(e) => setSaveModal({ ...saveModal, title: e.target.value, titleEdited: true })}
                className="w-full bg-paper border border-white/10 rounded-2xl px-4 py-3 pr-11 text-sm outline-none text-white placeholder:text-white/35"
                placeholder="幫這則書籤取個名字"
              />
              {saveModal.title && (
                    <button
                      type="button"
                      aria-label="清除標題"
                      onClick={() => setSaveModal({ ...saveModal, title: '', titleEdited: true })}
                      className="absolute right-3 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-white/10 text-white/60 text-xs flex items-center justify-center active:scale-95 transition"
                    >
                      ✕
                    </button>
                  )}
            </div>
            <label className="block text-xs text-white/45 mb-1">備註</label>
            <div className="relative mb-4">
              <textarea
                value={saveModal.note}
                onChange={(e) => setSaveModal({ ...saveModal, note: e.target.value, noteEdited: true })}
                className="w-full bg-paper border border-white/10 rounded-2xl px-4 py-3 pr-11 text-sm outline-none resize-none text-white placeholder:text-white/35"
                rows={3}
                placeholder="為什麼存這則？（可留空）"
              />
              {saveModal.note && (
                    <button
                      type="button"
                      aria-label="清除備註"
                      onClick={() => setSaveModal({ ...saveModal, note: '', noteEdited: true })}
                      className="absolute right-3 top-3 w-6 h-6 rounded-full bg-white/10 text-white/60 text-xs flex items-center justify-center active:scale-95 transition"
                    >
                      ✕
                    </button>
                  )}
            </div>
            <label className="block text-xs text-white/45 mb-2">選擇分類</label>
            <div className="flex flex-wrap gap-2 mb-4">
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  onClick={() => setSaveModal({ ...saveModal, categoryId: cat.id, subCategory: '' })}
                  className={`px-4 py-2 rounded-full text-sm font-medium transition ${saveModal.categoryId === cat.id ? 'text-white' : 'bg-white/5 border border-white/10 text-white/80'}`}
                  style={saveModal.categoryId === cat.id ? { backgroundColor: cat.color || '#8B5CF6' } : {}}
                >
                  {cat.name}
                </button>
              ))}
              <button
                onClick={() => setSaveModal({ ...saveModal, categoryId: '', subCategory: '' })}
                className={`px-4 py-2 rounded-full text-sm font-medium transition ${saveModal.categoryId === '' ? 'bg-white text-[#1A1A1A]' : 'bg-white/5 border border-white/10 text-white/80'}`}
              >
                未分類
              </button>
            </div>
            {(() => {
              const selectedCat = categories.find((c) => c.id === saveModal.categoryId)
              const subs = getCategorySubs(selectedCat)
              if (!selectedCat || subs.length === 0) return null
              return (
                <div className="mb-5">
                  <label className="block text-xs text-white/45 mb-2">選擇子目錄（可留空）</label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setSaveModal({ ...saveModal, subCategory: '' })}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium transition ${!(saveModal.subCategory || '') ? 'bg-white text-[#1A1A1A]' : 'bg-white/5 border border-white/10 text-white/75'}`}
                    >
                      不指定
                    </button>
                    {subs.map((sub) => (
                      <button
                        key={sub}
                        type="button"
                        onClick={() => setSaveModal({ ...saveModal, subCategory: sub })}
                        className={`px-3 py-1.5 rounded-full text-xs font-medium transition ${saveModal.subCategory === sub ? 'text-white' : 'bg-white/5 border border-white/10 text-white/75'}`}
                        style={saveModal.subCategory === sub ? { backgroundColor: selectedCat.color || '#8B5CF6' } : {}}
                      >
                        {sub}
                      </button>
                    ))}
                  </div>
                </div>
              )
            })()}
            <div className="flex gap-2">
              <button
                disabled={saving}
                onClick={closeSaveModal}
                className="flex-1 py-3 rounded-2xl bg-white/5 border border-white/10 font-medium active:scale-[0.98] transition disabled:opacity-50"
              >
                取消
              </button>
              <button
                disabled={saving || (saveModal.type === 'image' && !(saveModal.images?.length > 0))}
                onClick={handleSaveBookmark}
                className="flex-1 py-3 rounded-2xl bg-brand text-white font-semibold active:scale-[0.98] transition disabled:opacity-60"
              >
                {saving ? '儲存中…' : '儲存'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 一鍵修改分類選單 */}
      {pickerBookmark && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-end sm:items-center justify-center" onClick={() => setPickerBookmark(null)}>
          <div className="bg-card border border-white/10 w-full max-w-lg rounded-t-3xl sm:rounded-3xl p-5 pb-7 text-white" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-bold text-lg mb-1">修改分類</h3>
            <p className="text-xs text-white/45 mb-4 truncate">{pickerBookmark.title || '圖片書籤'}</p>
            <div className="space-y-1.5 max-h-80 overflow-y-auto">
              {categories.map((cat) => {
                const isCurrentCat = (pickerBookmark.categoryId || '') === cat.id
                const subs = getCategorySubs(cat)
                const isExpanded = pickerExpandedCatId === cat.id
                return (
                  <div key={cat.id} className="space-y-1">
                    <button
                      onClick={() => {
                        if (subs.length === 0) {
                          handleChangeCategory(pickerBookmark, cat.id, '')
                        } else {
                          setPickerExpandedCatId(isExpanded ? '' : cat.id)
                        }
                      }}
                      className={`w-full flex items-center justify-between px-4 py-3 rounded-2xl text-sm font-medium transition active:scale-[0.98] ${isCurrentCat ? 'text-white' : 'bg-white/5 border border-white/10 text-white/85'}`}
                      style={isCurrentCat ? { backgroundColor: cat.color || '#8B5CF6' } : {}}
                    >
                      <span>📁 {cat.name}</span>
                      <span className="text-xs">
                        {subs.length > 0 ? (isExpanded ? '▾' : '▸') : (isCurrentCat ? '目前分類 ✓' : '')}
                      </span>
                    </button>
                    {subs.length > 0 && isExpanded && (
                      <div className="pl-4 space-y-1 pb-1">
                        <button
                          onClick={() => handleChangeCategory(pickerBookmark, cat.id, '')}
                          className={`w-full flex items-center justify-between px-3.5 py-2 rounded-xl text-xs font-medium transition active:scale-[0.98] ${isCurrentCat && !(pickerBookmark.subCategory || '') ? 'bg-white text-[#1A1A1A]' : 'bg-white/5 border border-white/10 text-white/75'}`}
                        >
                          <span>全部（不指定子目錄）</span>
                          {isCurrentCat && !(pickerBookmark.subCategory || '') && <span>✓</span>}
                        </button>
                        {subs.map((sub) => {
                          const isCurrentSub = isCurrentCat && (pickerBookmark.subCategory || '') === sub
                          return (
                            <button
                              key={sub}
                              onClick={() => handleChangeCategory(pickerBookmark, cat.id, sub)}
                              className={`w-full flex items-center justify-between px-3.5 py-2 rounded-xl text-xs font-medium transition active:scale-[0.98] ${isCurrentSub ? 'text-white' : 'bg-white/5 border border-white/10 text-white/80'}`}
                              style={isCurrentSub ? { backgroundColor: cat.color || '#8B5CF6' } : {}}
                            >
                              <span>↳ {sub}</span>
                              {isCurrentSub && <span>✓</span>}
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })}
              {(() => {
                const isCurrent = !(pickerBookmark.categoryId || '')
                return (
                  <button
                    onClick={() => handleChangeCategory(pickerBookmark, '', '')}
                    className={`w-full flex items-center justify-between px-4 py-3 rounded-2xl text-sm font-medium transition active:scale-[0.98] ${isCurrent ? 'bg-white text-[#1A1A1A]' : 'bg-white/5 border border-white/10 text-white/85'}`}
                  >
                    <span>📥 未分類</span>
                    {isCurrent && <span className="text-xs">目前分類 ✓</span>}
                  </button>
                )
              })()}
            </div>
            <button onClick={() => setPickerBookmark(null)} className="w-full mt-4 py-3 rounded-2xl bg-white/5 border border-white/10 font-medium active:scale-[0.98] transition">取消</button>
          </div>
        </div>
      )}

      {/* 編輯筆記視窗 */}
      {noteModal && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-end sm:items-center justify-center" onClick={() => setNoteModal(null)}>
          <div className="bg-card border border-white/10 w-full max-w-lg rounded-t-3xl sm:rounded-3xl p-5 pb-7 text-white" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-bold text-lg mb-1">筆記</h3>
            <p className="text-xs text-white/45 mb-4 truncate">{noteModal.title}</p>
            <textarea
              value={noteModal.text}
              onChange={(e) => setNoteModal({ ...noteModal, text: e.target.value })}
              className="w-full bg-paper border border-white/10 rounded-2xl px-4 py-3 text-sm outline-none mb-4 resize-none text-white placeholder:text-white/35"
              rows={4}
              placeholder="寫下你的想法、重點或之後要做的事…"
              autoFocus
            />
            <div className="flex gap-2">
              <button onClick={() => setNoteModal(null)} className="flex-1 py-3 rounded-2xl bg-white/5 border border-white/10 font-medium active:scale-[0.98] transition">取消</button>
              <button onClick={handleSaveNote} className="flex-1 py-3 rounded-2xl bg-brand text-white font-semibold active:scale-[0.98] transition">儲存筆記</button>
            </div>
          </div>
        </div>
      )}

      {/* 編輯書籤視窗 */}
      {editBookmark && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-end sm:items-center justify-center" onClick={() => { if (!editSaving) closeEditBookmark() }}>
          <div className="bg-card border border-white/10 w-full max-w-lg rounded-t-3xl sm:rounded-3xl p-5 pb-7 max-h-[90vh] overflow-y-auto text-white" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-bold text-lg mb-4">編輯書籤</h3>
            {(editBookmark.type === 'image' || (editBookmark.images || []).length > 0) && (
              <div className="mb-3">
                <label className="block text-xs text-white/45 mb-1.5">圖片（{(editBookmark.images || []).length} 張）</label>
                <div className="flex gap-2.5 overflow-x-auto pb-1 no-scrollbar">
                  {(editBookmark.images || []).map((img, idx) => (
                    <div key={img.id} className="relative w-24 h-24 shrink-0 rounded-2xl overflow-hidden bg-paper border border-white/15">
                      <img src={img.previewUrl} alt={`圖片 ${idx + 1}`} className="w-full h-full object-cover" />
                      <button
                        type="button"
                        disabled={editSaving}
                        onClick={() => removeEditBookmarkImage(idx)}
                        className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/75 text-white text-xs flex items-center justify-center hover:bg-red-500 transition disabled:opacity-50"
                        aria-label="刪除這張圖片"
                      >
                        ×
                      </button>
                      <button
                        type="button"
                        disabled={editSaving}
                        onClick={() => {
                          editReplaceIndexRef.current = idx
                          editReplaceImageInputRef.current?.click()
                        }}
                        className="absolute bottom-1 inset-x-1.5 py-0.5 rounded-full bg-black/75 text-white text-[11px] font-medium text-center active:scale-95 transition disabled:opacity-50"
                      >
                        更換
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    disabled={editSaving}
                    onClick={() => editAddImageInputRef.current?.click()}
                    className="w-24 h-24 shrink-0 rounded-2xl border border-dashed border-white/20 bg-white/5 flex flex-col items-center justify-center gap-1 text-xs text-white/70 active:scale-95 transition disabled:opacity-50"
                  >
                    <span className="text-lg leading-none">＋</span>
                    <span>新增圖片</span>
                  </button>
                </div>
                <input
                  ref={editAddImageInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) handleEditAddImages(e.target.files)
                    e.target.value = ''
                  }}
                />
                <input
                  ref={editReplaceImageInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file && editReplaceIndexRef.current >= 0) {
                      handleEditReplaceImage(file, editReplaceIndexRef.current)
                    }
                    editReplaceIndexRef.current = -1
                    e.target.value = ''
                  }}
                />
              </div>
            )}
            <label className="block text-xs text-white/45 mb-1">標題名稱</label>
            <input
              value={editBookmark.title}
              onChange={(e) => setEditBookmark({ ...editBookmark, title: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Enter') handleSaveBookmarkEdit() }}
              placeholder="書籤標題"
              className="w-full bg-paper border border-white/10 rounded-2xl px-4 py-3 text-sm outline-none mb-3 text-white placeholder:text-white/35"
              autoFocus
            />
            <label className="block text-xs text-white/45 mb-1">備註</label>
            <textarea
              value={editBookmark.note}
              onChange={(e) => setEditBookmark({ ...editBookmark, note: e.target.value })}
              className="w-full bg-paper border border-white/10 rounded-2xl px-4 py-3 text-sm outline-none mb-3 resize-none text-white placeholder:text-white/35"
              rows={3}
              placeholder="備註（可留空）"
            />
            <label className="block text-xs text-white/45 mb-2">選擇分類</label>
            <div className="flex flex-wrap gap-2 mb-3">
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setEditBookmark({ ...editBookmark, categoryId: cat.id, subCategory: '' })}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition ${editBookmark.categoryId === cat.id ? 'text-white' : 'bg-white/5 border border-white/10 text-white/80'}`}
                  style={editBookmark.categoryId === cat.id ? { backgroundColor: cat.color || '#8B5CF6' } : {}}
                >
                  {cat.name}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setEditBookmark({ ...editBookmark, categoryId: '', subCategory: '' })}
                className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition ${!(editBookmark.categoryId || '') ? 'bg-white text-[#1A1A1A]' : 'bg-white/5 border border-white/10 text-white/80'}`}
              >
                未分類
              </button>
            </div>
            {(() => {
              const selectedCat = categories.find((c) => c.id === editBookmark.categoryId)
              const subs = getCategorySubs(selectedCat)
              if (!selectedCat || subs.length === 0) return null
              return (
                <div className="mb-3">
                  <label className="block text-xs text-white/45 mb-2">選擇子目錄（可留空）</label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setEditBookmark({ ...editBookmark, subCategory: '' })}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium transition ${!(editBookmark.subCategory || '') ? 'bg-white text-[#1A1A1A]' : 'bg-white/5 border border-white/10 text-white/75'}`}
                    >
                      不指定
                    </button>
                    {subs.map((sub) => (
                      <button
                        key={sub}
                        type="button"
                        onClick={() => setEditBookmark({ ...editBookmark, subCategory: sub })}
                        className={`px-3 py-1.5 rounded-full text-xs font-medium transition ${editBookmark.subCategory === sub ? 'text-white' : 'bg-white/5 border border-white/10 text-white/75'}`}
                        style={editBookmark.subCategory === sub ? { backgroundColor: selectedCat.color || '#8B5CF6' } : {}}
                      >
                        {sub}
                      </button>
                    ))}
                  </div>
                </div>
              )
            })()}
            <button
              type="button"
              disabled={editAnalyzing || editSaving}
              onClick={handleReanalyzeEdit}
              className="w-full py-2.5 rounded-2xl bg-brand/20 border border-brand/30 text-[#C4B5FD] text-sm font-medium active:scale-[0.98] transition disabled:opacity-70 mb-3 flex items-center justify-center gap-2"
            >
              {editAnalyzing || editSaving ? (
                <>
                  <TuckiiMagicSpinner size="sm" />
                  <span>{editSaving ? '上傳儲存中…' : 'AI 分析中…'}</span>
                </>
              ) : (
                '✨ AI 重新分析'
              )}
            </button>
            <div className="flex gap-2">
              <button disabled={editSaving} onClick={closeEditBookmark} className="flex-1 py-3 rounded-2xl bg-white/5 border border-white/10 font-medium active:scale-[0.98] transition disabled:opacity-50">取消</button>
              <button disabled={editSaving} onClick={handleSaveBookmarkEdit} className="flex-1 py-3 rounded-2xl bg-brand text-white font-semibold active:scale-[0.98] transition disabled:opacity-60">
                {editSaving ? '儲存中…' : '儲存'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 大圖預覽 Lightbox（支援多張左右切換） */}
      {lightbox && (
        <div
          className="fixed inset-0 bg-black/90 z-[80] flex flex-col justify-between p-4"
          onClick={() => setLightbox(null)}
        >
          <div className="flex items-center justify-between text-white gap-3" onClick={(e) => e.stopPropagation()}>
            <div className="min-w-0">
              <div className="font-semibold text-sm truncate">{lightbox.title}</div>
              <div className="text-xs text-white/55">{lightbox.index + 1} / {lightbox.images.length}</div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <a
                href={lightbox.images[lightbox.index]}
                target="_blank"
                rel="noreferrer"
                className="text-xs px-3 py-1.5 rounded-full bg-white/10 text-white/85"
              >
                開原圖
              </a>
              <button
                type="button"
                onClick={() => setLightbox(null)}
                className="w-8 h-8 rounded-full bg-white/10 text-white flex items-center justify-center text-base"
                aria-label="關閉預覽"
              >
                ✕
              </button>
            </div>
          </div>

          <div className="relative flex-1 flex items-center justify-center my-3" onClick={(e) => e.stopPropagation()}>
            {lightbox.images.length > 1 && (
              <button
                type="button"
                onClick={() => setLightbox((prev) => prev ? { ...prev, index: (prev.index - 1 + prev.images.length) % prev.images.length } : null)}
                className="absolute left-1 z-10 w-10 h-10 rounded-full bg-black/60 text-white text-xl flex items-center justify-center border border-white/15 active:scale-95 transition"
                aria-label="上一張"
              >
                ‹
              </button>
            )}
            <img
              src={lightbox.images[lightbox.index]}
              alt={`${lightbox.title} (${lightbox.index + 1}/${lightbox.images.length})`}
              className="max-h-[72vh] max-w-full object-contain rounded-2xl"
            />
            {lightbox.images.length > 1 && (
              <button
                type="button"
                onClick={() => setLightbox((prev) => prev ? { ...prev, index: (prev.index + 1) % prev.images.length } : null)}
                className="absolute right-1 z-10 w-10 h-10 rounded-full bg-black/60 text-white text-xl flex items-center justify-center border border-white/15 active:scale-95 transition"
                aria-label="下一張"
              >
                ›
              </button>
            )}
          </div>

          {lightbox.images.length > 1 ? (
            <div className="flex items-center justify-center gap-2 overflow-x-auto pb-2 no-scrollbar" onClick={(e) => e.stopPropagation()}>
              {lightbox.images.map((url, idx) => (
                <button
                  key={`lb-thumb-${idx}`}
                  type="button"
                  onClick={() => setLightbox((prev) => (prev ? { ...prev, index: idx } : null))}
                  className={`w-12 h-12 shrink-0 rounded-xl overflow-hidden border transition ${lightbox.index === idx ? 'ring-2 ring-brand border-brand' : 'border-white/20 opacity-60'}`}
                >
                  <img src={url} alt="" className="w-full h-full object-cover" />
                </button>
              ))}
            </div>
          ) : (
            <div className="h-4" />
          )}
        </div>
      )}

      {/* 管理子目錄視窗 */}
      {subCatModal && (() => {
        const targetCat = categories.find((c) => c.id === subCatModal.categoryId)
        if (!targetCat) return null
        const subs = getCategorySubs(targetCat)
        return (
          <div className="fixed inset-0 bg-black/60 z-50 flex items-end sm:items-center justify-center" onClick={() => setSubCatModal(null)}>
            <div className="bg-card border border-white/10 w-full max-w-lg rounded-t-3xl sm:rounded-3xl p-5 pb-7 max-h-[85vh] overflow-y-auto text-white" onClick={(e) => e.stopPropagation()}>
              <h3 className="font-bold text-lg mb-1">管理子目錄</h3>
              <p className="text-xs text-white/45 mb-4">主分類：{targetCat.name}</p>
              <div className="flex gap-2 mb-4">
                <input
                  value={newSubCatName}
                  onChange={(e) => setNewSubCatName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleAddSubCategory() }}
                  placeholder="新增子目錄，例如：東京美食"
                  className="flex-1 min-w-0 bg-paper border border-white/10 rounded-2xl px-4 py-3 text-sm outline-none text-white placeholder:text-white/35"
                />
                <button
                  type="button"
                  onClick={handleAddSubCategory}
                  className="shrink-0 px-4 py-3 rounded-2xl bg-brand text-white text-sm font-semibold active:scale-95 transition"
                >
                  新增
                </button>
              </div>
              {subs.length === 0 ? (
                <div className="rounded-2xl bg-paper border border-white/10 p-5 text-center text-xs text-white/45 mb-4">
                  還沒有子目錄，從上方輸入名稱新增第一個吧
                </div>
              ) : (
                <div className="space-y-2 mb-4">
                  {subs.map((sub) => {
                    const isRenaming = renamingSub?.oldName === sub
                    return (
                      <div key={sub} className="flex items-center gap-2 bg-paper border border-white/10 rounded-2xl px-3.5 py-2.5">
                        {isRenaming ? (
                          <>
                            <input
                              value={renamingSub.newName}
                              onChange={(e) => setRenamingSub({ ...renamingSub, newName: e.target.value })}
                              onKeyDown={(e) => { if (e.key === 'Enter') handleRenameSubCategory() }}
                              className="flex-1 min-w-0 bg-card border border-white/15 rounded-xl px-3 py-1.5 text-sm outline-none text-white"
                              autoFocus
                            />
                            <button
                              type="button"
                              onClick={handleRenameSubCategory}
                              className="text-xs px-3 py-1.5 rounded-xl bg-brand text-white font-medium"
                            >
                              儲存
                            </button>
                            <button
                              type="button"
                              onClick={() => setRenamingSub(null)}
                              className="text-xs px-2.5 py-1.5 rounded-xl bg-white/5 text-white/70"
                            >
                              取消
                            </button>
                          </>
                        ) : (
                          <>
                            <span className="flex-1 min-w-0 truncate text-sm text-white">↳ {sub}</span>
                            <button
                              type="button"
                              onClick={() => setRenamingSub({ oldName: sub, newName: sub })}
                              className="text-white/45 hover:text-white text-sm px-1.5"
                              aria-label={`重新命名子目錄 ${sub}`}
                            >
                              ✏️
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteSubCategory(targetCat, sub)}
                              className="text-white/45 hover:text-red-400 text-sm px-1.5"
                              aria-label={`刪除子目錄 ${sub}`}
                            >
                              ✕
                            </button>
                          </>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
              <button onClick={() => setSubCatModal(null)} className="w-full py-3 rounded-2xl bg-white/5 border border-white/10 font-medium active:scale-[0.98] transition">完成</button>
            </div>
          </div>
        )
      })()}

      {/* 修改分類名稱視窗 */}
      {renameCategory && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-end sm:items-center justify-center" onClick={() => setRenameCategory(null)}>
          <div className="bg-card border border-white/10 w-full max-w-lg rounded-t-3xl sm:rounded-3xl p-5 pb-7 text-white" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-bold text-lg mb-4">修改分類名稱</h3>
            <input
              value={renameCategory.name}
              onChange={(e) => setRenameCategory({ ...renameCategory, name: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Enter') handleRenameCategory() }}
              placeholder="分類名稱"
              className="w-full bg-paper border border-white/10 rounded-2xl px-4 py-3 text-sm outline-none mb-4 text-white placeholder:text-white/35"
              autoFocus
            />
            <div className="flex gap-2">
              <button onClick={() => setRenameCategory(null)} className="flex-1 py-3 rounded-2xl bg-white/5 border border-white/10 font-medium active:scale-[0.98] transition">取消</button>
              <button onClick={handleRenameCategory} className="flex-1 py-3 rounded-2xl bg-brand text-white font-semibold active:scale-[0.98] transition">儲存</button>
            </div>
          </div>
        </div>
      )}

      {/* 新增分類視窗 */}
      {categoryModal && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-end sm:items-center justify-center" onClick={() => setCategoryModal(false)}>
          <div className="bg-card border border-white/10 w-full max-w-lg rounded-t-3xl sm:rounded-3xl p-5 pb-7 text-white" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-bold text-lg mb-4">新增分類</h3>
            <input
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleAddCategory() }}
              placeholder="分類名稱，例如：投資理財"
              className="w-full bg-paper border border-white/10 rounded-2xl px-4 py-3 text-sm outline-none mb-4 text-white placeholder:text-white/35"
              autoFocus
            />
            <div className="flex gap-2">
              <button onClick={() => setCategoryModal(false)} className="flex-1 py-3 rounded-2xl bg-white/5 border border-white/10 font-medium active:scale-[0.98] transition">取消</button>
              <button onClick={handleAddCategory} className="flex-1 py-3 rounded-2xl bg-brand text-white font-semibold active:scale-[0.98] transition">建立</button>
            </div>
          </div>
        </div>
      )}

      {/* 新手引導 */}
      {guideStep !== null && renderGuide()}

      {/* Toast（避開底部導覽列） */}
      {toast && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 bg-white text-[#1A1A1A] text-sm font-medium px-4 py-2.5 rounded-2xl shadow-card z-[60] flex items-center gap-2 max-w-[90vw] text-center">
          <TuckiiToastIcon />
          <span>{toast}</span>
        </div>
      )}
    </div>
  )
}
