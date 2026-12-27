// Local-only storage. A random profile slot lives in settings, never the credential.
const DB = 'tt-websearch-keys';
const TABLE = 'gg';
function transact(mode, operation) {
    return new Promise((resolve, reject) => {
        const open = indexedDB.open(DB, 1);
        open.onupgradeneeded = () => open.result.createObjectStore(TABLE);
        open.onerror = open.onblocked = () => reject(new Error('storage unavailable'));
        open.onsuccess = () => {
            const db = open.result;
            try {
                const tx = db.transaction(TABLE, mode);
                const req = operation(tx.objectStore(TABLE));
                tx.oncomplete = () => resolve(req.result);
                tx.onabort = tx.onerror = () => reject(new Error('storage failed'));
            } catch (error) { reject(error); }
            finally { db.close(); }
        };
    });
}

export async function saveLocal(slot, value) {
    if (!value.trim()) throw new Error('empty key');
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(value.trim()));
    await transact('readwrite', store => store.put({ key, iv, data }, slot));
}
export async function readLocal(slot) {
    if (!slot) return '';
    const record = await transact('readonly', store => store.get(slot));
    if (!record) return '';
    const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: record.iv }, record.key, record.data);
    return new TextDecoder().decode(bytes);
}
export async function eraseLocal(slot) {
    if (slot) await transact('readwrite', store => store.delete(slot));
}

// This is only called by the explicit "从 GG 主插头填入" button.
export async function fillFromHost(ctx) {
    const selected = ctx.chatCompletionSettings;
    if (ctx.mainApi !== 'openai' || selected?.chat_completion_source !== 'custom'
        || !/^https:\/\/gcli\.ggchan\.dev(?:\/v1(?:beta)?)?\/?$/i.test(selected.custom_url ?? '')) return '';
    if (!ctx.getRequestHeaders) return '';
    const response = await fetch('/api/secrets/find', {
        method: 'POST', headers: ctx.getRequestHeaders(), redirect: 'error', mode: 'same-origin',
        cache: 'no-store', body: JSON.stringify({ key: 'api_key_custom' }),
    });
    if (!response.ok) return '';
    const data = await response.json();
    return typeof data?.value === 'string' ? data.value.trim() : '';
}
