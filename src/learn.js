// Saving what you typed or changed on a form. Runs in the background script
// only, one save at a time, so ten tabs saving at once can't overwrite each
// other (each save reads the latest profile and answers, then writes).

let lock = Promise.resolve();
/** Run storage read-modify-write steps one after another. */
export const serial = (fn) => (lock = lock.then(fn, fn));

/**
 * Apply one learned change to {profile, learned}. Pure: returns the new state.
 * msg: {sig, answer:{label,value,url,at}, edit?:{url,label,key,from,to,at}, profileKey?, onlyIfEmpty?}
 */
export function applyLearn({ profile = {}, learned = {} }, msg) {
  const answers = { ...(learned.answers || {}), [msg.sig]: msg.answer };
  const edits = msg.edit ? [msg.edit, ...(learned.edits || [])].slice(0, 200) : learned.edits || [];
  let saved = null;
  let next = profile;
  if (msg.profileKey && !(msg.onlyIfEmpty && profile[msg.profileKey])) {
    next = { ...profile, [msg.profileKey]: msg.answer.value };
    saved = msg.profileKey;
  }
  return { profile: next, learned: { answers, edits }, saved };
}

/** Background handler: serialized read → apply → write. */
export function saveLearned(msg, storage = chrome.storage.local) {
  return serial(async () => {
    const cur = await storage.get(["profile", "learned"]);
    const { profile, learned, saved } = applyLearn(cur, msg);
    await storage.set(saved ? { profile, learned } : { learned });
    return { saved };
  });
}
