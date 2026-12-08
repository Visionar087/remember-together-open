const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const html=fs.readFileSync(__dirname+'/../public/index.html','utf8'),script=fs.readFileSync(__dirname+'/../public/app.js','utf8');
const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);assert.equal(new Set(ids).size,ids.length,'duplicate DOM ids');
function mock(tag='div'){return {tagName:tag,children:[],dataset:{},value:'',textContent:'',checked:false,hidden:false,open:false,disabled:false,events:{},attrs:{},addEventListener(k,f){this.events[k]=f},append(...v){for(const el of v){if(el.parent)el.parent.children=el.parent.children.filter(x=>x!==el);el.parent=this;this.children.push(el)}},replaceChildren(...v){this.children=[];this.append(...v)},setAttribute(k,v){this.attrs[k]=v},getAttribute(k){return this.attrs[k]},removeAttribute(k){delete this.attrs[k]},scrollIntoView(){},focus(){},showModal(){this.open=true},close(){this.open=false;this.events.close?.()},reset(){}}}
const nodes=Object.fromEntries(ids.map(id=>[id,Object.assign(mock(),{id})]));
const root=mock('html');const props=new Map();root.style={setProperty:(k,v)=>props.set(k,v),removeProperty:k=>props.delete(k)};const local=new Map(),ctx=vm.createContext({window:{RT_CONFIG:{url:'',key:''},addEventListener(){}},document:{documentElement:root,getElementById:id=>nodes[id]??null,createElement:mock,querySelectorAll(){return []},addEventListener(){}},localStorage:{getItem:k=>local.get(k),setItem:(k,v)=>local.set(k,v),removeItem:k=>local.delete(k)},navigator:{onLine:true},crypto:{randomUUID:crypto.randomUUID},setInterval(){},setTimeout(){},console,Date,URL,URLSearchParams,Math,confirm:()=>true});
vm.runInContext(script,ctx);const run=code=>vm.runInContext(code,ctx);

(async()=>{
 run("session={user:{id:'one'}};profile={name:'Sample user'};state={notes:[],queue:[],conflicts:[],acks:[],videos:[]};api=async()=>[];sync=async()=>{};rtBoot()");
 assert.equal(root.attrs['data-rt-theme'],'original');assert.equal(nodes.rtThemeColors.children.length,11);
 // Gradient conversion exactly round-trips sampled RGB colors and color extremes.
 run(`for(let i=0;i<2000;i++){const hex='#'+((i*1299721)&0xffffff).toString(16).padStart(6,'0');if(rtHslToHex(...rtHexToHsl(hex))!==hex)throw Error('round trip '+hex)}`);
 assert.equal(run('rtHslToHex(0,100,50)'),'#ff0000');assert.equal(run('rtHslToHex(120,100,50)'),'#00ff00');assert.equal(run('rtHslToHex(240,100,50)'),'#0000ff');
 // Each preset includes both modes and meets normal-text and non-text contrast.
 run(`for(const name of Object.keys(RT_THEME_PALETTES))for(const mode of ['light','dark']){
 const p=rtPalette(name,mode),v=rtThemeVars(p);
 const pairs=[[v['--rt-page-ink'],p.bg,4.5],[v['--rt-page-muted'],p.bg,4.5],[v['--rt-card-ink'],p.card,4.5],[v['--rt-card-muted'],p.card,4.5],[v['--rt-on-primary'],p.primary,4.5],[v['--rt-primary-border'],p.card,3],[v['--rt-card-line'],p.card,3],[v['--rt-page-line'],p.bg,3],[v['--rt-link'],p.card,4.5],[v['--rt-page-link'],p.bg,4.5],[v['--rt-accent-ink'],v['--rt-accent-bg'],4.5]];
 for(const k of Object.keys(RT_COLOR_FIELDS).slice(3)){pairs.push([v['--rt-'+k+'-ink'],v['--rt-'+k+'-bg'],4.5],[v['--rt-'+k+'-border'],k==='home'?p.bg:p.card,3])}
 if(pairs.some(([a,b,min])=>rtContrast(a,b)<min))throw Error('contrast: '+name+' '+mode)
 }`);
 run(`for(let i=0;i<400;i++){const p=Object.fromEntries(Object.keys(RT_COLOR_FIELDS).map((k,j)=>[k,'#'+((i*104729+j*5741+((i*j*1231)%1000033))&0xffffff).toString(16).padStart(6,'0')]));const v=rtThemeVars(p);if(rtContrast(v['--rt-card-ink'],p.card)<4.5||rtContrast(v['--rt-on-primary'],p.primary)<4.5||rtContrast(v['--rt-page-muted'],p.bg)<4.5||rtContrast(v['--rt-card-line'],p.card)<3)throw Error('custom contrast')}`);
 run("rtAppearanceChanged('preset','cozy');rtAppearanceChanged('mode','dark');rtAppearanceChanged('text','extra');rtAppearanceChanged('buttons','large');rtAppearanceChanged('density','compact');rtAppearanceChanged('reduce',true)");
 // Shaded button surfaces retain a legible foreground at both endpoints and interpolated colors.
 run(`for(const level of ['flat','subtle','semi','sculpted','detailed']){for(let i=0;i<400;i++){
 const base='#'+((i*104729+1979)&0xffffff).toString(16).padStart(6,'0');
 for(const bg of [base,rtBlend(base,'#000000',.28)]){const stops=rtSurfaceStops(bg,level);for(const edge of [stops.highlight,stops.shade])for(let t=0;t<=10;t++){if(rtContrast(rtBlend(bg,edge,t/10),stops.ink)<4.5)throw Error('surface contrast '+level+' '+bg)}for(let t=0;t<=10;t++){if(rtContrast(rtBlend(stops.shade,stops.highlight,t/10),stops.ink)<4.5)throw Error('layered surface contrast '+level+' '+bg)}}
 }}`);
 nodes.rtSurfaceDetail.value='detailed';nodes.rtSurfaceDetail.onchange();assert.equal(root.attrs['data-rt-surface'],'detailed');assert.equal(run("rtPrefs.appearance.surface"),'detailed');
 nodes.rtSurfaceDetail.value='sculpted';nodes.rtSurfaceDetail.onchange();assert.equal(root.attrs['data-rt-surface'],'sculpted');assert.equal(run("rtPrefs.appearance.surface"),'sculpted');
 const shade=props.get('--rt-tile-capture-shade');nodes.rtSurfaceDetail.value='flat';nodes.rtSurfaceDetail.onchange();assert.equal(props.get('--rt-tile-capture-shade'),props.get('--rt-tile-capture-bg'));assert.notEqual(shade,props.get('--rt-tile-capture-shade'));
 nodes.rtSurfaceDetail.value='semi';nodes.rtSurfaceDetail.onchange();assert.equal(root.attrs['data-rt-surface'],'semi');
 assert.equal(root.attrs['data-rt-theme'],'cozy');assert.equal(root.attrs['data-rt-mode'],'dark');assert.equal(root.attrs['data-rt-text'],'extra');assert.equal(root.attrs['data-rt-buttons'],'large');assert.equal(root.attrs['data-rt-density'],'compact');assert.equal(root.attrs['data-rt-reduce'],'true');
 const light=run("rtPalette('cozy','light').bg");let picker=nodes.rtThemeColors.children[0].children[1];picker.value='#123456';picker.events.input();
 assert.equal(root.attrs['data-rt-theme'],'custom');assert.equal(props.get('--rt-page-bg'),'#123456');assert.equal(run("rtPrefs.appearance.custom.light.bg"),light);
 // Gradient and native controls stay in sync and update only this mode/account.
 const editor=nodes.rtThemeColors.children[0].children[3],sliders=editor.children.slice(1).map(x=>x.children[1]);
 assert.equal(sliders.length,3);assert.equal(sliders[0].attrs['aria-label'],'Page background Hue');assert.match(sliders[0].attrs.style,/linear-gradient/);
 sliders[0].value='270';sliders[0].events.input();sliders[1].value='35';sliders[1].events.input();sliders[2].value='40';sliders[2].events.input();
 const muted=run('rtHslToHex(270,35,40)');assert.equal(picker.value,muted);assert.equal(props.get('--rt-page-bg'),muted);assert.equal(nodes.rtThemeColors.children[0].children[2].textContent,muted);assert.equal(sliders[1].attrs['aria-valuetext'],'35%');
 assert.equal(run("rtPrefs.appearance.custom.light.bg"),light);
 picker.value='#123456';picker.events.input();assert.equal(sliders[0].value,String(Math.round(run("rtHexToHsl('#123456')[0]"))));
 run("rtAppearanceChanged('mode','light')");assert.equal(props.get('--rt-page-bg'),light);run("rtAppearanceChanged('mode','dark')");assert.equal(props.get('--rt-page-bg'),'#123456');
 run("rtPrefs.hidden.push('memory');rtSave()");nodes.rtResetAppearance.onclick();assert.equal(root.attrs['data-rt-theme'],'original');assert.ok(run("rtPrefs.hidden.includes('memory')"));
 run("rtAppearanceChanged('preset','playful')");nodes.rtResetLayout.onclick();assert.equal(run("rtPrefs.appearance.preset"),'playful');
 run("epoch++;rtClear();session={user:{id:'two'}};profile={name:'Example partner'};rtBoot()");
 assert.equal(root.attrs['data-rt-theme'],'original');assert.equal(root.attrs['data-rt-text'],'standard');assert.equal(root.attrs['data-rt-mode'],'light');assert.equal(props.get('--rt-page-bg'),'#f3f5f0');
 run("epoch++;rtClear()");assert.equal(props.size,0);assert.equal(root.attrs['data-rt-theme'],undefined);
 const safe=run("rtNormalizeAppearance({preset:'x',mode:'x',custom:{light:{bg:'url(x)',card:'#abcdef'}},text:'x',buttons:'x',density:'x',reduce:'yes'})");assert.equal(safe.preset,'original');assert.equal(safe.custom.light.bg,'#f3f5f0');assert.equal(safe.custom.light.card,'#abcdef');assert.equal(safe.reduce,false);assert.equal(safe.surface,'semi');
 console.log('PASS: all palettes in both modes, 400 custom palettes, 5 shaded surfaces and interpolated contrast, native picker preview, light/dark separation, size/density/motion settings, independent reset and account isolation.');
})().catch(e=>{console.error(e);process.exitCode=1});
