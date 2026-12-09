import {renderMarkdown,editorMarkdown,editRichText,bindRichText} from '../../../packages/mobile/rich-text.mjs';
import {mobileEditorTools,editorIcon} from '../../../packages/mobile/editor-icons.mjs';
import {mountServicePanels} from './service-panels.js';
import {createNativeShell} from './native-shell.js';
import {mountWhiteboardAlbum} from './whiteboard-album.js';
import {mountInterfaceLanguage} from './interface-language.js';
import {createCustomApiPanels} from './custom-api-panel.js';
import {bindAlbumHold,showItemActions} from './album-hold.js';
import {hydrateDocumentMedia} from './document-media.js';
const element=(tag,text,attrs={})=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;for(const [key,value] of Object.entries(attrs))e.setAttribute(key,value);return e;};
const uid=prefix=>prefix+'-'+crypto.randomUUID();
const closeDialog=dialog=>{dialog.close();dialog.remove();};
export async function mountFoundation(root,{documents,account,nutstore,marketplace,cloud,media,metadata,customApi,systemAppearance}={}){
 root.stopAutoSync?.();root.stopRecycleCleanup?.();root.interfaceLanguage?.destroy();const language=await mountInterfaceLanguage(root,metadata);root.interfaceLanguage=language;let appearance=await metadata?.get('mobile-appearance')||'跟随系统';
 let notebooks=await documents.list(),notebookId=notebooks[0]?.id||'',current=notebookId?await documents.load(notebookId):null,documentId='',editing=false,pending=Promise.resolve(),failedDraft=false;
 let changing=false;
 const trail=[];
 function remember(){const last=trail.at(-1);if(!last||last.book!==notebookId||last.doc!==documentId)trail.push({book:notebookId,doc:documentId});}
 function selectDoc(id){if(editing||uploading||changing){notify('请先完成当前编辑');return false;}if(!current?.state.documents[id]||current.state.documents[id].deleted)return false;if(documentId!==id)remember();documentId=id;renderDocument();fillTree();shell.closePanel();return true;}
 function backInWorkspace(){
  if(changing||uploading)return true;
  if(editing){if(!mode.disabled)mode.click();return true;}
  if(!trail.length&&!documentId)return false;
  safe(async()=>{changing=true;try{
   while(trail.length){const prev=trail.pop();if(!prev.book||!notebooks.some(n=>n.id===prev.book))continue;
    const restored=prev.book===notebookId?current:await documents.load(prev.book);
    if(!restored?.state||restored.state.notebook.deleted||(prev.doc&&(!restored.state.documents[prev.doc]||restored.state.documents[prev.doc].deleted)))continue;
    notebookId=prev.book;current=restored;documentId=prev.doc;fillNotebooks();fillTree();renderDocument();return;
   }
   documentId='';fillTree();renderDocument();
  }finally{changing=false;}});return true;
 }
 let textarea,notice,tree,content,select,mode,noticeTimer,uploading=false;let draftRevision=0,favoritesOnly=false;const expandedFolders=new Set();
 const visibleDocuments=()=>Object.entries(current?.state.documents||{}).map(([id,doc])=>({...doc,id})).filter(d=>!d.deleted);
 const notify=text=>{clearTimeout(noticeTimer);notice.hidePopover?.();notice.textContent=text;if(!text)return;notice.showPopover?.();noticeTimer=setTimeout(()=>{notice.textContent='';if(notice.isConnected)notice.hidePopover?.();},2000);};
 const isFavorite=id=>(current?.state.coreFavorites||[]).includes('document:'+id);
 const chatWriter={
  files(context,op){
   if(context!==JSON.stringify([notebookId,documentId||null]))return null;
   const receipt=current?.state.coreTextOperations?.[op]?.historyReceipt;
   return receipt?.documentIds?.map(id=>{
    const doc=current.state.documents[id];return {id,title:doc?.title||'文件已删除',available:!!doc&&!doc.deleted};
   })??null;
  },
  async openFile(context,id){
   checkWriteContext(context);
   const snapshot=await documents.load(notebookId);
   checkWriteContext(context);
   if(!snapshot.state||snapshot.state.notebook.deleted||!snapshot.state.documents[id]||snapshot.state.documents[id].deleted)throw Error('原文档已移动到回收站或不存在');
   current=snapshot;selectDoc(id);
  },
  async preview(context,operationId){
   checkWriteContext(context);
   const snapshot=await documents.load(notebookId);
   checkWriteContext(context);
   if(!snapshot.state||snapshot.state.notebook.deleted)throw Error('请先打开笔记本');
   const target=snapshot.state.documents[documentId];
   if(documentId&&(!target||target.deleted))throw Error('原文档已移动到回收站或不存在');
   const locked=target&&(target.locked||target.coreLocked||target.readOnly||snapshot.state.lockedDocuments?.includes(documentId));
   return {revision:snapshot.revision,document:target,canAppend:typeof target?.markdown==='string'&&!target.canvas&&!locked&&!snapshot.state.mobileDrafts?.[documentId],
    names:Object.values(snapshot.state.documents).filter(d=>!d.deleted&&['coreFolderId','customFolderId','customFolderPath'].every(k=>(d[k]||'')===(target?.[k]||''))).map(d=>d.title),
    written:!!snapshot.state.coreTextOperations?.[operationId]};
  },
  async save(context,request,{pinned=false}={}){
   const [book,doc]=JSON.parse(context);
   if(!pinned)checkWriteContext(context);
   const inView=book===notebookId;
   if(inView&&(editing||failedDraft||changing||uploading))throw Error('请先完成当前编辑');
   if(inView)changing=true;
   try{
    const saved=await documents.writeChatChapters(book,{...request,documentId:doc});
    if(book===notebookId&&!editing&&(!current||current.revision<=saved.revision)){
     current=saved;fillTree();renderDocument();
    }
   }finally{if(inView)changing=false;}
  }
 };
 function checkWriteContext(context){
  if(!notebookId)throw Error('请先打开笔记本');
  if(context!==JSON.stringify([notebookId,documentId||null]))throw Error('已切换文档，请重新打开对话');
  if(editing||failedDraft||changing||uploading)throw Error('请先完成当前编辑');
 }
 const apiPanels=customApi?createCustomApiPanels({root,client:customApi,metadata,notify,chatWriter}):null;
 const shell=createNativeShell(root,{
  language,appearance:()=>appearance,setAppearance:async value=>{await metadata?.set('mobile-appearance',value);appearance=value;await systemAppearance?.(value);},
  notebooks:()=>notebooks,renameNotebook:id=>manageNotebook(id,'rename'),deleteNotebook:id=>manageNotebook(id,'delete'),recycleNotebooks,
  customApiSettings:()=>apiPanels?.settings(),...(apiPanels?{mountChat:(body,context)=>apiPanels.mountChat(body,context).catch(showError)}:{}),
  edit:()=>{},notify,history:()=>{if(!current?.state.documents[documentId]){notify('请先打开文档');return;}if(editing){notify('请先保存当前编辑');return;}showHistory();},
  newNotebook:()=>newItem('notebook'),newDocument:()=>newItem('document'),documents:visibleDocuments,
  newWhiteboard:()=>newItem('whiteboard'),trashDocument:onDone=>trashDocument(onDone),
  shareDocument:()=>safe(async()=>{
   const doc=current?.state.documents[documentId];if(!doc)return;
   if(doc.canvas){
    await exportFile({action:'share',name:doc.title+'.canvas',text:JSON.stringify(doc.canvas,null,2)});
   }else await exportFile({action:'share',name:doc.title+'.md',text:editing?editorMarkdown(textarea):doc.markdown||''});
  }),
  filterFavorites:value=>{favoritesOnly=value;fillTree();},
  setDocumentFlag:(field,value)=>safe(async()=>{
   if(!documentId)throw Error('请先打开文档');
   const saveBeforeLock=field==='locked'&&value&&editing,editor=textarea,wasEditable=editor?.contentEditable;
   if(editing)editor.contentEditable='false';
   try{
    await pending;if(failedDraft)throw Error('草稿保存发生冲突，输入仍在；请先保留并核对当前编辑。');
    if(saveBeforeLock){current=await documents.saveDocument(notebookId,{documentId,markdown:editorMarkdown(editor),expectedRevision:current.revision,operationId:uid('save'),draftRevision});editing=false;renderDocument();}
    current=await documents.setDocumentFlag(notebookId,{documentId,field,value,expectedRevision:current.revision,operationId:uid('flag')});fillTree();
    if(editing)updateShell();else renderDocument();
    notify(field==='favorite'?(value?'已收藏':'已取消收藏'):(value?(saveBeforeLock?'已保存并锁定文档':'已锁定文档'):'已解除锁定'));
   }finally{if(editor?.isConnected&&wasEditable!==undefined)editor.contentEditable=wasEditable;}
  }),
  selectDocument:selectDoc,backInWorkspace,renameDocument:(id,onDone)=>renameDocument(id,onDone),
  closeDocument:(id=documentId)=>{const doc=current?.state.documents[id];if(doc?.locked||doc?.coreLocked||doc?.readOnly){notify('文档已锁定，请先解除锁定后再关闭。');return false;}if(id===documentId){if(editing){notify('请先保存当前编辑');return false;}documentId='';renderDocument();}return true;},
  accountStatus:()=>account?.status(),
  service:name=>{const button=[...root.querySelectorAll('.service-tools button')].find(b=>b.dataset.service===name);if(!button)return false;button.click();return true;}
 });
 ({content,notice,tree,select,mode}=shell);const addBook=shell.addBook;
 bindAlbumHold(tree,{target:t=>t.closest('[data-document]'),menu:openDocumentActions});
 tree.addEventListener('keydown',e=>{
  const row=e.target.closest('[data-document]');
  if(row&&(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10')){e.preventDefault();openDocumentActions(row);}
 });
 function openDocumentActions(row){
  const id=row.dataset.document,doc=current?.state.documents[id],book=notebookId;
  if(!row.isConnected||!row.getClientRects().length||!doc||doc.deleted||root.querySelector('dialog[open]'))return;
  showItemActions(root,doc.title,[
   {label:'修改名称',icon:'edit',data:{rename:id},run:()=>{if(book===notebookId)renameDocument(id);}},
   {label:'移入回收站',icon:'trash',data:{trash:id},run:()=>{if(book===notebookId)trashDocument(null,id);}}
  ],'directory-actions');
 }
 const canTransfer=()=>!editing&&!uploading&&!failedDraft&&!changing&&!root.querySelector('.mobile-album-fullscreen[open],.album-actions[open]');
 if(account&&nutstore&&marketplace){mountServicePanels(root,{account,nutstore,marketplace,cloud,documents,currentNotebook:()=>notebookId,canTransfer,refreshWorkspace:async()=>{if(!canTransfer())return;const book=notebookId,revision=current?.revision,nextBooks=await documents.list(),next=book?await documents.load(book):null;if(!canTransfer()||book!==notebookId||revision!==current?.revision)return;notebooks=nextBooks;current=next;fillNotebooks();fillTree();renderDocument();}});root.querySelector('.service-tools').hidden=true;}
 const showError=error=>notify(error.message||'操作失败，输入保留。');
 async function safe(fn){try{await fn();return true;}catch(error){showError(error);return false;}}
 async function exportFile(payload){
  if(!media?.exportFile)throw Error('请在神思手机应用中保存或分享文件。');
  const result=await media.exportFile(payload);
  if(payload.action==='download'&&!result?.cancelled)notify('文件已保存');
 }
 function albumFiles(state){
  return {resolveMedia:media?.resolve?node=>media.resolve(node,state):undefined,
   exportCard:(node,action)=>node.type==='text'
    ?exportFile({action,name:/\.(md|txt)$/i.test(node.name||'')?node.name:(node.name||'文本卡片')+'.txt',text:node.text||''})
    :exportFile({action,node,state})};
 }
 function fillNotebooks(){select.replaceChildren();if(!notebooks.length)select.append(element('option','尚无笔记本',{value:''}));for(const n of notebooks)select.append(element('option',n.title,{value:n.id}));select.value=notebookId;shell.renderBooks();}
 async function refreshBooks(){notebooks=await documents.list();if(!notebooks.some(n=>n.id===notebookId)){notebookId=notebooks[0]?.id||'';documentId='';}current=notebookId?await documents.load(notebookId):null;fillNotebooks();fillTree();renderDocument();}
 async function manageNotebook(id,kind){if(editing||uploading){notify('请先保存当前编辑');return;}await safe(async()=>{const snapshot=await documents.load(id),d=element('dialog'),form=element('form'),input=element('input',undefined,{'aria-label':'笔记本名称',required:'',maxlength:'200'}),accept=element('button',kind==='rename'?'保存':'确认删除',{type:'submit'}),error=element('p','',{role:'status'});input.value=snapshot.state.notebook.title;form.append(element('h2',kind==='rename'?'重命名笔记本':'删除笔记本'));if(kind==='rename')form.append(input);else form.append(element('p',snapshot.state.notebook.title,{'data-user-content':''}),element('p','删除后保留完整正文、附件和历史，可在回收站恢复。此操作仅影响本机，不会静默删除云端。'));const cancel=element('button','取消',{type:'button'});cancel.onclick=()=>closeDialog(d);form.append(error,accept,cancel);form.onsubmit=async event=>{event.preventDefault();accept.disabled=true;try{await documents[kind==='rename'?'renameNotebook':'trashNotebook'](id,{title:input.value,confirmed:true,expectedRevision:snapshot.revision,operationId:uid(kind)});closeDialog(d);await refreshBooks();notify(kind==='rename'?'已重命名笔记本':'已移入回收站，资料与历史保留。');}catch(e){error.textContent=e.message;}finally{accept.disabled=false;}};d.onclose=()=>d.remove();d.append(form);root.append(d);d.showModal();});}
 function previewRecycledDocument(doc,state){
  const dialog=element('dialog',undefined,{class:'native-history recycle-preview'}),heading=element('h2',doc.title,{'data-user-content':''}),close=shell.button('关闭预览','close',()=>closeDialog(dialog),{'data-action':'close-history'}),article=element('article');
  if(doc.canvas)mountWhiteboardAlbum(article,{document:doc,readOnly:true,...albumFiles(state),onError:showError});
  else article.innerHTML=renderMarkdown(doc.markdown||'');
  dialog.append(heading,close,article);hydrateDocumentMedia(article,state,media);dialog.onclose=()=>dialog.remove();root.append(dialog);dialog.showModal();
 }
 async function recycleNotebooks(){await safe(async()=>{
  const d=element('dialog',undefined,{class:'native-history recycle-dialog'}),list=element('section'),close=shell.button('关闭回收站','close',()=>closeDialog(d),{'data-action':'close-history'});
  d.append(element('h2','回收站'),close,element('p','回收站内容保留 30 天，应用运行时自动清理。',{class:'recycle-retention'}),list);d.onclose=()=>d.remove();root.append(d);d.showModal();
  const rows=await documents.list({includeDeleted:true});
  function addRow(titleText,previewAction,restoreAction){
   const row=element('section',undefined,{class:'recycle-row'}),name=element('strong',titleText,{'data-user-content':''}),actions=element('div',undefined,{class:'recycle-actions'}),preview=element('button','预览',{type:'button'}),restore=element('button','恢复',{type:'button',class:'recycle-restore'});
   preview.onclick=()=>safe(previewAction);restore.onclick=()=>safe(async()=>{restore.disabled=preview.disabled=true;try{await restoreAction();row.remove();if(!list.children.length)list.append(element('p','暂无'));await refreshBooks();notify('已恢复');}finally{restore.disabled=preview.disabled=false;}});
   actions.append(preview,restore);row.append(name,actions);list.append(row);
  }
  for(const book of rows){
   const snapshot=book.id===notebookId&&current?current:await documents.load(book.id);
   if(book.deleted){addRow(book.title,async()=>{
    const latest=await documents.load(book.id),view=element('dialog',undefined,{class:'native-history recycle-preview'}),body=element('section'),closeView=shell.button('关闭预览','close',()=>closeDialog(view),{'data-action':'close-history'});
    view.append(element('h2',book.title,{'data-user-content':''}),closeView,body);for(const doc of Object.values(latest.state?.documents||{}).filter(item=>!item.deleted)){const open=element('button',doc.title,{type:'button',class:'recycle-book-document','data-user-content':''});open.onclick=()=>previewRecycledDocument(doc,latest.state);body.append(open);}if(!body.children.length)body.append(element('p','暂无文档'));view.onclose=()=>view.remove();root.append(view);view.showModal();
   },async()=>{const latest=await documents.load(book.id);await documents.restoreNotebook(book.id,{expectedRevision:latest.revision,operationId:uid('restore-book')});});continue;}
   for(const [docId,doc]of Object.entries(snapshot.state?.documents||{}).filter(([,item])=>item.deleted&&!item.purgedAt))addRow(doc.title,async()=>{const latest=await documents.load(book.id),removed=latest.state?.documents[docId];if(!removed?.deleted||removed.purgedAt)throw Error('文件状态已变化，请重新打开回收站');previewRecycledDocument(removed,latest.state);},async()=>{const latest=await documents.load(book.id);await documents.restoreDocument(book.id,{documentId:docId,expectedRevision:latest.revision,operationId:uid('restore-doc')});});
  }
  if(!list.children.length)list.append(element('p','暂无'));
 });}
 function fillTree(){
  tree.replaceChildren();const branch={folders:new Map(),files:[]};
  const folders=current?.state.coreFolders||[];
  function folderPath(id,seen=new Set()){if(!id||seen.has(id))return '';seen.add(id);const folder=folders.find(f=>f.id===id);if(!folder)return '';return [folderPath(folder.parentId,seen),folder.name||folder.title].filter(Boolean).join(' / ');}
  for(const doc of visibleDocuments()){
   if(favoritesOnly&&!isFavorite(doc.id))continue;
   const path=favoritesOnly?'':doc.customFolderPath||folderPath(doc.coreFolderId||doc.customFolderId);let node=branch;
   for(const name of String(path||'').split(/\s*\/\s*/).filter(Boolean)){if(!node.folders.has(name))node.folders.set(name,{folders:new Map(),files:[]});node=node.folders.get(name);}node.files.push(doc);
  }
  function renderBranch(node,parent,path='',depth=0){
   for(const [name,child]of node.folders){const key=notebookId+':'+path+'/'+name,details=element('details'),summary=element('summary');summary.innerHTML=shell.button('', 'folder',()=>{}).innerHTML;summary.append(document.createTextNode(name));summary.style.paddingLeft=(8+depth*14)+'px';details.open=expandedFolders.has(key);details.ontoggle=()=>details.open?expandedFolders.add(key):expandedFolders.delete(key);details.append(summary);renderBranch(child,details,path+'/'+name,depth+1);parent.append(details);}
   for(const d of node.files){
    const item=element('div',undefined,{class:'document-option'}),b=shell.row(d.title,d.canvas?'tabs':'doc',()=>selectDoc(d.id));
    b.dataset.document=d.id;b.style.paddingLeft=(12+depth*14)+'px';b.classList.toggle('active',d.id===documentId);
    b.setAttribute('aria-keyshortcuts','Shift+F10');item.append(b);parent.append(item);
   }
  }
  renderBranch(branch,tree);if(favoritesOnly&&!tree.childElementCount)tree.append(element('p','当前笔记本还没有收藏文档',{class:'hint'}));
 }
 function updateShell(){const raw=current?.state.documents[documentId],doc=raw?{...raw,id:documentId}:null;shell.update({document:doc,notebook:current?.state.notebook.title,notebookId,editing,total:visibleDocuments().length,isFavorite:isFavorite(documentId)});return doc;}
 function renderDocument(){
  content.replaceChildren();const doc=updateShell();content.classList.toggle('is-whiteboard',!!doc?.canvas);
  if(!doc){
   const empty=element('section',undefined,{class:'native-empty'});empty.append(element('h1','打开一个文档'));
   for(const [kind,label,icon] of [['document','新建文档','new'],['whiteboard','新建白板','board']]){
    const create=shell.row(label,icon,()=>newItem(kind));create.dataset.action=kind;empty.append(create);
   }
   content.append(empty);return;
  }
  if(!doc.canvas)content.append(element('h1',doc.title));
  const locked=doc.locked||doc.coreLocked||doc.readOnly;if(locked)content.append(element('span','文档已锁定',{class:'badge'}));
  if(doc.canvas){
   mode.innerHTML=shell.button('上传素材','upload',()=>{}).innerHTML;mode.setAttribute('aria-label','上传白板素材');mode.title=locked?'白板已锁定，请先解除锁定后上传素材':'上传白板素材';
   // Keep the lock guard actionable so a tap explains why import is blocked.
   // Only an in-flight import disables it; locking never permits a write.
   mode.disabled=uploading;
   mode.onclick=()=>safe(async()=>{if(locked)throw Error('请先解除白板锁定');if(uploading)return;if(!media?.upload)throw Error('手机附件存储桥尚未加载，未上传或修改白板。');
    const book=notebookId,target=documentId,revision=current.revision;uploading=true;mode.disabled=true;
    try{const result=await media.upload({notebookId:book,documentId:target,documents,expectedRevision:revision,onProgress:notify});if(book===notebookId){current=await documents.load(book);fillTree();if(target===documentId)renderDocument();}notify(result?.cancelled?'已取消选择':`已导入 ${result?.count||0} 个素材，已保存到本机并保留历史。`);}
    finally{uploading=false;if(current?.state.documents[documentId]?.canvas)mode.disabled=false;}
   });
   const book=notebookId,target=documentId;
   mountWhiteboardAlbum(content,{boards:()=>visibleDocuments().filter(d=>d.canvas&&d.id!==target&&!d.locked&&!d.coreLocked&&!d.readOnly),
    changeCard:async request=>{
     if(changing||book!==notebookId||target!==documentId)throw Error('白板已切换，请重新选择卡片');
     changing=true;try{
      current=await documents.changeWhiteboardCard(book,{...request,documentId:target,expectedRevision:current.revision,operationId:uid('card')});
      return current.state.documents[target].canvas.nodes;
     }finally{changing=false;}
    },document:doc,readOnly:locked,...albumFiles(current.state),saveText:async(nodeId,text)=>{current=await documents.saveWhiteboardText(notebookId,{documentId,nodeId,text,expectedRevision:current.revision,operationId:uid('card-save')});notify('已保存文本卡片及历史版本。');},onError:showError});return;
  }
  const draft=current.state.mobileDrafts?.[documentId];draftRevision=draft?.draftRevision||0;
  if(editing){
   const tools=element('nav',undefined,{class:'editor-tools','aria-label':'文本编辑工具栏'});
   for(const [command,label] of mobileEditorTools){const button=element('button','',{type:'button','aria-label':label,title:label});button.innerHTML=editorIcon(command);button.onpointerdown=e=>e.preventDefault();button.onclick=()=>editRichText(textarea,command);tools.append(button);}
   content.insertBefore(tools,content.querySelector('h1'));
   textarea=element('article',undefined,{'aria-label':'文档正文',contenteditable:'true',spellcheck:'false'});textarea.innerHTML=renderMarkdown(draft?.markdown??doc.markdown);content.append(textarea);hydrateDocumentMedia(textarea,current.state,media);bindRichText(textarea,saveDraft);
  }
  else {const article=element('article');article.innerHTML=renderMarkdown(doc.markdown);content.append(article);hydrateDocumentMedia(article,current.state,media);if(draft&&!locked){const recover=element('button','恢复未保存草稿',{'data-action':'recover'});recover.onclick=()=>{editing=true;failedDraft=false;renderDocument();};content.append(recover);}}
  content.append(element('small',editing?'编辑模式 · 保存在本机':'阅读模式 · 保存在本机',{class:'native-document-status'}));
  mode.onclick=()=>safe(async()=>{
   if(locked)throw Error('文档已锁定，请先在文档详情中解除锁定。');
   if(!editing){editing=true;failedDraft=false;renderDocument();textarea.focus();return;}
   mode.disabled=true;await pending;
   try{if(failedDraft)throw Error('草稿保存发生冲突，输入仍在。请复制保留后重新读取，不会强制覆盖。');
    current=await documents.saveDocument(notebookId,{documentId,markdown:editorMarkdown(textarea),expectedRevision:current.revision,operationId:uid('save'),draftRevision});
    editing=false;notify('已保存，历史版本已核对。');renderDocument();
   }finally{mode.disabled=false;}
  });
 }
 function saveDraft(){
  const markdown=editorMarkdown(textarea),revision=++draftRevision,target=documentId,book=notebookId;
  pending=pending.then(async()=>{if(failedDraft)return;try{current=await documents.saveDraft(book,{documentId:target,markdown,draftRevision:revision,baseRevision:current.revision});notify('草稿已保存');}catch(error){failedDraft=true;showError(error);}});
 }
 function historyTimeLabel(version){
  for(const [label,value] of [['最后修改',version.document?.modifiedAt],['最后修改',version.document?.updatedAt],['版本保存',version.createdAt],['版本保存',version.time]]){
   if(!value)continue;
   const date=new Date(value);
   if(!Number.isNaN(date.getTime()))return label+' '+date.toLocaleString(undefined,{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
  }
  return '时间未知';
 }
 async function restoreHistoryVersion(version,...dialogs){
  await safe(async()=>{current=await documents.restoreVersion(notebookId,{documentId,versionId:version.id,expectedRevision:current.revision,operationId:uid('restore')});for(const dialog of dialogs)if(dialog?.isConnected)closeDialog(dialog);renderDocument();notify('已恢复；恢复前全文仍保留在恢复记录中。');});
 }
 function showHistory(){
  const dialog=element('dialog'),documentTitle=current.state.documents[documentId].title,heading=element('h2','历史版本'),headingName=element('span',' · '+documentTitle,{'class':'history-heading-name','data-user-content':''}),close=shell.button('关闭历史','close',()=>closeDialog(dialog),{'data-action':'close-history'});heading.append(headingName);dialog.append(heading,close);
  dialog.className='native-history';
  for(const version of current.state.histories[documentId]||[]){
   const item=element('section',undefined,{class:'version history-version-row'}),info=element('div',undefined,{class:'history-version-info'}),name=element('strong',version.document?.title||version.title||documentTitle,{'class':'history-version-name','data-user-content':''}),time=element('small',historyTimeLabel(version),{'class':'history-version-time'}),actions=element('div',undefined,{class:'history-version-actions'}),preview=element('button','预览',{type:'button','class':'history-version-action'}),restore=element('button','恢复',{type:'button','class':'history-version-action history-version-restore'});
   preview.onclick=()=>showVersion(version,dialog);restore.onclick=async()=>{if(restore.disabled)return;dialog.querySelectorAll('button').forEach(button=>button.disabled=true);try{await restoreHistoryVersion(version,dialog);}finally{if(dialog.isConnected)dialog.querySelectorAll('button').forEach(button=>button.disabled=false);}};preview.dataset.version=version.id;restore.dataset.version=version.id;info.append(name,time);actions.append(preview,restore);item.append(info,actions);dialog.append(item);
  }
  if(!(current.state.histories[documentId]||[]).length)dialog.append(element('p','当前文档尚无历史。进入编辑模式保存后会保留历史版本。'));
  dialog.addEventListener('close',()=>dialog.remove());root.append(dialog);dialog.showModal();
 }
 function showVersion(version,history){
  const dialog=element('dialog',undefined,{class:'native-history'}),heading=element('h2','历史内容'),headingName=element('span',' · '+(version.document?.title||version.title||'未命名文档'),{'class':'history-heading-name','data-user-content':''}),article=element('article'),time=element('p',historyTimeLabel(version),{'class':'history-detail-time'});heading.append(headingName);article.innerHTML=renderMarkdown(version.document.markdown||'');
  if(version.document.canvas){article.replaceChildren();mountWhiteboardAlbum(article,{document:version.document,readOnly:true,...albumFiles(current.state),onError:showError});}
  dialog.append(heading,shell.button('关闭历史','close',()=>closeDialog(dialog),{'data-action':'close-history'}),time,article);hydrateDocumentMedia(article,current.state,media);
  const restore=element('button','恢复为当前版本',{'data-action':'restore-version'});restore.onclick=()=>restoreHistoryVersion(version,dialog,history);
  const remove=shell.button('删除此版本','trash',()=>{const confirm=element('dialog'),cancel=element('button','取消'),accept=element('button','确认删除'),buttons=element('div',undefined,{class:'trash-confirm-actions'});cancel.className='outlined-action';accept.className='outlined-action trash-confirm';buttons.append(cancel,accept);confirm.append(element('h3','删除此历史版本？'),element('p','只删除此历史记录，当前正文不变。此操作不可撤销。'),buttons);cancel.onclick=()=>closeDialog(confirm);accept.onclick=()=>safe(async()=>{accept.disabled=true;try{current=await documents.deleteVersion(notebookId,{documentId,versionId:version.id,confirmed:true,expectedRevision:current.revision,operationId:uid('delete-version')});closeDialog(confirm);closeDialog(dialog);closeDialog(history);showHistory();}finally{accept.disabled=false;}});confirm.addEventListener('close',()=>confirm.remove());root.append(confirm);confirm.showModal();},{class:'delete-version'});
  const actions=element('div',undefined,{class:'version-actions m8-version-actions'});actions.append(restore,remove);dialog.append(actions);dialog.addEventListener('close',()=>dialog.remove());root.append(dialog);dialog.showModal();
 }
 function defaultName(base,items){
  const names=new Set(items.map(item=>item.title));let name=base;
  for(let n=2;names.has(name);n++)name=base+' '+n;
  return name;
 }
 async function newItem(kind){
  if(uploading||changing||mode.disabled&&editing){notify('请先完成当前编辑');return;}
  changing=true;
  try{
   if(editing&&!await mode.onclick())return;
   remember();
   if(kind==='notebook'||!notebookId){
    const next=await documents.createNotebook({id:uid('notebook'),title:defaultName('未命名笔记本',notebooks)});
    notebookId=next.state.notebook.id;current=next;documentId='';notebooks=await documents.list();
   }
   if(kind!=='notebook'){
    const board=kind==='whiteboard',next=uid(board?'whiteboard':'note');
    current=await documents[board?'createWhiteboard':'createDocument'](notebookId,{documentId:next,title:defaultName(board?'未命名白板':'未命名文档',visibleDocuments()),markdown:'',expectedRevision:current.revision,operationId:uid('create')});documentId=next;
   }
   shell.closePanel();
  }catch(error){showError(error);}finally{changing=false;if(!editing){fillNotebooks();fillTree();renderDocument();}}
 }
 function renameDocument(id,onDone){
  const doc=current?.state.documents[id];if(!doc)return;
  if(editing||uploading||changing||doc.locked||doc.coreLocked||doc.readOnly){notify('请先保存并解除锁定');return;}
  const book=notebookId,rev=current.revision,d=element('dialog'),form=element('form'),name=element('input',undefined,{'aria-label':'名称',maxlength:'200',required:''}),save=element('button','保存',{type:'submit'}),cancel=element('button','取消',{type:'button'}),error=element('p','',{role:'status'});
  name.value=doc.title;form.append(element('h2',doc.canvas?'修改白板名称':'修改文档名称'),name,error,save,cancel);d.append(form);root.append(d);d.onclose=()=>d.remove();cancel.onclick=()=>d.close();
  form.onsubmit=async e=>{e.preventDefault();if(save.disabled)return;save.disabled=true;try{
   const next=await documents.renameDocument(book,{documentId:id,title:name.value,expectedRevision:rev,operationId:uid('rename')});
   if(book===notebookId){current=next;fillTree();renderDocument();}d.close();onDone?.();
  }catch(ex){error.textContent=ex.message;}finally{save.disabled=false;}};
  d.showModal();name.select();
 }
 function trashDocument(onDone,id=documentId){
  const doc=current?.state.documents[id];if(!doc)return;if(editing||uploading||changing||doc.locked||doc.coreLocked||doc.readOnly){showError(Error('请先保存并解除锁定，才能移入回收站。'));return;}
  const book=notebookId,rev=current.revision,d=element('dialog'),cancel=element('button','取消'),accept=element('button','移入回收站');
  const actions=element('div',undefined,{class:'trash-confirm-actions'});cancel.className='outlined-action';accept.className='outlined-action trash-confirm';actions.append(cancel,accept);
  d.append(element('h3','移入回收站？'),element('strong',doc.title,{'data-user-content':''}),element('p','正文、附件引用和历史版本会保留，不会彻底删除。'),actions);
  d.onclose=()=>d.remove();cancel.onclick=()=>d.close();accept.onclick=()=>safe(async()=>{if(accept.disabled)return;accept.disabled=true;try{
   const next=await documents.trashDocument(book,{documentId:id,confirmed:true,expectedRevision:rev,operationId:uid('trash')});
   if(book===notebookId){current=next;if(id===documentId)documentId='';fillTree();renderDocument();}d.close();onDone?.();notify('已移入回收站，资料与历史保留。');
  }finally{accept.disabled=false;}});root.append(d);d.showModal();
 }
 addBook.onclick=()=>newItem('notebook');select.onchange=()=>safe(async()=>{if(editing||changing||uploading){select.value=notebookId;shell.renderBooks();notify('请先保存当前编辑。');return;}const nextId=select.value;if(nextId===notebookId)return;changing=true;try{const next=await documents.load(nextId);remember();current=next;notebookId=nextId;}finally{changing=false;}documentId=visibleDocuments()[0]?.id||'';shell.renderBooks();fillTree();renderDocument();});
 documentId=visibleDocuments()[0]?.id||'';fillNotebooks();fillTree();renderDocument();
 let recycleCleaning=false;
 const cleanRecycle=async()=>{if(!documents.purgeExpiredRecycle||recycleCleaning||document.hidden||!canTransfer()||root.querySelector('dialog[open]'))return;recycleCleaning=true;changing=true;try{const result=await documents.purgeExpiredRecycle();if(result.updated)await refreshBooks();}catch(error){showError(error);}finally{changing=false;recycleCleaning=false;}};
 const recycleTimer=setInterval(cleanRecycle,60*60*1000),resumeRecycle=()=>{if(!document.hidden)void cleanRecycle();};document.addEventListener('visibilitychange',resumeRecycle);root.stopRecycleCleanup=()=>{clearInterval(recycleTimer);document.removeEventListener('visibilitychange',resumeRecycle);};void cleanRecycle();
 return {flush:()=>pending};
}
