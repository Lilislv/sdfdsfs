// ==UserScript==
// @name         CARTAGRA — REBIRTH FHD SIZE EDITION
// @version      0.1.2
// @description  PC / LucaSystem x64 — speaker, dialogue, ruby in parentheses, LOG_BEGIN supplement
// ==/UserScript==
'use strict';

// Read the engine's finished string after decoding, and only when its caller
// is the actual command executor. The separate scene replay/skip reader is
// not the dialogue executor. No fixed text addresses or memcpy hooks.
const CARTAGRA_READER_PATTERN =
    '48 89 5C 24 08 48 89 74 24 10 48 89 7C 24 20 4C 89 44 24 18 55 48 8B EC 48 83 EC 50 48 8B 81 E8 00 00 00';
const CARTAGRA_MESSAGE_PATTERN =
    '4C 8B C0 48 8D 95 40 02 00 00 49 8B CD E8 ?? ?? ?? ?? 48 89 45 88';
const CARTAGRA_LOG_DELAY = 120;
const CARTAGRA_MAX_TEXT = 4096;
let cartagraPendingLog = null;
let cartagraLogTimer = null;
let cartagraLastText = '';
let cartagraLastTime = 0;
let cartagraReadErrors = 0;

function cartagraFormat(raw) {
    let s = String(raw).replace(/\0.*$/s, '');
    // Luca ruby: $[base$/reading$]. Preserve both, as requested.
    s = s.replace(/\$\[([^]*?)\$\/([^]*?)\$\]/g,
        (_, base, reading) => reading && reading !== base ? base + '(' + reading + ')' : base);
    // Links/voice markers used by Luca do not belong to the visible text.
    s = s.replace(/\$K\d+/g, '').replace(/\$[Vv]\(#[0-9]+\)/g, '');
    let name = '';
    const speaker = s.match(/^\s*`?@([^@\r\n]*)@/);
    if (speaker) {
        name = speaker[1].trim();
        s = s.slice(speaker[0].length);
    }
    s = s.replace(/\r\n?/g, '\n').replace(/[\t\u3000 ]+/g, ' ').trim();
    if (!s) return '';
    return name ? name + '\n' + s : s;
}

function cartagraEmit(text) {
    if (!text) return;
    const now = Date.now();
    // LOG_BEGIN and MESSAGE can describe the same visible line. A short
    // window avoids duplicates without suppressing later repeated dialogue.
    if (text === cartagraLastText && now - cartagraLastTime < 700) return;
    cartagraLastText = text;
    cartagraLastTime = now;
    trans.send(text);
}

function cartagraFlushLog() {
    if (cartagraLogTimer !== null) clearTimeout(cartagraLogTimer);
    cartagraLogTimer = null;
    const entry = cartagraPendingLog;
    cartagraPendingLog = null;
    if (entry) cartagraEmit(entry);
}

function cartagraAccept(opcode, raw) {
    const text = cartagraFormat(raw);
    if (!text) return;
    if (opcode === 43) { // LOG_BEGIN: also used for image/cinematic text.
        if (cartagraPendingLog && cartagraPendingLog !== text) cartagraFlushLog();
        if (cartagraLogTimer !== null) clearTimeout(cartagraLogTimer);
        cartagraPendingLog = text;
        cartagraLogTimer = setTimeout(cartagraFlushLog, CARTAGRA_LOG_DELAY);
        return;
    }
    if (cartagraPendingLog === text) {
        clearTimeout(cartagraLogTimer);
        cartagraLogTimer = null;
        cartagraPendingLog = null;
    } else if (cartagraPendingLog) {
        cartagraFlushLog();
    }
    cartagraEmit(text);
}

function cartagraReadText(value) {
    const start = value.readPointer();
    const end = value.add(8).readPointer();
    const encoding = value.add(0x10).readU8(); // Luca string view: 3=UTF-16, 2=UTF-8.
    const bytes = end.sub(start).toInt32();
    if (start.isNull() || bytes <= 0 || bytes > CARTAGRA_MAX_TEXT * 2) return null;
    if (encoding !== 2 && encoding !== 3) return null;
    if (encoding === 3 && (bytes & 1)) return null;
    const raw = encoding === 3 ? start.readUtf16String(bytes / 2) : start.readUtf8String(bytes);
    if (!raw || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd]/.test(raw)) return null;
    return raw;
}

function cartagraFunctionRange(module, address) {
    // x64 PE exception directory: function RVAs survive ASLR and let us
    // identify the executor without a hardcoded module offset/range.
    const pe = module.base.add(module.base.add(0x3c).readU32());
    const directory = pe.add(24 + 112 + 3 * 8);
    const rva = address.sub(module.base).toUInt32();
    const table = module.base.add(directory.readU32());
    const count = Math.floor(directory.add(4).readU32() / 12);
    if (count < 1 || count > 1000000) return null;
    for (let i = 0; i < count; i++) {
        const item = table.add(i * 12);
        const begin = item.readU32(), end = item.add(4).readU32();
        if (rva >= begin && rva < end) return {begin: module.base.add(begin), end: module.base.add(end)};
    }
    return null;
}

function cartagraScanCode(module, pattern) {
    const matches = [];
    // SizeOfImage includes unmapped/no-access holes. Search executable
    // readable ranges only, instead of reading the entire PE image at once.
    for (const range of module.enumerateRanges('r-x')) {
        matches.push(...Memory.scanSync(range.base, range.size, pattern));
    }
    return matches;
}

(function cartagraAttach() {
    const module = Process.enumerateModules()[0];
    if (!module || !/(?:カルタグラ|cartagra).*\.exe$/i.test(module.name)) {
        console.error('[Cartagra] Выбран не процесс игры: ' + (module ? module.name : '(неизвестно)') +
            '. В поле TARGET выберите カルタグラ FHD.exe: перетащите прицел на окно игры, затем нажмите Attach.');
        return;
    }
    if (Process.arch !== 'x64') {
        console.error('[Cartagra] This script is for the x64 FHD edition, not the original 32-bit game.');
        return;
    }
    let readers, messages, executor;
    try {
        readers = cartagraScanCode(module, CARTAGRA_READER_PATTERN);
        messages = cartagraScanCode(module, CARTAGRA_MESSAGE_PATTERN);
    } catch (error) {
        console.error('[Cartagra] Cannot read executable code safely. No hook was installed: ' + error);
        return;
    }
    if (readers.length !== 1 || messages.length !== 1) {
        console.error('[Cartagra] Expected unique reader/executor signatures; found ' + readers.length + '/' + messages.length +
            '. Unsupported executable; no hook was installed.');
        return;
    }
    try {
        executor = cartagraFunctionRange(module, messages[0].address);
    } catch (error) {
        console.error('[Cartagra] Cannot read PE function table. No hook was installed: ' + error);
        return;
    }
    if (!executor) {
        console.error('[Cartagra] Cannot identify dialogue executor. No hook was installed.');
        return;
    }
    const address = readers[0].address;
    Interceptor.attach(address, {
        onEnter(args) {
            try {
                if (this.returnAddress.compare(executor.begin) < 0 || this.returnAddress.compare(executor.end) >= 0) return;
                const opcode = args[0].add(0x28).readS32();
                if (opcode === 36 || opcode === 43) this.cartagraOpcode = opcode;
            } catch (_) { }
        },
        onLeave(value) {
            if (this.cartagraOpcode === undefined) return;
            try {
                const text = cartagraReadText(value);
                if (text) cartagraAccept(this.cartagraOpcode, text);
            } catch (error) {
                if (++cartagraReadErrors <= 3) console.warn('[Cartagra] Skipped invalid text: ' + error);
            }
        }
    });
    console.log('[Cartagra] v0.1.2 — text reader at ' + address + '; executor ' + executor.begin + '–' + executor.end);
    console.log('[Cartagra] Speaker + dialogue; ruby: 漢字(かな); LOG_BEGIN enabled. Advance to the next line.');
})();
