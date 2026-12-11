import { describe, expect, it } from "vitest";
import type { MetaProviderConnectionRecord } from "../../src/persistence/meta-provider-connection-repository.js";
import { encryptMetaProviderAccessToken } from "../../src/security/meta-provider-token-crypto.js";
import { runMetaInstagramTokenRefreshWorker, type MetaInstagramRefreshClaim, type MetaInstagramRefreshWorkerPort } from "../../src/security/meta-instagram-token-refresh-worker.js";
const key = Buffer.alloc(32, 9);
const now = new Date("2026-12-12T00:00:00.000Z");
const fetcher: typeof fetch = async () => new Response(JSON.stringify({
  access_token: "new-token", token_type: "bearer", expires_in: 60 * 24 * 60 * 60
}), { status: 200, headers: { "content-type": "application/json" } });
function makeConnection(c: MetaInstagramRefreshClaim): MetaProviderConnectionRecord {
  return { tenantId:c.tenantId, provider:"instagram_login", providerAccountId:c.providerAccountId,
    accountUsername:null, encryptedAccessToken:encryptMetaProviderAccessToken("old-token",key),
    grantedScopes:["instagram_business_basic"], tokenIssuedAt:new Date("2026-12-10T00:00:00.000Z"),
    tokenExpiresAt:new Date("2026-12-20T00:00:00.000Z"), connectedByUserId:"11111111-1111-4111-8111-111111111111" };
}
function makePort(claims: readonly MetaInstagramRefreshClaim[]) {
  const finished:Array<{claim:MetaInstagramRefreshClaim;outcome:string}>=[];
  const port:MetaInstagramRefreshWorkerPort={
    async claimDue(input){expect(input.limit).toBeGreaterThanOrEqual(claims.length);return claims;},
    async loadClaimed(claim){return {connection:makeConnection(claim),encryptionKey:key,persist:async()=>true};},
    async finishClaim(claim,outcome){finished.push({claim,outcome});}
  };
  return {port,finished};
}
describe("Meta Instagram token refresh worker",()=>{
  it("processes a bounded batch and records outcomes",async()=>{
    const claims=[{tenantId:"tenant-a",providerAccountId:"account-a",leaseId:"lease-a"},{tenantId:"tenant-b",providerAccountId:"account-b",leaseId:"lease-b"}];
    const {port,finished}=makePort(claims);
    const result=await runMetaInstagramTokenRefreshWorker({port,now,fetcher,concurrency:2,batchSize:10,leaseSeconds:60});
    expect(result).toEqual({claimed:2,rotated:2,conflicts:0,failed:0});
    expect(finished).toHaveLength(2);
    expect(finished.every(x=>x.outcome==="rotated")).toBe(true);
  });
  it("binds token persistence to the exact active lease tuple",async()=>{
    const claim={tenantId:"tenant-a",providerAccountId:"account-a",leaseId:"lease-a"};
    const {port}=makePort([claim]);
    let persistedWith:MetaInstagramRefreshClaim|undefined;
    port.loadClaimed=async current=>({
      connection:makeConnection(current),
      encryptionKey:key,
      persist:async(_rotation,lease)=>{persistedWith=lease;return true;}
    });
    const result=await runMetaInstagramTokenRefreshWorker({port,now,fetcher});
    expect(result.rotated).toBe(1);
    expect(persistedWith).toEqual(claim);
  });
  it("fails closed when a claimed record cannot be opened",async()=>{
    const claim={tenantId:"tenant-a",providerAccountId:"account-a",leaseId:"lease-a"};
    const {port,finished}=makePort([claim]);
    port.loadClaimed=async()=>{throw new Error("sensitive provider or database detail");};
    const result=await runMetaInstagramTokenRefreshWorker({port,now});
    expect(result).toEqual({claimed:1,rotated:0,conflicts:0,failed:1});
    expect(finished[0]?.outcome).toBe("failed");
  });
  it("rejects cross-tenant claim material",async()=>{
    const claim={tenantId:"tenant-a",providerAccountId:"account-a",leaseId:"lease-a"};
    const {port,finished}=makePort([claim]);
    port.loadClaimed=async()=>({connection:{...makeConnection(claim),tenantId:"tenant-b"},encryptionKey:key,persist:async()=>true});
    const result=await runMetaInstagramTokenRefreshWorker({port,now});
    expect(result.failed).toBe(1);
    expect(finished[0]?.outcome).toBe("failed");
  });
  it("rejects duplicate lease claims before processing any work",async()=>{
    const claim={tenantId:"tenant-a",providerAccountId:"account-a",leaseId:"lease-a"};
    const {port,finished}=makePort([claim,claim]);
    await expect(runMetaInstagramTokenRefreshWorker({port,now})).rejects.toThrow("Duplicate Meta Instagram refresh work item.");
    expect(finished).toHaveLength(0);
  });
  it("rejects duplicate account work even when the adapter supplies different lease IDs",async()=>{
    const first={tenantId:"tenant-a",providerAccountId:"account-a",leaseId:"lease-a"};
    const second={tenantId:"tenant-a",providerAccountId:"account-a",leaseId:"lease-b"};
    const {port,finished}=makePort([first,second]);
    await expect(runMetaInstagramTokenRefreshWorker({port,now})).rejects.toThrow("Duplicate Meta Instagram refresh work item.");
    expect(finished).toHaveLength(0);
  });
  it("counts a failed lease completion as failed without reporting a rotation",async()=>{
    const claim={tenantId:"tenant-a",providerAccountId:"account-a",leaseId:"lease-a"};
    const {port}=makePort([claim]);
    port.finishClaim=async()=>{throw new Error("sensitive completion detail");};
    const result=await runMetaInstagramTokenRefreshWorker({port,now,fetcher});
    expect(result).toEqual({claimed:1,rotated:0,conflicts:0,failed:1});
  });
  it("allows the same provider account identifier in different tenants",async()=>{
    const claims=[
      {tenantId:"tenant-a",providerAccountId:"shared-account-id",leaseId:"lease-a"},
      {tenantId:"tenant-b",providerAccountId:"shared-account-id",leaseId:"lease-b"}
    ];
    const {port,finished}=makePort(claims);
    const result=await runMetaInstagramTokenRefreshWorker({port,now,fetcher,concurrency:2});
    expect(result).toEqual({claimed:2,rotated:2,conflicts:0,failed:0});
    expect(finished).toHaveLength(2);
  });
  it("never exceeds the configured processing concurrency",async()=>{
    const claims=Array.from({length:5},(_,i)=>({
      tenantId:`tenant-${i}`,providerAccountId:`account-${i}`,leaseId:`lease-${i}`
    }));
    const {port}=makePort(claims);
    const load=port.loadClaimed.bind(port);
    let active=0;
    let maximum=0;
    port.loadClaimed=async claim=>{
      active+=1;
      maximum=Math.max(maximum,active);
      try {
        await new Promise(resolve=>setTimeout(resolve,5));
        return await load(claim);
      } finally {
        active-=1;
      }
    };
    const result=await runMetaInstagramTokenRefreshWorker({port,now,fetcher,concurrency:2,batchSize:5});
    expect(result.rotated).toBe(5);
    expect(maximum).toBeLessThanOrEqual(2);
    expect(maximum).toBe(2);
  });
  it("enforces batch, concurrency and lease bounds",async()=>{
    const {port}=makePort([]);
    await expect(runMetaInstagramTokenRefreshWorker({port,batchSize:101})).rejects.toThrow();
    await expect(runMetaInstagramTokenRefreshWorker({port,concurrency:11})).rejects.toThrow();
    await expect(runMetaInstagramTokenRefreshWorker({port,leaseSeconds:10})).rejects.toThrow();
  });
});
