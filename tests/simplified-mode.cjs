const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const html=fs.readFileSync(__dirname+'/../public/index.html','utf8'),script=fs.readFileSync(__dirname+'/../public/app.js','utf8');
const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);assert.equal(new Set(ids).size,ids.length,'duplicate DOM ids');
function mock(tag='div'){return {tagName:tag,children:[],dataset:{},value:'',textContent:'',checked:false,hidden:false,open:false,disabled:false,events:{},attrs:{},addEventListener(k,f){this.events[k]=f},append(...v){for(const el of v){if(el.parent)el.parent.children=el.parent.children.filter(x=>x!==el);el.parent=this;this.children.push(el)}},replaceChildren(...v){this.children=[];this.append(...v)},setAttribute(k,v){this.attrs[k]=v},getAttribute(k){return this.attrs[k]},removeAttribute(k){delete this.attrs[k]},scrollIntoView(){},focus(){},showModal(){this.open=true},close(){this.open=false;this.events.close?.()},reset(){}}}
const nodes=Object.fromEntries(ids.map(id=>[id,Object.assign(mock(),{id})]));
const local=new Map(),ctx=vm.createContext({window:{RT_CONFIG:{url:'',key:''},addEventListener(){}},document:{getElementById:id=>nodes[id]??null,createElement:mock,querySelectorAll(){return []},addEventListener(){}},localStorage:{getItem:k=>local.get(k),setItem:(k,v)=>local.set(k,v),removeItem:k=>local.delete(k)},navigator:{onLine:true},crypto:{randomUUID:crypto.randomUUID},setInterval(){},setTimeout(){},console,Date,URL,URLSearchParams,Math,confirm:()=>true});
vm.runInContext(script,ctx);const run=code=>vm.runInContext(code,ctx);

(async()=>{
 const boot=(id)=>run("epoch++;rtClear();session={user:{id:"+JSON.stringify(id)+"}};profile={name:'Synthetic'};state={notes:[],queue:[],conflicts:[],acks:[],videos:[]};api=async()=>[];sync=async()=>{};rtBoot()");
 const keys=()=>nodes.rtHomeLinks.children.map(b=>b.getAttribute('data-rt-feature'));
 boot('one');assert.equal(nodes.rtSimpleToggle.textContent,'Simplify');assert.equal(nodes.rtNav.hidden,false);
 run("rtPrefs.linkHidden=['remember'];rtPrefs.hidden=['links','journal'];rtPrefs.nav=['home','capture','reminders'];rtPrefs.appearance.preset='pastels';rtChanged();rtGo('home')");
 const baseline=JSON.parse(local.get('rt-community-preview-v1:layout:one'));
 nodes.rtSimpleToggle.onclick();assert.equal(nodes.rtSimpleToggle.textContent,'Exit Simplified Mode');assert.equal(nodes.rtSimpleToggle.getAttribute('aria-pressed'),'true');assert.equal(nodes.rtNav.hidden,true);assert.equal(nodes.rtGlobalSearch.hidden,true);assert.equal(nodes.rtWidgetLinks.hidden,false);assert.equal(nodes.rtWidgetMemory.hidden,true);assert.equal(nodes.rtFirstPreset.hidden,true);assert.deepEqual(keys(),['remember','capture']);
 assert.deepEqual(JSON.parse(local.get('rt-community-preview-v1:layout:one')),baseline);
 nodes.rtSimpleReminders.onclick();assert.equal(nodes.rtMemories.hidden,false);assert.equal(nodes.rtSimpleTools.hidden,false);nodes.rtSimpleHome.onclick();
 run("rtSimpleChange('layout','everyday')");assert.deepEqual(keys(),['remember','capture','memories','journal']);
 run("rtSimpleChange('layout','familiar')");assert.deepEqual(keys(),['capture','memories','journal','reminders','remember']);
 nodes.rtSimpleToggle.onclick();assert.equal(nodes.rtNav.hidden,false);assert.equal(nodes.rtGlobalSearch.hidden,false);assert.equal(nodes.rtWidgetLinks.hidden,true);assert.deepEqual(JSON.parse(local.get('rt-community-preview-v1:layout:one')),baseline);
 // Smart entry retains forms, and exit defaults to current screen.
 run("rtGo('capture')");nodes.memory.value='draft stays';nodes.rtSimpleToggle.onclick();assert.equal(nodes.rtCapture.hidden,false);assert.equal(nodes.memory.value,'draft stays');nodes.rtSimpleToggle.onclick();assert.equal(nodes.rtCapture.hidden,false);assert.equal(nodes.memory.value,'draft stays');
 run("rtGo('journal')");nodes.journalText.value='Journal draft';nodes.rtSimpleToggle.onclick();assert.equal(nodes.journalPanel.hidden,false);assert.equal(nodes.journalText.value,'Journal draft');nodes.rtSimpleToggle.onclick();assert.equal(nodes.journalText.value,'Journal draft');
 // Explicit home entry and previous screen exit preserve text and search.
 run("rtSimpleChange('entry','home');rtSimpleChange('exit','previous');rtGo('memories')");nodes.search.value='coffee';nodes.rtSimpleToggle.onclick();assert.equal(nodes.rtHome.hidden,false);nodes.rtSimpleToggle.onclick();assert.equal(nodes.rtMemories.hidden,false);assert.equal(nodes.search.value,'coffee');
 // Reopen preferences and account separation.
 run("rtSimpleChange('entry','stay');rtSimpleChange('exit','stay');rtSimpleChange('reopen','keep');rtSimpleToggle(true)");boot('one');assert.equal(nodes.rtNav.hidden,true);assert.equal(nodes.rtHome.hidden,false);
 boot('two');assert.equal(nodes.rtNav.hidden,false);assert.equal(nodes.rtSimpleToggle.textContent,'Simplify');
 boot('one');run("rtSimpleChange('reopen','ask')");boot('one');assert.equal(nodes.rtSimpleResume.hidden,false);nodes.rtSimpleKeep.onclick();assert.equal(nodes.rtSimpleResume.hidden,true);assert.equal(nodes.rtNav.hidden,true);
 run("rtSimpleChange('reopen','normal')");boot('one');assert.equal(nodes.rtNav.hidden,false);assert.equal(JSON.parse(local.get('rt-community-preview-v1:simple:one')).active,false);
 const invalid=run("rtNormalizeSimple({active:'true',layout:'bad',entry:'bad',exit:'bad',reopen:'bad',previous:'bad'})");assert.deepEqual(JSON.parse(JSON.stringify(invalid)),{active:false,layout:'essential',entry:'smart',exit:'stay',reopen:'keep',previous:'home'});
 console.log('PASS: reversible simplified controls and three layouts; normal layout unchanged; critical reminder access; in-session capture/journal and search retention; entry/exit/reopen behavior; isolated preferences and validation.');
})().catch(e=>{console.error(e);process.exitCode=1});
