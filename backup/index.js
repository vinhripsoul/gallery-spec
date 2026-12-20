// Copies originals (keys under `original/`) from the live bucket to the backup bucket, byte-for-byte.
// Two paths: R2 sends an event on every upload, and a nightly sweep catches anything an event missed.
// This Worker has no delete code. The backup bucket also has a bucket lock (docs/SETUP.md step 7).
const PREFIX = 'original/';

async function copy(env, key) {
  if (!key.startsWith(PREFIX)) return;
  if (await env.DST.head(key)) return; // already backed up; originals never change
  const obj = await env.SRC.get(key);
  if (!obj) return; // gone from the live bucket; the backup keeps whatever it already has
  const { md5 } = obj.checksums; // when R2 has it, the backup write is verified against it
  await env.DST.put(key, obj.body, { httpMetadata: obj.httpMetadata, customMetadata: obj.customMetadata, ...(md5 && { md5 }) });
}

async function listKeys(bucket) {
  const keys = new Set();
  let cursor;
  do {
    const page = await bucket.list({ prefix: PREFIX, cursor });
    for (const o of page.objects) keys.add(o.key);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return keys;
}

export default {
  // R2 event notification messages: { object: { key }, action, ... }
  async queue(batch, env) {
    for (const msg of batch.messages) {
      try { await copy(env, msg.body.key ?? msg.body.object?.key); msg.ack(); }
      catch (e) { console.error('backup copy failed', e); msg.retry(); }
    }
  },

  async scheduled(_event, env) {
    const [src, dst] = await Promise.all([listKeys(env.SRC), listKeys(env.DST)]);
    const missing = [...src].filter((k) => !dst.has(k));
    for (let i = 0; i < missing.length; i += 100) {
      await env.QUEUE.sendBatch(missing.slice(i, i + 100).map((key) => ({ body: { key } })));
    }
    console.log(`backup sweep: ${src.size} originals, ${missing.length} queued`);
  },
};
