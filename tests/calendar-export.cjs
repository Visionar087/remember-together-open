const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const html=fs.readFileSync(__dirname+'/../public/index.html','utf8'),script=fs.readFileSync(__dirname+'/../public/app.js','utf8');
const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);assert.equal(new Set(ids).size,ids.length,'duplicate DOM ids');
function mock(tag='div'){return {tagName:tag,children:[],dataset:{},value:'',textContent:'',checked:false,hidden:false,open:false,disabled:false,events:{},attrs:{},addEventListener(k,f){this.events[k]=f},append(...v){for(const el of v){if(el.parent)el.parent.children=el.parent.children.filter(x=>x!==el);el.parent=this;this.children.push(el)}},replaceChildren(...v){this.children=[];this.append(...v)},setAttribute(k,v){this.attrs[k]=v},getAttribute(k){return this.attrs[k]},removeAttribute(k){delete this.attrs[k]},scrollIntoView(){},focus(){},showModal(){this.open=true},close(){this.open=false;this.events.close?.()},reset(){}}}
const nodes=Object.fromEntries(ids.map(id=>[id,Object.assign(mock(),{id})]));
const local=new Map(),ctx=vm.createContext({window:{RT_CONFIG:{url:'',key:''},addEventListener(){}},document:{getElementById:id=>nodes[id]??null,createElement:mock,querySelectorAll(){return []},addEventListener(){}},localStorage:{getItem:k=>local.get(k),setItem:(k,v)=>local.set(k,v),removeItem:k=>local.delete(k)},navigator:{onLine:true},crypto:{randomUUID:crypto.randomUUID},setInterval(){},setTimeout(){},console,Date,URL,URLSearchParams,Math,confirm:()=>true});
vm.runInContext(script,ctx);const run=code=>vm.runInContext(code,ctx);

(async()=>{
 run("session={user:{id:'one'}};profile={name:'Sample user'};state={notes:[{id:'abc-123',owner_id:'one',visibility:'private',body:'SECRET TEXT',audience:'Sample user',due_at:'2026-12-08T14:25:00Z',done:false,category:'Reminder',created_at:'2026-12-07T14:00:00Z'},{id:'other',owner_id:'two',visibility:'private',body:'OTHER SECRET',due_at:'2026-12-08T14:25:00Z'},{id:'shared',owner_id:'two',visibility:'shared',audience:'Example partner',due_at:'2026-12-08T14:25:00Z'}],queue:[],conflicts:[],acks:[],videos:[]};api=async()=>[];sync=async()=>{};rtBoot()");
 assert.equal(run('rtCalendarEligible(state.notes[0])'),true);
 assert.equal(run('rtCalendarEligible(state.notes[1])'),false);
 assert.equal(run('rtCalendarEligible(state.notes[2])'),false);
 assert.equal(run("rtCalendarEligible({...state.notes[0],done:true})"),false);
 assert.equal(run("rtCalendarEligible({...state.notes[0],due_at:'invalid'})"),false);
 let ics=run("rtCalendarIcs(state.notes[0],'',new Date('2026-12-07T22:00:00Z'))");
 assert.match(ics,/DTSTART:20261208T142500Z/);assert.match(ics,/SUMMARY:Remember Together reminder/);assert.match(ics,/UID:abc-123@remember-together.invalid/);assert(!ics.includes('SECRET'));assert(!ics.includes('DESCRIPTION:'));assert(ics.endsWith('END:VCALENDAR\r\n'));
 const custom=run("rtCalendarIcs(state.notes[0],'Review; notes, then '+('é😀'.repeat(40)))");assert(custom.includes('Review\\; notes\\,'));assert(custom.includes('\r\n '));assert(custom.split('\r\n').every(l=>Buffer.byteLength(l)<=75));
 run("rtCalendarOpen('other')");assert.equal(nodes.rtCalendarDialog.open,false);
 run("rtCalendarOpen('abc-123')");assert.equal(nodes.rtCalendarDialog.open,true);assert.equal(nodes.rtCalendarTitle.value,'Remember Together reminder');assert(!nodes.rtCalendarWhen.textContent.includes('SECRET'));
 run('rtClear()');assert.equal(nodes.rtCalendarDialog.open,false);assert.equal(nodes.rtCalendarTitle.value,'');
 console.log('PASS: intended reminder access, UTC event time, stable UID, no automatic memory content, iCalendar escaping and UTF-8 folding, account clear.');
})().catch(e=>{console.error(e);process.exitCode=1});
