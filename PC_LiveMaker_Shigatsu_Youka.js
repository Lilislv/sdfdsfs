// ==UserScript==
// @name         Shigatsu Youka / 死月妖花～四月八日～
// @version      0.7.0
// @author       Codex, Claude
// @description  PC LiveMaker Ver2.0.0.4 — story text with furigana, reference dialogue, choices, navigator card
// ==/UserScript==

'use strict';

const gameModule = Process.enumerateModules()[0];

function checkedRva(label, rva, expectedBytes) {
    const address = gameModule.base.add(rva);
    for (let i = 0; i < expectedBytes.length; i++) {
        if (address.add(i).readU8() !== expectedBytes[i]) {
            throw new Error(`[Shigatsu Youka] ${label} signature mismatch at RVA 0x${rva.toString(16)}`);
        }
    }
    return address;
}

function readDelphiString(stringPointer) {
    if (stringPointer.isNull()) return '';
    try {
        const byteLength = stringPointer.sub(4).readU32();
        if (byteLength === 0 || byteLength > 0x100000) return '';
        return stringPointer.readShiftJisString();
    } catch (_) {
        return '';
    }
}

function normalizeText(value) {
    return value
        .replace(/\u0000/g, '')
        .replace(/\r\n?/g, '\n')
        .trim();
}

function normalizeStoryText(value) {
    return normalizeText(value)
        .split('\n')
        .map(line => line.replace(/[\t 　]+/g, ''))
        .join('\n');
}

function compactText(value) {
    return value.replace(/[\s　]+/g, '');
}

function containsJapanese(value) {
    return /[\u3040-\u30ff\u3400-\u9fff]/u.test(value);
}

// ---------------------------------------------------------------------------
// Debug: set to true to print every new Japanese string seen by the hooks,
// tagged with hook name and Delphi class of the component. Turn off after use.
// ---------------------------------------------------------------------------

const DEBUG_CAPTURE = false;
const debugSeen = new Set();

function delphiClassName(object) {
    try {
        const vmt = object.readPointer();
        const namePointer = vmt.sub(0x2c).readPointer();
        return namePointer.add(1).readCString(namePointer.readU8());
    } catch (_) {
        return '?';
    }
}

function debugCapture(tag, component, text) {
    if (!DEBUG_CAPTURE || !containsJapanese(text)) return;
    const key = `${tag}|${component}|${text}`;
    if (debugSeen.has(key)) return;
    if (debugSeen.size > 4000) debugSeen.clear();
    debugSeen.add(key);
    trans.send(`[dbg ${tag} ${delphiClassName(component)} ${component}] ${text}`);
}

function isRenderingNoise(value) {
    const compact = compactText(value);
    if (/^(?:固定中)+$/.test(compact)) return true;
    if (/\d+\/\d+字(?:\([^)]*%\))?/.test(compact)) return true;
    return false;
}

// ---------------------------------------------------------------------------
// Story: the clean PR_TEXT getter returns already parsed/displayable text.
// ---------------------------------------------------------------------------

const propertyAnchor = '8B C3 8B 08 FF 91 40 02 00 00';
const propertyCandidates = Memory.scanSync(gameModule.base, gameModule.size, propertyAnchor);
const propertyMatches = propertyCandidates.filter(result => {
    const address = result.address;
    try {
        return address.add(10).readU8() === 0x8b &&
            address.add(11).readU8() === 0x55 &&
            address.add(13).readU8() === 0x8b &&
            address.add(14).readU8() === 0xc6 &&
            address.add(15).readU8() === 0xe8 &&
            address.add(20).readU8() === 0xe9;
    } catch (_) {
        return false;
    }
});

if (propertyMatches.length !== 1) {
    throw new Error(`[Shigatsu Youka] expected one PR_TEXT hook, found ${propertyMatches.length}`);
}

const storyTextHook = propertyMatches[0].address.add(0x0d); // RVA 0x177B9C
const storyPausedHook = checkedRva(
    'TLiveMes.SetTextPaused',
    0x127818,
    [0x53, 0x56, 0x8b, 0xda, 0x8b, 0xf0]
);
const storyVmt = gameModule.base.add(0x1134a4);
const storyStates = new Map();
const storySettleMs = 550;

function storyState(component) {
    const key = component.toString();
    let state = storyStates.get(key);
    if (state === undefined) {
        state = {
            current: '',
            emitted: '',
            timer: null
        };
        storyStates.set(key, state);
    }
    return state;
}

function isStoryComponent(component) {
    try {
        return component.readPointer().equals(storyVmt);
    } catch (_) {
        return false;
    }
}

function flushStory(state) {
    if (state.timer !== null) {
        clearTimeout(state.timer);
        state.timer = null;
    }

    const current = state.current;
    if (current.length === 0 || current === state.emitted) return;

    // A tiny previous fragment (e.g. a lone 「で」 flushed by an early pause)
    // is not worth a split: resend the whole line instead of the tail.
    const output = state.emitted.length >= 3 && current.startsWith(state.emitted)
        ? current.slice(state.emitted.length)
        : current;
    state.emitted = current;

    const cleaned = output.trim();
    if (cleaned.length !== 0 && containsJapanese(current) && !isRenderingNoise(current)) {
        trans.send(cleaned);
    }
}

function updateStory(component, text) {
    const state = storyState(component);
    if (text === state.current) return;

    const previous = state.current;
    if (text.length === 0) {
        flushStory(state);
        state.current = '';
        state.emitted = '';
        return;
    }

    if (previous.length !== 0 && text.length !== 0 && !text.startsWith(previous)) {
        flushStory(state);
    }

    state.current = text;

    if (state.timer !== null) clearTimeout(state.timer);
    state.timer = setTimeout(() => settleStory(state, false), storySettleMs);
}

// A lone first glyph (「で」) that sits still is usually a box waiting on an
// effect, not a finished line: give it one extra grace period.
function settleStory(state, isRetry) {
    state.timer = null;
    const fresh = compactText(state.current.slice(
        state.emitted.length !== 0 && state.current.startsWith(state.emitted) ? state.emitted.length : 0));
    const looksUnfinished = fresh.length < 3 && !/[。！？!?」』…）)]$/u.test(fresh);
    if (looksUnfinished && !isRetry) {
        state.timer = setTimeout(() => settleStory(state, true), 2000);
        return;
    }
    flushStory(state);
}

// ---------------------------------------------------------------------------
// Furigana. Layout of the current page of a TLiveMes:
//   TLiveMes+0xC4 TList<TWdPage>, +0xC8 current page index
//   TWdPage+0x20  TList<TWdRow>
//   TWdRow+0x20   TList<TWdChar | TWdOpe...>
//   TWdChar+0x40  Shift-JIS code, +0x3C TDecorate
//   TDecorate+0x24 ruby AnsiString (nil when the char has no ruby)
// Consecutive chars sharing one TDecorate form one ruby word: 喧騒(けんそう).
// ---------------------------------------------------------------------------

const delphiNameByVmt = new Map();
function delphiClassNameCached(object) {
    try {
        const vmt = object.readPointer();
        const key = vmt.toString();
        let name = delphiNameByVmt.get(key);
        if (name === undefined) {
            name = delphiClassName(object);
            delphiNameByVmt.set(key, name);
        }
        return name;
    } catch (_) {
        return '?';
    }
}

function delphiListItems(list) {
    if (list.isNull()) return [];
    const count = list.add(8).readS32();
    if (count <= 0 || count > 4096) return [];
    const array = list.add(4).readPointer();
    const result = [];
    for (let i = 0; i < count; i++) result.push(array.add(i * 4).readPointer());
    return result;
}

const shiftJisCharBuffer = Memory.alloc(4);
const shiftJisCharCache = new Map();
function shiftJisChar(code) {
    let ch = shiftJisCharCache.get(code);
    if (ch !== undefined) return ch;
    try {
        if (code > 0xff) {
            shiftJisCharBuffer.writeU8(code >> 8);
            shiftJisCharBuffer.add(1).writeU8(code & 0xff);
            shiftJisCharBuffer.add(2).writeU8(0);
        } else {
            shiftJisCharBuffer.writeU8(code);
            shiftJisCharBuffer.add(1).writeU8(0);
        }
        ch = shiftJisCharBuffer.readShiftJisString();
    } catch (_) {
        ch = '';
    }
    shiftJisCharCache.set(code, ch);
    return ch;
}

function currentPage(component) {
    const pages = delphiListItems(component.add(0xc4).readPointer());
    const index = component.add(0xc8).readS32();
    return index >= 0 && index < pages.length ? pages[index] : null;
}

function currentPageChars(component) {
    const page = currentPage(component);
    return page === null ? [] : pageChars(page);
}

// Returns [{ ch, rubyAfter, lineBreak }] for a TWdPage; rubyAfter is set on
// the last char of each ruby word, lineBreak on explicit TWdOpeReturn.
function pageChars(page) {
    const chars = [];
    for (const row of delphiListItems(page.add(0x20).readPointer())) {
        for (const item of delphiListItems(row.add(0x20).readPointer())) {
            const className = delphiClassNameCached(item);
            if (className === 'TWdOpeReturn' && chars.length !== 0) {
                chars[chars.length - 1].lineBreak = true;
                continue;
            }
            // TWdVarChar (inherits TWdChar) holds expanded variables, e.g. names.
            if (className !== 'TWdChar' && className !== 'TWdVarChar') continue;
            const decorate = item.add(0x3c).readPointer();
            let ruby = '';
            if (!decorate.isNull()) {
                const rubyPointer = decorate.add(0x24).readPointer();
                if (!rubyPointer.isNull()) ruby = rubyPointer.readShiftJisString().trim();
            }
            chars.push({
                ch: shiftJisChar(item.add(0x40).readU16()),
                decorate: decorate.toString(),
                ruby,
                rubyAfter: '',
                lineBreak: false
            });
        }
    }
    for (let i = 0; i < chars.length; i++) {
        const current = chars[i];
        const next = chars[i + 1];
        if (current.ruby.length !== 0 &&
            (next === undefined || next.decorate !== current.decorate)) {
            current.rubyAfter = current.ruby;
        }
    }
    return chars;
}

function addFurigana(component, text) {
    let chars;
    try {
        chars = currentPageChars(component);
    } catch (_) {
        return text;
    }
    if (!chars.some(entry => entry.rubyAfter.length !== 0)) return text;

    let output = '';
    let position = 0;
    for (const ch of text) {
        output += ch;
        if (/\s/.test(ch)) continue;
        // Walk the page in parallel; tolerate a few chars the text omits.
        for (let k = position; k < chars.length && k < position + 6; k++) {
            if (chars[k].ch !== ch) continue;
            position = k + 1;
            if (chars[k].rubyAfter.length !== 0) output += `(${chars[k].rubyAfter})`;
            break;
        }
    }
    return output;
}

Interceptor.attach(storyTextHook, function () {
    const component = this.context.ebx;
    if (!isStoryComponent(component)) {
        if (DEBUG_CAPTURE) {
            debugCapture('prop', component, normalizeText(readDelphiString(this.context.edx)));
        }
        return;
    }
    const text = normalizeStoryText(readDelphiString(this.context.edx));
    updateStory(component, addFurigana(component, text));
});

Interceptor.attach(storyPausedHook, function () {
    const isPaused = (this.context.edx.toUInt32() & 0xff) !== 0;
    if (!isPaused) return;
    const state = storyStates.get(this.context.eax.toString());
    // Some boxes pause right after the first glyph; let the settle timer
    // handle such fragments instead of sending them on their own.
    if (state !== undefined && compactText(state.current).length >= 3) flushStory(state);
});

// ---------------------------------------------------------------------------
// Reference ("リファレンス") dialogue: drawn once from short-lived TWdPage
// objects (not owned by the story TLiveMes) and then freed. Hook TWdChar.Draw
// (VMT slot 0x14C, EAX=self) and read the whole page while it still exists.
// ---------------------------------------------------------------------------

const wdCharDrawHook = checkedRva(
    'TWdChar.Draw',
    0x14d9a8,
    [0x55, 0x8b, 0xec, 0xb9, 0x12, 0x00, 0x00, 0x00, 0x6a, 0x00, 0x6a, 0x00]
);
const extraPages = new Map();
const extraSettleMs = 700;
const extraRecentTexts = [];

function pageToText(chars) {
    let text = '';
    for (const entry of chars) {
        text += entry.ch;
        if (entry.rubyAfter.length !== 0) text += `(${entry.rubyAfter})`;
        if (entry.lineBreak) text += '\n';
    }
    return normalizeText(text);
}

// Reference list side panel (解禁シナリオ：…/解禁状況：…/概要：…) is UI, not
// dialogue. Also drop any block made only of "label：" lines.
function isReferenceInfoPanel(text) {
    if (/^(?:解禁シナリオ|解禁状況|状態|形式|概要)\s*[：:]/u.test(text)) return true;
    return text.split('\n').every(line => /^[^：:]{1,10}[：:]\s*$/u.test(line.trim()));
}

// Pages that are the current page of a known story TLiveMes (story window,
// navigator box, ...) are handled by the PR_TEXT hook. The check is repeated
// at flush time, when PR_TEXT has had time to register the box.
const DEBUG_CHOICE = false;
const debugPagesSeen = new Set();

function isStoryPage(page) {
    for (const key of storyStates.keys()) {
        try {
            const storyPage = currentPage(ptr(key));
            if (storyPage !== null && storyPage.equals(page)) return true;
        } catch (_) {}
    }
    return false;
}

function flushExtraPage(key) {
    const entry = extraPages.get(key);
    extraPages.delete(key);
    if (entry === undefined) return;

    const text = entry.text;
    if (isStoryPage(ptr(key))) return;
    if (text.length === 0 || !containsJapanese(text) || overlapsStory(text)) return;
    if (isReferenceInfoPanel(text)) return;
    if (extraRecentTexts.includes(text)) return;
    extraRecentTexts.push(text);
    if (extraRecentTexts.length > 20) extraRecentTexts.shift();
    trans.send(text);
}

Interceptor.attach(wdCharDrawHook, function () {
    let page;
    try {
        const row = this.context.eax.add(0x18).readPointer();
        if (row.isNull() || delphiClassNameCached(row) !== 'TWdRow') return;
        page = row.add(0x18).readPointer();
        if (page.isNull() || delphiClassNameCached(page) !== 'TWdPage') return;
    } catch (_) {
        return;
    }

    const key = page.toString();
    let entry = extraPages.get(key);
    const now = Date.now();
    if (entry !== undefined && now - entry.readAt < 100) return;

    if (isStoryPage(page)) return;

    let text;
    try {
        text = pageToText(pageChars(page));
    } catch (_) {
        return;
    }
    if (DEBUG_CHOICE && !debugPagesSeen.has(key + text)) {
        debugPagesSeen.add(key + text);
        trans.send(`[dbg page ${key}] ${text.slice(0, 40)}`);
    }

    if (entry === undefined) {
        entry = { text: '', readAt: 0, timer: null };
        extraPages.set(key, entry);
    }
    entry.text = text;
    entry.readAt = now;
    if (entry.timer !== null) clearTimeout(entry.timer);
    entry.timer = setTimeout(() => flushExtraPage(key), extraSettleMs);
});

// ---------------------------------------------------------------------------
// System/UI: only strings that reach the visible draw pass. Setter hooks also
// see hidden controls and save-slot initialization, which creates large dumps.
// ---------------------------------------------------------------------------

const visualLineAnchor =
    '8D 4D 98 8B 55 FC 8B 86 C0 00 00 00 8B 18 FF 53 0C 8B 45 98';
const visualLineMatches = Memory.scanSync(
    gameModule.base,
    gameModule.size,
    visualLineAnchor
);
if (visualLineMatches.length !== 1) {
    throw new Error(
        `[Shigatsu Youka] expected one visible-line hook, found ${visualLineMatches.length}`
    );
}

const systemLineHook = visualLineMatches[0].address.add(0x14); // RVA 0x12590B
const systemWidgets = new Map();
const systemSettleMs = 450;
const frameSettleMs = 35;
const navigatorBurstMs = 250;
let saveScreenLastSeen = 0;
let navigatorTimer = null;
let lastNavigatorBlock = '';

function overlapsStory(value) {
    const compact = compactText(value);
    if (compact.length < 2) return false;

    for (const state of storyStates.values()) {
        const story = compactText(state.current);
        // A short story/nameplate text (e.g. 「春花」) must not swallow a longer
        // line that merely contains it.
        if (story.length >= 2 && story.includes(compact)) return true;
        if (story.length >= 8 && compact.includes(story)) {
            return true;
        }
    }
    return false;
}

function systemWidget(component) {
    const key = component.toString();
    let state = systemWidgets.get(key);
    if (state === undefined) {
        state = {
            frame: new Map(),
            lastIndex: -1,
            pending: '',
            emitted: '',
            frameTimer: null,
            settleTimer: null,
            lastSeen: 0
        };
        systemWidgets.set(key, state);
    }
    return state;
}

function cleanSystemSnapshot(value) {
    if (Date.now() - saveScreenLastSeen < 1000) return '';

    const lines = value
        .split('\n')
        .map(line => line.replace(/[\t 　]+/g, ' ').trim())
        .filter(line => line.length !== 0);

    if (lines.length === 0) return '';
    const text = lines.join('\n');
    if (!containsJapanese(text) || isRenderingNoise(text) || overlapsStory(text)) return '';
    return text;
}

function normalizedSystemLines(value) {
    return value
        .split('\n')
        .map(line => line.replace(/[\t 　]+/g, ' ').trim())
        .filter(line => line.length !== 0);
}

function firstUnique(lines, pattern) {
    for (const line of lines) {
        if (pattern.test(line)) return line;
    }
    return '';
}

function flushNavigatorCard() {
    navigatorTimer = null;

    const now = Date.now();
    const visibleLines = [];
    for (const state of systemWidgets.values()) {
        if (now - state.lastSeen > 1500) continue;
        visibleLines.push(...normalizedSystemLines(state.pending));
    }

    const person = firstUnique(visibleLines, /^人物\s*[:：]/u);
    const status = firstUnique(visibleLines, /^状態\s*[:：]/u);
    const characterCount = firstUnique(visibleLines, /^文字数\s*[:：]\s*\d+/u);

    const title = firstUnique(visibleLines, /^[^\s　]+編\s+.+/u);
    // The year is Arabic (800年), while month/day are normally written with
    // Japanese numerals (四月, 七日). Accept both forms.
    const jpNumber = '[0-9〇零一二三四五六七八九十百]+';
    const datePattern = new RegExp(
        `^(?:祀耀|祀躍)[0-9]+年\\s*${jpNumber}月\\s*${jpNumber}日\\s*[0-9]{1,2}:[0-9]{2}$`,
        'u'
    );
    const dateCounts = new Map();
    for (const line of visibleLines) {
        if (!datePattern.test(line)) continue;
        dateCounts.set(line, (dateCounts.get(line) || 0) + 1);
    }

    // The selected date occurs twice: once in the left list and once in the
    // red card. Unselected list entries occur only once.
    let selectedDate = '';
    let selectedDateCount = 1;
    for (const [line, count] of dateCounts) {
        if (count > selectedDateCount) {
            selectedDate = line;
            selectedDateCount = count;
        }
    }

    // Emit system text only when the complete navigator card is visible.
    // A partial match is deliberately discarded so dates, button tooltips,
    // save/load descriptions and other UI strings can never leak through.
    if (
        title.length === 0 ||
        selectedDate.length === 0 ||
        person.length === 0 ||
        status.length === 0 ||
        characterCount.length === 0
    ) {
        return;
    }

    const cardLines = [title, selectedDate, person, status, characterCount];
    const block = cardLines.join('\n');
    if (block.length === 0 || block === lastNavigatorBlock) return;

    lastNavigatorBlock = block;
    trans.send(block);
}

function scheduleNavigatorCard() {
    if (navigatorTimer !== null) clearTimeout(navigatorTimer);
    navigatorTimer = setTimeout(flushNavigatorCard, navigatorBurstMs);
}

function emitSystemSnapshot(state) {
    state.settleTimer = null;
    const snapshot = state.pending;
    if (snapshot.length === 0 || snapshot === state.emitted) return;
    state.emitted = snapshot;

    // Never send a widget directly. It only contributes candidate lines to
    // flushNavigatorCard(), whose complete-card signature is the allowlist.
    scheduleNavigatorCard();
}

function finishSystemFrame(state) {
    if (state.frameTimer !== null) {
        clearTimeout(state.frameTimer);
        state.frameTimer = null;
    }
    if (state.frame.size === 0) return;

    const snapshot = Array.from(state.frame.entries())
        .sort((a, b) => a[0] - b[0])
        .map(entry => entry[1])
        .join('\n');

    state.frame = new Map();
    state.lastIndex = -1;
    if (snapshot === state.pending) return;

    state.pending = snapshot;
    if (state.settleTimer !== null) clearTimeout(state.settleTimer);
    state.settleTimer = setTimeout(
        () => emitSystemSnapshot(state),
        systemSettleMs
    );
}

Interceptor.attach(systemLineHook, function () {
    let text;
    let lineIndex;
    try {
        text = normalizeText(readDelphiString(this.context.eax));
        lineIndex = this.context.ebp.sub(4).readS32();
    } catch (_) {
        return;
    }

    if (text.length === 0 || lineIndex < 0 || lineIndex > 4096) return;
    debugCapture(`line#${lineIndex}`, this.context.esi, text);

    if (/^(?:セーブ|ロード)データ\s*\d+$/u.test(text)) {
        saveScreenLastSeen = Date.now();
    }

    const state = systemWidget(this.context.esi);
    state.lastSeen = Date.now();
    if (state.frame.size !== 0 && lineIndex <= state.lastIndex) {
        finishSystemFrame(state);
    }

    state.frame.set(lineIndex, text);
    state.lastIndex = lineIndex;
    if (state.frameTimer !== null) clearTimeout(state.frameTimer);
    state.frameTimer = setTimeout(
        () => finishSystemFrame(state),
        frameSettleMs
    );
});

console.log(
    `[Shigatsu Youka] story=0x${storyTextHook.sub(gameModule.base).toString(16)} ` +
    `paused=0x${storyPausedHook.sub(gameModule.base).toString(16)} ` +
    `system=0x${systemLineHook.sub(gameModule.base).toString(16)}`
);

// ---------------------------------------------------------------------------
// Debug probes (only with DEBUG_CAPTURE): find where reference dialogue goes.
// ---------------------------------------------------------------------------

if (DEBUG_CAPTURE) {
    // 1) Anyone calling TLiveMes.GetText directly.
    const getTextFn = gameModule.base.add(0x126e74);
    Interceptor.attach(getTextFn, {
        onEnter() {
            this.self = this.context.eax;
            this.result = this.context.edx;
        },
        onLeave() {
            try {
                debugCapture('gettext', this.self,
                    normalizeText(readDelphiString(this.result.readPointer())));
            } catch (_) {}
        }
    });

    // 2) Glyph rendering (GetGlyphOutlineW; the A variant forwards to it).
    // Groups characters by (first game-code frame, uFormat) and marks font
    // height changes as {h=N} so ruby (furigana) can be told apart.
    const glyphBuffers = new Map();
    const gameModules = Process.enumerateModules().filter(module =>
        module.base.equals(gameModule.base) || /^live/i.test(module.name));

    function gameCaller(context) {
        let frames;
        try {
            frames = Thread.backtrace(context, Backtracer.FUZZY);
        } catch (_) {
            return '?';
        }
        for (const address of frames) {
            for (const module of gameModules) {
                if (address.compare(module.base) >= 0 &&
                    address.compare(module.base.add(module.size)) < 0) {
                    return `${module.name === gameModule.name ? 'exe' : module.name}+0x${address.sub(module.base).toString(16)}`;
                }
            }
        }
        return '?';
    }

    function findGdiExport(name) {
        try {
            return Process.getModuleByName('gdi32.dll').findExportByName(name);
        } catch (_) {
            try { return Module.findExportByName('gdi32.dll', name); } catch (_) { return null; }
        }
    }

    const getTextMetricsW = new NativeFunction(
        findGdiExport('GetTextMetricsW'), 'int', ['pointer', 'pointer'], 'stdcall');
    const textMetrics = Memory.alloc(64);
    function fontHeight(hdc) {
        try {
            return getTextMetricsW(hdc, textMetrics) !== 0 ? textMetrics.readS32() : -1;
        } catch (_) {
            return -1;
        }
    }

    function pushGlyph(key, ch, height) {
        let entry = glyphBuffers.get(key);
        if (entry === undefined) {
            entry = { text: '', height: null, timer: null };
            glyphBuffers.set(key, entry);
        }
        if (height !== entry.height) {
            entry.text += `{h=${height}}`;
            entry.height = height;
        }
        entry.text += ch;
        if (entry.timer !== null) clearTimeout(entry.timer);
        entry.timer = setTimeout(() => {
            const text = entry.text;
            entry.text = '';
            entry.height = null;
            entry.timer = null;
            if (containsJapanese(text) && !debugSeen.has('glyph|' + key + text)) {
                debugSeen.add('glyph|' + key + text);
                trans.send(`[dbg glyph ${key}] ${text}`);
            }
        }, 300);
    }

    const glyphW = findGdiExport('GetGlyphOutlineW');
    Interceptor.attach(glyphW, function (args) {
        const code = args[1].toUInt32() & 0xffff;
        const format = args[2].toUInt32();
        const key = `${gameCaller(this.context)} fmt=${format}`;
        pushGlyph(key, String.fromCharCode(code), fontHeight(args[0]));
    });
    console.log(`[Shigatsu Youka] debug probes: gettext glyphW=${glyphW}`);
}

// ---------------------------------------------------------------------------
// Choices: TLiveMenu items are rendered by TTpLabel.Render (RVA 0xFDBB0,
// EAX=self, item text AnsiString at self+0x10). Only calls coming from the
// menu draw code (call at RVA 0x1317CE) are taken; items drawn in one burst
// are sent as one block, one choice per line.
// ---------------------------------------------------------------------------

const choiceRenderHook = checkedRva(
    'TTpLabel.Render',
    0xfdbb0,
    [0x53, 0x56, 0x57, 0x55, 0x83, 0xc4, 0xcc, 0x8b, 0xd8]
);
const choiceSettleMs = 700;
let choiceItems = [];
let choiceTimer = null;
let lastChoiceBlock = '';
let lastChoiceAt = 0;

function flushChoices() {
    choiceTimer = null;
    const items = choiceItems;
    choiceItems = [];
    if (items.length === 0) return;

    const block = items.join('\n');
    const now = Date.now();
    // Hover/redraw repaints the same menu; skip repeats and partial repaints.
    const lastLines = lastChoiceBlock.split('\n');
    const isRepeat = items.every(item => lastLines.includes(item));
    if (isRepeat && now - lastChoiceAt < 15000) {
        lastChoiceAt = now;
        return;
    }
    lastChoiceBlock = block;
    lastChoiceAt = now;
    trans.send(block);
}

Interceptor.attach(choiceRenderHook, function () {
    let text;
    try {
        text = normalizeText(readDelphiString(this.context.eax.add(0x10).readPointer()));
    } catch (_) {
        return;
    }
    // Only TLiveMenu items reach this renderer in practice (verified in game),
    // so no caller filter: this.returnAddress is unreliable under Agent.
    if (text.length === 0 || !containsJapanese(text)) return;
    if (!choiceItems.includes(text)) choiceItems.push(text);
    if (choiceTimer !== null) clearTimeout(choiceTimer);
    choiceTimer = setTimeout(flushChoices, choiceSettleMs);
});
