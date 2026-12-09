import {readWritingAnswer} from './chat-chapters.mjs';
// User-entered endpoints and secrets stay in Android Keystore, never notebook sync.
const key='shensi.mobile.custom-api.v1',maxBytes=2*1024*1024;
const pageKeys=new Set(['page','offset','limit','cursor','after','after_id','pageToken','page_token','per_page','page_size']);
const incomplete=()=>Error('API模型目录分页不完整，请重新读取');
function nextModelPage(data,current,link){
 const next=data.links?.next??data.next_page??data.next;
 const linked=link?.split(/,(?=\s*<)/).map(s=>s.match(/<([^>]+)>\s*;[^,]*\brel\s*=\s*"?next\b/i)).find(Boolean)?.[1];
 let url=new URL(current);
 if(linked||next!=null&&next!==false&&next!==''){
  const value=linked||next?.href||next;
  if(typeof value==='number'||typeof value==='string'&&/^\d+$/.test(value))url.searchParams.set('page',String(value));
  else if(typeof value==='string')url=new URL(value,current);
  else throw incomplete();
 }else{
  const field=[['next_cursor','cursor'],['nextPageToken','pageToken'],['next_page_token','page_token'],['next_offset','offset']].find(([key])=>data[key]!=null&&data[key]!=='');
  if(field)url.searchParams.set(field[1],data[field[0]]);
  else if(data.has_more===true&&data.last_id)url.searchParams.set('after_id',data.last_id);
  else if(Number.isSafeInteger(data.offset)&&Array.isArray(data.data)&&Number.isSafeInteger(data.total)&&data.offset+data.data.length<data.total)url.searchParams.set('offset',String(data.offset+data.data.length));
  else if(data.has_more===true||data.hasMore===true)throw incomplete();
  else return null;
 }
 if(url.origin!==current.origin||url.pathname!==current.pathname||url.username||url.password||url.hash||!url.search||url.search.length>8192)throw incomplete();
 for(const [name,value] of url.searchParams)if(!pageKeys.has(name)||!value||url.searchParams.getAll(name).length!==1)throw incomplete();
 return url;
}
export function customApiBase(value,{allowLoopback=false}={}){
 const u=new URL(String(value).trim());
 if((u.protocol!=='https:'&&!(allowLoopback&&u.protocol==='http:'&&u.hostname==='127.0.0.1'))||u.username||u.password||u.search||u.hash)throw Error('API地址必须为不带账号、查询参数的HTTPS地址');
 u.pathname=u.pathname.replace(/\/+$/,'');if(/\/(models|chat\/completions)$/.test(u.pathname))throw Error('请填写API基础地址，例如 https://example.com/v1');return u.href.replace(/\/+$/,'');
}
export function createCustomApiClient({secureVault,transport,allowLoopback=false,timeoutMs=95000}){
 let queue=Promise.resolve();
 const serial=fn=>{const next=queue.catch(()=>{}).then(fn);queue=next;return next;};
 async function load(){const raw=await secureVault.get(key);if(!raw)return [];const rows=JSON.parse(raw);if(!Array.isArray(rows)||rows.length>30)throw Error('API配置记录无效，原记录保留');return rows;}
 const publicRow=({secret,...row})=>({...row,hasKey:!!secret});
 async function request(config,action,messages,page){
  if(!transport)throw Error('原生API连接器未加载');let timer;
  const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('API请求超时，未自动重发；请先核对供应商结果')),timeoutMs);});
  try{
   const result=await Promise.race([transport({url:page?.href||customApiBase(config.baseUrl,{allowLoopback})+'/chat/completions',method:action==='models'?'GET':'POST',authorization:config.secret?'Bearer '+config.secret:'',body:action==='models'?'':JSON.stringify({model:config.model,messages,stream:false})}),timeout]);
   if(!Number.isInteger(result?.status))throw Error('API连接未确认，未自动重发');
   if(result.status<200||result.status>=300)throw Error(({401:'API密钥无效或已过期',403:'API没有此模型的使用权限',402:'API余额不足',429:'API额度不足或请求过于频繁'}[result.status]||'API请求失败')+'（HTTP '+result.status+'）');
   const raw=typeof result.data==='string'?result.data:JSON.stringify(result.data),bytes=new TextEncoder().encode(raw).length;if(bytes>(page?8*1024*1024:maxBytes))throw Error('API响应过大，未载入');
   let data;try{data=JSON.parse(raw);}catch{throw Error('API没有返回兼容的JSON内容');}
   if(data.error)throw Error('API返回错误，未得到生成内容，请核对模型和供应商状态');return {data,bytes,link:result.link};
  }catch(error){if(error?.message?.startsWith('API')||error?.message?.startsWith('原生'))throw error;throw Error('API网络连接失败，未自动重发');}finally{clearTimeout(timer);}
 }
 return {
  list:()=>serial(async()=> (await load()).map(publicRow)),
  save:input=>serial(async()=>{const rows=await load(),old=input.id?rows.find(r=>r.id===input.id):null;if(input.id&&!old)throw Error('API配置已变化，请刷新');if(!old&&rows.length>=30)throw Error('最多保存30个API配置');
   const name=String(input.name||'').trim(),model=String(input.model||'').trim(),baseUrl=customApiBase(input.baseUrl,{allowLoopback});if(!name||name.length>100||!model||model.length>4096)throw Error('请填写配置名称和模型');
   if(old&&old.baseUrl!==baseUrl&&!input.secret)throw Error('更换API地址时请重新输入密钥，避免发送到错误服务');
   const secret=String(input.secret||old?.secret||'');if(secret.length>16384||/[\r\n]/.test(secret))throw Error('API密钥格式无效');
   const row={id:old?.id||crypto.randomUUID(),name,baseUrl,model,secret};await secureVault.set(key,JSON.stringify([...rows.filter(r=>r.id!==row.id),row]));return publicRow(row);
  }),
  remove:id=>serial(async()=>{await secureVault.set(key,JSON.stringify((await load()).filter(r=>r.id!==id)));}),
  models:async(id,draft)=>{
   const saved=id?await serial(async()=>(await load()).find(r=>r.id===id)):null;
   if(id&&!saved||!saved&&!draft)throw Error('请选择API配置');
   const baseUrl=customApiBase(draft?.baseUrl??saved.baseUrl,{allowLoopback});
   const config={baseUrl,secret:draft?.secret||(baseUrl===saved?.baseUrl?saved.secret:'')};
   const models=new Set(),seen=new Set();let page=new URL(baseUrl+'/models'),bytesRead=0,rowsRead=0,total=0;
   while(page){
    if(seen.has(page.href)||seen.size>=128)throw incomplete();seen.add(page.href);
    const {data,bytes,link}=await request(config,'models',undefined,page);bytesRead+=bytes;
    if(bytesRead>32*1024*1024)throw Error('API响应过大，未载入');
    const rows=Array.isArray(data)?data:data.data??data.models;if(!Array.isArray(rows))throw Error('API模型列表格式不兼容');
    rowsRead+=rows.length;const advertised=data.total??data.total_count;if(Number.isSafeInteger(advertised))total=Math.max(total,advertised);
    for(const row of rows){
     const model=typeof row==='string'?row:row?.id??row?.name;
     if(typeof model!=='string'||!model.trim())throw Error('API模型列表格式不兼容');
     models.add(model);
    }
    page=nextModelPage(data,page,link);
   }
   if(rowsRead<total)throw incomplete();return [...models];
  },
  chat:async(id,messages,{forDocuments=false,classifyReply=false,model}={})=>{const row=await serial(async()=> (await load()).find(r=>r.id===id));if(!row)throw Error('请选择API配置');
   if(model!==undefined){if(typeof model!=='string'||!model.trim()||model.length>4096||/[\r\n]/.test(model))throw Error('模型名称无效');row.model=model.trim();}
   if(!Array.isArray(messages)||!messages.length||messages.length>40||messages.some(m=>!['user','assistant'].includes(m.role)||typeof m.content!=='string')||JSON.stringify(messages).length>100000)throw Error('对话过长，请新建对话');
   const classify=forDocuments||classifyReply;
   const instruction='以 JSON 回复。仅当本轮交付可直接采用的完整成品时返回 {"kind":"final","documents":[{"title":"文件名","markdown":"正式内容"}],"reply":"可选的对话说明"}。正文、设定、大纲和资料均可作为用户明确要求的成品。每个章节或文件独立一项，保留正文中的标题、引语与格式。问候、写作思路、编者说明、备选方案、进度、追问及未完成稿均不能进入 documents；需要说明请放在 reply。普通问答、建议、讨论、澄清以及未完成的交付仅返回 {"kind":"chat","reply":"给用户的话"}。';
   const outgoing=classify?[{role:'system',content:instruction},...messages]:messages;
   const {data}=await request(row,'chat',outgoing),choice=data.choices?.[0],answer=choice?.message?.content;if(typeof answer!=='string'||!answer.trim())throw Error('API未返回文本结果，请核对模型兼容性');
   return classify?readWritingAnswer(answer,!choice.finish_reason||choice.finish_reason==='stop',messages.at(-1).content):answer;
  }
 };
}
