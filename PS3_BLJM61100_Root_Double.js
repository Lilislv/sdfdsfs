// ==UserScript==
// @name         [BLJM61100] Root Double
// @version      0.3.0
// @description  RPCS3 dialogue buffer and delayed history recovery
// ==/UserScript==
'use strict';
console.log('[Root Double] v0.3.0-history-gap-test');
console.warn('[Root Double] Inserts recovered AFTER next dialogue. Fixed addresses; choices unverified.');
const TEXT = ptr('0x3046303f8'), NAME = ptr('0x304630bf8');
const HISTORY = ptr('0x30414f3f8'), STRIDE = 0x1384;
function clean(s) { return s.replace(/[\r\n]+[\t \u3000]*/g, '').trim(); }
function decode(b) { return new TextDecoder('shift_jis').decode(b); }
function readString(p, size) {
    const b = new Uint8Array(p.readByteArray(size)), end = b.indexOf(0);
    return end < 0 ? null : decode(b.subarray(0, end));
}
function valid(s) { return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd]/.test(s); }
let previousRecord = null;
function recoverGap(history, live) {
    const matches = [];
    for (let i = 0; i < 1024; i++) {
        const p = i * STRIDE, start = p + 8;
        if (start + live.length >= history.length) break;
        if (history[p] || history[p + 1] || history[p + 2]) continue;
        const kind = history[p + 3];
        if (![0, 1, 2, 20].includes(kind)) continue;
        // Uncommitted records observed with only their first text byte cleared.
        // Require the complete remaining byte sequence and terminator to match.
        if (history[start] !== live[0] && !(kind === 0 && history[start] === 0)) continue;
        let j = 1;
        while (j < live.length && history[start + j] === live[j]) j++;
        if (j === live.length && history[start + j] === 0) matches.push(i);
    }
    if (matches.length !== 1) { previousRecord = null; return []; }
    const current = matches[0], previous = previousRecord;
    previousRecord = current;
    if (previous === null || current <= previous || current - previous > 32) return [];
    const result = [];
    for (let i = previous + 1; i < current; i++) {
        const p = i * STRIDE, start = p + 8;
        if (history[p] || history[p + 1] || history[p + 2] || ![1, 2].includes(history[p + 3])) return [];
        let end = start;
        while (end < start + 0x800 && history[end] !== 0) end++;
        if (end === start || end >= start + 0x800) return [];
        const s = clean(decode(history.subarray(start, end)));
        if (!valid(s)) return [];
        result.push(s);
    }
    return result;
}
let candidate = '', since = 0, lastText = '', errors = 0;
const timer = setInterval(function () {
    try {
        const raw = readString(TEXT, 0x800), rawName = readString(NAME, 0x100);
        if (raw === null || rawName === null) return;
        const text = clean(raw), name = clean(rawName);
        if (!text) { candidate = ''; lastText = ''; return; }
        if (!valid(text + name) || name.length > 40) return;
        const key = name + '\n' + text, now = Date.now();
        if (key !== candidate) { candidate = key; since = now; return; }
        if (now - since < 180 || text === lastText) return;
        lastText = text;
        try {
            const b = new Uint8Array(HISTORY.readByteArray(1024 * STRIDE));
            const recovered = recoverGap(b, new TextEncoder('shift_jis').encode(raw));
            if (name && recovered[recovered.length - 1] === name) recovered.pop();
            if (recovered.length) trans.send(recovered.join(' '));
        } catch (e) {
            previousRecord = null;
            console.warn('[Root Double] Gap recovery failed: ' + e);
        }
        trans.send(name ? name + '\n' + text : text);
    } catch (e) {
        if (++errors === 1) console.error('[Root Double] Buffer read failed: ' + e);
        if (errors >= 20) clearInterval(timer);
    }
}, 30);
