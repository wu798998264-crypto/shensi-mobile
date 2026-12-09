import {createMobileNotebookTransfer} from './nutstore-notebooks.mjs';
import {createCloudNotebookTransfer} from './cloud-notebook-transfer.mjs';
import {createNotebookAutoSync} from './notebook-auto-sync.mjs';
import {canStartMemberSpace} from '../core/src/cloud-sync-status.mjs';
export {validateCloudNotebook} from '../core/src/notebook-snapshot.mjs';
export function createCloudNotebookSync({documents,storage,metadata,account,media,notebooks:target=createMobileNotebookTransfer({documents,storage,media}),listLocal=()=>documents.list()}){
 let active=false,closed=false;
 const scope=id=>(account.issuer||'official')+':'+id;
 async function access(required,{firstUpload=false}={}){
  const who=await account.status(),id=who.user?.id;
  if(!id||who.status==='signed_out')throw Object.assign(Error('请先登录神思账号'),{code:'LOGIN_REQUIRED'});
  const client=account.cloudFiles({journal:metadata,expectedMemberId:id});let state=await client.status();
  if(firstUpload&&canStartMemberSpace(state)){await client.allocate();state=await client.status();}
  if(state.member!==true)throw Object.assign(Error('需要有效会员'),{code:'CLOUD_SYNC_MEMBERSHIP_REQUIRED'});
  if(required.some(key=>state.permissions?.[key]!==true))throw Object.assign(Error('当前云空间未授权此操作'),{code:'CLOUD_SYNC_PERMISSION_REQUIRED'});
  return {id,client};
 }
 async function transfer(required,fn,guard=async()=>{},options){
  if(closed||active)throw Error('云端传输正在执行或已关闭');active=true;
  try{
   await guard();const {id,client}=await access(required,options);await guard();
   const notebooks={};
   for(const method of ['peek','export','import','apply'])notebooks[method]=async(...args)=>{await guard();if((await account.status()).user?.id!==id)throw Error('登录账号已变化，未修改原笔记本');return target[method](...args);};
   return await fn(createCloudNotebookTransfer({files:client,notebooks,metadata,scope:scope(id),media}));
  }finally{active=false;}
 }
 const reading=['queryFiles','download'],writing=['queryFiles','upload'],both=[...reading,'upload'];
 const status=async()=>{
  const who=await account.status();
  if(!who.user?.id||who.status==='signed_out')return {member:false,permissions:{},spaces:[],quotaBytes:0,reason:'login_required',syncEnabled:false};
  return account.cloudFiles({journal:metadata,expectedMemberId:who.user.id}).status();
 };
 const auto=createNotebookAutoSync({metadata,identity:async()=>{const who=await account.status();return who.user?.id?scope(who.user.id):null;},listLocal,syncNotebook:(id,guard)=>transfer(both,t=>t.sync(id),guard)});
 return {
  autoStatus:auto.status,
  setAutomaticSync:async enabled=>{if(enabled){const {id}=await access(both);return auto.configure(true,scope(id));}return auto.configure(false);},
  autoTick:auto.tick,setAutoGuard:auto.setGuard,close:()=>{closed=true;auto.close();},status,
  allocate:async()=>(await access(['allocate'])).client.allocate(),list:async()=>(await access(['queryFiles'])).client.listAll(),
  upload:(...args)=>transfer(writing,t=>t.upload(...args),undefined,{firstUpload:true}),
  download:(file,onProgress)=>transfer(reading,t=>t.download(typeof file==='string'?file:file.id,onProgress)),
  conflicts:()=>transfer(reading,t=>t.conflicts()),preview:body=>transfer(reading,t=>t.preview(body)),resolve:(body,onProgress)=>transfer(both,t=>t.resolve(body,onProgress))
 };
}
