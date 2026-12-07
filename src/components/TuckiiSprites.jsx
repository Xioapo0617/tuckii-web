import { useState } from 'react'

/**
 * 1. 頂部標題吉祥物：紫色貓耳書籤小精靈
 * 平時輕微呼吸漂浮，點擊時會眨眼並冒出小星星
 */
export function TuckiiHeaderMascot() {
  const [wink, setWink] = useState(false)

  const triggerWink = () => {
    setWink(true)
    window.setTimeout(() => setWink(false), 900)
  }

  return (
    <button
      type="button"
      onClick={triggerWink}
      aria-label="點一下 Tuckii 小精靈"
      className="relative w-10 h-10 flex items-center justify-center rounded-2xl bg-brand/15 border border-purple-300/20 active:scale-90 transition focus:outline-none"
    >
      <svg viewBox="0 0 48 48" className="w-9 h-9 tuckii-float overflow-visible">
        <defs>
          <linearGradient id="tuckiiBodyGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#C4B5FD" />
            <stop offset="100%" stopColor="#8B5CF6" />
          </linearGradient>
          <filter id="tuckiiGlow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="1.4" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* 貓耳與書籤身體 */}
        <path
          d="M12 16 L13 6 L20 12 Q24 11 28 12 L35 6 L36 16 L36 39 L24 32 L12 39 Z"
          fill="url(#tuckiiBodyGrad)"
          stroke="#DDD6FE"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        {/* 內耳粉紅 */}
        <path d="M14.5 13 L15 8.8 L18.5 11.8 Z" fill="#F9A8D4" opacity="0.85" />
        <path d="M33.5 13 L33 8.8 L29.5 11.8 Z" fill="#F9A8D4" opacity="0.85" />

        {/* 臉頰紅暈 */}
        <ellipse cx="16.5" cy="24.5" rx="2.1" ry="1.2" fill="#F9A8D4" opacity="0.7" />
        <ellipse cx="31.5" cy="24.5" rx="2.1" ry="1.2" fill="#F9A8D4" opacity="0.7" />

        {/* 眼睛與嘴巴 */}
        {wink ? (
          <>
            <path d="M16.5 21 Q18.5 18.8 20.5 21" fill="none" stroke="#1E1B2E" strokeWidth="1.8" strokeLinecap="round" />
            <path d="M27.5 21 Q29.5 18.8 31.5 21" fill="none" stroke="#1E1B2E" strokeWidth="1.8" strokeLinecap="round" />
            <path d="M21.5 24.5 Q24 27.2 26.5 24.5" fill="none" stroke="#1E1B2E" strokeWidth="1.6" strokeLinecap="round" />
          </>
        ) : (
          <>
            <circle cx="18.5" cy="21" r="1.9" fill="#1E1B2E" />
            <circle cx="29.5" cy="21" r="1.9" fill="#1E1B2E" />
            <circle cx="19.1" cy="20.3" r="0.65" fill="#FFFFFF" />
            <circle cx="30.1" cy="20.3" r="0.65" fill="#FFFFFF" />
            <path d="M22 24.5 Q24 26.2 26 24.5" fill="none" stroke="#1E1B2E" strokeWidth="1.5" strokeLinecap="round" />
          </>
        )}

        {/* 點擊時冒出的小星星 */}
        {wink && (
          <g filter="url(#tuckiiGlow)">
            <path d="M6 10 L7.2 7.5 L8.4 10 L10.9 11.2 L8.4 12.4 L7.2 14.9 L6 12.4 L3.5 11.2 Z" fill="#FEF08A" className="tuckii-pop" />
            <path d="M40 7 L41 4.8 L42 7 L44.2 8 L42 9 L41 11.2 L40 9 L37.8 8 Z" fill="#6EE7B7" className="tuckii-pop" />
            <circle cx="24" cy="3" r="1.6" fill="#F9A8D4" className="tuckii-pop" />
          </g>
        )}
      </svg>
    </button>
  )
}

/**
 * 2. 空狀態大插畫
 * mode="search"：拿著放大鏡找東西
 * mode="empty"：抱著書籤打瞌睡
 */
export function TuckiiEmptyIllustration({ mode = 'empty' }) {
  return (
    <svg viewBox="0 0 180 128" className="w-40 h-28 mx-auto mb-3 overflow-visible">
      <defs>
        <linearGradient id="emptySpriteGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#C4B5FD" />
          <stop offset="100%" stopColor="#8B5CF6" />
        </linearGradient>
      </defs>

      {/* 柔和底光 */}
      <ellipse cx="90" cy="108" rx="54" ry="8" fill="#8B5CF6" opacity="0.16" />

      {/* 閃爍小星星 */}
      <path d="M28 36 L30.2 31 L32.4 36 L37.4 38.2 L32.4 40.4 L30.2 45.4 L28 40.4 L23 38.2 Z" fill="#FEF08A" className="tuckii-twinkle" />
      <path d="M148 28 L149.8 24 L151.6 28 L155.6 29.8 L151.6 31.6 L149.8 35.6 L148 31.6 L144 29.8 Z" fill="#6EE7B7" className="tuckii-twinkle-delay" />
      <circle cx="142" cy="72" r="2.2" fill="#F9A8D4" className="tuckii-twinkle" />
      <circle cx="38" cy="78" r="2" fill="#DDD6FE" className="tuckii-twinkle-delay" />

      <g className="tuckii-float">
        {/* 小精靈本體 */}
        <path
          d="M62 42 L64 20 L78 33 Q90 30 102 33 L116 20 L118 42 L118 98 L90 83 L62 98 Z"
          fill="url(#emptySpriteGrad)"
          stroke="#DDD6FE"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        {/* 內耳 */}
        <path d="M67 36 L68.5 26.5 L75.5 33 Z" fill="#F9A8D4" opacity="0.8" />
        <path d="M113 36 L111.5 26.5 L104.5 33 Z" fill="#F9A8D4" opacity="0.8" />

        {/* 臉頰 */}
        <ellipse cx="73" cy="59" rx="4.2" ry="2.4" fill="#F9A8D4" opacity="0.65" />
        <ellipse cx="107" cy="59" rx="4.2" ry="2.4" fill="#F9A8D4" opacity="0.65" />

        {mode === 'search' ? (
          <>
            {/* 專注找東西的眼睛與嘴巴 */}
            <circle cx="77" cy="52" r="3.4" fill="#1E1B2E" />
            <circle cx="101" cy="52" r="3.4" fill="#1E1B2E" />
            <circle cx="78.2" cy="50.8" r="1.1" fill="#FFFFFF" />
            <circle cx="102.2" cy="50.8" r="1.1" fill="#FFFFFF" />
            <circle cx="89" cy="59" r="2.2" fill="none" stroke="#1E1B2E" strokeWidth="1.8" />

            {/* 放大鏡 */}
            <g transform="translate(103, 52)">
              <line x1="15" y1="15" x2="26" y2="26" stroke="#FEF08A" strokeWidth="4.2" strokeLinecap="round" />
              <circle cx="8" cy="8" r="12" fill="#6EE7B7" fillOpacity="0.22" stroke="#6EE7B7" strokeWidth="2.8" />
              <path d="M3 4 Q7 1 11 4" fill="none" stroke="#FFFFFF" strokeWidth="1.6" strokeLinecap="round" opacity="0.7" />
            </g>
          </>
        ) : (
          <>
            {/* 打瞌睡閉眼 */}
            <path d="M72 52 Q77 56 82 52" fill="none" stroke="#1E1B2E" strokeWidth="2.3" strokeLinecap="round" />
            <path d="M98 52 Q103 56 108 52" fill="none" stroke="#1E1B2E" strokeWidth="2.3" strokeLinecap="round" />
            <path d="M87 58 Q90 60.5 93 58" fill="none" stroke="#1E1B2E" strokeWidth="2" strokeLinecap="round" />

            {/* 抱著的小書籤抱枕 */}
            <path
              d="M78 68 H102 V88 L90 81 L78 88 Z"
              fill="#FEF08A"
              stroke="#FDE047"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            <text x="124" y="34" fill="#DDD6FE" fontSize="11" fontWeight="bold" className="tuckii-twinkle">z</text>
            <text x="132" y="25" fill="#C4B5FD" fontSize="9" fontWeight="bold" className="tuckii-twinkle-delay">z</text>
          </>
        )}
      </g>
    </svg>
  )
}

/**
 * 3. AI 分析與上傳動畫：戴魔法帽揮動星星魔法棒的小精靈
 */
export function TuckiiMagicSpinner({ size = 'md' }) {
  const dim = size === 'sm' ? 'w-7 h-7' : 'w-12 h-12'
  return (
    <svg viewBox="0 0 64 64" className={`${dim} shrink-0 overflow-visible`}>
      <defs>
        <linearGradient id="magicBodyGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#DDD6FE" />
          <stop offset="100%" stopColor="#8B5CF6" />
        </linearGradient>
      </defs>

      <g className="tuckii-float">
        {/* 魔法帽 */}
        <path d="M18 22 L30 5 L42 22 Z" fill="#6D28D9" stroke="#FEF08A" strokeWidth="1.6" strokeLinejoin="round" />
        <ellipse cx="30" cy="22" rx="15" ry="3.5" fill="#7C3AED" stroke="#FEF08A" strokeWidth="1.4" />
        <path d="M23 17 Q30 19 37 17" fill="none" stroke="#FEF08A" strokeWidth="1.8" strokeLinecap="round" />

        {/* 小精靈身體 */}
        <path
          d="M17 24 L43 24 L43 52 L30 44 L17 52 Z"
          fill="url(#magicBodyGrad)"
          stroke="#DDD6FE"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <circle cx="24.5" cy="33" r="2" fill="#1E1B2E" />
        <circle cx="35.5" cy="33" r="2" fill="#1E1B2E" />
        <ellipse cx="21" cy="37" rx="2.4" ry="1.3" fill="#F9A8D4" opacity="0.75" />
        <ellipse cx="39" cy="37" rx="2.4" ry="1.3" fill="#F9A8D4" opacity="0.75" />
        <path d="M27.5 37 Q30 39.5 32.5 37" fill="none" stroke="#1E1B2E" strokeWidth="1.6" strokeLinecap="round" />

        {/* 揮動星星魔法棒 */}
        <g className="tuckii-wand">
          <line x1="41" y1="42" x2="53" y2="24" stroke="#FDE68A" strokeWidth="2.4" strokeLinecap="round" />
          <path
            d="M54 16 L56 20.5 L60.8 21 L57.2 24.2 L58.2 29 L54 26.5 L49.8 29 L50.8 24.2 L47.2 21 L52 20.5 Z"
            fill="#FEF08A"
            stroke="#FDE047"
            strokeWidth="1"
            strokeLinejoin="round"
          />
        </g>
      </g>

      {/* 魔法閃爍星點 */}
      <circle cx="10" cy="18" r="1.8" fill="#6EE7B7" className="tuckii-twinkle" />
      <circle cx="56" cy="38" r="1.8" fill="#F9A8D4" className="tuckii-twinkle-delay" />
    </svg>
  )
}

/**
 * 4a. 收藏成功提示小插畫：開心的笑臉星星與小愛心
 */
export function TuckiiToastIcon() {
  return (
    <svg viewBox="0 0 28 28" className="w-5 h-5 shrink-0 overflow-visible">
      <path
        d="M14 2.5 L17.3 9.2 L24.7 10.3 L19.3 15.5 L20.6 22.8 L14 19.3 L7.4 22.8 L8.7 15.5 L3.3 10.3 L10.7 9.2 Z"
        fill="#FEF08A"
        stroke="#F59E0B"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <circle cx="11.5" cy="13" r="1.1" fill="#1E1B2E" />
      <circle cx="16.5" cy="13" r="1.1" fill="#1E1B2E" />
      <path d="M12 15.8 Q14 17.5 16 15.8" fill="none" stroke="#1E1B2E" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M22.5 5.5 C22.5 4.2 24.3 4 24.8 5.1 C25.3 4 27.1 4.2 27.1 5.5 C27.1 7 24.8 8.3 24.8 8.3 C24.8 8.3 22.5 7 22.5 5.5 Z" fill="#F472B6" />
    </svg>
  )
}

/**
 * 4b. 主畫面背景低透明度微光小星星點綴（不干擾文字閱讀）
 */
export function TuckiiBackgroundStars() {
  return (
    <div aria-hidden="true" className="fixed inset-0 pointer-events-none overflow-hidden z-0">
      <svg viewBox="0 0 400 800" preserveAspectRatio="xMidYMid slice" className="w-full h-full opacity-25">
        <path d="M36 74 L38 69 L40 74 L45 76 L40 78 L38 83 L36 78 L31 76 Z" fill="#DDD6FE" opacity="0.5" className="tuckii-twinkle" />
        <path d="M352 128 L354 123 L356 128 L361 130 L356 132 L354 137 L352 132 L347 130 Z" fill="#FEF08A" opacity="0.4" className="tuckii-twinkle-delay" />
        <circle cx="32" cy="290" r="1.8" fill="#6EE7B7" opacity="0.45" />
        <circle cx="372" cy="360" r="2" fill="#C4B5FD" opacity="0.4" className="tuckii-twinkle" />
        <path d="M44 520 L45.5 516 L47 520 L51 521.5 L47 523 L45.5 527 L44 523 L40 521.5 Z" fill="#F9A8D4" opacity="0.35" className="tuckii-twinkle-delay" />
        <circle cx="358" cy="610" r="1.6" fill="#FEF08A" opacity="0.35" />
        <path d="M340 720 L342 715 L344 720 L349 722 L344 724 L342 729 L340 724 L335 722 Z" fill="#C4B5FD" opacity="0.4" />
      </svg>
    </div>
  )
}
