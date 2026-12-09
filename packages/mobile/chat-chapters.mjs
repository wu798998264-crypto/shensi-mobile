// Choose the initial destination shown in the existing send dialog. Only the
// user's instruction and selection can enable writing, never a model reply.
export function suggestedWriteMode(prompt){
 const text=prompt.replace(/```[\s\S]*?(?:```|$)|“[^”]*”|「[^」]*」|"[^"\n]*"/g,'').trim();
 if(/只(?:在对话|回复|聊天)|(?:不要|不必|无需|不用|别)(?:自动)?(?:保存|写入|落盘|建档|建文档)|(?:怎么|如何|是否|能否|可不可以|为什么|能不能).{0,14}(?:写入|创建|新建|保存)|(?:翻译|解释|举例|讨论)(?:一下)?[：:]/.test(text))return 'chat';
 const current=/(?:写[入到进在]|追加|放[进入到在]|保存|存[进入到在]|接在)(?:到|至|在)?(?:当前|本|这[一份个篇]*)(?:的)?(?:文档|文件|章节|正文|章)|(?:当前|本|这篇)文档.{0,6}(?:追加|续写)/.test(text);
 const create=/(?:新建|创建|另建|另存为|建成|建为)[一二两三四五六七八九十百\d几份个篇章独立新的为成\s]{0,14}(?:章|文件|文档)|(?:全部|各自|分别|每章|每一章|另)[^，。\n]{0,8}(?:新建|另建|建档|单独成篇)|(?:全部|各自|分别)存(?:成|为)/.test(text);
 if(current)return /(?:整段|全文|合并|全部).{0,5}(?:追加|写入)|(?:同一|一个)文档里/.test(text)?'whole':'append';
 if(/(?:不要|不能|不用|别|无需|不必)(?:自动)?(?:新建|创建|另建)|(?:会不会|是不是|支持不支持).{0,14}(?:写入|新建|创建)/.test(text))return 'chat';
 if(create||/(?:每(?:一)?章|分别|各自|单独).{0,12}(?:文档|文件)/.test(text))return 'new';
 if(/(?:写入|保存为|追加到|收入)(?:笔记|文档|文件)|^(?:请|帮我|给我|直接|继续|接着|再|先|往下|从这里|为我|\s)*(?:续写|扩写|撰写|创作|写)(?:$|一下|出|好|完|作|接下来|第|一|两|二|三|四|五|六|七|八|九|十|几|\d|这|下|后|正文|章节|小说|个故事)/.test(text))return 'append';
 return 'chat';
}

// If an existing reply is the requested source, writing is entirely local.
export const usesPreviousReply=text=>/^(?:请|帮我|直接|把|将|给我|\s)*(?:上(?:一条|一段|面|述)|刚才|刚刚|前面)(?:的)?(?:回复|回答|结果|内容|正文|章节|那几章|这几章)?(?:直接|原样|整段|按章节|分别|全部|，|,|\s)*(?:写入|写到|存入|存到|保存|追加|另存|新建|创建|建为|建成)/.test(text.trim())&&!/(?:续写|改写|重写|润色|翻译|扩写|总结|改成)/.test(text);

function requestedPartCount(prompt){
 const counts=[...prompt.matchAll(/(?:续写|撰写|创作|写)\s*([1-9]\d*|[一二两三四五六七八九十]+)\s*(?:个|篇|份)?(?:章节|章|文档|文件)/g)];
 if(counts.length!==1)return 0;
 const [match]=counts;
 const number=match[1].replace('两','二'),digits='零一二三四五六七八九';
 if(/^\d+$/.test(number))return Number(number);
 if(number.includes('十')){const [tens,ones]=number.split('十');return (tens?digits.indexOf(tens):1)*10+(ones?digits.indexOf(ones):0);}
 return digits.indexOf(number);
}

// The document field is a publication boundary. Reject a questionable batch
// intact; removing individual lines could alter dialogue, quotes or code.
export function isFormalPassage(markdown){
 if(typeof markdown!=='string'||!markdown.trim())return false;
 let fence='';
 const editorial=/^(?:写作说明|创作说明|思考过程|修改说明|写作思路|候选方案|备选稿|初稿|待确认稿|草稿|draft|editor(?:'s)? notes?)(?:$|[：:\s】*])/i;
 const framing=/^(?:(?:以下|下面)是(?:为你|根据|按(?:照)?你|你(?:要|需要)|正文|本章|正式|我(?:写|整理))|(?:好的|当然可以|没问题)[，,！!。].*(?:以下|下面|为你)|如果你(?:愿意|需要|喜欢).*我(?:可以|会).*(?:帮你|继续写|续写|调整|修改|生成)|(?:需要|要不要|是否需要)我(?:继续|帮你)|sure[,!].*(?:here|draft)|here(?:'s| is) (?:the|your) (?:requested |revised )?(?:chapter|draft)|would you like me to|let me know if you want)/i;
 for(const line of markdown.split(/\r?\n/)){
  const marker=/^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if(fence){if(marker&&marker[1][0]===fence[0]&&marker[1].length>=fence.length&&!marker[2].trim())fence='';continue;}
  if(marker){fence=marker[1];continue;}
  const label=line.trim().replace(/^#{1,6}\s+/,'').replace(/^(?:\*\*|__|【)+/,'');
  if(/<\/?(?:think|thinking|reasoning|analysis)\b[^>]*>/i.test(line)||editorial.test(label)||framing.test(label))return false;
 }
 return !fence;
}

export function readWritingAnswer(raw,complete=true,prompt=''){
 const source=raw.trim().replace(/^```(?:json)?\s*\n([\s\S]*)\n```$/i,'$1');
 let result;
 try{result=JSON.parse(source);}catch{/* Some text models return Markdown chapters. */}
 const count=requestedPartCount(prompt);
 const note=typeof result?.reply==='string'?result.reply.trim():'';
 if(Array.isArray(result?.documents)&&result.documents.length){
  if(result.documents.every(d=>typeof d?.title==='string'&&d.title.trim()&&d.title.length<=200&&!/[\r\n]/.test(d.title)&&typeof d.markdown==='string')){
   const parts=result.documents.map(d=>({title:d.title.trim(),markdown:d.markdown}));
   const content=[...parts.map(p=>p.markdown),...(note?[note]:[])].join('\n\n');
   const ready=result.kind==='final'&&complete&&(!count||parts.length===count)&&parts.every(p=>isFormalPassage(p.title)&&isFormalPassage(p.markdown)&&!(note&&p.markdown.trimEnd().endsWith(note)));
   return {content,parts:ready?parts:null};
  }
 }
 return {content:note||raw,parts:null,allowSelection:complete&&!result&&!/^[{`\[]/.test(source)};
}

// Keep the source slices intact, including introductory text and Markdown.
function chapterSections(content){
 const headings=[];
 let fence=null;
 for(const line of content.matchAll(/^[^\r\n]+/gm)){
  const source=line[0];
  const marker=/^ {0,3}(`{3,}|~{3,})(.*)$/.exec(source);
  if(fence){
   if(marker&&marker[1][0]===fence[0]&&marker[1].length>=fence.length&&!marker[2].trim())fence=null;
   continue;
  }
  if(marker){fence=marker[1];continue;}
  if(/^(?: {4}|\t)/.test(source))continue;
  const markdownHeading=/^#{1,6}\s+/.test(source.trim());
  let heading=source.trim().replace(/^#{1,6}\s+/,'').replace(/\s+#+$/,'');
  heading=heading.replace(/^(\*\*|__)(.+)\1$/,'$2').trim();
  const prefix=/^(?:【?第[零〇一二两三四五六七八九十百千万\d０-９]+[章回]|chapter\s+(?:\d+|[ivxlcdm]+))/i.exec(heading);
  if(!prefix||heading.length>200)continue;
  if(!markdownHeading&&!/^(?:$|[\s:：、.．·—–\-《「（(】])/.test(heading.slice(prefix[0].length)))continue;
  headings.push({at:line.index,title:heading});
 }
 return headings.map((heading,i)=>({title:heading.title,markdown:content.slice(i?heading.at:0,headings[i+1]?.at)}));
}

export function splitChatChapters(content){
 const sections=chapterSections(content);
 return sections.length?sections:[{title:content.trim().split(/[\r\n]/,1)[0].slice(0,48)||'未命名文档',markdown:content}];
}

export function planChatDocuments(chapters,{mode,document:target,names}){
 if(!chapters?.length||chapters.some(p=>!isFormalPassage(p.markdown)))throw Error('未识别到可写入的正式内容');
 const parts=['whole','replace'].includes(mode)?[{title:target.title,markdown:chapters.map(p=>p.markdown).join('\n\n')}]:chapters;
 const taken=new Set(names);
 return parts.map((chapter,i)=>{
  if(i===0&&mode!=='new')return {title:target.title,markdown:chapter.markdown};
  let name=chapter.title;
  for(let n=2;taken.has(name);n++){
   const suffix=' ('+n+')';name=chapter.title.slice(0,200-suffix.length)+suffix;
  }
  taken.add(name);
  return {title:name,markdown:chapter.markdown};
 });
}
