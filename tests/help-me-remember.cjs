const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const html=fs.readFileSync(__dirname+'/../public/index.html','utf8'),script=fs.readFileSync(__dirname+'/../public/app.js','utf8');
const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);assert.equal(new Set(ids).size,ids.length,'duplicate DOM ids');
function mock(tag='div'){return {tagName:tag,children:[],dataset:{},value:'',textContent:'',checked:false,hidden:false,open:false,disabled:false,events:{},attrs:{},addEventListener(k,f){this.events[k]=f},append(...v){for(const el of v){if(el.parent)el.parent.children=el.parent.children.filter(x=>x!==el);el.parent=this;this.children.push(el)}},replaceChildren(...v){this.children=[];this.append(...v)},setAttribute(k,v){this.attrs[k]=v},getAttribute(k){return this.attrs[k]},removeAttribute(k){delete this.attrs[k]},scrollIntoView(){},focus(){},showModal(){this.open=true},close(){this.open=false;this.events.close?.()},reset(){}}}
const nodes=Object.fromEntries(ids.map(id=>[id,Object.assign(mock(),{id})]));
const local=new Map(),ctx=vm.createContext({window:{RT_CONFIG:{url:'',key:''},addEventListener(){}},document:{getElementById:id=>nodes[id]??null,createElement:mock,querySelectorAll(){return []},addEventListener(){}},localStorage:{getItem:k=>local.get(k),setItem:(k,v)=>local.set(k,v),removeItem:k=>local.delete(k)},navigator:{onLine:true},crypto:{randomUUID:crypto.randomUUID},setInterval(){},setTimeout(){},console,Date,URL,URLSearchParams,Math,confirm:()=>true});
vm.runInContext(script,ctx);const run=code=>vm.runInContext(code,ctx);

(async()=>{
 const result=run(`rememberRank([
 {id:'a',owner_id:'one',visibility:'private',body:'Café at the park, laughing',original_date:'2026-11-03'},
 {id:'b',owner_id:'two',visibility:'shared',body:'Café',created_at:'2026-11-05T12:00:00'},
 {id:'c',owner_id:'two',visibility:'private',body:'Café park laughing'},
 {id:'d',owner_id:'one',visibility:'private',body:'Café park laughing',deleted:true}
 ],[{id:'j',owner_id:'one',visibility:'private',body:'park laughter',occurred_at:'2026-11-03T12:00:00'}],'one','I remember cafe park laugh','','')`);
 assert.equal(result.map(x=>x.r.id).join(','),'a,j,b');assert.equal(result[0].score,3);
 assert.equal(run("rememberRank([{id:'a',owner_id:'one',visibility:'private',body:'x',original_date:'2026-11-03'}],[],'one','','2026-11-04','').length"),0);
 run("session={user:{id:'one'}};profile={name:'Sample user'};state={notes:[{id:'m',owner_id:'one',visibility:'private',body:'coffee at park',original_date:'2026-11-03'}],queue:[],conflicts:[],acks:[],videos:[]};api=async()=>[];rtBoot()");
 nodes.rememberOpen.onclick();nodes.rememberClues.value='coffee park';
 run("api=async()=>[{id:'j',owner_id:'one',visibility:'private',body:'Coffee journal',occurred_at:'2026-11-03T12:00:00'},{id:'secret',owner_id:'two',visibility:'private',body:'coffee SECRET'}]");
 await nodes.rememberForm.events.submit({preventDefault(){}});
 assert.equal(nodes.rememberResults.children.length,2);assert.match(nodes.rememberStatus.textContent,/2 possible matches/);
 assert.match(nodes.rememberResults.children[0].children[1].textContent,/coffee at park/);
 nodes.rememberFrom.value='2026-12-06';nodes.rememberTo.value='2026-12-01';await nodes.rememberForm.events.submit({preventDefault(){}});assert.match(nodes.rememberStatus.textContent,/end date/);
 nodes.rememberClear.onclick();nodes.rememberClues.value='coffee';run("navigator.onLine=false");await nodes.rememberForm.events.submit({preventDefault(){}});assert.match(nodes.rememberStatus.textContent,/2 possible matches/);assert.equal(nodes.rememberResults.children.length,2); // Local demo journal remains available with no network.
 run("navigator.onLine=true;let finish;api=()=>new Promise(resolve=>{finish=resolve})");
 const old=nodes.rememberForm.events.submit({preventDefault(){}});run("epoch++;rtClear();session={user:{id:'two'}};profile={name:'Example partner'};state.notes=[];finish([{id:'private',owner_id:'one',visibility:'private',body:'coffee OLD'}])");await old;
 assert.equal(nodes.rememberResults.children.length,0);assert.equal(nodes.rememberClues.value,'');assert.equal(nodes.rememberDialog.open,false);
 console.log('PASS: fragment ranking, accents and prefixes, dates, private/deleted exclusions, journal retrieval, offline fallback, invalid dates, stale-account rejection and clearing.');
})().catch(e=>{console.error(e);process.exitCode=1});
