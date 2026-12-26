import { createHash } from 'node:crypto';
import { canonical, hash, object, parseJSON } from '../../imports/src/json.ts';

const sha = text => createHash('sha256').update(text, 'utf8').digest('hex');
const check = (ok, code = 'INVALID_CHECKPOINT') => {
  if (!ok) throw Object.assign(Error('Study storage refused the operation.'), { code });
};
const validId = value => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(value);

// Use a dedicated trusted native connection. Never open a database named by
// an imported study. The separate receipt comes from the caller's authority.
export function studyCheckpointSlot(database, studyId, allow) {
  check(validId(studyId) && typeof allow === 'function');
  check(database.isTransaction === false, 'TRANSACTION_PENDING');
  database.exec(`CREATE TABLE IF NOT EXISTS cd_study_checkpoint_v1 (
    study TEXT PRIMARY KEY, attempt TEXT NOT NULL, pin TEXT NOT NULL,
    body TEXT NOT NULL CHECK (length(CAST(body AS BLOB)) <= 2097152)
  ) STRICT`);
  const insert = database.prepare(`INSERT INTO cd_study_checkpoint_v1(study,attempt,pin,body)
    VALUES(?,?,?,?) ON CONFLICT(study) DO NOTHING`);
  const replace = database.prepare(`UPDATE cd_study_checkpoint_v1 SET attempt=?,pin=?,body=?
    WHERE study=? AND attempt=? AND pin=?`);
  const lookup = database.prepare(`SELECT body FROM cd_study_checkpoint_v1
    WHERE study=? AND attempt=? AND pin=? AND length(CAST(body AS BLOB)) <= 2097152`);
  function receipt(value) {
    const { attemptId, checkpointSHA256 } = object(value, ['attemptId', 'checkpointSHA256']);
    check(validId(attemptId));
    hash(checkpointSHA256);
    return Object.freeze({ attemptId, checkpointSHA256 });
  }
  function validate(text, custody) {
    const record = object(parseJSON(text), ['schema','binding','attemptId','completed']);
    check(record.schema === 'study-parent-checkpoint@1' && record.binding?.studyId === studyId &&
      record.attemptId === custody.attemptId && Array.isArray(record.completed) &&
      record.completed.length >= 1 && record.completed.length <= 16 &&
      canonical(record) === text && sha(text) === custody.checkpointSHA256, 'STALE_CHECKPOINT');
  }
  function authorize(action, custody, signal) {
    check(!signal?.aborted, 'CANCELLED');
    check(allow(Object.freeze({ action, studyId, custody })) === true, 'PERMISSION_DENIED');
    check(!signal?.aborted, 'CANCELLED');
    check(database.isTransaction === false, 'TRANSACTION_PENDING');
  }
  return Object.freeze({
    read(expected, signal) {
      const custody = receipt(expected);
      authorize('read', custody, signal);
      const row = lookup.get(studyId, custody.attemptId, custody.checkpointSHA256);
      check(row, 'STALE_CHECKPOINT');
      validate(row.body, custody);
      return Object.freeze({ text: row.body, custody });
    },
    // Only the first save in a new attempt can replace the exact prior
    // attempt. A subsequent save must match this attempt's previous pin.
    publisher(prior = null, prepare = null) {
      const initial = prior === null ? null : receipt(prior);
      check(prepare === null || typeof prepare === 'function');
      return (text, value, previousPin, signal) => {
        const next = receipt(value);
        if (previousPin !== null) hash(previousPin);
        check(initial?.attemptId !== next.attemptId, 'STALE_ATTEMPT');
        validate(text, next);
        authorize('publish', next, signal);
        const expected = previousPin === null ? initial :
          Object.freeze({ attemptId: next.attemptId, checkpointSHA256: previousPin });
        // Validate the body and obtain storage permission before reserving
        // the independent receipt. Its reservation must be synchronous.
        if (prepare !== null && prepare(next,expected,signal) !== true) return false;
        check(!signal?.aborted,'CANCELLED');
        check(database.isTransaction === false,'TRANSACTION_PENDING');
        const result = expected
          ? replace.run(next.attemptId, next.checkpointSHA256, text, studyId, expected.attemptId, expected.checkpointSHA256)
          : insert.run(studyId, next.attemptId, next.checkpointSHA256, text);
        return result.changes === 1;
      };
    }
  });
}
