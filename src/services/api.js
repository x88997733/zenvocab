async function request(body){const r=await fetch('/api/gemini',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}); const data=await r.json().catch(()=>({})); if(!r.ok)throw new Error(data.error||'AI 服務暫時無法使用'); return data;} export const lookupWord=word=>request({action:'lookup',word}); export const scanImage=(data,mimeType)=>request({action:'image',image:{data,mimeType}});
export const readBookCover=(data,mimeType)=>request({action:'bookmeta',image:{data,mimeType}});
export const readToc=(data,mimeType)=>request({action:'toc',image:{data,mimeType}});
export const askReflection=(payload)=>request({action:'reflectask',...payload});
export const draftReflection=(payload)=>request({action:'reflectnote',...payload});
export const explainText=text=>request({action:'explain',word:text});
export const summarizeChapter=text=>request({action:'summary',word:text});
export const chapterQuestions=text=>request({action:'questions',word:text});
export const analyzeBook=(payload)=>request({action:'analyze',...payload});
export const readPageText = (data, mimeType) => request({ action: 'ocr', image: { data, mimeType } });

