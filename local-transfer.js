/* Reads the original installation before the new account's first local boot. */
(() => {
  function open(name, store) {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(store);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function localRecords() {
    const db = await open('KelimeLab-v110', 'records');
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('records');
        const cursor = tx.objectStore('records').openCursor();
        const rows = new Map();
        let initialized = false;
        cursor.onsuccess = () => {
          const item = cursor.result;
          if (!item) return;
          if (item.key === '__kl_migrated_v110') initialized = true;
          if (typeof item.key === 'string' && item.key.startsWith('kelimelab-') && typeof item.value === 'string') {
            rows.set(item.key, item.value);
          }
          item.continue();
        };
        tx.onabort = () => reject(tx.error);
        tx.oncomplete = () => {
          try {
            if (!initialized) {
              for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i);
                if (key?.startsWith('kelimelab-') && !rows.has(key)) rows.set(key, localStorage.getItem(key));
              }
            }
            resolve([...rows]);
          } catch (error) { reject(error); }
        };
      });
    } finally { db.close(); }
  }

  async function checkOwner(uid, claim) {
    const db = await open('KelimeLab-local-transfer', 'claims');
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('claims', claim ? 'readwrite' : 'readonly');
        const store = tx.objectStore('claims');
        const read = store.get('original-installation');
        let allowed = false;
        read.onsuccess = () => {
          allowed = !read.result || read.result === uid;
          if (allowed && claim && !read.result) store.put(uid, 'original-installation');
        };
        tx.oncomplete = () => resolve(allowed);
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  }

  window.klFirstAccountRecords = async uid => {
    const rows = await localRecords();
    if (!rows.length || !await checkOwner(uid, false)) return [];
    const account = document.getElementById('klProfileEmail').textContent || 'bu Google hesabı';
    if (!window.confirm('Bu cihazdaki eski KelimeLab ilerlemesini ' + account + ' hesabına kopyalayalım mı? Kartların, tekrarların ve sınav geçmişin yerel kayıtta da kalacak.')) return [];
    return await checkOwner(uid, true) ? rows : [];
  };
})();
