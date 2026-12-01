import { ImportError,parseJSON } from '../../packages/imports/src/json.ts';
type Observe=(name:string,work:()=>void|Promise<void>)=>Promise<void>;
function assert(value:unknown):asserts value {if(!value)throw Object.assign(new Error(),{code:'JSON_NUMBER_FIXTURE_ASSERTION'});}
function rejected(text:string,field?:string){let caught=false;try{parseJSON(text);}catch(error){caught=true;if(field)assert(error instanceof ImportError&&error.code==='VALIDATION_FAILED'&&error.field===field);}assert(caught);}
export async function runImportJsonNumberChecks(test:Observe){
  await test('Positive and negative nonzero mantissas cannot underflow into JSON zero',()=>{for(const text of ['1e-999','-1e-999','0.1e-999','-0.00001E-999','123456789e-999','-2e-324'])rejected(text,'json.numberUnderflow');});
  await test('Zero mantissas remain zero regardless of nonzero exponent digits',()=>{for(const text of ['0e-999','0.000e999','-0.000e999','-0e-999','0E+123456789'])assert(Object.is(parseJSON(text),JSON.parse(text)));});
  await test('Representable positive and negative subnormals retain native numeric semantics',()=>{for(const text of ['5e-324','-5e-324','3e-324','-3e-324','1e-323','2.2250738585072014e-308'])assert(Object.is(parseJSON(text),JSON.parse(text)));});
  await test('Quoted strings escaped content and keys are never numeric tokens',()=>{const r=parseJSON('{"1e-999":"-1e-999","x":"escaped \\" 1e-999"}') as Record<string,string>;assert(r['1e-999']==='-1e-999'&&r.x.includes('1e-999'));});
  await test('Boolean null and ordinary numeric literals preserve parser semantics',()=>{const text='[true,false,null,0,-0,0.0,1e0,-2.5,0.25e+1]';assert(JSON.stringify(parseJSON(text))===JSON.stringify(JSON.parse(text)));});
  await test('Malformed numeric spellings still fail the JSON parser rather than numeric admission',()=>{for(const text of ['01e-999','-01e-999','1.e-999','.1e-999','+1e-999','1e-','1e-999x','0x0','NaN','Infinity','-Infinity'])rejected(text,'json');});
  await test('Nested numeric underflow is rejected without changing neighboring strings',()=>{rejected('{"x":[1,{"y":-1e-999}],"label":"0e-999"}','json.numberUnderflow');rejected('[0,1e-999]','json.numberUnderflow');});
  await test('Long decimal mantissas and exponents have bounded linear token scans',()=>{rejected('0.'+'0'.repeat(12000)+'1','json.numberUnderflow');assert(parseJSON('0e-'+'9'.repeat(12000))===0);});
  await test('Overflow remains a nonfinite wire rejection and signed exact zero survives',()=>{rejected('1e999');rejected('-1e999');assert(Object.is(parseJSON('-0'),-0)&&Object.is(parseJSON('-0.000e999'),-0));});
  await test('Duplicate key and source size guards remain enforced',()=>{rejected('{"x":0,"x":1}','json.duplicateKey');let caught=false;try{parseJSON(' '.repeat(2097153));}catch(error){caught=error instanceof ImportError&&error.code==='RESOURCE_LIMIT';}assert(caught);});
}
