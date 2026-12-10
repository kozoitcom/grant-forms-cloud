const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const app=path.join(__dirname,'../apps-script');
const source=['コード.js','GrantSetup.js','MaterialBatch.js'].map(name=>fs.readFileSync(path.join(app,name),'utf8')).join('\n');
const batchId='11111111-1111-1111-1111-111111111111';
function harness(){
  const props={},files=new Map(),folders=new Map();let next=0,currentUser='admin@example.test';
  const iterator=items=>{let index=0;return {hasNext:()=>index<items.length,next:()=>items[index++]};};
  const blob=(content,mime,name)=>{const bytes=Buffer.isBuffer(content)?content:typeof content==='string'?Buffer.from(content):Buffer.from(content);return {getBytes:()=>[...bytes],getName:()=>name,getDataAsString:()=>bytes.toString('utf8'),setName(value){name=value;return this;}};};
  function createFile(folder,name,content){
    let data=typeof name==='object'?name:blob(content,'text/plain',name);
    const file={id:'file-'+(++next),name:data.getName(),data,trashed:false,getId(){return this.id},getUrl(){return 'https://drive.google.com/file/d/'+this.id+'/view'},getBlob(){return this.data},setContent(text){this.data=blob(text,'text/plain',this.name);return this},isTrashed(){return this.trashed},setTrashed(value){this.trashed=value}};
    files.set(file.id,file);folder.files.push(file);return file;
  }
  function createFolder(name){const folder={id:'folder-'+(++next),name,files:[],folders:[],trashed:false,getId(){return this.id},getUrl(){return 'https://drive.google.com/drive/folders/'+this.id},createFolder(name){const item=createFolder(name);this.folders.push(item);return item},createFile(name,content){return createFile(this,name,content)},getFolders(){return iterator(this.folders.filter(f=>!f.trashed))},getFoldersByName(name){return iterator(this.folders.filter(f=>f.name===name&&!f.trashed))},getFilesByName(name){return iterator(this.files.filter(f=>f.name===name&&!f.trashed))},setTrashed(value){this.trashed=value}};folders.set(folder.id,folder);return folder;}
  const ctx={console,Date,
    Session:{getActiveUser:()=>({getEmail:()=>currentUser}),getEffectiveUser:()=>({getEmail:()=> 'admin@example.test'})},
    PropertiesService:{getScriptProperties:()=>({getProperty:key=>props[key],setProperty:(key,value)=>{props[key]=value}})},
    DriveApp:{createFolder,getFolderById:id=>folders.get(id),getFileById:id=>{if(!files.has(id))throw Error('Missing file');return files.get(id)}},
    MimeType:{PLAIN_TEXT:'text/plain'},LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},
    Utilities:{newBlob:blob,DigestAlgorithm:{SHA_256:'sha256'},computeDigest:(algorithm,data)=>crypto.createHash(algorithm).update(typeof data==='string'?data:Buffer.from(data)).digest(),base64EncodeWebSafe:data=>Buffer.from(data).toString('base64url'),base64Decode:text=>[...Buffer.from(text,'base64')]}
  };
  vm.createContext(ctx);vm.runInContext(source,ctx);
  return {ctx,props,files,folders,setUser:value=>{currentUser=value}};
}
const pdf=Buffer.from('%PDF-1.4\ntest file'),docx=Buffer.from([80,75,3,4,0,0,0,0]);
function input(files=[{name:'募集要項.pdf',size:pdf.length,role:'guidelines'}]) {return {requestId:batchId,title:'テスト助成金',year:'令和8年度',grant:'',files};}
function upload(ctx,index,bytes=pdf){return ctx.uploadGrantMaterialFile({id:batchId,index,base64:bytes.toString('base64')});}
test('metadata validates roles, limits, duplicate targets and format of guidelines',()=>{
 const {ctx}=harness();
 for(const data of [input([]),input([{name:'bad.exe',size:10,role:'blank',documentTitle:'書類'}]),input([{name:'big.pdf',size:21*1024*1024,role:'guidelines'}]),input([{name:'unknown.pdf',size:10,role:''}]),input([{name:'要項.docx',size:8,role:'guidelines'}])])assert.throws(()=>ctx.beginGrantMaterialBatch(data));
 const duplicate=input([{name:'a.docx',size:8,role:'blank',documentKey:'rules'},{name:'b.docx',size:8,role:'blank',documentKey:'rules'}]);duplicate.grant='women-r8';assert.throws(()=>ctx.beginGrantMaterialBatch(duplicate));
 assert.throws(()=>ctx.beginGrantMaterialBatch(input(Array.from({length:3},(_,i)=>({name:i+'.pdf',size:20*1024*1024,role:'guidelines'})))));
});
test('retrying begin and file upload does not create duplicate folders or files',()=>{
 const {ctx,files,folders}=harness();
 ctx.beginGrantMaterialBatch(input());const folderCount=folders.size;ctx.beginGrantMaterialBatch(input());assert.equal(folders.size,folderCount);
 upload(ctx,0);const fileCount=files.size;upload(ctx,0);assert.equal(files.size,fileCount);
 const first=ctx.completeGrantMaterialBatch(batchId);const again=ctx.completeGrantMaterialBatch(batchId);assert.equal(first.url,again.url);
 assert.equal(ctx.listGrantMaterialBatches()[0].state,'completed');
 assert.throws(()=>ctx.beginGrantMaterialBatch({...input(),title:'changed'}));
});
test('incomplete uploads cannot publish template settings; retry completes the rest',()=>{
 const {ctx,props}=harness();props.WOMEN_R8_DOCUMENT_SETTINGS=JSON.stringify({rules:{uploadNotRequired:true}});
 const data=input([{name:'空欄.docx',size:docx.length,role:'blank',documentKey:'rules'},{name:'見本.pdf',size:pdf.length,role:'sample',documentKey:'rules'}]);data.grant='women-r8';
 ctx.beginGrantMaterialBatch(data);upload(ctx,0,docx);assert.throws(()=>ctx.completeGrantMaterialBatch(batchId));assert(!ctx.getDocumentSettings_().rules.blank);
 upload(ctx,1);ctx.completeGrantMaterialBatch(batchId);const settings=ctx.getDocumentSettings_();assert(settings.rules.blank.id);assert(settings.rules.sample.id);assert.equal(settings.rules.uploadNotRequired,true);
});
test('only one of blank or sample is sufficient and unrelated settings survive',()=>{
 const {ctx,props}=harness();props.WOMEN_R8_DOCUMENT_SETTINGS=JSON.stringify({chart:{sample:{id:'old',name:'old.pdf',url:'url'}}});
 const data=input([{name:'見本.pdf',size:pdf.length,role:'sample',documentKey:'rules'}]);data.grant='women-r8';ctx.beginGrantMaterialBatch(data);upload(ctx,0);ctx.completeGrantMaterialBatch(batchId);
 const settings=ctx.getDocumentSettings_();assert(settings.rules.sample);assert(!settings.rules.blank);assert.equal(settings.chart.sample.id,'old');
});
test('file signature and declared size are checked and changed bytes are rejected on retry',()=>{
 const {ctx}=harness();ctx.beginGrantMaterialBatch(input());
 assert.throws(()=>upload(ctx,0,Buffer.alloc(pdf.length)));assert.throws(()=>upload(ctx,0,Buffer.from('%PDF-1.4')));
 upload(ctx,0);const changed=Buffer.from(pdf);changed[changed.length-1]=0;assert.throws(()=>upload(ctx,0,changed));
});
test('new grant and other documents are archived without changing the applicant form configuration',()=>{
 const {ctx,props}=harness();const data=input([{name:'会社見本.docx',size:docx.length,role:'sample',documentTitle:'独自書類'}]);
 ctx.beginGrantMaterialBatch(data);upload(ctx,0,docx);ctx.completeGrantMaterialBatch(batchId);assert.equal(props.WOMEN_R8_DOCUMENT_SETTINGS,undefined);
 assert.equal(ctx.listGrantMaterialBatches()[0].files[0].documentTitle,'独自書類');
});
test('large document settings use Drive and remain editable through the same getter',()=>{
 const {ctx,props}=harness();const settings={rules:{sample:{name:'a'.repeat(8500)}}};ctx.writeDocumentSettings_(settings);assert(props.WOMEN_R8_DOCUMENT_SETTINGS_FILE_ID);assert.equal(ctx.getDocumentSettings_().rules.sample.name.length,8500);
 settings.rules.uploadNotRequired=true;ctx.writeDocumentSettings_(settings);assert.equal(ctx.getDocumentSettings_().rules.uploadNotRequired,true);
});
test('every public bulk endpoint rejects non-admin users',()=>{
 const {ctx,setUser}=harness();setUser('other@example.test');
 for(const [name,arg] of [['getGrantMaterialCatalog'],['beginGrantMaterialBatch',input()],['uploadGrantMaterialFile',{}],['completeGrantMaterialBatch',batchId],['listGrantMaterialBatches']])assert.throws(()=>ctx[name](arg));
});
test('empty listing does not initialize Drive folders',()=>{const {ctx,folders}=harness();assert.equal(ctx.listGrantMaterialBatches().length,0);assert.equal(folders.size,0);});

const itemRows=root=>root.children.filter(n=>n.tagName==='div');
function simpleGuidelinePage(overrides={},confirmResult=true){
 const html=fs.readFileSync(path.join(app,'GrantSetupView.html'),'utf8'),script=html.match(/<script>([\s\S]*?)<\/script>/)[1],nodes=new Map(),calls=[];
 const element=tag=>({tagName:tag,value:'',checked:false,disabled:false,hidden:false,style:{},children:[],handlers:{},append(...items){this.children.push(...items)},replaceChildren(...items){this.children=items},add(item){this.children.push(item)},setAttribute(){},addEventListener(name,fn){const old=this.handlers[name];this.handlers[name]=old?async e=>{await old(e);await fn(e)}:fn}});
 const document={getElementById:id=>{if(!nodes.has(id))nodes.set(id,element(id));return nodes.get(id)},createElement:element,querySelectorAll:()=>[...nodes.values()]};
 const responses={getGuidelineDelivery:{company:'',email:'',folderUrl:'',url:''},saveGuidelineDelivery:{token:'test-token',url:'https://script.google.com/macros/s/test/exec?invite=fixed',company:'会社A',email:'applicant@example.test',folderUrl:'https://drive.google.com/drive/folders/destination'},listRequirementForms:[],getRequirementInlinePreview:{html:'<html>inline test preview</html>'},getOpenAiRequirementSettings:{configured:true,model:'test-model'},beginGrantMaterialBatch:{id:'batch'},uploadGrantMaterialFile:true,completeGrantMaterialBatch:true,analyzeGuidelineWithoutPaidAi:{fields:[{id:'company',label:'会社名',type:'text',required:true,enabled:true,help:'法人名を記入',source:'募集要項1頁'}],warnings:['条件を確認']},saveRequirementForm:{id:'draft',revision:1}};
 Object.assign(responses,overrides);
 const rpc=new Proxy({withSuccessHandler(fn){const request={withFailureHandler(){return new Proxy({}, {get:(_,name)=>(...args)=>{calls.push({name,args});fn(typeof responses[name]==='function'?responses[name](...args):responses[name]);}})}};return request;}},{get:(target,name)=>target[name]});
 class FileReader{readAsDataURL(){this.result='data:application/pdf;base64,JVBERi0=';this.onload();}}
 class DataTransfer{constructor(){this.files=[];this.items={add:file=>this.files.push(file)};}}
 const context={confirm:()=>confirmResult,document,DataTransfer,Option:function(text,value){this.text=text;this.value=value},window:{addEventListener(){}},google:{script:{run:rpc}},FileReader,crypto:{randomUUID:()=> '11111111-1111-1111-1111-111111111111'},console};vm.createContext(context);vm.runInContext(script,context);
 return {context,nodes,calls,html,drop:async files=>nodes.get('guideline-drop').handlers.drop({preventDefault(){},dataTransfer:{files}})};
}
test('simple guideline screen accepts only a single PDF and removes mixed-file and history controls',async()=>{
 const {nodes,drop,html}=simpleGuidelinePage();await drop([{name:'募集要項.pdf',size:100}]);assert.equal(nodes.get('guideline-selected').textContent,'募集要項.pdf');
 await drop([{name:'見本.docx',size:100}]);assert.match(nodes.get('guideline-status').textContent,/PDF/);
 await drop([{name:'a.pdf',size:1},{name:'b.pdf',size:1}]);assert.match(nodes.get('guideline-status').textContent,/1件/);
 await drop([{name:'large.pdf',size:16*1024*1024}]);assert.match(nodes.get('guideline-status').textContent,/15 MB/);
 assert(!html.includes('material-history'));assert(html.includes('空欄様式'));assert(!html.includes('記入済み見本'));
});
test('simple guideline screen uses free extraction without AI consent or paid requests and saves a draft without publication',async()=>{
 const {nodes,calls,drop}=simpleGuidelinePage();nodes.get('guideline-title').value='助成金';nodes.get('guideline-year').value='令和8年度';await drop([{name:'要項.pdf',size:100}]);
 nodes.get('guideline-text').value='';
 await nodes.get('guideline-form').handlers.submit({preventDefault(){}});assert.equal(calls.filter(c=>c.name==='analyzeGuidelineWithoutPaidAi').length,1);assert.equal(calls.find(c=>c.name==='beginGrantMaterialBatch').args[0].files[0].role,'guidelines');assert.equal(itemRows(nodes.get('guideline-items')).length,1);assert.equal(nodes.get('guideline-result').hidden,false);assert(!calls.some(c=>/OpenAi|analyzeRequirementMaterial/.test(c.name))); 
 await nodes.get('guideline-save').onclick();const saved=calls.find(c=>c.name==='saveRequirementForm').args[0];assert.equal(saved.title,'助成金');assert.equal(saved.batchIds[0],'batch');assert(!calls.some(c=>c.name==='publishRequirementForm'));assert.equal(nodes.get('guideline-file').disabled,false);
 const admin=fs.readFileSync(path.join(app,'GrantAdmin.html'),'utf8');assert(!admin.includes('各システムを単独で開く'));assert(!admin.includes("createHtmlOutputFromFile('RequirementEditor')"));
});

test('material removal keeps original and indices; append retries do not duplicate slots',()=>{
 const {ctx,files}=harness();ctx.beginGrantMaterialBatch(input());upload(ctx,0);ctx.completeGrantMaterialBatch(batchId);
 const original=ctx.materialBatch_(batchId).manifest.files[0].fileId;
 ctx.removeGrantMaterialFile({id:batchId,index:0});assert.equal(ctx.listGrantMaterialBatches()[0].files.length,0);assert.equal(files.get(original).isTrashed(),false);
 const data={...input(),requestId:'22222222-2222-2222-2222-222222222222',batchId};
 assert.equal(ctx.appendGrantMaterialFiles(data).offset,1);assert.equal(ctx.appendGrantMaterialFiles(data).offset,1);assert.equal(ctx.materialBatch_(batchId).manifest.files.length,2);
 upload(ctx,1);ctx.completeGrantMaterialBatch(batchId);const visible=ctx.listGrantMaterialBatches()[0].files;assert.equal(visible.length,1);assert.equal(visible[0].index,1);assert.throws(()=>upload(ctx,0));
});



test('guideline items support collapsed edits, add, reorder, delete and draft form creation',async()=>{
 const {nodes,calls,drop}=simpleGuidelinePage();nodes.get('guideline-title').value='助成金';nodes.get('guideline-year').value='令和8年度';nodes.get('guideline-text').value='';await drop([{name:'募集要項.pdf',size:100}]);await nodes.get('guideline-form').handlers.submit({preventDefault(){}});
 const root=nodes.get('guideline-items');assert.equal(itemRows(root)[0].children[1].tagName,'details');assert.notEqual(itemRows(root)[0].children[1].open,true);
 nodes.get('guideline-add').onclick();assert.equal(itemRows(root).length,2);
 const actions=itemRows(root)[1].children[0];actions.children.find(e=>e.textContent==='↑').onclick();assert(itemRows(root)[0].children[1].children[0].textContent.includes('追加項目'));
 itemRows(root)[1].children[0].children.find(e=>e.textContent==='削除').onclick();assert.equal(itemRows(root).length,1);
 await nodes.get('guideline-create').onclick();const saved=calls.find(c=>c.name==='saveRequirementForm');assert.equal(saved.args[0].fields.length,1);assert.equal(saved.args[0].fields[0].label,'追加項目');assert(!calls.some(c=>c.name==='getRequirementInlinePreview'));assert.equal(nodes.get('guideline-preview').hidden,false);assert.equal(nodes.get('guideline-inline-preview').hidden,false);assert.equal(nodes.get('guideline-preview').children[1].tagName,'form');assert.equal(nodes.get('guideline-preview').children[1].children[1].children[1].type,'text');assert(!fs.readFileSync(path.join(app,'GrantSetupView.html'),'utf8').includes('<iframe'));assert(!calls.some(c=>c.name==='publishRequirementForm'||c.name==='analyzeRequirementMaterial'));
});

test('selected PDF remains in native file input after choosing or dropping it',async()=>{
 const {nodes,drop}=simpleGuidelinePage(),file={name:'募集要項.pdf',size:100},input=nodes.get('guideline-file');
 input.value='C:\\fakepath\\募集要項.pdf';input.files=[file];
 await input.handlers.change({target:input});assert.equal(input.value,'C:\\fakepath\\募集要項.pdf');assert.equal(input.files[0],file);assert.equal(nodes.get('guideline-selected').textContent,file.name);
 const other={name:'新しい募集要項.pdf',size:200};await drop([other]);assert.equal(input.files[0],other);assert.equal(nodes.get('guideline-selected').textContent,other.name);
});

test('application and results tabs keep additions, reordering, deletion and preview stage separate',async()=>{
 const {nodes,calls,drop}=simpleGuidelinePage();nodes.get('guideline-title').value='助成金';nodes.get('guideline-year').value='令和8年度';nodes.get('guideline-text').value='';await drop([{name:'募集要項.pdf',size:100}]);await nodes.get('guideline-form').handlers.submit({preventDefault(){}});
 assert.equal(itemRows(nodes.get('guideline-items')).length,1);nodes.get('guideline-tab-results').onclick();assert.equal(itemRows(nodes.get('guideline-items')).length,0);nodes.get('guideline-add').onclick();assert.equal(itemRows(nodes.get('guideline-items')).length,1);
 await nodes.get('guideline-create').onclick();const input=calls.find(c=>c.name==='saveRequirementForm').args[0];assert.equal(input.fields.length,2);assert.equal(input.fields[1].stages[0],'results');assert.equal(nodes.get('guideline-created-title').textContent,'実績報告の入力項目');assert.equal(nodes.get('guideline-preview').children[1].children.length,2);
 itemRows(nodes.get('guideline-items'))[0].children[0].children.find(e=>e.textContent==='削除').onclick();assert.equal(itemRows(nodes.get('guideline-items')).length,0);nodes.get('guideline-tab-application').onclick();assert.equal(itemRows(nodes.get('guideline-items')).length,1);
});


test('delivery UI saves applicant email, destination and prior link without sending mail automatically',async()=>{
 const {nodes,calls,drop}=simpleGuidelinePage();nodes.get('guideline-title').value='助成金';nodes.get('guideline-year').value='令和8年度';nodes.get('guideline-text').value='';await drop([{name:'募集要項.pdf',size:100}]);await nodes.get('guideline-form').handlers.submit({preventDefault(){}});
 nodes.get('delivery-company').value='会社A';nodes.get('delivery-email').value='applicant@example.test';nodes.get('delivery-folder').value='https://drive.google.com/drive/folders/destination';nodes.get('delivery-url').value='https://script.google.com/macros/s/test/exec?invite=fixed';
 await nodes.get('guideline-delivery-form').handlers.submit({preventDefault(){}});const settings=calls.find(c=>c.name==='saveGuidelineDelivery').args[0];assert.equal(settings.email,'applicant@example.test');assert.equal(settings.stage,'application');assert.equal(settings.folderUrl,'https://drive.google.com/drive/folders/destination');assert(settings.existingUrl.includes('invite=fixed'));assert.equal(nodes.get('delivery-url').value,'https://script.google.com/macros/s/test/exec?invite=fixed');assert(!calls.some(c=>c.name==='sendGrantInvitation'));
 await nodes.get('guideline-delivery-form').handlers.input();assert.equal(nodes.get('delivery-send').disabled,true);
});



test('saved item delete button removes the chosen definition after confirmation and refreshes options',async()=>{
 let deleted=false;const item={id:'old-draft',revision:3,title:'過去の項目',year:'R8'};
 const {nodes,calls}=simpleGuidelinePage({listRequirementForms:()=>deleted?[]:[item],deleteRequirementForm:input=>{assert.equal(input.id,'old-draft');assert.equal(input.revision,3);deleted=true;return true;}});await Promise.resolve();
 const select=nodes.get('guideline-saved');select.value=item.id;await select.handlers.change();assert.equal(nodes.get('guideline-delete').disabled,false);await nodes.get('guideline-delete').onclick();
 assert(calls.some(c=>c.name==='deleteRequirementForm'));assert.equal(select.children.length,1);assert.equal(select.value,'');assert.equal(nodes.get('guideline-delete').disabled,true);assert(nodes.get('guideline-saved-status').textContent.includes('削除しました'));
});
test('cancelling saved item deletion does not mutate server data',async()=>{
 const {nodes,calls}=simpleGuidelinePage({listRequirementForms:[{id:'keep',revision:1,title:'残す項目',year:'R8'}]},false);await Promise.resolve();nodes.get('guideline-saved').value='keep';await nodes.get('guideline-delete').onclick();assert(!calls.some(c=>c.name==='deleteRequirementForm'));
});
test('mixed blank templates upload separately and merge into the same form',async()=>{
 const doc={id:'document',label:'申請書',type:'file',enabled:true,stages:['application']};
 const candidate={id:'company',label:'会社名',type:'text',enabled:true,stages:['application'],source:'様式.docx',target:'段落1'};
 const {nodes,calls,drop}=simpleGuidelinePage({analyzeGuidelineWithoutPaidAi:{fields:[doc]},analyzeBlankTemplateMaterial:{fields:[candidate],warnings:[]},mergeBlankTemplateCandidates:data=>({fields:[...data.fields,candidate]})});
 nodes.get('guideline-title').value='助成金';nodes.get('guideline-year').value='R8';await drop([{name:'要項.pdf',size:100}]);await nodes.get('guideline-form').handlers.submit({preventDefault(){}});
 await nodes.get('template-files').handlers.change({target:{files:[{name:'空欄.docx',size:100},{name:'実績.xlsx',size:200}]}});
 await nodes.get('template-analyze').onclick();assert.equal(calls.filter(c=>c.name==='analyzeBlankTemplateMaterial').length,2);
 assert.equal(calls.filter(c=>c.name==='analyzeBlankTemplateMaterial')[1].args[0].stages[0],'results');
 await nodes.get('guideline-save').onclick();
 const payload=calls.filter(c=>c.name==='saveRequirementForm').at(-1).args[0];assert.equal(payload.fields[0].id,'company');assert.equal(payload.fields[1].type,'file');
 assert(!calls.some(c=>/OpenAi|CompanyLedger/.test(c.name)));
});
test('input fields precede documents and can be reordered and deleted before form creation',async()=>{
 const fields=[{id:'doc',label:'書類',type:'file',enabled:true},{id:'company',label:'会社名',type:'text',enabled:true},{id:'address',label:'住所',type:'text',enabled:true}];
 const {nodes,calls,drop}=simpleGuidelinePage({analyzeGuidelineWithoutPaidAi:{fields}});
 nodes.get('guideline-title').value='助成金';nodes.get('guideline-year').value='R8';await drop([{name:'要項.pdf',size:100}]);await nodes.get('guideline-form').handlers.submit({preventDefault(){}});
 const root=nodes.get('guideline-items'),rows=()=>itemRows(root),click=(index,title)=>rows()[index].children[0].children.find(b=>b.textContent===title).onclick();
 assert.equal(root.children[0].textContent,'記入項目');assert.equal(root.children[4].textContent,'必要書類');
 click(1,'↑');assert(rows()[0].children[1].children[0].textContent.includes('住所'));
 click(2,'↑');assert(rows()[2].children[1].children[0].textContent.includes('書類'));
 click(1,'削除');await nodes.get('guideline-create').onclick();
 const payload=calls.find(c=>c.name==='saveRequirementForm').args[0];assert.equal(payload.fields.length,2);assert.equal(payload.fields[0].id,'address');assert.equal(payload.fields[1].id,'doc');
 const preview=nodes.get('guideline-preview').children[1];assert.equal(preview.children[0].textContent,'記入項目');assert.equal(preview.children[2].textContent,'必要書類');
});

test('one resumable applicant link appears above the settings save button',()=>{
 const {html}=simpleGuidelinePage();
 assert.equal((html.match(/id="delivery-url"/g)||[]).length,1);
 assert(!html.includes('delivery-existing'));
 const form=html.slice(html.indexOf('<form id="guideline-delivery-form"'),html.indexOf('</form>',html.indexOf('<form id="guideline-delivery-form"')));
 assert(form.includes('一時保存・再開できます'));assert(form.indexOf('id="delivery-url"')<form.indexOf('type="submit"'));
});
test('saved definitions are at the top and answer spreadsheet URL is above settings save',()=>{
 const {html}=simpleGuidelinePage();assert(html.startsWith('<section'));assert(!html.includes('<summary>保存した項目を読み込む</summary>'));assert(html.indexOf('保存した項目を読み込む')<html.indexOf('<h2>募集要項'));
 assert(html.indexOf('id="delivery-sheet-url"')<html.indexOf('設定を保存・会社別リンク'));
 assert(html.includes('1行目に記入項目名、2行目'));
});

test('each section has add and save actions below its rows including an empty section',async()=>{
 const {nodes,calls,drop}=simpleGuidelinePage();
 nodes.get('guideline-title').value='助成金';nodes.get('guideline-year').value='R8';await drop([{name:'要項.pdf',size:100}]);await nodes.get('guideline-form').handlers.submit({preventDefault(){}});
 const root=nodes.get('guideline-items');assert.equal(root.children[2],nodes.get('guideline-input-actions'));assert.equal(root.children.at(-1),nodes.get('guideline-document-actions'));
 nodes.get('guideline-document-add').onclick();await nodes.get('guideline-document-save').onclick();
 const fields=calls.find(c=>c.name==='saveRequirementForm').args[0].fields;assert.equal(fields[0].type,'text');assert.equal(fields[1].type,'file');
 assert.equal(root.children.at(-1),nodes.get('guideline-document-actions'));
});

test('document editor pairs an alternative with a document without adding an input question',async()=>{
 const docs=[{id:'doc',label:'確認通知書',type:'file',enabled:true,required:true,stages:['application']},{id:'alt',label:'労働契約書',type:'file',enabled:true,stages:['application']}];
 const {nodes,calls,drop}=simpleGuidelinePage({analyzeGuidelineWithoutPaidAi:{fields:docs}});
 nodes.get('guideline-title').value='助成金';nodes.get('guideline-year').value='R8';await drop([{name:'要項.pdf',size:100}]);await nodes.get('guideline-form').handlers.submit({preventDefault(){}});
 const editor=()=>itemRows(nodes.get('guideline-items'))[1].children[1].children.find(n=>n.tagName==='fieldset');
 const method=editor().children[1].children[1];method.value='alternative';method.onchange();
 const rowBefore=itemRows(nodes.get('guideline-items'))[1];rowBefore.children[1].open=true;
 const base=editor().children[2].children[0].children[1];base.value='doc';base.onchange();
 assert.equal(itemRows(nodes.get('guideline-items'))[1],rowBefore);assert.equal(rowBefore.children[1].open,true);
 await nodes.get('guideline-save').onclick();const fields=calls.find(c=>c.name==='saveRequirementForm').args[0].fields;
 assert.equal(fields.length,2);assert.equal(fields[1].alternativeTo,'doc');assert(!fields.some(f=>f.type==='select'));
});
test('office set is available for any grant and includes independent stage conditions',async()=>{
 const {nodes,calls,drop}=simpleGuidelinePage();nodes.get('guideline-title').value='別の助成金';nodes.get('guideline-year').value='R9';await drop([{name:'要項.pdf',size:100}]);await nodes.get('guideline-form').handlers.submit({preventDefault(){}});
 nodes.get('guideline-office-add').onclick();await nodes.get('guideline-save').onclick();
 const fields=calls.filter(c=>c.name==='saveRequirementForm').at(-1).args[0].fields,lists=fields.filter(f=>f.type==='office_list');assert.equal(lists.length,3);assert(fields.some(f=>f.label==='登記上の本店所在地'));assert(fields.some(f=>f.label==='登記上の本店の労働者数'&&f.wholeWorkers));assert.equal(lists[0].officeMaxRows,1);assert.equal(lists[1].condition.equals,'ある');assert.equal(fields.find(f=>f.id===lists[0].condition.field).type,'checkbox');assert.equal(fields.find(f=>f.id===lists[0].condition.field).required,false);assert.equal(lists[0].condition.equals,'');
 nodes.get('guideline-office-add').onclick();assert(nodes.get('guideline-save-status').textContent.includes('追加されています'));
});
test('office and employee counts form separate editor groups without changing field IDs',async()=>{
 const {nodes,calls,drop}=simpleGuidelinePage();nodes.get('guideline-title').value='助成金';nodes.get('guideline-year').value='R8';await drop([{name:'要項.pdf',size:100}]);await nodes.get('guideline-form').handlers.submit({preventDefault(){}});
 nodes.get('guideline-office-add').onclick();assert.equal(itemRows(nodes.get('guideline-items')).length,3);assert.equal(nodes.get('guideline-count').textContent,'3項目');
 let group=itemRows(nodes.get('guideline-items'))[1];assert(group.children[1].children[0].textContent.includes('本店・事業所情報'));
 group.children[0].children.find(b=>b.textContent==='↑').onclick();group=itemRows(nodes.get('guideline-items'))[0];assert(group.children[1].children[0].textContent.includes('本店・事業所情報'));
 await nodes.get('guideline-save').onclick();const before=calls.filter(c=>c.name==='saveRequirementForm').at(-1).args[0].fields.filter(f=>f.source==='事業所一覧セット').map(f=>f.id);assert.equal(before.length,10);
 itemRows(nodes.get('guideline-items'))[0].children[0].children.find(b=>b.textContent==='削除').onclick();assert.equal(nodes.get('guideline-count').textContent,'2項目');
 await nodes.get('guideline-save').onclick();const after=calls.filter(c=>c.name==='saveRequirementForm').at(-1).args[0].fields;assert.equal(after.filter(f=>before.includes(f.id)&&f.removed).length,7);assert.equal(after.filter(f=>before.includes(f.id)&&!f.removed&&f.genderRole).length,3);
});

test('three link copy buttons copy current values without saving or sending',async()=>{
 const {context,nodes,calls}=simpleGuidelinePage(),copied=[];context.navigator={clipboard:{writeText:async value=>copied.push(value)}};
 for(const id of ['delivery-folder','delivery-url','delivery-sheet-url']){context.document.getElementById(id);nodes.get(id).value='https://example.test/'+id;await nodes.get(id+'-copy').onclick();assert.equal(copied.at(-1),nodes.get(id).value);assert(nodes.get('delivery-copy-status').textContent.includes('コピーしました'));}
 nodes.get('delivery-url').value='';await nodes.get('delivery-url-copy').onclick();assert.equal(copied.length,3);assert(nodes.get('delivery-copy-status').textContent.includes('まだありません'));
 assert(!calls.some(c=>c.name==='saveGuidelineDelivery'||c.name==='sendGrantInvitation'));
});
test('copy uses selection fallback when clipboard permission is unavailable',async()=>{
 const {context,nodes}=simpleGuidelinePage();context.navigator={clipboard:{writeText:async()=>{throw Error('blocked')}}};context.document.execCommand=command=>command==='copy';
 const input=nodes.get('delivery-url');input.value='https://example.test/form';input.focus=()=>{};input.select=()=>{};await nodes.get('delivery-url-copy').onclick();assert(nodes.get('delivery-copy-status').textContent.includes('コピーしました'));
 context.document.execCommand=()=>false;await nodes.get('delivery-url-copy').onclick();assert(nodes.get('delivery-copy-status').textContent.includes('Ctrl+C'));
});
test('employee information is one independent item with a reusable add button',async()=>{
 const {nodes,calls,drop}=simpleGuidelinePage();nodes.get('guideline-title').value='助成金';nodes.get('guideline-year').value='R8';await drop([{name:'要項.pdf',size:100}]);await nodes.get('guideline-form').handlers.submit({preventDefault(){}});
 nodes.get('guideline-employee-add').onclick();assert.equal(nodes.get('guideline-count').textContent,'2項目');nodes.get('guideline-employee-add').onclick();assert(nodes.get('guideline-save-status').textContent.includes('追加されています'));
 await nodes.get('guideline-save').onclick();const fields=calls.find(c=>c.name==='saveRequirementForm').args[0].fields;assert.equal(fields.filter(f=>f.type==='employee_list').length,1);assert.equal(fields[1].label,'従業員情報（氏名・役職）');
});
