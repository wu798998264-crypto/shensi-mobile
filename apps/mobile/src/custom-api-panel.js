import {mobileShellIcon} from './shell-icons.js';
import {bindAlbumHold,showItemActions} from './album-hold.js';
import {isFormalPassage,splitChatChapters,planChatDocuments,usesPreviousReply} from '../../../packages/mobile/chat-chapters.mjs';
import {sha256HexSync} from '../../../packages/core/legacy/version-integrity.js';
const el=(tag,text,attrs={})=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;for(const [k,v]of Object.entries(attrs))n.setAttribute(k,v);return n;};
const button=(label,fn)=>{const n=el('button',label,{type:'button'});n.onclick=fn;return n;};
function dialog(root,title){const d=el('dialog',undefined,{class:'service-dialog custom-api-dialog'}),h=el('header',undefined,{class:'service-heading'}),close=button('',()=>d.close());close.setAttribute('aria-label','关闭');close.innerHTML=mobileShellIcon('close');h.append(el('h2',title),close);d.append(h);d.onclose=()=>d.remove();root.append(d);d.showModal();return d;}
export function createCustomApiPanels({root,client,metadata,notify,chatWriter}){
 const sessions=new Map();
 async function settings({adding=false}={}){
  const d=dialog(root,'自定义 API'),list=el('section'),status=el('p','',{role:'status'});
  const add=button('添加 API 配置',()=>edit());add.className='outlined-action';
  d.append(el('p','支持OpenAI兼容文本对话。密钥仅加密保存在本机，不进入笔记同步。'),add,status,list);
  let busy=false;const run=async fn=>{if(busy)return;busy=true;d.setAttribute('aria-busy','true');try{await fn();}catch(error){status.textContent=error.message;}finally{busy=false;d.removeAttribute('aria-busy');}};
  async function refresh(){list.replaceChildren();const rows=await client.list();if(!rows.length)list.append(el('p','暂无API配置'));for(const config of rows){const item=el('section',undefined,{class:'service-row'});item.append(el('strong',config.name,{'data-user-content':''}),el('small',config.baseUrl+' · '+config.model,{'data-user-content':''}),button('编辑 API 配置',()=>edit(config)),button('读取模型列表',()=>edit(config,true)),button('删除配置',()=>{const confirm=dialog(root,'删除此API配置？');confirm.append(button('取消',()=>confirm.close()),button('确认删除',()=>run(async()=>{await client.remove(config.id);confirm.close();await refresh();status.textContent='API配置已删除';})));}));list.append(item);}}
  function edit(config={},discover=false){
   const formDialog=dialog(root,config.id?'编辑 API 配置':'添加 API 配置'),form=el('form'),inputs={};
   for(const [name,label,type,value] of [['name','配置名称','text',config.name],['baseUrl','API基础地址','url',config.id?config.baseUrl:'https://api.deepseek.com'],['secret','API密钥','password',''],['model','模型名称','text',config.model]]){
    const labelEl=el('label',label),input=el('input',undefined,{type,'aria-label':label,autocomplete:'off',maxlength:name==='secret'?'16384':name==='model'?'4096':'500'});
    input.value=value||'';input.required=name!=='secret';if(name==='baseUrl')input.placeholder='https://api.deepseek.com';if(name==='secret'&&config.hasKey)input.placeholder='留空保留原密钥';inputs[name]=input;labelEl.append(input);form.append(labelEl);
   }
   const fetchModels=button('读取模型列表',loadModels),catalog=el('div',undefined,{class:'api-model-catalog'}),save=el('button','保存配置',{type:'submit'}),error=el('p','',{role:'status'});
   let revision=0;
   function invalidate(){revision++;catalog.replaceChildren();fetchModels.disabled=false;error.textContent='';}
   inputs.baseUrl.oninput=inputs.secret.oninput=invalidate;
   async function loadModels(){
    const request=++revision;fetchModels.disabled=true;catalog.replaceChildren();error.textContent='正在连接…';
    try{
     const models=await client.models(config.id,{baseUrl:inputs.baseUrl.value,secret:inputs.secret.value});
     if(!formDialog.open||request!==revision)return;
     error.textContent=models.length?'':'API未返回模型列表';if(!models.length)return;
     const picker=el('select',undefined,{'aria-label':'可用模型'}),search=el('input',undefined,{type:'search','aria-label':'搜索模型',placeholder:'搜索模型'});
     function filter(){
      const q=search.value.trim().toLowerCase(),options=document.createDocumentFragment();
      options.append(el('option','选择模型',{value:''}));
      for(const model of models)if(!q||model.toLowerCase().includes(q))options.append(el('option',model,{value:model,'data-user-content':''}));
      picker.replaceChildren(options);picker.value=inputs.model.value;if(picker.selectedIndex<0)picker.selectedIndex=0;
     }
     if(models.length>20)catalog.append(search);catalog.append(picker);search.oninput=filter;
     picker.onchange=()=>{if(picker.value)inputs.model.value=picker.value;};
     filter();
    }catch(e){if(formDialog.open&&request===revision)error.textContent=e.message;}
    finally{if(request===revision)fetchModels.disabled=false;}
   }
   form.append(fetchModels,catalog,error,save,button('取消',()=>formDialog.close()));
   form.onsubmit=async event=>{event.preventDefault();save.disabled=true;try{await client.save({id:config.id,...Object.fromEntries(Object.entries(inputs).map(([k,n])=>[k,n.value]))});inputs.secret.value='';formDialog.close();await refresh();status.textContent='已保存配置';}catch(e){error.textContent=e.message;}finally{save.disabled=false;}};
   formDialog.append(form);if(discover)void loadModels();
  }
  const closed=new Promise(resolve=>d.addEventListener('close',resolve,{once:true}));
  if(adding)edit();await run(refresh);await closed;
 }
 async function mountChat(body,context){
  const key='custom-chat:'+context;
  const blank=profileId=>({id:crypto.randomUUID(),messages:[],draft:'',profileId,pending:false});
  let session=sessions.get(context);
  if(!session){
   session={active:blank(''),archives:[],removedArchives:[],writes:Promise.resolve(),busy:false,switching:false};sessions.set(context,session);
   session.ready=(async()=>{const saved=await metadata?.get(key);if(saved){
    const {archives=[],removedArchives=[],...active}=saved;session.active={...session.active,...active,id:active.id||'legacy'};session.archives=archives;session.removedArchives=removedArchives;
    if(removedArchives.length)await clearRemovedArchives().catch(error=>{session.error=error.message;});
   }})().catch(error=>{sessions.delete(context);throw error;});
  }
  await session.ready;
  if(!body.isConnected)return;body.replaceChildren();
  const hint=el('p','仅发送输入的消息和当前对话，不自动上传文档。',{class:'hint'}),history=el('section',undefined,{class:'mobile-chat-history'}),status=el('p','',{role:'status'}),select=button('',openProfiles),input=el('textarea',undefined,{placeholder:'继续聊聊这一章…','aria-label':'文档对话输入',class:'mobile-chat-input'}),send=button('',()=>sendNow(session.destination||'chat')),destination=button('',openDestination),past=button('历史对话',openHistory),reset=button('新建对话',()=>switchChat());
  let choices=[],profilesReady=false;select.className='mobile-model-choice';select.setAttribute('aria-label','选择配置');select.setAttribute('aria-haspopup','dialog');
  const compose=el('div',undefined,{class:'mobile-chat-compose'}),controls=el('div',undefined,{class:'mobile-chat-controls'});
  send.className='mobile-chat-send';send.setAttribute('aria-label','发送消息');send.innerHTML=mobileShellIcon('arrow');past.className=reset.className='outlined-action';
  destination.className='mobile-chat-destination';destination.setAttribute('aria-label','选择回复去向');destination.setAttribute('aria-haspopup','dialog');
  compose.append(input,destination,send);controls.append(select,past,reset);body.append(hint,history,status,compose,controls);
  function persist(active=session.active,archives=session.archives,removed=session.removedArchives){
   const snapshot={...active,archives,...(removed.length?{removedArchives:removed}:{})};
   const write=session.writes.then(()=>metadata.set(key,snapshot));session.writes=write.catch(()=>{});return write;
  }
  async function clearRemovedArchives(){
   // The index and each transcript have separate storage keys. Keep the IDs
   // until cleanup succeeds so an interrupted deletion resumes on reopening.
   for(const id of session.removedArchives)await metadata.remove(key+':'+id);
   await persist(session.active,session.archives,[]);session.removedArchives=[];
  }
  const writeId=(active,index)=>'chat-'+sha256HexSync(JSON.stringify([context,active.id,index]));
  function replyParts(active,index){
   const content=active.messages[index].content,outline=active.finalDocumentRanges?.[index];
   if(!outline?.length)return [];
   return outline.map(({title,start,end})=>({title,markdown:content.slice(start,end)}));
  }
  function render(){
   const {active}=session,locked=session.busy||session.switching,follow=history.scrollHeight-history.scrollTop-history.clientHeight<40;
   history.replaceChildren();
   for(const [index,m] of active.messages.entries()){
    const source=active.writeSources?.[index]??index,files=chatWriter?.files(context,writeId(active,source));
    const caption=source===index?m.content:files?'已写入文档':'使用上一条回复';
    history.append(el('p',caption,{class:'chat-message '+m.role,...(source===index?{'data-user-content':''}:{})}));
    if(chatWriter&&(m.role==='assistant'||m.content.includes('\n'))){
     const written=!!files;
     const action=button(written?'已写入':'写入文档',()=>openWrite(active.messages[source].content,writeId(active,source),replyParts(active,source)));
     action.className='chat-write-action';action.disabled=locked||written;
     if(written||active.finalDocumentRanges?.[source]?.length!==0)history.append(action);
     if(files?.length){
      const links=el('nav',undefined,{class:'chat-file-links','aria-label':'已写入的文档'});
      for(const file of files){
       const link=button('',()=>chatWriter.openFile(context,file.id).catch(error=>notify(error.message)));
       link.innerHTML=mobileShellIcon('doc');link.append(el('span',file.title,{'data-user-content':''}));
       link.disabled=!file.available;link.dataset.file=file.id;links.append(link);
      }
      history.append(links);
     }else if(active.writeErrors?.[index]){
      history.append(el('small',active.writeErrors[index],{class:'chat-write-error',role:'status'}));
     }
    }
   }
   if(input.value!==active.draft)input.value=active.draft;
   status.textContent=session.busy?'发送中…':session.error||(active.pending?'未收到确认结果；不会自动重发。':'');
   send.disabled=locked||!profilesReady||!active.profileId||!active.draft.trim();input.disabled=locked;past.disabled=reset.disabled=select.disabled=locked||!profilesReady;destination.disabled=locked;destination.textContent='回复去向：'+(destinations.find(([id])=>id===(session.destination||'chat'))?.[1]||'仅对话')+' ▾';displayChoice();
   if(follow)history.scrollTop=history.scrollHeight;
  }
  session.render=()=>{if(body.isConnected)render();};
  async function openWrite(content,operationId,chapters){
   const d=dialog(root,'写入文档');d.classList.add('chapter-write');
   const status=el('p','正在读取文档…',{role:'status'});d.append(status);
   try{
    const target=await chatWriter.preview(context,operationId);
    if(!d.open)return;
    if(target.written){status.textContent='已写入';return;}
    if(!chapters.length){
     const passage=el('textarea',undefined,{readonly:'','aria-label':'选中要写入的正式内容',class:'chapter-excerpt'});
     passage.value=content;
     const use=button('采用选中正文',()=>{
      const selected=contentFromSelection();if(!isFormalPassage(selected)){status.textContent='请只选中正式内容';return;}
      const parts=splitChatChapters(selected);d.close();void openWrite(selected,operationId,parts);
     });
     function contentFromSelection(){return passage.value.slice(passage.selectionStart,passage.selectionEnd);}
     status.textContent='请在原消息中选中要采用的正式正文';d.append(passage,use);return;
    }
    const choice=el('select',undefined,{'aria-label':'写入方式'});
    if(target.canAppend){
     choice.append(el('option',chapters.length>1?'首章追加，其余新建':'追加到当前文档',{value:'append'}));
     if(chapters.length>1)choice.append(el('option','整段追加到当前文档',{value:'whole'}));
    }
    choice.append(el('option',chapters.length>1?'全部新建为章节文档':'新建为文档',{value:'new'}));
    const list=el('ol',undefined,{class:'chapter-targets'}),save=button('确认写入',commit),close=d.querySelector('header button');
    save.className='chapter-write-confirm';let plan,busy=false;
    function preview(){
     plan=planChatDocuments(chapters,{mode:choice.value,document:target.document,names:target.names});
     list.replaceChildren();
     for(const [index,part] of plan.entries()){
      const row=el('li'),label=choice.value!=='new'&&index===0?'追加到':'新建';
      row.append(el('small',label),el('strong',part.title,{'data-user-content':''}),el('p',part.markdown.trim().slice(0,110),{'data-user-content':''}));list.append(row);
     }
    }
    async function commit(){
     if(busy)return;busy=true;choice.disabled=close.disabled=save.disabled=true;
     try{
      await chatWriter.save(context,{operationId,expectedRevision:target.revision,appendFirst:choice.value!=='new',chapters:plan});
      d.close();session.render?.();notify('已写入文档');
     }catch(error){
      status.textContent=error.code==='WORKSPACE_STATE_CONFLICT'?'笔记本已变化，请关闭后重新预览。':error.message;
     }finally{busy=false;choice.disabled=close.disabled=save.disabled=false;}
    }
    d.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
    status.textContent='';d.insertBefore(choice,status);d.insertBefore(list,status);d.append(save);
    choice.onchange=preview;preview();
   }catch(error){status.textContent=error.message;}
  }
  const title=active=>active.customTitle||(active.messages[0]?.content||active.draft).trim().slice(0,80);
  async function switchChat(entry,picker){
   const current=session.active;if(session.busy||session.switching||(!entry&&!title(current)))return;
   session.switching=true;render();
   try{
    const next=entry?await metadata.get(key+':'+entry.id):{...blank(current.profileId),models:{...current.models}};
    if(!next||entry&&next.id!==entry.id)throw Error('无法读取历史对话');
    if(entry?.renamed)next.customTitle=entry.title;
    let archives=session.archives.filter(row=>row.id!==entry?.id&&row.id!==current.id);
    if(title(current)){
     await metadata.set(key+':'+current.id,{...current});
     archives=[{id:current.id,title:title(current),...(current.customTitle?{renamed:true}:{})},...archives];
    }
    if(!choices.some(r=>r.id===next.profileId))next.profileId=choices[0]?.id||'';
    await persist(next,archives);session.active=next;session.archives=archives;session.destination='chat';session.error='';picker?.close();
   }catch(error){session.error=error.message;if(picker)picker.querySelector('[role=status]').textContent=error.message;}
   finally{session.switching=false;session.render?.();}
  }
  function openHistory(){
   const picker=dialog(root,'历史对话');picker.classList.add('mobile-model-options','mobile-chat-archives');
   const heading=picker.firstElementChild,feedback=el('p','',{role:'status'});
   function refresh(){
    picker.replaceChildren(heading);
    if(!session.archives.length)picker.append(el('p','暂无历史对话'));
    for(const entry of session.archives){
     const row=button('',()=>switchChat(entry,picker));row.dataset.archive=entry.id;
     row.append(el('span',entry.title,{'data-user-content':''}));picker.append(row);
    }
    picker.append(feedback);
   }
   function actions(row){
    if(!picker.open||session.busy||session.switching||root.querySelector('.chat-archive-actions[open]'))return;
    const entry=session.archives.find(item=>item.id===row.dataset.archive);if(!entry)return;
    showItemActions(root,entry.title,[
     {label:'修改名称',icon:'edit',run:()=>edit(entry,false)},
     {label:'删除对话',icon:'trash',run:()=>edit(entry,true)}
    ],'chat-archive-actions');
   }
   function edit(entry,deleting){
    const d=dialog(root,deleting?'删除这段对话？':'修改对话名称'),form=el('form'),field=el('input',undefined,{type:'text','aria-label':'对话名称',required:'',maxlength:'80'});
    const bar=el('div',undefined,{class:'trash-confirm-actions'}),cancel=button('取消',()=>d.close()),submit=el('button',deleting?'确认删除':'保存',{type:'submit'}),error=el('p','',{role:'status'});
    if(deleting){
     submit.className='trash-confirm';form.append(el('strong',entry.title,{'data-user-content':''}),el('p','删除后无法恢复这段对话。'));
    }else{field.value=entry.title;form.append(field);}
    bar.append(cancel,submit);form.append(error,bar);d.append(form);
    if(!deleting){field.focus();field.select();}
    form.onsubmit=async event=>{
     event.preventDefault();if(session.busy||session.switching)return;
     const name=field.value.trim();if(!deleting&&!name){error.textContent='请输入对话名称';return;}
     session.switching=true;submit.disabled=cancel.disabled=true;session.render?.();
     try{
      const archives=deleting?session.archives.filter(a=>a.id!==entry.id):session.archives.map(a=>a.id===entry.id?{...a,title:name,renamed:true}:a);
      const removed=deleting?[...session.removedArchives,entry.id]:session.removedArchives;
      await persist(session.active,archives,removed);
      session.archives=archives;session.removedArchives=removed;
      feedback.textContent='';
      if(deleting)await clearRemovedArchives().catch(()=>{feedback.textContent='对话已移除，下次打开时将继续清理记录。';});
      d.close();refresh();
     }catch(e){error.textContent=e.message;}
     finally{session.switching=false;submit.disabled=cancel.disabled=false;session.render?.();}
    };
   }
   const target=t=>t.closest('[data-archive]');
   bindAlbumHold(picker,{target,menu:actions});
   picker.addEventListener('keydown',event=>{
    const row=target(event.target);if(row&&(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10')){event.preventDefault();actions(row);}
   });
   refresh();
  }
  function displayChoice(){const row=choices.find(r=>r.id===session.active.profileId);
   const caption=el('span',row?.name||'选择配置',row?{'data-user-content':''}:{}),model=el('small',session.active.models?.[row?.id]||row?.model||'添加 API 配置',{'data-user-content':''});
   select.innerHTML=mobileShellIcon('sliders');caption.append(model);select.append(caption);select.insertAdjacentHTML('beforeend',mobileShellIcon('down'));}
  async function profiles(){choices=await client.list();profilesReady=true;if(!choices.some(r=>r.id===session.active.profileId))session.active.profileId=choices[0]?.id||'';render();}
  function openProfiles(){const picker=dialog(root,'选择模型配置');picker.classList.add('mobile-model-options');
   for(const config of choices){const item=button('',()=>openModels(config,picker));
    const caption=el('span',config.name,{'data-user-content':''});caption.append(el('small',config.model,{'data-user-content':''}));item.append(caption);item.dataset.profile=config.id;
    item.setAttribute('aria-pressed',String(config.id===session.active.profileId));if(config.id===session.active.profileId)item.insertAdjacentHTML('beforeend',mobileShellIcon('check'));picker.append(item);}
   picker.append(button('添加 API 配置',async()=>{picker.close();await settings({adding:true});await profiles();}));}
  function openModels(config,picker){
   const d=dialog(root,'选择模型');d.classList.add('mobile-model-options','mobile-model-catalog');
   const field=el('input',undefined,{type:'search','aria-label':'搜索或输入模型',placeholder:'搜索或输入模型名称'}),list=el('section'),feedback=el('p','正在读取模型列表…',{role:'status'}),bar=el('div',undefined,{class:'trash-confirm-actions'});
   let selected=session.active.models?.[config.id]||config.model;field.placeholder='搜索模型，或直接输入名称';
   const cancel=button('取消',()=>d.close()),save=button('确认选择',async()=>{
    const name=field.value.trim()||selected;if(!name){feedback.textContent='请选择或输入模型名称';return;}
    session.active.profileId=config.id;session.active.models={...session.active.models,[config.id]:name};render();d.close();picker.close();try{await persist();}catch(e){notify(e.message);}
   });
   save.className='mobile-primary-action';bar.append(cancel,save);d.append(el('p',config.name,{'data-user-content':''}),field,feedback,list,bar);
   let models=[config.model];
   function show(){list.replaceChildren();const q=field.value.trim().toLowerCase();for(const name of models.filter(m=>!q||m.toLowerCase().includes(q)).slice(0,200)){const row=button(name,()=>{selected=name;field.value='';show();});row.className='mobile-catalog-row';row.setAttribute('aria-pressed',String(name===selected));list.append(row);}}
   field.oninput=show;show();
   client.models(config.id).then(rows=>{models=[...new Set([config.model,...rows])];if(d.open){feedback.textContent=rows.length?'点击模型或直接输入名称':'未返回模型列表，可直接输入模型名称';show();}}).catch(e=>{if(d.open)feedback.textContent='读取失败：'+e.message+'。可直接输入模型名称。';});
  }
  input.oninput=()=>{session.active.draft=input.value;send.disabled=!profilesReady||!session.active.profileId||!input.value.trim();persist().catch(e=>{session.error=e.message;session.render?.();});};
  function previousReply(active){
   for(let i=active.messages.length-1;i>=0;i--)if(active.messages[i].role==='assistant'&&active.writeSources?.[i]===undefined)return i;
   return -1;
  }
  async function finishWrite(active,target){
   const {source,mode,revision}=active.pendingWrite,operationId=writeId(active,source);
   target??=await chatWriter.preview(context,operationId);
   if(target.written)return;
   if(target.revision!==revision)throw Object.assign(Error('笔记本已变化，请重新预览后写入。'),{code:'WORKSPACE_STATE_CONFLICT'});
   const chapters=planChatDocuments(replyParts(active,source),{mode,document:target.document,names:target.names});
   await chatWriter.save(context,{operationId,expectedRevision:revision,appendFirst:mode!=='new',replaceFirst:mode==='replace'||mode==='replace-new',chapters},{pinned:true});
  }
  function writeFailure(active,index,error){
   active.writeErrors={...active.writeErrors,[index]:error.code==='WORKSPACE_STATE_CONFLICT'?'笔记本已变化，请重新预览后写入。':error.message};
  }
  const destinations=[['chat','仅对话'],['replace','写入当前文档'],['new','新建文档并写入'],['whole','追加到当前文档'],['replace-new','写入当前并新建写入']];
  function openDestination(){
   const d=dialog(root,'回复去向');d.classList.add('mobile-destination-dialog');const list=el('div',undefined,{class:'mobile-destination-list'}),bar=el('div',undefined,{class:'trash-confirm-actions'});let selected=session.destination||'chat';
   function draw(){list.replaceChildren();for(const [id,label] of destinations){const row=button('',()=>{selected=id;draw();});row.className='mobile-destination-row';row.dataset.destination=id;row.setAttribute('aria-pressed',String(selected===id));row.append(el('span',label));if(selected===id)row.insertAdjacentHTML('beforeend',mobileShellIcon('check'));list.append(row);}}
   const cancel=button('取消',()=>d.close()),confirm=button('确认',()=>{session.destination=selected;d.close();render();});confirm.className='mobile-primary-action';bar.append(cancel,confirm);d.append(el('p','写入当前文档会替换正文，并保留历史版本。'),list,bar);draw();
  }
  async function sendNow(mode){
   if(session.busy||session.switching)return;
   const active=session.active,previous=active.messages,prompt=active.draft.trim(),index=previous.length+1;
   const previousIndex=previousReply(active);
   const reuse=mode!=='chat'&&previousIndex>=0&&usesPreviousReply(prompt),source=reuse?previousIndex:index,op=writeId(active,source);
   session.busy=true;session.error='';active.pending=true;active.messages=[...previous,{role:'user',content:prompt}];render();let submitted=false;
   try{
    let target=null,targetError;
    if(mode!=='chat')try{if(!chatWriter)throw Error('当前没有可写入的笔记本');target=await chatWriter.preview(context,op);if(mode!=='new'&&!target.canAppend&&!target.written)throw Error('当前文档不可写，请先保存草稿或解除锁定');}catch(error){target=null;targetError=error;}
    await persist();submitted=true;
    let result;
    if(reuse&&target){
     const parts=replyParts(active,source);
     if(!parts.length&&!target.written)throw Error('上一条回复没有已确认的正式内容');
     result={content:previous[source].content,parts};
    }
    else{
     const messages=active.messages.filter((m,i)=>active.writeSources?.[i]===undefined&&!(m.role==='user'&&active.writeSources?.[i+1]!==undefined));
     result=await client.chat(active.profileId,messages,{forDocuments:mode!=='chat',classifyReply:mode!=='chat',model:active.models?.[active.profileId]});
     if(typeof result==='string')result={content:result,parts:null,allowSelection:true};
    }
    active.messages=[...active.messages,{role:'assistant',content:reuse&&target?'使用上一条回复':result.content}];active.draft='';active.pending=false;
    if(reuse&&target)active.writeSources={...active.writeSources,[index]:source};
    else if(!result.allowSelection){
     // Only ranges in the final-content protocol can authorize a later write.
     // Older, unclassified transcripts remain available for explicit selection.
     let start=0;
     active.finalDocumentRanges={...active.finalDocumentRanges,[index]:(result.parts||[]).map(p=>{
      const at=start,end=at+p.markdown.length;start=end+2;return {start:at,end,title:p.title};
     })};
    }
    if(targetError)writeFailure(active,index,targetError);
    if(target&&result.parts&&!target.written){
     active.pendingWrite={source,index,mode,revision:target.revision};
     await persist();
     await finishWrite(active,target);
    }else if(target&&result.parts===null){
     active.writeErrors={...active.writeErrors,[index]:'未识别到可写入的正式内容，回复已保留在对话中。'};
    }
   }catch(error){
    if(active.messages.length===index+1){
     writeFailure(active,index,error);
    }else{session.error=error.message;active.messages=previous;if(!submitted&&mode==='chat')session.error='发送前保存失败，消息未发送。'+error.message;}
   }
   finally{delete active.pendingWrite;active.pending=false;try{await persist();}catch(error){session.error='对话保存失败，请复制保留当前结果。'+error.message;}session.busy=false;session.render?.();}
  }
  if(chatWriter&&session.active.pendingWrite&&!session.busy){
   const active=session.active;session.busy=true;
   try{await finishWrite(active);}catch(error){writeFailure(active,active.pendingWrite.index,error);}
   finally{delete active.pendingWrite;session.busy=false;try{await persist();}catch(error){session.error=error.message;}session.render?.();}
  }
  render();await profiles();
 }
 return {settings,mountChat};
}
