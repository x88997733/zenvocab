import { useRef, useState } from 'react';

// 語音辨識：即時顯示辨識中的文字；說完（取得最終結果）或 8 秒後自動停止。
// iOS Safari 常常要等停止後才回傳結果，所以加上自動停止，避免一直「聽」卻沒有反應。
// 若辨識在還沒聽到任何內容前被系統中止（aborted），會自動重試一次。
export function useSpeech() {
  const [listening, setListening] = useState(false);
  const ref = useRef(null);
  const timer = useRef(null);
  const userStopped = useRef(false);
  const supported = typeof window !== 'undefined' && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);

  const clearTimer = () => {
    clearTimeout(timer.current);
    timer.current = null;
  };

  // 建立一次辨識。attempt 為第幾次嘗試（0 為第一次）。
  const begin = (handlers, attempt) => {
    const { onResult, onError, onInterim } = handlers;
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const r = new SR();
    ref.current = r;
    r.lang = 'en-US';
    r.continuous = false;
    r.interimResults = true;
    r.maxAlternatives = 3;
    let gotAny = false;
    let gotFinal = false;
    let retrying = false;

    r.onstart = () => setListening(true);
    r.onend = () => {
      if (retrying) return; // 自動重試中，不要顯示錯誤
      clearTimer();
      setListening(false);
      if (!gotFinal && !gotAny) onError?.('沒有聽到聲音，請靠近麥克風再試一次');
    };
    r.onerror = (e) => {
      clearTimer();
      if (e.error === 'no-speech') return; // 交給 onend 顯示提示
      if (e.error === 'aborted' && !gotAny && !userStopped.current && attempt === 0) {
        retrying = true;
        setTimeout(() => begin(handlers, 1), 400);
        return;
      }
      setListening(false);
      if (e.error === 'aborted') return userStopped.current ? undefined : onError?.('語音辨識被中斷，請再按一次麥克風');
      onError?.(e.error === 'not-allowed' ? '請允許麥克風權限' : `語音辨識失敗（${e.error}）`);
    };
    r.onresult = (e) => {
      const last = e.results[e.results.length - 1];
      const alts = [...last].map((x) => x.transcript.trim()).filter(Boolean);
      gotAny = true;
      if (!last.isFinal) {
        onInterim?.(alts[0] || '');
        return;
      }
      gotFinal = true;
      clearTimer();
      onResult?.(alts);
    };

    clearTimer();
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

  const start = (onResult, onError, onInterim) => {
    if (!supported) return onError?.('此瀏覽器不支援語音辨識');
    userStopped.current = false;
    begin({ onResult, onError, onInterim }, 0);
  };

  const stop = () => {
    userStopped.current = true;
    clearTimer();
    try {
      ref.current?.stop();
    } catch {
      /* 已經停止 */
    }
  };

  return { supported, listening, start, stop };
}
