import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonical } from '../packages/imports/src/json.ts';
import { guardedStudySlot } from '../packages/projects/src/study-receipt-sqlite.mjs';

const studyId = 'ReceiptSnapshot';
function checkpoint(attemptId) {
  const text = canonical({
    schema:'study-parent-checkpoint@1', binding:{studyId}, attemptId, completed:[{id:'Parent'}]
  });
  const checkpointSHA256 = createHash('sha256').update(text).digest('hex');
  return {text, custody:{attemptId,checkpointSHA256}};
}

for (const snapshot of [false,true]) {
  test(`receipt advances during body authorization with snapshot=${snapshot}`, () => {
    const dir = mkdtempSync(join(tmpdir(),'study-receipt-'));
    const handles = [];
    function open(name) {
      const file = join(dir,name);
      const db = new DatabaseSync(file);
      handles.push(db);
      return db;
    }
    try {
      const body = open('body.db');
      const ledger = open('ledger.db');
      ledger.exec('PRAGMA journal_mode=WAL');
      const peer = open('ledger.db');
      const trusted = guardedStudySlot(body,ledger,studyId,() => true);
      const first = checkpoint('First');
      const next = checkpoint('Next');
      assert.equal(trusted.publisher()(first.text,first.custody,null),true);
      const reader = guardedStudySlot(body,ledger,studyId,({action}) => {
        if (action === 'read') {
          if (snapshot) {
            ledger.exec('BEGIN');
            assert.equal(ledger.prepare('SELECT pin FROM cd_study_receipt_v1 WHERE study=?')
              .get(studyId).pin,first.custody.checkpointSHA256);
          }
          // A second writer commits its intent and stops before replacing the body.
          const reserved = peer.prepare(`UPDATE cd_study_receipt_v1 SET pending=1, attempt=?, pin=?
            WHERE study=? AND pending=0 AND attempt=? AND pin=?`).run(
            next.custody.attemptId,next.custody.checkpointSHA256,studyId,
            first.custody.attemptId,first.custody.checkpointSHA256);
          assert.equal(reserved.changes,1);
        }
        return true;
      });
      try {
        assert.throws(() => reader.read(),{code:snapshot ? 'TRANSACTION_PENDING' : 'STALE_CHECKPOINT'});
        assert.equal(ledger.isTransaction,snapshot);
      } finally {
        if (ledger.isTransaction) ledger.exec('ROLLBACK');
      }
      assert.throws(() => trusted.read(),{code:'PENDING_RECEIPT'});
      assert.deepEqual(trusted.restorePending(next.text,first.custody).custody,next.custody);
      assert.equal(trusted.read().text,next.text);
    } finally {
      for (const db of handles.reverse()) db.close();
      unlinkSync(join(dir,'body.db'));
      unlinkSync(join(dir,'ledger.db'));
      rmdirSync(dir);
    }
  });
}
