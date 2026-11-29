import { useRef, useState } from 'react';

// 語音辨識：即時顯示辨識中的文字；說完（取得最終結果）或 8 秒後自動停止。
// iOS Safari 常常要等停止後才回傳結果，所以加上自動停止，避免一直「聽」卻沒有反應。
export function useSpeech() {
  const [listening, setListening] = useState(false);
  const ref = useRef(null);
  const timer = useRef(null);
  const supported = typeof window !== 'undefined' && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);

  const clearTimer = () => {
    clearTimeout(timer.current);
    timer.current = null;
  };

  const start = (onResult, onError, onInterim) => {
    if (!supported) return onError?.('此瀏覽器不支援語音辨識');
    clearTimer();
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const r = new SR();
    ref.current = r;
    r.lang = 'en-US';
    r.continuous = false;
    r.interimResults = true;
    r.maxAlternatives = 3;
    let gotFinal = false;

    r.onstart = () => setListening(true);
    r.onend = () => {
      clearTimer();
      setListening(false);
      if (!gotFinal) onError?.('沒有聽到聲音，請靠近麥克風再試一次');
    };
    r.onerror = (e) => {
      clearTimer();
      setListening(false);
      if (e.error === 'no-speech') return; // 交給 onend 顯示提示
      onError?.(e.error === 'not-allowed' ? '請允許麥克風權限' : `語音辨識失敗（${e.error}）`);
    };
    r.onresult = (e) => {
      const last = e.results[e.results.length - 1];
      const alts = [...last].map((x) => x.transcript.trim()).filter(Boolean);
      if (!last.isFinal) {
        onInterim?.(alts[0] || '');
        return;
      }
      gotFinal = true;
      clearTimer();
      onResult?.(alts);
    };

    timer.current = setTimeout(() => {
      try {
        r.stop();
      } catch {
        /* 已經停止 */
      }
    }, 8000);
    try {
      r.start();
    } catch {
      clearTimer();
      onError?.('無法開始錄音，請再試一次');
    }
  };

  const stop = () => {
    clearTimer();
    try {
      ref.current?.stop();
    } catch {
      /* 已經停止 */
    }
  };

  return { supported, listening, start, stop };
}
