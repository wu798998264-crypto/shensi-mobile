import {mountMobileAccountPanel} from './account-panel.js';
import {mobileShellIcon} from './shell-icons.js';
import {canStartMemberSpace} from '../../../packages/core/src/cloud-sync-status.mjs';
import {CLOUD_NOTEBOOK_LIMIT} from '../../../packages/core/src/notebook-snapshot.mjs';
import {createNutstoreNotice,openNutstoreConflicts} from '../../../packages/ui/nutstore-feedback.js';
import {mountNotebookAutoSwitch,startNotebookAutoSync,notebookSyncScopeText} from '../../../packages/ui/notebook-auto-sync.js';
const el=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
const menuRow=(label,icon,action)=>{const b=el('button');b.type='button';b.className='m7-menu-row';b.innerHTML=mobileShellIcon(icon);b.append(el('span',label));b.onclick=action;return b;};
export function mountServicePanels(root,{account,nutstore,marketplace,cloud,documents,currentNotebook,canTransfer=()=>true,refreshWorkspace=async()=>{}}){
 const bar=el('nav');bar.className='service-tools';root.append(bar);
 root.stopAutoSync?.();
 nutstore.setAutoGuard?.(canTransfer);cloud?.setAutoGuard?.(canTransfer);
 root.stopAutoSync=startNotebookAutoSync({clients:[nutstore,cloud].filter(client=>client?.autoStatus).map(client=>({status:client.autoStatus,tick:client.autoTick})),canRun:canTransfer,changed:refreshWorkspace,onError:error=>notice.show('自动同步未完成：'+error.message,'error')});
 const dialog=(title)=>{const d=el('dialog'),head=el('header'),h=el('h2',title),close=el('button'),status=el('p');d.className='service-dialog';head.className='service-heading';close.type='button';close.innerHTML=mobileShellIcon('close');close.setAttribute('aria-label','关闭');status.setAttribute('role','status');close.onclick=()=>{d.close();d.remove();};d.addEventListener('close',()=>d.remove());head.append(h,close);d.append(head,status);root.append(d);d.showModal();let busy=false;return {d,status,run:async fn=>{if(busy)return;busy=true;d.setAttribute('aria-busy','true');status.textContent='正在连接…';try{await fn();}catch(e){status.textContent=e.message||'操作失败';}finally{busy=false;d.removeAttribute('aria-busy');}}};};
 const button=(text,action)=>{const b=el('button',text);b.dataset.service=text;b.onclick=action;bar.append(b);};
 const syncConflicts=()=>openNutstoreConflicts({owner:root,api:(action,body)=>action==='conflicts'?nutstore.conflicts():action==='preview'?nutstore.previewConflict(body):nutstore.resolveConflict(body),changed:refreshWorkspace,canResolve:canTransfer});
 const notice=createNutstoreNotice({owner:root,onDetails:()=>[...bar.querySelectorAll('button')].find(b=>b.dataset.service==='坚果云')?.click(),onConflicts:syncConflicts});
 const unsubscribe=nutstore.subscribe?.(operation=>{if(operation.status==='running')notice.show('坚果云正在'+({upload:'上传并核对文件',download:'下载并保存历史',resolve:'保留双方版本并处理冲突'}[operation.kind]||'同步')+'…');else if(operation.status==='conflict')notice.show('坚果云版本冲突，双方内容保留，请核对处理。','conflict');else if(operation.status==='failed')notice.show('坚果云同步未完成：'+operation.error,'error');else if(operation.status==='completed')notice.show('坚果云传输完成，文件已校验。','success');});
 window.addEventListener('pagehide',()=>{unsubscribe?.();notice.remove();},{once:true});
 button('账户设置',()=>mountMobileAccountPanel(dialog('神思账户'),account));
 button('坚果云',()=>{
  const {d,status,run}=dialog('坚果云同步'),menu=el('section'),detail=el('section');menu.className='m7-sync-menu';d.classList.add('native-nutstore');d.append(menu,detail);let connection={configured:false};
  const note=()=>el('p',notebookSyncScopeText+' 完整快照上限64MiB，大库分块传输，两端需使用支持分块的新版；后台休眠后待再次打开应用继续。');
  function transfers(){
   const upload=menuRow('上传当前笔记本','refresh',()=>run(async()=>{if(!canTransfer())throw Error('请先保存当前编辑');const id=currentNotebook();if(!id)throw Error('请先选择笔记本');const result=await nutstore.uploadNotebook(id);status.textContent=result.unchanged?'本地与云端内容一致':'上传完成，已下载回读并核对摘要';})),refresh=menuRow('查看云端版本','check',()=>run(async()=>{const result=await nutstore.listNotebooks();list.replaceChildren();for(const entry of result.items){const row=el('section'),download=el('button','下载并核对版本');row.className='service-row';row.append(el('strong',entry.logicalPath.replace(/^notebooks\//,'')),el('small',(entry.conflicted?'并发版本 · ':'')+entry.updatedAt),download);download.onclick=()=>run(async()=>{if(!canTransfer())throw Error('请先保存当前编辑');await nutstore.downloadNotebook(entry);await refreshWorkspace();status.textContent='下载完成，正文与历史已保存回读；原资料保留';});list.append(row);}status.textContent=result.items.length?'请选择需要下载的版本':'双端快照目录暂无笔记本';})),list=el('section');
   detail.replaceChildren(upload,refresh,menuRow('查看并处理冲突','check',syncConflicts),note(),list);
  }
  function show(s){connection=s;detail.replaceChildren();menu.replaceChildren();const configured=s.configured===true||s.connected===true;status.textContent='';
   menu.append(menuRow(configured?'已保存连接 · '+s.account:'未连接', 'check',connectionInfo),menuRow('笔记本上传与下载','refresh',transfers),menuRow('查看并处理冲突','check',syncConflicts),menuRow('自动同步','clock',()=>{detail.replaceChildren(note());mountNotebookAutoSwitch(detail,{status:nutstore.autoStatus,configure:nutstore.setAutomaticSync,onError:e=>status.textContent=e.message});}),menuRow(configured?'退出登录':'连接账号','logout',()=>configured?run(async()=>show(await nutstore.disconnect())):connectForm()));
  }
  function connectionInfo(){const probe=menuRow('连通性测试','refresh',()=>run(async()=>{await nutstore.probe();status.textContent='实时连通性通过；不代表个人库同步已完成。';})),roundtrip=menuRow('独立测试文件写入与回读','check',()=>run(async()=>{await nutstore.roundTripProbe();status.textContent='随机测试文件写入、下载及内容核对通过，已清理测试文件。';}));detail.replaceChildren(el('h4','连接状态'),el('p',connection.configured?'已保存凭据，点击测试实时核验。':'尚未配置连接。'),probe,roundtrip,note());}
  function connectForm(){const form=el('form'),name=el('input'),password=el('input'),connect=el('button','连接并保存');name.placeholder='坚果云账号';name.setAttribute('aria-label','坚果云账号');password.placeholder='第三方应用密码（非登录密码）';password.type='password';password.setAttribute('aria-label','坚果云应用密码');connect.type='submit';form.append(name,password,connect);detail.replaceChildren(form);form.onsubmit=e=>{e.preventDefault();run(async()=>{connect.disabled=true;try{show(await nutstore.connect({account:name.value,password:password.value}));password.value='';}finally{connect.disabled=false;}});};}
  run(async()=>show(await nutstore.status()));
 });
 if(cloud)button('官方云端同步',()=>{
  const {d,status,run}=dialog('官方云端同步'),info=el('p'),menu=el('section'),detail=el('section'),list=el('section');
  d.classList.add('native-cloud');menu.className='m7-sync-menu';d.append(menu,detail);
  const conflicts=()=>openNutstoreConflicts({owner:root,title:'官方云同步冲突处理',api:(action,body)=>withAccess(()=>cloud[action](body)),changed:refreshWorkspace,canResolve:canTransfer});
  const note=()=>el('p',notebookSyncScopeText);
  let state;
  async function withAccess(operation){
   try{return await operation();}catch(error){
    if(error.status===401||['LOGIN_REQUIRED','CLOUD_SYNC_LOGIN_REQUIRED','CLOUD_SYNC_ACCOUNT_CHANGED','CLOUD_SYNC_PERMISSION_REQUIRED','CLOUD_SYNC_MEMBERSHIP_REQUIRED'].includes(error.code)){
     state=null;renderMenu();detail.replaceChildren();list.replaceChildren();status.textContent=error.message;
    }
    throw error;
   }
  }
  function renderMenu(){
   const member=state?.member===true,permissions=state?.permissions||{},canRead=!!(permissions.queryFiles&&permissions.download);
   const entries=[
    ['连接状态','cloud',()=>{detail.replaceChildren(info,note());},true],
    ['笔记本上传与下载','refresh',transfers,permissions.queryFiles||canStartMemberSpace(state)],
    ['查看并处理冲突','check',conflicts,canRead&&permissions.upload],
    ['自动同步','clock',()=>{detail.replaceChildren(note());mountNotebookAutoSwitch(detail,{status:cloud.autoStatus,configure:value=>withAccess(()=>cloud.setAutomaticSync(value)),onError:e=>status.textContent=e.message});},canRead&&permissions.upload],
    ['刷新云空间','refresh',()=>run(load),true]
   ];
   menu.replaceChildren(...entries.map(([label,icon,action,allowed])=>{const b=menuRow(label,icon,action);b.disabled=!member||!allowed;return b;}));
  }
  function transfers(){
   const upload=menuRow('上传当前笔记本','upload',()=>run(async()=>{
    if(!canTransfer())throw Error('请先保存当前编辑');const id=currentNotebook();if(!id)throw Error('请先选择笔记本');
    const r=await withAccess(()=>cloud.upload(id,p=>{status.textContent='上传 '+Math.round(p.bytes/Math.max(1,p.total)*100)+'%';}));
    await load();if(state?.member)status.textContent=r.conflict?'云端版本已变化，请打开冲突处理':'上传完成，云端已确认保存';
   }));
   const firstUpload=canStartMemberSpace(state);upload.disabled=state.permissions.upload!==true&&!firstUpload;
   const view=menuRow('查看云端版本','folderOpen',()=>run(async()=>{
    const result=await withAccess(()=>cloud.list());list.replaceChildren();status.textContent='';
    for(const file of result.items){
     const row=el('section'),name=el('strong',file.name),download=el('button','下载并核对版本');
     row.className='service-row';name.dataset.userContent='';download.disabled=file.kind!=='index'||file.bytes>CLOUD_NOTEBOOK_LIMIT||state.permissions.download!==true;
     download.onclick=()=>run(async()=>{
      if(!canTransfer())throw Error('请先保存当前编辑');
      const result=await withAccess(()=>cloud.download(file,p=>{status.textContent='下载 '+Math.round(p.bytes/Math.max(1,p.total)*100)+'%';}));
      await refreshWorkspace();status.textContent=result.copy?'已保留原文和完整历史':'笔记本已下载并回读核对';
     });
     row.append(name,el('small',file.kind+' · '+file.bytes+' 字节'),download);list.append(row);
    }
    if(!result.items.length)list.append(el('p','云空间暂无文件'));
   }));
   view.disabled=state.permissions.queryFiles!==true;
   detail.replaceChildren(upload,view,list);
  }
  async function load(){
   state=null;renderMenu();detail.replaceChildren();list.replaceChildren();
   const who=await account.status();
   if(!who.user?.id||who.status==='signed_out'){status.textContent='请先登录神思账号';return;}
   state=await cloud.status();
   if(state.member!==true){status.textContent=state.reason==='login_required'?'请先登录神思账号':'需要有效会员';return;}
   info.textContent='空间上限 '+(state.quotaBytes/1e9)+' GB · '+(state.spaces?.[0]?.usedBytes||0)+' 字节已用';
   status.textContent=state.syncEnabled?'已连接官方云空间':(canStartMemberSpace(state)?'首次上传时将创建会员云空间。':'云端存储暂不可用');
   renderMenu();
  }
  const resume=()=>{if(!document.hidden&&d.open)run(load);};
  document.addEventListener('visibilitychange',resume);
  d.addEventListener('close',()=>document.removeEventListener('visibilitychange',resume),{once:true});
  run(load);
 });
 button('手机插件广场',()=>{
  const {d,status,run}=dialog('手机插件广场'),installed=el('section'),online=el('section'),refresh=el('button','刷新手机广场');d.append(el('p','仅安装经签名校验的文档模板，不运行远程脚本。'),refresh,installed,online);
  async function local(){installed.replaceChildren(el('h3','已安装'));for(const row of await marketplace.installed()){const section=el('section');section.className='service-row';section.append(el('strong',row.artifact.name));for(const template of row.package.templates){const use=el('button','使用：'+template.name);use.onclick=()=>run(async()=>{if(!canTransfer())throw Error('请先保存当前编辑');await marketplace.run({pluginId:row.artifact.pluginId,templateId:template.id,documents,notebookId:currentNotebook()});await refreshWorkspace();status.textContent='模板文档已创建并保存';});section.append(use);}const remove=el('button','卸载');remove.onclick=()=>run(async()=>{await marketplace.uninstall(row.artifact.pluginId);await local();status.textContent='已卸载，已创建的文档保留';});section.append(remove);installed.append(section);}}
  async function load(){online.replaceChildren();await local();const result=await marketplace.catalog();status.textContent=result.items.length?'线上 '+result.platform+' 分区 · '+result.total+' 个插件':'';online.replaceChildren(el('h3','线上目录'));if(!result.items.length)online.append(el('p','暂无可下载插件'));for(const item of result.items){const row=el('section'),download=el('button','下载并安装');row.className='service-row';row.append(el('strong',item.name+' · '+item.version),el('p',item.description),download);download.onclick=()=>run(async()=>{await marketplace.install(item);await local();status.textContent='安装完成，已校验签名与完整内容';});online.append(row);}}
  refresh.onclick=()=>run(load);run(load);
 });
}
