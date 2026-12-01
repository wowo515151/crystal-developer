import { compositionDescriptorDefinition, compositionDescriptorNames, compositionDescriptorProfileSHA256, compositionDescriptorValues,
  createCompositionDescriptorProfile, prepareCompositionDescriptors, type CompositionDescriptorProfile } from '../../packages/models/src/composition-descriptors.ts';
type Observe = (name: string, work: () => void | Promise<void>) => Promise<void>;
type Hash = (text: string) => Promise<string>;
function assert(value: unknown): asserts value { if (!value) throw new Error('Composition descriptor fixture assertion failed'); }
function rejected(work: () => unknown): void { let caught = false; try { work(); } catch { caught = true; } assert(caught); }
async function rejectedAsync(work: () => Promise<unknown>): Promise<void> { let caught = false; try { await work(); } catch { caught = true; } assert(caught); }
function close(a: number, b: number): void { assert(Number.isFinite(a) && Math.abs(a-b) <= 2e-13 * Math.max(1,Math.abs(b))); }
function closeVector(a: readonly number[], b: readonly number[]): void { assert(a.length === b.length); a.forEach((v,i) => close(v,b[i])); }
export function descriptorComposition(...pairs: readonly (readonly [string, string])[]) { return { basis: 'atom-count-ratio', basisStatus: 'exact', elements: pairs.map(([element,amount]) => ({ element, amount })) }; }
export async function runCompositionDescriptorChecks(hash: Hash, elementText: string, test: Observe) {
  const profile = await createCompositionDescriptorProfile(elementText,hash);
  const values = (raw: unknown) => compositionDescriptorValues(profile,prepareCompositionDescriptors(profile,raw));
  const water = descriptorComposition(['H','2'],['O','1']);
  await test('Atomic number profile binds all 118 accepted symbols and fixed feature order', () => {
    assert(profile.sha256 === compositionDescriptorProfileSHA256 && compositionDescriptorNames.length === 13);
    assert(compositionDescriptorDefinition.features.every(f => f.unit === '1'));
    const elements = (JSON.parse(elementText) as { enum: string[] }).enum;
    assert(elements.length === 118 && new Set(elements).size === 118);
    for (const [e,z] of [['H',1],['He',2],['C',6],['O',8],['Fe',26],['Og',118]] as const) assert(values(descriptorComposition([e,'1']))[7] === z);
  });
  await test('Water binary descriptors match independent analytic formulas', () => closeVector(values(water), [2,Math.sqrt(5)/3,9**(1/3)/3,33**(1/5)/3,129**(1/7)/3,1025**.1/3,Math.log(3)-2*Math.log(2)/3,10/3,7*Math.sqrt(2)/3,1,8,7,1/3]));
  await test('Equal binary and ternary descriptors match analytic formulas', () => {
    closeVector(values(descriptorComposition(['Na','1'],['Cl','1'])),[2,...[2,3,5,7,10].map(p=>2**(1/p-1)),Math.log(2),14,3,11,17,6,0]);
    closeVector(values(descriptorComposition(['H','1'],['C','1'],['O','1'])),[3,...[2,3,5,7,10].map(p=>3**(1/p-1)),Math.log(3),5,Math.sqrt(26/3),1,8,7,1/3]);
  });
  await test('Unequal ternary population variance and entropy are fraction weighted', () => closeVector(values(descriptorComposition(['H','2'],['C','1'],['O','1'])).slice(6),[1.5*Math.log(2),4,Math.sqrt(9.5),1,8,7,.25]));
  await test('Pure element features distinguish absent oxygen from a missing value', () => {
    closeVector(values(descriptorComposition(['Og','1'])),[1,1,1,1,1,1,0,118,0,118,118,0,0]); assert(values(descriptorComposition(['O','1']))[12] === 1);
  });
  await test('Maximum 118 element profile remains bounded and analytic', () => {
    const elements = (JSON.parse(elementText) as { enum: string[] }).enum;
    const actual = values(descriptorComposition(...elements.map(e=>[e,'1'] as const)));
    assert(actual[0] === 118); closeVector(actual.slice(6),[Math.log(118),59.5,Math.sqrt((118**2-1)/12),1,118,117,1/118]);
  });
  await test('Element order and proportional rational formulas produce identical vectors', () => {
    const expected = values(water);
    for (const other of [descriptorComposition(['O','2'],['H','4']),descriptorComposition(['O','1/4'],['H','1/2'])]) assert(JSON.stringify(values(other)) === JSON.stringify(expected));
  });
  await test('Exact rational normalization precedes nearest even binary64 conversion', () => {
    assert(values(descriptorComposition(['H','9007199254740993'],['O','1']))[12] === 1.1102230246251563e-16);
    assert(values(descriptorComposition(['H','9007199254740991'],['O','9007199254740993']))[12] === .5);
    assert(values(descriptorComposition(['H','9007199254740989'],['O','9007199254740995']))[12] === .5000000000000002);
    const actual = values(descriptorComposition(['H','9'.repeat(40)],['O','1/'+'9'.repeat(40)]));
    assert(actual[0] === 2 && actual[12] > 0 && actual.every(Number.isFinite));
  });
  await test('Unknown duplicate empty and excessive elements reject', () => {
    for (const raw of [descriptorComposition(),descriptorComposition(['Xx','1']),descriptorComposition(['H','1'],['H','2']),descriptorComposition(...Array.from({length:119},()=>['H','1'] as const))]) rejected(()=>values(raw));
  });
  await test('Zero negative non rational unresolved and excessive amounts reject', () => {
    for (const amount of ['0','-1','1.0','01','1/0','1/01','1e3','x','9'.repeat(41)]) rejected(()=>values(descriptorComposition(['H',amount])));
    for (const amount of [Infinity,NaN,1,true,undefined,1n]) rejected(()=>values({ ...water,elements:[{element:'H',amount}] }));
  });
  await test('Unresolved basis guest features geometry and prototype claims reject', () => {
    for (const changed of [{basis:'formula-unit'},{basisStatus:'unknown'},{basisStatus:'approximate'},{features:[0]},{prototypeId:'known'},{geometry:{volume:1}}]) rejected(()=>values({...water,...changed}));
  });
  await test('JSON accessors cycles symbols sparse arrays and input excess reject safely', () => {
    let calls=0; const accessor={...water}; Object.defineProperty(accessor,'elements',{enumerable:true,get(){calls++;return [];}}); rejected(()=>values(accessor)); assert(calls===0);
    rejected(()=>values({...water,[Symbol('fixture')]:1})); rejected(()=>values({...water,elements:new Array(2)}));
    const cycle:Record<string,unknown>={...water};cycle.elements=cycle; rejected(()=>values(cycle));
    rejected(()=>values({...water,basis:'x'.repeat(32769)}));
  });
  await test('Element source tampering and wrong profile hash fail before issuance', async () => {
    const gitLF=elementText.replaceAll('\r\n','\n'), checkoutCRLF=gitLF.replaceAll('\n','\r\n');
    assert((await createCompositionDescriptorProfile(gitLF,hash)).sha256===(await createCompositionDescriptorProfile(checkoutCRLF,hash)).sha256);
    await rejectedAsync(()=>createCompositionDescriptorProfile(gitLF.replace('\n','\r\n'),hash));
    await rejectedAsync(()=>createCompositionDescriptorProfile(elementText+' ',hash));
    await rejectedAsync(()=>createCompositionDescriptorProfile(elementText.replace('"Og"','"XX"'),hash));
    let count=0; await rejectedAsync(()=>createCompositionDescriptorProfile(elementText,async text=>++count===1?hash(text):'0'.repeat(64)));
  });
  await test('Copied profile and vector tokens cannot authorize feature access', async () => {
    rejected(()=>prepareCompositionDescriptors({...profile},water));
    const vector=prepareCompositionDescriptors(profile,water), other=await createCompositionDescriptorProfile(elementText,hash);
    rejected(()=>compositionDescriptorValues(other,vector)); rejected(()=>compositionDescriptorValues(profile,{...vector}));
    assert(vector.scientificAdmission===false && vector.geometry==='not_used' && vector.units==='all-dimensionless');
  });
  await test('Native features preserve input and expose immutable values only', () => {
    const before=JSON.stringify(water), vector=prepareCompositionDescriptors(profile,water), actual=compositionDescriptorValues(profile,vector);
    assert(JSON.stringify(water)===before && Object.isFrozen(vector) && Object.isFrozen(actual) && Object.isFrozen(profile));
    rejected(()=>Object.defineProperty(actual,'0',{value:100})); assert(actual[0]===2);
  });
}
export async function runCompositionDescriptorParityChecks(raw: unknown, profile: CompositionDescriptorProfile, test: Observe) {
  assert(raw!==null && typeof raw==='object'); const data=raw as {profileSHA256:unknown;featureNames:unknown;cases:unknown};
  await test('Python and native closed descriptor profile hashes and feature order agree', () => { assert(data.profileSHA256===profile.sha256 && JSON.stringify(data.featureNames)===JSON.stringify(compositionDescriptorNames)); });
  assert(Array.isArray(data.cases) && data.cases.length===9);
  await test('Nine synthetic analytic and extreme fixtures agree across Python and native arithmetic', () => {
    for (const item of data.cases as {composition:unknown;values:number[]}[]) { assert(Array.isArray(item.values)&&item.values.length===13&&item.values.every(Number.isFinite)); closeVector(compositionDescriptorValues(profile,prepareCompositionDescriptors(profile,item.composition)),item.values); }
  });
  await test('Cross language oxygen fraction beyond binary64 integer precision agrees exactly', () => {
    const item=(data.cases as {composition:unknown;values:number[]}[])[7]; assert(compositionDescriptorValues(profile,prepareCompositionDescriptors(profile,item.composition))[12]===item.values[12]);
  });
}
