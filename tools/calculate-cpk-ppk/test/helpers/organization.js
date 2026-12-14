import {test as nodeTest} from 'node:test';
import {generateKeyPair,SignJWT} from 'jose';
import {verifyToken,issuer,withOrganization} from '../../src/platform/tenant.js';
const org='synthetic-quality';
const {privateKey,publicKey}=await generateKeyPair('RS256');
const options={audience:'urn:test:quality',read:'read:quality',write:'write:quality'};
process.env.ORCA_M2M_SUBJECTS='quality-fixture';
const jwt=await new SignJWT({organization_id:org,scope:options.read+' '+options.write})
  .setProtectedHeader({alg:'RS256'}).setIssuer(issuer).setAudience(options.audience)
  .setSubject('quality-fixture').setExpirationTime('10m').sign(privateKey);
export const authorization='Bearer '+jwt;
export const organizationAccess={options:()=>options,verify:(token,opts)=>verifyToken(token,opts,publicKey),entitled:async id=>id===org};
export const test=(name,fn)=>nodeTest(name,ctx=>withOrganization(org,()=>fn(ctx)));
// The fake Core supplies a validated fixture tenant at its local subscription boundary.
export function consumeInput({core,event,process:handle}) {
  if (new URL(core.baseUrl).hostname!=='127.0.0.1' || event.metadata?.organization_id!==org) throw Error('Invalid fixture receipt');
  return withOrganization(org,handle);
}
