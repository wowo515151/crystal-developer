import type { RuntimeBudget, RuntimeResult } from '../../packages/runner/src/types.ts';

export interface RuntimeCase {
  name: string;
  javascript: string;
  expectedState: RuntimeResult['state'];
  budget?: Partial<RuntimeBudget>;
  errorCode?: string;
  errorContains?: string;
  cancelAfterTurns?: number;
}
const main = (body: string) => 'export default async function main(ctx) { ' + body + ' }';
export const runtimeCases: readonly RuntimeCase[] = [
  { name: 'empty-async-main', javascript: main(''), expectedState: 'succeeded' },
  { name: 'async-job-yield', javascript: main('let total = 0; for (let i=0;i<100;i++) { await Promise.resolve(); total++; } if(total!==100) throw new Error("bad job pump");'), expectedState: 'succeeded' },
  { name: 'module-top-level-await', javascript: 'const value = await Promise.resolve(42); export default async function main() { if(value!==42) throw new Error("bad namespace"); }', expectedState: 'succeeded' },
  { name: 'frozen-inputs-and-sdk', javascript: main('if(!Object.isFrozen(ctx)||!Object.isFrozen(ctx.inputsSnapshot)||!Object.isFrozen(ctx.inputsSnapshot.nested)) throw new Error("mutable input"); if(ctx.inputsSnapshot.nested.value!==42) throw new Error("wrong input");'), expectedState: 'succeeded' },
  { name: 'seeded-random', javascript: main('const a=ctx.random(),b=ctx.random(); if(a!==0.6270739405881613||b!==0.002735721180215478) throw new Error("seed sequence changed");'), expectedState: 'succeeded' },
  { name: 'unavailable-method-rejection', javascript: main('let caught=false; try { await ctx.output.json({name:"x",value:42}); } catch(e) { caught=e.code==="UNAVAILABLE"; } if(!caught) throw new Error("unavailable did not reject");'), expectedState: 'succeeded' },
  { name: 'uncaught-unavailable', javascript: main('await ctx.log({level:"info",message:"not connected"});'), expectedState: 'failed', errorCode: 'RUNTIME_ERROR', errorContains: 'unavailable' },
  { name: 'no-host-globals', javascript: main('for(const kind of [typeof fetch,typeof WebSocket,typeof Worker,typeof document,typeof window,typeof localStorage,typeof process,typeof require,typeof Deno]) { if(kind!=="undefined") throw new Error("host global exposed"); }'), expectedState: 'succeeded' },
  { name: 'guest-function-remains-isolated', javascript: main(`const result=(function(){}).constructor('return typeof process + ":" + typeof fetch')(); if(result!=="undefined:undefined") throw new Error("host reflection exposed");`), expectedState: 'succeeded' },
  { name: 'unauthorized-fetch', javascript: main('await fetch("https://invalid.example/runtime-probe");'), expectedState: 'failed', errorCode: 'RUNTIME_ERROR', errorContains: 'fetch' },
  { name: 'static-module-denied', javascript: 'import value from "https://invalid.example/module.js"; export default async function main() { void value; }', expectedState: 'failed', errorCode: 'RUNTIME_ERROR', errorContains: 'module' },
  { name: 'dynamic-module-denied', javascript: main('await import("https://invalid.example/dynamic.js");'), expectedState: 'failed', errorCode: 'RUNTIME_ERROR', errorContains: 'module' },
  { name: 'missing-default-main', javascript: 'export const value=42;', expectedState: 'failed', errorCode: 'RUNTIME_ERROR', errorContains: 'callable' },
  { name: 'non-promise-main', javascript: 'export default function main() {}', expectedState: 'failed', errorCode: 'RUNTIME_ERROR', errorContains: 'Promise' },
  { name: 'invalid-main-return', javascript: main('return 42;'), expectedState: 'failed', errorCode: 'RUNTIME_ERROR', errorContains: 'return value' },
  { name: 'guest-error-stack', javascript: main('throw new Error("fixture boom");'), expectedState: 'failed', errorCode: 'RUNTIME_ERROR', errorContains: 'fixture boom' },
  { name: 'spoofed-timeout-is-guest-error', javascript: main('throw new Error("interrupted");'), expectedState: 'failed', errorCode: 'RUNTIME_ERROR' },
  { name: 'spoofed-resource-is-guest-error', javascript: main('const e=new Error("out of memory"); e.name="InternalError"; throw e;'), expectedState: 'failed', errorCode: 'RUNTIME_ERROR' },
  { name: 'tight-loop-deadline', javascript: main('while(true) {}'), expectedState: 'timed_out', errorCode: 'TIMED_OUT', budget: { timeoutMs: 60 } },
  { name: 'never-settling-main', javascript: main('await new Promise(()=>{});'), expectedState: 'timed_out', errorCode: 'TIMED_OUT', budget: { timeoutMs: 60 } },
  { name: 'recursion-stack-limit', javascript: main('function recurse(){return recurse()+1;} recurse();'), expectedState: 'failed', errorCode: 'RUNTIME_ERROR', errorContains: 'stack' },
  { name: 'heap-small-buffer-control', javascript: main('const bytes=new Uint8Array(64*1024); bytes.fill(7); if(bytes.byteLength!==65536||bytes[65535]!==7) throw new Error("Small buffer control failed.");'), expectedState: 'succeeded', budget: { memoryBytes: 2*1024*1024, timeoutMs: 5000 } },
  { name: 'heap-memory-limit', javascript: main('const bytes=new Uint8Array(16*1024*1024); bytes[0]=42; throw new Error("Oversized buffer was admitted.");'), expectedState: 'failed', errorCode: 'RUNTIME_ERROR', errorContains: 'memory', budget: { memoryBytes: 2*1024*1024, timeoutMs: 5000 } },
  { name: 'promise-job-quota', javascript: main('while(true) await Promise.resolve();'), expectedState: 'failed', errorCode: 'RESOURCE_LIMIT', budget: { maxJobs: 100, timeoutMs: 2000 } },
  { name: 'cooperative-cancel', javascript: main('for(let i=0;i<10000;i++) await Promise.resolve();'), expectedState: 'cancelled', errorCode: 'CANCELLED', cancelAfterTurns: 3 }
];
