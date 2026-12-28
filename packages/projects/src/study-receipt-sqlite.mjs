import { statSync } from 'node:fs';
import { hash, object } from '../../imports/src/json.ts';
import { studyCheckpointSlot } from './study-checkpoint-sqlite.mjs';

function requireState(ok, code) {
  if (!ok) throw Object.assign(Error('Study receipt operation refused.'), {code});
}
function file(db) {
  const name = db.location('main');
  requireState(name, 'SEPARATE_FILES_REQUIRED');
  const info = statSync(name, {bigint:true});
  requireState(info.isFile() && info.ino !== 0n, 'SEPARATE_FILES_REQUIRED');
  return [info.dev, info.ino];
}
function receipt(raw) {
  const {attemptId,checkpointSHA256} = object(raw,['attemptId','checkpointSHA256']);
  requireState(typeof attemptId === 'string' && /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(attemptId),
    'INVALID_CHECKPOINT');
  hash(checkpointSHA256);
  return Object.freeze({attemptId,checkpointSHA256});
}

// Both private connections and their permissions come from the trusted host.
// A pending receipt is a write intent. It never authorizes fallback to older data.
export function guardedStudySlot(database, ledger, studyId, allow) {
  requireState(typeof allow==='function' && typeof studyId==='string' &&
    /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(studyId),'INVALID_CHECKPOINT');
  const [device,inode] = file(database), [otherDevice,otherInode] = file(ledger);
  requireState(device !== otherDevice || inode !== otherInode, 'SEPARATE_FILES_REQUIRED');
  function requireIdle() {
    requireState(!ledger.isTransaction && !database.isTransaction,'TRANSACTION_PENDING');
  }
  // Even a body-only policy can pin an older snapshot of the receipt ledger.
  function policy(request) {
    requireIdle();
    const decision = allow(request);
    requireIdle();
    return decision;
  }
  function access(action, custody, signal) {
    requireState(!signal?.aborted,'CANCELLED');
    requireState(policy(Object.freeze({action,studyId,custody})) === true,'PERMISSION_DENIED');
    requireState(!signal?.aborted,'CANCELLED');
  }
  access('open-ledger',null);
  const slot = studyCheckpointSlot(database,studyId,policy);
  ledger.exec(`CREATE TABLE IF NOT EXISTS cd_study_receipt_v1 (
    study TEXT PRIMARY KEY, attempt TEXT NOT NULL, pin TEXT NOT NULL,
    pending INTEGER NOT NULL CHECK(pending IN (0,1))
  ) STRICT`);
  const load = ledger.prepare(`SELECT attempt AS attemptId, pin AS checkpointSHA256, pending
    FROM cd_study_receipt_v1 WHERE study=?`);
  const insert = ledger.prepare(`INSERT INTO cd_study_receipt_v1(study,attempt,pin,pending)
    VALUES(?,?,?,1) ON CONFLICT(study) DO NOTHING`);
  const advance = ledger.prepare(`UPDATE cd_study_receipt_v1 SET attempt=?, pin=?, pending=1
    WHERE study=? AND attempt=? AND pin=? AND pending=0`);
  const confirm = ledger.prepare(`UPDATE cd_study_receipt_v1 SET pending=0
    WHERE study=? AND attempt=? AND pin=? AND pending=1`);
  const stored = database.prepare(`SELECT body FROM cd_study_checkpoint_v1
    WHERE study=? AND attempt=? AND pin=? AND length(CAST(body AS BLOB)) <= 2097152`);
  function finish(pin, text, signal) {
    access('confirm-receipt',pin,signal);
    // The policy callback can yield ownership. Hold the body stable from the
    // last byte comparison through the ledger update, with no more callbacks.
    database.exec('BEGIN IMMEDIATE');
    try {
      const actual = stored.get(studyId,pin.attemptId,pin.checkpointSHA256);
      requireState(actual?.body===text,'STALE_CHECKPOINT');
      requireState(confirm.run(studyId,pin.attemptId,pin.checkpointSHA256).changes===1,'STALE_CHECKPOINT');
    } finally {
      // This transaction only reserved the body. The ledger commits separately.
      database.exec('ROLLBACK');
    }
  }
  function selectPin(pending, signal) {
    access(pending ? 'reconcile-receipt' : 'read-receipt',null,signal);
    const row = load.get(studyId);
    requireState(row,'MISSING_RECEIPT');
    requireState(row.pending===pending,pending ? 'NO_PENDING_RECEIPT' : 'PENDING_RECEIPT');
    return receipt({attemptId:row.attemptId,checkpointSHA256:row.checkpointSHA256});
  }
  function read(pending, signal) {
    const pin = selectPin(pending,signal);
    const saved = slot.read(pin,signal);
    if (pending) finish(pin,saved.text,signal);
    else {
      const latest = load.get(studyId);
      requireState(latest?.pending===0 && latest.attemptId===pin.attemptId &&
        latest.checkpointSHA256===pin.checkpointSHA256,'STALE_CHECKPOINT');
    }
    return saved;
  }
  return Object.freeze({
    read: signal => read(0,signal),
    reconcile: signal => read(1,signal),
    // After independent review of a stopped writer, a host may still have
    // the exact body it tried to publish. The private ledger selects the
    // destination. The text supplies neither a pin nor a replacement target.
    restorePending(text, predecessor, signal) {
      const pin = selectPin(1,signal);
      requireState(typeof text==='string' && Buffer.byteLength(text,'utf8')<=2097152,'INVALID_CHECKPOINT');
      const old = predecessor===null ? null : receipt(predecessor);
      requireState(old?.checkpointSHA256!==pin.checkpointSHA256,'STALE_CHECKPOINT');
      const sameAttempt = old?.attemptId===pin.attemptId;
      const publish = slot.publisher(sameAttempt ? null : old, next=>{
        // The publish policy can yield control to a different owner. Recheck
        // the reservation immediately before the body compare-and-swap.
        access('restore-pending-body',next,signal);
        const current=load.get(studyId);
        return current?.pending===1 && current.attemptId===pin.attemptId &&
          current.checkpointSHA256===pin.checkpointSHA256;
      });
      requireState(publish(text,pin,sameAttempt ? old.checkpointSHA256 : null,signal),'STALE_CHECKPOINT');
      return read(1,signal);
    },
    publisher(prior=null) {
      const initial = prior===null ? null : receipt(prior);
      const save = slot.publisher(initial,(next,old,signal) => {
        access('prepare-receipt',next,signal);
        const prepared = old
          ? advance.run(next.attemptId,next.checkpointSHA256,studyId,old.attemptId,old.checkpointSHA256)
          : insert.run(studyId,next.attemptId,next.checkpointSHA256);
        return prepared.changes===1;
      });
      return (text,value,previousPin,signal) => {
        const next = receipt(value);
        if (!save(text,next,previousPin,signal)) return false;
        finish(next,text,signal);
        return true;
      };
    }
  });
}
