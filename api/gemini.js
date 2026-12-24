const MODEL=process.env.GEMINI_MODEL||'gemini-3.1-flash-lite';
// 安全護欄：action 白名單、輸入長度上限、每 IP 基本限流。
// 注意：serverless 每個執行個體各自計數，限流只能擋住單一來源的連續濫用，
// 不是嚴格的配額控管；真正的用量上限請在 Google AI Studio 設定。
const ACTIONS=new Set(['lookup','image','explain','summary','questions','bookmeta','toc','ocr','reflectask','reflectnote','analyze']);
const TEXT_ACTIONS=new Set(['explain','summary','questions']);
const IMAGE_ACTIONS=new Set(['image','bookmeta','toc','ocr']);
const LIMITS={word:200,text:30000,title:300,author:200,historyItems:12,historyText:4000,imageData:6000000};
const RATE={windowMs:60000,max:30};
const hits=new Map();
function rateLimited(req){
  const ip=String(req.headers['x-forwarded-for']||'').split(',')[0].trim()||req.socket?.remoteAddress||'unknown';
  const now=Date.now();
  const recent=(hits.get(ip)||[]).filter(ts=>now-ts<RATE.windowMs);
  recent.push(now);
  hits.set(ip,recent);
  if(hits.size>5000)hits.clear();
  return recent.length>RATE.max;
}
function validate(body){
  const {action,word,image,title,author,history}=body||{};
  if(!ACTIONS.has(action))return '未知操作';
  if(action==='lookup'&&String(word||'').length>LIMITS.word)return '查詢文字太長';
  if(TEXT_ACTIONS.has(action)&&String(word||'').length>LIMITS.text)return '文字太長，請分段處理';
  if(String(word||'').length>LIMITS.text*2)return '文字太長，請分段處理';
  if(String(title||'').length>LIMITS.title||String(author||'').length>LIMITS.author)return '書名或作者太長';
  if(IMAGE_ACTIONS.has(action)){
    if(!image?.data||!image?.mimeType)return '缺少圖片';
    if(!String(image.mimeType).startsWith('image/'))return '圖片格式不正確';
    if(String(image.data).length>LIMITS.imageData)return '圖片太大，請換一張較小的照片';
  }
  if(history!==undefined){
    if(!Array.isArray(history)||history.length>LIMITS.historyItems)return '對話紀錄太長';
    if(history.some(h=>String(h?.text||'').length>LIMITS.historyText))return '對話內容太長';
  }
  return null;
}
const ENTRY={type:'OBJECT',properties:{word:{type:'STRING'},phonetic:{type:'STRING'},kk:{type:'STRING'},phonicsSplit:{type:'STRING'},phonicsRule:{type:'STRING'},partOfSpeech:{type:'STRING'},translation:{type:'STRING'},definition:{type:'STRING'},example:{type:'STRING'},exampleTranslation:{type:'STRING'},level:{type:'STRING'},tags:{type:'ARRAY',items:{type:'STRING'}}},required:['word','phonetic','kk','phonicsSplit','phonicsRule','partOfSpeech','translation','definition','example','exampleTranslation','level','tags']};
export default async function handler(req,res){if(req.method!=='POST')return res.status(405).json({error:'Method not allowed'}); if(!process.env.GEMINI_API_KEY)return res.status(500).json({error:'伺服器尚未設定 GEMINI_API_KEY'}); if(rateLimited(req))return res.status(429).json({error:'操作太頻繁，請稍後再試'});
const invalid=validate(req.body);
if(invalid)return res.status(400).json({error:invalid});
try{const {action,word,image,title,author,history}=req.body||{}; let payload;
const BOOK_SYS='你是讀書導師，只根據提供的書籍資料與讀者的話提問或整理，不補充資料以外的事實，只用繁體中文。';
const historyText=(Array.isArray(history)?history:[]).map(h=>`${h.role==='ai'?'提問':'讀者'}：${h.text}`).join('\n');
if(action==='lookup'){if(!word)return res.status(400).json({error:'缺少查詢文字'}); payload={contents:[{parts:[{text:`請分析英文單字或片語：${word}`}]}],systemInstruction:{parts:[{text:'你是專業英漢辭典編輯。輸出繁體中文解釋、自然例句、CEFR程度(A1-C2)及1至3個標籤。只能輸出符合 schema 的 JSON。音標一律採美式發音：phonetic 用 IPA 並以斜線包住（例如 /ɡoʊ/、/dɑɡ/）；kk 用 KK 音標，不加中括號（例如 ɡo、dɑɡ）；phonicsSplit 用連字號拆出字母組（例如 b-a-g、lake 為 l-a-k-e）；phonicsRule 用一句繁體中文說明中間元音的讀音與理由（例如「a 被子音 g 夾住，唸短音 /æ/」）。若單字是拼讀例外（例如 have 讀 /hæv/），phonicsRule 要明說「例外」並給實際讀音。片語的 phonicsSplit 留空字串。'}]},generationConfig:{responseMimeType:'application/json',responseSchema:ENTRY}};}
else if(action==='image'){if(!image?.data||!image?.mimeType)return res.status(400).json({error:'缺少圖片'}); payload={contents:[{parts:[{text:'閱讀圖片中的英文內容，挑選 5 至 12 個最值得學習且不是過度基礎的單字或片語。避免重複、專有名詞及純數字。'}, {inlineData:{mimeType:image.mimeType,data:image.data}}]}],systemInstruction:{parts:[{text:'你是英文老師。所有中文使用繁體中文。只能輸出符合 schema 的 JSON。'}]},generationConfig:{responseMimeType:'application/json',responseSchema:{type:'OBJECT',properties:{vocabulary:{type:'ARRAY',items:ENTRY}},required:['vocabulary']}}};}
else if(action==='explain'){if(!word)return res.status(400).json({error:'缺少文字'}); payload={contents:[{parts:[{text:`請用繁體中文，簡單解釋下面這段英文（或中文）的意思；若有難句或片語，請逐一點出並給例子。內容：\n${word}`}]}],systemInstruction:{parts:[{text:'你是耐心的英文老師，回答簡潔、重點清楚，只用繁體中文。'}]}};}
else if(action==='summary'){if(!word)return res.status(400).json({error:'缺少文字'}); payload={contents:[{parts:[{text:`請用繁體中文，為下面這一章寫出 3 到 5 點重點，每點一句話，語句白話易懂。內容：\n${word}`}]}],systemInstruction:{parts:[{text:'你是會說故事的讀書導師，重點清楚、用詞白話，只用繁體中文。'}]}};}
else if(action==='questions'){if(!word)return res.status(400).json({error:'缺少文字'}); payload={contents:[{parts:[{text:`請用繁體中文，依下面這一章內容出 3 題讀後思考題，題目要能引導讀者連結自己的生活，並在最後簡短附上每題的參考想法。內容：\n${word}`}]}],systemInstruction:{parts:[{text:'你是引導閱讀的老師，問題有啟發性，只用繁體中文。'}]}};}
else if(action==='bookmeta'){if(!image?.data||!image?.mimeType)return res.status(400).json({error:'缺少圖片'}); payload={contents:[{parts:[{text:'請辨識這張書籍封面的書名與作者，若封底或條碼可見，也請讀出 ISBN（只保留數字）。看不清楚或不確定的欄位請留空字串，不要猜測。'}, {inlineData:{mimeType:image.mimeType,data:image.data}}]}],systemInstruction:{parts:[{text:'你是圖書館員，只能輸出符合 schema 的 JSON。書名與作者保留原文；若是繁體中文書則保留繁體。'}]},generationConfig:{responseMimeType:'application/json',responseSchema:{type:'OBJECT',properties:{title:{type:'STRING'},author:{type:'STRING'},isbn:{type:'STRING'}},required:['title','author','isbn']}}};}
else if(action==='toc'){if(!image?.data||!image?.mimeType)return res.status(400).json({error:'缺少圖片'}); payload={contents:[{parts:[{text:'這是一本書的目錄頁照片。請列出所有看得到的章節或篇章標題，每行一個，依照原順序，保留章節編號。只列出圖片上真的有的文字，看不清楚的略過，不要編造。只輸出標題，不要其他說明。'}, {inlineData:{mimeType:image.mimeType,data:image.data}}]}],systemInstruction:{parts:[{text:'你是圖書編輯，只輸出章節標題的純文字清單，只用繁體中文（原文是簡體就照原樣輸出）。'}]}};}
else if(action==='ocr'){if(!image?.data||!image?.mimeType)return res.status(400).json({error:'缺少圖片'}); payload={contents:[{parts:[{text:'這是一本實體書內頁的照片。請逐字辨識照片上的文字，保留原本的段落分隔（空行分段）。若是直排文字，請依直排的閱讀順序（由右到左、由上到下）輸出成橫排段落。只輸出辨識到的文字，不要解釋、不要翻譯、不要補充或編造。看不清楚的字用「？」標示。'}, {inlineData:{mimeType:image.mimeType,data:image.data}}]}],systemInstruction:{parts:[{text:'你是精準的 OCR 助手，只輸出照片上的原文純文字。'}]}};}
else if(action==='reflectask'){if(!title)return res.status(400).json({error:'缺少書名'}); payload={contents:[{parts:[{text:`書籍：《${title}》${author?`，作者 ${author}`:''}\n\n書籍資料：\n${word||'（沒有額外資料）'}\n\n目前的對話：\n${historyText||'（尚未開始）'}\n\n請根據書籍資料，提出一個具體的問題，問讀者書中的重點或他的想法。只問一題，不超過 60 字，不要重複已問過的問題，也不要替讀者回答。`}]}],systemInstruction:{parts:[{text:BOOK_SYS}]}};}
else if(action==='analyze'){if(!title)return res.status(400).json({error:'缺少書名'}); payload={contents:[{parts:[{text:`書籍：《${title}》${author?`，作者 ${author}`:''}\n\n書籍資料：\n${word||'（沒有額外資料）'}\n\n請用繁體中文整理這本書的解析，依序分段：「這本書在講什麼」（3 到 5 句）、「核心概念或角色」、「重要內容的含義」（2 到 3 點，只根據上面的資料）、「作者想傳達的訊息」、「適合哪些讀者」。資料不足的部分請直接說明資料不足，不要臆測或編造內容。純文字，不要使用 markdown 符號。`}]}],systemInstruction:{parts:[{text:BOOK_SYS}]}};}
else if(action==='reflectnote'){if(!title)return res.status(400).json({error:'缺少書名'}); payload={contents:[{parts:[{text:`書籍：《${title}》${author?`，作者 ${author}`:''}\n\n書籍資料：\n${word||'（沒有額外資料）'}\n\n讀者與你的對話：\n${historyText}\n\n請把讀者說的話整理成一篇讀書心得，依序分三段：「整體感想」、「書中重點」（最多 3 點）、「我的想法與應用」。用第一人稱「我」，只整理讀者真的說過的內容，不要加入他沒提到的觀點。純文字，不要使用 markdown 符號。`}]}],systemInstruction:{parts:[{text:BOOK_SYS}]}};}
else return res.status(400).json({error:'未知操作'});
const url=`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${process.env.GEMINI_API_KEY}`; let response; for(let attempt=0;attempt<3;attempt++){ response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}); if(response.status!==429&&response.status!==503)break; if(attempt<2)await new Promise(r=>setTimeout(r,1500*(attempt+1))); } const raw=await response.json(); if(!response.ok){console.error('Gemini API error',response.status,raw?.error?.message);throw new Error('AI 服務暫時無法使用，請稍後再試');} const text=raw.candidates?.[0]?.content?.parts?.[0]?.text; if(!text)throw new Error('Gemini 沒有回傳有效內容'); if(['explain','summary','questions','toc','ocr','reflectask','reflectnote','analyze'].includes(action))return res.status(200).json({text});
return res.status(200).json(JSON.parse(text));}catch(error){console.error(error); return res.status(500).json({error:'AI 處理失敗，請稍後再試'});}}
