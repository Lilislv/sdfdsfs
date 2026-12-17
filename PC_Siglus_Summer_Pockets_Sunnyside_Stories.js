// ==UserScript==
// @name         Summer Pockets Sunnyside Stories
// @version      2.0.1
// @author       Antigravity
// @description  PC (Key / VisualArts SiglusEngine) — dialogue (0x1eed30) + name (0x1f0fe0) + msg_back ring buffer (prologue & fallback)
// ==/UserScript==

'use strict';

const VERSION = '2.0.1';
const sendText = trans.send(text => text, '200+');

const DEDUPE_MS = 2000;
const PAIR_DELAY_MS = 45;
const RING_FALLBACK_DELAY_MS = 100;

const MSGBACK_MAX_OFF = 0x138;
const MSGBACK_VEC_OFF = 0x13c;
const MSGBACK_CNT_OFF = 0x148;
const MSGBACK_LAST_IDX_OFF = 0x150;
const MSGBACK_STRIDE = 0x70a4;
const MSGBACK_TEXT_OFF = 0x4;

const recentSent = new Map();
const recentDialogueRaw = new Map();

console.log('[SummerPocketsSS hook] version ' + VERSION);

function isJapanese(text) {
    return /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/u.test(text);
}

function isSafeText(s) {
    if (!s || s.length < 1) return false;
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ud800-\udfff\ue000-\uf8ff\ufffd]/.test(s)) return false;
    const clean = s.replace(/[\r\n\t]/g, '');
    if (!clean) return false;
    if (/^[?？…―—・。、！？!「」『』（）()\s]+$/u.test(clean)) return /[?？…―—！？「」『』]/u.test(clean);
    if (!isJapanese(clean)) return false;
    const valid = clean.match(/[\u0020-\u007e\u2000-\u27ff\u3000-\u30ff\u4e00-\u9fff\uff01-\uff60]/g) || [];
    return valid.length >= clean.length * 0.8;
}

function readStdWstringRaw(address) {
    try {
        if (!address || address.isNull() || address.compare(ptr(0x10000)) < 0) return null;
        const len = address.add(0x10).readU32();
        const cap = address.add(0x14).readU32();
        if (cap < 7 || len > cap || cap > 8192 || len > 2000) return null;
        if (len === 0) return '';
        const dataPtr = cap > 7 ? address.readPointer() : address;
        if (!dataPtr || dataPtr.isNull() || dataPtr.compare(ptr(0x10000)) < 0) return null;
        return dataPtr.readUtf16String(len);
    } catch (_) {
        return null;
    }
}

function readStdWstring(address) {
    const s = readStdWstringRaw(address);
    if (s === null || s === '') return '';
    return isSafeText(s) ? s : '';
}

function cleanLine(raw) {
    if (!raw) return '';
    return raw
        .split(/\r?\n/)
        .map(s => s.trim())
        .filter(Boolean)
        .join('')
        .replace(/[ \t\u3000]{2,}/g, ' ')
        .trim();
}

function dedupeKey(text) {
    return text ? text.replace(/[\s\u3000]+/g, '') : '';
}

function resolveCallTarget(retAddr) {
    for (const back of [5, 2, 3, 4, 6, 7]) {
        try {
            const ins = Instruction.parse(retAddr.sub(back));
            if (ins.mnemonic === 'call' && ins.next.equals(retAddr)) {
                if (/^0x[0-9a-f]+$/i.test(ins.opStr)) {
                    return ptr(ins.opStr);
                }
            }
        } catch (_) {}
    }
    return null;
}

function pruneMap(map, ttl) {
    const now = Date.now();
    for (const [k, t] of map) {
        if (now - t > ttl) map.delete(k);
    }
}

function deliver(text, rawDialogue) {
    if (!text) return;
    const now = Date.now();
    const key = dedupeKey(text);
    const prev = recentSent.get(key) || 0;
    if (now - prev < DEDUPE_MS) return;

    recentSent.set(key, now);
    pruneMap(recentSent, DEDUPE_MS);

    if (rawDialogue) {
        recentDialogueRaw.set(dedupeKey(rawDialogue), now);
        pruneMap(recentDialogueRaw, 5000);
    }

    sendText(text);
}

(function attach() {
    const base = Process.enumerateModules()[0].base;

    let lastDialogue = '';
    let pendingDialogue = '';
    let dialogueChangedAt = 0;
    let pendingTimer = null;

    let activeSpeaker = '';
    let activeSpeakerAt = 0;

    function flushPending() {
        clearTimeout(pendingTimer);
        pendingTimer = null;
        if (!pendingDialogue) return;
        const dialogue = pendingDialogue;
        pendingDialogue = '';

        const isSpoken = /^[「『（(]/u.test(dialogue);
        const hasCurrentSpeaker = activeSpeaker && activeSpeakerAt >= dialogueChangedAt;
        if (isSpoken && hasCurrentSpeaker) {
            deliver(activeSpeaker + '\n' + dialogue, dialogue);
        } else {
            deliver(dialogue, dialogue);
        }
    }

    const dialogueCaller = base.add(0x1e983e);
    const nameCaller = base.add(0x1e9cca);

    // 1) Main dialogue hook: 0x1eed30 (C_elm_mwnd_msg, std::wstring at ecx+0x134)
    Interceptor.attach(base.add(0x1eed30), {
        onEnter() {
            if (!this.returnAddress.equals(dialogueCaller)) return;
            const ecx = this.context.ecx;
            if (!ecx || ecx.isNull()) return;

            const raw = readStdWstring(ecx.add(0x134));
            if (!raw) return;

            const text = cleanLine(raw);
            if (!text || text === lastDialogue) return;

            if (pendingDialogue) flushPending();

            lastDialogue = text;
            pendingDialogue = text;
            dialogueChangedAt = Date.now();
            recentDialogueRaw.set(dedupeKey(text), dialogueChangedAt);
            pendingTimer = setTimeout(flushPending, PAIR_DELAY_MS);
        }
    });

    // 2) Speaker name hook: 0x1f0fe0 (C_elm_mwnd_name)
    const nameFunc = resolveCallTarget(nameCaller) || base.add(0x1f0fe0);
    let nameOffset = null;

    Interceptor.attach(nameFunc, {
        onEnter() {
            if (!this.returnAddress.equals(nameCaller)) return;
            const ecx = this.context.ecx;
            if (!ecx || ecx.isNull()) return;

            if (nameOffset === null) {
                for (let off = 0; off <= 0x260; off += 4) {
                    const s = readStdWstring(ecx.add(off));
                    if (s) {
                        const cleaned = cleanLine(s);
                        if (cleaned && cleaned.length <= 20) {
                            nameOffset = off;
                            break;
                        }
                    }
                }
                if (nameOffset === null) return;
            }

            const raw = readStdWstringRaw(ecx.add(nameOffset));
            if (raw === null) return;
            if (raw === '') {
                activeSpeaker = '';
                activeSpeakerAt = 0;
                return;
            }

            if (!isSafeText(raw)) return;
            const name = cleanLine(raw);
            if (!name) return;

            activeSpeaker = name;
            activeSpeakerAt = Date.now();
        }
    });

    // 3) C_tnm_msg_back ring-buffer watcher (captures prologue lines & fast-click fallback)
    const msgBackFunc = resolveCallTarget(base.add(0x23a190)) || base.add(0x1e03c0);
    let msgBackPtr = null;
    let ringInit = false;
    let prevCnt = 0;
    let prevLastIdx = -1;

    function readRingItem(vecBegin, idx) {
        const s = readStdWstring(vecBegin.add(idx * MSGBACK_STRIDE + MSGBACK_TEXT_OFF));
        return s ? cleanLine(s) : '';
    }

    function scheduleRingFallback(text) {
        if (!text) return;
        setTimeout(() => {
            const seenAt = recentDialogueRaw.get(dedupeKey(text)) || 0;
            if (Date.now() - seenAt < 2500) return;
            deliver(text, text);
        }, RING_FALLBACK_DELAY_MS);
    }

    Interceptor.attach(msgBackFunc, {
        onEnter() {
            if (!msgBackPtr && this.context.ecx && !this.context.ecx.isNull()) {
                msgBackPtr = this.context.ecx;
            }
        }
    });

    setInterval(() => {
        if (!msgBackPtr) return;
        try {
            const maxCnt = msgBackPtr.add(MSGBACK_MAX_OFF).readU32();
            if (maxCnt < 16 || maxCnt > 8192) return;

            const curCnt = msgBackPtr.add(MSGBACK_CNT_OFF).readS32();
            const curLastIdx = msgBackPtr.add(MSGBACK_LAST_IDX_OFF).readS32();
            if (curCnt < 0 || curLastIdx < 0 || curLastIdx >= maxCnt) {
                if (curCnt === 0) {
                    ringInit = true;
                    prevCnt = 0;
                    prevLastIdx = -1;
                }
                return;
            }

            if (!ringInit) {
                ringInit = true;
                prevCnt = curCnt;
                prevLastIdx = curCnt > 0 ? curLastIdx : -1;
                return;
            }

            if (curCnt === 0) {
                prevCnt = 0;
                prevLastIdx = -1;
                return;
            }

            if (curCnt === prevCnt && curLastIdx === prevLastIdx) return;

            const vecBegin = msgBackPtr.add(MSGBACK_VEC_OFF).readPointer();
            if (vecBegin.compare(ptr(0x10000)) < 0) return;

            // Compute how many new items were appended
            let delta = 0;
            if (prevLastIdx < 0) {
                delta = curCnt;
            } else {
                delta = (curLastIdx - prevLastIdx + maxCnt) % maxCnt;
                if (delta === 0 && curCnt > prevCnt) delta = curCnt - prevCnt;
            }

            prevCnt = curCnt;
            prevLastIdx = curLastIdx;

            // Ignore bulk jumps (e.g. loading a save file with existing history)
            if (delta <= 0 || delta > 6) return;

            for (let step = delta - 1; step >= 0; step--) {
                const idx = (curLastIdx - step + maxCnt) % maxCnt;
                const text = readRingItem(vecBegin, idx);
                if (text) scheduleRingFallback(text);
            }
        } catch (_) {}
    }, 60);

    console.log('[SummerPocketsSS hook] 2.0.1 ready');
})();
