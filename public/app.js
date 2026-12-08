'use strict';
const $=id=>document.getElementById(id), cfg=Object.freeze({url:"",key:"",vapid:""}), PREFIX='rt-community-preview-v1:', AUTH=PREFIX+'session', CATS=['Memory','Reminder','Plan','Conversation','Agreement','Happy moment','Random silliness','Random silly moment','Motivation & inspiration','Other'], PEOPLE=['Both of us','Sample user','Example partner'];
let session=null, profile=null, state={notes:[],queue:[],conflicts:[],acks:[]}, editing=null, editSnapshot=null, filter='all', busy=false, epoch=0, refreshPromise=null, storageFailed=false, photoDraft=undefined, photoGeneration=0, photoBusy=false, dialogNote=null;
let rtEditDrafts={memory:null,journal:null},rtEditRequest=0;
let inlineObserver=null, inlineRenderGeneration=0, lastRenderKey=null;
const configured=false;
const key=()=>PREFIX+'data:'+session.user.id;
function read(k,fallback){try{return JSON.parse(localStorage.getItem(k))??fallback}catch{return fallback}}
function saveLocal(){try{localStorage.setItem(key(),JSON.stringify(state));return true}catch{storageFailed=true;syncStatus('Device storage failed — export your memories now.','error');return false}}
function syncStatus(t,s=''){ $('syncStatus').textContent=t;$('syncStatus').dataset.state=s;if($('rtSyncSummary')){message('rtSyncSummary',t);$('rtSyncSummary').dataset.state=s;} }
function message(id,t){$(id).textContent=t}
function node(tag,t,cls){const el=document.createElement(tag);if(t!==undefined)el.textContent=t;if(cls)el.className=cls;return el}
function btn(t,fn,cls){const el=node('button',t,cls);el.type='button';el.addEventListener('click',fn);return el}
function uuid(){return globalThis.crypto?.randomUUID?.()||'demo-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)}
function authSave(s){session=s;try{localStorage.setItem(AUTH,JSON.stringify(s))}catch{storageFailed=true}}
function apiError(r,data){const e=new Error(data?.message||data?.msg||data?.error_description||data?.error||`Server returned ${r.status}`);e.status=r.status;return e}
async function raw(){throw Error('Network disabled in the community preview.')}
async function token(){if(!session)throw Error('Sign in first');if(session.expires_at>Date.now()/1000+60)return session.access_token;if(!refreshPromise){const myEpoch=epoch;refreshPromise=raw('/auth/v1/token?grant_type=refresh_token',{method:'POST',body:{refresh_token:session.refresh_token}}).then(s=>{if(myEpoch!==epoch)throw Error('Account changed');authSave(s);return s.access_token}).finally(()=>{refreshPromise=null})}return refreshPromise}
async function api(path,opts={}){return raw('/rest/v1/'+path,{...opts,token:await token()})}
async function page(table,query=''){const out=[];for(let offset=0;;offset+=500){const rows=await api(`${table}?${query}${query?'&':''}limit=500&offset=${offset}`);out.push(...rows);if(rows.length<500)return out}}
async function getProfile(){const rows=await api('rt_members?select=user_id,name');if(rows.length!==1)throw Error('This account has not been approved for the notebook.');return rows[0]}
function show(){ $('login').hidden=true;$('app').hidden=false;message('who','Signed in as '+profile.name);rtBoot();render();if(storageFailed)syncStatus('Device storage is unavailable. Export before closing.','error');else syncStatus('Checking for changes…');sync();maybeOpenJournalReview() }
function openAccount(p){resetJournalAccount();profile=p;state=read(key(),{notes:[],queue:[],conflicts:[],acks:[]});for(const x of ['notes','queue','conflicts','acks'])if(!Array.isArray(state[x]))state[x]=[];if(!Array.isArray(state.videos))state.videos=[];state.profile=p;if($('memorySort'))$('memorySort').value=memorySort();saveLocal();show();updateVideoUsage()}
$('loginForm').addEventListener('submit',async e=>{e.preventDefault();if(!configured)return message('loginStatus','Setup is required. Follow the included setup guide.');$('signIn').disabled=true;message('loginStatus','Signing in…');try{const s=await raw('/auth/v1/token?grant_type=password',{method:'POST',body:{email:$('email').value.trim(),password:$('password').value}});epoch++;authSave(s);const p=await getProfile();$('password').value='';openAccount(p);message('loginStatus','')}catch(err){session=null;localStorage.removeItem(AUTH);message('loginStatus',err.message||'Could not sign in.')}finally{$('signIn').disabled=false}});
$('logout').addEventListener('click',async()=>{if(videoBusy()||videoPending.size||videoDraft||videoSelected)return message('pushStatus','Finish or cancel your video before signing out.');if(journalBusy||journalPhotoBusy)return message('pushStatus','Wait for your journal note to finish saving or preparing.');if(journalEditing||$('journalText')?.value||journalPhotoDraft)if(!confirm(rtJournalDraft&&!journalEditing?'Your backed-up journal draft or retry information remains on this device. Unsaved attachments may be lost. Sign out anyway?':'An unsaved journal note will be cleared. Sign out anyway?'))return;if(busy)return message('pushStatus','Sync in progress. Try again when it finishes.');if(state.queue.length||state.conflicts.length){if(!confirm('You have unsynced changes. Sign out anyway? They remain on this device until you sign back in.'))return;}if(!confirm('Sign out? Reminders on this device will be disabled if possible.'))return;$('logout').disabled=true;try{const reg=await navigator.serviceWorker?.getRegistration();const sub=await reg?.pushManager.getSubscription();if(sub){try{await api('rt_subscriptions?endpoint=eq.'+encodeURIComponent(sub.endpoint)+'&user_id=eq.'+session.user.id,{method:'DELETE'})}catch{}await sub.unsubscribe().catch(()=>{});}if(true)await raw('/auth/v1/logout?scope=local',{method:'POST',token:await token()}).catch(()=>{});}catch{}finally{epoch++;rtClear();resetJournalAccount();releasePosters();if($('videoDialog')?.open)$('videoDialog').close();closeVideo();inlineRenderGeneration++;inlineObserver?.disconnect();inlineObserver=null;lastRenderKey=null;session=null;profile=null;try{localStorage.removeItem(AUTH)}catch{}state={notes:[],queue:[],conflicts:[],acks:[]};if($('memoryDialog')?.open)$('memoryDialog').close();clearDialog();reset();$('notes').replaceChildren();$('conflictList').replaceChildren();$('app').hidden=true;$('login').hidden=false;$('logout').disabled=false;message('loginStatus','Signed out.')}});
function localDate(iso){if(!iso)return '';const d=new Date(iso);if(isNaN(d))return '';const p=x=>String(x).padStart(2,'0');return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`}
function stamp(iso){return new Date(iso).toLocaleString(undefined,{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'})}
function reset(){rtDraftLoaded=false;if($('rtDraftStatus'))rtDraftStatus('');if($('rtDiscardDraft'))$('rtDiscardDraft').hidden=true;if($('unfinished')){$('unfinished').checked=false;$('unfinished').disabled=false;}editing=null;editSnapshot=null;clearPhotoDraft();clearVideoDraft();$('entry').reset();$('visibility').disabled=false;$('extra').open=false;rtDueRefresh();message('entryHeading','Quick memory');message('save','Save memory');$('cancel').hidden=true}
function edit(r,restoring=false){if(!restoring&&rtEditDrafts.memory){rtEditResume('memory');return}if(!restoring&&editing&&editing!==r.id&&!confirm('Replace the visible memory edit? Unsaved media or text not kept on this device may be lost.'))return;editing=r.id;rtDraftLoaded=false;rtDraftStatus('');editSnapshot={...r};$('memory').value=r.body;$('audience').value=r.audience;$('visibility').value=r.visibility;$('visibility').disabled=!(r.unfinished&&r.owner_id===session.user.id&&r.visibility==='private');if($('unfinished')){$('unfinished').checked=!!r.unfinished;$('unfinished').disabled=r.owner_id!==session.user.id;} $('category').value=r.category;$('due').value=localDate(r.due_at);$('pin').checked=r.pinned;if($('originalDate'))$('originalDate').value=r.original_date||'';if($('favorite'))$('favorite').checked=!!r.favorite;clearPhotoDraft();clearVideoDraft();showPhotoDraft(r);showVideoEdit(r);$('extra').open=!!(r.due_at||r.pinned||r.favorite||r.original_date||r.has_photo||videoMeta(r.id)||r.category!=='Memory');rtDueRefresh();message('entryHeading','Edit memory');message('save','Save changes');$('cancel').hidden=false;rtScreen('capture');$('entryHeading').scrollIntoView({block:'start',behavior:'smooth'});$('memory').focus()}
function enqueue(r,base){if(base===0&&r.photo_data===undefined)r={...r,has_photo:false};const data={visibility:r.visibility,body:r.body,audience:r.audience,category:r.category,due_at:r.due_at,pinned:r.pinned,done:r.done,deleted:r.deleted};if(r.original_date!==undefined)data.original_date=r.original_date;if(r.favorite!==undefined)data.favorite=!!r.favorite;if(r.photo_data!==undefined)data.photo_data=r.photo_data;if(r.owner_id===session.user.id&&(r.unfinished||state.notes.some(n=>n.id===r.id&&n.unfinished))){data.unfinished=!!r.unfinished&&!r.deleted;data.unfinished_remind_at=data.unfinished?r.unfinished_remind_at||new Date(Date.now()+4*60*60*1000).toISOString():null;}state.queue.push({id:r.id,op:uuid(),base,data});const at=state.notes.findIndex(n=>n.id===r.id);const next={...r,revision:base+1,updated_at:new Date().toISOString()};if(at<0)state.notes.push(next);else state.notes[at]=next;const ok=saveLocal();render();message('entryStatus',ok?'Saved on this device.':'Saved in memory only — export now.');return ok}
$('entry').addEventListener('submit',e=>{e.preventDefault();if(photoBusy||videoPreparing)return message('entryStatus','Wait for the attachment to finish preparing.');if(videoSelected&&!videoDraft)return message('entryStatus','Tap Prepare video first, or cancel the video.');if(videoDraft&&!true)return message('entryStatus','Connect to the internet before saving your video.');if(photoDraft&&photoDraft.length+state.queue.reduce((sum,q)=>sum+(q.data.photo_data?.length||0),0)>1000000)return message('entryStatus','Sync your waiting photos before adding another one.');const old=editing?editSnapshot:null;if(!old&&rtDraft&&state.notes.some(n=>n.id===rtDraft.id))return message('entryStatus','This draft has already been queued. Sync or export before starting another memory.');const hasPhoto=photoDraft!==undefined?!!photoDraft:!!old?.has_photo;const body=$('memory').value.trim()||(hasPhoto?'Photo memory':(videoDraft||videoMeta(old?.id))?'Video memory':'');if(!body)return message('entryStatus','Write a memory or choose a photo or video.');if(editing&&!old)return message('entryStatus','This memory was removed. Copy your text and start a new memory.');const due=$('due').value?new Date($('due').value):null;if(due&&isNaN(due))return message('entryStatus','Choose a valid reminder date.');const draft={...old,id:old?.id||rtDraft?.id||uuid(),owner_id:old?.owner_id||session.user.id,visibility:old?.visibility||$('visibility').value,body,audience:$('audience').value,category:$('category').value,due_at:due?.toISOString()||null,pinned:$('pin').checked,done:old?.done||false,deleted:false,created_at:old?.created_at||new Date().toISOString(),...($('originalDate')?{original_date:$('originalDate').value||null}:{}),...($('favorite')?{favorite:$('favorite').checked}:{}),...(photoDraft!==undefined?{photo_data:photoDraft,has_photo:!!photoDraft}:{})};if((!old||old.owner_id===session.user.id)&&($('unfinished')?.checked||old?.unfinished)){draft.unfinished=!!$('unfinished').checked;draft.unfinished_remind_at=draft.unfinished?(old?.unfinished?old.unfinished_remind_at:new Date(Date.now()+4*60*60*1000).toISOString()):null;if(old?.unfinished&&old.visibility==='private'){if(draft.unfinished&&$('visibility').value==='shared')return message('entryStatus','To share this private entry, uncheck Finish this later and save.');if(!draft.unfinished)draft.visibility=$('visibility').value;}}const latest=old&&state.notes.find(n=>n.id===old.id);if(videoDraft&&old&&(!latest||latest.deleted||latest.revision!==old.revision))return message('entryStatus','The memory changed elsewhere. Copy your text and choose the video again after syncing.');if(old&&(!latest||latest.deleted||latest.revision!==old.revision)){state.conflicts.push({id:uuid(),note:draft,reason:'The memory changed while you were editing it.'});if(!saveLocal()){state.conflicts.pop();return message('entryStatus','Could not preserve the conflict. Your text is still here.')}rtEditRemove('memory');message('entryStatus','Your edit is preserved in Changes need your attention.');}else {const beforeQueue=old?[...state.queue]:null,beforeNotes=old?[...state.notes]:null;const durable=enqueue(draft,old?.revision||0);if(old){if(!durable){state.queue=beforeQueue;state.notes=beforeNotes;render();return message('entryStatus','Could not save changes on this device. Your edit is still here; try again after freeing storage.')}rtEditRemove('memory')}if(!old&&durable&&rtDraft)rtDraftRemove();if(videoDraft)queueVideo(draft.id,videoDraft)}reset();if(old)rtDraftRestore();filter='all';$('search').value='';setFilter('all');sync()});
$('cancel').onclick=()=>{if(editing&&rtEditDrafts.memory&&(!confirm('Discard unfinished changes to this memory? The saved memory will stay unchanged.')||!rtEditRemove('memory')))return;reset();rtDraftRestore();message('entryStatus','Edit canceled.')};
function change(r,patch){const old=state.notes.find(n=>n.id===r.id&&!n.deleted);if(!old)return;enqueue({...old,...patch},old.revision);sync()}
function isHeartPhoto(r){return r.has_photo===true&&typeof r.body==='string'&&r.body.includes('🥰')}
function setFilter(f){filter=f;document.querySelectorAll('[data-filter]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.filter===f)));render()}
const MEMORY_SORTS=['recent','memory-newest','memory-oldest','added-newest','added-oldest'];
function memorySort(){return MEMORY_SORTS.includes(state.sortOrder)?state.sortOrder:'recent'}
function addedTime(r){const time=Date.parse(r.created_at||r.updated_at);return Number.isFinite(time)?time:0}
function memoryDay(r){if(validDate(r.original_date))return r.original_date;const d=new Date(addedTime(r));return [String(d.getFullYear()).padStart(4,'0'),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')}
function compareMemories(a,b,order){
 if(order==='recent'&&filter==='reminders')return (a.due_at||'9999').localeCompare(b.due_at||'9999');
 const group=Number(a.done)-Number(b.done)||Number(b.pinned)-Number(a.pinned);
 if(group)return group;
 if(order==='recent')return (b.updated_at||'').localeCompare(a.updated_at||'');
 const direction=order.endsWith('oldest')?1:-1;
 const byDate=order.startsWith('memory')?memoryDay(a).localeCompare(memoryDay(b)):addedTime(a)-addedTime(b);
 return direction*(byDate||addedTime(a)-addedTime(b)||String(a.id).localeCompare(String(b.id)));
}
$('filters').onclick=e=>{if(e.target.dataset.filter)setFilter(e.target.dataset.filter)};$('search').oninput=render;
if($('memorySort'))$('memorySort').onchange=()=>{if(!profile)return;state.sortOrder=MEMORY_SORTS.includes($('memorySort').value)?$('memorySort').value:'recent';saveLocal();render()};
function ownUnfinished(){return state.notes.filter(r=>!r.deleted&&r.unfinished&&r.owner_id===session?.user.id)}
function renderUnfinished(){const list=ownUnfinished(),due=list.filter(r=>r.unfinished_remind_at&&Date.parse(r.unfinished_remind_at)<=Date.now());if(!$('unfinishedStatus'))return;$('unfinishedStatus').hidden=!list.length;$('viewUnfinished').hidden=!list.length;message('unfinishedStatus',list.length?list.length+' unfinished '+(list.length===1?'entry':'entries')+(due.length?' · '+due.length+' ready to revisit':''):'');}
function snoozeUnfinished(r){if(r.owner_id!==session.user.id||!r.unfinished)return;change(r,{unfinished_remind_at:new Date(Date.now()+4*60*60*1000).toISOString()})}
if($('quickCapture'))$('quickCapture').onclick=()=>{rtScreen('capture');$('entryHeading').scrollIntoView({block:'start'});$('memory').focus()};
if($('viewUnfinished'))$('viewUnfinished').onclick=()=>{rtScreen('memories');if($('search'))$('search').value='';setFilter('unfinished');$('notes').scrollIntoView({block:'start'})};
function render(){if(!profile)return;renderUnfinished();rtUpdateHome();const q=$('search').value.trim().toLowerCase();const order=memorySort();const renderKey=JSON.stringify([epoch,q,filter,order,true,state.notes,state.queue.map(x=>[x.id,x.op]),state.acks,state.conflicts,state.videos,[...videoPending].map(([id,v])=>[id,v.status,v.error])]);if(lastRenderKey===renderKey)return;lastRenderKey=renderKey;inlineRenderGeneration++;releasePosters();inlineObserver?.disconnect();inlineObserver=null;const loaders=new Map();if(typeof IntersectionObserver==='function')inlineObserver=new IntersectionObserver((entries,observer)=>{for(const entry of entries){if(!entry.isIntersecting)continue;const load=loaders.get(entry.target);if(load){loaders.delete(entry.target);observer.unobserve(entry.target);load()}}},{rootMargin:'350px 0px'});const all=state.notes.filter(r=>!r.deleted);const pending=new Set(state.queue.map(x=>x.id));const shown=all.filter(r=>(filter==='all'||(filter==='pinned'&&r.pinned&&!r.done)||(filter==='reminders'&&!r.done&&(r.due_at||r.category==='Reminder'))||(filter==='mine'&&r.visibility==='private')||(filter==='unfinished'&&r.unfinished&&r.owner_id===session.user.id)||(filter==='done'&&r.done)||(filter==='favorites'&&r.favorite)||(filter==='heart-photos'&&isHeartPhoto(r))||(filter==='silly'&&r.category==='Random silliness'))&&(!q||[r.body,r.audience,r.category,r.due_at,r.original_date].join(' ').toLowerCase().includes(q)));shown.sort((a,b)=>compareMemories(a,b,order));message('count',`${shown.length} of ${all.length}`);const wrap=$('notes');wrap.replaceChildren();if(!shown.length)wrap.append(node('p',filter==='heart-photos'&&!q?'Add 🥰 to the text of a photo memory to see it here.':all.length?'No matching memories.':'No memories yet. Save something you want to remember.','empty'));
for(const r of shown){const el=node('article',undefined,'note'+(r.pinned?' pinned':'')+(r.done?' done':'')+(r.unfinished?' unfinished':'')),meta=node('div',undefined,'meta');for(const t of [r.visibility==='private'?'Only me':'Shared (simulated)',r.audience,r.category,r.favorite?'⭐ Favorite':null,pending.has(r.id)?'Not synced':null,r.done?'Done':null].filter(Boolean))meta.append(node('span',t,'tag'));if(r.unfinished)meta.append(node('span','Unfinished','tag unfinished-tag'));el.append(meta,node('p',r.body,'body'));if(r.original_date)el.append(node('p','Happened: '+dateOnly(r.original_date),'date'));if(r.has_photo){const attachment=inlineAttachment(r);el.append(attachment.container);if(inlineObserver){loaders.set(attachment.container,attachment.load);inlineObserver.observe(attachment.container)}else attachment.load();}const savedVideo=videoMeta(r.id),waitingVideo=videoPending.get(r.id);if(savedVideo){const media=inlineVideo(r,savedVideo);el.append(media.container);if(inlineObserver){loaders.set(media.container,media.load);inlineObserver.observe(media.container)}else media.load();}if(waitingVideo)el.append(pendingVideoCard(r.id,waitingVideo));if(r.due_at)el.append(node('p','Reminder: '+stamp(r.due_at),'due'+(!r.done&&Date.parse(r.due_at)<Date.now()?' overdue':'')));el.append(node('p',`Added by ${r.owner_id===session.user.id?'you':profile.name==='Sample user'?'Example partner':'Sample user'} · ${stamp(r.created_at)}`,'date'));if(r.visibility==='shared'){const a=state.acks.filter(x=>x.note_id===r.id);const other=a.some(x=>x.user_id!==session.user.id);const mine=a.some(x=>x.user_id===session.user.id);el.append(node('p',`Acknowledged: ${[mine?'you':null,other?(profile.name==='Sample user'?'Example partner':'Sample user'):null].filter(Boolean).join(', ')||'not yet'}`,'small'));}
const actions=node('div',undefined,'actions');actions.append(btn('Edit',()=>edit(r)),btn(r.pinned?'Unpin':'Pin',()=>change(r,{pinned:!r.pinned})),btn(r.favorite?'★ Unfavorite':'☆ Favorite',()=>change(r,{favorite:!r.favorite})),btn(r.done?'Reopen':'Mark done',()=>change(r,{done:!r.done})));if(rtCanRepeatReminder(r))actions.append(btn('Remind me again',()=>rtRepeatReminder(r.id)));if(r.unfinished&&r.owner_id===session.user.id){actions.append(btn('Finish entry',()=>{edit(r);$('unfinished').checked=false;}),btn('Snooze 4 hours',()=>snoozeUnfinished(r)));}if(rtCalendarEligible(r)&&filter==='reminders'){const calendar=btn('Add to calendar',()=>rtCalendarOpen(r.id),'rt-feature-btn rt-calendar-action');calendar.setAttribute('data-rt-feature','reminders');calendar.setAttribute('data-rt-button-key','home:reminders');calendar.textContent='';calendar.append(node('span','Add to calendar'));rtStyleButton(calendar);actions.append(calendar)}if(r.visibility==='shared'&&!pending.has(r.id)&&!state.acks.some(x=>x.note_id===r.id&&x.user_id===session.user.id))actions.append(btn('Acknowledge',()=>ack(r)));actions.append(btn('Delete',()=>{if(confirm('Delete this memory for everyone who can see it?')){deleteMemoryWithVideo(r)}},'danger'));el.append(actions);wrap.append(el)}renderConflicts()}
// Calendar handoff: an explicit local export, not a live account connection.
let rtCalendarNote=null;
function rtCalendarEligible(r){return !!(session&&profile&&r&&!r.deleted&&!r.done&&r.due_at&&Number.isFinite(Date.parse(r.due_at))&&(r.visibility==='private'?r.owner_id===session.user.id:r.visibility==='shared'&&(r.audience==='Both of us'||r.audience===profile.name)))}
function rtIcsEscape(value){return String(value).replace(/\\/g,'\\\\').replace(/\r\n|\r|\n/g,'\\n').replace(/;/g,'\\;').replace(/,/g,'\\,')}
function rtIcsFold(line){let result='',bytes=0;for(const ch of line){const n=ch.codePointAt(0),size=n<=127?1:n<=2047?2:n<=65535?3:4;if(bytes+size>75){result+='\r\n ';bytes=1}result+=ch;bytes+=size}return result}
function rtIcsDate(value){const d=new Date(value);if(!Number.isFinite(d.getTime()))throw Error('Invalid calendar date');return d.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z')}
function rtCalendarIcs(r,title,now=new Date()){
 if(!rtCalendarEligible(r)||!/^[a-zA-Z0-9-]{1,100}$/.test(r.id))throw Error('Reminder unavailable');
 const label=String(title||'').trim().slice(0,240)||'Remember Together reminder';
 return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Remember Together//Calendar export//EN','CALSCALE:GREGORIAN','BEGIN:VEVENT','UID:'+r.id+'@remember-together.invalid','DTSTAMP:'+rtIcsDate(now),'DTSTART:'+rtIcsDate(r.due_at),'SUMMARY:'+rtIcsEscape(label),'END:VEVENT','END:VCALENDAR'].map(rtIcsFold).join('\r\n')+'\r\n';
}
// Connection-direction policy preview. No provider connections or data access yet.
const RT_SYNC_DIRECTIONS=[['off','Off'],['import','Import only'],['export','Export only'],['both','Two-way sync']];
const RT_SYNC_SAMPLE=[{id:'sample-apple',name:'Apple Calendar · Example account',calendars:[{id:'personal',name:'Personal calendar',read:true,write:true},{id:'appointments',name:'Appointments',read:true,write:false}]},{id:'sample-google',name:'Google Calendar · Example account',calendars:[{id:'personal',name:'Personal calendar',read:true,write:true},{id:'together',name:'Remember Together',read:true,write:true}]}];
let rtSyncPreview=false,rtSyncChoices=new Map();
function rtSyncPolicyKey(account,calendar=null){return JSON.stringify([account,calendar])}
function rtSyncPolicyChoice(choices,account,calendar=null){const value=choices.get(rtSyncPolicyKey(account,calendar));return RT_SYNC_DIRECTIONS.some(([v])=>v===value)?value:calendar===null?'off':'inherit'}
function rtSyncPolicyEffective(choices,account,calendar){const specific=rtSyncPolicyChoice(choices,account,calendar.id),mode=specific==='inherit'?rtSyncPolicyChoice(choices,account):specific;if((mode==='import'||mode==='both')&&!calendar.read||(mode==='export'||mode==='both')&&!calendar.write)return 'off';return mode}
function rtSyncPolicySelect(label,options,value,onChange){const wrap=node('label',undefined,'rt-sync-field'),select=node('select');select.setAttribute('aria-label',label);wrap.append(node('span',label));for(const [v,t,disabled] of options){const option=node('option',t);option.value=v;option.disabled=!!disabled;select.append(option)}select.value=value;select.addEventListener('change',()=>onChange(select.value));wrap.append(select);return wrap}
function rtSyncPreviewRender(){
 const host=$('rtSyncExample');if(!host)return;host.hidden=!rtSyncPreview;host.replaceChildren();message('rtSyncPreviewButtonLabel',rtSyncPreview?'Close sample settings':'Try sample settings');
 if(!rtSyncPreview)return;
 for(const a of RT_SYNC_SAMPLE){
  const section=node('section',undefined,'rt-sync-account');section.append(node('h3',a.name));
  const effective=[];
  const refresh=()=>{for(const c of effective){const mode=rtSyncPolicyEffective(rtSyncChoices,a.id,c.calendar);const own=rtSyncPolicyChoice(rtSyncChoices,a.id,c.calendar.id);const requested=own==='inherit'?rtSyncPolicyChoice(rtSyncChoices,a.id):own;c.status.textContent='Effective: '+RT_SYNC_DIRECTIONS.find(([v])=>v===mode)[1]+(mode==='off'&&requested!=='off'?' · Permission unavailable':'')}};
  section.append(rtSyncPolicySelect('Account default',RT_SYNC_DIRECTIONS,rtSyncPolicyChoice(rtSyncChoices,a.id),value=>{if(RT_SYNC_DIRECTIONS.some(([v])=>v===value)){rtSyncChoices.set(rtSyncPolicyKey(a.id),value);refresh()}}));
  for(const calendar of a.calendars){
   const status=node('p','','small');status.setAttribute('role','status');
   const choices=[['inherit','Follow account default'],...RT_SYNC_DIRECTIONS.map(([v,t])=>[v,t,(v==='import'||v==='both')&&!calendar.read||(v==='export'||v==='both')&&!calendar.write])];
   section.append(rtSyncPolicySelect(calendar.name,choices,rtSyncPolicyChoice(rtSyncChoices,a.id,calendar.id),value=>{if(choices.some(([v,,disabled])=>v===value&&!disabled)){rtSyncChoices.set(rtSyncPolicyKey(a.id,calendar.id),value);refresh()}}),status);
   effective.push({calendar,status});
  }
  refresh();host.append(section);
 }
}
function rtSyncPreviewClear(){rtSyncPreview=false;rtSyncChoices.clear();if($('rtConnectedAccounts')){$('rtConnectedAccounts').open=false;rtSyncPreviewRender()}}
if($('rtSyncPreviewButton'))$('rtSyncPreviewButton').onclick=()=>{if(!session)return;rtSyncPreview=!rtSyncPreview;rtSyncPreviewRender()};
// My Day is a local agenda and recap, not proof that a planned activity occurred.
let rtDayPrefs=null,rtDayPrep={},rtDayLinks={},rtDaySeen={},rtDayRows=[],rtDayJournalState='idle',rtDayRequest=0,rtDayChanges=[];
function rtDayKey(kind){return PREFIX+'my-day:'+kind+':'+session.user.id}
function rtDayDefaults(){return {home:true,plan:true,recap:true,prep:true,links:true,changes:true}}
function rtDayNormalize(v){const d=rtDayDefaults();for(const k of Object.keys(d))if(typeof v?.[k]==='boolean')d[k]=v[k];return d}
function rtDayLoad(){
 if(!session||!$('rtDayDialog'))return;rtDayPrefs=rtDayNormalize(read(rtDayKey('prefs'),null));rtDayPrep=read(rtDayKey('prep'),{})||{};rtDayLinks=read(rtDayKey('links'),{})||{};rtDaySeen=read(rtDayKey('seen'),{})||{};
 for(const k of Object.keys(rtDayPrefs))$('rtDayPref'+k).checked=rtDayPrefs[k];rtDayHome();
}
function rtDayStore(kind,value){try{localStorage.setItem(rtDayKey(kind),JSON.stringify(value));return true}catch{return false}}
function rtDayHome(){if($('rtDayHome'))$('rtDayHome').hidden=!rtDayPrefs?.home||!!rtSimple?.active;if($('rtNoticeHome'))$('rtNoticeHome').hidden=!!rtSimple?.active}
function rtDayClear(){rtDayRequest++;rtDayPrefs=null;rtDayPrep={};rtDayLinks={};rtDaySeen={};rtDayRows=[];rtDayChanges=[];rtDayJournalState='idle';if(!$('rtDayDialog'))return;if($('rtDayDialog').open)$('rtDayDialog').close();$('rtDayHome').hidden=true;$('rtDayPlan').replaceChildren();$('rtDayRecap').replaceChildren();$('rtDayChangeList').replaceChildren();message('rtDayStatus','');message('rtDayPrefStatus','');$('rtDaySettings').open=false}
function rtDayDate(value){if(typeof value!=='string'||!value)return '';const d=new Date(value);return Number.isFinite(d.getTime())?journalDayValue(d):''}
function rtDayNotes(day){
 const notes=rtVisibleNotes(),scheduled=notes.filter(r=>!r.unfinished&&rtDayDate(r.due_at)===day&&(r.visibility==='private'?r.owner_id===session.user.id:r.audience==='Both of us'||r.audience===profile?.name));
 const memories=notes.filter(r=>!r.unfinished&&!r.due_at&&(r.original_date||rtDayDate(r.created_at))===day);
 return {scheduled:scheduled.sort((a,b)=>Date.parse(a.due_at)-Date.parse(b.due_at)),memories};
}
function rtDaySnapshot(day,rows){
 // ID and time only; never store reminder text or reveal vanished private entries.
 const prev=Object.hasOwn(rtDaySeen,day)?rtDaySeen[day]:null,now=Object.fromEntries(rows.map(r=>[r.id,r.due_at]));
 if(!prev)rtDayChanges=['First view of this day. Future observed changes will appear here.'];
 if(prev&&typeof prev==='object'){const changes=[];for(const [id,time] of Object.entries(now)){if(!Object.hasOwn(prev,id))changes.push('A reminder was added to this day.');else if(prev[id]!==time)changes.push('A reminder time changed: '+stamp(time));}for(const id of Object.keys(prev))if(!Object.hasOwn(now,id))changes.push('A previously listed reminder is no longer on this day.');if(changes.length)rtDayChanges=changes}
 const next={...rtDaySeen,[day]:now};for(const k of Object.keys(next).sort().slice(0,Math.max(0,Object.keys(next).length-14)))delete next[k];if(rtDayStore('seen',next))rtDaySeen=next;else message('rtDayStatus','Could not save schedule-change history on this device.');
}
function rtDayAction(label,fn){const b=btn('',fn,'rt-feature-btn rt-day-action');b.append(node('span',label));b.setAttribute('data-rt-feature','reminders');b.setAttribute('data-rt-button-key','home:reminders');rtStyleButton(b);return b}
function rtDayLinkView(r,day){
 const owner=session?.user.id,scope=epoch;const detail=node('details');detail.append(node('summary','Related memories'),node('p','Link an existing memory privately on this device. This does not share it or copy it to your calendar.','small'));
 const list=node('div'),select=node('select'),label=node('label','Choose a saved memory'),status=node('p','','small');select.setAttribute('aria-label','Choose a saved memory');status.setAttribute('role','status');label.append(select);
 const available=()=>rtVisibleNotes().filter(n=>!n.unfinished&&!n.due_at&&n.id!==r.id);
 const current=()=>Array.isArray(rtDayLinks[r.id])?rtDayLinks[r.id]:[];
 const update=(ids)=>{if(!session||session.user.id!==owner||epoch!==scope||!$('rtDayDialog').open||$('rtDayDate').value!==day||!rtDayNotes(day).scheduled.some(n=>n.id===r.id))return false;const value={...rtDayLinks,[r.id]:ids};if(!rtDayStore('links',value)){status.textContent='Could not save links on this device.';return false}rtDayLinks=value;return true};
 const refresh=()=>{
  const allowed=available(),ids=current();list.replaceChildren();select.replaceChildren();const prompt=node('option','Choose a memory…');prompt.value='';select.append(prompt);select.value='';
  for(const n of allowed.filter(n=>ids.includes(n.id))){const row=node('div',undefined,'rt-day-linked');row.append(node('p',n.body||'Photo memory','body'),btn('Remove link',()=>{if(update(current().filter(id=>id!==n.id))){refresh();status.textContent='Link removed. Memory unchanged.'}}));list.append(row)}
  if(!list.children.length)list.append(node('p','No visible linked memories yet.','small'));
  const choices=allowed.filter(n=>!ids.includes(n.id)).sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||'')));for(const n of choices.slice(0,100)){const option=node('option',(n.body||'Photo memory').slice(0,90));option.value=n.id;select.append(option)}
  if(choices.length>100)list.append(node('p','Showing the 100 most recent eligible memories for linking.','small'));
 };
 detail.append(list,label,rtDayAction('Link memory',()=>{const id=select.value;if(!id||!available().some(n=>n.id===id)||current().includes(id))return;if(update([...current(),id])){refresh();status.textContent='Memory linked on this device.'}}),status);refresh();return detail
}
function rtDayRender(observe=false,recapOnly=false){
 if(!session||!rtDayPrefs||!$('rtDayDialog')?.open)return;const day=$('rtDayDate').value;if(!/^\d{4}-\d{2}-\d{2}$/.test(day))return;
 const owner=session.user.id,scope=epoch,{scheduled,memories}=rtDayNotes(day),plan=$('rtDayPlan'),recap=$('rtDayRecap'),changes=$('rtDayChangeList');
 $('rtDayPlanSection').hidden=!rtDayPrefs.plan;$('rtDayRecapSection').hidden=!rtDayPrefs.recap;$('rtDayChangeSection').hidden=!rtDayPrefs.changes;
 if(observe&&rtDayPrefs.changes)rtDaySnapshot(day,scheduled);
 recap.replaceChildren();if(!recapOnly){plan.replaceChildren();changes.replaceChildren();
 if(!scheduled.length)plan.append(node('p','No Remember Together reminders scheduled for this day.','small'));
 for(const r of scheduled){
  const card=node('article',undefined,'rt-day-card');card.append(node('p',stamp(r.due_at)+' · '+(r.done?'Marked done':'Planned / reminder'),'small'),node('p',r.body||'Reminder','body'));
  if(rtDayPrefs.prep&&!r.done){
   const detail=node('details');detail.append(node('summary','Prepare for this reminder'));
   const label=node('label','What to bring, ask, or arrange (only on this device)'),input=node('textarea');input.maxLength=2000;input.value=Object.hasOwn(rtDayPrep,r.id)?String(rtDayPrep[r.id]?.text||''):'';input.setAttribute('aria-label','Private preparation notes');
   const leadLabel=node('label','Start getting ready'),lead=node('select');lead.setAttribute('aria-label','Preparation time');for(const [v,t] of [[0,'No countdown'],[15,'15 minutes before'],[30,'30 minutes before'],[60,'1 hour before'],[120,'2 hours before']]){const op=node('option',t);op.value=String(v);lead.append(op)}lead.value=String(rtDayPrep[r.id]?.lead||0);
   const status=node('p','','small');status.setAttribute('role','status');const describe=()=>{const n=Number(lead.value);status.textContent=n?'Get ready at '+stamp(new Date(Date.parse(r.due_at)-n*60000).toISOString())+' · visual cue only; no extra notification.':'No preparation time selected.'};describe();
   const persist=()=>{if(!session||session.user.id!==owner||epoch!==scope||!rtDayNotes(day).scheduled.some(n=>n.id===r.id&&!n.done)||!$('rtDayDialog').open||$('rtDayDate').value!==day)return;const n=Number(lead.value);if(![0,15,30,60,120].includes(n))return;const next={...rtDayPrep,[r.id]:{text:input.value.slice(0,2000),lead:n}};if(rtDayStore('prep',next)){rtDayPrep=next;describe();status.textContent+=' Saved on this device.'}else status.textContent='Could not save. Keep this screen open and copy your notes.'};const save=rtDayAction('Save preparation',persist);input.addEventListener('input',persist);lead.addEventListener('change',persist);
   label.append(input);leadLabel.append(lead);detail.append(label,leadLabel,save,status);card.append(detail)
  }
  if(rtDayPrefs.links)card.append(rtDayLinkView(r,day));
  plan.append(card);
 }}
 const recorded=[];for(const r of memories)recorded.push({time:r.original_date?null:r.created_at,label:r.original_date?'Memory dated this day':'Memory saved this day',text:r.body||'Photo memory',visibility:r.visibility});for(const r of rtDayRows)recorded.push({time:r.occurred_at,label:'Journal entry',text:r.body||'Photo note',visibility:r.visibility});recorded.sort((a,b)=>a.time===null?1:b.time===null?-1:Date.parse(a.time)-Date.parse(b.time));
 for(const r of recorded){const card=node('article',undefined,'rt-day-card');card.append(node('p',(r.time?stamp(r.time)+' · ':'')+r.label+' · '+(r.visibility==='private'?'Only me':'Shared (simulated)'),'small'),node('p',r.text,'body'));recap.append(card)}
 if(!recorded.length)recap.append(node('p','No recorded items available for this day.','small'));
 if(rtDayJournalState==='loading')recap.append(node('p','Loading journal entries…','small'));else if(rtDayJournalState==='offline'||rtDayJournalState==='error')recap.append(node('p','Journal entries unavailable. Connect and refresh; this recap may be incomplete.','small'));else if(rtDayJournalState==='limited')recap.append(node('p','First 100 journal entries shown. Open the journal for the full day.','small'));
 if(recapOnly)return;if(!rtDayChanges.length)changes.append(node('p','No changes observed since the previous My Day view.','small'));else for(const item of rtDayChanges)changes.append(node('p',item,'small'));
}
async function rtDayRefresh(){
 if(!session||!$('rtDayDialog').open)return;const day=$('rtDayDate').value;if(!/^\d{4}-\d{2}-\d{2}$/.test(day)){rtDayRequest++;$('rtDayPlan').replaceChildren();$('rtDayRecap').replaceChildren();$('rtDayChangeList').replaceChildren();message('rtDayStatus','Choose a valid day.');return}const user=session.user.id,captured=epoch,request=++rtDayRequest;rtDayRows=[];rtDayChanges=[];rtDayJournalState=true?'loading':'offline';message('rtDayStatus','Remember Together data only, using the reminders currently on this device. Connected calendars are not live yet.');rtDayRender(true);
 if(!true||!rtDayPrefs.recap)return;
 try{const [start,end]=journalDayBounds(day);const rows=await api('rt_journal_entries?select=id,owner_id,visibility,body,occurred_at&occurred_at=gte.'+encodeURIComponent(start)+'&occurred_at=lt.'+encodeURIComponent(end)+'&order=occurred_at.asc,id.asc&limit=101');
 if(captured!==epoch||request!==rtDayRequest||session?.user.id!==user||!$('rtDayDialog').open||$('rtDayDate').value!==day)return;
 const visible=journalVisibleRows(rows,'both','',user).filter(r=>rtDayDate(r.occurred_at)===day);rtDayRows=visible.slice(0,100);rtDayJournalState=visible.length>100?'limited':'ready';rtDayRender(false,true);
 }catch{if(captured===epoch&&request===rtDayRequest&&$('rtDayDialog').open){rtDayJournalState='error';rtDayRender(false,true)}}
}
function rtDayOpen(){if(!session||!rtDayPrefs||!$('rtDayDialog'))return;$('rtDayDate').value=journalDayValue();$('rtDayDialog').showModal();rtDayRefresh()}
if($('rtDayDialog')){
 $('rtDayHome').onclick=rtDayOpen;$('rtDayMore').onclick=rtDayOpen;$('rtDayClose').onclick=()=>$('rtDayDialog').close();$('rtDayRefresh').onclick=rtDayRefresh;$('rtDayDate').onchange=rtDayRefresh;$('rtDayDialog').addEventListener('close',()=>{rtDayRequest++;rtDayRows=[];$('rtDayPlan').replaceChildren();$('rtDayRecap').replaceChildren();$('rtDayChangeList').replaceChildren()});
 for(const k of Object.keys(rtDayDefaults()))$('rtDayPref'+k).onchange=()=>{if(!session||!rtDayPrefs)return;const next={...rtDayPrefs,[k]:$('rtDayPref'+k).checked};if(rtDayStore('prefs',next)){rtDayPrefs=next;rtDayHome();message('rtDayPrefStatus','Saved on this device.')}else{$('rtDayPref'+k).checked=rtDayPrefs[k];message('rtDayPrefStatus','Could not save preference.')}};
}
// Notification Center: consolidated status and navigation; never changes delivery policies.
let rtNoticeRequest=0;
function rtNoticeClear(){rtNoticeRequest++;if(!$('rtNoticeDialog'))return;if($('rtNoticeDialog').open)$('rtNoticeDialog').close();$('rtNoticeList').replaceChildren();message('rtNoticeDevice','');message('rtNoticeSummary','')}
function rtNoticeRows(now=Date.now()){
 if(!session||!profile)return [];
 const pending=new Set(state.queue.map(q=>q.id)),rows=rtVisibleNotes().filter(r=>rtCalendarEligible(r)&&!r.unfinished).map(r=>({id:r.id,body:r.body||'Reminder',when:r.due_at,kind:'Scheduled reminder',pending:pending.has(r.id)}));
 for(const r of ownUnfinished())if(Number.isFinite(Date.parse(r.unfinished_remind_at)))rows.push({id:r.id,body:r.body||'Unfinished entry',when:r.unfinished_remind_at,kind:'Unfinished entry',pending:pending.has(r.id)});
 return rows.filter(r=>Number.isFinite(Date.parse(r.when))).sort((a,b)=>Date.parse(a.when)-Date.parse(b.when)).map(r=>({...r,overdue:Date.parse(r.when)<=now}));
}
function rtNoticeRender(){
 if(!session||!$('rtNoticeDialog')?.open)return;
 const rows=rtNoticeRows(),filter=$('rtNoticeFilter').value||'all',list=$('rtNoticeList'),shown=rows.filter(r=>filter==='all'||filter==='due'&&r.overdue||filter==='upcoming'&&!r.overdue||filter==='unfinished'&&r.kind==='Unfinished entry');
 message('rtNoticeSummary',rows.filter(r=>r.overdue).length+' due · '+rows.filter(r=>!r.overdue).length+' upcoming');
 list.replaceChildren();if(!shown.length)list.append(node('p','No reminders in this view.','small'));
 for(const r of shown.slice(0,100)){const card=node('article',undefined,'rt-day-card');card.append(node('p',r.kind+' · '+(r.overdue?'Due or past due':'Upcoming')+(r.pending?' · Not yet synced':''),'small'),node('p',r.body,'body'),node('p',stamp(r.when),'date'));list.append(card)}
 if(shown.length>100)list.append(node('p','First 100 shown. Open Reminders for the full list.','small'));
}
async function rtNoticeDeviceStatus(){
 const request=++rtNoticeRequest,captured=epoch,user=session?.user.id;
 const active=()=>session?.user.id===user&&captured===epoch&&request===rtNoticeRequest&&$('rtNoticeDialog')?.open;
 if(!('Notification' in window)||!('serviceWorker' in navigator)||!('PushManager' in window)){message('rtNoticeDevice','Device notification support is not available in this view. On iPhone, try your installed Home Screen app.');return}
 const perm=Notification.permission;
 if(perm!=='granted'){message('rtNoticeDevice',perm==='denied'?'Notifications are blocked in device settings.':'Notification permission has not been granted.');return}
 message('rtNoticeDevice','Permission granted. Checking device subscription…');
 try{const reg=await navigator.serviceWorker.getRegistration(),sub=await reg?.pushManager?.getSubscription();if(active())message('rtNoticeDevice',sub?'Permission granted and device subscription found. Server registration and delivery are not confirmed here.':'Permission granted, but no device subscription was found.')}catch{if(active())message('rtNoticeDevice','Permission granted; could not check the device subscription.')}
}
function rtNoticeOpen(){if(!session||!$('rtNoticeDialog'))return;$('rtNoticeFilter').value='all';$('rtNoticeDialog').showModal();rtNoticeRender();rtNoticeDeviceStatus()}
if($('rtNoticeDialog')){
 $('rtNoticeHome').onclick=rtNoticeOpen;$('rtNoticeMore').onclick=rtNoticeOpen;$('rtNoticeClose').onclick=rtNoticeClear;$('rtNoticeFilter').onchange=rtNoticeRender;$('rtNoticeRefresh').onclick=()=>{rtNoticeRender();rtNoticeDeviceStatus()};
 $('rtNoticeDialog').addEventListener('close',()=>{rtNoticeRequest++;$('rtNoticeList').replaceChildren();message('rtNoticeDevice','')});
 $('rtNoticeReminders').onclick=()=>{rtNoticeClear();rtGo('reminders')};
 $('rtNoticeJournal').onclick=()=>{rtNoticeClear();rtGo('journal');$('journalReminderDetails').open=true;$('journalReminderDetails').scrollIntoView({block:'start'});if(journalReminderRevision===null)loadJournalReminder()};
 $('rtNoticeSettings').onclick=()=>{rtNoticeClear();rtGo('more');$('push').scrollIntoView({block:'center'});$('push').focus()};
}
// User-authored everyday routines: one visible step, explicit progress, safe resume.
let rtRoutineData={items:[],home:false,draft:null},rtRoutineActive=null,rtRoutineEdit=null,rtRoutineEditing=false,rtRoutineDraftSafe=true;
function rtRoutineKey(){return PREFIX+'guided-routines:'+session.user.id}
function rtRoutineNormalize(value){
 const items=Array.isArray(value?.items)?value.items:[],seen=new Set(),out=[];
 for(const r of items.slice(0,20)){
  if(!r||typeof r.id!=='string'||seen.has(r.id)||typeof r.title!=='string'||!r.title.trim()||!Array.isArray(r.steps))continue;
  const steps=r.steps.filter(x=>typeof x==='string'&&x.trim()).slice(0,30).map(x=>x.trim().slice(0,400));if(!steps.length)continue;
  const done=Number.isInteger(r.done)?Math.max(0,Math.min(r.done,steps.length)):0,cursor=Number.isInteger(r.cursor)?Math.max(0,Math.min(r.cursor,steps.length-1,done)):Math.min(done,steps.length-1);
  seen.add(r.id);out.push({id:r.id,title:r.title.trim().slice(0,100),steps,done,cursor});
 }
 const raw=value?.draft,draft=raw&&typeof raw.title==='string'&&typeof raw.steps==='string'&&(!raw.edit||out.some(r=>r.id===raw.edit))?{title:raw.title.slice(0,100),steps:raw.steps.slice(0,12030),edit:raw.edit||null}:null;return {home:value?.home===true,items:out,draft}
}
function rtRoutineLoad(){if(!session||!$('rtRoutineDialog'))return;rtRoutineData=rtRoutineNormalize(read(rtRoutineKey(),null));$('rtRoutineHomePref').checked=rtRoutineData.home;rtRoutineHome()}
function rtRoutineHome(){if($('rtRoutineHome'))$('rtRoutineHome').hidden=!rtRoutineData.home||!!rtSimple?.active;if($('rtRoutineResumeHome'))$('rtRoutineResumeHome').hidden=!rtRoutineData.draft}
function rtRoutineDraftWrite(){if(!session||!rtRoutineEditing)return;const draft={title:$('rtRoutineName').value.slice(0,100),steps:$('rtRoutineSteps').value.slice(0,12030),edit:rtRoutineEdit};rtRoutineDraftSafe=rtRoutineCommit({...rtRoutineData,draft});if(rtRoutineDraftSafe){rtRoutineHome();message('rtRoutineStatus','Unfinished routine setup kept on this device.')}else message('rtRoutineStatus','Could not keep this setup. Your text is still here; copy it before closing.')}
function rtRoutineDraftResume(){const d=rtRoutineData.draft;if(!d)return;rtRoutineActive=null;rtRoutineEditing=true;rtRoutineEdit=d.edit;rtRoutineDraftSafe=true;$('rtRoutineRemove').hidden=!d.edit;$('rtRoutineName').value=d.title;$('rtRoutineSteps').value=d.steps;rtRoutineRender();message('rtRoutineStatus','Your unfinished routine setup is ready to continue.');$('rtRoutineName').focus()}
function rtRoutineDraftDiscard(){if(!confirm('Discard this unfinished routine setup? Saved routines and progress will not change.'))return false;if(!rtRoutineCommit({...rtRoutineData,draft:null}))return false;rtRoutineHome();rtRoutineEditing=false;rtRoutineEdit=null;rtRoutineDraftSafe=true;return true}
function rtRoutineCommit(next){if(!session)return false;try{localStorage.setItem(rtRoutineKey(),JSON.stringify(next));rtRoutineData=next;return true}catch{message('rtRoutineStatus','Could not save on this device. Your previous progress remains unchanged.');return false}}
function rtRoutineClear(){rtRoutineData={items:[],home:false,draft:null};rtRoutineActive=null;rtRoutineEdit=null;rtRoutineEditing=false;rtRoutineDraftSafe=true;if(!$('rtRoutineDialog'))return;if($('rtRoutineDialog').open)$('rtRoutineDialog').close();$('rtRoutineList').replaceChildren();$('rtRoutineName').value='';$('rtRoutineSteps').value='';message('rtRoutineStep','');message('rtRoutineTitle','');message('rtRoutineProgress','');message('rtRoutineStatus','');message('rtRoutinePrefStatus','');$('rtRoutineHomePref').checked=false;$('rtRoutineSettings').open=false;$('rtRoutineHome').hidden=true;$('rtRoutineResumeHome').hidden=true}
function rtRoutineButton(label,fn){const b=btn('',fn,'rt-feature-btn rt-routine-action');b.append(node('span',label));b.setAttribute('data-rt-feature','capture');b.setAttribute('data-rt-button-key','home:capture');rtStyleButton(b);return b}
function rtRoutineRender(){
 if(!session||!$('rtRoutineDialog')?.open)return;
 const r=rtRoutineData.items.find(x=>x.id===rtRoutineActive),list=$('rtRoutineList');$('rtRoutineListSection').hidden=!!r||rtRoutineEditing;$('rtRoutineRunSection').hidden=!r||rtRoutineEditing;$('rtRoutineEditSection').hidden=!rtRoutineEditing;
 list.replaceChildren();$('rtRoutineResumeDraft').hidden=!rtRoutineData.draft;
 if(!r&&!rtRoutineEditing){
  if(!rtRoutineData.items.length)list.append(node('p','No routines yet. Create one to guide you through an everyday task.','small'));
  for(const item of rtRoutineData.items){const card=node('article',undefined,'rt-day-card');card.append(node('h3',item.title),node('p',item.done===item.steps.length?'Marked complete':item.done+' of '+item.steps.length+' steps marked done','small'),rtRoutineButton(item.done===item.steps.length?'Review routine':item.done?'Continue routine':'Start routine',()=>{rtRoutineActive=item.id;message('rtRoutineStatus','');rtRoutineRender()}),btn('Edit routine',()=>rtRoutineStartEdit(item.id)));list.append(card)}
 }
 if(r&&!rtRoutineEditing){
  message('rtRoutineTitle',r.title);message('rtRoutineProgress',r.done===r.steps.length?'Routine marked complete · '+r.done+' of '+r.steps.length+' steps':'Step '+(r.cursor+1)+' of '+r.steps.length+' · '+r.done+' marked done');message('rtRoutineStep',r.steps[r.cursor]);$('rtRoutineBack').disabled=r.cursor===0;$('rtRoutineNext').disabled=r.done===r.steps.length&&r.cursor===r.steps.length-1;message('rtRoutineNextLabel',r.cursor===r.steps.length-1?'Mark final step done':'Mark step done and continue');$('rtRoutineRestart').hidden=r.done===0&&r.cursor===0;
 }
}
function rtRoutineUpdate(fn){
 const r=rtRoutineData.items.find(x=>x.id===rtRoutineActive);if(!r)return;
 const next=fn(r);if(rtRoutineCommit({...rtRoutineData,items:rtRoutineData.items.map(x=>x.id===r.id?next:x)})){message('rtRoutineStatus',next.done===next.steps.length?'Routine marked complete.':'Progress saved on this device.');rtRoutineRender()}
}
function rtRoutineStartEdit(id=null,sample=false){
 if(rtRoutineData.draft){rtRoutineDraftResume();return false}const r=rtRoutineData.items.find(x=>x.id===id);rtRoutineDraftSafe=true;rtRoutineActive=null;rtRoutineEdit=r?.id||null;rtRoutineEditing=true;$('rtRoutineRemove').hidden=!r;$('rtRoutineName').value=r?.title||(sample?'Get ready for an appointment':'');$('rtRoutineSteps').value=r?.steps.join('\n')||(sample?'Check the appointment time.\nGather anything you need to bring.\nCheck your transportation plan.\nLeave when you are ready.':'');message('rtRoutineStatus','');rtRoutineRender();$('rtRoutineName').focus();return true
}
function rtRoutineSave(){
 if(!session||!rtRoutineEditing)return;const title=$('rtRoutineName').value.trim().slice(0,100),steps=$('rtRoutineSteps').value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
 if(!title||!steps.length||steps.length>30||steps.some(s=>s.length>400))return message('rtRoutineStatus','Enter a name and 1–30 short steps (400 characters or fewer each).');
 const old=rtRoutineData.items.find(x=>x.id===rtRoutineEdit);if(!old&&rtRoutineData.items.length>=20)return message('rtRoutineStatus','You can save up to 20 routines on this device.');
 const changed=!!old&&JSON.stringify(old.steps)!==JSON.stringify(steps);if(changed&&old.done&&!confirm('Changing these steps will reset this routine’s progress. Continue?'))return;
 const r={id:old?.id||uuid(),title,steps,done:old&&!changed?old.done:0,cursor:old&&!changed?old.cursor:0};
 if(rtRoutineCommit({...rtRoutineData,draft:null,items:old?rtRoutineData.items.map(x=>x.id===old.id?r:x):[...rtRoutineData.items,r]})){rtRoutineEditing=false;rtRoutineEdit=null;rtRoutineDraftSafe=true;rtRoutineHome();rtRoutineActive=r.id;message('rtRoutineStatus','Routine saved on this device.');rtRoutineRender()}
}
function rtRoutineLeaveEditor(){if(!rtRoutineEditing)return true;if(!rtRoutineDraftSafe&&!confirm('Leave without keeping this setup? Saved routines and progress will not change.'))return false;rtRoutineEditing=false;rtRoutineEdit=null;return true}
function rtRoutineOpen(){if(!session||!$('rtRoutineDialog'))return;rtRoutineActive=null;rtRoutineEditing=false;rtRoutineEdit=null;message('rtRoutineStatus','');$('rtRoutineDialog').showModal();rtRoutineRender()}
if($('rtRoutineDialog')){
 $('rtRoutineHome').onclick=rtRoutineOpen;$('rtRoutineResumeHome').onclick=()=>{rtRoutineOpen();rtRoutineDraftResume()};$('rtRoutineResumeDraft').onclick=rtRoutineDraftResume;for(const id of ['rtRoutineName','rtRoutineSteps'])$(id).addEventListener('input',rtRoutineDraftWrite);$('rtRoutineMore').onclick=rtRoutineOpen;$('rtRoutineNew').onclick=()=>rtRoutineStartEdit();$('rtRoutineSample').onclick=()=>rtRoutineStartEdit(null,true);$('rtRoutineSave').onclick=rtRoutineSave;
 $('rtRoutineRemove').onclick=()=>{if(!session||!rtRoutineEditing||!rtRoutineEdit)return;if(!confirm('Remove this saved routine and its progress from this device?'))return;if(rtRoutineCommit({...rtRoutineData,draft:null,items:rtRoutineData.items.filter(x=>x.id!==rtRoutineEdit)})){rtRoutineEditing=false;rtRoutineEdit=null;rtRoutineHome();$('rtRoutineName').value='';$('rtRoutineSteps').value='';message('rtRoutineStatus','Routine removed.');rtRoutineRender()}};
 $('rtRoutineCancelEdit').onclick=()=>{if(rtRoutineDraftDiscard()){message('rtRoutineStatus','');rtRoutineRender()}};
 $('rtRoutineClose').onclick=()=>{if(rtRoutineLeaveEditor())$('rtRoutineDialog').close()};$('rtRoutineDialog').addEventListener('cancel',e=>{if(!rtRoutineLeaveEditor())e.preventDefault()});
 $('rtRoutinePause').onclick=()=>{rtRoutineActive=null;message('rtRoutineStatus','Progress stays saved on this device.');rtRoutineRender()};
 $('rtRoutineBack').onclick=()=>rtRoutineUpdate(r=>({...r,cursor:Math.max(0,r.cursor-1)}));
 $('rtRoutineNext').onclick=()=>rtRoutineUpdate(r=>({...r,done:Math.max(r.done,r.cursor+1),cursor:Math.min(r.steps.length-1,r.cursor+1)}));
 $('rtRoutineRestart').onclick=()=>{if(confirm('Start this routine again from step one?'))rtRoutineUpdate(r=>({...r,cursor:0,done:0}))};
 $('rtRoutineHomePref').onchange=()=>{if(!session)return;const next={...rtRoutineData,home:$('rtRoutineHomePref').checked};if(rtRoutineCommit(next)){rtRoutineHome();message('rtRoutinePrefStatus','Preference saved on this device.')}else{$('rtRoutineHomePref').checked=rtRoutineData.home;message('rtRoutinePrefStatus','Could not save preference.')}};
}
// Opt-in private, device-only aids. Records are user-entered, not inferred.
const RT_AIDS={
 location:{title:'Where did I put it?',intro:'Save a place you remember putting something. The app cannot know where it is now.',fields:['Item','Last known place','Optional detail'],required:2,action:'Save location'},
 completion:{title:'Did I already do that?',intro:'Record an activity after you have actually done it. The record is your own report, not proof or a medication log.',fields:['Activity','Optional detail'],required:1,action:'Record as done'},
 last:{title:'When was the last time?',intro:'Search activities you marked done. No matching record means unknown, not that the activity never happened.',fields:[],action:''},
 voice:{title:'Voice memory recorder',intro:'Record a short voice memory, listen, then choose whether to save it. Microphone access is requested only when you tap Record.',voice:true},
 people:{title:'People I know',intro:'Your personal reference cards; save only information you are comfortable keeping on this device.',fields:['Name','How I know them','What I want to remember'],required:1,action:'Save person'},
 unload:{title:'Mental unloading',intro:'Write what is on your mind. You can choose a type later; this does not create reminders or journal entries automatically.',fields:['Thought or idea','Optional detail'],required:1,action:'Save thought',categories:['Unsorted','Note','Task','Reminder idea','Idea']},
 start:{title:'Help me get started',intro:'Create a short, editable routine around one next action.',routine:true},
 depart:{title:'Before I leave',intro:'Create a reusable departure checklist. Edit the steps to suit your outing.',routine:true},
 waiting:{title:'Waiting for',intro:'Keep a list of things you are expecting. Mark them received when they arrive.',fields:['What I am waiting for','From whom or where','Optional follow-up detail'],required:1,action:'Save item'},
 decision:{title:'Decision assistant',intro:'Organize your own reasoning. The app does not recommend a choice or score your decisions.',fields:['Decision','Options and considerations','What matters to me','My decision or next step'],required:1,action:'Save decision'},
 energy:{title:'Mental energy mode',intro:'Choose a simpler layout for right now. Your usual layout settings stay unchanged. The selected level lasts until you exit or reopen; your Simplified Mode reopening preference still applies.',energy:true},
 energyplan:{title:'Plan for my energy',intro:'Plan demanding activities, lighter tasks and rest in your own words. This is a personal reference, not a medical recommendation or calendar event.',fields:['Day or recurring plan','More demanding activities / preferred times','Lighter activities / preferred times','Rest or quiet time'],required:1,action:'Save plan'},
 helps:{title:'What helps me',intro:'Keep personal preferences and strategies you choose to revisit. Nothing is shared automatically.',fields:['Situation','What helps me','What I prefer to avoid'],required:2,action:'Save strategy'},
 learning:{title:'Personal learning library',intro:'Store instructions and helpful discoveries in your own words.',fields:['Topic','Instructions or discovery','Optional source or context'],required:2,action:'Save reference'},
 express:{title:'Help me express myself',intro:'Give yourself time to organize a thought. You decide whether to share it outside this app.',fields:['What I want to talk about','What happened or what I noticed','How I feel or what I need','What I would like to say'],required:1,action:'Save draft'}
};
let rtAids={home:false,hidden:[],records:[],drafts:{},pins:[]},rtAidMode=null,rtAidEditing=null,rtAidDirty=false,rtAidDraftSafe=true,rtEnergyLayout=null;
function rtAidKey(){return PREFIX+'cognitive-aids:'+session.user.id}
function rtAidNormalize(v){
 const records=[],seen=new Set();const source=Array.isArray(v?.records)?v.records:[];
 for(const r of source.slice(0,2400)){
  if(!r||typeof r.id!=='string'||seen.has(r.id)||!Object.hasOwn(RT_AIDS,r.kind)||!RT_AIDS[r.kind].fields?.length||!Array.isArray(r.values))continue;
  const spec=RT_AIDS[r.kind],values=spec.fields.map((_,i)=>typeof r.values[i]==='string'?r.values[i].trim().slice(0,i?4000:200):'');
  if(values.slice(0,spec.required).some(x=>!x)||!Number.isFinite(Date.parse(r.at)))continue;
  seen.add(r.id);records.push({id:r.id,kind:r.kind,values,at:new Date(r.at).toISOString(),received:r.received===true,category:spec.categories?.includes(r.category)?r.category:'Unsorted'});
 }
 const drafts={};for(const [kind,spec] of Object.entries(RT_AIDS)){const d=v?.drafts?.[kind];if(!spec.fields?.length||!d||!Array.isArray(d.values))continue;const values=spec.fields.map((_,i)=>typeof d.values[i]==='string'?d.values[i].slice(0,i?4000:200):'');const editing=typeof d.editing==='string'&&records.some(r=>r.id===d.editing&&r.kind===kind)?d.editing:null;if(d.editing&&!editing)continue;if(values.some(x=>x.trim())||editing)drafts[kind]={values,editing,category:spec.categories?.includes(d.category)?d.category:'Unsorted'};}
 return {home:v?.home===true,hidden:Array.isArray(v?.hidden)?[...new Set(v.hidden.filter(x=>Object.hasOwn(RT_AIDS,x)))]:[],records,drafts,pins:Array.isArray(v?.pins)?[...new Set(v.pins.filter(x=>Object.hasOwn(RT_AIDS,x)))]:[]};
}
function rtAidLoad(){if(!session||!$('rtAidDialog'))return;rtAids=rtAidNormalize(read(rtAidKey(),null));$('rtAidHomePref').checked=rtAids.home;rtAidHome()}
function rtAidHome(){if($('rtAidHome'))$('rtAidHome').hidden=!rtAids.home||!!rtSimple?.active;if($('rtAidResumeHome'))$('rtAidResumeHome').hidden=!Object.keys(rtAids.drafts||{}).length;const grid=$('rtAidPins');if(grid){grid.replaceChildren();const pins=(rtAids.pins||[]).filter(k=>!rtAids.hidden.includes(k));grid.hidden=!rtSimple?.active||!pins.length;if(!grid.hidden)for(const k of pins)grid.append(rtAidButton(RT_AIDS[k].title,()=>{rtAidOpen();rtAidSelect(k)}))}}
function rtAidDraftWrite(){if(!session||!RT_AIDS[rtAidMode]?.fields?.length)return;rtAidDirty=true;$('rtAidDiscardDraft').hidden=false;const values=rtAidFields().map((el,i)=>el.value.slice(0,i?4000:200)),category=Array.from($('rtAidFields').children).find(el=>el.id==='rtAidCategory')?.value||'Unsorted';const drafts={...rtAids.drafts};if(values.some(x=>x.trim())||rtAidEditing)drafts[rtAidMode]={values,category,editing:rtAidEditing};else delete drafts[rtAidMode];rtAidDraftSafe=rtAidPersist({...rtAids,drafts});if(rtAidDraftSafe){rtAidHome();message('rtAidStatus','Unfinished entry kept on this device. Tap Save to finish.')}else message('rtAidStatus','Could not keep this draft. Your text is still here; copy it before closing.');}
function rtAidDraftRestore(){const d=rtAids.drafts?.[rtAidMode];if(!d)return;rtAidEditing=d.editing;rtAidFields().forEach((el,i)=>el.value=d.values[i]||'');const cat=Array.from($('rtAidFields').children).find(el=>el.id==='rtAidCategory');if(cat)cat.value=d.category;rtAidDirty=true;rtAidDraftSafe=true;$('rtAidDiscardDraft').hidden=false;if(d.editing){message('rtAidSaveLabel','Save changes');$('rtAidCancelEdit').hidden=false}message('rtAidStatus','Your unfinished entry is ready to continue.')}
function rtAidDiscardDraft(){if(!session||!rtAidMode)return;if(!confirm('Discard this unfinished entry? Saved records will not change.'))return;const drafts={...rtAids.drafts};delete drafts[rtAidMode];if(rtAidPersist({...rtAids,drafts})){rtAidResetForm();rtAidHome();message('rtAidStatus','Unfinished entry discarded.')}}
function rtAidPersist(next){if(!session)return false;try{localStorage.setItem(rtAidKey(),JSON.stringify(next));rtAids=next;return true}catch{message('rtAidStatus','Could not save on this device. Your previous records are unchanged.');return false}}
function rtAidClear(){rtVoiceReset();rtEnergyLayout=null;rtAids={home:false,hidden:[],records:[],drafts:{},pins:[]};rtAidMode=null;rtAidEditing=null;rtAidDirty=false;rtAidDraftSafe=true;if(!$('rtAidDialog'))return;if($('rtAidDialog').open)$('rtAidDialog').close();for(const id of ['rtAidMenu','rtAidFields','rtAidRecords','rtAidPreferences','rtAidPinPreferences','rtAidGuideText'])$(id).replaceChildren();$('rtAidSearch').value='';$('rtAidHomePref').checked=false;$('rtAidHome').hidden=true;$('rtAidResumeHome').hidden=true;$('rtAidPins').hidden=true;$('rtAidPins').replaceChildren();for(const id of ['rtAidTitle','rtAidIntro','rtAidStatus','rtAidPrefStatus'])message(id,'');$('rtAidSettings').open=false;$('rtAidGuide').open=false;message('rtDeviceBackupStatus','')}
function rtAidButton(label,fn){const b=btn('',fn,'rt-feature-btn rt-routine-action');b.append(node('span',label));b.setAttribute('data-rt-feature','capture');b.setAttribute('data-rt-button-key','home:capture');rtStyleButton(b);return b}
function rtAidCanLeave(){return !(rtAidDirty&&!rtAidDraftSafe||rtVoiceActive())||confirm('Leave without keeping these changes or recording?')}
function rtAidResetForm(){rtAidEditing=null;rtAidDirty=false;rtAidDraftSafe=true;const f=$('rtAidFields');f.replaceChildren();const spec=RT_AIDS[rtAidMode];if(!spec?.fields?.length)return;
 for(const [i,label] of spec.fields.entries()){const id='rtAidValue'+i,l=node('label',label+(i<spec.required?' (required)':'')),el=node(i===0?'input':'textarea');l.setAttribute('for',id);el.id=id;el.maxLength=i?4000:200;el.required=i<spec.required;el.addEventListener('input',rtAidDraftWrite);f.append(l,el)}
 if(spec.categories){const l=node('label','Type (optional)'),el=node('select');l.setAttribute('for','rtAidCategory');el.id='rtAidCategory';for(const cat of spec.categories){const o=node('option',cat);o.value=cat;el.append(o)}el.value='Unsorted';el.addEventListener('change',rtAidDraftWrite);f.append(l,el)}
 message('rtAidSaveLabel',spec.action);$('rtAidCancelEdit').hidden=true;$('rtAidDiscardDraft').hidden=true;
}
function rtAidFields(){return Array.from($('rtAidFields').children).filter(el=>el.id?.startsWith('rtAidValue'))}
function rtAidMenu(){rtVoiceReset();$('rtAidGuide').open=false;$('rtAidGuideText').replaceChildren();rtAidMode=null;rtAidEditing=null;rtAidDirty=false;$('rtAidMenu').hidden=false;$('rtAidPanel').hidden=true;$('rtAidFields').replaceChildren();$('rtAidRecords').replaceChildren();$('rtAidSearch').value='';message('rtAidTitle','');message('rtAidIntro','');$('rtAidMenu').replaceChildren();for(const [key,spec] of Object.entries(RT_AIDS)){if(!rtAids.hidden.includes(key)||rtAids.drafts?.[key]){const b=rtAidButton(spec.title,()=>rtAidSelect(key));if(rtAids.drafts?.[key])b.append(node('span','Unfinished entry','small'));$('rtAidMenu').append(b)}}if(!$('rtAidMenu').children.length)$('rtAidMenu').append(node('p','No tools are shown. Change this in settings.'))}
function rtAidGuide(key){
 const guides={location:['Enter the item and the last place you remember putting it.','Save the location. Later, search for the item.'],completion:['Enter an activity only after doing it.','Save your report. This is not proof that a task was performed.'],last:['Enter a few words from an activity.','Read the most recent report. No match means unknown.'],voice:['Tap Record when you are ready; stop when finished.','Listen first, then save or discard. An unfinished recording is not backed up.'],people:['Enter a name and any details that help you recognize the person.','Save the card, then search by name when needed.'],unload:['Write whatever is on your mind.','Save it now; you can classify it later.'],waiting:['Enter what you are waiting for.','When it arrives, tap Mark received.'],decision:['Write the decision in your own words.','Add options or what matters to you if helpful; save for later.'],energy:['Choose the layout that feels manageable.','Use Exit Simplified Mode whenever you want.'],energyplan:['Write a plan based on what works for you.','Use the optional fields only if helpful.'],helps:['Describe a situation and what helps you.','Save the strategy to find it later.'],learning:['Enter a topic and information you want to remember.','Save it, then search for it later.'],express:['Write what you want to talk about.','Add any details you choose; this does not send a message.']};
 const guide=$('rtAidGuide'),list=$('rtAidGuideText');guide.open=false;guide.hidden=!guides[key];list.replaceChildren();for(const t of guides[key]||[])list.append(node('li',t));
}
function rtAidSelect(key){if(!session||!Object.hasOwn(RT_AIDS,key)||(rtAids.hidden.includes(key)&&!rtAids.drafts?.[key])||!rtAidCanLeave())return;
 rtVoiceReset();const spec=RT_AIDS[key];rtAidGuide(key);if(spec.voice){rtAidDirty=false;rtAidEditing=null;rtAidMode=key;$('rtAidMenu').hidden=true;$('rtAidPanel').hidden=false;$('rtAidForm').hidden=true;$('rtAidSearchArea').hidden=true;$('rtAidFields').replaceChildren();$('rtAidRecords').replaceChildren();message('rtAidTitle',spec.title);message('rtAidIntro',spec.intro);message('rtAidStatus','');rtVoiceOpen();$('rtAidTitle').focus();return}if(spec.energy){rtAidDirty=false;rtAidEditing=null;rtAidMode=key;$('rtAidMenu').hidden=true;$('rtAidPanel').hidden=false;$('rtAidForm').hidden=true;$('rtAidSearchArea').hidden=true;$('rtAidFields').replaceChildren();$('rtAidRecords').replaceChildren();message('rtAidTitle',spec.title);message('rtAidIntro',spec.intro);message('rtAidStatus','');for(const [label,layout] of [['Regular layout',null],['Fewer choices','everyday'],['Just the essentials','essential']])$('rtAidRecords').append(rtAidButton(label,()=>rtAidEnergy(layout)));$('rtAidTitle').focus();return}if(spec.routine){$('rtAidDialog').close();rtRoutineOpen();if(!rtRoutineStartEdit())return;$('rtRoutineName').value=key==='depart'?'Before I leave':'Get started';$('rtRoutineSteps').value=key==='depart'?'Check where I am going.\nGather what I need.\nCheck keys, phone and wallet.\nCheck my transportation.':'Choose one small action.\nDo that action.\nDecide whether I want to continue.';return}
 rtAidMode=key;$('rtAidMenu').hidden=true;$('rtAidPanel').hidden=false;$('rtAidSearchArea').hidden=false;$('rtAidSearch').value='';message('rtAidTitle',spec.title);message('rtAidIntro',spec.intro);message('rtAidStatus','');$('rtAidForm').hidden=!spec.fields?.length;rtAidResetForm();rtAidDraftRestore();rtAidRenderRecords();$('rtAidTitle').focus();
}
function rtAidEnergy(layout){if(!session||!rtSimple||!rtPrefs)return;$('rtAidDialog').close();rtEnergyLayout=layout;if(layout&&!rtSimple.active)rtSimpleToggle(true);else if(!layout&&rtSimple.active)rtSimpleToggle(false);else rtRenderLayout();if(layout)rtGo('home')}
function rtAidRenderRecords(){
 const list=$('rtAidRecords');list.replaceChildren();if(!rtAidMode)return;const key=rtAidMode==='last'?'completion':rtAidMode,term=$('rtAidSearch').value.trim().toLowerCase(),spec=RT_AIDS[key];let records=rtAids.records.filter(r=>r.kind===key&&(!term||r.values.some(v=>v.toLowerCase().includes(term))||r.category.toLowerCase().includes(term))).sort((a,b)=>b.at.localeCompare(a.at));
 if(rtAidMode==='last'){const seen=new Set();records=records.filter(r=>{const s=r.values[0].toLowerCase();if(seen.has(s))return false;seen.add(s);return true})}
 if(!records.length)list.append(node('p',term?'No matching saved records.':'No records saved yet.','small'));
 for(const r of records){const card=node('article',undefined,'rt-day-card');card.append(node('h3',r.values[0]));for(let i=1;i<r.values.length;i++)if(r.values[i]){card.append(node('p',spec.fields[i]+': '+r.values[i]))}
  card.append(node('p',(r.kind==='completion'?'Reported done: ':'Saved: ')+stamp(r.at),'small'));if(r.kind==='unload')card.append(node('p','Type: '+r.category,'small'));
  if(r.kind==='waiting'){card.append(node('p',r.received?'Received / resolved':'Still waiting','small'),btn(r.received?'Mark waiting again':'Mark received',()=>{if(!rtAidCanLeave())return;if(rtAidPersist({...rtAids,records:rtAids.records.map(x=>x.id===r.id?{...x,received:!x.received}:x)})){message('rtAidStatus','Status saved on this device.');rtAidRenderRecords()}}))}
  if(rtAidMode!=='last')card.append(btn('Edit',()=>rtAidEdit(r)),btn('Remove',()=>rtAidRemove(r)));list.append(card)
 }
}
function rtAidEdit(r){if(!rtAidCanLeave())return;if(rtAids.drafts?.[rtAidMode]){message('rtAidStatus','Finish or discard the unfinished entry before editing another record.');return;}rtAidResetForm();rtAidEditing=r.id;rtAidFields().forEach((el,i)=>el.value=r.values[i]||'');const cat=Array.from($('rtAidFields').children).find(el=>el.id==='rtAidCategory');if(cat)cat.value=r.category;message('rtAidSaveLabel','Save changes');$('rtAidCancelEdit').hidden=false;rtAidFields()[0]?.focus()}
function rtAidRemove(r){if(rtAids.drafts?.[rtAidMode]?.editing===r.id){message('rtAidStatus','Finish or discard the unfinished edit before removing this record.');return;}if(!rtAidCanLeave()||!confirm('Remove this saved record from this device?'))return;if(rtAidPersist({...rtAids,records:rtAids.records.filter(x=>x.id!==r.id)})){if(rtAidEditing===r.id)rtAidResetForm();rtAidRenderRecords();message('rtAidStatus','Record removed.')}}
function rtAidSave(){if(!session||!rtAidMode)return;const spec=RT_AIDS[rtAidMode];if(!spec.fields?.length)return;const values=rtAidFields().map((el,i)=>el.value.trim().slice(0,i?4000:200));if(values.length!==spec.fields.length||values.slice(0,spec.required).some(x=>!x))return message('rtAidStatus','Please fill in the required fields.');
 const old=rtAids.records.find(r=>r.id===rtAidEditing&&r.kind===rtAidMode);const existing=rtAidMode==='location'&&!old?rtAids.records.find(r=>r.kind==='location'&&r.values[0].toLowerCase()===values[0].toLowerCase()):null;
 if(existing&&!confirm('Update the saved location for this item?'))return;
 const prior=old||existing;if(!prior&&(rtAids.records.length>=2400||rtAids.records.filter(r=>r.kind===rtAidMode).length>=200))return message('rtAidStatus','This tool has reached its local record limit. Remove an unneeded record before adding another.');
 const category=Array.from($('rtAidFields').children).find(el=>el.id==='rtAidCategory')?.value||'Unsorted',r={id:prior?.id||uuid(),kind:rtAidMode,values,at:old?.at&&rtAidMode==='completion'?old.at:new Date().toISOString(),received:prior?.received===true,category:spec.categories?.includes(category)?category:'Unsorted'};
 const drafts={...rtAids.drafts};delete drafts[rtAidMode];if(rtAidPersist({...rtAids,drafts,records:prior?rtAids.records.map(x=>x.id===prior.id?r:x):[...rtAids.records,r]})){rtAidResetForm();rtAidHome();$('rtAidSearch').value='';rtAidRenderRecords();message('rtAidStatus',rtAidMode==='completion'?'Your report was saved on this device.':'Saved on this device.')}
}
function rtAidOpen(){if(!session||!$('rtAidDialog'))return;message('rtAidStatus','');$('rtAidDialog').showModal();rtAidMenu()}
function rtAidSettings(){const list=$('rtAidPreferences');if(!list)return;list.replaceChildren();for(const [key,spec] of Object.entries(RT_AIDS)){list.append(rtConfigRow(spec.title,!rtAids.hidden.includes(key),on=>{const hidden=on?rtAids.hidden.filter(k=>k!==key):[...new Set([...rtAids.hidden,key])];if(rtAidPersist({...rtAids,hidden}))message('rtAidPrefStatus','Preference saved on this device.');else message('rtAidPrefStatus','Could not save preference.');rtAidHome();rtAidSettings()}))}const pins=$('rtAidPinPreferences');if(pins){pins.replaceChildren();for(const [key,spec] of Object.entries(RT_AIDS)){if(rtAids.hidden.includes(key))continue;pins.append(rtConfigRow(spec.title,(rtAids.pins||[]).includes(key),on=>{const next=on?[...new Set([...rtAids.pins,key])]:rtAids.pins.filter(k=>k!==key);if(rtAidPersist({...rtAids,pins:next}))message('rtAidPrefStatus','Shortcut preference saved.');rtAidHome();rtAidSettings()}))}}}
if($('rtAidDialog')){
 $('rtAidMore').onclick=rtAidOpen;$('rtAidHome').onclick=rtAidOpen;$('rtAidClose').onclick=()=>{if(rtAidCanLeave()){rtVoiceReset();$('rtAidDialog').close()}};$('rtAidBack').onclick=()=>{if(rtAidCanLeave()){rtAidMenu();message('rtAidStatus','')}};$('rtAidDialog').addEventListener('cancel',e=>{if(!rtAidCanLeave())e.preventDefault();else rtVoiceReset()});
 $('rtAidSave').onclick=rtAidSave;$('rtAidCancelEdit').onclick=rtAidDiscardDraft;$('rtAidDiscardDraft').onclick=rtAidDiscardDraft;$('rtAidResumeHome').onclick=()=>{rtAidOpen();const keys=Object.keys(rtAids.drafts);if(keys.length===1)rtAidSelect(keys[0])};$('rtAidSearch').oninput=rtAidRenderRecords;
 $('rtAidHomePref').onchange=()=>{if(!session)return;if(rtAidPersist({...rtAids,home:$('rtAidHomePref').checked})){rtAidHome();message('rtAidPrefStatus','Preference saved on this device.')}else{$('rtAidHomePref').checked=rtAids.home;message('rtAidPrefStatus','Could not save preference.')}};
}

// User-initiated, bounded local audio recording. Never uploads or listens in the background.
let rtVoiceToken=0,rtVoiceRecorder=null,rtVoiceStream=null,rtVoiceTimer=null,rtVoiceBusy=false,rtVoiceDraft=null,rtVoiceItems=[];
const RT_VOICE_BYTES=750000,RT_VOICE_TOTAL=2200000;
function rtVoiceKey(){return PREFIX+'voice-memories:'+session.user.id}
function rtVoiceNormalize(v){return Array.isArray(v)?v.slice(0,10).filter(r=>r&&typeof r.id==='string'&&typeof r.title==='string'&&Number.isFinite(Date.parse(r.at))&&typeof r.audio==='string'&&r.audio.length<=1000100&&/^data:audio\/(webm|ogg|mp4|wav|mpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(r.audio)).map(r=>({...r,title:r.title.slice(0,100)})):[]}
function rtVoiceTracks(stream){for(const t of stream?.getTracks?.()||[])try{t.stop()}catch{}}
function rtVoiceReset(){rtVoiceToken++;if(rtVoiceTimer!==null){clearTimeout(rtVoiceTimer);rtVoiceTimer=null}const rec=rtVoiceRecorder;rtVoiceRecorder=null;if(rec?.state==='recording')try{rec.stop()}catch{}rtVoiceTracks(rtVoiceStream);rtVoiceStream=null;rtVoiceBusy=false;rtVoiceDraft=null;rtVoiceItems=[];if(!$('rtAidVoiceArea'))return;$('rtAidVoiceTitle').value='';$('rtAidVoicePreview').replaceChildren();$('rtAidVoiceList').replaceChildren();$('rtAidVoiceArea').hidden=true}
function rtVoiceActive(){return rtVoiceBusy||!!rtVoiceDraft}
function rtVoiceValid(token,owner){return token===rtVoiceToken&&session?.user.id===owner&&rtAidMode==='voice'&&$('rtAidDialog')?.open}
function rtVoicePersist(items){if(!session)return false;try{localStorage.setItem(rtVoiceKey(),JSON.stringify(items));rtVoiceItems=items;return true}catch{message('rtAidStatus','Device storage is full or unavailable. Your existing recordings are unchanged.');return false}}
function rtVoiceControls(){const supported=!!navigator.mediaDevices?.getUserMedia&&typeof window.MediaRecorder==='function';$('rtAidVoiceStart').disabled=!supported||rtVoiceBusy||!!rtVoiceDraft;$('rtAidVoiceStop').disabled=!rtVoiceRecorder||rtVoiceRecorder.state!=='recording';$('rtAidVoiceSave').disabled=!rtVoiceDraft;$('rtAidVoiceDiscard').disabled=!rtVoiceDraft;message('rtAidVoiceCapability',supported?'Record up to one minute at a time (up to 750 KB).':'Recording is not available in this browser. Your saved recordings remain available.')}
function rtVoiceAudio(audio){const a=node('audio');a.controls=true;a.preload='none';a.src=audio;a.setAttribute('aria-label','Play recorded voice memory');return a}
function rtVoiceRender(){
 $('rtAidVoicePreview').replaceChildren();if(rtVoiceDraft)$('rtAidVoicePreview').append(rtVoiceAudio(rtVoiceDraft));
 const list=$('rtAidVoiceList');list.replaceChildren();if(!rtVoiceItems.length)list.append(node('p','No saved recordings yet.','small'));
 for(const r of [...rtVoiceItems].sort((a,b)=>b.at.localeCompare(a.at))){const card=node('article',undefined,'rt-day-card');card.append(node('h3',r.title||'Voice memory'),node('p',stamp(r.at),'small'),rtVoiceAudio(r.audio),btn('Remove recording',()=>{if(!confirm('Remove this voice memory from this device?'))return;if(rtVoicePersist(rtVoiceItems.filter(x=>x.id!==r.id))){rtVoiceRender();message('rtAidStatus','Recording removed.')}}));list.append(card)}
 rtVoiceControls()
}
function rtVoiceOpen(){rtVoiceReset();rtVoiceItems=rtVoiceNormalize(read(rtVoiceKey(),[]));$('rtAidVoiceArea').hidden=false;rtVoiceRender()}
async function rtVoiceStart(){
 if(!session||rtAidMode!=='voice'||rtVoiceActive()||!navigator.mediaDevices?.getUserMedia||typeof window.MediaRecorder!=='function')return;
 const token=++rtVoiceToken,owner=session.user.id;rtVoiceBusy=true;rtVoiceControls();message('rtAidStatus','Waiting for microphone permission…');
 try{const stream=await navigator.mediaDevices.getUserMedia({audio:true});if(!rtVoiceValid(token,owner)){rtVoiceTracks(stream);return}rtVoiceStream=stream;const rec=new window.MediaRecorder(stream);rtVoiceRecorder=rec;let chunks=[],bytes=0,tooLarge=false;
  rec.ondataavailable=e=>{if(!rtVoiceValid(token,owner))return;if(e.data?.size){bytes+=e.data.size;if(bytes<=RT_VOICE_BYTES)chunks.push(e.data);else{tooLarge=true;chunks=[];rtVoiceStop()}}};
  rec.onerror=()=>{if(!rtVoiceValid(token,owner))return;rtVoiceReset();rtVoiceOpen();message('rtAidStatus','Recording failed. No recording was saved.')};
  rec.onstop=async()=>{if(!rtVoiceValid(token,owner))return;if(rtVoiceTimer!==null){clearTimeout(rtVoiceTimer);rtVoiceTimer=null}rtVoiceTracks(stream);rtVoiceStream=null;rtVoiceRecorder=null;try{if(tooLarge||!bytes)throw Error(tooLarge?'Recording exceeded the size limit. Try a shorter recording.':'No audio was recorded. Please try again.');const mime=(rec.mimeType||chunks[0]?.type||'').split(';')[0];if(!/^audio\/(webm|ogg|mp4|wav|mpeg)$/.test(mime))throw Error('This recording format is not supported.');const buffer=new Uint8Array(await new Blob(chunks).arrayBuffer());if(!rtVoiceValid(token,owner))return;let str='';for(let i=0;i<buffer.length;i+=8192)str+=String.fromCharCode(...buffer.subarray(i,i+8192));rtVoiceDraft='data:'+mime+';base64,'+btoa(str);message('rtAidStatus','Recording ready. Listen, then save or discard.')}catch(err){if(rtVoiceValid(token,owner))message('rtAidStatus',err.message||'Could not prepare recording.')}finally{if(rtVoiceValid(token,owner)){rtVoiceBusy=false;rtVoiceRender()}}};
  rec.start(1000);rtVoiceTimer=setTimeout(()=>{if(rtVoiceValid(token,owner))rtVoiceStop()},60000);message('rtAidStatus','Recording… tap Stop when finished.');rtVoiceControls()
 }catch{if(rtVoiceValid(token,owner)){rtVoiceTracks(rtVoiceStream);rtVoiceStream=null;rtVoiceRecorder=null;rtVoiceBusy=false;message('rtAidStatus','Microphone unavailable or permission denied. No recording was saved.');rtVoiceControls()}}
}
function rtVoiceStop(){if(rtVoiceRecorder?.state==='recording')try{rtVoiceRecorder.stop();rtVoiceTracks(rtVoiceStream);message('rtAidStatus','Preparing recording…');rtVoiceControls()}catch{rtVoiceReset();rtVoiceOpen();message('rtAidStatus','Could not finish this recording.')}}
function rtVoiceSave(){if(!session||rtAidMode!=='voice'||!rtVoiceDraft)return;if(rtVoiceItems.length>=10||rtVoiceItems.reduce((n,r)=>n+r.audio.length,0)+rtVoiceDraft.length>RT_VOICE_TOTAL)return message('rtAidStatus','Local recording limit reached. Remove an unneeded recording before saving.');const r={id:uuid(),title:$('rtAidVoiceTitle').value.trim().slice(0,100)||'Voice memory',at:new Date().toISOString(),audio:rtVoiceDraft};if(rtVoicePersist([...rtVoiceItems,r])){rtVoiceDraft=null;$('rtAidVoiceTitle').value='';rtVoiceRender();message('rtAidStatus','Voice memory saved on this device.')}}
if($('rtAidVoiceArea')){
 $('rtAidVoiceStart').onclick=rtVoiceStart;$('rtAidVoiceStop').onclick=rtVoiceStop;$('rtAidVoiceSave').onclick=rtVoiceSave;$('rtAidVoiceDiscard').onclick=()=>{if(rtVoiceDraft&&confirm('Discard this unsaved recording?')){rtVoiceDraft=null;$('rtAidVoiceTitle').value='';rtVoiceRender();message('rtAidStatus','Unsaved recording discarded.')}};
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&rtAidMode==='voice'&&rtVoiceBusy){rtVoiceReset();rtVoiceOpen();message('rtAidStatus','Recording stopped when the app was hidden. No recording was saved.')}});
 $('rtAidDialog').addEventListener('close',()=>{if(!$('rtAidDialog').open)rtVoiceReset()});
}

function rtCalendarClose(){rtCalendarNote=null;if(!$('rtCalendarDialog'))return;if($('rtCalendarDialog').open)$('rtCalendarDialog').close();$('rtCalendarTitle').value='';message('rtCalendarWhen','');message('rtCalendarStatus','')}
function rtCalendarOpen(id){const r=state.notes.find(n=>n.id===id);if(!rtCalendarEligible(r)||!$('rtCalendarDialog'))return;rtCalendarNote=id;$('rtCalendarTitle').value='Remember Together reminder';message('rtCalendarWhen',stamp(r.due_at));message('rtCalendarStatus','');$('rtCalendarDialog').showModal()}
function rtCalendarDownload(){const r=state.notes.find(n=>n.id===rtCalendarNote);if(!rtCalendarEligible(r))return message('rtCalendarStatus','This reminder is no longer available.');try{const data=rtCalendarIcs(r,$('rtCalendarTitle').value);const url=URL.createObjectURL(new Blob([data],{type:'text/calendar;charset=utf-8'})),a=node('a');a.href=url;a.download='Remember-Together-reminder.ics';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);message('rtCalendarStatus','Calendar file prepared. Open it in your calendar or import it there. This is a one-time copy, not syncing.')}catch{message('rtCalendarStatus','Could not prepare the calendar file. Try again.')}} 
if($('rtCalendarDialog')){$('rtCalendarCancel').onclick=rtCalendarClose;$('rtCalendarDialog').addEventListener('close',rtCalendarClose);$('rtCalendarDownload').onclick=rtCalendarDownload}
async function ack(r){try{await api('rt_acks?on_conflict=note_id,user_id',{method:'POST',headers:{Prefer:'resolution=merge-duplicates'},body:{note_id:r.id,user_id:session.user.id}});sync()}catch{message('entryStatus','Acknowledgment needs an internet connection. Try again later.')}}
function renderConflicts(){const c=$('conflictList');c.replaceChildren();$('conflicts').hidden=!state.conflicts.length;for(const item of state.conflicts){const el=node('article',undefined,'note warn');el.append(node('p',item.note?.body||'(deleted memory)','body'),node('p',item.reason||'Another device changed this memory.','small'));if(item.note&&!item.note.deleted)el.append(btn('Keep my copy as a new memory',()=>resolve(item,true)));el.append(btn('Discard my unsynced copy',()=>{if(confirm('Discard this unsynced change? The cloud version will be kept.'))resolve(item,false)}));c.append(el)}}
function resolve(item,copy){state.conflicts=state.conflicts.filter(c=>c.id!==item.id);if(copy){const t=new Date().toISOString();enqueue({...item.note,id:uuid(),owner_id:session.user.id,created_at:t,updated_at:t,deleted:false},0)}saveLocal();render();sync()}
async function sync(){if(!session||!profile||busy)return;if(!true){syncStatus(`Offline · ${state.queue.length} change(s) waiting to sync`);return}busy=true;$('sync').disabled=true;const runEpoch=epoch;try{syncStatus('Syncing…');while(state.queue.length){const op=state.queue[0];let result;try{result=await api('rpc/'+(Object.hasOwn(op.data,'unfinished')?'rt_save_capture':'rt_save'),{method:'POST',body:{p_id:op.id,p_op:op.op,p_base:op.base,p_data:op.data}})}catch(err){if(err.status===400||err.status===403){result={status:'conflict',reason:'The server rejected this change; your copy is preserved.'}}else throw err}if(runEpoch!==epoch)return;if(result?.status==='ok'){state.queue=state.queue.filter(x=>x.op!==op.op);saveLocal()}else if(result?.status==='conflict'){const note=state.notes.find(n=>n.id===op.id);state.conflicts=state.conflicts.filter(c=>c.id!==op.id);state.conflicts.push({id:op.id,note,reason:result.reason});state.queue=state.queue.filter(x=>x.id!==op.id);saveLocal()}else throw Error('Unexpected sync response')}
const [notes,acks]=await Promise.all([page('rt_notes','select=*&order=id.asc'),page('rt_acks','select=*&order=note_id.asc,user_id.asc')]);if(runEpoch!==epoch)return;const pending=new Set(state.queue.map(x=>x.id));const local=state.notes.filter(n=>pending.has(n.id));state.notes=[...notes.filter(n=>!pending.has(n.id)),...local];state.acks=acks;await refreshVideoCatalog();if(runEpoch!==epoch)return;saveLocal();render();syncStatus(storageFailed?'Device storage failed — export now.':state.conflicts.length?'Synced · review your conflicting changes':state.queue.length?'New changes waiting to sync':'Synced · '+new Date().toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}),storageFailed?'error':'');}catch(err){syncStatus(`Not synced · ${state.queue.length} waiting. ${err.status===401?'Your session expired. Export unsynced changes, then sign in again.':'Will retry when connected.'}`,'error')}finally{busy=false;$('sync').disabled=false;flushVideos();}}
$('sync').onclick=sync;window.addEventListener('online',sync);window.addEventListener('offline',()=>{if(profile)syncStatus(`Offline · ${state.queue.length} change(s) waiting to sync`)});document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync()});setInterval(()=>{if(!document.hidden){if(profile)renderUnfinished();sync()}},12000);
async function exportBackup(){const records=state.notes.filter(r=>!r.deleted).map(r=>({...r}));let missing=0;const runEpoch=epoch;message('backupStatus','Preparing backup…');for(const r of records){if(r.has_photo&&!r.photo_data){try{r.photo_data=await getPhoto(r)}catch{missing++}}}if(epoch!==runEpoch)return;const data={app:'remember-together',version:2,records,conflicts:state.conflicts};const u=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=node('a');a.href=u;a.download='Remember-Together-'+new Date().toISOString().slice(0,10)+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),10000);message('backupStatus','Backup prepared. Store it somewhere private. It contains unencrypted memories and photos. Videos are not included; download them individually from the video player.'+(missing?' '+missing+' photo(s) unavailable; connect and export again.':''))}
$('export').onclick=exportBackup;$('import').onclick=()=>$('file').click();$('file').onchange=async()=>{const file=$('file').files[0];$('file').value='';if(!file)return;try{if(file.size>20*1024*1024)throw Error('File too large');const b=JSON.parse(await file.text());if(b.app!=='remember-together'||![1,2].includes(b.version)||!Array.isArray(b.records))throw Error('Not a compatible backup');const list=b.records.filter(r=>!r.deleted);if(list.length>2000)throw Error('Import at most 2,000 memories at once');const validated=list.map(r=>{const body=r.body??r.text;if(typeof body!=='string'||!body.trim()||body.length>20000)throw Error('Invalid memory in backup');let d=r.due_at||(r.when?r.when+'T09:00:00':null);if(d&&isNaN(Date.parse(d)))d=null;return {body:body.trim(),audience:PEOPLE.includes(r.audience??r.person)?r.audience??r.person:'Both of us',category:CATS.includes(r.category)?r.category:'Memory',due_at:d?new Date(d).toISOString():null,pinned:r.pinned===true,done:r.done===true,favorite:r.favorite===true,original_date:validDate(r.original_date)?r.original_date:null,...(validPhoto(r.photo_data)?{photo_data:r.photo_data,has_photo:true}:{})}});if(validated.reduce((sum,r)=>sum+(r.photo_data?.length||0),0)>1000000)throw Error('This backup contains too many photos to import at once. Use a smaller backup.');if(!confirm(`Import ${validated.length} memories as ONLY ME? They will be new copies; dates and old reminders will not trigger notifications.`))return;for(const r of validated){const t=new Date().toISOString();enqueue({...r,id:uuid(),owner_id:session.user.id,visibility:'private',due_at:null,body:(r.body+(r.due_at?'\n\n[Imported date: '+stamp(r.due_at)+']':'')).slice(0,20000),deleted:false,created_at:t,updated_at:t},0)}message('backupStatus','Imported as personal copies. To share one, create a new shared memory.');sync()}catch(err){message('backupStatus','Import failed: '+err.message)}};
function vapidBytes(s){const t=atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4));return Uint8Array.from(t,c=>c.charCodeAt(0))}
$('push').onclick=async()=>{try{if(!cfg.vapid)throw Error('Notifications have not been configured yet.');if(!('serviceWorker' in navigator)||!('PushManager' in window)||!('Notification' in window))throw Error('Install the app on your home screen and open it there.');if(Notification.permission==='denied')throw Error('Notifications are blocked. Allow them in your phone settings.');const permission=await Notification.requestPermission();if(permission!=='granted')throw Error('Permission not granted.');const reg=await navigator.serviceWorker.getRegistration();if(!reg?.active)throw Error('App is still installing. Open it again and try.');let sub=await reg.pushManager.getSubscription();if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:vapidBytes(cfg.vapid)});await api('rt_subscriptions?on_conflict=user_id,endpoint',{method:'POST',headers:{Prefer:'resolution=merge-duplicates'},body:{user_id:session.user.id,endpoint:sub.endpoint,subscription:sub.toJSON()}});message('pushStatus','Reminders enabled on this device. Test delivery before relying on them.')}catch(err){message('pushStatus',err.message)}};
// This preview does not register a service worker.

function validDate(s){return typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&!Number.isNaN(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s}
function dateOnly(s){return validDate(s)?new Date(s+'T12:00:00').toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'}):s}
function validPhoto(s){return typeof s==='string'&&s.length>=30&&((s.length<=300000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(s))||(s.length<=699074&&/^data:image\/gif;base64,R0lGOD(dh|lh)[A-Za-z0-9+/]*={0,2}$/.test(s)))}
function clearPhotoDraft(){photoGeneration++;photoDraft=undefined;photoBusy=false;if($('photo'))$('photo').value='';updateSaveButton();if($('photoPreview')){$('photoPreview').hidden=true;$('photoPreview').removeAttribute('src')}if($('removePhoto'))$('removePhoto').hidden=true;if($('photoStatus'))message('photoStatus','')}
function showPhotoDraft(r){if(!$('photoPreview'))return;const data=photoDraft!==undefined?photoDraft:r?.photo_data;const exists=photoDraft!==undefined?!!photoDraft:!!r?.has_photo;$('photoPreview').hidden=!validPhoto(data);if(validPhoto(data))$('photoPreview').src=data;else $('photoPreview').removeAttribute('src');$('removePhoto').hidden=!exists;message('photoStatus',exists?(validPhoto(data)?(data.startsWith('data:image/gif;')?'GIF ready to save.':'Photo ready to save.'):'Existing photo will be kept unless you replace or remove it.'):'')}
async function prepareGif(file){if(file.size>512*1024)throw Error('Choose a GIF no larger than 512 KB.');const bytes=new Uint8Array(await file.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));const data='data:image/gif;base64,'+btoa(binary);if(!validPhoto(data))throw Error('That file is not a supported GIF.');const image=new Image();image.src=data;try{await image.decode()}catch{throw Error('Could not read that GIF. Choose a different one.')}if(!image.naturalWidth||!image.naturalHeight||image.naturalWidth*image.naturalHeight>16000000)throw Error('Choose a smaller GIF.');return data}
async function compressPhoto(file){const header=new Uint8Array(await file.slice(0,6).arrayBuffer());const signature=String.fromCharCode(...header);if(signature==='GIF87a'||signature==='GIF89a')return prepareGif(file);if(file.type==='image/gif'||/\.gif$/i.test(file.name||''))throw Error('That file is not a supported GIF.');if(file.size>25*1024*1024)throw Error('Choose a photo smaller than 25 MB.');const url=URL.createObjectURL(file);try{const image=new Image();image.src=url;await image.decode();if(!image.naturalWidth||!image.naturalHeight)throw Error('Could not read that image.');const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');for(const max of [1600,1300,1050,850,650,480]){const scale=Math.min(1,max/Math.max(image.naturalWidth,image.naturalHeight));canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);for(const q of [.85,.73,.60,.46]){const data=canvas.toDataURL('image/jpeg',q);if(validPhoto(data))return data}}throw Error('This photo is too large after compression. Try a smaller screenshot.')}finally{URL.revokeObjectURL(url)}}
if($('photo'))$('photo').onchange=async()=>{const f=$('photo').files[0];if(!f)return;const gen=++photoGeneration;photoBusy=true;$('save').disabled=true;message('photoStatus','Preparing photo…');try{const data=await compressPhoto(f);if(gen!==photoGeneration)return;photoDraft=data;showPhotoDraft(editSnapshot)}catch(err){if(gen===photoGeneration)message('photoStatus',err.message||'Could not attach file. Try a JPEG, PNG or smaller GIF.')}finally{if(gen===photoGeneration){photoBusy=false;updateSaveButton();$('photo').value=''}}};
if($('removePhoto'))$('removePhoto').onclick=()=>{photoGeneration++;photoBusy=false;photoDraft=null;updateSaveButton();$('photo').value='';showPhotoDraft(editSnapshot);message('photoStatus','Photo will be removed when you save.')};
async function getPhoto(r){const pending=state.queue.slice().reverse().find(x=>x.id===r.id&&Object.hasOwn(x.data,'photo_data'));if(pending){if(validPhoto(pending.data.photo_data))return pending.data.photo_data;throw Error('Photo removed.')}if(validPhoto(r.photo_data))return r.photo_data;if(!true)throw Error('Connect to the internet to view this photo.');const rows=await api('rt_photos?select=image_data&note_id=eq.'+encodeURIComponent(r.id));if(rows.length!==1||!validPhoto(rows[0].image_data))throw Error('Photo not available. Try syncing first.');return rows[0].image_data}
// Load attachments as cards approach the viewport, without storing extra private data on disk.
function inlineAttachment(r){
  const generation=inlineRenderGeneration, runEpoch=epoch;
  const container=node('div',undefined,'inline-attachment'), status=node('p','Loading attachment…','small');
  const image=node('img',undefined,'inline-photo');image.alt='Memory attachment';image.decoding='async';
  const expand=btn('',()=>openMemory(r,false),'inline-photo-button');expand.setAttribute('aria-label','Enlarge memory attachment');expand.hidden=true;expand.append(image);
  let loading=false;
  const retry=btn('Retry attachment',()=>load(),'inline-photo-retry');retry.hidden=true;
  container.append(status,expand,retry);
  const current=()=>generation===inlineRenderGeneration&&runEpoch===epoch&&!!profile;
  const fail=(text)=>{if(!current())return;status.textContent=text;status.hidden=false;expand.hidden=true;retry.hidden=false;lastRenderKey=null};
  image.addEventListener('error',()=>fail('Attachment could not be displayed.'));
  async function load(){
    if(!current()||loading)return;
    loading=true;status.textContent='Loading attachment…';status.hidden=false;retry.hidden=true;
    try{const data=await getPhoto(r);if(!current())return;image.src=data;expand.hidden=false;status.hidden=true;}
    catch(e){fail(e.message||'Attachment unavailable.')}
    finally{loading=false;}
  }
  return {container,load};
}
function clearDialog(){dialogNote=null;if($('dialogPhoto')){$('dialogPhoto').hidden=true;$('dialogPhoto').removeAttribute('src')}}
function openMemory(r,random){if(!$('memoryDialog')||!profile)return;clearDialog();dialogNote=r;message('dialogTitle',random?(r.category==='Motivation & inspiration'?'A little inspiration ✨':r.category==='Happy moment'?'A happy memory 💛':r.category==='Random silly moment'?'A silly moment 😂':'A little silliness 😂'):'Memory photo');message('dialogBody',r.body);message('dialogDate',r.original_date?'Happened: '+dateOnly(r.original_date):'Added: '+stamp(r.created_at));message('dialogStatus','');$('anotherMemory').hidden=!random;$('dialogPhotoButton').hidden=!r.has_photo;if($('dialogVideoButton'))$('dialogVideoButton').hidden=!videoMeta(r.id);if(!$('memoryDialog').open)$('memoryDialog').showModal();if(r.has_photo&&(!random||r.category==='Motivation & inspiration'||r.category==='Happy moment'))viewDialogPhoto()}
async function viewDialogPhoto(){const r=dialogNote,runEpoch=epoch;if(!r)return;message('dialogStatus','Loading photo…');$('dialogPhotoButton').disabled=true;try{const data=await getPhoto(r);if(dialogNote!==r||epoch!==runEpoch)return;$('dialogPhoto').src=data;$('dialogPhoto').hidden=false;message('dialogStatus','')}catch(e){if(dialogNote===r)message('dialogStatus',e.message)}finally{$('dialogPhotoButton').disabled=false}}
function randomFrom(category){const all=state.notes.filter(r=>!r.deleted&&!r.unfinished&&r.category===category);const status=$('randomStatus')||$('entryStatus');if(!all.length){status.textContent='Save a '+category+' memory first, then try again!';return}status.textContent='';const choices=all.filter(r=>r.id!==dialogNote?.id);const pool=choices.length?choices:all;openMemory(pool[Math.floor(Math.random()*pool.length)],true)}
function randomSilly(){randomFrom('Random silliness')}
function randomSillyMoment(){randomFrom('Random silly moment')}
function randomInspiration(){randomFrom('Motivation & inspiration')}
function randomHappy(){randomFrom('Happy moment')}
if($('randomMemory'))$('randomMemory').onclick=randomSilly;
if($('randomSillyMoment'))$('randomSillyMoment').onclick=randomSillyMoment;
if($('randomInspiration'))$('randomInspiration').onclick=randomInspiration;
if($('randomHappy'))$('randomHappy').onclick=randomHappy;
if($('anotherMemory'))$('anotherMemory').onclick=()=>{if(dialogNote?.category==='Random silly moment')randomSillyMoment();else if(dialogNote?.category==='Happy moment')randomHappy();else if(dialogNote?.category==='Motivation & inspiration')randomInspiration();else randomSilly()};
if($('dialogPhotoButton'))$('dialogPhotoButton').onclick=viewDialogPhoto;
if($('closeDialog'))$('closeDialog').onclick=()=>$('memoryDialog').close();
if($('memoryDialog'))$('memoryDialog').addEventListener('close',clearDialog);

// Videos are kept in a private Storage bucket, not in the local note queue.
const VIDEO_MAX=5_000_000, VIDEO_SECONDS=45, VIDEO_BUDGET=800_000_000;
let videoDraft=null, videoSelected=null, videoPreparing=false, videoGeneration=0, videoFlushing=false, videoPending=new Map(), posterURLs=[], activeVideoURL=null, activeVideoType='', videoPlaybackGeneration=0;
function videoMeta(id){return (state.videos||[]).find(v=>v.note_id===id)}
function videoMB(bytes){return (bytes/1_000_000).toFixed(1)+' MB'}
function videoBusy(){return videoPreparing||videoFlushing}
function updateSaveButton(){if($('save'))$('save').disabled=photoBusy||videoPreparing}
function releasePosters(){for(const url of posterURLs)URL.revokeObjectURL(url);posterURLs=[]}
function updateVideoUsage(){if(!$('videoUsage'))return;const bytes=state.videoBytes;$('videoUsage').textContent=Number.isFinite(bytes)?'Video storage: '+videoMB(bytes)+' of 800 MB (reserved budget; 1 GB free-plan storage total).':'Video storage usage: connect and sync to check.'}
function clearVideoDraft(){videoGeneration++;videoDraft=null;videoSelected=null;videoPreparing=false;if($('prepareVideo'))$('prepareVideo').hidden=true;if($('videoSourceHost')){$('videoSourceHost').replaceChildren();$('videoSourceHost').hidden=true;}if($('videoFile')){$('videoFile').value='';$('videoFile').disabled=false;}if($('videoStatus'))message('videoStatus','');if($('cancelVideo'))$('cancelVideo').hidden=true;updateSaveButton()}
function showVideoEdit(r){if(!$('videoFile'))return;const existing=videoMeta(r.id);$('videoFile').disabled=!!existing||videoPending.has(r.id);if(existing)message('videoStatus','A saved video is attached. Remove it from the memory list before choosing another.');else if(videoPending.has(r.id))message('videoStatus','A video is waiting to upload.')}
function waitMedia(el,event,ms=15000){return new Promise((resolve,reject)=>{const tidy=()=>{clearTimeout(timer);el.removeEventListener(event,ok);el.removeEventListener('error',bad)};const ok=()=>{tidy();resolve()};const bad=()=>{tidy();reject(Error('Could not read this video.'))};const timer=setTimeout(()=>{tidy();reject(Error('Could not read the video in time.'))},ms);el.addEventListener(event,ok,{once:true});el.addEventListener('error',bad,{once:true})})}
function jpegPoster(video){const c=document.createElement('canvas');const scale=Math.min(1,320/Math.max(video.videoWidth,video.videoHeight));c.width=Math.max(1,Math.round(video.videoWidth*scale));c.height=Math.max(1,Math.round(video.videoHeight*scale));c.getContext('2d').drawImage(video,0,0,c.width,c.height);return new Promise(resolve=>c.toBlob(resolve,'image/jpeg',.75))}
function videoBitrates(duration){const audioBitsPerSecond=96000;const videoBitsPerSecond=Math.min(850000,Math.max(150000,Math.floor(4_100_000*8/duration)-audioBitsPerSecond));return {videoBitsPerSecond,audioBitsPerSecond}}
function checkVideoDuration(duration){if(!Number.isFinite(duration)||duration<=0||duration>VIDEO_SECONDS+.05)throw Error('Choose a video of 45 seconds or less. Trim it on your phone first.')}
function checkVideoSize(blob){if(!blob||blob.size<=0||blob.size>VIDEO_MAX)throw Error('Video must be 5 MB or less. Try a shorter clip.');if(!['video/mp4','video/webm'].includes(blob.type.split(';')[0]))throw Error('Choose an MP4 or WebM video.')}
// Safari on iPhone may never emit loadeddata when a video is not playing.
function waitVideoReady(video,level,timeout=45000){
  return new Promise((resolve,reject)=>{
    let timer,poll;
    const cleanup=()=>{clearTimeout(timer);clearInterval(poll);for(const event of ['loadedmetadata','loadeddata','canplay','playing','progress','error'])video.removeEventListener(event,check)};
    const check=()=>{if(video.error){cleanup();reject(Error('This video format could not be read. Try an MP4 video.'))}else if(video.readyState>=level){cleanup();resolve()}};
    for(const event of ['loadedmetadata','loadeddata','canplay','playing','progress','error'])video.addEventListener(event,check);
    timer=setTimeout(()=>{cleanup();reject(Error(level===1?'Video details did not load. Try Prepare video again, or choose a video saved in Files.':'The first video frame did not load. Try Prepare video again.'))},timeout);
    poll=setInterval(check,250);check();
  });
}
async function optionalPoster(video){if(video.readyState<2)return null;try{return await Promise.race([jpegPoster(video),new Promise(resolve=>setTimeout(()=>resolve(null),3000))])}catch{return null}}
async function compressVideo(file,onProgress,cancelled=()=>false){
  if(!file.size||file.size>250_000_000)throw Error('Choose a smaller original file or trim it on your phone first.');
  const Audio=window.AudioContext||window.webkitAudioContext,originalType=file.type.split(';')[0];
  const passthrough=file.size<=VIDEO_MAX&&['video/mp4','video/webm'].includes(originalType);
  let audio=null,source=null,stream=null,recorder=null,frame=0;
  const host=$('videoSourceHost'),video=document.createElement('video');video.playsInline=true;video.setAttribute('playsinline','');video.preload='auto';video.muted=true;video.className='video-prepare-preview';const url=URL.createObjectURL(file);
  if(host){host.hidden=false;host.replaceChildren(video);host.scrollIntoView({block:'nearest'})}
  // This function is called directly from the Prepare video button so both media
  // playback and AudioContext resume start during the user's tap.
  try{
    if(!passthrough){
      if(typeof MediaRecorder!=='function'||!Audio)throw Error('Automatic compression is unavailable here. Choose a smaller MP4 or WebM (5 MB or less).');
      audio=new Audio();audio.resume().catch(()=>{});
      source=audio.createMediaElementSource(video);const dest=audio.createMediaStreamDestination();source.connect(dest);
      const audioTracks=dest.stream.getAudioTracks();if(!audioTracks.length)throw Error('Audio recording is unavailable. Choose a smaller MP4 or WebM to preserve sound.');
      // The graph goes only to the recording stream, not to speakers.
      video.muted=false;
      video._rtAudioTracks=audioTracks;
    }
    video.src=url;video.load();
    const metadata=waitVideoReady(video,1);
    const playing=video.play().then(()=>true,()=>false);
    await metadata;checkVideoDuration(video.duration);
    if(cancelled())throw Error('Video preparation cancelled.');
    if(!video.videoWidth||!video.videoHeight)throw Error('Could not read the video dimensions.');
    if(passthrough){
      // The original bytes and sound need no decoding or conversion. A missing
      // first frame is not grounds to reject an otherwise acceptable video.
      if(video.readyState<2)await waitVideoReady(video,2,4000).catch(()=>{});
      video.pause();const poster=await optionalPoster(video);checkVideoSize(file);return {blob:file,poster,duration:video.duration};
    }
    if(!await Promise.race([playing,new Promise(resolve=>setTimeout(()=>resolve(false),15000))]))throw Error('Your phone blocked video playback. Tap Prepare video to try again.');
    await waitVideoReady(video,2,15000);video.pause();const duration=video.duration;
    if(video.currentTime>.01){const sought=waitMedia(video,'seeked',10000);video.currentTime=0;await sought;}
    if(cancelled())throw Error('Video preparation cancelled.');
    const poster=await optionalPoster(video);
    const canvas=document.createElement('canvas'),scale=Math.min(1,854/Math.max(video.videoWidth,video.videoHeight),480/Math.min(video.videoWidth,video.videoHeight));canvas.width=Math.max(2,Math.floor(video.videoWidth*scale/2)*2);canvas.height=Math.max(2,Math.floor(video.videoHeight*scale/2)*2);
    if(typeof canvas.captureStream!=='function')throw Error('Automatic compression is unavailable on this phone. Choose a smaller MP4 or WebM.');
    const ctx=canvas.getContext('2d');ctx.drawImage(video,0,0,canvas.width,canvas.height);
    const types=['video/mp4;codecs=avc1.42001f,mp4a.40.2','video/mp4','video/webm;codecs=vp8,opus','video/webm'];const mime=types.find(t=>MediaRecorder.isTypeSupported(t));if(!mime)throw Error('This phone has no supported video compressor. Choose a smaller MP4 or WebM.');
    stream=canvas.captureStream(24);for(const track of video._rtAudioTracks)stream.addTrack(track);
    if(audio.state!=='running')throw Error('Audio compression could not start. Tap Prepare video to try again.');
    recorder=new MediaRecorder(stream,{mimeType:mime,...videoBitrates(duration)});
    const chunks=[];const done=new Promise((resolve,reject)=>{recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};recorder.onstop=()=>resolve();recorder.onerror=()=>reject(Error('Video compression failed.'))});done.catch(()=>{});
    const completed=waitMedia(video,'ended',70000);completed.catch(()=>{});
    const draw=()=>{if(cancelled()){video.pause();return}ctx.drawImage(video,0,0,canvas.width,canvas.height);onProgress(Math.min(99,Math.round(video.currentTime/duration*100)));if(!video.ended)frame=requestAnimationFrame(draw)};
    recorder.start(250);try{await video.play();draw();await completed;}catch(e){throw e}finally{if(recorder.state!=='inactive')recorder.stop()}
    await done;const base=(recorder.mimeType||mime).split(';')[0];const blob=new Blob(chunks,{type:base});checkVideoSize(blob);return {blob,poster,duration};
  }finally{cancelAnimationFrame(frame);video.pause();if(recorder&&recorder.state!=='inactive')recorder.stop();stream?.getTracks().forEach(t=>t.stop());video._rtAudioTracks?.forEach(t=>t.stop());try{source?.disconnect()}catch{}if(audio)audio.close().catch(()=>{});video.removeAttribute('src');video.load();URL.revokeObjectURL(url);if(host?.firstChild===video){host.replaceChildren();host.hidden=true}}
}
async function videoStorage(){throw Error('Cloud video is unavailable in the community preview.')}
async function refreshVideoCatalog(){const runEpoch=epoch;try{const data=await api('rpc/rt_video_catalog',{method:'POST',body:{}});if(runEpoch!==epoch)return false;if(!Array.isArray(data?.videos)||!Number.isFinite(data.used_bytes))throw Error('Invalid video catalog');state.videos=data.videos;state.videoBytes=data.used_bytes;updateVideoUsage();return true}catch{if(runEpoch===epoch)updateVideoUsage();return false}}
async function flushVideos(){if(videoFlushing||!profile||busy||!true)return;const runEpoch=epoch;videoFlushing=true;try{for(const [id,item] of videoPending){if(epoch!==runEpoch)return;if(item.status!=='waiting'||state.queue.some(x=>x.id===id))continue;const note=state.notes.find(n=>n.id===id&&!n.deleted);if(!note||state.conflicts.some(x=>x.id===id)){item.status='error';item.error='Memory could not sync. Keep the original video and try again.';continue}item.status='uploading';render();try{if(!await refreshVideoCatalog())throw Error('Video storage is unavailable. Try again after syncing.');if(videoMeta(id)){item.status='error';item.error='A video is already saved here. Play it from the memory; cancel this upload if it is the right one.';continue}checkVideoSize(item.blob);if(state.videoBytes+item.blob.size+(item.poster?.size||0)>VIDEO_BUDGET)throw Error('Video storage budget is full. Remove a video first.');await videoStorage('/'+id+'/clip',{method:'POST',body:item.blob,type:item.blob.type.split(';')[0]});if(epoch!==runEpoch)return;videoPending.delete(id);if(item.poster&&item.poster.size>0&&item.poster.size<=150000){try{await videoStorage('/'+id+'/poster.jpg',{method:'POST',body:item.poster,type:'image/jpeg'})}catch{/* The video still works without a thumbnail. */}}await refreshVideoCatalog();message('entryStatus','Video saved and synced.')}catch(e){if(epoch!==runEpoch)return;item.status='error';item.error=e.message||'Video upload failed. Try again.';}saveLocal();render()}}finally{if(epoch===runEpoch){videoFlushing=false;render()}}}
function queueVideo(id,video){videoPending.set(id,{...video,status:'waiting'});render();flushVideos()}
async function removeSavedVideo(id,ask=true){if(ask&&!confirm('Remove this video from the memory?'))return false;if(!true){message('entryStatus','Connect to the internet to remove a video.');return false}try{await videoStorage('',{method:'DELETE',type:'application/json',body:JSON.stringify({prefixes:[id+'/clip',id+'/poster.jpg']})});await refreshVideoCatalog();saveLocal();render();return true}catch(e){message('entryStatus','Could not remove the video: '+e.message);return false}}
async function deleteMemoryWithVideo(r){if(videoPending.has(r.id)){message('entryStatus','Cancel or finish the waiting video before deleting this memory.');return}if(videoMeta(r.id)&&!await removeSavedVideo(r.id,false))return;if(editing===r.id)reset();change(r,{deleted:true})}
function inlineVideo(r,v){const container=node('div',undefined,'inline-video'),preview=btn('▶ Play video',()=>openVideo(r),'video-play'),image=node('img',undefined,'video-poster');image.alt='Video preview';image.hidden=true;preview.append(image);container.append(preview,node('p',videoMB(v.size)+' · Tap to play','small'),btn('Remove video',()=>removeSavedVideo(r.id),'video-remove'));const e=epoch,g=inlineRenderGeneration;return {container,load:async()=>{if(!v.poster||!true)return;try{const blob=await videoStorage('/'+r.id+'/poster.jpg');if(epoch!==e||inlineRenderGeneration!==g)return;const url=URL.createObjectURL(blob);posterURLs.push(url);image.src=url;image.hidden=false;}catch{/* Play remains available. */}}}}
function pendingVideoCard(id,item){const el=node('div',undefined,'inline-video');el.append(node('p',item.status==='error'?item.error:item.status==='uploading'?'Uploading video… Keep this app open.':'Video waiting to sync. Keep this app open.','small'));if(item.status==='error')el.append(btn('Retry video',()=>{item.status='waiting';render();sync();flushVideos()}));if(item.status!=='uploading')el.append(btn('Cancel video upload',()=>{if(confirm('Cancel the unsaved video? Your original file is unchanged.')){videoPending.delete(id);render()}}));return el}
function closeVideo(){videoPlaybackGeneration++;const p=$('videoPlayer');if(p){p.pause();p.removeAttribute('src');p.load();p.hidden=true}if(activeVideoURL){URL.revokeObjectURL(activeVideoURL);activeVideoURL=null}if($('downloadVideo'))$('downloadVideo').hidden=true}
async function openVideo(r){const dialog=$('videoDialog');if(!dialog||!profile)return;closeVideo();const gen=videoPlaybackGeneration,e=epoch;message('videoTitle','Memory video');message('videoPlayStatus','Loading video…');if(!dialog.open)dialog.showModal();try{if(!true)throw Error('Connect to the internet to play this video.');const blob=await videoStorage('/'+r.id+'/clip');if(e!==epoch||gen!==videoPlaybackGeneration||!dialog.open)return;checkVideoSize(blob);activeVideoType=blob.type;activeVideoURL=URL.createObjectURL(blob);const p=$('videoPlayer');p.src=activeVideoURL;p.hidden=false;$('downloadVideo').hidden=false;message('videoPlayStatus','');p.play().catch(()=>{});}catch(err){if(e===epoch&&gen===videoPlaybackGeneration)message('videoPlayStatus',err.message||'Video unavailable.')}}
if($('videoFile'))$('videoFile').onchange=()=>{
  const f=$('videoFile').files[0];if(!f)return;if(!true){message('videoStatus','Connect to the internet before choosing a video.');$('videoFile').value='';return}
  videoSelected=f;videoDraft=null;videoGeneration++;$('prepareVideo').hidden=false;$('cancelVideo').hidden=false;
  message('videoStatus','Selected · '+videoMB(f.size)+'. Tap Prepare video to continue.');$('videoFile').value='';
};
if($('prepareVideo'))$('prepareVideo').onclick=async()=>{
  const f=videoSelected;if(!f||videoPreparing)return;
  const gen=++videoGeneration;videoDraft=null;videoPreparing=true;$('videoFile').disabled=true;$('prepareVideo').hidden=true;updateSaveButton();
  message('videoStatus','Reading video… Keep this screen open.');$('cancelVideo').hidden=true;
  try{const result=await compressVideo(f,p=>{if(gen===videoGeneration)message('videoStatus','Compressing video… '+p+'% — keep this screen open.')},()=>gen!==videoGeneration);if(gen!==videoGeneration)return;videoDraft=result;videoSelected=null;message('videoStatus','Ready to save · '+videoMB(result.blob.size)+' · '+Math.round(result.duration)+' seconds.')}
  catch(err){if(gen===videoGeneration){message('videoStatus',err.message||'Could not prepare video.');$('prepareVideo').hidden=false}}
  finally{if(gen===videoGeneration){videoPreparing=false;$('videoFile').disabled=false;updateSaveButton();$('cancelVideo').hidden=false}}
};
if($('cancelVideo'))$('cancelVideo').onclick=clearVideoDraft;
if($('closeVideo'))$('closeVideo').onclick=()=>$('videoDialog').close();
if($('videoDialog'))$('videoDialog').addEventListener('close',closeVideo);
if($('downloadVideo'))$('downloadVideo').onclick=()=>{if(!activeVideoURL)return;const a=node('a');a.href=activeVideoURL;a.download='Remember-Together-video'+(activeVideoType.startsWith('video/webm')?'.webm':'.mp4');document.body.append(a);a.click();a.remove()};
if($('dialogVideoButton'))$('dialogVideoButton').onclick=()=>{if(dialogNote)openVideo(dialogNote)};
window.addEventListener('beforeunload',e=>{if(videoDraft||videoSelected||videoPreparing||videoPending.size){e.preventDefault();e.returnValue=''}});

let recoveryToken=null;
$('forgot').onclick=async()=>{const email=$('email').value.trim();if(!email||!$('email').checkValidity())return message('loginStatus','Enter your email address first.');$('forgot').disabled=true;try{await raw('/auth/v1/recover?redirect_to='+encodeURIComponent(location.origin+'/'),{method:'POST',body:{email}});message('loginStatus','If your account exists, check your email for a new reset link.')}catch(e){message('loginStatus',e.message)}finally{$('forgot').disabled=false}};
$('recoveryForm').onsubmit=async e=>{e.preventDefault();const password=$('newPassword').value;if(password!==$('confirmPassword').value)return message('recoveryStatus','Passwords do not match.');$('resetPassword').disabled=true;try{await raw('/auth/v1/user',{method:'PUT',token:recoveryToken,body:{password}});recoveryToken=null;session=null;localStorage.removeItem(AUTH);$('newPassword').value='';$('confirmPassword').value='';$('recovery').hidden=true;$('login').hidden=false;message('loginStatus','Password changed. Sign in with your new password.')}catch(e){message('recoveryStatus',e.message+' — request a fresh reset link if expired.')}finally{$('resetPassword').disabled=false}};
(async()=>{if(!configured)return message('loginStatus','Setup required: connect your Supabase project using the included guide.');const h=new URLSearchParams(location.hash.slice(1));const q=new URLSearchParams(location.search);if(h.get('type')==='recovery'||h.has('error')||q.has('error')){history.replaceState(null,'',location.pathname);if(h.get('type')==='recovery'&&h.get('access_token')){recoveryToken=h.get('access_token');$('login').hidden=true;$('recovery').hidden=false;return;}message('loginStatus','Reset link invalid or expired. Request a new one.');return;}const s=read(AUTH,null);if(!s?.user?.id)return;session=s;try{openAccount(await getProfile())}catch(err){const cached=read(key(),null);if(cached?.profile&&(!true||!err.status)){openAccount(cached.profile);syncStatus('Offline — showing this device’s saved memories.')}else{session=null;message('loginStatus','Sign in again. Unsynced changes are kept on this device.')}}})();



// Daily Journal uses its own server-side store. Do not persist shared journal
// rows locally: an author's later visibility change must take effect on refresh.
let journalRows=[],journalEditing=null,journalPhotoDraft=undefined,journalPhotoBusy=false,journalBusy=false,journalGeneration=0,journalLoad=0,journalPending=null;
function journalDayValue(date=new Date()){return localDate(date.toISOString()).slice(0,10)}
function journalDayBounds(day){const start=new Date(day+'T00:00:00'),end=new Date(start);end.setDate(end.getDate()+1);return [start.toISOString(),end.toISOString()]}
function journalPhotoPreview(){if(!$('journalPreview'))return;const p=$('journalPreview'),exists=journalPhotoDraft===undefined?!!journalEditing?.has_photo:!!journalPhotoDraft;p.hidden=!validPhoto(journalPhotoDraft);if(!p.hidden)p.src=journalPhotoDraft;else p.removeAttribute('src');$('journalRemovePhoto').hidden=!exists}
function journalLockForm(lock){for(const id of ['journalText','journalVisibility','journalTime','journalPhoto','journalRemovePhoto','journalCancel'])if($(id))$(id).disabled=lock}
// Durable new journal text and exact retry payload, scoped to one signed-in account.
let rtJournalDraft=null,rtJournalDraftLoaded=false;
function rtJournalDraftKey(){return PREFIX+'journal-draft:'+session.user.id}
function rtJournalDraftStatus(t){if(!$('rtJournalDraftStatus'))return;message('rtJournalDraftStatus',t);$('rtJournalDiscardDraft').hidden=!rtJournalDraft||!!journalEditing||!!journalPending}
function rtJournalDraftClearState(){rtJournalDraft=null;rtJournalDraftLoaded=false;if($('rtJournalDraftStatus'))rtJournalDraftStatus('')}
function rtJournalDraftRead(){
 if(!session||!$('rtJournalDraftStatus'))return;const d=read(rtJournalDraftKey(),null);
 if(!d||typeof d.updated!=='string'||typeof d.fields?.text!=='string'||!['private','shared'].includes(d.fields.visibility)||typeof d.fields.time!=='string')return;
 if(d.pending){const x=d.pending;if(typeof x.id!=='string'||typeof x.op!=='string'||x.base!==0||typeof x.data?.body!=='string'||!['private','shared'].includes(x.data.visibility)||!Number.isFinite(Date.parse(x.data.occurred_at))||typeof x.fingerprint!=='string'||(x.data.photo_data!==undefined&&x.data.photo_data!==null&&!validPhoto(x.data.photo_data)))return}
 if(d.fields.text.trim()||d.pending)rtJournalDraft=d;
}
function rtJournalDraftFields(){return {text:$('journalText').value,visibility:$('journalVisibility').value,time:$('journalTime').value}}
function rtJournalDraftPersist(pending=null){
 if(!session||journalEditing||!$('rtJournalDraftStatus'))return true;
 const fields=rtJournalDraftFields();if(!fields.text.trim()&&!pending){if(rtJournalDraft)rtJournalDraftStatus('Previous text draft is still backed up. Discard it explicitly to remove it.');return true}
 const d={updated:new Date().toISOString(),fields,pending};
 try{localStorage.setItem(rtJournalDraftKey(),JSON.stringify(d));rtJournalDraft=d;rtJournalDraftLoaded=true;rtJournalDraftStatus(pending?'Retry information saved on this device; cloud save not confirmed yet.':'Text draft saved on this device, not yet in Journal. Unsubmitted photos are not backed up.');rtUpdateHome();return true}catch{rtJournalDraftStatus('Could not back up this draft. Keep this screen open or copy your text.');return false}
}
function rtJournalDraftRemove(){
 if(!session||!$('rtJournalDraftStatus'))return true;
 try{localStorage.removeItem(rtJournalDraftKey());rtJournalDraft=null;rtJournalDraftLoaded=false;rtJournalDraftStatus('');rtUpdateHome();return true}catch{rtJournalDraftStatus('Could not remove the local draft. A saved retry retains its original operation identity.');return false}
}
function rtJournalDraftRestore(){
 if(!rtJournalDraft||rtJournalDraftLoaded||journalEditing||journalPending||!$('rtJournalDraftStatus'))return;
 const d=rtJournalDraft;$('journalText').value=d.fields.text;$('journalVisibility').value=d.fields.visibility;$('journalTime').value=d.fields.time;rtJournalDraftLoaded=true;
 if(d.pending){journalPending=d.pending;journalPhotoDraft=d.pending.data.photo_data;journalLockForm(true);$('journalSave').disabled=false;message('journalSave','Retry save');journalPhotoPreview();rtJournalDraftStatus('Previous save was not confirmed. Retry the same note without creating a second one.')}
 else rtJournalDraftStatus('Recovered text draft from this device. Reattach any unsaved photos before saving.');
}
function rtJournalDraftInput(){if(journalPending)return;if(journalEditing)rtEditWrite('journal');else rtJournalDraftPersist()}
function rtResumeTarget(){if(rtDraft&&rtJournalDraft)return Date.parse(rtDraft.updated)>=Date.parse(rtJournalDraft.updated)?'capture':'journal';return rtDraft?'capture':rtJournalDraft?'journal':null}
function resetJournalForm(){if(!$('journalForm'))return;rtJournalDraftLoaded=false;rtJournalDraftStatus('');if($('rtJournalDiscardDraft'))$('rtJournalDiscardDraft').hidden=true;journalLockForm(false);$('journalSave').disabled=false;journalGeneration++;journalEditing=null;journalPhotoDraft=undefined;journalPhotoBusy=false;journalPending=null;$('journalText').value='';$('journalVisibility').value='private';$('journalPhoto').value='';$('journalTime').value='';$('journalExtra').open=false;$('journalCancel').hidden=true;message('journalSave','Save note');journalPhotoPreview()}
function resetJournalAccount(){resetJournalReminder();journalLoad++;journalRows=[];journalBusy=false;resetJournalForm();if($('journalPanel')){$('journalPanel').hidden=true;$('journalList').replaceChildren();$('journalSearch').value='';$('journalScope').value='both';$('journalDay').value=journalDayValue();message('journalStatus','');message('journalListStatus','')}}
function journalVisibleRows(rows,scope,query,user){const q=query.trim().toLowerCase();return rows.filter(r=>!r.deleted&&(r.owner_id===user||r.visibility==='shared')&&(scope==='both'||scope==='mine'&&r.owner_id===user||scope==='shared'&&r.visibility==='shared')&&(!q||r.body.toLowerCase().includes(q)))}
async function journalPhoto(r){const rows=await api('rt_journal_photos?select=image_data&entry_id=eq.'+encodeURIComponent(r.id));if(rows.length!==1||!validPhoto(rows[0].image_data))throw Error('Photo unavailable');return rows[0].image_data}
function renderJournal(){if(!$('journalList')||!session)return;const list=$('journalList');list.replaceChildren();const visible=journalVisibleRows(journalRows,$('journalScope').value,$('journalSearch').value,session.user.id);if(!visible.length){list.append(node('p','No notes for this view.','empty'));return}
 for(const r of visible){const card=node('article',undefined,'note');const mine=r.owner_id===session.user.id;card.append(node('p',new Date(r.occurred_at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})+' · '+(mine?'You':'Shared by your partner')+' · '+(r.visibility==='private'?'Only me':'Shared (simulated)'),'small'),node('p',r.body||'Photo note','body'));const actions=node('div',undefined,'actions');
 if(r.has_photo){actions.append(btn('View photo',async()=>{const captured=epoch;try{const data=await journalPhoto(r);if(captured!==epoch||$('journalPanel').hidden)return;const img=node('img');img.src=data;img.alt='Journal photo';img.className='photo-view';card.append(img)}catch{message('journalStatus','This photo is no longer available. Refresh notes.')}}))}
 if(mine)actions.append(btn('Edit note',()=>{if(journalBusy||journalPhotoBusy||journalPending)return;if(rtEditDrafts.journal){rtEditResume('journal');return}if(($('journalText').value||journalPhotoDraft||journalEditing)&&!confirm('Replace the visible journal text? Any backed-up new-note draft will remain.'))return;rtJournalBeginEdit(r)}));
 actions.append(btn('Copy to memory',async()=>{if(journalBusy||photoBusy||videoPreparing||videoBusy()||editing||$('memory').value.trim()||photoDraft||videoDraft||videoSelected)return message('journalStatus','Finish or cancel the memory you are editing first.');const captured=epoch;let data;try{if(r.has_photo)data=await journalPhoto(r);if(captured!==epoch)return;if(editing||$('memory').value.trim()||photoDraft||videoDraft||videoSelected)return message('journalStatus','Finish the memory you just started first.');$('memory').value=r.body||'';$('visibility').value=r.visibility;$('originalDate').value=localDate(r.occurred_at).slice(0,10);if(data){photoDraft=data;showPhotoDraft(null)}rtScreen('capture');$('entryHeading').scrollIntoView({block:'start'});$('memory').focus();message('entryStatus','Copied from the journal. Review and save as a memory when ready.');}catch{message('journalStatus','Could not copy the photo. Refresh and try again.')}}));
 card.append(actions);list.append(card);}
}
async function loadJournal(){if(!session||!profile||!$('journalPanel')||$('journalPanel').hidden)return;const captured=epoch,request=++journalLoad;const day=$('journalDay').value;if(!day)return;message('journalListStatus','Loading notes…');journalRows=[];renderJournal();try{const [start,end]=journalDayBounds(day);const q='select=id,owner_id,visibility,body,occurred_at,created_at,revision,has_photo&occurred_at=gte.'+encodeURIComponent(start)+'&occurred_at=lt.'+encodeURIComponent(end)+'&order=occurred_at.asc,id.asc';const rows=await page('rt_journal_entries',q);if(captured!==epoch||request!==journalLoad||$('journalPanel').hidden)return;journalRows=rows;renderJournal();message('journalListStatus','Notes up to date.')}catch{if(captured===epoch&&request===journalLoad)message('journalListStatus','Could not load notes. Connect and refresh. No unsaved text was cleared.')}}
function shiftJournalDay(delta){const d=new Date(($('journalDay').value||journalDayValue())+'T00:00:00');d.setDate(d.getDate()+delta);$('journalDay').value=journalDayValue(d);loadJournal()}
async function saveJournal(e){e.preventDefault();if(!session||journalBusy||journalPhotoBusy)return;if(!true)return message('journalStatus','You are offline. Your text is still here; reconnect before saving.');const body=$('journalText').value.trim();const hasPhoto=journalPhotoDraft===undefined?!!journalEditing?.has_photo:!!journalPhotoDraft;if(!body&&!hasPhoto)return message('journalStatus','Write a few words or choose a photo.');const t=$('journalTime').value?new Date($('journalTime').value):new Date();if(isNaN(t))return message('journalStatus','Choose a valid date and time.');const data={body,visibility:$('journalVisibility').value,occurred_at:t.toISOString(),...(journalPhotoDraft!==undefined?{photo_data:journalPhotoDraft}:{})};
// Retain identity and exact operation for retry after uncertain delivery.
const fingerprint=JSON.stringify({...data,occurred_at:$('journalTime').value||''});if(journalPending&&journalPending.fingerprint!==fingerprint)return message('journalStatus','Last save is uncertain. Restore the previous text/date/visibility and retry before starting a new note.');if(!journalPending){const next={fingerprint,id:journalEditing?.id||uuid(),op:uuid(),base:journalEditing?.revision||0,data};if(!(journalEditing?rtEditWrite('journal',next):rtJournalDraftPersist(next)))return message('journalStatus','Could not preserve retry information. Your note is still here; copy it or try again after freeing device storage.');journalPending=next;if(!journalEditing)rtJournalDraftStatus('Retry information saved on this device; cloud save not confirmed yet.');}
const pending=journalPending,captured=epoch;journalBusy=true;journalLockForm(true);$('journalSave').disabled=true;message('journalStatus','Saving…');try{const r=await api('rpc/rt_journal_save',{method:'POST',body:{p_id:pending.id,p_op:pending.op,p_base:pending.base,p_data:pending.data}});if(captured!==epoch)return;if(r?.status==='ok'){const savedDay=journalDayValue(new Date(pending.data.occurred_at)),wasEdit=!!journalEditing;if(wasEdit)rtEditRemove('journal');else rtJournalDraftRemove();resetJournalForm();if(wasEdit)rtJournalDraftRestore();$('journalDay').value=savedDay;message('journalStatus','✓ Note saved.');loadJournal()}else if(r?.status==='conflict'){journalPending=null;if(journalEditing)rtEditWrite('journal',null);if(!journalEditing){if($('journalText').value.trim())rtJournalDraftPersist();else rtJournalDraftRemove()}message('journalStatus','This note changed elsewhere. Your text is still here. Copy it before refreshing.')}else throw Error('Unknown response')}catch(err){if(captured===epoch){if(err.status===400||err.status===403){journalPending=null;if(journalEditing)rtEditWrite('journal',null);if(!journalEditing){if($('journalText').value.trim())rtJournalDraftPersist();else rtJournalDraftRemove()}message('journalStatus','The server rejected this note; your text is still here. Check visibility and try again.')}else {message('journalSave','Retry save');message('journalStatus','Save not confirmed. Tap Retry save. Your note is preserved here.')}}}finally{if(captured===epoch){journalBusy=false;$('journalSave').disabled=false;journalLockForm(!!journalPending)}}}
function openJournal(review=false,focusEntry=true){if(!session||!profile||!$('journalPanel'))return;const wasHidden=$('journalPanel').hidden;rtScreen('journal');rtJournalDraftRestore();$('journalPanel').hidden=false;if(wasHidden||review)$('journalDay').value=journalDayValue();if(review){$('journalDay').scrollIntoView({block:'center'});$('journalDay').focus()}else{$('journalPanel').scrollIntoView({block:'start'});if(focusEntry)$('journalText').focus();else $('journalHeading').focus()}loadJournal()}
if($('openJournal'))$('openJournal').onclick=()=>openJournal();
if($('closeJournal'))$('closeJournal').onclick=()=>{if(journalBusy||journalPhotoBusy)return;$('journalPanel').hidden=true;journalLoad++;journalRows=[];$('journalList').replaceChildren();rtGo('home');};
if($('journalForm'))$('journalForm').addEventListener('submit',saveJournal);
if($('rtJournalDraftStatus')){for(const id of ['journalText','journalVisibility','journalTime']){ $(id).addEventListener('input',rtJournalDraftInput);$(id).addEventListener('change',rtJournalDraftInput)}$('rtJournalDiscardDraft').onclick=()=>{if(rtJournalDraft&&!journalPending&&!journalEditing&&!journalBusy&&confirm('Discard this unsaved journal text draft? Saved journal notes will not be affected.')&&rtJournalDraftRemove())resetJournalForm()}}
if($('journalCancel'))$('journalCancel').onclick=()=>{if(!journalBusy&&!journalPending&&confirm('Discard unsaved changes to this journal note?')){const wasEdit=!!journalEditing;if(wasEdit&&!rtEditRemove('journal'))return;resetJournalForm();if(wasEdit)rtJournalDraftRestore()}};
if($('journalPhoto'))$('journalPhoto').onchange=async()=>{const f=$('journalPhoto').files[0];if(!f||journalBusy||journalPending)return;const gen=++journalGeneration,captured=epoch;journalPhotoBusy=true;$('journalSave').disabled=true;message('journalStatus','Preparing photo…');try{const data=await compressPhoto(f);if(gen===journalGeneration&&captured===epoch){journalPhotoDraft=data;journalPhotoPreview();message('journalStatus','Photo ready.')}}catch(err){if(gen===journalGeneration&&captured===epoch)message('journalStatus',err.message||'Could not attach photo.')}finally{if(gen===journalGeneration&&captured===epoch){journalPhotoBusy=false;$('journalSave').disabled=false}}};
if($('journalRemovePhoto'))$('journalRemovePhoto').onclick=()=>{if(journalBusy||journalPending)return;journalGeneration++;journalPhotoBusy=false;journalPhotoDraft=null;$('journalPhoto').value='';$('journalSave').disabled=false;journalPhotoPreview()};
if($('journalPrevious'))$('journalPrevious').onclick=()=>shiftJournalDay(-1);
if($('journalNext'))$('journalNext').onclick=()=>shiftJournalDay(1);
if($('journalToday'))$('journalToday').onclick=()=>{$('journalDay').value=journalDayValue();loadJournal()};
if($('journalDay'))$('journalDay').onchange=loadJournal;
if($('journalRefresh'))$('journalRefresh').onclick=loadJournal;
if($('journalSearch'))$('journalSearch').oninput=renderJournal;
if($('journalScope'))$('journalScope').onchange=renderJournal;
// Account-scoped reminder settings; not cached on shared devices.
let journalReminderRevision=null,journalReminderZone=null,journalReminderRequest=0,journalReminderBusy=false;
function deviceReviewZone(){try{return Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'}catch{return 'UTC'}}
function lockReminderSettings(locked){for(const id of ['journalReminderEnabled','journalReminderTime','journalReminderUseZone','journalReminderSave'])if($(id))$(id).disabled=locked}
function displayReminderZone(){message('journalReminderZone','Time zone: '+(journalReminderZone||deviceReviewZone()).replaceAll('_',' '))}
function resetJournalReminder(){journalReminderRequest++;journalReminderRevision=null;journalReminderZone=null;journalReminderBusy=false;if(!$('journalReminderForm'))return;$('journalReminderDetails').open=false;$('journalReminderEnabled').checked=false;$('journalReminderTime').value='20:00';lockReminderSettings(true);displayReminderZone();message('journalReminderStatus','')}
async function loadJournalReminder(){if(!session||!profile||journalReminderBusy||!$('journalReminderForm'))return;const request=++journalReminderRequest,captured=epoch;lockReminderSettings(true);message('journalReminderStatus','Loading your settings…');try{
 const rows=await api('rt_journal_review_settings?select=enabled,review_time,timezone,revision');
 if(captured!==epoch||request!==journalReminderRequest)return;
 if(!Array.isArray(rows)||rows.length>1)throw Error('Unexpected settings');
 const r=rows[0];journalReminderRevision=r?.revision??0;journalReminderZone=r?.timezone||deviceReviewZone();
 $('journalReminderEnabled').checked=!!r?.enabled;$('journalReminderTime').value=r?.review_time?.slice(0,5)||'20:00';displayReminderZone();lockReminderSettings(false);
 message('journalReminderStatus',r?.enabled?'Your reminder is enabled. Device notifications must also be enabled.':'Your reminder is off.');
 }catch{if(captured===epoch&&request===journalReminderRequest){journalReminderRevision=null;message('journalReminderStatus','Could not load your settings. Reconnect and tap Refresh saved settings.')}}}
async function saveJournalReminder(e){e.preventDefault();if(!session||journalReminderBusy||journalReminderRevision===null)return;if(!true)return message('journalReminderStatus','Connect to the internet before saving reminder settings.');
 const data={p_enabled:$('journalReminderEnabled').checked,p_time:$('journalReminderTime').value,p_timezone:journalReminderZone,p_base:journalReminderRevision};
 if(!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(data.p_time))return message('journalReminderStatus','Choose a valid reminder time.');
 const captured=epoch;journalReminderBusy=true;lockReminderSettings(true);message('journalReminderStatus','Saving settings…');
 try{const r=await api('rpc/rt_journal_review_save',{method:'POST',body:data});if(captured!==epoch)return;
 if(r?.status==='ok'){journalReminderRevision=r.revision;message('journalReminderStatus',data.p_enabled?'✓ Saved. Your reminder is on. Also enable device notifications.':'✓ Saved. Your reminder is off.')}
 else if(r?.status==='conflict'){journalReminderRevision=null;message('journalReminderStatus','Settings changed on another device. Refresh saved settings before trying again.')}
 else throw Error('Unexpected response');
 }catch{if(captured===epoch)message('journalReminderStatus','Save not confirmed. Your selection is still here; tap Save reminder settings to retry.')}
 finally{if(captured===epoch){journalReminderBusy=false;lockReminderSettings(journalReminderRevision===null)}}}
if($('journalReminderDetails'))$('journalReminderDetails').addEventListener('toggle',()=>{if($('journalReminderDetails').open&&journalReminderRevision===null)loadJournalReminder()});
if($('journalReminderReload'))$('journalReminderReload').onclick=loadJournalReminder;
if($('journalReminderUseZone'))$('journalReminderUseZone').onclick=()=>{journalReminderZone=deviceReviewZone();displayReminderZone()};
if($('journalReminderForm'))$('journalReminderForm').addEventListener('submit',saveJournalReminder);
if(navigator.serviceWorker?.addEventListener)navigator.serviceWorker.addEventListener('message',e=>{if(e.data?.kind==='journal-review')openJournal(true)});
function maybeOpenJournalReview(){if(typeof location!=='undefined'&&location.hash==='#journal-review'){openJournal(true);if(typeof history!=='undefined')history.replaceState(null,'',location.pathname+location.search)}}



// Dedicated screens and local, account-scoped layout preferences. No data migration.
const RT_SECTIONS={home:'Home',memories:'Memories',journal:'Journal',capture:'Capture',reminders:'Reminders',more:'More'};
const RT_ICONS={home:'⌂',memories:'♡',journal:'▤',capture:'＋',reminders:'♢',more:'⋯'};
const RT_FEATURES={remember:'Help me remember',capture:'Quick Capture',memories:'Memories',journal:'Daily Journal',reminders:'Reminders'};
const RT_FEATURE_ICONS={remember:'🧠',capture:'＋',memories:'♡',journal:'▤',reminders:'♢'};
const RT_BUTTON_KEYS=[...Object.keys(RT_FEATURES).map(k=>'home:'+k),...Object.keys(RT_SECTIONS).map(k=>'nav:'+k)];
const RT_BUTTON_CHOICES={style:['plain','raised'],shape:['square','rounded','pill'],surface:['flat','subtle','semi','sculpted','detailed'],depth:[0,3,6,10,16],motion:['firm','spring','soft','off']};
let rtOverrideTarget='home:remember';
const RT_WIDGETS={links:'Quick access',memory:'Memory of the day',journal:'Today’s journal',resume:'Continue',unfinished:'Unfinished entries',reminders:'Upcoming reminders'};
const RT_WIDGET_IDS={links:'rtWidgetLinks',memory:'rtWidgetMemory',journal:'rtWidgetJournal',resume:'rtWidgetResume',unfinished:'rtWidgetUnfinished',reminders:'rtWidgetReminders'};
let rtPrefs=null,rtView='home',rtJournalRequest=0,rtPresetSelection='pastels',rtPresetPrevious=null;
let rtSimple=null,rtSimpleAsk=false;
function rtSimpleDefaults(){return {active:false,layout:'essential',entry:'smart',exit:'stay',reopen:'keep',previous:'home'}}
function rtNormalizeSimple(value){
 const d=rtSimpleDefaults(),v=value&&typeof value==='object'?value:{},pick=(k,choices)=>choices.includes(v[k])?v[k]:d[k];
 return {active:v.active===true,layout:pick('layout',['essential','everyday','familiar']),entry:pick('entry',['smart','stay','home']),exit:pick('exit',['stay','previous','home']),reopen:pick('reopen',['keep','normal','ask']),previous:pick('previous',Object.keys(RT_SECTIONS))};
}
function rtSimpleSave(){if(!session||!rtSimple)return false;try{localStorage.setItem(PREFIX+'simple:'+session.user.id,JSON.stringify(rtSimple));return true}catch{return false}}
function rtSimpleClear(){rtSimple=null;rtSimpleAsk=false;document.documentElement?.removeAttribute('data-rt-simple');if(!$('rtSimpleBar'))return;$('rtSimpleBar').hidden=true;$('rtSimpleTools').hidden=true;$('rtSimpleResume').hidden=true;message('rtSimpleStatus','');message('rtSimpleSettingsStatus','')}
function rtSimpleLoad(){
 if(!$('rtSimpleBar')||!session)return;
 rtSimple=rtNormalizeSimple(read(PREFIX+'simple:'+session.user.id,null));
 if(rtSimple.active&&rtSimple.reopen==='normal'){rtSimple.active=false;rtSimpleSave()}
 rtSimpleAsk=rtSimple.active&&rtSimple.reopen==='ask';
 rtSimpleControls();
}
function rtSimpleControls(){
 if(!rtSimple||!$('rtSimpleBar'))return;
 const on=rtSimple.active;
 document.documentElement?.setAttribute('data-rt-simple',String(on));
 $('rtSimpleBar').hidden=false;$('rtSimpleTools').hidden=!on;$('rtSimpleResume').hidden=!rtSimpleAsk;
 $('rtSimpleToggle').textContent=on?'Exit Simplified Mode':'Simplify';$('rtSimpleToggle').setAttribute('aria-pressed',String(on));
 $('rtGlobalSearch').hidden=on;$('rtNav').hidden=on;
 for(const [id,key] of Object.entries({rtSimpleLayout:'layout',rtSimpleEntry:'entry',rtSimpleExit:'exit',rtSimpleReopen:'reopen'}))$(id).value=rtSimple[key];
}
function rtSimpleLinks(){
 if(!rtSimple?.active)return rtPrefs.linkOrder.filter(k=>!rtPrefs.linkHidden.includes(k));
 if((rtEnergyLayout||rtSimple.layout)==='essential')return ['remember','capture'];
 if((rtEnergyLayout||rtSimple.layout)==='everyday')return ['remember','capture','memories','journal'];
 const chosen=rtPrefs.linkOrder.filter(k=>!rtPrefs.linkHidden.includes(k));return [...chosen,...['remember','capture'].filter(k=>!chosen.includes(k))];
}
function rtSimpleWorking(){
 if(rtView==='capture')return !!(editing||$('memory')?.value||photoDraft!==undefined||photoBusy||videoDraft||videoSelected||videoPreparing);
 if(rtView==='journal')return !!(journalEditing||$('journalText')?.value||journalPhotoDraft!==undefined||journalPhotoBusy||journalBusy||journalPending);
 if(rtView==='memories'||rtView==='reminders')return !!$('search')?.value;
 return !!$('rememberDialog')?.open;
}
function rtSimpleToggle(on){
 if(!rtPrefs||!rtSimple||rtSimple.active===on)return;
 const working=rtSimpleWorking(),before=rtView;rtSimpleAsk=false;
 if(on){rtSimple.previous=before;rtSimple.active=true;}else {rtSimple.active=false;rtEnergyLayout=null;}
 rtJournalRequest++;rtSimpleControls();rtRenderLayout();rtRenderPresets();const saved=rtSimpleSave();
 if(on&&(rtSimple.entry==='home'||(rtSimple.entry==='smart'&&!working)))rtGo('home');
 else if(!on&&rtSimple.exit==='home')rtGo('home');
 else if(!on&&rtSimple.exit==='previous'&&rtSimple.previous!==before){
  // Restore the screen without clearing searches, journal day selection or forms.
  rtScreen(rtSimple.previous);const heading={home:'rtHomeTitle',memories:'rtMemoriesTitle',reminders:'rtMemoriesTitle',capture:'entryHeading',journal:'journalHeading',more:'rtMoreTitle'}[rtSimple.previous];if(heading){$(heading).scrollIntoView({block:'start'});$(heading).focus()}
 }
 else if(!on&&rtView==='home')rtPreviewJournal();
 message('rtSimpleStatus',(on?'Simplified Mode is on.':'Regular layout restored.')+(saved?'':' Device storage unavailable; mode may reset on reopening.'));
}
function rtSimpleChange(key,value){
 if(!rtSimple)return;
 if(key==='layout')rtEnergyLayout=null;rtSimple=rtNormalizeSimple({...rtSimple,[key]:value});rtSimpleControls();
 const saved=rtSimpleSave();message('rtSimpleSettingsStatus',saved?'Preference saved on this device.':'Preference applied for now.');
 if(rtSimple.active){rtRenderLayout();rtRenderPresets()}
}
function rtDefaults(){return {nav:['home','memories','capture','journal'],widgets:['links','memory','journal','resume','unfinished','reminders'],hidden:['reminders'],wide:['links'],startup:'home',last:'memories',source:'favorites',chosen:false,linkOrder:Object.keys(RT_FEATURES),linkHidden:[],linkWide:['remember','capture'],widgetDetail:{},appearance:rtAppearanceDefaults()}}
function rtNormalize(v){
 const d=rtDefaults(),obj=v&&typeof v==='object'?v:{},uniq=(list,allowed)=>Array.isArray(list)?[...new Set(list.filter(x=>allowed.includes(x)))]:[];
 const routes=Object.keys(RT_SECTIONS).filter(x=>x!=='more'),widgets=Object.keys(RT_WIDGETS);
 const w=Array.isArray(obj.widgets)?uniq(obj.widgets,widgets):d.widgets;
 const features=Object.keys(RT_FEATURES),ordered=Array.isArray(obj.linkOrder)?uniq(obj.linkOrder,features):d.linkOrder;
 return {quickReminder:obj.quickReminder===true,nav:Array.isArray(obj.nav)?uniq(obj.nav,routes).slice(0,4):d.nav,widgets:[...w,...widgets.filter(x=>!w.includes(x))],hidden:Array.isArray(obj.hidden)?uniq(obj.hidden,widgets):d.hidden,wide:Array.isArray(obj.wide)?uniq(obj.wide,widgets):d.wide,startup:[...routes,'resume'].includes(obj.startup)?obj.startup:d.startup,last:routes.filter(x=>x!=='home').includes(obj.last)?obj.last:d.last,source:obj.source==='random'?'random':'favorites',chosen:obj.chosen===true||(v!=null&&!Object.hasOwn(obj,'chosen')),linkOrder:[...ordered,...features.filter(k=>!ordered.includes(k))],linkHidden:Array.isArray(obj.linkHidden)?uniq(obj.linkHidden,features):d.linkHidden,linkWide:Array.isArray(obj.linkWide)?uniq(obj.linkWide,features):d.linkWide,widgetDetail:Object.fromEntries(widgets.map(k=>[k,['compact','preview','detailed'].includes(obj.widgetDetail?.[k])?obj.widgetDetail[k]:'preview'])),appearance:rtNormalizeAppearance(obj.appearance)};
}
function rtSave(){if(!rtPrefs||!session)return;try{localStorage.setItem(PREFIX+'layout:'+session.user.id,JSON.stringify(rtPrefs));message('rtLayoutStatus','Layout saved on this device.');return true}catch{message('rtLayoutStatus','Device storage unavailable. Layout may reset when reopened.');return false}}
// Account-scoped recovery of new Quick Capture text (attachments and edits are not included).
const RT_DRAFT_FIELDS=['memory','visibility','audience','category','due','originalDate','pin','favorite','unfinished'];
let rtDraft=null,rtDraftLoaded=false,rtDraftAuto=false,rtDraftContext=true;
function rtDraftKey(){return PREFIX+'capture-draft:'+session.user.id}
function rtDraftSettingsKey(){return PREFIX+'recovery:'+session.user.id}
function rtDraftClearState(){rtDraft=null;rtDraftLoaded=false;rtDraftAuto=false;rtDraftContext=true;if($('rtDraftStatus')){message('rtDraftStatus','');message('rtDraftSettingsStatus','');$('rtRecoverySettings').open=false;$('rtDiscardDraft').hidden=true}}
function rtDraftRead(){
 if(!session||!$('rtDraftStatus'))return;
 const d=read(rtDraftKey(),null),prefs=read(rtDraftSettingsKey(),{})||{};
 rtDraftAuto=prefs.auto===true;rtDraftContext=prefs.context!==false;
 $('rtDraftAuto').checked=rtDraftAuto;$('rtDraftContext').checked=rtDraftContext;
 if(d&&typeof d.id==='string'&&typeof d.updated==='string'&&typeof d.fields?.memory==='string'&&d.fields.memory.trim()&&!state.notes.some(n=>n.id===d.id))rtDraft=d;
 else if(d&&state.notes.some(n=>n.id===d.id))try{localStorage.removeItem(rtDraftKey())}catch{}
}
function rtDraftSaveSettings(){if(!session)return;const auto=$('rtDraftAuto').checked,context=$('rtDraftContext').checked;try{localStorage.setItem(rtDraftSettingsKey(),JSON.stringify({auto,context}));rtDraftAuto=auto;rtDraftContext=context;message('rtDraftSettingsStatus','Preferences saved.');rtUpdateHome()}catch{$('rtDraftAuto').checked=rtDraftAuto;$('rtDraftContext').checked=rtDraftContext;message('rtDraftSettingsStatus','Could not save preferences on this device.')}}
function rtDraftStatus(t){if(!$('rtDraftStatus'))return;message('rtDraftStatus',t);$('rtDiscardDraft').hidden=!rtDraft||!!editing}
function rtDraftWrite(){
 if(editing){rtEditWrite('memory');return}if(!session||!$('rtDraftStatus'))return;
 const fields={};for(const id of RT_DRAFT_FIELDS){const el=$(id);if(el)fields[id]=['pin','favorite','unfinished'].includes(id)?!!el.checked:el.value}
 if(!fields.memory.trim()){if(rtDraft)rtDraftStatus('Previous text draft remains backed up until you discard it or save a memory.');return}
 const d={id:rtDraft?.id||uuid(),updated:new Date().toISOString(),fields};
 try{localStorage.setItem(rtDraftKey(),JSON.stringify(d));rtDraft=d;rtDraftLoaded=true;rtDraftStatus('Text draft saved on this device, not yet in Memories. Attachments are not backed up.');rtUpdateHome()}
 catch{rtDraftStatus('Could not back up this draft. Keep this screen open or copy your text.')}
}
function rtDraftRemove(){
 if(!session)return false;
 try{localStorage.removeItem(rtDraftKey());rtDraft=null;rtDraftLoaded=false;rtDraftStatus('');rtUpdateHome();return true}
 catch{rtDraftStatus('Could not remove the saved draft.');return false}
}
function rtDraftRestore(){
 if(!rtDraft||rtDraftLoaded||editing||!$('rtDraftStatus'))return;
 for(const id of RT_DRAFT_FIELDS){const el=$(id),v=rtDraft.fields[id];if(!el)continue;if(['pin','favorite','unfinished'].includes(id)){if(typeof v==='boolean')el.checked=v}else if(typeof v==='string')el.value=v}
 if($('category').value==='Reminder'||$('due').value)$('extra').open=true;rtDueRefresh();rtDraftLoaded=true;rtDraftStatus('Recovered text draft from this device. Check any attachments before saving.');
}
const RT_WIDGET_ACTIONS={rtMemoryOpen:'memories',rtJournalOpen:'journal',rtResume:'capture',rtHomeUnfinishedOpen:'memories',rtHomeReminderOpen:'reminders'};
function rtStyleHomeActions(p){
 for(const [id,feature] of Object.entries(RT_WIDGET_ACTIONS)){const b=$(id);if(!b)continue;b.setAttribute('data-rt-feature',feature);b.setAttribute('data-rt-button-key','home:'+feature);rtStyleButton(b,p)}
}
function rtClear(){if($('rtQuickReminderHome')){$('rtQuickReminderHome').hidden=true;$('rtQuickReminderPref').checked=false;$('rtQuickReminderList').hidden=true}rtEditClear();rtAidClear();rtRoutineClear();rtNoticeClear();rtJournalDraftClearState();rtDayClear();rtSyncPreviewClear();rtCalendarClose();rtDraftClearState();rememberReset();rtThemeClear();rtSimpleClear();rtJournalRequest++;rtPrefs=null;rtView='home';rtPresetSelection='pastels';rtPresetPrevious=null;rtOverrideTarget='home:remember';if(!$('rtNav'))return;$('search').value='';$('rtLayoutDetails').open=false;$('rtAppearanceDetails').open=false;$('rtButtonOverrides').open=false;$('rtPresetDetails').open=false;$('rtFirstPreset').hidden=true;filter='all';document.querySelectorAll('[data-filter]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.filter==='all')));for(const id of ['rtAppearanceStatus','rtOverrideStatus','rtFirstStatus','rtPresetStatus','rtSyncSummary','rtMemoryPreview','rtJournalPreview','rtHomeUnfinished','rtHomeReminder','rtResumeText','rtSearchText','rtLayoutStatus']){if(id==='rtSearchText')$(id).value='';else message(id,'')}for(const id of ['rtNav','rtHomeLinks','rtAllLinks','rtNavConfig','rtWidgetConfig','rtThemeColors','rtLinkConfig','rtFirstChoices','rtPresetChoices'])$(id).replaceChildren();$('rtHome').hidden=true;$('rtSyncSummary').hidden=true;$('rtGlobalSearch').hidden=true;$('rtNav').hidden=true;$('rtMore').hidden=true;}
function rtVisibleNotes(){return state.notes.filter(r=>!r.deleted&&(r.visibility==='shared'||r.owner_id===session?.user.id))}
function rtUpdateHome(){
 rtEditCues();if(!rtPrefs||!session||!$('rtHome'))return;rtNoticeRender();
 const all=rtVisibleNotes(),pool=all.filter(r=>!r.unfinished&&r.visibility==='shared'),fav=pool.filter(r=>r.favorite),choices=rtPrefs.source==='favorites'&&fav.length?fav:pool;
 const day=journalDayValue(),n=[...day].reduce((a,c)=>a*31+c.charCodeAt(0),0)>>>0;
 const r=choices.length?[...choices].sort((a,b)=>String(a.id).localeCompare(String(b.id)))[n%choices.length]:null;
 message('rtMemoryPreview',r?(r.body||'Photo memory').slice(0,rtPrefs.widgetDetail.memory==='detailed'?600:220):'Save a shared memory to see it here.');
 message('rtHomeUnfinished',ownUnfinished().length+' unfinished '+(ownUnfinished().length===1?'entry':'entries'));
 const reminders=all.filter(r=>!r.done&&r.due_at&&(r.visibility==='private'?r.owner_id===session.user.id:r.audience==='Both of us'||r.audience===profile?.name)).sort((a,b)=>a.due_at.localeCompare(b.due_at));
 message('rtHomeReminder',reminders.length?'Next: '+stamp(reminders[0].due_at):'No scheduled reminders.');
 const target=rtResumeTarget(),draft=target==='journal'?rtJournalDraft:rtDraft;if(rtSimple?.active)$('rtWidgetResume').hidden=!target||rtPrefs.hidden.includes('resume');
 message('rtResumeText',target?(rtDraftContext?(target==='journal'?(rtJournalDraft.pending?'Journal save not confirmed':'Daily Journal text draft'):'Quick Capture text draft')+' · '+stamp(draft.updated):'A text draft is ready to continue.'):'Last section: '+RT_SECTIONS[rtPrefs.last]);if($('rtResumeOther')){$('rtResumeOther').hidden=!(rtDraft&&rtJournalDraft);message('rtResumeOtherLabel',target==='journal'?'Continue Quick Capture':'Continue Daily Journal')}
}
async function rtPreviewJournal(){
 if(!rtPrefs||rtSimple?.active||rtView!=='home'||rtPrefs.hidden.includes('journal')||rtPrefs.widgetDetail.journal==='compact'||!session||!profile)return;
 const request=++rtJournalRequest,captured=epoch,day=journalDayValue(),user=session.user.id;
 message('rtJournalPreview','Loading today’s notes…');
 if(!true){message('rtJournalPreview','Connect to see today’s notes.');return}
 try{
  const [start,end]=journalDayBounds(day);
  const rows=await api('rt_journal_entries?select=owner_id,visibility,body,occurred_at&occurred_at=gte.'+encodeURIComponent(start)+'&occurred_at=lt.'+encodeURIComponent(end)+'&order=occurred_at.desc&limit=3');
  if(captured!==epoch||request!==rtJournalRequest||rtSimple?.active||rtView!=='home'||session?.user.id!==user||journalDayValue()!==day||rtPrefs.hidden.includes('journal')||rtPrefs.widgetDetail.journal==='compact')return;
  const notes=journalVisibleRows(rows,'both','',user);
  message('rtJournalPreview',notes.length?notes.slice(0,rtPrefs.widgetDetail.journal==='detailed'?3:1).map(r=>(r.body||'Photo note').slice(0,rtPrefs.widgetDetail.journal==='detailed'?220:100)).join('\n'):'No notes yet today.');
 }catch{if(captured===epoch&&request===rtJournalRequest&&rtView==='home')message('rtJournalPreview','Could not load today’s notes. Open the journal to refresh.')}
}
function rtRenderNav(){
 if(!rtPrefs)return;
 const nav=$('rtNav');nav.replaceChildren();
 for(const key of [...rtPrefs.nav,'more']){
  const b=btn('',()=>rtGo(key),'rt-nav-button');
  const glyph=node('span',RT_ICONS[key],'rt-nav-icon');glyph.setAttribute('aria-hidden','true');b.append(glyph,node('span',RT_SECTIONS[key]));
  b.setAttribute('data-rt-feature',key);b.setAttribute('data-rt-button-key','nav:'+key);rtStyleButton(b);rtAttachFeedback(b);if(rtView===key)b.setAttribute('aria-current','page');nav.append(b);
 }
}
function rtScreen(view){
 if(!rtPrefs||!Object.hasOwn(RT_SECTIONS,view))return;
 if(rtView==='home'&&view!=='home')rtJournalRequest++;
 if(view==='capture')rtDraftRestore();
 rtView=view;if($('rtQuickReminderList'))$('rtQuickReminderList').hidden=view!=='reminders';document.documentElement?.setAttribute('data-rt-view',view);$('rtSyncSummary').hidden=view==='more';
 for(const [id,visible] of Object.entries({rtHome:view==='home',rtMemories:view==='memories'||view==='reminders',rtCapture:view==='capture',rtMore:view==='more',rtSettings:view==='more',rtAccount:view==='more',journalPanel:view==='journal',rtLegacyQuick:false}))$(id).hidden=!visible;
 // A section switch does not reset either entry form.
 if(!rtSimple?.active&&view!=='home'&&view!=='more'){rtPrefs.last=view;rtSave()}
 rtRenderNav();rtUpdateHome();
 if(view==='home')rtPreviewJournal();
}
function rtGo(view){
 if(!rtPrefs)return;
 if(view==='journal'){openJournal(false,false);return}
 rtScreen(view);
 if(view==='reminders'){ $('search').value='';setFilter('reminders'); }
 else if(view==='memories'&&filter==='reminders'){setFilter('all')}
 const id={home:'rtHomeTitle',memories:'rtMemoriesTitle',reminders:'rtMemoriesTitle',capture:'entryHeading',more:'rtMoreTitle'}[view];
 if(id){$(id).scrollIntoView({block:'start'});$(id).focus()}
}
function rtMove(arr,key,delta){const i=arr.indexOf(key),j=i+delta;if(i<0||j<0||j>=arr.length)return;[arr[i],arr[j]]=[arr[j],arr[i]]}
function rtConfigRow(label,checked,change,move,width){
 const row=node('div',undefined,'rt-config-row'),check=node('input');check.type='checkbox';check.checked=checked;check.setAttribute('aria-label','Show '+label);check.addEventListener('change',()=>change(check.checked));
 const l=node('label');l.append(check,node('span',label));row.append(l);
 if(move){row.append(btn('↑',()=>move(-1),'rt-move'),btn('↓',()=>move(1),'rt-move'));row.children[1].setAttribute('aria-label','Move '+label+' up');row.children[2].setAttribute('aria-label','Move '+label+' down')}
 if(width)row.append(btn(width.label,width.fn));
 return row;
}
function rtRenderLayout(){
 if($('rtQuickReminderHome')){$('rtQuickReminderHome').hidden=!rtPrefs.quickReminder;$('rtQuickReminderPref').checked=rtPrefs.quickReminder}rtDayHome();rtRoutineHome();rtAidHome();
 const grid=$('rtWidgets');for(const key of rtPrefs.widgets){const w=$(RT_WIDGET_IDS[key]);w.hidden=rtSimple?.active?key!=='links'&&!(key==='resume'&&rtResumeTarget()&&!rtPrefs.hidden.includes(key)):rtPrefs.hidden.includes(key);w.setAttribute('data-wide',String(rtSimple?.active?key==='links':rtPrefs.wide.includes(key)));w.setAttribute('data-detail',rtPrefs.widgetDetail[key]||'preview');grid.append(w)}
 const links=['home','memories','journal','capture','reminders'];
 $('rtAllLinks').replaceChildren();for(const k of links)$('rtAllLinks').append(btn(RT_SECTIONS[k],()=>rtGo(k)));$('rtAllLinks').append(btn(RT_FEATURES.remember,rtOpenRemember));
 $('rtHomeLinks').replaceChildren();for(const k of rtSimpleLinks()){const b=btn('',k==='remember'?rtOpenRemember:()=>rtGo(k),'rt-feature-btn');const icon=node('span',RT_FEATURE_ICONS[k],'rt-feature-icon');icon.setAttribute('aria-hidden','true');b.append(icon,node('span',RT_FEATURES[k]),rtFeedbackMark());b.setAttribute('data-rt-feature',k);b.setAttribute('data-rt-button-key','home:'+k);rtStyleButton(b);b.setAttribute('data-wide',String(rtSimple?.active?true:rtPrefs.linkWide.includes(k)));rtAttachFeedback(b);$('rtHomeLinks').append(b)}
 const linkConfig=$('rtLinkConfig');linkConfig.replaceChildren();for(const k of rtPrefs.linkOrder)linkConfig.append(rtConfigRow(RT_FEATURES[k],!rtPrefs.linkHidden.includes(k),on=>{rtPrefs.linkHidden=on?rtPrefs.linkHidden.filter(x=>x!==k):[...rtPrefs.linkHidden,k];rtChanged()},delta=>{rtMove(rtPrefs.linkOrder,k,delta);rtChanged()},{label:rtPrefs.linkWide.includes(k)?'Wide':'Compact',fn:()=>{rtPrefs.linkWide=rtPrefs.linkWide.includes(k)?rtPrefs.linkWide.filter(x=>x!==k):[...rtPrefs.linkWide,k];rtChanged()}}));
 const configs=$('rtWidgetConfig');configs.replaceChildren();for(const k of rtPrefs.widgets){const row=rtConfigRow(RT_WIDGETS[k],!rtPrefs.hidden.includes(k),on=>{rtPrefs.hidden=on?rtPrefs.hidden.filter(x=>x!==k):[...rtPrefs.hidden,k];rtChanged()},delta=>{rtMove(rtPrefs.widgets,k,delta);rtChanged()}, {label:rtPrefs.wide.includes(k)?'Wide':'Compact',fn:()=>{rtPrefs.wide=rtPrefs.wide.includes(k)?rtPrefs.wide.filter(x=>x!==k):[...rtPrefs.wide,k];rtChanged()}});if(k!=='links'){const detail=node('select');detail.setAttribute('aria-label',RT_WIDGETS[k]+' detail');for(const [value,label] of [['compact','Compact'],['preview','Preview'],['detailed','Detailed']]){const option=node('option',label);option.value=value;detail.append(option)}detail.value=rtPrefs.widgetDetail[k]||'preview';detail.addEventListener('change',()=>{rtPrefs.widgetDetail[k]=detail.value;rtChanged();rtPreviewJournal()});row.append(detail)}configs.append(row)}
 const nav=$('rtNavConfig');nav.replaceChildren();const order=[...rtPrefs.nav,...links.filter(k=>!rtPrefs.nav.includes(k))];
 for(const k of order)nav.append(rtConfigRow(RT_SECTIONS[k],rtPrefs.nav.includes(k),on=>{if(on&&rtPrefs.nav.length>=4){rtRenderLayout();message('rtLayoutStatus','Choose up to four shortcuts. Remove one first.');return}rtPrefs.nav=on?[...rtPrefs.nav,k]:rtPrefs.nav.filter(x=>x!==k);rtChanged()},rtPrefs.nav.includes(k)?delta=>{rtMove(rtPrefs.nav,k,delta);rtChanged()}:null));
 for(const host of [linkConfig,configs,nav])for(const row of Array.from(host.children)){const label=row.children[0].children[1].textContent;for(const [i,el] of [row.children[0].children[0],...Array.from(row.children).slice(1)].entries())el.setAttribute('data-layout-focus',host.id+'-'+label.replace(/[^a-zA-Z0-9]/g,'')+'-'+i)}
 $('rtStartup').value=rtPrefs.startup;$('rtMemorySource').value=rtPrefs.source;rtRenderNav();rtUpdateHome();
}
function rtChanged(){const current=document.activeElement;const key=current?.getAttribute?.('data-layout-focus');rtRenderLayout();rtSave();if(key)document.querySelector?.('[data-layout-focus="'+key+'"]')?.focus()}
function rtBoot(){
 if(!$('rtNav')||!session)return;
 rtClear();rtPrefs=rtNormalize(read(PREFIX+'layout:'+session.user.id,null));const previous=read(PREFIX+'preset-undo:'+session.user.id,null);if(previous&&typeof previous==='object')rtPresetPrevious=rtNormalize(previous);if(Object.hasOwn(RT_COMPLETE_PRESETS,rtPrefs.appearance.preset))rtPresetSelection=rtPrefs.appearance.preset;$('rtNav').hidden=false;$('rtGlobalSearch').hidden=false;rtSimpleLoad();rtDraftRead();rtJournalDraftRead();rtEditLoad();rtDayLoad();rtRoutineLoad();rtAidLoad();rtAidSettings();
 rtRenderLayout();rtRenderAppearance();rtRenderPresets();
 const view=rtSimple?.active?'home':rtResumeTarget()&&rtDraftAuto?rtResumeTarget():rtPrefs.startup==='resume'?rtPrefs.last:rtPrefs.startup;
 rtGo(view);
}
if($('rtSimpleBar')){
 $('rtSimpleToggle').onclick=()=>rtSimpleToggle(!rtSimple?.active);
 $('rtSimpleHome').onclick=()=>rtGo('home');$('rtSimpleReminders').onclick=()=>rtGo('reminders');
 $('rtSimpleKeep').onclick=()=>{rtSimpleAsk=false;rtSimpleControls();message('rtSimpleStatus','Simplified Mode is on.')};
 $('rtSimpleNormal').onclick=()=>rtSimpleToggle(false);
 for(const [id,key] of Object.entries({rtSimpleLayout:'layout',rtSimpleEntry:'entry',rtSimpleExit:'exit',rtSimpleReopen:'reopen'}))$(id).onchange=()=>rtSimpleChange(key,$(id).value);
}
if($('rtNav')){
 $('rtGlobalSearch').addEventListener('submit',e=>{e.preventDefault();if(!rtPrefs)return;rtScreen('memories');$('search').value=$('rtSearchText').value;setFilter('all');$('rtMemoriesTitle').scrollIntoView({block:'start'});$('rtMemoriesTitle').focus()});
 $('rtCustomize').onclick=()=>{rtGo('more');$('rtLayoutDetails').open=true;$('rtLayoutDetails').scrollIntoView({block:'start'})};
 $('rtMemoryOpen').onclick=()=>{rtGo('memories');$('search').value='';setFilter(rtPrefs.source==='favorites'&&rtVisibleNotes().some(r=>r.favorite&&!r.unfinished&&r.visibility==='shared')?'favorites':'all')};
 $('rtJournalOpen').onclick=()=>rtGo('journal');
 $('rtResume').onclick=()=>rtGo(rtResumeTarget()||rtPrefs.last);if($('rtResumeOther'))$('rtResumeOther').onclick=()=>{if(rtDraft&&rtJournalDraft)rtGo(rtResumeTarget()==='journal'?'capture':'journal')};
 if($('rtDraftStatus')){for(const id of RT_DRAFT_FIELDS){$(id)?.addEventListener('input',()=>{rtDraftWrite();if(id==='category'||id==='due')rtDueRefresh()});$(id)?.addEventListener('change',()=>{rtDraftWrite();if(id==='category'||id==='due')rtDueRefresh()})}$('rtDiscardDraft').onclick=()=>{if(rtDraft&&!editing&&confirm('Discard this unsaved text draft? Saved memories will not be affected.')&&rtDraftRemove())reset()};$('rtDraftAuto').onchange=rtDraftSaveSettings;$('rtDraftContext').onchange=rtDraftSaveSettings;}
 $('rtHomeUnfinishedOpen').onclick=()=>{rtGo('memories');$('search').value='';setFilter('unfinished')};
 $('rtHomeReminderOpen').onclick=()=>rtGo('reminders');
 $('rtStartup').onchange=()=>{if(rtPrefs){rtPrefs.startup=$('rtStartup').value;rtSave()}};
 $('rtMemorySource').onchange=()=>{if(rtPrefs){rtPrefs.source=$('rtMemorySource').value;rtChanged()}};
 $('rtResetLayout').onclick=()=>{if(rtPrefs&&confirm('Restore the default Home and navigation layout? Your memories and notes stay unchanged.')){const {appearance,chosen,last}=rtPrefs;rtPrefs=rtNormalize({...rtDefaults(),chosen,last,appearance});rtChanged()}};
}

// Personal themes: chosen colors are stored; legible foregrounds are derived.
const RT_COLOR_FIELDS={bg:'Page background',card:'Card background',primary:'Primary buttons',home:'Home accent',memories:'Memories accent',journal:'Journal accent',capture:'Capture accent',reminders:'Reminders accent',unfinished:'Unfinished accent',more:'More accent',remember:'Help me remember accent'};
const RT_THEME_PALETTES={
 pastels:{light:['#f4f4f1','#ffffff','#a28ac8','#62b1a9','#6cb786','#779fca','#a28ac8','#d0ae68','#d49a82','#8a98c5','#62b1a9'],dark:['#22272b','#353b41','#a28ac8','#62b1a9','#6cb786','#779fca','#a28ac8','#d0ae68','#d49a82','#8a98c5','#62b1a9']},
 bold:{light:['#eff1f3','#ffffff','#7752b5','#087e89','#287953','#3468ad','#7752b5','#a46725','#b65d37','#626873','#087e89'],dark:['#22272b','#353b41','#7752b5','#087e89','#287953','#3468ad','#7752b5','#a46725','#b65d37','#626873','#087e89']},
 simplified:{light:['#ffffff','#ffffff','#315f4c','#315f4c','#315f4c','#3468ad','#315f4c','#805619','#9b6b1b','#596960','#315f4c'],dark:['#171e1a','#202b25','#80b79a','#80b79a','#80b79a','#94b9ed','#80b79a','#e5bc77','#d5a755','#a7b8ac','#80b79a']},

 original:{light:['#f3f5f0','#ffffff','#315f4c','#315f4c','#315f4c','#395a92','#315f4c','#805619','#9b6b1b','#596960'],dark:['#171e1a','#202b25','#80b79a','#80b79a','#80b79a','#94b9ed','#80b79a','#e5bc77','#d5a755','#a7b8ac']},
 cozy:{light:['#f8eee3','#fffaf4','#8b514b','#ab695e','#65815f','#577994','#93634a','#a66a28','#9b6b1b','#876758'],dark:['#29201e','#382b28','#e8aaa0','#e8aaa0','#a4c297','#a5c7e6','#e4b08d','#e7b77b','#e9bf75','#c6a89b']},
 calm:{light:['#eef4f4','#ffffff','#3b6875','#537c80','#4d765e','#486a9a','#57728b','#826a91','#a1772e','#667581'],dark:['#1b252b','#26333b','#9bc9d1','#a6c9cd','#a9caae','#a9c4ed','#bacce0','#d5bfe5','#e7c583','#bbc8d0']},
 playful:{light:['#fff7e8','#ffffff','#5450a1','#a85b23','#387e55','#406eb5','#a14f82','#9558a1','#b27622','#627789'],dark:['#272238','#382f46','#c5b9ff','#f7b879','#9cdbab','#9fcaff','#f5b1da','#e6b7f7','#f7cb77','#c4d1e2']},
 elegant:{light:['#f0edeb','#fbfaf8','#51465d','#74667e','#596d67','#536a78','#806957','#746177','#8b7043','#6f6862'],dark:['#212125','#2e2d32','#c9bed5','#c9bed5','#adc8be','#abc9d8','#d3b59f','#c9accd','#d9bf93','#c5bdb7']}
};
function rtAppearanceDefaults(){return {preset:'original',mode:'system',custom:{light:null,dark:null},text:'standard',buttons:'standard',density:'comfortable',reduce:false,tileStyle:'plain',navStyle:'traditional',depth:6,surface:'semi',shape:'rounded',motion:'firm',check:true,sound:false,vibration:false,overrides:{}}}
function rtHex(v){return typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)?v.toLowerCase():null}
function rtPalette(preset,mode){const vals=(RT_THEME_PALETTES[preset]||RT_THEME_PALETTES.original)[mode];return Object.fromEntries(Object.keys(RT_COLOR_FIELDS).map((k,i)=>[k,vals[i]||vals[3]]))}
function rtNormalizeOverrides(v){
 const out={};if(!v||typeof v!=='object')return out;
 for(const k of RT_BUTTON_KEYS){const row=v[k];if(!row||typeof row!=='object')continue;const clean={};for(const [field,choices] of Object.entries(RT_BUTTON_CHOICES))if(choices.includes(row[field]))clean[field]=row[field];if(Object.keys(clean).length)out[k]=clean}
 return out;
}
function rtNormalizeAppearance(v){
 const d=rtAppearanceDefaults(),o=v&&typeof v==='object'?v:{},custom={};
 for(const mode of ['light','dark']){const src=o.custom?.[mode];custom[mode]=src&&typeof src==='object'?Object.fromEntries(Object.entries(rtPalette('original',mode)).map(([k,val])=>[k,rtHex(src[k])||val])):null;}
 return {preset:Object.hasOwn(RT_THEME_PALETTES,o.preset)||o.preset==='custom'?o.preset:d.preset,mode:['system','light','dark'].includes(o.mode)?o.mode:d.mode,custom,text:['standard','large','extra'].includes(o.text)?o.text:d.text,buttons:o.buttons==='large'?'large':'standard',density:o.density==='compact'?'compact':'comfortable',reduce:o.reduce===true,tileStyle:o.tileStyle==='colored'?'colored':'plain',navStyle:['traditional','floating','raised'].includes(o.navStyle)?o.navStyle:d.navStyle,depth:RT_BUTTON_CHOICES.depth.includes(o.depth)?o.depth:d.depth,surface:RT_BUTTON_CHOICES.surface.includes(o.surface)?o.surface:d.surface,shape:RT_BUTTON_CHOICES.shape.includes(o.shape)?o.shape:d.shape,motion:RT_BUTTON_CHOICES.motion.includes(o.motion)?o.motion:d.motion,check:o.check!==false,sound:o.sound===true,vibration:o.vibration===true,overrides:rtNormalizeOverrides(o.overrides)};
}
function rtThemeMode(a){return a.mode==='system'?(window.matchMedia?.('(prefers-color-scheme: dark)').matches?'dark':'light'):a.mode}
function rtThemePalette(a,mode=rtThemeMode(a)){return a.preset==='custom'?(a.custom[mode]||rtPalette('original',mode)):rtPalette(a.preset,mode)}
function rtRGB(hex){return [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16))}
function rtLum(hex){const c=rtRGB(hex).map(x=>{const s=x/255;return s<=.04045?s/12.92:((s+.055)/1.055)**2.4});return .2126*c[0]+.7152*c[1]+.0722*c[2]}
function rtContrast(a,b){const x=rtLum(a),y=rtLum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)}
function rtForeground(bg){return rtContrast(bg,'#000000')>=rtContrast(bg,'#ffffff')?'#000000':'#ffffff'}
function rtBlend(a,b,t){const x=rtRGB(a),y=rtRGB(b);return '#'+x.map((v,i)=>Math.round(v*(1-t)+y[i]*t).toString(16).padStart(2,'0')).join('')}
function rtLegible(color,bg,minimum){if(rtContrast(color,bg)>=minimum)return color;const ink=rtForeground(bg);for(let i=1;i<=20;i++){const c=rtBlend(color,ink,i/20);if(rtContrast(c,bg)>=minimum)return c}return ink}
// Derive shaded stops that retain the same readable foreground across the surface.
function rtSurfaceStops(base,level){
 const amount=({flat:0,subtle:.07,semi:.15,sculpted:.25,detailed:.38})[level]??.15,ink=rtForeground(base);
 // Move only toward black or white along a single RGB ray. Shrink shading rather
 // than correcting a mixed color, so intermediate gradient colors stay legible.
 const stop=target=>{for(let i=20;i>0;i--){const c=rtBlend(base,target,amount*i/20);if(rtContrast(c,ink)>=4.52)return c}return base};
 return {ink,highlight:stop('#ffffff'),shade:stop('#000000')};
}
function rtThemeVars(p,surface='semi'){
 const cardInk=rtForeground(p.card),pageInk=rtForeground(p.bg),on=rtForeground(p.primary),accent=rtBlend(p.card,p.primary,.15);
 const out={'--rt-page-bg':p.bg,'--rt-page-ink':pageInk,'--rt-page-muted':rtLegible(rtBlend(p.bg,pageInk,.65),p.bg,4.5),'--rt-card-bg':p.card,'--rt-card-ink':cardInk,'--rt-card-muted':rtLegible(rtBlend(p.card,cardInk,.65),p.card,4.5),'--rt-primary':p.primary,'--rt-on-primary':on,'--rt-primary-border':rtLegible(p.primary,p.card,3),'--rt-card-line':rtLegible(rtBlend(p.card,cardInk,.35),p.card,3),'--rt-page-line':rtLegible(rtBlend(p.bg,pageInk,.35),p.bg,3),'--rt-accent-bg':accent,'--rt-accent-ink':rtForeground(accent),'--rt-link':rtLegible(p.primary,p.card,4.5),'--rt-page-link':rtLegible(p.primary,p.bg,4.5),'--rt-error':rtLegible('#b64141',p.card,4.5),'--rt-page-error':rtLegible('#b64141',p.bg,4.5)};
 for(const k of Object.keys(RT_COLOR_FIELDS).slice(3)){const bg=rtBlend(p.card,p[k],.18);out['--rt-'+k+'-bg']=bg;out['--rt-'+k+'-ink']=rtForeground(bg);out['--rt-'+k+'-border']=rtLegible(p[k],k==='home'?p.bg:p.card,3);}
 for(const k of ['home','memories','journal','capture','reminders','more','remember']){const tile=p[k],pressed=rtBlend(tile,'#000000',.28);out['--rt-tile-'+k+'-bg']=tile;out['--rt-tile-'+k+'-ink']=rtForeground(tile);out['--rt-tile-'+k+'-edge']=rtBlend(tile,'#000000',.46);out['--rt-tile-'+k+'-pressed']=pressed;out['--rt-tile-'+k+'-pressed-ink']=rtForeground(pressed);out['--rt-tile-'+k+'-line']=rtLegible(tile,p.card,3);const up=rtSurfaceStops(tile,surface),down=rtSurfaceStops(pressed,surface);for(const [key,val] of Object.entries({highlight:up.highlight,shade:up.shade,'pressed-highlight':down.highlight,'pressed-shade':down.shade}))out['--rt-tile-'+k+'-'+key]=val}
 return out;
}
// An override affects only that shortcut instance; missing settings inherit globally.
function rtEffectiveButton(key,a){const o=a.overrides?.[key]||{};return {style:o.style??(key?.startsWith('home:')?(a.tileStyle==='colored'?'raised':'plain'):key?.startsWith('nav:')?(a.navStyle==='raised'?'raised':'plain'):'raised'),shape:o.shape??a.shape,surface:o.surface??a.surface,depth:o.depth??a.depth,motion:o.motion??a.motion}}
function rtStyleButton(b,p=rtPrefs&&rtThemePalette(rtPrefs.appearance)){
 if(!b||!rtPrefs||!p)return;
 const a=rtPrefs.appearance,k=b.getAttribute('data-rt-button-key'),feature=b.getAttribute('data-rt-feature')||'capture';if(!Object.hasOwn(p,feature))return;
 const v=rtEffectiveButton(k,a),base=p[feature],pressed=rtBlend(base,'#000000',.28),up=rtSurfaceStops(base,v.surface),down=rtSurfaceStops(pressed,v.surface);
 for(const [name,val] of Object.entries({style:v.style,shape:v.shape,surface:v.surface,motion:v.motion,depth:v.depth}))b.setAttribute('data-rt-button-'+name,String(val));
 b.setAttribute('style','--rt-button-depth:'+v.depth+'px;--tile-highlight:'+up.highlight+';--tile-shade:'+up.shade+';--tile-pressed-highlight:'+down.highlight+';--tile-pressed-shade:'+down.shade);
}
function rtRefreshButtonStyles(p){
 rtStyleHomeActions(p);
 for(const id of ['rtRoutineHome','rtRoutineResumeHome','rtAidResumeHome','rtMemoryEditHome','rtJournalEditHome','rtRoutineMore','rtRoutineNew','rtRoutineNext','rtRoutineSave','rtAidHome','rtAidMore','rtAidSave','rtAidVoiceStart','rtAidVoiceSave']){const b=$(id);if(b){b.setAttribute('data-rt-feature','capture');b.setAttribute('data-rt-button-key','home:capture');rtStyleButton(b,p)}}for(const b of document.querySelectorAll('.rt-routine-action'))rtStyleButton(b,p);
 const other=$('rtResumeOther');if(other){other.setAttribute('data-rt-feature','journal');other.setAttribute('data-rt-button-key','home:journal');rtStyleButton(other,p)}
 for(const id of ['rtQuickReminderHome','rtQuickReminderList','rtDayHome','rtDayMore','rtDayRefresh','rtNoticeHome','rtNoticeMore','rtNoticeRefresh','rtNoticeReminders','rtNoticeJournal','rtNoticeSettings']){const b=$(id);if(b){b.setAttribute('data-rt-feature','reminders');b.setAttribute('data-rt-button-key','home:reminders');rtStyleButton(b,p)}}for(const b of document.querySelectorAll('.rt-day-action'))rtStyleButton(b,p);
 for(const b of document.querySelectorAll('.rt-calendar-action'))rtStyleButton(b,p);
 const previewButton=$('rtSyncPreviewButton');if(previewButton){previewButton.setAttribute('data-rt-feature','reminders');previewButton.setAttribute('data-rt-button-key','home:reminders');rtStyleButton(previewButton,p)}
 const calendar=$('rtCalendarDownload');if(calendar){calendar.setAttribute('data-rt-feature','reminders');calendar.setAttribute('data-rt-button-key','home:reminders');rtStyleButton(calendar,p)}
 for(const id of ['rtHomeLinks','rtNav'])for(const b of $(id)?.children||[])rtStyleButton(b,p);
 const preview=$('rtDepthPreview');preview?.setAttribute('data-rt-feature','capture');rtStyleButton(preview,p);
 const sample=$('rtOverridePreview');if(sample){sample.setAttribute('data-rt-button-key',rtOverrideTarget);sample.setAttribute('data-rt-feature',rtOverrideTarget.split(':')[1]);rtStyleButton(sample,p)}
}
function rtRenderOverrideControls(){
 if(!rtPrefs||!$('rtOverrideTarget'))return;
 $('rtOverrideTarget').value=rtOverrideTarget;
 const a=rtPrefs.appearance,o=a.overrides[rtOverrideTarget]||{};
 for(const [field,id] of Object.entries({style:'rtOverrideStyle',shape:'rtOverrideShape',surface:'rtOverrideSurface',depth:'rtOverrideDepth',motion:'rtOverrideMotion'}))$(id).value=Object.hasOwn(o,field)?String(o[field]):'';
 const [area,key]=rtOverrideTarget.split(':');message('rtOverridePreviewIcon',(area==='home'?RT_FEATURE_ICONS[key]:RT_ICONS[key]));message('rtOverridePreviewLabel','Try '+(area==='home'?RT_FEATURES[key]:RT_SECTIONS[key])+' style');$('rtOverrideReset').disabled=!Object.keys(o).length;
 rtRefreshButtonStyles(rtThemePalette(a));
}
function rtSetOverride(field,value){
 if(!rtPrefs||!RT_BUTTON_KEYS.includes(rtOverrideTarget)||!Object.hasOwn(RT_BUTTON_CHOICES,field))return;
 const a=rtPrefs.appearance,o={...a.overrides[rtOverrideTarget]};if(value==='')delete o[field];else {const v=field==='depth'?Number(value):value;if(!RT_BUTTON_CHOICES[field].includes(v))return;o[field]=v}
 const overrides={...a.overrides};if(Object.keys(o).length)overrides[rtOverrideTarget]=o;else delete overrides[rtOverrideTarget];a.overrides=rtNormalizeOverrides(overrides);
 rtRenderOverrideControls();const saved=rtSave();message('rtOverrideStatus',saved?'Button style saved on this device.':'Button style applied for now; device storage unavailable.');
}
function rtThemeClear(){
 const root=document.documentElement;if(!root)return;
 for(const name of ['data-rt-theme','data-rt-mode','data-rt-text','data-rt-buttons','data-rt-density','data-rt-reduce','data-rt-view','data-rt-tile-style','data-rt-nav-style','data-rt-motion','data-rt-check','data-rt-surface'])root.removeAttribute(name);
 for(const k of Object.keys(rtThemeVars(rtPalette('original','light'))))root.style.removeProperty(k);root.style.removeProperty('--rt-button-depth');
}
function rtApplyTheme(){
 if(!rtPrefs)return;
 const a=rtPrefs.appearance,mode=rtThemeMode(a),p=rtThemePalette(a,mode),root=document.documentElement;if(!root)return;
 for(const [key,val] of Object.entries(rtThemeVars(p,a.surface)))root.style.setProperty(key,val);
 for(const [k,v] of Object.entries({theme:a.preset,mode,text:a.text,buttons:a.buttons,density:a.density,reduce:String(a.reduce),'tile-style':a.tileStyle,'nav-style':a.navStyle,motion:a.motion,surface:a.surface,check:String(a.check)}))root.setAttribute('data-rt-'+k,v);root.style.setProperty('--rt-button-depth',a.depth+'px');rtRefreshButtonStyles(p);
}
// HSL controls allow direct, keyboard-accessible selection without platform-specific pickers.
function rtHexToHsl(hex){
 const [r,g,b]=rtRGB(hex).map(v=>v/255),max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min,l=(max+min)/2;
 let h=0;if(d){h=max===r?((g-b)/d+6)%6:max===g?(b-r)/d+2:(r-g)/d+4;h*=60}
 return [h,d?d/(1-Math.abs(2*l-1))*100:0,l*100];
}
function rtHslToHex(h,s,l){
 h=((h%360)+360)%360;s=Math.max(0,Math.min(100,s))/100;l=Math.max(0,Math.min(100,l))/100;
 const a=s*Math.min(l,1-l),channel=n=>{const k=(n+h/30)%12;return Math.round(255*(l-a*Math.max(-1,Math.min(k-3,9-k,1)))).toString(16).padStart(2,'0')};
 return '#'+channel(0)+channel(8)+channel(4);
}
function rtSetThemeColor(key,v){
 if(!rtHex(v)||!rtPrefs)return;
 const current=rtPrefs.appearance,m=rtThemeMode(current);
 if(current.preset!=='custom'){current.custom={light:rtPalette(current.preset,'light'),dark:rtPalette(current.preset,'dark')};current.preset='custom'}
 current.custom[m]={...rtThemePalette(current,m),[key]:v};$('rtThemePreset').value='custom';rtApplyTheme();
 message('rtAppearanceStatus',rtSave()?'Appearance updated. Readable text and outlines are adjusted automatically.':'Appearance previewed. Device storage is unavailable; changes may reset after reopening.');
}
function rtGradientEditor(key,label,input,code){
 const editor=node('details',undefined,'rt-gradient-editor'),summary=node('summary','Fine-tune color'),controls=[];
 editor.append(summary);let hsl=rtHexToHsl(input.value);
 for(const [i,name,max,unit] of [[0,'Hue',360,'°'],[1,'Saturation',100,'%'],[2,'Lightness',100,'%']]){
  const field=node('label',undefined,'rt-gradient-control'),caption=node('span',name),range=node('input');
  range.type='range';range.min='0';range.max=String(max);range.step='1';range.id='rtGradient-'+key+'-'+i;range.setAttribute('aria-label',label+' '+name);
  field.append(caption,range);editor.append(field);controls.push({range,caption,name,unit});
  range.addEventListener('input',()=>{if(!rtPrefs)return;const v=Number(range.value);if(!Number.isFinite(v))return;hsl[i]=Math.max(0,Math.min(max,v));const hex=rtHslToHex(...hsl);if(hex!==input.value){input.value=hex;code.textContent=hex;rtSetThemeColor(key,hex)}refresh();});
 }
 function refresh(){
  const [h,s,l]=hsl;
  const gradients=['linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)','linear-gradient(to right,'+rtHslToHex(h,0,l)+','+rtHslToHex(h,100,l)+')','linear-gradient(to right,#000,'+rtHslToHex(h,s,50)+',#fff)'];
  controls.forEach(({range,caption,name,unit},i)=>{const val=Math.round(hsl[i]);range.value=String(val);caption.textContent=name+' — '+val+unit;range.setAttribute('aria-valuetext',val+unit);range.setAttribute('style','--rt-gradient-track:'+gradients[i])});
 }
 input.addEventListener('input',()=>{const v=rtHex(input.value);if(!v||!rtPrefs)return;const next=rtHexToHsl(v);if(!next[1])next[0]=hsl[0];hsl=next;code.textContent=v;rtSetThemeColor(key,v);refresh()});
 refresh();return editor;
}
function rtRenderAppearance(){
 if(!rtPrefs||!$('rtThemeColors'))return;
 const a=rtPrefs.appearance,p=rtThemePalette(a);
 for(const [id,value] of Object.entries({rtThemePreset:a.preset,rtThemeMode:a.mode,rtTextSize:a.text,rtButtonSize:a.buttons,rtDensity:a.density,rtTileStyle:a.tileStyle,rtNavStyle:a.navStyle,rtDepth:String(a.depth),rtShape:a.shape,rtSurfaceDetail:a.surface,rtMotionStyle:a.motion}))$(id).value=value;
 $('rtReduceMotion').checked=a.reduce;$('rtCheckFeedback').checked=a.check;$('rtSoundFeedback').checked=a.sound;$('rtVibrationFeedback').checked=a.vibration;
 const host=$('rtThemeColors');host.replaceChildren();
 for(const [key,label] of Object.entries(RT_COLOR_FIELDS)){
  const l=node('div',undefined,'rt-color-field'),input=node('input');input.type='color';input.value=p[key];input.id='rtColor-'+key;input.setAttribute('aria-label',label);const code=node('span',p[key],'rt-color-value'),name=node('label',label);name.setAttribute('for',input.id);l.append(name,input,code,rtGradientEditor(key,label,input,code));host.append(l);
 }
 rtApplyTheme();rtRenderOverrideControls();
}
function rtAppearanceChanged(key,value){
 if(!rtPrefs)return;const a=rtPrefs.appearance;
 if(key==='preset'&&value==='custom'&&a.preset!=='custom'&&!a.custom.light&&!a.custom.dark)a.custom={light:rtPalette(a.preset,'light'),dark:rtPalette(a.preset,'dark')};
 rtPrefs.appearance=rtNormalizeAppearance({...a,[key]:value});rtRenderAppearance();rtSave();message('rtAppearanceStatus','Appearance updated on this device.');
}
if($('rtAppearanceDetails')){
 for(const [id,key] of Object.entries({rtThemePreset:'preset',rtThemeMode:'mode',rtTextSize:'text',rtButtonSize:'buttons',rtDensity:'density',rtTileStyle:'tileStyle',rtNavStyle:'navStyle',rtDepth:'depth',rtShape:'shape',rtSurfaceDetail:'surface',rtMotionStyle:'motion'}))$(id).onchange=()=>rtAppearanceChanged(key,key==='depth'?Number($(id).value):$(id).value);
 $('rtReduceMotion').onchange=()=>rtAppearanceChanged('reduce',$('rtReduceMotion').checked);for(const [id,key] of Object.entries({rtCheckFeedback:'check',rtSoundFeedback:'sound',rtVibrationFeedback:'vibration'}))$(id).onchange=()=>rtAppearanceChanged(key,$(id).checked);
 $('rtResetAppearance').onclick=()=>{if(rtPrefs&&confirm('Restore default appearance? Your Home layout and memories stay unchanged.')){rtPrefs.appearance=rtAppearanceDefaults();rtRenderAppearance();rtSave();message('rtAppearanceStatus','Default appearance restored.')}};
 window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change',()=>{if(rtPrefs?.appearance.mode==='system')rtRenderAppearance()});
}

// Fragment-based retrieval of existing records only; no external AI or persistent search history.
let rememberRequest=0,rememberMatches=[],rememberOffset=0;
const REMEMBER_STOP=new Set(['a','an','the','i','me','my','we','our','was','were','is','it','to','of','and','or','in','on','at','with','that','this','about','when','where','something','remember','had','did','went','for','some','there','what','happened','but','then','think','maybe']);
function rememberWords(s){return String(s||'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]}
function rememberTerms(s){return [...new Set(rememberWords(s).filter(w=>!REMEMBER_STOP.has(w)))].slice(0,35)}
function rememberVisible(r,user){return !r.deleted&&(r.visibility==='shared'||r.owner_id===user)}
function rememberDay(r,kind){if(kind==='memory'&&/^\d{4}-\d{2}-\d{2}$/.test(r.original_date||''))return r.original_date;const d=new Date(kind==='journal'?r.occurred_at:r.created_at);return isNaN(d)?'':journalDayValue(d)}
function rememberRank(memories,journal,user,clues,from,to){
 const terms=rememberTerms(clues),out=[];
 for(const [kind,rows] of [['memory',memories],['journal',journal]])for(const r of rows){
  if(!rememberVisible(r,user))continue;
  const day=rememberDay(r,kind);if((from||to)&&(!day||(from&&day<from)||(to&&day>to)))continue;
  const words=new Set(rememberWords(kind==='memory'?[r.body,r.category,r.audience].join(' '):r.body));
  const matched=terms.filter(t=>words.has(t)||t.length>=4&&[...words].some(w=>w.startsWith(t)||w.length>=4&&t.startsWith(w)));
  if(terms.length&&!matched.length)continue;
  out.push({kind,r,day,matched,score:matched.length});
 }
 return out.sort((a,b)=>b.score-a.score||b.day.localeCompare(a.day)||String(a.r.id).localeCompare(String(b.r.id)));
}
function rememberReset(){
 rememberRequest++;rememberMatches=[];rememberOffset=0;
 const dialog=$('rememberDialog');if(!dialog)return;
 if(dialog.open)dialog.close();
 for(const id of ['rememberClues','rememberFrom','rememberTo'])$(id).value='';
 $('rememberDates').open=false;$('rememberResults').replaceChildren();$('rememberMore').hidden=true;message('rememberStatus','');
}
function rememberCurrent(req,e,user){return req===rememberRequest&&e===epoch&&session?.user.id===user&&!!profile&&!!$('rememberDialog')?.open}
function rememberShowMore(){
 if(!session||!profile)return;
 const wrap=$('rememberResults');
 for(const hit of rememberMatches.slice(rememberOffset,rememberOffset+15)){
  const {r,kind,day,matched}=hit;
  if(!rememberVisible(r,session.user.id))continue;
  const card=node('article',undefined,'note');
  card.append(node('p',(kind==='journal'?'Journal note':'Memory')+' · '+(day?dateOnly(day):'Date unknown')+' · '+(r.visibility==='shared'?'Shared':'Only me'),'small'));
  if(kind==='memory'&&!r.original_date)card.append(node('p','Date added (event date not recorded)','small'));
  card.append(node('p',r.body||(r.has_photo?'Photo entry':'Saved entry'),'body'));
  if(matched.length)card.append(node('p','Matched clues: '+matched.join(', '),'small'));
  const captured=epoch,user=session.user.id;
  card.append(btn(kind==='memory'?'Open memory':'Open journal day',()=>{
   if(captured!==epoch||session?.user.id!==user||!profile)return;
   if(kind==='memory'){
    const latest=state.notes.find(n=>n.id===r.id&&rememberVisible(n,user));
    if(!latest)return message('rememberStatus','This memory is no longer available. Search again.');
    $('rememberDialog').close();openMemory(latest,false);message('dialogTitle','Memory');
   }else if(day){
    $('rememberDialog').close();rtScreen('journal');$('journalDay').value=day;$('journalSearch').value='';$('journalScope').value='both';loadJournal();$('journalHeading').focus();
   }
  }));
  wrap.append(card);
 }
 rememberOffset+=15;$('rememberMore').hidden=rememberOffset>=rememberMatches.length;
}
async function rememberSearch(e){
 e?.preventDefault();if(!session||!profile||!$('rememberDialog')?.open)return;
 const user=session.user.id,captured=epoch,req=++rememberRequest,clues=$('rememberClues').value.trim(),from=$('rememberFrom').value,to=$('rememberTo').value;
 rememberMatches=[];rememberOffset=0;$('rememberResults').replaceChildren();$('rememberMore').hidden=true;
 if(from&&to&&from>to)return message('rememberStatus','Choose an end date on or after the start date.');
 if(!rememberTerms(clues).length&&!from&&!to)return message('rememberStatus','Try a few specific words, or choose an approximate date.');
 let journal=[],limited=false,unavailable=false;
 message('rememberStatus','Looking for possible matches…');
 if(!true)unavailable=true;
 else try{
  const q=['select=id,owner_id,visibility,body,occurred_at,has_photo','order=occurred_at.desc,id.asc'];
  // RLS remains authoritative; explicit ownership/visibility is checked again before display.
  if(from)q.push('occurred_at=gte.'+encodeURIComponent(journalDayBounds(from)[0]));
  if(to)q.push('occurred_at=lt.'+encodeURIComponent(journalDayBounds(to)[1]));
  for(let offset=0;offset<2000;offset+=250){
   if(!rememberCurrent(req,captured,user))return;
   const rows=await api('rt_journal_entries?'+q.join('&')+'&limit=250&offset='+offset);
   if(!rememberCurrent(req,captured,user))return;
   journal.push(...rows.filter(r=>rememberVisible(r,user)));
   if(rows.length<250)break;
   if(offset===1750)limited=true;
  }
 }catch{unavailable=true;journal=[]}
 if(!rememberCurrent(req,captured,user))return;
 rememberMatches=rememberRank(state.notes,journal,user,clues,from,to);
 const scope=unavailable?' Journal notes could not be searched; showing saved device memories only.':limited?' Journal search covered up to 2,000 recent notes in this date range. Narrow the dates to search older notes.':'';
 message('rememberStatus',(rememberMatches.length?rememberMatches.length+' possible '+(rememberMatches.length===1?'match':'matches')+'. These are saved records, not confirmation of what happened.':'No possible matches. Try fewer words or a wider date range.')+scope);
 rememberShowMore();
}
if($('rememberDialog')){
 $('rememberOpen').onclick=rtOpenRemember;
 $('rememberClose').onclick=()=>rememberReset();
 $('rememberDialog').addEventListener('close',()=>{if($('rememberDialog').open)return;rememberRequest++;rememberMatches=[];rememberOffset=0;$('rememberResults').replaceChildren();$('rememberMore').hidden=true;for(const id of ['rememberClues','rememberFrom','rememberTo'])$(id).value='';message('rememberStatus','')});
 $('rememberForm').addEventListener('submit',rememberSearch);
 $('rememberClear').onclick=()=>{rememberRequest++;rememberMatches=[];rememberOffset=0;for(const id of ['rememberClues','rememberFrom','rememberTo'])$(id).value='';$('rememberResults').replaceChildren();$('rememberMore').hidden=true;message('rememberStatus','');$('rememberClues').focus()};
 $('rememberMore').onclick=rememberShowMore;
}

// Optional complete designs: preview first, choose colors only or all presentation settings.
const RT_COMPLETE_PRESETS={
 pastels:{name:'Playful Pastels',desc:'Rich pastels, charcoal, sculpted 3D buttons and room to explore.',mode:'dark',tileStyle:'colored',navStyle:'raised',depth:16,surface:'detailed',motion:'spring',text:'standard',buttons:'large',density:'comfortable',reduce:false,check:true},
 calm:{name:'Calm & Minimal',desc:'Gentle colors, simple shapes, fewer distractions.',mode:'light',tileStyle:'plain',navStyle:'traditional',depth:0,surface:'flat',motion:'soft',text:'standard',buttons:'large',density:'comfortable',reduce:true,check:false,hidden:['reminders','resume'],detail:'compact'},
 bold:{name:'Vibrant & Bold',desc:'Distinct colors and firm, raised controls.',mode:'dark',tileStyle:'colored',navStyle:'raised',depth:10,surface:'semi',motion:'firm',text:'standard',buttons:'large',density:'comfortable',reduce:false,check:true},
 cozy:{name:'Warm & Cozy',desc:'Warm colors, gentle motion and familiar previews.',mode:'light',tileStyle:'colored',navStyle:'traditional',depth:3,surface:'subtle',motion:'soft',text:'standard',buttons:'standard',density:'comfortable',reduce:false,check:true},
 elegant:{name:'Modern & Elegant',desc:'Understated colors, floating navigation and a compact layout.',mode:'dark',tileStyle:'colored',navStyle:'floating',depth:3,surface:'subtle',motion:'firm',text:'standard',buttons:'standard',density:'compact',reduce:false,check:true,wide:[]},
 simplified:{name:'Simplified',desc:'Larger text, two main shortcuts and minimal movement.',mode:'light',tileStyle:'plain',navStyle:'traditional',depth:0,surface:'flat',motion:'firm',text:'extra',buttons:'large',density:'comfortable',reduce:true,check:false,hidden:['memory','journal','resume','reminders','unfinished'],linkHidden:['memories','journal','reminders'],nav:['home','capture'],detail:'compact'}
};
function rtOpenRemember(){if(!session||!profile)return;rememberReset();$('rememberDialog').showModal();$('rememberClues').focus()}
function rtFeedbackMark(){const mark=node('span','✓','rt-feedback-mark');mark.setAttribute('aria-hidden','true');return mark}
let rtAudioContext;
function rtAttachFeedback(b){
 // Checkmark and physical movement are provided by :active; sound/vibration are opt-in.
 if(b.className==='rt-nav-button')b.append(rtFeedbackMark());
 const feedback=()=>{
  const a=rtPrefs?.appearance;if(!a||rtSimple?.active)return;
  if(a.vibration)try{navigator.vibrate?.(18)}catch{}
  if(a.sound)try{
   const Audio=window.AudioContext||window.webkitAudioContext;if(!Audio)return;
   rtAudioContext??=new Audio();const c=rtAudioContext;
   if(c.state==='suspended')c.resume().catch(()=>{});
   const o=c.createOscillator(),g=c.createGain(),t=c.currentTime;o.type='sine';o.frequency.setValueAtTime(540,t);g.gain.setValueAtTime(.035,t);g.gain.exponentialRampToValueAtTime(.001,t+.08);o.connect(g);g.connect(c.destination);o.start(t);o.stop(t+.09);
  }catch{}
 };
 b.addEventListener('pointerdown',e=>{if(e.button===0)feedback()});
 b.addEventListener('keydown',e=>{if(!e.repeat&&(e.key==='Enter'||e.key===' '))feedback()});
}
function rtCompleteDesign(id,current,colorsOnly=false){
 if(!Object.hasOwn(RT_COMPLETE_PRESETS,id)||!current)return null;const preset=RT_COMPLETE_PRESETS[id];
 if(colorsOnly)return rtNormalize({...current,chosen:true,appearance:{...current.appearance,preset:id,mode:preset.mode}});
 const d=rtDefaults(),a=rtAppearanceDefaults();
 return rtNormalize({...d,chosen:true,last:current.last,startup:current.startup,hidden:preset.hidden??d.hidden,linkHidden:preset.linkHidden??d.linkHidden,nav:preset.nav??d.nav,linkWide:preset.wide??d.linkWide,widgetDetail:Object.fromEntries(Object.keys(RT_WIDGETS).map(k=>[k,preset.detail??'preview'])),appearance:{...a,...preset,preset:id,custom:current.appearance.custom,overrides:current.appearance.overrides,sound:current.appearance.sound,vibration:current.appearance.vibration}});
}
function rtSelectPreset(id){
 if(!Object.hasOwn(RT_COMPLETE_PRESETS,id)||!rtPrefs)return;
 rtPresetSelection=id;
 for(const host of [$('rtFirstChoices'),$('rtPresetChoices')])for(const b of host.children)b.setAttribute('aria-pressed',String(b.getAttribute('data-preset')===id));
 for(const status of ['rtFirstStatus','rtPresetStatus'])message(status,RT_COMPLETE_PRESETS[id].name+' selected. Apply when ready.');
}
function rtRenderPresets(){
 if(!rtPrefs)return;
 $('rtFirstPreset').hidden=rtPrefs.chosen||rtSimple?.active===true;
 for(const id of ['rtFirstChoices','rtPresetChoices']){
  const host=$(id);host.replaceChildren();
  for(const [key,preset] of Object.entries(RT_COMPLETE_PRESETS)){
   const b=btn('',()=>rtSelectPreset(key),'rt-preset-choice'),p=rtPalette(key,preset.mode);
   b.setAttribute('data-preset',key);b.setAttribute('aria-pressed',String(key===rtPresetSelection));
   const preview=node('span',undefined,'rt-preset-mini');preview.setAttribute('style','background:'+p.bg+';color:'+rtForeground(p.bg));
   for(const feature of ['remember','capture','memories','journal','reminders']){if(preset.linkHidden?.includes(feature))continue;const tile=node('span',RT_FEATURE_ICONS[feature]);tile.setAttribute('aria-hidden','true');const base=p[feature],stops=rtSurfaceStops(base,preset.surface);tile.setAttribute('style','background:'+base+';color:'+stops.ink+';border-bottom:'+preset.depth/2+'px solid '+rtBlend(base,'#000000',.4)+';--tile-edge:'+rtBlend(base,'#000000',.4)+';--tile-bg:'+base+';--tile-highlight:'+stops.highlight+';--tile-shade:'+stops.shade);if(preset.surface==='detailed')tile.setAttribute('data-rt-mini-detailed','true');preview.append(tile)}
   preview.setAttribute('aria-hidden','true');b.append(preview,node('strong',preset.name),node('span',preset.desc,'small'));host.append(b);
  }
 }
 $('rtPresetUndo').disabled=!rtPresetPrevious;
}
function rtApplyComplete(id,colorsOnly=false){
 if(!rtPrefs)return;
 const next=rtCompleteDesign(id,rtPrefs,colorsOnly);if(!next)return;
 rtPresetPrevious=JSON.parse(JSON.stringify(rtPrefs));try{localStorage.setItem(PREFIX+'preset-undo:'+session.user.id,JSON.stringify(rtPresetPrevious))}catch{}rtPrefs=next;
 rtRenderLayout();rtRenderAppearance();rtRenderPresets();const saved=rtSave();if(rtView==='home')rtPreviewJournal();
 message('rtPresetStatus',RT_COMPLETE_PRESETS[id].name+(colorsOnly?' colors':' preset')+(saved?' saved on this device.':' applied for now; device storage unavailable.')+' Your memories and drafts are unchanged.');
 if(rtView==='home')$('rtHomeTitle').focus();
}
function rtUndoPreset(){
 if(!rtPrefs||!rtPresetPrevious)return;
 const last=rtPrefs.last;rtPrefs=rtNormalize({...rtPresetPrevious,last,chosen:true});rtPresetPrevious=null;try{localStorage.removeItem(PREFIX+'preset-undo:'+session.user.id)}catch{}
 rtRenderLayout();rtRenderAppearance();rtRenderPresets();const saved=rtSave();rtPreviewJournal();message('rtPresetStatus',saved?'Previous appearance and layout restored.':'Restored for now; device storage unavailable.');
}
if($('rtDepthPreview'))rtAttachFeedback($('rtDepthPreview'));
if($('rtOverrideTarget')){
 rtAttachFeedback($('rtOverridePreview'));
 $('rtOverrideTarget').onchange=()=>{const k=$('rtOverrideTarget').value;if(RT_BUTTON_KEYS.includes(k)){rtOverrideTarget=k;rtRenderOverrideControls();message('rtOverrideStatus','')}};
 for(const [field,id] of Object.entries({style:'rtOverrideStyle',shape:'rtOverrideShape',surface:'rtOverrideSurface',depth:'rtOverrideDepth',motion:'rtOverrideMotion'}))$(id).onchange=()=>rtSetOverride(field,$(id).value);
 $('rtOverrideReset').onclick=()=>{if(!rtPrefs)return;delete rtPrefs.appearance.overrides[rtOverrideTarget];rtRenderOverrideControls();const saved=rtSave();message('rtOverrideStatus',saved?'This button now follows global settings.':'Reset for now; device storage unavailable.')};
}
if($('rtPresetDetails')){
 $('rtFirstApply').onclick=()=>rtApplyComplete(rtPresetSelection);
 $('rtFirstSkip').onclick=()=>{if(!rtPrefs)return;rtPrefs.chosen=true;rtRenderPresets();rtSave();$('rtHomeTitle').focus()};
 $('rtPresetApply').onclick=()=>{if(rtPrefs&&confirm('Apply the complete preset? This changes appearance, Home widgets and navigation, not your memories or drafts.'))rtApplyComplete(rtPresetSelection)};
 $('rtPresetColors').onclick=()=>rtApplyComplete(rtPresetSelection,true);
 $('rtPresetUndo').onclick=()=>{if(rtPrefs&&confirm('Restore the appearance and layout from before the last preset change? Later customization changes to those settings will also be undone.'))rtUndoPreset()};
}
// Explicit local backup; never includes credentials, pending server requests or shared data.
const RT_DEVICE_SECTIONS={
 'cognitive-aids':{label:'Everyday Support',normalize:rtAidNormalize},
 'guided-routines':{label:'Guided routines',normalize:rtRoutineNormalize},
 'voice-memories':{label:'Saved voice recordings',normalize:v=>rtVoiceNormalize(v).map(r=>({id:r.id,title:r.title,at:r.at,audio:r.audio}))},
 'layout':{label:'Appearance and navigation',normalize:rtNormalize},
 'simple':{label:'Simplified Mode',normalize:v=>({...rtNormalizeSimple(v),active:false})},
 'recovery':{label:'Recovery preferences',normalize:v=>({auto:v?.auto===true,context:v?.context!==false})},
 'capture-draft':{label:'Unfinished Quick Capture text',normalize:v=>{const d=rtEditNormalize('memory',{...v,base:1,pending:null});return d&&d.fields.memory.trim()?{id:d.id,updated:d.updated,fields:d.fields}:null}},
 'journal-draft':{label:'Unfinished new journal text',normalize:v=>{if(v?.pending||typeof v?.updated!=='string'||typeof v?.fields?.text!=='string'||!v.fields.text.trim()||!['private','shared'].includes(v.fields.visibility)||typeof v.fields.time!=='string')return null;return {updated:v.updated,fields:{text:v.fields.text.slice(0,20000),visibility:v.fields.visibility,time:v.fields.time.slice(0,100)},pending:null}}},
 'existing-edit:memory':{label:'Unfinished memory edit',normalize:v=>v?.pending?null:rtEditNormalize('memory',v)},
 'existing-edit:journal':{label:'Unfinished journal edit',normalize:v=>v?.pending?null:rtEditNormalize('journal',v)},
 'my-day:prefs':{label:'My Day preferences',normalize:rtDayNormalize},
 'my-day:prep':{label:'Private preparation notes',normalize:v=>Object.fromEntries(Object.entries(v||{}).filter(([k,r])=>/^[A-Za-z0-9_-]{1,100}$/.test(k)&&r&&typeof r.text==='string'&&[0,15,30,60,120].includes(r.lead)).slice(0,2000).map(([k,r])=>[k,{text:r.text.slice(0,2000),lead:r.lead}]))}
};
function rtDeviceBackupKey(section){return PREFIX+section+':'+session.user.id}
function rtDeviceBackupCreate(){
 if(!session)throw Error('Sign in first.');
 const sections={};for(const [name,spec] of Object.entries(RT_DEVICE_SECTIONS)){const raw=read(rtDeviceBackupKey(name),null);if(raw!==null){const normalized=spec.normalize(raw);if(normalized!==null)sections[name]=normalized}}
 return {app:'remember-together-device',version:1,owner:session.user.id,created:new Date().toISOString(),sections};
}
function rtDeviceBackupPlan(data){
 if(!session||data?.app!=='remember-together-device'||data.version!==1||data.owner!==session.user.id||!data.sections||typeof data.sections!=='object'||Array.isArray(data.sections))throw Error('Choose a compatible device backup from this same account.');
 const ready=[],skipped=[];for(const [name,raw] of Object.entries(data.sections)){if(!Object.hasOwn(RT_DEVICE_SECTIONS,name))throw Error('This backup contains an unknown section.');if(!raw||typeof raw!=='object')throw Error('This backup contains an invalid section.');const spec=RT_DEVICE_SECTIONS[name];
 if(name==='voice-memories'?!Array.isArray(raw):Array.isArray(raw))throw Error('This backup contains an invalid section.');
 const normalized=spec.normalize(raw);if(normalized===null)throw Error('This backup includes invalid or unconfirmed draft information.');
 if(name==='cognitive-aids'&&(!Array.isArray(raw.records)||normalized.records.length!==raw.records.length||Object.keys(normalized.drafts).length!==Object.keys(raw.drafts||{}).length))throw Error('Some support records or drafts in this backup are invalid.');
 if(name==='guided-routines'&&(!Array.isArray(raw.items)||normalized.items.length!==raw.items.length||(raw.draft&&!normalized.draft)))throw Error('Some routines in this backup are invalid.');
 if(name==='voice-memories'&&(normalized.length!==raw.length||new Set(normalized.map(r=>r.id)).size!==normalized.length||normalized.reduce((n,r)=>n+r.audio.length,0)>RT_VOICE_TOTAL))throw Error('Some recordings in this backup are invalid.');
 if(name==='my-day:prep'&&Object.keys(normalized).length!==Object.keys(raw).length)throw Error('Some preparation notes in this backup are invalid.');
 if(localStorage.getItem(rtDeviceBackupKey(name))!=null||rtDeviceDraftInUse(name))skipped.push(spec.label);else ready.push({name,label:spec.label,value:normalized});
 }
 return {ready,skipped};
}
function rtDeviceDraftInUse(name){if(name==='existing-edit:memory')return !!editing;if(name==='existing-edit:journal')return !!journalEditing;if(name==='capture-draft')return !editing&&!!($('memory')?.value||photoDraft!==undefined||videoDraft||videoSelected);if(name==='journal-draft')return !journalEditing&&!!($('journalText')?.value||journalPhotoDraft!==undefined||journalPending);return false}
function rtDeviceBackupRestore(data){
 const plan=rtDeviceBackupPlan(data),restored=[],failed=[];
 for(const entry of plan.ready){const k=rtDeviceBackupKey(entry.name);if(localStorage.getItem(k)!=null||rtDeviceDraftInUse(entry.name)){plan.skipped.push(entry.label);continue}try{localStorage.setItem(k,JSON.stringify(entry.value));restored.push(entry.name)}catch{failed.push(entry.label)}}
 if(restored.includes('cognitive-aids')){rtAidLoad();rtAidSettings()}
 if(restored.includes('guided-routines'))rtRoutineLoad();
 if(restored.includes('capture-draft'))rtDraftRead();if(restored.includes('journal-draft'))rtJournalDraftRead();if(restored.some(k=>k.startsWith('existing-edit:')))rtEditLoad();
 if(restored.some(k=>k.startsWith('my-day:')))rtDayLoad();
 if(restored.includes('layout'))rtPrefs=rtNormalize(read(rtDeviceBackupKey('layout'),null));
 if(restored.includes('simple'))rtSimpleLoad();
 if(restored.includes('recovery')){const v=read(rtDeviceBackupKey('recovery'),{});rtDraftAuto=v.auto===true;rtDraftContext=v.context!==false;$('rtDraftAuto').checked=rtDraftAuto;$('rtDraftContext').checked=rtDraftContext}
 rtRenderLayout();rtRenderAppearance();rtRenderPresets();rtUpdateHome();
 return {restored:restored.map(k=>RT_DEVICE_SECTIONS[k].label),skipped:plan.skipped,failed};
}
if($('rtDeviceBackupExport')){
 $('rtDeviceBackupExport').onclick=()=>{try{const data=rtDeviceBackupCreate(),u=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'})),a=node('a');a.href=u;a.download='Remember-Together-private-device-'+new Date().toISOString().slice(0,10)+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),10000);message('rtDeviceBackupStatus','Backup prepared. Check Downloads and keep it private: this file is not encrypted.')}catch{message('rtDeviceBackupStatus','Could not prepare backup. Try again.')}};
 $('rtDeviceBackupImport').onclick=()=>$('rtDeviceBackupFile').click();
 $('rtDeviceBackupFile').onchange=async()=>{const file=$('rtDeviceBackupFile').files?.[0];$('rtDeviceBackupFile').value='';if(!file||!session)return;const owner=session.user.id,attempt=epoch;try{if(file.size>20*1024*1024)throw Error('Backup is too large.');const data=JSON.parse(await file.text());if(epoch!==attempt||session?.user.id!==owner)return;const plan=rtDeviceBackupPlan(data);if(!plan.ready.length)return message('rtDeviceBackupStatus','Nothing restored. Existing sections were kept: '+(plan.skipped.join(', ')||'none')+'.');if(!confirm('Restore these missing sections? '+plan.ready.map(r=>r.label).join(', ')+'. Existing sections will stay unchanged.'))return;const result=rtDeviceBackupRestore(data);message('rtDeviceBackupStatus','Restored: '+(result.restored.join(', ')||'none')+'. Kept existing: '+(result.skipped.join(', ')||'none')+'. Could not restore: '+(result.failed.join(', ')||'none')+'.')}catch(err){if(epoch===attempt&&session?.user.id===owner)message('rtDeviceBackupStatus',err.message||'Backup could not be restored.')}};
}

// Existing-entry edit recovery: account-local, separate from new-entry drafts.
// Keep original revision; stale edits cannot silently overwrite newer records.

function rtEditKey(kind){return PREFIX+'existing-edit:'+kind+':'+session.user.id}
function rtEditIds(kind){return 'rt'+(kind==='memory'?'Memory':'Journal')+'Edit'}
function rtEditNormalize(kind,d){
 if(!d||typeof d.id!=='string'||!d.id||!Number.isInteger(d.base)||d.base<1||typeof d.updated!=='string'||!d.fields||typeof d.fields!=='object')return null;
 const fields={};
 if(kind==='memory'){if(typeof d.fields.memory!=='string')return null;for(const id of RT_DRAFT_FIELDS){const v=d.fields[id];if(['pin','favorite','unfinished'].includes(id)){if(typeof v==='boolean')fields[id]=v}else if(typeof v==='string')fields[id]=v.slice(0,id==='memory'?20000:100)}}
 else{if(typeof d.fields.text!=='string'||!['private','shared'].includes(d.fields.visibility)||typeof d.fields.time!=='string')return null;Object.assign(fields,{text:d.fields.text.slice(0,20000),visibility:d.fields.visibility,time:d.fields.time.slice(0,100)})}
 const pending=d.pending;if(pending&&(kind!=='journal'||pending.id!==d.id||pending.base!==d.base||typeof pending.op!=='string'||typeof pending.fingerprint!=='string'||typeof pending.data?.body!=='string'||!['private','shared'].includes(pending.data.visibility)||!Number.isFinite(Date.parse(pending.data.occurred_at))||(pending.data.photo_data!==undefined&&pending.data.photo_data!==null&&!validPhoto(pending.data.photo_data))))return null;
 return {id:d.id,base:d.base,updated:d.updated,fields,pending:pending||null};
}
function rtEditCues(){for(const kind of ['memory','journal']){const p=rtEditIds(kind),has=!!rtEditDrafts[kind];if($(p+'Home'))$(p+'Home').hidden=!has;if($(p+'Recovery'))$(p+'Recovery').hidden=!has}}
function rtEditClear(){rtEditRequest++;rtEditDrafts={memory:null,journal:null};for(const kind of ['memory','journal']){const p=rtEditIds(kind);if(!$(p+'Copy'))continue;$(p+'Copy').value='';$(p+'Copy').hidden=true;$(p+'CopyLabel').hidden=true;message(p+'Status','')}rtEditCues()}
function rtEditLoad(){if(!session)return;for(const kind of ['memory','journal'])rtEditDrafts[kind]=rtEditNormalize(kind,read(rtEditKey(kind),null));rtEditCues()}
function rtEditWrite(kind,pending=null){
 if(!session)return false;const old=kind==='memory'?editSnapshot:journalEditing;if(!old)return false;
 const p=rtEditIds(kind),fields=kind==='journal'?rtJournalDraftFields():Object.fromEntries(RT_DRAFT_FIELDS.map(id=>[id,['pin','favorite','unfinished'].includes(id)?!!$(id).checked:$(id).value]));
 const d=rtEditNormalize(kind,{id:old.id,base:old.revision,updated:new Date().toISOString(),fields,pending});if(!d)return false;
 try{localStorage.setItem(rtEditKey(kind),JSON.stringify(d));rtEditDrafts[kind]=d;rtEditCues();message(kind==='memory'?'rtDraftStatus':'rtJournalDraftStatus',pending?'Retry information kept on this device.':'Unfinished edit kept on this device. Tap Save changes to finish. Unsaved attachments are not kept.');return true}catch{message(kind==='memory'?'rtDraftStatus':'rtJournalDraftStatus','Could not keep this edit. Keep this screen open and copy your text.');return false}
}
function rtEditRemove(kind){if(!session)return false;const p=rtEditIds(kind);try{localStorage.removeItem(rtEditKey(kind));rtEditDrafts[kind]=null;$(p+'Copy').value='';$(p+'Copy').hidden=true;$(p+'CopyLabel').hidden=true;message(p+'Status','');rtEditCues();return true}catch{message(p+'Status','Could not remove the unfinished edit. Your saved record is unchanged by this action.');return false}}
function rtEditFallback(kind,d,text){const p=rtEditIds(kind);$(p+'Copy').value=kind==='memory'?d.fields.memory:d.fields.text;$(p+'Copy').hidden=false;$(p+'CopyLabel').hidden=false;message(p+'Status',text)}
function rtJournalBeginEdit(r){resetJournalForm();journalEditing={...r};rtJournalDraftStatus('');$('journalText').value=r.body;$('journalVisibility').value=r.visibility;$('journalTime').value=localDate(r.occurred_at);$('journalCancel').hidden=false;message('journalSave','Save changes');journalPhotoPreview();$('journalText').focus()}
async function rtEditResume(kind){
 if(!session)return;const d=rtEditDrafts[kind];if(!d)return;const p=rtEditIds(kind),captured=epoch,request=++rtEditRequest;
 if(kind==='memory'){
  if(photoBusy||videoPreparing)return;if(editing!==d.id&&(photoDraft!==undefined||videoDraft||videoSelected)&&!confirm('Continue the saved edit? Unfinished attachments in the current form will not be kept.'))return;
  if(editing===d.id){rtGo('capture');return}
  rtGo('capture');const row=state.notes.find(r=>r.id===d.id&&!r.deleted&&(r.owner_id===session.user.id||r.visibility==='shared'));
  if(!row||row.revision!==d.base)return rtEditFallback(kind,d,'The saved memory changed or is unavailable. Your unfinished text is kept separately; it will not overwrite the saved memory.');
  $(p+'Copy').value='';$(p+'Copy').hidden=true;$(p+'CopyLabel').hidden=true;message(p+'Status','');edit(row,true);for(const [id,v] of Object.entries(d.fields)){if(['pin','favorite','unfinished'].includes(id))$(id).checked=v;else $(id).value=v}
  if($('category').value==='Reminder'||$('due').value)$('extra').open=true;rtDueRefresh();message('rtDraftStatus','Recovered unfinished edit. Review it and reattach any unsaved media before saving.');return;
 }
 if(journalBusy||journalPhotoBusy)return;if(journalEditing?.id===d.id){rtGo('journal');return}if(journalPending||rtJournalDraft?.pending){rtGo('journal');return message(p+'Status','Finish the unconfirmed new-note save first. Your unfinished edit is still kept separately.')}if(journalPhotoDraft!==undefined&&!confirm('Continue the saved edit? Unfinished attachments in the current form will not be kept.'))return;
 rtGo('journal');if(!true)return rtEditFallback(kind,d,'Connect to check the saved journal note. Your unfinished text is kept.');
 message(p+'Status','Checking the saved journal note…');const before=JSON.stringify(rtJournalDraftFields()),previousEditing=journalEditing;
 try{
  const rows=await api('rt_journal_entries?select=id,owner_id,visibility,body,occurred_at,created_at,revision,has_photo&id=eq.'+encodeURIComponent(d.id));
  if(epoch!==captured||request!==rtEditRequest||rtEditDrafts.journal!==d||rtView!=='journal'||journalBusy||journalPhotoBusy||journalPending||journalEditing!==previousEditing||JSON.stringify(rtJournalDraftFields())!==before)return;
  const row=Array.isArray(rows)&&rows.length===1?rows[0]:null;
  if(!row||row.id!==d.id||row.owner_id!==session.user.id||row.deleted||(!d.pending&&row.revision!==d.base))return rtEditFallback(kind,d,'The saved journal note changed or is unavailable. Your unfinished text is kept separately; it will not overwrite the saved note.');
  $(p+'Copy').value='';$(p+'Copy').hidden=true;$(p+'CopyLabel').hidden=true;rtJournalBeginEdit({...row,revision:d.base});$('journalText').value=d.fields.text;$('journalVisibility').value=d.fields.visibility;$('journalTime').value=d.fields.time;
  if(d.pending){journalPending=d.pending;journalPhotoDraft=d.pending.data.photo_data;journalLockForm(true);message('journalSave','Retry save');journalPhotoPreview()}
  message('rtJournalDraftStatus',d.pending?'Previous save was not confirmed. Retry the same operation.':'Recovered unfinished edit. Reattach any unsaved photos before saving.');message(p+'Status','');
 }catch{if(epoch===captured&&request===rtEditRequest&&rtEditDrafts.journal===d)rtEditFallback(kind,d,'Could not check the saved note. Your unfinished text is kept. Try again when connected.')}
}
for(const kind of ['memory','journal']){const p=rtEditIds(kind);if(!$(p+'Home'))continue;$(p+'Home').onclick=()=>rtEditResume(kind);$(p+'Resume').onclick=()=>rtEditResume(kind);$(p+'Discard').onclick=()=>{if(kind==='journal'&&journalBusy)return;if(!confirm(rtEditDrafts[kind]?.pending?'Discard the local retry information? The previous save may already have reached the server.':'Discard the unfinished edit? The saved entry will not be changed.'))return;if(!rtEditRemove(kind))return;if(kind==='memory'&&editing){reset();rtDraftRestore()}if(kind==='journal'&&journalEditing){resetJournalForm();rtJournalDraftRestore()}}}

// Quick times are editable local-clock choices, never an automatic save.
function rtDueRefresh(){
 if(!$('rtDuePresets'))return;
 const show=$('category').value==='Reminder';$('rtDuePresets').hidden=!show;
 const value=$('due').value,d=new Date(value);message('rtDuePreview',show&&value&&!isNaN(d)?'Selected: '+stamp(d.toISOString()):'');
}
function rtDueChoice(key,now=new Date()){
 const d=new Date(now.getTime());
 if(key==='hour'){d.setTime(Math.ceil((d.getTime()+3600000)/60000)*60000)}
 else if(key==='tomorrow'||key==='week'){d.setDate(d.getDate()+(key==='tomorrow'?1:7));d.setHours(9,0,0,0)}
 else return '';
 const value=localDate(d);
 // A repeated fall-back clock hour cannot always be represented by datetime-local.
 return key==='hour'&&new Date(value).getTime()!==d.getTime()?'':value;
}
function rtApplyDueChoice(key){
 if(!session||$('category').value!=='Reminder')return;
 const value=rtDueChoice(key);if(!value){message('rtDuePreview','That quick time is ambiguous because the clock changes. Choose a different time.');return}$('due').value=value;rtDueRefresh();rtDraftWrite();
}
if($('rtDuePresets')){
 for(const [id,key] of [['rtDueHour','hour'],['rtDueTomorrow','tomorrow'],['rtDueWeek','week']])$(id).onclick=()=>rtApplyDueChoice(key);
}
// Optional direct reminder creation. No reminders or notifications are created until Save.
function rtReminderFormAvailable(){
 if(!session||!rtPrefs)return false;
 if(rtEditDrafts.memory&&!editing){rtEditResume('memory');return false}
 const working=!!(rtDraft||editing||$('memory').value||$('due').value||photoDraft!==undefined||photoBusy||videoDraft||videoSelected||videoPreparing);
 rtGo('capture');
 if(working){message('entryStatus','Your previous work is still here. Finish or discard it before starting another reminder.');return false}
 return true;
}
function rtQuickReminder(){
 if(!rtReminderFormAvailable())return;
 $('category').value='Reminder';$('extra').open=true;rtDueRefresh();message('entryStatus','Write what you want to remember and choose a date and time, then tap Save memory.');$('memory').focus();
}
function rtCanRepeatReminder(r){
 return !!(session&&r&&!r.deleted&&!r.unfinished&&r.owner_id===session.user.id&&(r.category==='Reminder'||r.due_at)&&typeof r.body==='string'&&r.body.trim());
}
function rtRepeatReminder(id){
 const r=state.notes.find(n=>n.id===id);if(!rtCanRepeatReminder(r)||!rtReminderFormAvailable())return;
 $('memory').value=r.body;$('category').value='Reminder';$('visibility').value='private';$('due').value='';$('extra').open=true;
 $('pin').checked=false;$('favorite').checked=false;$('unfinished').checked=false;$('originalDate').value='';
 rtDueRefresh();rtDraftWrite();message('entryStatus','Copied reminder text into a new private draft. Choose a new time, then save. The original is unchanged.');$('due').focus();
}
if($('rtQuickReminderHome')){
 $('rtQuickReminderHome').onclick=rtQuickReminder;$('rtQuickReminderList').onclick=rtQuickReminder;
 $('rtQuickReminderPref').onchange=()=>{if(!session||!rtPrefs)return;const before=rtPrefs.quickReminder;rtPrefs.quickReminder=$('rtQuickReminderPref').checked;if(!rtSave()){rtPrefs.quickReminder=before;$('rtQuickReminderPref').checked=before}rtRenderLayout()};
}


// Local simulation. No real accounts or remote services.
const DEMO_USER='sample-user', DEMO_PARTNER='sample-partner';
function demoSeed(){
 const now=new Date(),time=now.toISOString(),later=new Date(now.getTime()+7200000).toISOString(),yesterday=new Date(now.getTime()-86400000).toISOString();
 const make=(id,body,category,extra={})=>({id,owner_id:DEMO_USER,body,category,visibility:'private',audience:'Both of us',due_at:null,done:false,pinned:false,favorite:false,has_photo:false,unfinished:false,deleted:false,revision:1,created_at:time,updated_at:time,...extra});
 return {notes:[
 make('demo-memory-1','A lovely walk in the sunshine.','Happy moment',{visibility:'shared',favorite:true}),
 make('demo-memory-2','Call the library to renew a book.','Reminder',{due_at:later}),
 make('demo-memory-3','Water the plants.','Reminder',{due_at:yesterday,done:true}),
 make('demo-memory-4','Ideas for the weekend…','Plan',{unfinished:true}),
 make('demo-memory-5','Made pancakes for breakfast.','Memory',{owner_id:DEMO_PARTNER,visibility:'shared'})
 ],queue:[],acks:[],conflicts:[],videos:[],videoBytes:0};
}
const demoJournalKey=PREFIX+'journal-fixtures';
function demoJournalRead(){return read(demoJournalKey,[{id:'sample-journal-1',owner_id:DEMO_USER,visibility:'private',body:'Practice note: had tea and read a few pages.',occurred_at:new Date().toISOString(),created_at:new Date().toISOString(),revision:1,has_photo:false}])}
function demoStore(k,v){localStorage.setItem(k,JSON.stringify(v));return v}
api=async(path,opts={})=>{
 const [table,query='']=path.split('?'),q=new URLSearchParams(query),b=opts.body||{};
 if(table==='rt_members')return [{user_id:DEMO_USER,name:'Sample user'}];
 if(table==='rt_notes')return state.notes;
 if(table==='rt_acks') {if(opts.method==='POST'){state.acks.push(b);saveLocal();return null}return state.acks}
 if(table==='rt_journal_entries'){
  const id=q.get('id')?.replace(/^eq\./,''),range=q.getAll('occurred_at'),a=range.find(v=>v.startsWith('gte.'))?.slice(4),z=range.find(v=>v.startsWith('lt.'))?.slice(3);
  const list=demoJournalRead().filter(r=>(!id||r.id===id)&&(!a||r.occurred_at>=a)&&(!z||r.occurred_at<z));
  const offset=Number(q.get('offset')||0),limit=Number(q.get('limit')||500);return list.slice(offset,offset+limit)
 }
 if(table==='rpc/rt_journal_save'){
  const rows=demoJournalRead(),i=rows.findIndex(r=>r.id===b.p_id),old=rows[i];
  if(old?.lastOp===b.p_op)return {status:'ok',revision:old.revision};
  if((old?.revision||0)!==b.p_base)return {status:'conflict'};
  const d=b.p_data,r={...old,id:b.p_id,owner_id:DEMO_USER,body:d.body,visibility:d.visibility,occurred_at:d.occurred_at,created_at:old?.created_at||new Date().toISOString(),revision:b.p_base+1,lastOp:b.p_op,has_photo:d.photo_data===undefined?!!old?.has_photo:!!d.photo_data,photo_data:d.photo_data===undefined?old?.photo_data:d.photo_data};
  if(i<0)rows.push(r);else rows[i]=r;demoStore(demoJournalKey,rows);return {status:'ok',revision:r.revision}
 }
 if(table==='rt_journal_photos'){const id=q.get('entry_id')?.replace(/^eq\./,'');return demoJournalRead().filter(r=>r.id===id&&r.has_photo).map(r=>({image_data:r.photo_data}))}
 if(table==='rt_photos'){const id=q.get('note_id')?.replace(/^eq\./,'');return state.notes.filter(r=>r.id===id&&r.has_photo).map(r=>({image_data:r.photo_data}))}
 if(table==='rt_journal_review_settings')return read(PREFIX+'review',[]);
 if(table==='rpc/rt_journal_review_save'){const r={enabled:b.p_enabled,review_time:b.p_time,timezone:b.p_timezone,revision:b.p_base+1};demoStore(PREFIX+'review',[r]);return {status:'ok',revision:r.revision}}
 if(table==='rpc/rt_video_catalog')return {videos:[],used_bytes:0};
 throw Error('This server operation is unavailable in the community preview.');
};
sync=async()=>{if(!session||!profile)return;state.queue=[];const ok=saveLocal();render();syncStatus(ok?'Saved in this browser only':'Device storage unavailable; changes may be lost',ok?'':'error')};
rtNoticeDeviceStatus=async()=>message('rtNoticeDevice','Actual device notifications are disabled in this preview.');
function demoBoot(){
 epoch++;session={user:{id:DEMO_USER},expires_at:Date.now()/1000+86400};
 if(!read(key(),null)){try{demoStore(key(),demoSeed())}catch{}}
 openAccount({user_id:DEMO_USER,name:'Sample user'});
 if(!state.notes.length&&!read(key(),null)){state=demoSeed();render()}
 $('who').textContent='Community preview · Local sample profile';
 $('push').disabled=true;$('logout').hidden=true;
 $('videoFile').disabled=true;$('prepareVideo').disabled=true;
 if($('videoUsage'))message('videoUsage','Cloud video uploads are unavailable in this preview.');
 $('rtFirstSkip')?.addEventListener('click',()=>{});
 if(!$('rtQuickReminderHome').hidden){}else if(!read(PREFIX+'demo-first',false)){
  rtPrefs.quickReminder=true;rtSave();rtRenderLayout();try{demoStore(PREFIX+'demo-first',true)}catch{}
 }
}
demoBoot();
