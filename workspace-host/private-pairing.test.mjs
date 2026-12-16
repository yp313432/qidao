import assert from "node:assert/strict";
import test from "node:test";
import { createPairing, isPrivateIpv4 } from "./private-pairing.mjs";
test("rejects public, loopback, link-local, aliases and hostnames for a LAN endpoint",()=>{
  for(const s of ["127.0.0.1","8.8.8.8","169.254.1.1","172.32.0.1","::ffff:10.0.0.1","010.0.0.1","localhost"]) assert.equal(isPrivateIpv4(s),false,s);
  for(const s of ["10.1.2.3","172.16.0.1","172.31.0.1","192.168.20.2"]) assert.equal(isPrivateIpv4(s),true,s);
});
test("pairing is opt-in, one-time and expiring; credentials persist only as a digest",()=>{
  let now=0, saved=[];
  const opts={now:()=>now,write:rows=>{saved=rows;}};
  const pairs=createPairing(opts);
  const expired=pairs.issueLocal();
  now=expired.expiresAt;
  assert.throws(()=>pairs.redeem(expired.code),/DENIED/);
  const {code}=pairs.issueLocal();
  const one=pairs.redeem(code);
  assert.throws(()=>pairs.redeem(code),/DENIED/);
  assert.equal(pairs.authenticate("not-a-valid-token"),null);
  assert.doesNotMatch(JSON.stringify(saved),new RegExp(one.token));
  const restored=createPairing({...opts,initial:saved});
  assert.equal(restored.authenticate(one.token),one.deviceId);
  assert.equal(restored.revokeLocal(one.deviceId),true);
  assert.equal(restored.authenticate(one.token),null);
});
