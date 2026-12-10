const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../apps-script/RequirementForms.js'),'utf8');
const id='11111111-1111-1111-1111-111111111111';
const field=(extra={})=>({id:'company',label:'会社名',type:'text',required:true,enabled:true,options:[],...extra});
function harness(){
 let next=0,admin=true;const props={},files=new Map();
 const iter=items=>{let i=0;return {hasNext:()=>i<items.length,next:()=>items[i++]}};
 const root={getId:()=> 'root',createFile(name,text){const f={id:'file'+(++next),name,text,getId(){return this.id},getName(){return this.name},getBlob(){return {getDataAsString:()=>this.text}},setContent(text){this.text=text;}};files.set(f.id,f);return f;},getFiles:()=>iter([...files.values()]),getFilesByName:name=>iter([...files.values()].filter(f=>f.name===name))};
 const ctx={Date,JSON,console,accumulateSubmittedCompany_(invite,record){invite.companyId='ledger-test';},requireGrantAdmin_(){if(!admin)throw Error('admin');},PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k],setProperty:(k,v)=>props[k]=v,getProperties:()=>props})},DriveApp:{createFolder:()=>root,getFolderById:()=>root,getFileById:id=>files.get(id)},Utilities:{getUuid:()=>id},MimeType:{PLAIN_TEXT:'text/plain'},LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},materialBatch_:()=>({manifest:{state:'completed'}})};vm.createContext(ctx);vm.runInContext(source,ctx);ctx.ensureRequirementSpreadsheet_=()=> 'https://docs.google.com/spreadsheets/d/test/edit';return {ctx,props,files,setAdmin:x=>admin=x};
}
test('schema fields reject duplicate IDs, bad options, circular or missing conditions',()=>{const {ctx}=harness();for(const fields of [[field(),field()],[field({type:'select'})],[field({condition:{field:'missing',equals:'x'}})],[field({id:'bad-id'})]])assert.throws(()=>ctx.requirementFields_(fields));assert.equal(ctx.requirementFields_([field(),field({id:'birth',label:'生年月日',type:'date'})]).length,2);});
test('answer validation enforces conditional required fields, choices, dates and disabled retention',()=>{const {ctx}=harness();const fields=ctx.requirementFields_([field(),field({id:'branch',label:'支店',condition:{field:'company',equals:'yes'}}),field({id:'old',enabled:false}),field({id:'choice',type:'select',required:false,options:['a','b']}),field({id:'birth',type:'date',required:false})]);assert.throws(()=>ctx.requirementAnswers_(fields,{company:'yes'}));assert.throws(()=>ctx.requirementAnswers_(fields,{company:'no',choice:'z'}));assert.throws(()=>ctx.requirementAnswers_(fields,{company:'no',birth:'2025-02-30'}));const result=ctx.requirementAnswers_(fields,{company:'no',old:'past'});assert(!('old'in result));assert(!('branch'in result));});
test('draft revision conflict and published field removal are rejected',()=>{const {ctx}=harness();let d=ctx.saveRequirementForm({title:'テスト',year:'R8',fields:[field()],batchIds:[]});assert.equal(d.revision,1);ctx.publishRequirementForm({id,revision:1,scope:'future'});assert.throws(()=>ctx.saveRequirementForm({...d,fields:[]}));assert.throws(()=>ctx.saveRequirementForm({...d,revision:0}));d=ctx.saveRequirementForm({...d,fields:[field({enabled:false})]});assert.equal(d.revision,2);assert.equal(d.published.revision,1);});
test('future publication preserves invitations; pending publication updates only older snapshots',()=>{const {ctx,files}=harness();let d=ctx.saveRequirementForm({title:'テスト',year:'R8',fields:[field()],batchIds:[]});ctx.publishRequirementForm({id,revision:1,scope:'future'});const base=[...files.values()].find(f=>f.name.includes('-v1-'));const invite={grant:'schema:'+id,requirementBaseId:base.id};d=ctx.saveRequirementForm({...d,fields:[field(),field({id:'birth',label:'生年月日',type:'date'})]});ctx.publishRequirementForm({id,revision:2,scope:'future'});assert.equal(ctx.resolveRequirementSnapshot_(invite).revision,1);ctx.publishRequirementForm({id,revision:2,scope:'pending'});assert.equal(ctx.resolveRequirementSnapshot_(invite).revision,2);});
test('company-only publication validates target and never changes general published form',()=>{const {ctx,props}=harness();let d=ctx.saveRequirementForm({title:'テスト',year:'R8',fields:[field()],batchIds:[]});ctx.publishRequirementForm({id,revision:1,scope:'future'});d=ctx.saveRequirementForm({...d,fields:[field(),field({id:'birth',label:'生年月日'})]});const key='GRANT_INVITE_'+'a'.repeat(43);props[key]=JSON.stringify({grant:'schema:'+id,expiresAt:Date.now()+100000});ctx.publishRequirementForm({id,revision:2,scope:'company',historyId:key});assert.equal(ctx.getRequirementForm(id).published.revision,1);assert.equal(ctx.resolveRequirementSnapshot_(JSON.parse(props[key])).revision,2);props[key]=JSON.stringify({grant:'schema:'+id,receipt:'submitted',expiresAt:Date.now()+100000});assert.throws(()=>ctx.publishRequirementForm({id,revision:2,scope:'company',historyId:key}));});
test('admin endpoints deny callers before storage, and missing AI configuration fails clearly',()=>{const {ctx,setAdmin}=harness();assert.throws(()=>ctx.analyzeRequirementMaterial({}),/未設定/);setAdmin(false);for(const [fn,arg] of [['listRequirementForms'],['getRequirementForm',id],['saveRequirementForm',{}],['publishRequirementForm',{}],['analyzeRequirementMaterial',{}]])assert.throws(()=>ctx[fn](arg),/admin/);});
test('answer drafts survive definition updates and keep hidden historical values',()=>{const {ctx,files}=harness();let invite={grant:'schema:'+id};ctx.readGrantInvitation_=()=>({...invite});ctx.writeGrantInvitation_=(_,v)=>{invite=v;};let snapshot={revision:1,fields:[field(),field({id:'birth',label:'生年月日',required:false})]};ctx.resolveRequirementSnapshot_=()=>snapshot;ctx.saveRequirementAnswerDraft({token:'token',revision:1,answers:{company:'テスト会社',birth:'2000-01-01',unknown:'discard'}});snapshot={revision:2,fields:[field(),field({id:'newField',label:'追加項目',required:false})]};assert.throws(()=>ctx.saveRequirementAnswerDraft({token:'token',revision:1,answers:{}}),/更新/);ctx.saveRequirementAnswerDraft({token:'token',revision:2,answers:{company:'テスト会社',newField:'追加回答'}});const stored=JSON.parse(files.get(invite.answerDraftId).text);assert.equal(stored.answers.birth,'2000-01-01');assert.equal(stored.answers.newField,'追加回答');assert(!('unknown'in stored.answers));});
test('submission stores definition and answers once and respects invitation identity',()=>{const {ctx,props,files}=harness();let invite={grant:'schema:'+id,company:'テスト会社',email:'qa@example.test'};ctx.readGrantInvitation_=()=>({...invite});ctx.writeGrantInvitation_=(_,v)=>{invite=v;};const snapshot={revision:1,title:'テスト',fields:[field(),field({id:'email',label:'メールアドレス',type:'email',required:false})]};ctx.resolveRequirementSnapshot_=()=>snapshot;const folder={getUrl:()=> 'https://drive.google.com/drive/folders/test',createFile(name,text){const file=files.get('record');file.text=text;return file;}};ctx.DriveApp.createFolder=()=>({getId:()=> 'root',createFolder:()=>folder});ctx.DriveApp.getFolderById=()=>({createFolder:()=>folder});props.REQUIREMENT_STORE_ID='root';files.set('record',{getId:()=> 'record',getBlob(){return {getDataAsString:()=>this.text}}});assert.throws(()=>ctx.submitRequirementApplication({inviteToken:'token',revision:1,answersJson:JSON.stringify({company:'長'.repeat(121)})}),/120文字/);const first=ctx.submitRequirementApplication({inviteToken:'token',revision:1,answersJson:JSON.stringify({company:'修正した会社名',email:'edited@example.test'})});assert.equal(JSON.parse(files.get('record').text).values.email,'edited@example.test');assert.equal(invite.email,'qa@example.test');assert.equal(first.receipt,id);assert.equal(invite.receipt,id);assert.equal(props['REQUIREMENT_RESPONSE_'+id],'record');assert.equal(ctx.submitRequirementApplication({inviteToken:'token',revision:1,answersJson:JSON.stringify({company:'テスト会社'})}).receipt,id);});
test('applicant state refreshes definitions and excludes internal evidence and target metadata',()=>{const {ctx}=harness();ctx.readGrantInvitation_=()=>({grant:'schema:'+id});ctx.readApplicantInvitationPrefill_=()=>({company:'test'});ctx.resolveRequirementSnapshot_=()=>({revision:4,title:'test',year:'R8',fields:[field({source:'private-sample-name',target:'admin-only'})]});const state=ctx.getRequirementApplicantState('token');assert.equal(state.snapshot.revision,4);assert(!('source'in state.snapshot.fields[0]));assert(!('target'in state.snapshot.fields[0]));});
test('schema preview URL changes with saved revision to prevent stale previews',()=>{const {ctx}=harness();ctx.saveRequirementForm({title:'テスト',year:'R8',fields:[field()],batchIds:[]});vm.runInContext(fs.readFileSync(path.join(__dirname,'../apps-script/ApplicantForms.js'),'utf8'),ctx);ctx.ScriptApp={getService:()=>({getUrl:()=> 'https://script.google.com/macros/s/test/exec'})};const result=ctx.getApplicantFormPreview({grant:'schema:'+id});assert(result.url.includes('&preview=1&v=1'));});
test('AI service retries temporary 503 errors with bounded backoff and returns a recovered response',()=>{const {ctx}=harness();const codes=[503,503,200],waits=[];let calls=0;ctx.UrlFetchApp={fetch:()=>({getResponseCode:()=>codes[calls++]})};ctx.Utilities.sleep=ms=>waits.push(ms);const result=ctx.requirementAiFetch_('https://example.test',{});assert(result);assert.equal(calls,3);assert.equal(waits.length,2);assert(waits[0]>=2000&&waits[0]<2500);assert(waits[1]>=4000&&waits[1]<4500);});
test('AI service stops after three unavailable responses and does not retry quota or authorization errors',()=>{for(const code of [503,429,403,400]){const {ctx}=harness();let calls=0;ctx.UrlFetchApp={fetch:()=>{calls++;return {getResponseCode:()=>code}}};ctx.Utilities.sleep=()=>{};assert.throws(()=>ctx.requirementAiFetch_('https://example.test',{}),new RegExp('HTTP '+code));assert.equal(calls,code===503?3:1);}});
test('OpenAI settings never return the key and do not reuse or alter Gemini settings',()=>{const {ctx,props,setAdmin}=harness();props.GEMINI_API_KEY='legacy-key';props.GRANT_AI_MODEL='gemini-test';assert.equal(ctx.getRequirementAiStatus().configured,false);const secret='sk-'+ 'x'.repeat(40);const result=ctx.saveOpenAiRequirementSettings({key:secret,model:'gpt-6.1-terra'});assert.equal(props.OPENAI_API_KEY,secret);assert(!JSON.stringify(result).includes(secret));assert.equal(result.provider,'openai');assert.equal(props.GEMINI_API_KEY,'legacy-key');ctx.saveOpenAiRequirementSettings({key:'',model:'gpt-6.1-terra'});assert.equal(props.OPENAI_API_KEY,secret);assert.throws(()=>ctx.saveOpenAiRequirementSettings({key:'bad',model:'gpt-6.1-terra'}));setAdmin(false);assert.throws(()=>ctx.saveOpenAiRequirementSettings({key:secret}),/admin/);assert.throws(()=>ctx.authorizeGrantAiConnection(),/admin/);});
test('Responses payload supports PDF and Office with strict schema and no stored response',()=>{const {ctx}=harness();ctx.Utilities.base64Encode=()=> 'ZmFrZQ==';for(const extension of ['pdf','docx','xlsx']){const body=ctx.openAiRequirementPayload_({name:'sample.'+extension,role:'blank',documentTitle:'様式'},{getBytes:()=>[1]},'gpt-6.1-terra');assert.equal(body.store,false);assert.equal(body.model,'gpt-6.1-terra');assert.equal(body.text.format.strict,true);assert.equal(body.input[0].content[1].filename,'sample.'+extension);assert(body.input[0].content[1].file_data.startsWith('data:application/'));assert(!JSON.stringify(body).includes('GEMINI'));}});
test('Responses parser rejects incomplete and refusal output and validates returned fields',()=>{const {ctx}=harness();assert.throws(()=>ctx.parseOpenAiRequirements_(JSON.stringify({status:'incomplete',output:[]})),/完了/);assert.throws(()=>ctx.parseOpenAiRequirements_(JSON.stringify({status:'completed',output:[{content:[{type:'refusal'}]}]})),/拒否/);const result=ctx.parseOpenAiRequirements_(JSON.stringify({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({fields:[field()],warnings:['図形は原本確認']})}]}]}));assert.equal(result.fields[0].label,'会社名');assert.equal(result.warnings[0],'図形は原本確認');});
test('material analysis requires explicit OpenAI consent and only calls api.openai.com',()=>{const {ctx}=harness();ctx.saveOpenAiRequirementSettings({key:'sk-'+ 'x'.repeat(40),model:'gpt-6.1-terra'});let calls=0;ctx.materialBatch_=()=>({manifest:{state:'completed',files:[{fileId:'material',name:'sample.pdf',role:'blank',documentTitle:'様式'}]}});ctx.DriveApp.getFileById=()=>({getBlob:()=>({getBytes:()=>[37,80,68,70]})});ctx.Utilities.base64Encode=()=> 'ZmFrZQ==';ctx.UrlFetchApp={fetch:(url,options)=>{calls++;assert.equal(url,'https://api.openai.com/v1/responses');assert(options.headers.Authorization.startsWith('Bearer sk-'));assert(!options.headers['x-goog-api-key']);return {getResponseCode:()=>200,getContentText:()=>JSON.stringify({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({fields:[field()],warnings:[]})}]}]})};}};assert.throws(()=>ctx.analyzeRequirementMaterial({batchId:'batch',index:0,consent:true}),/OpenAI/);assert.equal(calls,0);const result=ctx.analyzeRequirementMaterial({batchId:'batch',index:0,consent:true,provider:'openai'});assert.equal(calls,1);assert.equal(result.provider,'openai');assert(result.fields[0].source.includes('sample.pdf'));});

test('Word submission validates document format and preserves extensions',()=>{
 const {ctx}=harness();const f=field({type:'file_word'});
 assert.equal(ctx.requirementFields_([f])[0].type,'file_word');
 const blob=name=>({getName:()=>name,copyBlob(){return this},setContentType(){return this}});
 ctx.Utilities.unzip=()=>['[Content_Types].xml','word/document.xml'].map(name=>({getName:()=>name}));
 assert.equal(ctx.requirementUploadExtension_(f,blob('test.docx'),[80,75,3,4]),'docx');
 assert.equal(ctx.requirementUploadExtension_(f,blob('test.doc'),[208,207,17,224,161,177,26,225]),'doc');
 ctx.Utilities.unzip=()=>[{getName:()=> 'xl/workbook.xml'}];
 assert.throws(()=>ctx.requirementUploadExtension_(f,blob('renamed.docx'),[80,75,3,4]));
 assert.throws(()=>ctx.requirementUploadExtension_(f,blob('test.pdf'),[37,80,68,70,45]));
 assert.throws(()=>ctx.requirementUploadExtension_(field({type:'file'}),blob('test.docx'),[80,75,3,4]));
 assert.equal(ctx.requirementUploadExtension_(field({type:'file'}),blob('test.pdf'),[37,80,68,70,45]),'pdf');
});

test('field stages persist multiple selections, allow empty selection and default older fields',()=>{const {ctx}=harness();assert.equal(ctx.requirementFields_([field()])[0].stages.join(','),'application');assert.equal(ctx.requirementFields_([field({stages:['application','results']})])[0].stages.join(','),'application,results');assert.equal(ctx.requirementFields_([field({stages:[]})])[0].stages.length,0);assert.throws(()=>ctx.requirementFields_([field({stages:['unknown']})]));let d=ctx.saveRequirementForm({title:'test',year:'R8',fields:[field({stages:['implementation','results']})],batchIds:[]});assert.equal(ctx.getRequirementForm(d.id).fields[0].stages.join(','),'implementation,results');});

test('preview layout saves order and reversible removal without publishing, rejects stale or incomplete changes',()=>{
 const {ctx}=harness();const d=ctx.saveRequirementForm({title:'test',year:'R8',fields:[field(),field({id:'address',label:'住所'})],batchIds:[]});
 ctx.publishRequirementForm({id:d.id,revision:1,scope:'future'});
 const input={id:d.id,revision:1,order:['address','company'],disabled:['company']};
 assert.equal(ctx.saveRequirementPreviewLayout(input).revision,2);
 const saved=ctx.getRequirementForm(d.id);assert.equal(saved.fields[0].id,'address');assert.equal(saved.fields[1].enabled,false);assert.equal(saved.published.fields[0].id,'company');assert.equal(saved.published.fields[0].enabled,true);
 assert.throws(()=>ctx.saveRequirementPreviewLayout(input));
 assert.throws(()=>ctx.saveRequirementPreviewLayout({...input,revision:2,order:['company']}));
 ctx.saveRequirementPreviewLayout({...input,revision:2,disabled:[]});assert.equal(ctx.getRequirementForm(d.id).fields[1].enabled,true);
});

test('API-free basic workflow requires admin and completed materials and returns editable starting fields',()=>{
 const {ctx}=harness();ctx.materialBatch_=()=>({manifest:{state:'completed',grant:'',files:[{role:'guidelines'},{role:'sample',documentTitle:'組織図'},{role:'blank',documentTitle:'組織図'},{role:'sample',documentTitle:'削除済み',deletedAt:'now'}]}});
 const result=ctx.getBasicRequirementFields('batch');assert(result.fields.some(f=>f.id==='company'));assert.equal(result.fields.filter(f=>f.label==='組織図').length,1);assert(!result.fields.some(f=>f.label==='削除済み'));assert(result.message.includes('本文は解析していません'));
 ctx.materialBatch_=()=>({manifest:{state:'uploading'}});assert.throws(()=>ctx.getBasicRequirementFields('batch'));
 ctx.requireGrantAdmin_=()=>{throw Error('denied')};assert.throws(()=>ctx.getBasicRequirementFields('batch'),/denied/);
});

test('Excel submission accepts spreadsheets and rejects renamed Word documents',()=>{
 const {ctx}=harness(),f=field({type:'file_excel'}),blob=name=>({getName:()=>name,copyBlob(){return this},setContentType(){return this}});
 assert.equal(ctx.requirementFields_([f])[0].type,'file_excel');
 ctx.Utilities.unzip=()=>['[Content_Types].xml','xl/workbook.xml'].map(name=>({getName:()=>name}));
 assert.equal(ctx.requirementUploadExtension_(f,blob('test.xlsx'),[80,75,3,4]),'xlsx');
 assert.equal(ctx.requirementUploadExtension_(f,blob('test.xls'),[208,207,17,224,161,177,26,225]),'xls');
 ctx.Utilities.unzip=()=>['[Content_Types].xml','word/document.xml'].map(name=>({getName:()=>name}));
 assert.throws(()=>ctx.requirementUploadExtension_(f,blob('renamed.xlsx'),[80,75,3,4]));
 assert.throws(()=>ctx.requirementUploadExtension_(f,blob('test.doc'),[208,207,17,224,161,177,26,225]));
});

test('removed fields retain identity but cannot be enabled or staged',()=>{const {ctx}=harness();const f=ctx.requirementFields_([field({removed:true,enabled:true,stages:['application']})])[0];assert.equal(f.removed,true);assert.equal(f.enabled,false);assert.equal(f.stages.length,0);});



test('resubmission updates one response and folder, retains attachments, rejects stale writes and retries safely',()=>{
 const {ctx,props,files}=harness();let invite={grant:'schema:'+id,company:'会社',email:'qa@example.test',submissionFolderId:'per-company-destination'},folders=0,next=0;const ledger=[];
 const iter=items=>{let i=0;return {hasNext:()=>i<items.length,next:()=>items[i++]}};
 const folder={getId:()=> 'submission',getUrl:()=> 'https://drive.google.com/drive/folders/submission',isTrashed:()=>false,
 createFile(name,text){if(typeof name==='object'){text=name.bytes;name=name.name;}const file={id:'submission-file-'+(++next),name,text,trashed:false,getId(){return this.id},getName(){return this.name},getSize(){return this.text.length},isTrashed(){return this.trashed},setTrashed(v){this.trashed=v},setName(v){this.name=v},setContent(v){this.text=v},getBlob(){return {getDataAsString:()=>this.text}}};files.set(file.id,file);return file;},
 getFilesByName:name=>iter([...files.values()].filter(f=>!f.trashed&&f.name===name))};
 ctx.DriveApp.getFolderById=key=>{if(key!=='submission')assert.equal(key,'per-company-destination');return key==='submission'?folder:{createFolder(){folders++;return folder}}};props.GRANT_SUBMISSION_FOLDER_ID='destination';
 ctx.readGrantInvitation_=()=>({...invite});ctx.writeGrantInvitation_=(_,v)=>{invite=v};ctx.accumulateSubmittedCompany_=(_,r)=>ledger.push(r);
 const snapshot={revision:1,title:'助成金',fields:[field(),field({id:'doc',label:'書類',type:'file'}),field({id:'keep',label:'別紙',type:'file'})]};ctx.resolveRequirementSnapshot_=()=>snapshot;
 const blob=()=>({bytes:[37,80,68,70,45],name:'source.pdf',getName(){return this.name},getBytes(){return this.bytes},setName(v){this.name=v;return this},copyBlob(){return blob()}});
 const submit=(version,request,company,uploads={})=>ctx.submitRequirementApplication({inviteToken:'token',revision:1,submissionVersion:version,submissionRequestId:request,answersJson:JSON.stringify({company}),...uploads});
 const first=submit(0,'first','初回',{upload_doc:blob(),upload_keep:blob()});const jsonId=props['REQUIREMENT_RESPONSE_'+id],originalDoc=JSON.parse(files.get(jsonId).text).documents.doc.fileId;
 const second=submit(1,'second','更新',{upload_doc:blob()});assert.equal(first.receipt,second.receipt);assert.equal(folders,1);assert.equal(second.submissionVersion,2);assert.equal(props['REQUIREMENT_RESPONSE_'+id],jsonId);assert.equal(JSON.parse(files.get(jsonId).text).values.company,'更新');assert.equal(files.get(originalDoc).trashed,true);assert.equal([...files.values()].filter(f=>!f.trashed&&f.name==='書類.pdf').length,1);assert.equal([...files.values()].filter(f=>!f.trashed&&f.name==='別紙.pdf').length,1);assert.equal([...files.values()].filter(f=>!f.trashed&&f.name==='入力内容.json').length,1);assert.equal(ledger.length,0);
 assert.equal(submit(1,'second','重複').submissionVersion,2);assert.equal(ledger.length,0);assert.throws(()=>submit(1,'stale','古い画面'),/別の画面/);
 ctx.readApplicantInvitationPrefill_=()=>({company:'初期'});assert.equal(ctx.requirementApplicantValues_(invite).company,'更新');
 invite.answerDraftId='draft';files.set('draft',{getBlob:()=>({getDataAsString:()=>JSON.stringify({updatedAt:'2000-01-01',answers:{company:'古い下書き'}})})});assert.equal(ctx.requirementApplicantValues_(invite).company,'更新');
});

test('failed attachment replacement restores prior files',()=>{
 const {ctx,files}=harness();const old={getId:()=> 'old',isTrashed:()=>false,trashed:false,setTrashed(v){this.trashed=v}};files.set('old',old);const created={getId:()=> 'new',trashed:false,setTrashed(v){this.trashed=v},setName(){throw Error('rename failed')}};
 const folder={createFile:()=>created,getFilesByName:()=>({hasNext:()=>false})};assert.throws(()=>ctx.replaceGrantSubmissionFiles_(folder,[{key:'doc',name:'書類.pdf',blob:{setName(){return this}},previous:{fileId:'old'}}]),/rename failed/);assert.equal(old.trashed,false);assert.equal(created.trashed,true);
});



test('free guideline extraction uses only matching text and never calls paid AI',()=>{
 const {ctx}=harness();ctx.UrlFetchApp={fetch(){throw Error('network must not be called for pasted text')}};
 const result=ctx.analyzeGuidelineWithoutPaidAi({text:'申請書には企業名と住所を記入します。誓約書を提出してください。事業計画書は対象者のみ提出。説明の記載です。'});
 assert.equal(result.provider,'rules');assert.equal(result.paidAiUsed,false);assert(result.fields.some(f=>f.id==='company'));assert(result.fields.some(f=>f.label==='誓約書'));assert(result.fields.every(f=>f.required===false));assert(!result.fields.some(f=>f.id==='email'));assert.throws(()=>ctx.guidelineFieldsFromText_('短い'));
});
test('free PDF extraction contacts only Google and trashes temporary converted document',()=>{
 const {ctx}=harness();let trashed=false;ctx.ScriptApp={getOAuthToken:()=> 'token'};ctx.DriveApp.getFileById=()=>({setTrashed(v){trashed=v}});let requests=0;
 ctx.UrlFetchApp={fetch(url){assert(url.startsWith('https://www.googleapis.com/drive/'));requests++;return requests===1?{getResponseCode:()=>200,getContentText:()=>JSON.stringify({id:'temporary',mimeType:'application/vnd.google-apps.document'})}:{getResponseCode:()=>200,getContentText:()=> '募集要項には企業名と住所と誓約書の提出についての説明が記載されています。'};}};
 assert(ctx.guidelineDriveText_('pdf-id').includes('企業名'));assert.equal(requests,2);assert.equal(trashed,true);
 ctx.UrlFetchApp={fetch(){return {getResponseCode:()=>403}}};assert.throws(()=>ctx.guidelineDriveText_('pdf-id'),/貼り付け/);
});

test('free guideline rules classify application, results and shared documents from section context',()=>{
 const {ctx}=harness();const r=ctx.guidelineFieldsFromText_('申請に必要な書類\n企業名を記入します。\n申請書と誓約書を提出してください。\n実績報告に必要な書類\n企業名を記入します。\n実績報告書と誓約書を提出してください。\n実施状況を確認できる資料を提出してください。');
 assert.deepEqual(Array.from(r.fields.find(f=>f.id==='company').stages),['application','results']);assert.deepEqual(Array.from(r.fields.find(f=>f.id==='document_applicationForm').stages),['application']);assert.deepEqual(Array.from(r.fields.find(f=>f.id==='document_resultsReport').stages),['results']);assert(r.fields.find(f=>f.id==='document_pledge').stages.includes('results'));
});

test('reviewed FY2026 workation corporate profile returns exactly ten application documents in agreed order',()=>{
 const {ctx}=harness();const text='令和８年度\nワーケーション勤務\n導入奨励金\n１ 支給申請 提出書類一覧表\n申請書、事業所一覧、誓約書、雇用保険関係書類、労働条件通知書、就業規則、テレワークに関する規定、会社案内、履歴事項全部証明書、納税証明書\n個人事業主の開業届、住民票記載事項証明書、委任状、水道光熱費の領収書\n２ 実績報告 提出書類一覧表';
 const result=ctx.guidelineFieldsFromText_(text),application=result.fields.filter(f=>f.stages.includes('application')),reports=result.fields.filter(f=>f.stages.includes('results'));
 assert.equal(application.length,10);assert.deepEqual(Array.from(application,f=>f.id),['document_applicationForm','document_officeList','document_pledge','document_employmentInsurance','document_employmentContract','document_workRules','document_teleworkRules','document_companyGuide','document_registry','document_taxCertificate']);assert(application.every(f=>f.type==='file'));assert(!application.some(f=>/個人|委任状|水道|所在地確認/.test(f.label)));assert.equal(application[4].required,false);assert.equal(application[5].required,false);assert.equal(application[6].required,false);assert.equal(reports.length,7);assert(reports.some(f=>f.id==='document_resultsOfficeList'));assert(!reports.some(f=>f.id==='document_applicationForm'));assert(!result.fields.some(f=>f.id==='bankAccount'));
 const other=ctx.guidelineFieldsFromText_('別の助成金の募集要項です。申請書には企業名と住所を記載してください。説明を確認してください。');assert(other.fields.some(f=>f.id==='company'));assert(other.fields.filter(f=>f.type==='file').length<10);
});


test('inline preview authorizes administrators, preserves stage and never renders an invitation',()=>{
 const {ctx,setAdmin}=harness();let params;ctx.requirementPage_=input=>{params=input;return {getContent:()=>'<html>rendered preview</html>'}};
 const result=ctx.getRequirementInlinePreview({grant:'schema:'+id,stage:'results'});assert.equal(result.html,'<html>rendered preview</html>');assert.equal(params.stage,'results');assert.equal(params.preview,'1');assert(!params.invite);assert.throws(()=>ctx.getRequirementInlinePreview({grant:'schema:'+id,stage:'invalid'}));setAdmin(false);assert.throws(()=>ctx.getRequirementInlinePreview({grant:'schema:'+id,stage:'results'}),/admin/);
});

test('delivery settings reuse the same URL and preserve manual drafts while isolating stages',()=>{
 const {ctx,props,files,setAdmin}=harness(),crypto=require('node:crypto');
 const d=ctx.saveRequirementForm({title:'助成金',year:'R8',fields:[field(),field({id:'report',label:'実績',stages:['results']})],batchIds:[]});
 ctx.Utilities.getUuid=()=>crypto.randomUUID();ctx.Utilities.DigestAlgorithm={SHA_256:'sha256'};ctx.Utilities.computeDigest=(_alg,text)=>crypto.createHash('sha256').update(text).digest();ctx.Utilities.base64EncodeWebSafe=bytes=>Buffer.from(bytes).toString('base64url');
 const getFolder=ctx.DriveApp.getFolderById;ctx.DriveApp.getFolderById=id=>id==='destination'?{isTrashed:()=>false,createFile:()=>({setTrashed(){}})}:getFolder(id);
 ctx.grantInvitationKey_=token=>'INVITE_'+token;ctx.writeGrantInvitation_=(token,invite)=>props['INVITE_'+token]=JSON.stringify(invite);ctx.readGrantInvitation_=token=>JSON.parse(props['INVITE_'+token]);ctx.grantInvitationMessage_=(token,invite)=>({url:'https://script.google.com/macros/s/test/exec?grant='+invite.grant+'&invite='+token});ctx.readApplicantInvitationPrefill_=invite=>({...invite.prefill});ctx.getSubmissionStorageSettings=()=>({url:''});
 const input={id:d.id,revision:d.revision,stage:'application',company:'会社A',email:'first@example.test',folderUrl:'https://drive.google.com/drive/folders/destination'};
 const first=ctx.saveGuidelineDelivery(input);ctx.saveRequirementAnswerDraft({token:first.token,revision:1,answers:{company:'途中の会社名'}});const before=ctx.readGrantInvitation_(first.token),draftId=before.answerDraftId;
 const second=ctx.saveGuidelineDelivery({...input,email:'new@example.test'});const after=ctx.readGrantInvitation_(second.token);assert.equal(first.url,second.url);assert.equal(after.submissionFolderId,'destination');assert.equal(after.answerDraftId,draftId);assert.equal(ctx.requirementApplicantValues_(after).company,'途中の会社名');assert.equal(ctx.requirementApplicantValues_(after).email,'new@example.test');assert.equal(JSON.parse(files.get(after.requirementSnapshotId).text).fields.length,1);
 assert.equal(ctx.getGuidelineDelivery({id:d.id,stage:'application'}).url,first.url);const report=ctx.saveGuidelineDelivery({...input,stage:'results'});assert.notEqual(report.url,first.url);assert.equal(ctx.readGrantInvitation_(report.token).deliveryStage,'results');
 const adopted=ctx.saveGuidelineDelivery({...input,existingUrl:first.url});assert.equal(adopted.url,first.url);assert.throws(()=>ctx.saveGuidelineDelivery({...input,company:'別会社',existingUrl:first.url}),/一致/);assert.throws(()=>ctx.saveGuidelineDelivery({...input,folderUrl:'https://example.com/folder'}),/フォルダ/);
 setAdmin(false);assert.throws(()=>ctx.saveGuidelineDelivery(input),/admin/);assert.throws(()=>ctx.getGuidelineDelivery({id:d.id,stage:'application'}),/admin/);
});

test('draft file uploads survive reopening, replace safely, and submit without reattachment',()=>{
 const {ctx,props}=harness(),crypto=require('node:crypto'),files=new Map(),folders=new Map();let count=0,ledgerCalls=0;
 const blob=(name='source.pdf',bytes=[37,80,68,70,45,1])=>({name,bytes,getName(){return this.name},getBytes(){return this.bytes},setName(v){this.name=v;return this},copyBlob(){return blob(this.name,[...this.bytes])}});
 const iter=a=>{let i=0;return {hasNext:()=>i<a.length,next:()=>a[i++]}};
 function folder(id){const f={id,trashed:false,getId(){return id},getUrl:()=> 'https://drive.google.com/drive/folders/'+id,isTrashed(){return this.trashed},setTrashed(v){this.trashed=v},createFolder(){return folder('folder'+(++count))},getFilesByName:name=>iter([...files.values()].filter(x=>x.parent===id&&x.name===name&&!x.isTrashed())),createFile(name,text){const isBlob=typeof name==='object';if(isBlob){text=[...name.getBytes()];name=name.getName()}const file={id:'file'+(++count),name,text,isBlob,parent:id,trashed:false,getId(){return this.id},getName(){return this.name},getSize(){return this.isBlob?this.text.length:Buffer.byteLength(this.text)},getBlob(){if(this.isBlob)return blob(this.name,[...this.text]);return {getDataAsString:()=>this.text}},setContent(v){this.text=v;this.isBlob=false;},setName(v){this.name=v;return this},isTrashed(){return this.trashed||folders.get(this.parent).trashed},setTrashed(v){this.trashed=v}};files.set(file.id,file);return file;}};folders.set(id,f);return f;}
 const root=folder('root'),destination=folder('destination');ctx.requirementStore_=()=>root;ctx.DriveApp={getFileById:id=>{if(!files.has(id))throw Error('missing file');return files.get(id)},getFolderById:id=>folders.get(id)};ctx.Utilities.getUuid=()=>crypto.randomUUID();
 let invite={grant:'schema:'+id,company:'会社A',email:'a@example.test',submissionFolderId:'destination',prefill:{company:'初期会社'}};
 ctx.readGrantInvitation_=token=>{if(token!=='valid')throw Error('invalid token');return JSON.parse(JSON.stringify(invite))};const write=(_,value)=>invite=JSON.parse(JSON.stringify(value));ctx.writeGrantInvitation_=write;ctx.readApplicantInvitationPrefill_=i=>({...i.prefill});ctx.resolveRequirementSnapshot_=()=>({revision:1,title:'助成金',fields:[field(),field({id:'doc',label:'提出書類',type:'file'})]});ctx.accumulateSubmittedCompany_=()=>ledgerCalls++;
 const form={inviteToken:'valid',revision:1,submissionVersion:0,answersJson:JSON.stringify({company:'入力途中'}),upload_doc:blob('uploaded.pdf')};
 const saved=ctx.saveRequirementFormDraft(form),firstDraftId=invite.answerDraftId,firstFile=JSON.parse(files.get(firstDraftId).text).documents.doc.fileId;assert.equal(saved.savedDocuments.doc.name,'uploaded.pdf');assert.equal(ledgerCalls,0);assert(!invite.receipt);
 const reopened=ctx.getRequirementApplicantState('valid');assert.equal(reopened.values.company,'入力途中');assert(reopened.savedFiles.includes('doc'));assert.equal(reopened.savedDocuments.doc.name,'uploaded.pdf');assert(!('fileId'in reopened.savedDocuments.doc));assert(!('url'in reopened.savedDocuments.doc));
 ctx.saveRequirementAnswerDraft({token:'valid',revision:1,answers:{company:'文字だけ再保存'}});assert.equal(ctx.getRequirementApplicantState('valid').savedDocuments.doc.name,'uploaded.pdf');
 assert.throws(()=>ctx.saveRequirementFormDraft({...form,upload_doc:blob('bad.pdf',[0,1,2])}));assert.equal(ctx.getRequirementApplicantState('valid').savedDocuments.doc.name,'uploaded.pdf');
 ctx.writeGrantInvitation_=()=>{throw Error('write failed')};assert.throws(()=>ctx.saveRequirementFormDraft({...form,upload_doc:blob('failed.pdf')}),/write failed/);ctx.writeGrantInvitation_=write;assert.equal(ctx.getRequirementApplicantState('valid').savedDocuments.doc.name,'uploaded.pdf');assert.equal(files.get(firstFile).isTrashed(),false);
 ctx.saveRequirementFormDraft({...form,upload_doc:blob('replacement.pdf')});assert.equal(files.get(firstFile).isTrashed(),true);assert.equal(invite.answerDraftId,firstDraftId);const draftFolder=invite.answerDraftFolderId;
 const removed=ctx.saveRequirementFormDraft({...form,upload_doc:null,removedDocumentsJson:'["doc"]'});assert.equal(removed.savedFiles.length,0);assert.equal(ctx.getRequirementApplicantState('valid').savedDocuments.doc,undefined);
 assert.throws(()=>ctx.submitRequirementApplication({...form,upload_doc:null,submissionRequestId:'missing-file'}),/添付/);
 ctx.saveRequirementFormDraft({...form,upload_doc:blob('replacement.pdf')});
 const submission=ctx.submitRequirementApplication({...form,submissionRequestId:'final',upload_doc:null});assert.equal(ledgerCalls,0);const record=JSON.parse(files.get(props['REQUIREMENT_RESPONSE_'+submission.receipt]).text);assert.equal(files.get(record.documents.doc.fileId).getName(),'提出書類.pdf');assert.notEqual(files.get(record.documents.doc.fileId).parent,draftFolder);assert.equal(folders.get(draftFolder).isTrashed(),true);assert.equal(ctx.getRequirementApplicantState('valid').savedDocuments.doc.draft,false);
 const submittedFile=record.documents.doc.fileId;
 ctx.saveRequirementFormDraft({...form,submissionVersion:1,upload_doc:null,removedDocumentsJson:'["doc"]'});
 assert.equal(files.get(submittedFile).isTrashed(),false);assert.equal(ctx.getRequirementApplicantState('valid').savedDocuments.doc,undefined);
 ctx.resolveRequirementSnapshot_=()=>({revision:1,title:'助成金',fields:[field(),field({id:'doc',label:'提出書類',type:'file',required:false})]});
 const deleted=ctx.submitRequirementApplication({...form,submissionVersion:1,submissionRequestId:'delete-final',upload_doc:null});
 assert.equal(deleted.savedFiles.length,0);assert.equal(files.get(submittedFile).isTrashed(),true);
 
 assert.throws(()=>ctx.saveRequirementFormDraft({...form,inviteToken:'invalid'}),/invalid/);
});


test('deleting a saved definition hides it without invalidating existing applicant snapshots or drafts',()=>{
 const {ctx,files,setAdmin}=harness();const d=ctx.saveRequirementForm({title:'不要な項目',year:'R8',fields:[field()],batchIds:[]});ctx.publishRequirementForm({id:d.id,revision:d.revision,scope:'future'});
 const original=ctx.getRequirementForm(d.id),snapshot=JSON.stringify(original.published);files.set('snapshot',{name:'invite-snapshot.json',getName:()=> 'invite-snapshot.json',getBlob:()=>({getDataAsString:()=>snapshot})});
 let invite={grant:'schema:'+d.id,requirementBaseId:'snapshot',company:'会社A',email:'a@example.test'};ctx.readGrantInvitation_=()=>({...invite});ctx.writeGrantInvitation_=(_,v)=>invite=v;ctx.readApplicantInvitationPrefill_=()=>({company:'会社A'});
 assert.throws(()=>ctx.deleteRequirementForm({id:d.id,revision:0}),/更新/);assert.equal(ctx.listRequirementForms().length,1);
 assert.equal(ctx.deleteRequirementForm({id:d.id,revision:d.revision}),true);assert.equal(ctx.listRequirementForms().length,0);assert.equal(ctx.deleteRequirementForm({id:d.id,revision:d.revision}),true);assert(ctx.requirementRead_(d.id).deletedAt);
 assert.equal(ctx.resolveRequirementSnapshot_(invite).title,'不要な項目');ctx.saveRequirementAnswerDraft({token:'valid',revision:1,answers:{company:'保存済みの会社'}});assert.equal(ctx.getRequirementApplicantState('valid').values.company,'保存済みの会社');
 assert.throws(()=>ctx.getRequirementForm(d.id),/削除/);assert.throws(()=>ctx.saveRequirementForm(d),/削除/);assert.throws(()=>ctx.publishRequirementForm({id:d.id,revision:d.revision,scope:'future'}),/削除/);assert.throws(()=>ctx.createRequirementInvitation_({grant:'schema:'+d.id}),/削除/);
 setAdmin(false);assert.throws(()=>ctx.deleteRequirementForm({id:d.id,revision:1}),/admin/);
});
test('blank template candidates merge repeated labels across files and preserve attachments and admin choices',()=>{
 const {ctx,setAdmin}=harness();
 const a=ctx.templateCandidatesFromSegments_([{text:'会社名：記入済みの名前',location:'段落1'},{text:'電話番号',location:'段落2'}],'申請.docx',['application']);
 const b=ctx.templateCandidatesFromSegments_([{text:'企業名',location:'申請!B2'},{text:'メールアドレス',location:'申請!C3'}],'実績.xlsx',['results']);
 assert.equal(a.length,2);assert(!JSON.stringify(a).includes('記入済みの名前'));
 const merged=ctx.mergeBlankTemplateCandidates({fields:[field({required:false}),field({id:'doc',type:'file',label:'申請書'})],candidates:[...a,...b]}).fields;
 assert.equal(merged.length,4);assert.equal(merged[0].required,false);assert.equal(merged[0].stages.length,2);assert.equal(merged[1].type,'file');
 setAdmin(false);assert.throws(()=>ctx.analyzeBlankTemplateMaterial({}));assert.throws(()=>ctx.mergeBlankTemplateCandidates({fields:[],candidates:[]}));
});
test('Open XML reader extracts Word paragraphs and Excel shared and inline cells',()=>{
 const {ctx}=harness();
 const node=(name,text='',children=[],attrs={})=>({getName:()=>name,getText:()=>text,getChildren:()=>children,getAttribute:k=>k in attrs?{getValue:()=>attrs[k]}:null,getAttributes:()=>Object.entries(attrs).map(([k,v])=>({getName:()=>k,getValue:()=>v}))});
 const trees={doc:node('document','',[node('p','',[node('r','',[node('t','会社名')])]),node('p','',[node('t','電話番号')])]),shared:node('sst','',[node('si','',[node('t','企業名')])]),rels:node('Relationships','',[node('Relationship','',[],{Id:'rId1',Target:'worksheets/sheet1.xml'})]),book:node('workbook','',[node('sheets','',[node('sheet','',[],{name:'様式',id:'rId1'})])]),sheet:node('worksheet','',[node('c','',[node('v','0')],{t:'s',r:'B2'}),node('c','',[node('is','',[node('t','メールアドレス')])],{t:'inlineStr',r:'D3'})])};
 ctx.XmlService={parse:key=>({getRootElement:()=>trees[key]})};
 const blob={copyBlob(){return this},setContentType(){return this}};
 function zip(entries){ctx.Utilities.unzip=()=>Object.entries(entries).map(([name,key])=>({getName:()=>name,getBytes:()=>[1],getDataAsString:()=>key}));}
 zip({'[Content_Types].xml':'','word/document.xml':'doc'});
 assert.equal(ctx.templateOfficeSegments_(blob,'空欄.docx')[0].text,'会社名');
 zip({'[Content_Types].xml':'','xl/sharedStrings.xml':'shared','xl/_rels/workbook.xml.rels':'rels','xl/workbook.xml':'book','xl/worksheets/sheet1.xml':'sheet'});
 const cells=ctx.templateOfficeSegments_(blob,'様式.xlsx');assert.equal(cells[0].location,'様式!B2');assert.equal(cells[1].text,'メールアドレス');
 assert.throws(()=>ctx.templateOfficeSegments_(blob,'old.xls'));
});
test('answer workbook uses two rows, preserves identity and updates raw values in the selected folder',()=>{
 const {ctx}=harness();vm.runInContext(source,ctx);
 let created=0,moved=0,rows=[],columns=1;
 const sheet={getLastRow:()=>rows.length,getMaxColumns:()=>columns,insertColumnsAfter:(start,n)=>columns+=n,clearContents:()=>rows=[],getRange:()=>({setNumberFormat(){return this},setValues:data=>rows=data}),setFrozenRows:n=>assert.equal(n,1)};
 const book={getId:()=> 'answers-book',getUrl:()=> 'https://docs.google.com/spreadsheets/d/answers-book/edit',getSheets:()=>[sheet]};
 ctx.SpreadsheetApp={create:()=>{created++;return book},openById:id=>{assert.equal(id,'answers-book');return book}};
 ctx.DriveApp.getFileById=id=>({isTrashed:()=>false,moveTo:parent=>{assert.equal(parent.id,'destination');moved++}});
 const invite={company:'会社A'},snapshot={title:'申請',fields:[field(),field({id:'phone',label:'電話番号'}),field({id:'doc',type:'file'})]},parent={id:'destination'};
 ctx.ensureRequirementSpreadsheet_(invite,snapshot,parent);assert.equal(created,1);assert.equal(invite.answerSpreadsheetId,'answers-book');assert.equal(rows[0].join(','),'会社名,電話番号');assert.equal(rows[1].join(','),',');
 ctx.ensureRequirementSpreadsheet_(invite,snapshot,parent,{company:'=IMPORTXML("url")',phone:'09001234567'});
 assert.equal(created,1);assert.equal(rows[1][0],"'=IMPORTXML(\"url\")");assert.equal(rows[1][1],'09001234567');
 ctx.ensureRequirementSpreadsheet_(invite,snapshot,parent);assert.equal(rows[1][1],'09001234567');
 ctx.ensureRequirementSpreadsheet_(invite,snapshot,parent,{company:'更新会社',phone:''});assert.equal(rows[1][0],'更新会社');assert.equal(rows[1][1],'');assert.equal(moved,4);
});
test('document conditions require available questions and valid answers in the same stage',()=>{
 const {ctx}=harness(),question=field({id:'available',type:'select',options:['はい','いいえ','対象外'],stages:['application']});
 const doc=field({id:'notice',type:'file',stages:['application'],condition:{field:'available',equals:'はい'}});
 const alternative={...doc,id:'contract',condition:{field:'available',equals:'いいえ'}};
 assert.equal(ctx.requirementFields_([question,doc,alternative]).length,3);
 for(const changed of [{...question,enabled:false},{...question,stages:['results']},{...question,type:'file',options:[]}])assert.throws(()=>ctx.requirementFields_([changed,doc]));
 assert.throws(()=>ctx.requirementFields_([question,{...doc,condition:{field:'available',equals:'不明'}}]));
});
test('alternative documents become one required document selector and normalize idempotently',()=>{
 const {ctx}=harness();const main=field({id:'notice',label:'確認通知書（2人目）',type:'file',stages:['application'],required:true,allowNotApplicable:true}),alt=field({id:'contract',label:'労働契約書（2人目）',type:'file',stages:['application'],required:false,alternativeTo:'notice'});
 const fields=ctx.requirementFields_([field(),main,alt]),choice=fields.find(f=>f.documentChoiceFor);
 assert.equal(choice.documentChoiceFor,'notice');assert.equal(choice.options.join(','),'確認通知書（2人目）,労働契約書（2人目）,対象外');
 assert.equal(fields.find(f=>f.id==='contract').required,true);assert.equal(fields.find(f=>f.id==='notice').condition.field,choice.id);
 assert.equal(JSON.stringify(ctx.requirementFields_(fields)),JSON.stringify(fields));
 assert.throws(()=>ctx.requirementAnswers_(fields,{company:'会社A'}));
 assert.equal(ctx.requirementAnswers_(fields,{company:'会社A',[choice.id]:'対象外'})[choice.id],'対象外');
 assert.throws(()=>ctx.requirementAnswers_(fields,{company:'会社A',[choice.id]:'不正な回答'}));
 assert.throws(()=>ctx.requirementFields_([main,{...alt,alternativeTo:'missing'}]));
 assert.throws(()=>ctx.requirementFields_([main,{...alt,stages:['results']}]));
 assert.throws(()=>ctx.requirementFields_([{...main,alternativeTo:'contract'},alt]));
});
test('old generated yes/no questions migrate into document choices without losing document IDs',()=>{
 const {ctx}=harness(),q=field({id:'question_old',label:'提出できますか？',type:'select',source:'手動追加',options:['はい','いいえ','対象外']});
 const main=field({id:'notice',type:'file',label:'確認通知書',condition:{field:q.id,equals:'はい'}}),alt=field({id:'contract',type:'file',label:'代替書類',condition:{field:q.id,equals:'いいえ'}});
 const fields=ctx.requirementFields_([q,main,alt]);assert(!fields.some(f=>f.id===q.id));assert(fields.some(f=>f.id==='notice'));assert(fields.some(f=>f.id==='contract'));assert(fields.some(f=>f.documentChoiceFor==='notice'));
});
test('server requires the selected original or replacement document and ignores the unselected upload',()=>{
 const {ctx}=harness(),fields=ctx.requirementFields_([field(),field({id:'notice',label:'確認通知書',type:'file'}),field({id:'contract',label:'代替書類',type:'file',alternativeTo:'notice'})]),choice=fields.find(f=>f.documentChoiceFor);
 const invite={company:'会社A',email:'a@example.test',grant:'schema:'+id};ctx.readGrantInvitation_=()=>({...invite});ctx.resolveRequirementSnapshot_=()=>({revision:1,title:'申請',fields});ctx.submittedRequirementRecord_=()=>null;ctx.requirementAvailableDocuments_=()=>({});
 for(const label of ['確認通知書','代替書類'])assert.throws(()=>ctx.submitRequirementApplication({inviteToken:'valid',revision:1,submissionVersion:0,answersJson:JSON.stringify({company:'会社A',[choice.id]:label})}),new RegExp(label+'を添付してください'));
});
test('office lists validate complete rows, integer workers and conditionally required presence',()=>{
 const {ctx}=harness(),f=field({id:'offices',label:'都内事業所',type:'office_list',officeMaxRows:20});
 const rows=[{name:'東京支店',address:'東京都江東区',workers:'0'},{name:'営業所',address:'東京都中央区',workers:'12'}];
 const fields=ctx.requirementFields_([f]);assert.equal(fields[0].type,'office_list');
 const saved=JSON.parse(ctx.requirementAnswers_(fields,{offices:JSON.stringify(rows)}).offices);assert.equal(saved[0].workers,0);assert.equal(saved[1].workers,12);
 for(const value of ['[]','{}',JSON.stringify([{name:'',address:'住所',workers:1}]),JSON.stringify([{name:'支店',address:'住所',workers:-1}]),JSON.stringify([{name:'支店',address:'住所',workers:1.5}])])assert.throws(()=>ctx.requirementAnswers_(fields,{offices:value}));
 assert.throws(()=>ctx.validateOfficeList_(JSON.stringify(rows),{...f,officeMaxRows:1}));
 const condition=ctx.requirementFields_([field({id:'exists',type:'select',options:['ある','ない']}),{...f,condition:{field:'exists',equals:'ある'}}]);
 assert.equal(ctx.requirementAnswers_(condition,{exists:'ない'}).offices,undefined);
});
test('head-office worker counts include male and female values and require matching totals',()=>{
 const {ctx}=harness(),fields=ctx.requirementFields_([field({id:'workers',label:'登記上の本店の労働者数',type:'number',source:'事業所一覧セット'})]);
 assert.equal(fields.length,3);const male=fields.find(f=>f.genderRole==='male'),female=fields.find(f=>f.genderRole==='female');
 const raw={workers:'5',[male.id]:'3',[female.id]:'2'};assert.equal(ctx.requirementAnswers_(fields,raw)[male.id],'3');
 assert.throws(()=>ctx.requirementAnswers_(fields,{...raw,[female.id]:'1'}),/合計/);
 assert.throws(()=>ctx.requirementAnswers_(fields,{...raw,[male.id]:'-1'}),/整数/);
 assert.equal(ctx.requirementFields_(fields).length,3);
});
test('saved applicant email overrides invitation defaults on reopen and keeps empty drafts',()=>{
 const {ctx}=harness();ctx.readApplicantInvitationPrefill_=()=>({email:'prefill@example.test'});ctx.submittedRequirementRecord_=()=>({values:{email:'submitted@example.test'}});
 ctx.currentRequirementDraft_=()=>null;assert.equal(ctx.requirementApplicantValues_({email:'invited@example.test'}).email,'submitted@example.test');
 ctx.currentRequirementDraft_=()=>({answers:{email:'draft@example.test'}});assert.equal(ctx.requirementApplicantValues_({email:'invited@example.test'}).email,'draft@example.test');
 ctx.currentRequirementDraft_=()=>({answers:{email:''}});assert.equal(ctx.requirementApplicantValues_({email:'invited@example.test'}).email,'');
 ctx.currentRequirementDraft_=()=>null;ctx.submittedRequirementRecord_=()=>null;assert.equal(ctx.requirementApplicantValues_({email:'invited@example.test'}).email,'invited@example.test');
});
test('saving alternatives preserves manually selected document order across saves',()=>{
 const {ctx}=harness(),main=field({id:'notice',label:'確認通知書1人目',type:'file'}),second=field({id:'notice2',label:'確認通知書2人目',type:'file'}),alt=field({id:'contract',label:'労働契約書',type:'file',alternativeTo:'notice'});
 let definition=ctx.saveRequirementForm({title:'助成金',year:'R8',fields:[main,second,alt],batchIds:[]});
 const order=d=>d.fields.filter(f=>!f.documentChoiceFor).map(f=>f.id).join(',');
 assert.equal(order(definition),'notice,notice2,contract');
 definition=ctx.saveRequirementForm(definition);assert.equal(order(definition),'notice,notice2,contract');
 assert.equal(definition.fields.find(f=>f.id==='contract').alternativeTo,'notice');
});
test('employee lists validate names and positions while permitting empty optional lists',()=>{
 const {ctx}=harness(),f=field({id:'employees',label:'従業員情報',type:'employee_list',required:false}),fields=ctx.requirementFields_([f]);
 const rows=[{name:'山田 太郎',position:'部長'},{name:'佐藤 花子',position:'役職なし'}],value=ctx.requirementAnswers_(fields,{employees:JSON.stringify(rows)}).employees;assert.equal(JSON.parse(value)[1].position,'役職なし');
 assert.equal(ctx.requirementAnswers_(fields,{}).employees,'[]');
 assert.throws(()=>ctx.requirementAnswers_(ctx.requirementFields_([{...f,required:true}]),{}));
 for(const v of ['{}','bad',JSON.stringify([{name:'',position:'部長'}]),JSON.stringify([{name:'従業員',position:'a'.repeat(101)}])])assert.throws(()=>ctx.requirementAnswers_(fields,{employees:v}));
});
