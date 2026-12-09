import {checkpoint,assertVersion} from '../core/src/history.mjs';
import {sha256HexSync,stableVersionJson} from '../core/legacy/version-integrity.js';
import {renderMarkdown} from './rich-text.mjs';
import {isFormalPassage} from './chat-chapters.mjs';
import {validateMediaReceipt,MAX_IMPORT_FILES,MAX_TEXT_BYTES} from './media-contract.mjs';
import {syncDocumentContent} from '../core/src/sync-notebook-merge.mjs';
import {CLOUD_NOTEBOOK_LIMIT} from '../core/src/notebook-snapshot.mjs';
import {notebookMediaReferences} from '../core/src/notebook-media-paths.mjs';

const fail=(message,code='INVALID_DOCUMENT')=>Object.assign(new Error(message),{code});
const clone=structuredClone;
const validId=value=>typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(value)&&!['constructor','prototype','__proto__'].includes(value);
const id=value=>{if(!validId(value))throw fail('无效笔记本、文档或操作身份');return value;};
const text=value=>{if(typeof value!=='string'||value.length>2000000)throw fail('文档正文无效或超过当前移动端安全上限');return value;};
const title=value=>{if(typeof value!=='string'||!value.trim()||value.length>200)throw fail('标题不能为空且不超过200字');return value.trim();};
const hash=value=>sha256HexSync(stableVersionJson(value));
const plainHtml=renderMarkdown;
const recycleRetentionMs=30*24*60*60*1000;

export function createMobileDocumentStore({storage}={}){
 if(!storage||!['read','compareAndSwap','list'].every(k=>typeof storage[k]==='function'))throw fail('需要原生事务存储，不允许降级到浏览器缓存','NATIVE_STORAGE_REQUIRED');
 const queues=new Map();
 const serial=(key,fn)=>{const next=(queues.get(key)||Promise.resolve()).catch(()=>{}).then(fn);queues.set(key,next);next.finally(()=>{if(queues.get(key)===next)queues.delete(key);}).catch(()=>{});return next;};
 async function load(key){
  id(key);const row=await storage.read(key);if(!Number.isSafeInteger(row?.revision)||row.revision<0)throw fail('存储版本无效','STORAGE_INVALID');
  if(row.value===null)return {revision:row.revision,state:null};
  let state;try{state=JSON.parse(row.value);}catch{throw fail('笔记本数据损坏；未覆盖原数据','STORAGE_INVALID');}
  if(state.schemaVersion!==1||state.notebook?.id!==key||!state.documents||!state.histories)throw fail('笔记本结构不兼容；未覆盖原数据','STORAGE_INVALID');
  return {revision:row.revision,state};
 }
 async function persist(key,current){
  const value=JSON.stringify(current.state);if(new TextEncoder().encode(value).byteLength>CLOUD_NOTEBOOK_LIMIT)throw fail('完整笔记本超过64MiB安全上限，未删除正文或历史','STORAGE_LIMIT');
  const saved=await storage.compareAndSwap(key,current.revision,value);
  if(saved.revision!==current.revision+1||saved.value!==value)throw fail('事务提交回读不一致，请重新读取，不要重复提交','STORAGE_RECEIPT_INVALID');
  return {revision:saved.revision,state:clone(current.state)};
 }
 const document=(state,documentId,{allowCanvas=false}={})=>{
  id(documentId);const doc=state.documents[documentId];if(!doc||doc.canvas&&!allowCanvas)throw fail('请使用对应的文档或白板编辑入口');
  if(doc.locked||doc.coreLocked||doc.readOnly||doc.deleted||state.lockedDocuments?.includes(documentId))throw fail('文档已锁定、只读或在回收站','DOCUMENT_LOCKED');return doc;
 };
 async function mutate(key,request,kind,action){return serial(id(key),async()=>{
  id(request.operationId);const current=await load(key);if(!current.state)throw fail('笔记本不存在');
  if(current.state.notebook.deleted&&kind!=='restore-notebook')throw fail('笔记本已在回收站，请先恢复');
  const {expectedRevision,operationId,...payload}=request,requestHash=hash({kind,...payload});
  const prior=current.state.coreTextOperations?.[operationId];
  if(prior){if(prior.requestHash!==requestHash)throw fail('操作身份已用于其他内容','OPERATION_CONFLICT');return {...current,replayed:true,historyReceipt:prior.historyReceipt};}
  if(current.revision!==expectedRevision)throw fail('资料已变化，保留当前输入并重新核对','WORKSPACE_STATE_CONFLICT');
  const before=clone(current.state.documents),receipt=action(current.state),stamp=new Date().toISOString();current.state.coreDocumentTimes??={};for(const [docId,doc]of Object.entries(current.state.documents))if(syncDocumentContent(before[docId])!==syncDocumentContent(doc))current.state.coreDocumentTimes[docId]={createdAt:current.state.coreDocumentTimes[docId]?.createdAt||stamp,modifiedAt:stamp};
  (current.state.coreTextOperations??={})[operationId]={requestHash,documentId:payload.documentId,createdAt:new Date().toISOString(),historyReceipt:receipt||null};
  return {...await persist(key,current),historyReceipt:receipt};
 });}
 return {
  load,
  async list({includeDeleted=false}={}){const keys=await storage.list(),notebooks=[];for(const key of keys){const row=await load(key);if(row.state&&!row.state.notebook.purgedAt&&(includeDeleted||!row.state.notebook.deleted))notebooks.push({...row.state.notebook,revision:row.revision});}return notebooks;},
  async purgeExpiredRecycle({now=Date.now()}={}){
   if(!Number.isFinite(now))throw fail('清理时间无效');
   let purged=0,updated=0;
   for(const key of await storage.list())await serial(id(key),async()=>{
    const current=await load(key);if(!current.state)return;
    const state=current.state,stamp=new Date(now).toISOString();let changed=false;
    const expired=item=>{if(!item.deleted||item.purgedAt)return false;const time=Date.parse(item.deletedAt);if(!Number.isFinite(time)){item.deletedAt=stamp;changed=true;return false;}return time<=now-recycleRetentionMs;};
    if(expired(state.notebook)){
     current.state={schemaVersion:1,notebook:{id:key,title:state.notebook.title,deleted:true,deletedAt:state.notebook.deletedAt,purgedAt:stamp},documents:{},histories:{},coreFolders:[],coreTextOperations:{},coreRestoreLog:[],mobileDrafts:{}};changed=true;purged++;
    }else if(!state.notebook.deleted){
     for(const [docId,doc]of Object.entries(state.documents))if(expired(doc)){
      state.documents[docId]={id:docId,title:doc.title,markdown:'',deleted:true,deletedAt:doc.deletedAt,purgedAt:stamp};delete state.histories[docId];if(state.mobileDrafts)delete state.mobileDrafts[docId];
      if(state.coreRestoreLog)state.coreRestoreLog=state.coreRestoreLog.filter(entry=>entry.documentId!==docId);
      if(state.coreSyncDraftHistory)state.coreSyncDraftHistory=state.coreSyncDraftHistory.filter(entry=>entry.documentId!==docId);
      if(state.coreSyncRetainedAt)delete state.coreSyncRetainedAt[docId];
      changed=true;purged++;
     }
     if(changed&&state.coreSyncMediaPaths){const paths=new Set(notebookMediaReferences(state).paths);state.coreSyncMediaPaths=Object.fromEntries(Object.entries(state.coreSyncMediaPaths).filter(([path])=>paths.has(path)));}
    }
    if(changed){await persist(key,current);updated++;}
   });
   return {purged,updated};
  },
  renameNotebook:(key,request)=>mutate(key,request,'rename-notebook',state=>{state.notebook.title=title(request.title);}),
  trashNotebook:(key,request)=>mutate(key,request,'trash-notebook',state=>{
   if(request.confirmed!==true)throw fail('删除笔记本需要确认','CONFIRMATION_REQUIRED');
   if(Object.keys(state.mobileDrafts||{}).length||Object.values(state.documents).some(d=>!d.deleted&&(d.locked||d.coreLocked||d.readOnly)))throw fail('请先保存草稿并解除文档锁定，再删除笔记本');
   state.notebook.deleted=true;state.notebook.deletedAt=new Date().toISOString();
  }),
  restoreNotebook:(key,request)=>mutate(key,request,'restore-notebook',state=>{if(state.notebook.purgedAt)throw fail('笔记本已过期清理');delete state.notebook.deleted;delete state.notebook.deletedAt;}),
  createNotebook:({id:key,title:name})=>serial(id(key),async()=>{
   const current=await load(key);if(current.state)throw fail('笔记本已存在','WORKSPACE_STATE_CONFLICT');
   current.state={schemaVersion:1,notebook:{id:key,title:title(name)},documents:{},histories:{},coreFolders:[],coreTextOperations:{},coreRestoreLog:[],mobileDrafts:{}};
   return persist(key,current);
  }),
  createDocument:(key,request)=>mutate(key,request,'create',state=>{
   id(request.documentId);if(state.documents[request.documentId])throw fail('文档已经存在');
   const markdown=text(request.markdown??'');state.documents[request.documentId]={id:request.documentId,title:title(request.title),documentKind:'markdown',markdown,html:plainHtml(markdown)};
   // Desktop user-created documents do not implicitly create history.
  }),
  writeChatChapters:(key,request)=>mutate(key,request,'write-chat-chapters',state=>{
   const {documentId,appendFirst,chapters,operationId,replaceFirst=false}=request;
   if(typeof appendFirst!=='boolean'||!Array.isArray(chapters)||!chapters.length)throw fail('没有可写入的章节');
   if(typeof replaceFirst!=='boolean'||replaceFirst&&!appendFirst)throw fail('写入方式无效');
   const anchor=documentId?state.documents[id(documentId)]:null;
   if(documentId&&(!anchor||anchor.deleted))throw fail('原文档已移动到回收站或不存在');
   if(appendFirst){
    document(state,documentId);
    if(state.mobileDrafts?.[documentId])throw fail('请先保存当前文档的草稿');
   }
   const documentIds=[];
   for(const [index,chapter] of chapters.entries()){
    const body=text(chapter.markdown);
    if(!body.trim())throw fail('章节正文不能为空');
    if(!isFormalPassage(body))throw fail('未识别到可写入的正式内容');
    const append=appendFirst&&index===0;
    const targetId=append?documentId:'note-'+hash([operationId,index]).slice(0,32);
    if(append){
     const previous=text(anchor.markdown);
     checkpoint(state,targetId,{reason:replaceFirst?'对话写入前':'对话追加前'});
     const oldHtml=anchor.html||anchor.coreRichText?.html;
     anchor.markdown=replaceFirst?body:text(previous+(previous?'\n\n':'')+body);
     anchor.html=replaceFirst?plainHtml(body):oldHtml&&oldHtml!==plainHtml(previous)?oldHtml+plainHtml(body):plainHtml(anchor.markdown);
     delete anchor.coreRichText;
    }else{
     if(state.documents[targetId])throw fail('章节文档身份已存在','OPERATION_CONFLICT');
     const name=title(chapter.title);
     const doc={id:targetId,title:name,moduleId:'library',documentKind:'markdown',markdown:body,html:plainHtml(body)};
     for(const field of ['coreFolderId','customFolderId','customFolderPath'])if(anchor&&Object.hasOwn(anchor,field))doc[field]=anchor[field];
     state.documents[targetId]=doc;
     state.moduleItems??={};
     (state.moduleItems.library??=[]).push([targetId,name]);
    }
    checkpoint(state,targetId,{reason:append?'对话追加正文':'从对话新建章节'});
    documentIds.push(targetId);
   }
   return {documentIds};
  }),
  createWhiteboard:(key,request)=>mutate(key,request,'create-whiteboard',state=>{
   id(request.documentId);if(state.documents[request.documentId])throw fail('白板已经存在');
   state.documents[request.documentId]={id:request.documentId,title:title(request.title),documentKind:'whiteboard',markdown:'',html:'',canvas:{nodes:[],edges:[],viewport:{x:0,y:0,zoom:1}}};
  }),
  appendWhiteboardImports:(key,request)=>mutate(key,request,'whiteboard-import',state=>{
   const doc=document(state,request.documentId,{allowCanvas:true});if(!doc.canvas||!Array.isArray(doc.canvas.nodes))throw fail('目标不是可导入的白板');
   if(!Array.isArray(request.items)||!request.items.length||request.items.length>MAX_IMPORT_FILES)throw fail('单次请选择1至20个文件');
   const existing=new Set(doc.canvas.nodes.map(n=>n.id)),items=request.items.map(item=>{
    id(item.id);if(existing.has(item.id))throw fail('导入卡片身份重复');existing.add(item.id);
    if(item.type==='text'){text(item.text);if(new TextEncoder().encode(item.text).length>MAX_TEXT_BYTES)throw fail('文本文件超过2MiB');return {id:item.id,type:'text',name:title(item.name),text:item.text};}
    const media=validateMediaReceipt(item.media);return {id:item.id,type:'file',kind:media.kind,name:media.name,localMedia:media,mimeType:media.mime,size:media.bytes};
   });
   checkpoint(state,request.documentId,{source:'user',operationType:'snapshot',reason:'手机导入素材前'});
   const start=doc.canvas.nodes.length;doc.canvas.nodes.push(...items.map((item,i)=>({...item,x:((start+i)%3)*340,y:Math.floor((start+i)/3)*260,width:300,height:220})));
   return checkpoint(state,request.documentId,{source:'user',operationType:'snapshot',reason:'手机导入素材'});
  }),
  renameDocument:(key,request)=>mutate(key,request,'rename-document',state=>{
   const doc=document(state,request.documentId,{allowCanvas:true});
   checkpoint(state,request.documentId,{source:'user',operationType:'snapshot',reason:'修改名称前'});
   doc.title=title(request.title);
   return checkpoint(state,request.documentId,{source:'user',operationType:'snapshot',reason:'修改名称'});
  }),
  changeWhiteboardCard:(key,request)=>mutate(key,request,'whiteboard-card',state=>{
   const {documentId,nodeId,action,targetId}=request;
   const source=document(state,documentId,{allowCanvas:true}),canvas=source.canvas;
   const index=canvas?.nodes.findIndex(node=>node.id===id(nodeId))??-1;
   if(index<0)throw fail('卡片已不存在');
   const node=canvas.nodes[index],snap=(docId,reason)=>checkpoint(state,docId,{source:'user',operationType:'snapshot',reason});
   snap(documentId,'调整卡片前');
   if(action==='rename')node.name=title(request.name);
   else if(action==='reorder'){
    const dest=canvas.nodes.findIndex(n=>n.id===id(targetId));
    if(dest<0)throw fail('目标位置已变化');
    const slots=canvas.nodes.map(({x,y})=>({x,y}));
    canvas.nodes.splice(index,1);canvas.nodes.splice(dest,0,node);
    for(let i=Math.min(index,dest);i<=Math.max(index,dest);i++)Object.assign(canvas.nodes[i],slots[i]);
   }else if(action==='move'||action==='delete'){
    if(action==='delete'&&request.confirmed!==true)throw fail('删除卡片需要确认');
    const assets=(canvas.assets||[]).filter(a=>a.sourceNodeId===nodeId);
    if(action==='move'){
     const dest=document(state,targetId,{allowCanvas:true}).canvas;
     if(!dest||dest===canvas||dest.nodes.some(n=>n.id===nodeId)||assets.some(a=>dest.assets?.some(b=>b.id===a.id)))throw fail('请选择其他兼容白板，目标卡片或素材身份不得重复');
     snap(targetId,'移入卡片前');
     const last=dest.nodes.at(-1);
     dest.nodes.push({...node,x:last?(Number(last.x)||0)+(Number(last.width)||300)+40:0,y:Number(last?.y)||0});
     if(assets.length)(dest.assets??=[]).push(...assets);
     for(const a of assets)for(const field of ['coreAssetTrash','coreAssetCatalogRemoved']){
      if(canvas[field]?.[a.id])(dest[field]??={})[a.id]=canvas[field][a.id];
     }
     const draft=canvas.coreGenerationDrafts?.[nodeId]??source.coreLegacyGenerationDrafts?.[nodeId];
     if(draft)(dest.coreGenerationDrafts??={})[nodeId]=draft;
     snap(targetId,'已移入卡片');
    }
    canvas.nodes.splice(index,1);canvas.edges=canvas.edges.filter(e=>e.fromNode!==nodeId&&e.toNode!==nodeId);
    if(assets.length)canvas.assets=canvas.assets.filter(a=>a.sourceNodeId!==nodeId);
    for(const a of assets)for(const field of ['coreAssetTrash','coreAssetCatalogRemoved'])if(canvas[field])delete canvas[field][a.id];
    if(canvas.coreGenerationDrafts)delete canvas.coreGenerationDrafts[nodeId];
    if(source.coreLegacyGenerationDrafts)delete source.coreLegacyGenerationDrafts[nodeId];
   }else throw fail('未知卡片操作');
   return snap(documentId,'已调整白板卡片');
  }),
  saveWhiteboardText:(key,request)=>mutate(key,request,'whiteboard-text',state=>{
   const doc=document(state,request.documentId,{allowCanvas:true});
   if(!doc.canvas||!Array.isArray(doc.canvas.nodes))throw fail('目标不是兼容的白板');
   const node=doc.canvas.nodes.find(n=>n.id===id(request.nodeId));
   if(!node||node.type!=='text')throw fail('仅可编辑白板文本卡片');
   checkpoint(state,request.documentId,{source:'user',operationType:'snapshot',reason:'手机修改文本卡片前'});
   node.text=text(request.text);
   return checkpoint(state,request.documentId,{source:'user',operationType:'snapshot',reason:'手机文本卡片保存'});
  }),
  trashDocument:(key,request)=>mutate(key,request,'trash-document',state=>{
   const doc=document(state,request.documentId,{allowCanvas:true});if(request.confirmed!==true)throw fail('移入回收站需要确认','CONFIRMATION_REQUIRED');
   checkpoint(state,request.documentId,{source:'user',operationType:'snapshot',reason:'移入回收站前'});doc.deleted=true;doc.deletedAt=new Date().toISOString();
  }),
  restoreDocument:(key,request)=>mutate(key,request,'restore-document',state=>{
   const doc=state.documents[id(request.documentId)];if(!doc?.deleted||doc.purgedAt)throw fail('文件未在回收站或已过期清理');
   delete doc.deleted;delete doc.deletedAt;
  }),
  checkpointForSync:(key,request)=>serial(id(key),async()=>{
   const current=await load(key);if(!current.state)throw fail('笔记本不存在');if(current.revision!==request.expectedRevision)throw fail('资料已变化，先保存当前内容再同步','WORKSPACE_STATE_CONFLICT');
   const receipts={};for(const [documentId,doc]of Object.entries(current.state.documents)){if(doc.deleted)continue;receipts[documentId]=checkpoint(current.state,documentId,{source:'sync',operationType:'snapshot',reason:request.direction==='download'?'云端下载前本机版本':'云端上传前版本'});}
   return Object.values(receipts).some(r=>r.created)?persist(key,current):current;
  }),
  setDocumentFlag:(key,request)=>mutate(key,request,'document-flag',state=>{
   id(request.documentId);const doc=state.documents[request.documentId];
   if(!doc||doc.deleted)throw fail('文档不存在或已在回收站');
   if(!['favorite','locked'].includes(request.field)||typeof request.value!=='boolean')throw fail('无效文档标记');
   if(request.field==='favorite'){
    const token='document:'+request.documentId;
    state.coreFavorites=(state.coreFavorites||[]).filter(value=>value!==token);
    if(request.value)state.coreFavorites.push(token);
   }else{
    // A local user lock can be lifted; upstream/read-only locks cannot.
    if(doc.readOnly||doc.coreLocked)throw fail('文档受外部只读保护，不能在此解除','DOCUMENT_LOCKED');
    doc.locked=request.value;
   }
   // Metadata only: never checkpoint, discard a draft or rewrite document text.
  }),
  saveDocument:(key,request)=>mutate(key,request,'save',state=>{
   const doc=document(state,request.documentId),markdown=text(request.markdown);
   doc.markdown=markdown;doc.html=plainHtml(markdown);
   const receipt=checkpoint(state,request.documentId,{source:'user',operationType:'snapshot',reason:'手动保存历史版本'});
   const draft=state.mobileDrafts?.[request.documentId];if(draft&&Number.isSafeInteger(request.draftRevision)&&draft.draftRevision<=request.draftRevision)delete state.mobileDrafts[request.documentId];
   return receipt;
  }),
  saveDraft:(key,request)=>serial(id(key),async()=>{
   const current=await load(key);if(!current.state)throw fail('笔记本不存在');document(current.state,request.documentId);text(request.markdown);
   if(!Number.isSafeInteger(request.draftRevision)||request.draftRevision<0)throw fail('草稿版本无效');
   const prior=current.state.mobileDrafts?.[request.documentId];
   if(prior&&prior.draftRevision>=request.draftRevision){if(prior.draftRevision===request.draftRevision&&prior.markdown!==request.markdown)throw fail('同版本草稿内容冲突','WORKSPACE_STATE_CONFLICT');return current;}
   if(request.baseRevision!==current.revision)throw fail('草稿基线已变化，保留当前输入','WORKSPACE_STATE_CONFLICT');
   (current.state.mobileDrafts??={})[request.documentId]={markdown:request.markdown,draftRevision:request.draftRevision,baseRevision:request.baseRevision,updatedAt:new Date().toISOString()};
   return persist(key,current);
  }),
  deleteVersion:(key,request)=>mutate(key,request,'delete-version',state=>{
   document(state,request.documentId,{allowCanvas:true});id(request.versionId);
   if(request.confirmed!==true)throw fail('删除历史版本需要确认','CONFIRMATION_REQUIRED');
   const versions=state.histories[request.documentId]||[],index=versions.findIndex(v=>v.id===request.versionId);
   if(index<0)throw fail('历史版本不存在','VERSION_NOT_FOUND');
   versions.splice(index,1);
  }),
  restoreVersion:(key,request)=>mutate(key,request,'restore',state=>{
   const previous=document(state,request.documentId,{allowCanvas:true}),version=state.histories[request.documentId]?.find(v=>v.id===request.versionId);
   if(!version?.document)throw fail('历史版本不存在');assertVersion(version);
   const restored=clone(version.document);if(restored.id&&restored.id!==request.documentId||!!restored.canvas!==!!previous.canvas)throw fail('历史版本与目标文档不匹配');
   checkpoint(state,request.documentId,{source:'user',operationType:'snapshot',reason:'恢复历史前的当前版本'});
   // Match the desktop restore rule: retain current location/title, and keep
   // the displaced complete document in the restoration log.
   state.documents[request.documentId]={...restored,title:previous.title,moduleId:previous.moduleId,contentRef:previous.contentRef,sourcePath:previous.sourcePath};
   for(const field of ['coreFolderId','customFolderId','customFolderPath']){if(Object.hasOwn(previous,field))state.documents[request.documentId][field]=previous[field];else delete state.documents[request.documentId][field];}
   (state.coreRestoreLog??=[]).push({id:crypto.randomUUID(),documentId:request.documentId,versionId:request.versionId,document:clone(previous),createdAt:new Date().toISOString()});
  })
 };
}
