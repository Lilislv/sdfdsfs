// ==UserScript==
// @name         WITCH ON THE HOLY NIGHT / 魔法使いの夜
// @version      0.2
// @author       [blacktide082], Antigravity
// @description  Steam — dialogue hook with furigana in 漢字(かな) format
// * TYPE MOON
// * tested on ver1.1
//
// https://store.steampowered.com/app/2052410/WITCH_ON_THE_HOLY_NIGHT/
// ==/UserScript==

'use strict';

const __e = Process.enumerateModules()[0];
const VERSION = '0.2';
const sendText = trans.send(text => text, '200+');

const DEDUPE_MS = 30000;
const NAME_PAIR_MS = 180;
const recent = new Map();

let pendingSpeaker = '';
let speakerTimer = null;

console.log('[Mahoyo hook] version ' + VERSION);

function formatFurigana(text) {
    return text.replace(/<r\s*=?\s*["']?([^>"']+)["']?\s*>(.*?)<\/r>/gi, (_, ruby, base) => {
        const cleanBase = base.trim();
        const cleanRuby = ruby.trim();
        if (!cleanBase) return '';
        if (!cleanRuby) return cleanBase;
        return `${cleanBase}(${cleanRuby})`;
    });
}

function isJapanese(text) {
    return /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/u.test(text);
}

function isUseful(text) {
    if (!text || text.length < 2) return false;
    if (/^[\d\s.,:;!?+\-*/%()[\]{}<>_=]+$/.test(text)) return false;
    if (/^(loading|now loading|auto|skip|save|load|config|system)$/i.test(text)) return false;
    return isJapanese(text);
}

function isUnknownName(text) {
    return /^[?？]{2,}$/u.test(text);
}

function looksLikeName(text) {
    return isUnknownName(text) || (
        text.length <= 12
        && !/[「」『』（）()。！？!?、,.…―─]/u.test(text)
        && !/\s/u.test(text)
    );
}

function cleanLine(raw) {
    if (typeof raw !== 'string' || !raw) return '';

    return formatFurigana(raw)
        .replace(/<[^>]+>/g, '')
        .replace(/[ \t\u3000]{2,}/g, ' ')
        .trim();
}

function cleanText(raw) {
    if (typeof raw !== 'string' || !raw) return '';

    const normalized = raw
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/\\r?\\n/g, '\n');

    const lines = normalized
        .split(/\r?\n/)
        .map(cleanLine)
        .filter(Boolean);

    if (!lines.length) return '';

    if (lines.length >= 2 && looksLikeName(lines[0]) && /^[「『（(]/u.test(lines[1])) {
        return lines[0] + '\n' + lines.slice(1).join('');
    }

    return lines.join('');
}

function deliver(text) {
    if (!text) return;

    const now = Date.now();
    const previous = recent.get(text) || 0;
    if (now - previous < DEDUPE_MS) return;

    recent.set(text, now);
    for (const [oldText, time] of recent) {
        if (now - time > DEDUPE_MS) recent.delete(oldText);
    }

    sendText(text);
}

function flushSpeaker() {
    if (!pendingSpeaker) return;
    const text = pendingSpeaker;
    pendingSpeaker = '';
    speakerTimer = null;
    if (isUseful(text)) deliver(text);
}

function handleText(raw) {
    const text = cleanText(raw);
    if (!text) return;

    if (text.includes('\n')) {
        clearTimeout(speakerTimer);
        pendingSpeaker = '';
        speakerTimer = null;
        deliver(text);
        return;
    }

    if ((isUseful(text) || isUnknownName(text)) && looksLikeName(text)) {
        if (pendingSpeaker && pendingSpeaker !== text) flushSpeaker();
        pendingSpeaker = text;
        clearTimeout(speakerTimer);
        speakerTimer = setTimeout(flushSpeaker, NAME_PAIR_MS);
        return;
    }

    if (!isUseful(text)) return;

    if (pendingSpeaker) {
        const speaker = pendingSpeaker;
        clearTimeout(speakerTimer);
        pendingSpeaker = '';
        speakerTimer = null;
        deliver(speaker + '\n' + text);
        return;
    }

    deliver(text);
}

(function () {
    const dialogSig = '48 ?? ?? ?? ?? 48 ?? ?? ?? 48 ?? ?? ?? ???????? 33 C0 48 ?? ?? 10 48 ?? ?? 18 ???????? 66';
    const results = Memory.scanSync(__e.base, __e.size, dialogSig);
    if (results.length === 0) {
        console.error('[Mahoyo hook] DialoguePattern hook not found!');
        return;
    }

    const address = results[0].address;
    console.log('[Mahoyo hook] Found hook:', address);

    Interceptor.attach(address, {
        onEnter(args) {
            // skip if not dialogue
            if (args[3].toInt32() !== 1) return;
            if (args[2].isNull()) return;

            let raw = '';
            try {
                raw = args[2].readUtf16String() || '';
            } catch (_) {
                return;
            }

            handleText(raw);
        }
    });

    console.log('[Mahoyo hook] ready');
})();
