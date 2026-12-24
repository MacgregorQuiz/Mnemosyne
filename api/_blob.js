import { get, put, BlobPreconditionFailedError } from '@vercel/blob'
const access = 'private'
export const io = {
  async read(path, etag) { const r = await get(path, { access, useCache: false, ...(etag ? { ifNoneMatch: etag } : {}) }); if (!r) return null; if (r.statusCode === 304) return 'same'; return { text: await new Response(r.stream).text(), etag: r.blob.etag } },
  /** Returns the new etag, or null when someone else wrote first. */
  async write(path, text, etag) {
    try { return (await put(path, text, { access, contentType: 'application/json', cacheControlMaxAge: 60, ...(path.startsWith('sessions/') ? { ttlDays: 8 } : {}), ...(etag ? { ifMatch: etag, allowOverwrite: true } : { allowOverwrite: false }) })).etag }
    catch (e) { if (e instanceof BlobPreconditionFailedError || (!etag && /already exists/i.test(e?.message ?? ''))) return null; throw e }
  },
  async keep(path, data) { await put(path, data, { access, allowOverwrite: true, contentType: 'application/octet-stream', ...(path.startsWith('snapshots/') ? { ttlDays: 60 } : {}) }) },
  async bytes(path) { const r = await get(path, { access }); return r?.statusCode === 200 ? r.stream : null },
}
