const DB_NAME = "mangatradutor";
const DB_VERSION = 2;
let dbPromise;
export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("jobs")) db.createObjectStore("jobs", { keyPath: "id" });
      if (!db.objectStoreNames.contains("pages")) db.createObjectStore("pages", { keyPath: ["jobId", "n"] });
    };
    req.onsuccess = () => { req.result.onversionchange = () => req.result.close(); resolve(req.result); };
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}
function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export async function saveJob(job) { const db=await openDB(); return request(db.transaction("jobs","readwrite").objectStore("jobs").put(job)); }
export async function getJob(id) { const db=await openDB(); return request(db.transaction("jobs","readonly").objectStore("jobs").get(id)); }
export async function listJobs() { const db=await openDB(); return request(db.transaction("jobs","readonly").objectStore("jobs").getAll()); }
export async function savePage(page) { const db=await openDB(); return request(db.transaction("pages","readwrite").objectStore("pages").put(page)); }
export async function getPage(jobId,n) { const db=await openDB(); return request(db.transaction("pages","readonly").objectStore("pages").get([jobId,n])); }
export async function getPages(jobId) {
  const db=await openDB(), all=await request(db.transaction("pages","readonly").objectStore("pages").getAll());
  return all.filter(p=>p.jobId===jobId).sort((a,b)=>a.n-b.n);
}
export async function countPages(jobId) { return (await getPages(jobId)).length; }
export async function deleteJob(jobId) {
  const db=await openDB();
  await new Promise((resolve,reject)=>{
    const t=db.transaction(["jobs","pages"],"readwrite");
    t.objectStore("jobs").delete(jobId);
    const store=t.objectStore("pages");
    const req=store.openCursor();
    req.onsuccess=()=>{const c=req.result;if(c){if(c.value.jobId===jobId)c.delete();c.continue();}};
    t.oncomplete=resolve; t.onerror=()=>reject(t.error); t.onabort=()=>reject(t.error);
  });
}
